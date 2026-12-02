// Staff documents (People app): contracts, IDs and certificates kept per staff member, with expiry reminders.
// Where it fits: documents.routes.ts calls one method per address; documentReminderJob() (documents.jobs.ts) calls runDocumentReminders() every few hours.
// How it works: a file is a PDF, a Word file or a photo (checked by its first bytes), saved privately under a random name (platform/src/files/private.ts, kind
// "staffdocs") and opened only through GET /staff-docs/:id/file after the checks below. Each record has a kind, a title, optional issue and expiry days, a note and
// "visible to the person". Reminders: when a document is within 30 days of expiring, then 7 days, then expired, the people who can manage documents are told in the bell
// (and the staff member too, when the document is visible to them); each stage is sent once (lastReminder), and changing the expiry day starts over.
// Rules: people.documents.manage uploads, changes and deletes; people.documents.read sees everyone's; any member sees ONLY their own documents that are marked visible to
// them, with no permission. Someone else's document is answered "not found". A deleted document is hidden but its record stays. Nothing is a hard delete.

import { z } from "zod";
import type { Prisma } from "@prisma/client";
import type { BusinessContext } from "@sheetal/platform/core/context";
import { actorIdOf } from "@sheetal/platform/core/context";
import { badRequest, forbidden, notFound } from "@sheetal/platform/core/errors";
import type { Db } from "@sheetal/platform/db/client";
import { CONTENT_TYPES, readPrivateFile } from "@sheetal/platform/files/private";
import { savePrivateFile } from "@sheetal/backend-core/lib/files";
import { notify, teamWith } from "@sheetal/platform/notify/index";
import { addDays, dayOf, nameOf, ymd } from "./time.js";

type Tx = Prisma.TransactionClient;
const tx = (ctx: BusinessContext): Tx => (ctx.tx ?? ctx.db) as unknown as Tx;
const READ = "people.documents.read", MANAGE = "people.documents.manage";
export const DOC_KINDS = ["contract", "id", "certificate", "other"] as const;
const KIND_WORD: Record<string, string> = { contract: "Contract", id: "ID", certificate: "Certificate", other: "Document" };
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-01.");

const Upload = z.object({
  userId: z.string().min(1).max(40), kind: z.enum(DOC_KINDS), title: z.string().trim().min(2, "Give the document a title.").max(120),
  issuedOn: day.nullish(), expiresOn: day.nullish(), note: z.string().trim().max(300).nullish(), visibleToStaff: z.boolean().default(true),
  data: z.string().min(16).max(14 * 1024 * 1024),
}).strict();
const Change = Upload.partial().omit({ userId: true }).strict();

type Row = Awaited<ReturnType<Tx["staffDocument"]["findFirstOrThrow"]>>;
export type Stage = "30" | "7" | "expired";
const RANK: Record<string, number> = { "30": 1, "7": 2, expired: 3 };

/** How close a document is to expiring on `today`: null when it has no expiry or is more than 30 days away. */
export function stageOf(expiresOn: string | null, today: string): Stage | null {
  if (!expiresOn) return null;
  const left = Math.round((dayOf(expiresOn).getTime() - dayOf(today).getTime()) / 86_400_000);
  return left < 0 ? "expired" : left <= 7 ? "7" : left <= 30 ? "30" : null;
}

export class DocumentService {
  constructor(private deps: { mediaDir: () => string | undefined; today: () => string }) {}

  private base(ctx: BusinessContext) {
    if (!ctx.entitlements.hasApp("people")) throw forbidden("Staff documents are part of the People app. Add it in Apps and billing.");
  }
  private sees(ctx: BusinessContext) { return ctx.permissions.can(READ) || ctx.permissions.can(MANAGE); }
  private writable(ctx: BusinessContext) {
    this.base(ctx);
    if (!ctx.permissions.can(MANAGE)) throw forbidden("Your role can't change staff documents.");
    if (ctx.impersonation?.readOnly) throw forbidden("A read-only support session can't change staff documents.");
  }
  private async audit(t: BusinessContext, action: string, target: string, meta?: object) {
    await tx(t).auditLog.create({ data: { actorId: actorIdOf(t), tenantId: t.business.id, action, target: target.slice(0, 200), meta: (meta ?? {}) as Prisma.InputJsonValue } });
  }
  private async member(ctx: BusinessContext, userId: string) {
    const m = await tx(ctx).membership.findFirst({ where: { tenantId: ctx.business.id, userId, status: "active" }, include: { user: { select: { userName: true, firstName: true, lastName: true } } } });
    if (!m) throw notFound("That person isn't an active member of this business.");
    return nameOf(m.user);
  }

