// The rules of the Inbox: enquiries (website forms, chat channels, the lead finder) as leads with stages, owners, follow-ups and replies, on the kernel.
// Moved from business/backend/src/modules/leads/routes.ts (P2-W5); every rule and message unchanged.
// Where it fits: LeadController calls one method per route.
// How it works: a lead belongs to its listing's branch (or where it came in); a reply goes out by email, or on the chat channel it came from, signed with the
// business's own contact details, and is saved in the same transaction that marks the lead contacted. Each change writes its event (and its audit line where
// the old code wrote one) in the same transaction.
// Rules: people who can assign leads (and owners) see all of them; others see their own AND unassigned ones; everyone only sees the branches in view; a lead
// can only be given to someone who works at its branch; someone who can't assign may only take a lead or let it go.

import { z } from "zod";
import { badRequest, conflict, forbidden, notFound } from "@sheetal/platform/core/errors";
import type { BusinessContext } from "@sheetal/platform/core/context";
import type { EventBus } from "@sheetal/platform/core/events";
import { BaseRepository, type BranchEntity } from "@sheetal/platform/core/repository";
import { BaseService } from "@sheetal/platform/core/service";
import type { Vault } from "@sheetal/platform/auth/vault";
import { sendMetaText } from "@sheetal/backend-core/lib/meta";
import { sendTemplate, visitWhen, whatsAppAlert, whatsAppIn, whatsAppNumber, whatsAppVisit } from "@sheetal/backend-core/domain/whatsappTemplates";
import type { Fetch } from "@sheetal/backend-core/lib/payments";
import { headOffice, worksAt } from "@sheetal/backend-core/domain/branches";
import { LeadRepository } from "./lead.repository.js";

export const STAGES = ["new", "contacted", "viewing", "negotiating", "won", "lost"] as const;
const time = (d: Date) => d.toISOString();
// Bookings are kept in Nepal time; without a chosen time they sit at 9 am.
const viewingAt = (date: string, time?: string | null) => new Date(`${date}T${time || "09:00"}:00+05:45`);
const nepalDay = (at: Date) => new Date(at.getTime() + 345 * 60_000).toISOString().slice(0, 10);
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose the time.");
const timeOf = (details: unknown) => (details as { visitTime?: string | null } | null)?.visitTime ?? null;
const Book = z.object({
  name: z.string().trim().min(2, "Enter the customer's name.").max(80),
  phone: z.string().trim().max(30).transform((v) => v.replace(/[^\d+]/g, "")).refine((v) => v.length >= 7, "Enter their phone number."),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the day."),
  note: z.string().trim().max(500).optional(),
  time: Time.nullable().optional(),
});
const Edit = z.object({
  stage: z.enum(STAGES).optional(), assignee: z.string().max(40).nullable().optional(), follow: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(10).optional(), value: z.coerce.number().min(0).max(1e13).nullable().optional(), read: z.literal(true).optional(),
  name: z.string().trim().min(2, "Enter a name.").max(80).optional(), phone: z.string().trim().max(30).transform((v) => v.replace(/[^\d+]/g, "")).refine((v) => v.length >= 7, "Enter a phone number.").optional(),
  version: z.number().int().min(1).optional(),
  time: Time.nullable().optional(),
  tell: z.boolean().optional(), // a booking was made or moved: send the WhatsApp messages
});

export interface Mailer { send(m: { to: string; subject: string; text: string }): Promise<unknown> }
type L = BranchEntity;
class LeadBase extends BaseRepository<L, never, never> {
  constructor() { super({ model: "lead", ownerField: null, label: "This lead", filterable: {}, sortable: ["createdAt"], defaultSort: [{ field: "createdAt", dir: "desc" }] }); }
}

export class LeadService extends BaseService<L, never, never> {
  readonly leads = new LeadRepository();
  constructor(private readonly x: { bus: EventBus; vault: Vault; mailer: () => Mailer; fetch?: Fetch }) {
    super({ app: "crm", resource: "lead", repo: new LeadBase(), permissions: { read: "crm.lead.read", create: "crm.lead.read", update: "crm.lead.read", delete: "crm.lead.assign" },
      schemas: { create: z.never(), update: z.never() }, audit: { entity: "lead", label: (l) => l.id }, bus: x.bus, requireVersion: false });
  }

