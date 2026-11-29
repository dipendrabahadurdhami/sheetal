// Webmail at sheetalproperty.com/mail: open ONE mailbox with its own password (set by an owner in Business -> Email), without a Sheetal account.
// This is where sign-in codes and reset links sent to Sheetal mailboxes are read, so it never asks for a code itself.
// Where it fits: registered by workspaceRoutes next to the business Email API; the screens are the business Email page's (MailApp) with a different caller.
// How it works: POST /webmail/login (address, password, Cloudflare robot check) gives a token, sent back in "x-webmail"; it lasts 12 hours from the
// last use. Every other route works on that one mailbox only, through MailService in a system context of the mailbox's business, after checking
// that the message, attachment or mailbox asked for belongs to it. Storage limits, delivery and spam rules are MailService's, unchanged.
// Rules: 5 wrong passwords lock the mailbox's webmail for 15 minutes; logins are rate-limited per IP; a new password signs every session out;
// tokens are stored hashed only; nothing here can reach another mailbox.
//   POST /webmail/login, POST /webmail/logout, GET /webmail, GET /webmail/mailboxes/:id/messages, GET|PATCH|DELETE /webmail/messages/:id,
//   GET /webmail/attachments/:id, POST /webmail/drafts, POST /webmail/send

import { z } from "zod";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Prisma } from "@prisma/client";
import type { BusinessContext } from "@sheetal/platform/core/context";
import { AppError, notFound } from "@sheetal/platform/core/errors";
import { checkPassword, newToken, sha256 } from "@sheetal/platform/auth/secrets";
import type { MailService } from "./mail.service.js";

type Tx = Prisma.TransactionClient;
type P = { Params: { id: string } };
const HOURS = 12;
const LOCK_AFTER = 5, LOCK_MINUTES = 15;

export interface WebmailDeps {
  mail: MailService;
  db: unknown;
  /** A system context of one business (the mailbox's), with every permission inside that business only. */
  systemContextOf: (tenantId: string, requestId: string) => Promise<BusinessContext>;
  /** The Cloudflare robot check (Admin -> Setup -> Captcha); throws when it does not pass. */
  robot: (token: string | null, ip: string) => Promise<void>;
}

const unauthorized = () => new AppError(401, "webmail_signed_out", "Your webmail session has ended. Sign in again.");