  private json(d: Row, name?: string) {
    const stage = stageOf(d.expiresOn ? ymd(d.expiresOn) : null, this.deps.today());
    return { id: d.id, userId: d.userId, name, kind: d.kind, kindWord: KIND_WORD[d.kind] ?? "Document", title: d.title, fileType: d.fileType, sizeBytes: d.sizeBytes,
      issuedOn: d.issuedOn ? ymd(d.issuedOn) : null, expiresOn: d.expiresOn ? ymd(d.expiresOn) : null, note: d.note, visibleToStaff: d.visibleToStaff, stage, createdAt: d.createdAt };
  }

  /** Managers: everyone in the business with how many documents they have and the nearest expiry. */
  async summary(ctx: BusinessContext) {
    this.base(ctx);
    if (!this.sees(ctx)) throw forbidden("Your role can't see staff documents.");
    const [ms, docs] = await Promise.all([
      tx(ctx).membership.findMany({ where: { tenantId: ctx.business.id, status: "active" }, include: { user: { select: { userName: true, firstName: true, lastName: true } }, role: { select: { key: true } } } }),
      tx(ctx).staffDocument.findMany({ where: { tenantId: ctx.business.id, deletedAt: null } }),
    ]);
    const today = this.deps.today();
    return ms.map((m) => {
      const mine = docs.filter((d) => d.userId === m.userId);
      const dated = mine.filter((d) => d.expiresOn).map((d) => ymd(d.expiresOn!)).sort();
      return { userId: m.userId, name: nameOf(m.user), role: m.role.key, count: mine.length, nextExpiry: dated[0] ?? null,
        expiring: mine.filter((d) => stageOf(d.expiresOn ? ymd(d.expiresOn) : null, today)).length };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** One person's documents: anyone with documents access, or the person themselves (only what is visible to them). */
  async list(ctx: BusinessContext, userId: string) {
    this.base(ctx);
    const own = userId === ctx.member.userId;
    if (!own && !this.sees(ctx)) throw forbidden("Your role can't see other people's documents.");
    const rows = await tx(ctx).staffDocument.findMany({ where: { tenantId: ctx.business.id, userId, deletedAt: null, ...(this.sees(ctx) ? {} : { visibleToStaff: true }) }, orderBy: { createdAt: "desc" } });
    return rows.map((d) => this.json(d));
  }
  async mine(ctx: BusinessContext) {
    this.base(ctx);
    const rows = await tx(ctx).staffDocument.findMany({ where: { tenantId: ctx.business.id, userId: ctx.member.userId, deletedAt: null, visibleToStaff: true }, orderBy: { createdAt: "desc" } });
    return rows.map((d) => this.json(d));
  }
  /** Documents that expire within 30 days or already have (for the Documents page header). */
  async expiring(ctx: BusinessContext) {
    this.base(ctx);
    if (!this.sees(ctx)) throw forbidden("Your role can't see staff documents.");
    const rows = await tx(ctx).staffDocument.findMany({ where: { tenantId: ctx.business.id, deletedAt: null, expiresOn: { lte: dayOf(addDays(this.deps.today(), 30)) } }, orderBy: { expiresOn: "asc" }, take: 200 });
    const names = new Map((await tx(ctx).user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, userName: true, firstName: true, lastName: true } })).map((u) => [u.id, nameOf(u)]));
    return rows.map((d) => this.json(d, names.get(d.userId)));
  }

  async upload(ctx: BusinessContext, raw: unknown) {
    this.writable(ctx);
    const b = Upload.parse(raw);
    if (b.issuedOn && b.expiresOn && b.expiresOn < b.issuedOn) throw badRequest("The expiry day is before the issue day.");
    const name = await this.member(ctx, b.userId);
    const bytes = Buffer.from(b.data, "base64");
    const file = await savePrivateFile(this.deps.mediaDir(), "staffdocs", bytes);
    const d = await ctx.transaction(async (t) => {
      const row = await tx(t).staffDocument.create({ data: { tenantId: ctx.business.id, userId: b.userId, kind: b.kind, title: b.title, file, fileType: file.split(".").pop()!, sizeBytes: bytes.length,
        issuedOn: b.issuedOn ? dayOf(b.issuedOn) : null, expiresOn: b.expiresOn ? dayOf(b.expiresOn) : null, note: b.note || null, visibleToStaff: b.visibleToStaff, uploadedBy: actorIdOf(ctx) } });
      await this.audit(t, "staffdoc.added", `${KIND_WORD[b.kind]} for ${name}`, { documentId: row.id });
      return row;
    });
    return { message: `${b.title} saved for ${name}.`, data: this.json(d, name) };
  }