  /** May this person see leads, and do they see all of them (assigners and owners) or only theirs and unassigned ones? */
  private access(ctx: BusinessContext): { all: boolean } {
    if (!ctx.permissions.can("crm.lead.read") && !ctx.permissions.can("crm.message.reply")) throw forbidden("Your role can't see leads.");
    return { all: ctx.permissions.can("crm.lead.assign") || ctx.member.roleKey === "owner" };
  }
  private async one(ctx: BusinessContext, all: boolean, id: string) {
    const l = await this.leads.one(ctx, all, id);
    if (!l) throw notFound("Lead not found.");
    return l;
  }
  private write<R>(ctx: BusinessContext, run: (tx: BusinessContext) => Promise<R>, after: (r: R) => { audit?: { action: string; target: string }; event: { name: string; payload: object; branchId?: string | null } }): Promise<R> {
    this.refuseReadOnly(ctx);
    return this.inTransaction(ctx, async (tx) => {
      const r = await run(tx);
      const a = after(r);
      if (a.audit) await this.writeAudit(tx, a.audit.action, a.audit.target);
      await this.deps.bus.publish(tx, a.event.name, a.event.payload, 1, { branchId: a.event.branchId ?? null });
      return r;
    });
  }

  async inbox(ctx: BusinessContext, rawQuery: unknown) {
    const { all } = this.access(ctx);
    const q = z.object({ stage: z.enum(STAGES).optional(), kind: z.enum(["site_visit"]).optional(), take: z.coerce.number().int().min(1).max(500).default(200) }).parse(rawQuery);
    const leads = await this.leads.list(ctx, all, q.stage, q.take, q.kind);
    const byId = new Map((await this.leads.listings(ctx, leads.map((l) => l.listingId).filter((x): x is number => x != null))).map((l) => [l.id, l]));
    const names = new Map((await this.leads.userNames(ctx, leads.map((l) => l.assigneeId).filter((x): x is string => !!x))).map((u) => [u.id, u.userName]));
    return leads.map((l) => {
      const listing = l.listingId ? byId.get(l.listingId) : undefined;
      const msgs = [["in", l.message || "(no message)", time(l.createdAt)], ...l.messages.map((m) => [m.direction, m.body, time(m.createdAt)])];
      return {
        id: l.id, channel: ((l.details as { channel?: string } | null)?.channel) ?? "website", kind: l.kind, name: l.name, email: l.email, phone: l.phone,
        stage: l.status, assignee: l.assigneeId, assigneeName: l.assigneeId ? names.get(l.assigneeId) ?? null : null,
        follow: l.followAt ? nepalDay(l.followAt) : null, followTime: l.followAt ? timeOf(l.details) : null, tags: l.tags,
        value: l.value != null ? Number(l.value) : listing?.price != null ? Number(listing.price) : null,
        listing: listing?.code ?? null, listingTitle: listing?.title ?? null, details: l.details, branchId: l.branchId, branch: l.branch?.name ?? null,
        last: msgs[msgs.length - 1]![1], at: time(l.lastAt), unread: !l.readAt || l.readAt < l.lastAt ? 1 : 0, msgs, version: l.version,
      };
    });
  }

  /** A viewing added by hand (someone who phoned or walked in). A phone number already in the enquiries books that lead, so nobody is listed twice. */
  async book(ctx: BusinessContext, raw: unknown) {
    const { all } = this.access(ctx);
    const b = Book.parse(raw);
    const old = await this.leads.byPhone(ctx, all, b.phone);
    if (old) {
      await this.write(ctx, async (tx) => {
        await this.leads.change(tx, old.id, { status: "viewing", followAt: viewingAt(b.date, b.time), details: { ...(old.details as object | null), visitTime: b.time ?? null }, tags: old.tags.filter((x) => x !== "visit done" && x !== "visit removed") });
        return old;
      }, () => ({ audit: { action: "lead.booked", target: `${old.name}: ${b.date}` }, event: { name: "crm.lead.updated", payload: { id: old.id, stage: "viewing" }, branchId: old.branchId } }));
      return { message: `Booked. ${old.name} was already in your enquiries.${await this.tell(ctx, old.name, b.phone, b.date, b.time)}` };
    }
    const branches = ctx.branches.idsFor("branch");
    const branchId = (branches ? [...branches][0] : null) ?? await headOffice(this.leads.client(ctx), ctx.business.id);
    await this.write(ctx, (tx) => this.leads.create(tx, {
      tenantId: ctx.business.id, branchId, kind: "site_visit", name: b.name, phone: b.phone, message: b.note || "Viewing booked by hand.",
      details: { channel: "manual", visitTime: b.time ?? null }, status: "viewing", followAt: viewingAt(b.date, b.time), assigneeId: ctx.member.userId, readAt: new Date(),
    }), (l) => ({ audit: { action: "lead.booked", target: `${l.name}: ${b.date}` }, event: { name: "crm.lead.received", payload: { id: l.id, channel: "manual" }, branchId: l.branchId } }));
    return { message: `Booked.${await this.tell(ctx, b.name, b.phone, b.date, b.time)}` };
  }

