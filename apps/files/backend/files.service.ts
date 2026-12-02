// Files (a business's own file storage): folders, uploads, preview, sharing with staff, and the storage limit.
// Where it fits: files.routes.ts calls one method per address. The storage a business may use comes from the apps and packs billing (platform/src/billing/storage.ts).
// How it works: folders form a tree per business; a file sits at the top or in a folder. The bytes are private (MEDIA_DIR/private/files, random names) and are only sent
// by GET /files/:id/file after the checks below. A file's type is read from its name AND its first bytes (PDF, photos, Word/Excel/PowerPoint, text and CSV; programs and
// archives are refused). An item is shared with chosen staff members or with everyone in the business; sharing a folder covers everything inside it.
// Rules: people with files.files.manage see and change everything (usage, sharing, deleting). People with files.files.upload add files and folders (at the top or in
// their own folders) and change or share their own. Everyone else in the business opens only what was shared with them, and can't change it. An item nobody may see is
// answered "not found". Uploads that would pass the storage limit are refused with the usual 402 "limit_reached" so the upgrade panel shows. Deleting a file deletes
// its bytes at once (the space comes back); deleting a folder deletes what is inside it, but only if the person may delete all of it.

import { randomBytes } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import type { BusinessContext } from "@sheetal/platform/core/context";
import { actorIdOf } from "@sheetal/platform/core/context";
import { AppError, badRequest, conflict, forbidden, notFound } from "@sheetal/platform/core/errors";
import { notify } from "@sheetal/platform/notify/index";
import { storageOf } from "@sheetal/platform/billing/storage";

type Tx = Prisma.TransactionClient;
const tx = (ctx: BusinessContext): Tx => (ctx.tx ?? ctx.db) as unknown as Tx;
const UPLOAD = "files.files.upload", MANAGE = "files.files.manage";
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MB = 1024 * 1024;

type Kind = "pdf" | "jpg" | "png" | "webp" | "gif" | "zip" | "ole" | "text";
/** The extensions Files accepts, and the kind of bytes each must start with. */
export const ALLOWED: Readonly<Record<string, Kind>> = {
  pdf: "pdf", jpg: "jpg", jpeg: "jpg", png: "png", webp: "webp", gif: "gif",
  docx: "zip", xlsx: "zip", pptx: "zip", doc: "ole", xls: "ole", ppt: "ole", txt: "text", csv: "text", md: "text",
};
export const TYPES: Readonly<Record<string, string>> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", doc: "application/msword", xls: "application/vnd.ms-excel", ppt: "application/vnd.ms-powerpoint",
  txt: "text/plain; charset=utf-8", csv: "text/csv; charset=utf-8", md: "text/plain; charset=utf-8",
};
/** Shown in the browser (everything else is a download). */
export const PREVIEW = new Set(["pdf", "jpg", "jpeg", "png", "webp", "gif"]);