  async edit(ctx: BusinessContext, id: string, raw: unknown) {
    this.writable(ctx);
    const b = Change.parse(raw);
    const cur = await tx(ctx).staffDocument.findFirst({ where: { id, tenantId: ctx.business.id, deletedAt: null } });
    if (!cur) throw notFound("Document not found.");
    const issued = b.issuedOn === undefined ? (cur.issuedOn ? ymd(cur.issuedOn) : null) : b.issuedOn, expires = b.expiresOn === undefined ? (cur.expiresOn ? ymd(cur.expiresOn) : null) : b.expiresOn;
    if (issued && expires && expires < issued) throw badRequest("The expiry day is before the issue day.");
    const data: Prisma.StaffDocumentUpdateInput = {};
    if (b.kind) data.kind = b.kind;
    if (b.title) data.title = b.title;
    if (b.note !== undefined) data.note = b.note || null;
    if (b.visibleToStaff !== undefined) data.visibleToStaff = b.visibleToStaff;
    if (b.issuedOn !== undefined) data.issuedOn = b.issuedOn ? dayOf(b.issuedOn) : null;
    if (b.expiresOn !== undefined) { data.expiresOn = b.expiresOn ? dayOf(b.expiresOn) : null; data.lastReminder = null; }   // a renewed document starts its reminders again
    if (b.data) {
      const bytes = Buffer.from(b.data, "base64");
      const file = await savePrivateFile(this.deps.mediaDir(), "staffdocs", bytes);
      Object.assign(data, { file, fileType: file.split(".").pop()!, sizeBytes: bytes.length });
    }
    const d = await ctx.transaction(async (t) => {
      const row = await tx(t).staffDocument.update({ where: { id: cur.id }, data });
      await this.audit(t, "staffdoc.changed", `${KIND_WORD[row.kind]} ${row.title}`, { documentId: row.id });
      return row;
    });
    return { message: "Document saved.", data: this.json(d) };
  }

  async remove(ctx: BusinessContext, id: string) {
    this.writable(ctx);
    const cur = await tx(ctx).staffDocument.findFirst({ where: { id, tenantId: ctx.business.id, deletedAt: null } });
    if (!cur) throw notFound("Document not found.");
    await ctx.transaction(async (t) => {
      await tx(t).staffDocument.update({ where: { id: cur.id }, data: { deletedAt: new Date(), deletedBy: actorIdOf(ctx) } });
      await this.audit(t, "staffdoc.deleted", `${KIND_WORD[cur.kind]} ${cur.title}`, { documentId: cur.id });
    });
    return { message: "Document deleted." };
  }

  /** The file itself, after the checks: documents access, or the person's own visible document. Every open is written to the audit log for other people's files. */
  async file(ctx: BusinessContext, id: string) {
    this.base(ctx);
    const d = await tx(ctx).staffDocument.findFirst({ where: { id, tenantId: ctx.business.id, deletedAt: null } });
    const own = !!d && d.userId === ctx.member.userId && d.visibleToStaff;
    if (!d || (!own && !this.sees(ctx))) throw notFound("Document not found.");
    const f = await readPrivateFile(this.deps.mediaDir(), "staffdocs", d.file);
    if (!f) throw notFound("The file is missing.");
    if (!own) await this.audit(ctx, "staffdoc.opened", `${KIND_WORD[d.kind]} ${d.title}`, { documentId: d.id });
    return { data: f.data, type: CONTENT_TYPES[d.fileType] ?? f.type, name: `${d.title.replace(/[^\w.-]+/g, "-")}.${d.fileType}` };
  }
}

/**
 * Sends the expiry reminders that are due: for each document that reached a new stage (30 days, 7 days, expired) the people with documents access get a bell note,
 * and so does the staff member when the document is visible to them. Safe to repeat: lastReminder remembers the stage already sent.
 */
export async function runDocumentReminders(db: Db, o: { today: string }): Promise<{ notes: number }> {
  const rows = await db.staffDocument.findMany({ where: { deletedAt: null, expiresOn: { lte: dayOf(addDays(o.today, 30)) } }, take: 2000 });
  let notes = 0;
  for (const d of rows) {
    const stage = stageOf(d.expiresOn ? ymd(d.expiresOn) : null, o.today);
    if (!stage || (RANK[d.lastReminder ?? ""] ?? 0) >= RANK[stage]!) continue;
    const claimed = await db.staffDocument.updateMany({ where: { id: d.id, lastReminder: d.lastReminder }, data: { lastReminder: stage } });
    if (!claimed.count) continue;   // another run took it
    const user = await db.user.findUnique({ where: { id: d.userId }, select: { userName: true, firstName: true, lastName: true } });
    const who = user ? nameOf(user) : "A staff member";
    const when = stage === "expired" ? "has expired" : stage === "7" ? "expires within 7 days" : "expires within 30 days";
    const managers = await teamWith(db, d.tenantId, [READ, MANAGE]);
    await notify(db, managers, { type: "staff_document", title: `${who}: ${d.title} ${when}`, message: `Expiry day ${ymd(d.expiresOn!)}. Upload the new one in Staff documents.`, link: "/business/staff-documents", tenantId: d.tenantId });
    if (d.visibleToStaff && !managers.includes(d.userId)) await notify(db, [d.userId], { type: "staff_document", title: `Your ${d.title} ${when}`, message: `Expiry day ${ymd(d.expiresOn!)}. Give your new one to your manager.`, link: "/business/my-documents", tenantId: d.tenantId });
    notes += 1;
  }
  return { notes };
}