  /** After a booking: tells the team's alert numbers, and the customer when that is switched on. Says what happened to the customer's message. */
  private async tell(ctx: BusinessContext, name: string, phone: string | null, date: string, time?: string | null): Promise<string> {
    const db = this.leads.client(ctx), when = visitWhen(date, time);
    void whatsAppAlert(db, this.x.vault, ctx.business.id, ["visit"], `Visit booked for ${when}`, `${name} ${phone ?? ""}`, this.x.fetch);
    const r = await whatsAppVisit(db, this.x.vault, ctx.business.id, phone, name, when, this.x.fetch);
    return !r ? "" : r.error ? ` WhatsApp to the customer was not sent: ${r.error}` : ` WhatsApp sent to ${phone}.`;
  }

  async edit(ctx: BusinessContext, id: string, raw: unknown) {
    const { all } = this.access(ctx);
    const l = await this.one(ctx, all, id);
    const { version, time, tell, ...b } = Edit.parse(raw);
    if (b.assignee !== undefined) {
      if (!all && b.assignee !== ctx.member.userId && b.assignee !== null) throw forbidden("Your role can't hand leads to others.");
      if (b.assignee) {
        // Only to someone in the team who works at the lead's branch.
        const [m, br] = await Promise.all([this.leads.member(ctx, b.assignee), l.branchId ? this.leads.branchName(ctx, l.branchId) : null]);
        if (!m) throw badRequest("Pick someone in your team.");
        if (!worksAt(m, l.branchId, br?.name)) throw badRequest(`They don't work at ${br?.name}. Give them that branch on the Team page first.`);
      }
    }
    const moved = !!b.stage && b.stage !== l.status;
    // The booking's day and time after this change; a change of day alone keeps the time.
    const day = b.follow === undefined ? (l.followAt ? nepalDay(l.followAt) : null) : b.follow;
    const clock = !day ? null : time === undefined ? timeOf(l.details) : time;
    const rebooked = b.follow !== undefined || time !== undefined;
    await this.write(ctx, async (tx) => {
      const ok = await this.leads.change(tx, l.id, {
        status: b.stage, assigneeId: b.assignee, tags: b.tags, name: b.name, phone: b.phone,
        followAt: !rebooked ? undefined : day ? viewingAt(day, clock) : null,
        details: !rebooked ? undefined : { ...(l.details as object | null), visitTime: clock },
        value: b.value === undefined ? undefined : b.value == null ? null : BigInt(Math.round(b.value)),
        readAt: b.read ? new Date() : undefined,
      }, version);
      if (!ok) throw conflict("Someone else changed this lead. Reload to see the latest.");
      return l;
    }, () => ({ ...(moved ? { audit: { action: "lead.stage", target: `${l.name}: ${b.stage}` } } : {}), event: { name: moved ? "crm.lead.stage_changed" : "crm.lead.updated", payload: { id: l.id, stage: b.stage ?? l.status, assigneeId: b.assignee === undefined ? l.assigneeId : b.assignee }, branchId: l.branchId } }));
    // Only when the booking itself is new or moved, so other edits never message anyone.
    const changed = moved || day !== (l.followAt ? nepalDay(l.followAt) : null) || clock !== timeOf(l.details);
    const told = tell && changed && day && (b.stage ?? l.status) === "viewing" ? await this.tell(ctx, b.name ?? l.name, b.phone ?? l.phone, day, clock) : "";
    return { message: b.read ? undefined : `Saved.${told}` };
  }