/** The kind of bytes a buffer starts with, or null. */
export function kindOf(b: Buffer): Kind | null {
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  if (b.subarray(0, 4).toString("latin1") === "GIF8") return "gif";
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return "zip";
  if (b.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return "ole";
  const head = b.subarray(0, 8192);
  if (head.length && !head.includes(0)) { try { new TextDecoder("utf-8", { fatal: true }).decode(b.length > 4_000_000 ? b.subarray(0, 4_000_000) : b); return "text"; } catch { return null; } }
  return null;
}

/** A safe display name: no folders, no control characters, up to 120 characters. */
export const cleanName = (raw: string) => raw.replace(/[\\/]+/g, "-").replace(/[\u0000-\u001f<>:"|?*]+/g, "").replace(/\s+/g, " ").trim().slice(0, 120);
const extOf = (name: string) => (name.includes(".") ? name.split(".").pop()!.toLowerCase() : "");

const Upload = z.object({ name: z.string().min(1).max(200), folderId: z.string().max(40).nullish(), data: z.string().min(4).max(28 * MB) }).strict();
const FolderBody = z.object({ name: z.string().trim().min(1, "Give the folder a name.").max(80), parentId: z.string().max(40).nullish() }).strict();
const Move = z.object({ name: z.string().max(200).optional(), folderId: z.string().max(40).nullable().optional() }).strict();
const ShareBody = z.object({ targetType: z.enum(["file", "folder"]), targetId: z.string().min(1).max(40), everyone: z.boolean(), userIds: z.array(z.string().min(1).max(40)).max(200) }).strict();

type FolderRow = Awaited<ReturnType<Tx["fileFolder"]["findFirstOrThrow"]>>;
type FileRow = Awaited<ReturnType<Tx["storedFile"]["findFirstOrThrow"]>>;

export class FileService {
  constructor(private deps: { mediaDir: () => string | undefined; log: { warn: (o: object, m: string) => void } }) {}

  private base(ctx: BusinessContext) {
    if (!ctx.entitlements.hasApp("files")) throw forbidden("Files isn't on for your business. Add it in Apps and billing.");
  }
  private manages(ctx: BusinessContext) { return ctx.permissions.can(MANAGE); }
  private uploads(ctx: BusinessContext) { return this.manages(ctx) || ctx.permissions.can(UPLOAD); }
  private writable(ctx: BusinessContext) {
    this.base(ctx);
    if (ctx.impersonation?.readOnly) throw forbidden("A read-only support session can't change files.");
  }
  private dir(): string {
    const m = this.deps.mediaDir();
    if (!m) throw new AppError(503, "storage_off", "File storage isn't set up on this server yet.");
    return join(m, "private", "files");
  }
  private async audit(t: BusinessContext, action: string, target: string, meta?: object) {
    await tx(t).auditLog.create({ data: { actorId: actorIdOf(t), tenantId: t.business.id, action, target: target.slice(0, 200), meta: (meta ?? {}) as Prisma.InputJsonValue } });
  }

  // ───── Who may see what ─────

  /** Loads the business's folders and the shares that reach this person, and answers visibility questions in memory. */
  private async view(ctx: BusinessContext) {
    const me = ctx.member.userId, manage = this.manages(ctx), t = ctx.business.id;
    const [folders, shares] = await Promise.all([
      tx(ctx).fileFolder.findMany({ where: { tenantId: t }, take: 5000 }),
      tx(ctx).fileShare.findMany({ where: { tenantId: t, OR: [{ userId: null }, { userId: me }] } }),
    ]);
    const byId = new Map(folders.map((f) => [f.id, f]));
    const sharedF = new Set(shares.filter((s) => s.targetType === "folder").map((s) => s.targetId));
    const sharedFile = new Set(shares.filter((s) => s.targetType === "file").map((s) => s.targetId));
    const reach = (id: string | null, guard = 0): boolean => !!id && guard < 30 && (sharedF.has(id) || reach(byId.get(id)?.parentId ?? null, guard + 1));
    const folderVisible = (f: FolderRow) => manage || f.createdBy === me || reach(f.id);
    const fileVisible = (f: FileRow) => {
      if (manage || f.uploadedBy === me || sharedFile.has(f.id)) return true;
      const folder = f.folderId ? byId.get(f.folderId) : null;
      return !!folder && (folder.createdBy === me || reach(folder.id));
    };
    const canWrite = (by: string | null) => manage || by === me;
    return { me, manage, folders, byId, sharedF, sharedFile, folderVisible, fileVisible, canWrite };
  }

  private async folderOf(ctx: BusinessContext, id: string) {
    const f = await tx(ctx).fileFolder.findFirst({ where: { id, tenantId: ctx.business.id } });
    if (!f) throw notFound("Folder not found.");
    return f;
  }
  private async fileOf(ctx: BusinessContext, id: string) {
    const f = await tx(ctx).storedFile.findFirst({ where: { id, tenantId: ctx.business.id } });
    if (!f) throw notFound("File not found.");
    return f;
  }

  // ───── Looking ─────

  async usage(ctx: BusinessContext) {
    this.base(ctx);
    const [sum, count, s] = await Promise.all([
      tx(ctx).storedFile.aggregate({ where: { tenantId: ctx.business.id }, _sum: { sizeBytes: true } }),
      tx(ctx).storedFile.count({ where: { tenantId: ctx.business.id } }),
      storageOf(ctx.db as never, ctx.log as never, ctx.business.id, ctx.entitlements, ctx.now),
    ]);
    const usedBytes = sum._sum.sizeBytes ?? 0;
    return { usedBytes, quotaMb: s.quotaMb, files: count, percent: Math.min(100, Math.round((usedBytes / (s.quotaMb * MB)) * 100)), pack: s.packName, baseMb: s.baseMb, packMb: s.packMb, addonMb: s.addonMb };
  }

  /** The people a person can share with. */
  async people(ctx: BusinessContext) {
    this.base(ctx);
    const ms = await tx(ctx).membership.findMany({ where: { tenantId: ctx.business.id, status: "active" }, include: { user: { select: { id: true, userName: true, firstName: true, lastName: true } } } });
    return ms.filter((m) => m.userId !== ctx.member.userId).map((m) => ({ userId: m.userId, name: [m.user.firstName, m.user.lastName].filter(Boolean).join(" ") || m.user.userName })).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Every folder this person may see with its full path ("Contracts / Archive"), for "Move to". */
  async folderList(ctx: BusinessContext) {
    this.base(ctx);
    const v = await this.view(ctx);
    const pathOf = (f: FolderRow) => { const parts: string[] = []; for (let x: FolderRow | undefined = f, i = 0; x && i < 30; x = x.parentId ? v.byId.get(x.parentId) : undefined, i++) parts.unshift(x.name); return parts.join(" / "); };
    return v.folders.filter((f) => v.folderVisible(f) && v.canWrite(f.createdBy)).map((f) => ({ id: f.id, path: pathOf(f) })).sort((a, b) => a.path.localeCompare(b.path));
  }

  /** One folder (or the top): its path, folders and files this person may see. */
  async list(ctx: BusinessContext, folderId: string | null) {
    this.base(ctx);
    const v = await this.view(ctx);
    let here: FolderRow | null = null;
    if (folderId) {
      here = v.byId.get(folderId) ?? null;
      if (!here || !v.folderVisible(here)) throw notFound("Folder not found.");
    }
    const names = new Map((await tx(ctx).user.findMany({ where: { id: { in: [...new Set([...v.folders.map((f) => f.createdBy), ]).values()].filter((x): x is string => !!x) } }, select: { id: true, userName: true, firstName: true, lastName: true } })).map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(" ") || u.userName]));
    const inHere = (parent: string | null) => (folderId ? parent === folderId : parent === null || !(v.byId.get(parent) && v.folderVisible(v.byId.get(parent)!)));
    const files = (await tx(ctx).storedFile.findMany({ where: { tenantId: ctx.business.id, ...(folderId ? { folderId } : {}) }, orderBy: { name: "asc" }, take: 2000 })).filter((f) => v.fileVisible(f) && inHere(f.folderId));
    const kids = v.folders.filter((f) => v.folderVisible(f) && inHere(f.parentId)).sort((a, b) => a.name.localeCompare(b.name));
    const fileOwners = new Map((await tx(ctx).user.findMany({ where: { id: { in: [...new Set(files.map((f) => f.uploadedBy).filter((x): x is string => !!x))] } }, select: { id: true, userName: true, firstName: true, lastName: true } })).map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(" ") || u.userName]));
    const count = new Map<string, number>();
    for (const f of v.folders) if (f.parentId && v.folderVisible(f)) count.set(f.parentId, (count.get(f.parentId) ?? 0) + 1);
    const inFolders = await tx(ctx).storedFile.groupBy({ by: ["folderId"], where: { tenantId: ctx.business.id, folderId: { not: null } }, _count: { _all: true } });
    for (const g of inFolders) if (g.folderId) count.set(g.folderId, (count.get(g.folderId) ?? 0) + g._count._all);
    const path: { id: string; name: string }[] = [];
    for (let f = here, i = 0; f && i < 30; f = f.parentId ? v.byId.get(f.parentId) ?? null : null, i++) { if (!v.folderVisible(f) || (f !== here && !v.folderVisible(f))) break; path.unshift({ id: f.id, name: f.name }); }
    return {
      path, here: here ? { id: here.id, name: here.name, canChange: v.canWrite(here.createdBy), shared: v.sharedF.has(here.id) } : null,
      canUpload: this.uploads(ctx) && (!here || v.canWrite(here.createdBy)), canManage: v.manage,
      folders: kids.map((f) => ({ id: f.id, name: f.name, items: count.get(f.id) ?? 0, mine: f.createdBy === v.me, shared: v.sharedF.has(f.id), by: names.get(f.createdBy ?? "") ?? null, canChange: v.canWrite(f.createdBy) })),
      files: files.map((f) => ({ id: f.id, name: f.name, ext: f.ext, sizeBytes: f.sizeBytes, previewable: PREVIEW.has(f.ext), createdAt: f.createdAt, mine: f.uploadedBy === v.me, shared: v.sharedFile.has(f.id), by: fileOwners.get(f.uploadedBy ?? "") ?? null, canChange: v.canWrite(f.uploadedBy) })),
    };
  }

  // ───── Folders ─────

  async makeFolder(ctx: BusinessContext, raw: unknown) {
    this.writable(ctx);
    if (!this.uploads(ctx)) throw forbidden("Your role can't add folders.");
    const b = FolderBody.parse(raw);
    const name = cleanName(b.name);
    if (!name) throw badRequest("Give the folder a name.");
    const v = await this.view(ctx);
    const parent = b.parentId ? v.byId.get(b.parentId) : null;
    if (b.parentId && (!parent || !v.folderVisible(parent) || !v.canWrite(parent.createdBy))) throw notFound("Folder not found.");
    if (await tx(ctx).fileFolder.findFirst({ where: { tenantId: ctx.business.id, parentId: b.parentId ?? null, name: { equals: name, mode: "insensitive" } } })) throw conflict(`There is already a folder called ${name} here.`);
    if (parent && this.depth(v.byId, parent.id) >= 8) throw badRequest("Folders can go 8 levels deep.");
    const f = await ctx.transaction(async (t) => {
      const row = await tx(t).fileFolder.create({ data: { tenantId: ctx.business.id, parentId: b.parentId ?? null, name, createdBy: actorIdOf(ctx) } });
      await this.audit(t, "files.folder_added", name);
      return row;
    });
    return { message: `Folder ${name} made.`, data: { id: f.id, name: f.name } };
  }
  private depth(byId: Map<string, FolderRow>, id: string | null) { let d = 0; for (let f = id ? byId.get(id) : null; f && d < 30; f = f.parentId ? byId.get(f.parentId) : null) d += 1; return d; }

  async changeFolder(ctx: BusinessContext, id: string, raw: unknown) {
    this.writable(ctx);
    const b = FolderBody.partial().extend({ parentId: z.string().max(40).nullable().optional() }).strict().parse(raw);
    const v = await this.view(ctx);
    const f = v.byId.get(id);
    if (!f || !v.folderVisible(f)) throw notFound("Folder not found.");
    if (!v.canWrite(f.createdBy)) throw forbidden("Only the person who made this folder, or a files manager, can change it.");
    const data: Prisma.FileFolderUpdateInput = {};
    const parentId = b.parentId === undefined ? f.parentId : b.parentId;
    const name = b.name === undefined ? f.name : cleanName(b.name);
    if (!name) throw badRequest("Give the folder a name.");
    if (b.parentId !== undefined) {
      const target = parentId ? v.byId.get(parentId) : null;
      if (parentId && (!target || !v.folderVisible(target) || !v.canWrite(target.createdBy))) throw notFound("Folder not found.");
      for (let p = target, i = 0; p && i < 30; p = p.parentId ? v.byId.get(p.parentId) : null, i++) if (p.id === f.id) throw badRequest("A folder can't go inside itself.");
      data.parentId = parentId;
    }
    if (name !== f.name || b.parentId !== undefined) {
      if (await tx(ctx).fileFolder.findFirst({ where: { tenantId: ctx.business.id, parentId, name: { equals: name, mode: "insensitive" }, id: { not: f.id } } })) throw conflict(`There is already a folder called ${name} there.`);
      data.name = name;
    }
    await ctx.transaction(async (t) => { await tx(t).fileFolder.update({ where: { id: f.id }, data }); await this.audit(t, "files.folder_changed", name); });
    return { message: "Folder saved." };
  }

  async removeFolder(ctx: BusinessContext, id: string) {
    this.writable(ctx);
    const v = await this.view(ctx);
    const f = v.byId.get(id);
    if (!f || !v.folderVisible(f)) throw notFound("Folder not found.");
    if (!v.canWrite(f.createdBy)) throw forbidden("Only the person who made this folder, or a files manager, can delete it.");
    const ids = new Set<string>([f.id]);
    for (let grew = true, i = 0; grew && i < 12; i++) { grew = false; for (const x of v.folders) if (x.parentId && ids.has(x.parentId) && !ids.has(x.id)) { ids.add(x.id); grew = true; } }
    const inside = await tx(ctx).storedFile.findMany({ where: { tenantId: ctx.business.id, folderId: { in: [...ids] } } });
    if (!v.manage && (inside.some((x) => x.uploadedBy !== v.me) || v.folders.some((x) => ids.has(x.id) && x.createdBy !== v.me))) throw forbidden("Other people's files or folders are inside. Ask a files manager to delete this folder.");
    await ctx.transaction(async (t) => {
      await tx(t).fileShare.deleteMany({ where: { tenantId: ctx.business.id, OR: [{ targetType: "folder", targetId: { in: [...ids] } }, { targetType: "file", targetId: { in: inside.map((x) => x.id) } }] } });
      await tx(t).storedFile.deleteMany({ where: { id: { in: inside.map((x) => x.id) } } });
      await tx(t).fileFolder.deleteMany({ where: { id: { in: [...ids] } } });
      await this.audit(t, "files.folder_deleted", f.name, { files: inside.length });
    });
    for (const x of inside) await this.dropBytes(x.storageName);
    return { message: `Folder ${f.name} deleted${inside.length ? ` with ${inside.length} file${inside.length === 1 ? "" : "s"}` : ""}.` };
  }

  // ───── Files ─────

  private async dropBytes(name: string) {
    try { await unlink(join(this.dir(), name)); } catch (e) { this.deps.log.warn({ err: String(e), name }, "a stored file could not be removed from disk"); }
  }

  async upload(ctx: BusinessContext, raw: unknown) {
    this.writable(ctx);
    if (!this.uploads(ctx)) throw forbidden("Your role can't upload files. Ask the owner for access.");
    const b = Upload.parse(raw);
    const v = await this.view(ctx);
    const folder = b.folderId ? v.byId.get(b.folderId) : null;
    if (b.folderId && (!folder || !v.folderVisible(folder) || !v.canWrite(folder.createdBy))) throw notFound("Folder not found.");
    let name = cleanName(b.name);
    const ext = extOf(name);
    const want = ALLOWED[ext];
    if (!name || !want) throw badRequest("This kind of file isn't allowed. Use PDF, photos (JPG, PNG, WebP, GIF), Word, Excel, PowerPoint, text or CSV.");
    const bytes = Buffer.from(b.data, "base64");
    if (!bytes.length) throw badRequest("The file is empty.");
    if (bytes.length > MAX_FILE_BYTES) throw badRequest(`Each file can be up to ${MAX_FILE_BYTES / MB} MB.`);
    if (kindOf(bytes) !== want) throw badRequest(`This doesn't look like a real .${ext} file.`);
    // The storage limit: what is kept now plus this file, against the edition, the pack and extra storage.
    const u = await this.usage(ctx);
    if (u.usedBytes + bytes.length > u.quotaMb * MB) {
      throw new AppError(402, "limit_reached", `Your file storage is full: ${(u.usedBytes / MB).toFixed(1)} MB of ${u.quotaMb} MB is used. Add storage or choose a bigger pack in Apps and billing.`, undefined,
        { appId: "files", key: "storage_mb", limit: u.quotaMb, used: Math.ceil(u.usedBytes / MB), behaviour: "hard", tryEdition: null, tryPricePaisa: null, marketplace: true });
    }
    // The same name in the same place gets a number: "plan.pdf" becomes "plan (2).pdf".
    const taken = new Set((await tx(ctx).storedFile.findMany({ where: { tenantId: ctx.business.id, folderId: b.folderId ?? null }, select: { name: true } })).map((f) => f.name.toLowerCase()));
    if (taken.has(name.toLowerCase())) {
      const stem = name.slice(0, -(ext.length + 1));
      for (let i = 2; i < 500; i++) { const c = `${stem} (${i}).${ext}`; if (!taken.has(c.toLowerCase())) { name = c; break; } }
    }
    const storageName = `${randomBytes(12).toString("base64url")}.${ext}`;
    await mkdir(this.dir(), { recursive: true });
    await writeFile(join(this.dir(), storageName), bytes);
    try {
      const row = await ctx.transaction(async (t) => {
        const r = await tx(t).storedFile.create({ data: { tenantId: ctx.business.id, folderId: b.folderId ?? null, name, ext, sizeBytes: bytes.length, storageName, uploadedBy: actorIdOf(ctx) } });
        await this.audit(t, "files.uploaded", name, { sizeBytes: bytes.length });
        return r;
      });
      return { message: `${name} uploaded.`, data: { id: row.id, name: row.name } };
    } catch (e) { await this.dropBytes(storageName); throw e; }
  }

  async changeFile(ctx: BusinessContext, id: string, raw: unknown) {
    this.writable(ctx);
    const b = Move.parse(raw);
    const v = await this.view(ctx);
    const f = await this.fileOf(ctx, id);
    if (!v.fileVisible(f)) throw notFound("File not found.");
    if (!v.canWrite(f.uploadedBy)) throw forbidden("Only the person who uploaded this file, or a files manager, can change it.");
    const folderId = b.folderId === undefined ? f.folderId : b.folderId;
    if (b.folderId !== undefined) {
      const target = folderId ? v.byId.get(folderId) : null;
      if (folderId && (!target || !v.folderVisible(target) || !v.canWrite(target.createdBy))) throw notFound("Folder not found.");
    }
    let name = f.name;
    if (b.name !== undefined) {
      name = cleanName(b.name);
      if (!name) throw badRequest("Give the file a name.");
      if (!name.toLowerCase().endsWith(`.${f.ext}`)) name = `${name}.${f.ext}`;
    }
    if ((name !== f.name || folderId !== f.folderId) && (await tx(ctx).storedFile.findFirst({ where: { tenantId: ctx.business.id, folderId, name: { equals: name, mode: "insensitive" }, id: { not: f.id } } }))) throw conflict(`There is already a file called ${name} there.`);
    await ctx.transaction(async (t) => { await tx(t).storedFile.update({ where: { id: f.id }, data: { name, folderId } }); await this.audit(t, "files.changed", name); });
    return { message: "File saved." };
  }

  async removeFile(ctx: BusinessContext, id: string) {
    this.writable(ctx);
    const v = await this.view(ctx);
    const f = await this.fileOf(ctx, id);
    if (!v.fileVisible(f)) throw notFound("File not found.");
    if (!v.canWrite(f.uploadedBy)) throw forbidden("Only the person who uploaded this file, or a files manager, can delete it.");
    await ctx.transaction(async (t) => {
      await tx(t).fileShare.deleteMany({ where: { tenantId: ctx.business.id, targetType: "file", targetId: f.id } });
      await tx(t).storedFile.delete({ where: { id: f.id } });
      await this.audit(t, "files.deleted", f.name, { sizeBytes: f.sizeBytes });
    });
    await this.dropBytes(f.storageName);
    return { message: `${f.name} deleted.` };
  }

  /** The file's bytes after the checks (anyone who can see it). Others' files that a manager opens are written to the audit log. */
  async open(ctx: BusinessContext, id: string, download: boolean) {
    this.base(ctx);
    const v = await this.view(ctx);
    const f = await tx(ctx).storedFile.findFirst({ where: { id, tenantId: ctx.business.id } });
    if (!f || !v.fileVisible(f)) throw notFound("File not found.");
    let data: Buffer;
    try { data = await readFile(join(this.dir(), f.storageName)); } catch { throw notFound("The file is missing."); }
    if (v.manage && f.uploadedBy !== v.me && !v.sharedFile.has(f.id)) await this.audit(ctx, "files.opened", f.name);
    const inline = !download && PREVIEW.has(f.ext);
    return { data, type: TYPES[f.ext] ?? "application/octet-stream", name: f.name, inline };
  }

  // ───── Sharing ─────

  async shares(ctx: BusinessContext, targetType: string, targetId: string) {
    this.base(ctx);
    const t = z.enum(["file", "folder"]).parse(targetType);
    const v = await this.view(ctx);
    const owner = await this.ownerOf(ctx, v, t, targetId);
    if (!v.canWrite(owner)) throw forbidden("Only the person who owns this, or a files manager, sees who it is shared with.");
    const rows = await tx(ctx).fileShare.findMany({ where: { tenantId: ctx.business.id, targetType: t, targetId } });
    return { everyone: rows.some((r) => !r.userId), userIds: rows.map((r) => r.userId).filter((x): x is string => !!x) };
  }
  private async ownerOf(ctx: BusinessContext, v: Awaited<ReturnType<FileService["view"]>>, type: "file" | "folder", id: string) {
    if (type === "folder") { const f = v.byId.get(id); if (!f || !v.folderVisible(f)) throw notFound("Folder not found."); return f.createdBy; }
    const f = await this.fileOf(ctx, id);
    if (!v.fileVisible(f)) throw notFound("File not found.");
    return f.uploadedBy;
  }

  /** Sets exactly who a file or folder is shared with. */
  async share(ctx: BusinessContext, raw: unknown) {
    this.writable(ctx);
    const b = ShareBody.parse(raw);
    const v = await this.view(ctx);
    const owner = await this.ownerOf(ctx, v, b.targetType, b.targetId);
    if (!v.canWrite(owner)) throw forbidden("Only the person who owns this, or a files manager, can share it.");
    const members = new Set((await tx(ctx).membership.findMany({ where: { tenantId: ctx.business.id, status: "active" }, select: { userId: true } })).map((m) => m.userId));
    const users = [...new Set(b.userIds)].filter((u) => u !== v.me);
    if (users.some((u) => !members.has(u))) throw badRequest("You can share only with people in your business.");
    const before = await tx(ctx).fileShare.findMany({ where: { tenantId: ctx.business.id, targetType: b.targetType, targetId: b.targetId } });
    const had = new Set(before.map((r) => r.userId).filter((x): x is string => !!x));
    await ctx.transaction(async (t) => {
      await tx(t).fileShare.deleteMany({ where: { tenantId: ctx.business.id, targetType: b.targetType, targetId: b.targetId } });
      const rows = [...(b.everyone ? [null] : []), ...(b.everyone ? [] : users)].map((userId) => ({ tenantId: ctx.business.id, targetType: b.targetType, targetId: b.targetId, userId, createdBy: actorIdOf(ctx) }));
      if (rows.length) await tx(t).fileShare.createMany({ data: rows });
      await this.audit(t, "files.shared", `${b.targetType} ${b.targetId}`, { everyone: b.everyone, people: b.everyone ? 0 : users.length });
    });
    const fresh = b.everyone ? [] : users.filter((u) => !had.has(u));
    if (fresh.length) {
      const name = b.targetType === "folder" ? v.byId.get(b.targetId)?.name : (await this.fileOf(ctx, b.targetId)).name;
      await notify(ctx.db as never, fresh, { type: "files", title: `${ctx.actor.kind === "user" ? ctx.actor.name : "Someone"} shared "${name}" with you`, link: "/business/files", tenantId: ctx.business.id });
    }
    return { message: b.everyone ? "Shared with everyone in your business." : users.length ? `Shared with ${users.length} ${users.length === 1 ? "person" : "people"}.` : "Not shared with anyone." };
  }
}