export async function webmailRoutes(app: FastifyInstance, d: WebmailDeps) {
  const db = d.db as Tx;

  /** The mailbox of this request's webmail token, and a context of its business. */
  async function who(req: FastifyRequest) {
    const raw = req.headers["x-webmail"];
    if (typeof raw !== "string" || raw.length < 20) throw unauthorized();
    const s = await db.webmailSession.findUnique({ where: { tokenHash: sha256(raw) }, include: { mailbox: true } });
    if (!s || s.expiresAt < new Date() || !s.mailbox.active || !s.mailbox.webPasswordHash) throw unauthorized();
    // Sliding: each use keeps it open another 12 hours (written at most once a minute).
    if (Date.now() - s.lastSeenAt.getTime() > 60_000) await db.webmailSession.update({ where: { id: s.id }, data: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() + HOURS * 3600_000) } });
    const ctx = await d.systemContextOf(s.mailbox.tenantId, req.id);
    return { box: s.mailbox, ctx, session: s };
  }
  const ownMessage = async (boxId: string, id: string) => {
    if (!(await db.mailMessage.findFirst({ where: { id, mailboxId: boxId }, select: { id: true } }))) throw notFound("Email not found.");
  };

  app.post("/webmail/login", { config: { rateLimit: { max: 20, timeWindow: "15 minutes" } } }, async (req) => {
    const b = z.object({ address: z.string().trim().toLowerCase().max(200), password: z.string().min(1).max(200) }).parse(req.body);
    const captcha = req.headers["x-captcha"];
    await d.robot(typeof captcha === "string" ? captcha : null, req.ip);
    const wrong = new AppError(401, "webmail_wrong", "The address or password is wrong.");
    const box = await db.mailbox.findUnique({ where: { address: b.address } });
    if (!box || !box.active || !box.webPasswordHash) throw wrong;
    if (box.webLockedUntil && box.webLockedUntil > new Date()) throw new AppError(429, "webmail_locked", "Too many wrong passwords. Try again in 15 minutes, or ask the owner to set a new mailbox password.");
    if (!(await checkPassword(box.webPasswordHash, b.password))) {
      const fails = box.webFails + 1;
      await db.mailbox.update({ where: { id: box.id }, data: { webFails: fails >= LOCK_AFTER ? 0 : fails, webLockedUntil: fails >= LOCK_AFTER ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null } });
      throw wrong;
    }
    const token = newToken();
    await db.mailbox.update({ where: { id: box.id }, data: { webFails: 0, webLockedUntil: null } });
    await db.webmailSession.create({ data: { mailboxId: box.id, tokenHash: sha256(token), ip: req.ip, expiresAt: new Date(Date.now() + HOURS * 3600_000) } });
    return { status: 200, message: "Signed in.", data: { token, address: box.address, name: box.name } };
  });

  app.post("/webmail/logout", async (req) => {
    const raw = req.headers["x-webmail"];
    if (typeof raw === "string") await db.webmailSession.deleteMany({ where: { tokenHash: sha256(raw) } });
    return { status: 200, message: "Signed out." };
  });

  // The same shape as GET /mail, with only this mailbox.
  app.get("/webmail", async (req) => {
    const { box, ctx } = await who(req);
    const ov = await d.mail.overview(ctx);
    const mine = ov.mailboxes.filter((m) => m.id === box.id).map((m) => ({ ...m, mine: true, accessUserIds: [] }));
    return { data: { paid: ov.paid, canManage: false, canSeeAll: false, quota: ov.quota, domains: [], mailboxes: mine, webmail: true } };
  });
  app.get<P>("/webmail/mailboxes/:id/messages", async (req) => {
    const { box, ctx } = await who(req);
    if (req.params.id !== box.id) throw notFound("Mailbox not found.");
    return d.mail.messages(ctx, box.id, req.query);
  });
  app.get<P>("/webmail/messages/:id", async (req) => {
    const { box, ctx } = await who(req);
    await ownMessage(box.id, req.params.id);
    return { data: await d.mail.read(ctx, req.params.id) };
  });
  app.patch<P>("/webmail/messages/:id", async (req) => {
    const { box, ctx } = await who(req);
    await ownMessage(box.id, req.params.id);
    return d.mail.flag(ctx, req.params.id, req.body);
  });
  app.delete<P>("/webmail/messages/:id", async (req) => {
    const { box, ctx } = await who(req);
    await ownMessage(box.id, req.params.id);
    return d.mail.trash(ctx, req.params.id);
  });
  app.get<P>("/webmail/attachments/:id", async (req, reply) => {
    const { box, ctx } = await who(req);
    if (!(await db.mailAttachment.findFirst({ where: { id: req.params.id, message: { mailboxId: box.id } }, select: { id: true } }))) throw notFound("Attachment not found.");
    const a = await d.mail.attachment(ctx, req.params.id);
    return reply.header("content-type", a.contentType).header("content-disposition", `attachment; filename="${a.filename.replace(/["\r\n]/g, "")}"`).send(Buffer.from(a.data));
  });
  // Writing always from this mailbox, whatever the body says.
  const fromHere = (body: unknown, boxId: string) => ({ ...((body ?? {}) as object), mailboxId: boxId });
  app.post("/webmail/drafts", async (req) => {
    const { box, ctx } = await who(req);
    const b = req.body as { id?: string } | null;
    if (b?.id) await ownMessage(box.id, b.id);
    return d.mail.saveDraft(ctx, fromHere(req.body, box.id));
  });
  app.post("/webmail/send", { bodyLimit: 30 * 1024 * 1024, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const { box, ctx } = await who(req);
    const b = req.body as { replyTo?: string; draftId?: string } | null;
    if (b?.replyTo) await ownMessage(box.id, b.replyTo);
    if (b?.draftId) await ownMessage(box.id, b.draftId);
    return d.mail.send(ctx, fromHere(req.body, box.id));
  });
}