  /** The business's approved WhatsApp template to this lead's phone, from its own number (Meta bills the business). */
  async template(ctx: BusinessContext, id: string) {
    if (!ctx.permissions.can("crm.message.reply")) throw forbidden("Your role can't reply to leads.");
    const { all } = this.access(ctx);
    const l = await this.one(ctx, all, id);
    if (!l.phone) throw badRequest(`${l.name} left no phone number.`);
    const t = await this.leads.businessSettings(ctx);
    const s = whatsAppIn(t.settings);
    if (!s.leadTemplate) throw badRequest("First enter your lead message template under Channels → WhatsApp alerts.");
    const from = await whatsAppNumber(this.leads.client(ctx), this.x.vault, ctx.business.id);
    if (!from) throw badRequest("Connect your WhatsApp Business number under Channels first.");
    this.refuseReadOnly(ctx);
    try { await sendTemplate(from, l.phone, s.leadTemplate, s.lang, [l.name, t.name], this.x.fetch); }
    catch (e) { throw badRequest(`WhatsApp didn't take the message: ${e instanceof Error ? e.message : "failed"}`); }
    const now = new Date();
    await this.write(ctx, async (tx) => {
      await this.leads.addMessage(tx, l.id, `(WhatsApp template "${s.leadTemplate}" sent)`);
      await this.leads.change(tx, l.id, { lastAt: now, readAt: now, status: l.status === "new" ? "contacted" : undefined });
      return l;
    }, () => ({ event: { name: "crm.lead.replied", payload: { id: l.id, channel: "whatsapp" }, branchId: l.branchId } }));
    return { message: `Sent on WhatsApp to ${l.phone}.` };
  }

  async reply(ctx: BusinessContext, id: string, raw: unknown) {
    if (!ctx.permissions.can("crm.message.reply")) throw forbidden("Your role can't reply to leads.");
    const { all } = this.access(ctx);
    const l = await this.one(ctx, all, id);
    const { text } = z.object({ text: z.string().trim().min(1, "Write a reply.").max(5000) }).parse(raw);
    // A chat from WhatsApp, Messenger or Instagram is answered there; everything else by email.
    const d = (l.details ?? {}) as { channel?: string; account?: string; contact?: string };
    const chat = d.account && d.contact && ["whatsapp", "messenger", "instagram"].includes(d.channel ?? "") ? await this.leads.chatAccount(ctx, d.account) : null;
    if (!chat && !l.email) throw badRequest(`${l.name} left a phone number only${l.phone ? ` (${l.phone})` : ""}. Call or WhatsApp them instead.`);
    // A chat message goes to the channel first: one it refuses is not kept, so the chat never shows words the person didn't get.
    if (chat) {
      this.refuseReadOnly(ctx);
      try { await sendMetaText({ channel: d.channel!, accountId: chat.externalId, token: this.x.vault.open(chat.accessToken), to: d.contact!, text, fetch: this.x.fetch }); }
      catch (e) { throw badRequest(`Not sent. ${d.channel === "whatsapp" ? "WhatsApp" : d.channel === "instagram" ? "Instagram" : "Messenger"} said: ${e instanceof Error ? e.message : "failed"}`); }
    }
    const now = new Date();
    await this.write(ctx, async (tx) => {
      await this.leads.addMessage(tx, l.id, text);
      await this.leads.change(tx, l.id, { lastAt: now, readAt: now, status: l.status === "new" ? "contacted" : undefined, assigneeId: l.assigneeId ?? tx.member.userId });
      return l;
    }, () => ({ event: { name: "crm.lead.replied", payload: { id: l.id, channel: chat ? d.channel : "email" }, branchId: l.branchId } }));
    if (chat) {
      return { message: `Sent on ${d.channel === "whatsapp" ? "WhatsApp" : d.channel === "instagram" ? "Instagram" : "Messenger"}.` };
    }
    const [t, me] = await Promise.all([this.leads.business(ctx), this.leads.me(ctx)]);
    await this.x.mailer().send({
      to: l.email!, subject: `Re: your enquiry with ${t.name}`,
      text: `${text}\n\n— ${me?.userName ?? ""}, ${t.name}${t.phone ? ` · ${t.phone}` : ""}${t.email ? `\nTo answer, write to ${t.email}.` : ""}\n\nYou wrote:\n${l.message}`,
    });
    return { message: `Sent to ${l.email}.` };
  }
}
