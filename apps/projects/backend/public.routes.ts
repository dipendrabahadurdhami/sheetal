// Reserve a project unit on the website: public addresses (no sign-in) for a project listing, and the staff addresses that answer a request.
// Where it fits: the business API registers it (business/backend/src/app.ts) with a system context builder, like the stay booking; the website's listing page
// (website/frontend/src/components/ReserveUnit.jsx) calls it.
// How it works:
//   GET  /public/projects/:listingId           the project's free units with prices, the token to pay, and how to pay (the business's Fonepay QR, else Sheetal's)
//   POST /public/projects/:listingId/reserve   the buyer's choice and their payment screenshot: the unit is taken and the request waits as "requested"
//   GET  /projects/online-reserve              the business's switch and token (people who see projects); PUT changes it (people who manage settings)
//   POST /reservations/:id/decide              confirm (token recorded as received) or reject (unit free again); the buyer is emailed either way
//   GET  /reservations/:id/proof               the screenshot, for staff who see reservations
// Rules: the unit's price and the token come from the server (the token is the business's amount, never more than the price); off by default per business;
// only published project listings of an active business; the screenshot is a private file; rate limits keep bots out.

import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { actorIdOf, type BusinessContext } from "@sheetal/platform/core/context";
import { badRequest, forbidden, notFound } from "@sheetal/platform/core/errors";
import { busOf } from "@sheetal/platform/core/host";
import { capContext } from "@sheetal/platform/core/scope-cap";
import { dbOf } from "@sheetal/platform/db/client";
import { notify, teamWith } from "@sheetal/platform/notify/index";
import { SETTINGS_PERMS, onlineSwitch, payTo } from "@sheetal/platform/payments/qr";
import { readPrivateFile, savePrivateFile } from "@sheetal/backend-core/lib/files";
import { ProjectService } from "./project.service.js";
import { publishedProject } from "./repositories.js";

export interface PublicProjectOptions {
  contextOf: (req: FastifyRequest) => Promise<BusinessContext>;
  systemContextOf: (tenantId: string, requestId: string) => Promise<BusinessContext>;
}

const rs = (n: number) => `Rs. ${n.toLocaleString("en-IN")}`;

export async function publicProjectRoutes(app: FastifyInstance, opts: PublicProjectOptions) {
  const host = app as FastifyInstance & { config: { MEDIA_DIR: string; SITE_URL: string }; mailer: { send: (m: { to: string; subject: string; text: string }) => Promise<unknown> } };
  const db = () => dbOf(app as never);
  const service = new ProjectService({ bus: busOf(app, "projects") });
  const site = host.config.SITE_URL.replace(/\/$/, "");

  /** The published project listing and its business, or 404. */
  async function projectOf(req: FastifyRequest<{ Params: { listingId: string } }>) {
    const id = Number(req.params.listingId);
    if (!Number.isInteger(id) || id < 1) throw notFound("This project can't be reserved online.");
    const found = await db().listing.findFirst({ where: { id, status: "published", kind: "project", tenantId: { not: null } }, select: { tenantId: true } });
    const tenant = found?.tenantId ? await db().tenant.findUnique({ where: { id: found.tenantId }, select: { id: true, name: true, status: true, settings: true } }) : null;
    if (!tenant || ["suspended", "cancelled"].includes(tenant.status)) throw notFound("This project can't be reserved online.");
    const ctx = await opts.systemContextOf(tenant.id, req.id);
    const l = await publishedProject(ctx, id);
    if (!l) throw notFound("This project can't be reserved online.");
    return { l, t: tenant, ctx, sw: onlineSwitch(tenant.settings, "onlineReserve") };
  }

  app.get<{ Params: { listingId: string } }>("/public/projects/:listingId", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req) => {
    const { l, t, ctx, sw } = await projectOf(req);
    const on = sw.on && sw.token > 0;
    const units = on ? (await service.freeUnits(ctx, l.id)).filter((u) => (u.price ?? 0) > 0) : [];
    return { data: { listingId: l.id, title: l.title, business: t.name, reservable: on && units.length > 0, pay: on ? payTo(t.settings, t.name) : null,
      units: units.map((u) => ({ id: u.id, block: u.block, no: u.no, type: u.type, sizeSqft: u.sizeSqft, price: u.price, token: service.tokenFor(sw.token, u.price ?? 0) })) } };
  });

  app.post<{ Params: { listingId: string } }>("/public/projects/:listingId/reserve", { bodyLimit: 12 * 1024 * 1024, config: { rateLimit: { max: 6, timeWindow: "1 hour" } } }, async (req) => {
    const { l, t, ctx, sw } = await projectOf(req);
    if (!sw.on || !(sw.token > 0)) throw notFound("This business doesn't take online reservations yet. Send a message instead.");
    const body = (req.body ?? {}) as Record<string, unknown>;
    const proof = z.string().min(16, "Upload the payment screenshot.").max(11 * 1024 * 1024).safeParse(body.proof);
    if (!proof.success) throw badRequest("Upload the payment screenshot.", { proof: ["Upload the payment screenshot."] });
    const file = await savePrivateFile(host.config.MEDIA_DIR, "proofs", Buffer.from(proof.data, "base64"));
    const done = await service.requestOnline(ctx, l.id, sw.token, { ...body, proof: undefined }, file);
    if (done.email) await host.mailer.send({ to: done.email, subject: `Reservation request ${done.code} at ${t.name}`,
      text: `Namaste ${done.name},\n\nWe received your request ${done.code} for unit ${done.unit} (${done.type}) in ${l.title}. The unit price is ${rs(done.price)} and you paid the booking amount of ${rs(done.token)}.\n\n${t.name} checks your payment screenshot and confirms, usually within a day. The unit is kept for you until then. We will email you when it is confirmed.\n\n${site}\n\nSheetal Property` }).catch(() => undefined);
    const team = await teamWith(db(), t.id, ["projects.reservation.update", "collections.payment.create"], l.branchId).catch(() => [] as string[]);
    await notify(db(), team as string[], { type: "booking", tenantId: t.id, title: `New online reservation ${done.code}: payment to check`, message: `${done.name} · ${done.unit} · ${l.title} · ${rs(done.token)}`, link: "/business/projects" }).catch(() => undefined);
    return { message: `Request sent. Your reference is ${done.code}. ${t.name} confirms it after checking your payment.`, data: { code: done.code, unit: done.unit, type: done.type, price: done.price, token: done.token, email: done.email } };
  });

  /** The business's switch and token: read by anyone who sees projects, changed only by people who manage the business's settings. */
  app.get("/projects/online-reserve", async (req) => {
    const ctx = capContext(await opts.contextOf(req), "projects");
    const t = await db().tenant.findUniqueOrThrow({ where: { id: ctx.business.id }, select: { settings: true } });
    const sw = onlineSwitch(t.settings, "onlineReserve");
    return { data: { on: sw.on, token: sw.token, canChange: ctx.permissions.can(SETTINGS_PERMS) } };
  });
  app.put("/projects/online-reserve", async (req) => {
    const ctx = capContext(await opts.contextOf(req), "projects");
    if (!ctx.permissions.can(SETTINGS_PERMS)) throw forbidden("Only people who manage the business's settings can switch online reserving.");
    const b = z.object({ on: z.boolean(), token: z.number().int().min(0).max(1e9) }).parse(req.body ?? {});
    if (b.on && b.token < 1) throw badRequest("Set the booking amount buyers pay online first.");
    const t = await db().tenant.findUniqueOrThrow({ where: { id: ctx.business.id }, select: { settings: true } });
    await db().tenant.update({ where: { id: ctx.business.id }, data: { settings: { ...((t.settings as object | null) ?? {}), onlineReserve: { on: b.on, token: b.token } } } });
    await db().auditLog.create({ data: { actorId: actorIdOf(ctx), tenantId: ctx.business.id, action: b.on ? "projects.online_reserve.on" : "projects.online_reserve.off", target: ctx.business.name, ip: req.ip } }).catch(() => undefined);
    return { message: b.on ? "Online reserving is on. Buyers can reserve free units on your project listings." : "Online reserving is off. Your project listings show Enquire only.", data: { on: b.on, token: b.token } };
  });

  /** The business's answer to an online request: confirm (token seen) or reject (with a reason the buyer reads). The buyer is emailed either way. */
  app.post<{ Params: { id: string } }>("/reservations/:id/decide", async (req) => {
    const ctx = capContext(await opts.contextOf(req), "projects");
    const t = await db().tenant.findUniqueOrThrow({ where: { id: ctx.business.id }, select: { settings: true } });
    const r = await service.decide(ctx, req.params.id, onlineSwitch(t.settings, "onlineReserve").token, req.body ?? {});
    const b = r.before;
    const unit = `${b.unit.block}${b.unit.no}`;
    if (b.email) await host.mailer.send({ to: b.email,
      subject: r.decision === "confirm" ? `Unit ${unit} reserved for you at ${ctx.business.name}` : `Your reservation request for unit ${unit} could not be confirmed`,
      text: r.decision === "confirm"
        ? `Namaste ${b.buyerName},\n\nYour booking amount of ${rs(r.amount)} was received and unit ${unit} is reserved for you. ${ctx.business.name} will contact you about the agreement and the rest of the payment.\n\n${ctx.business.name}`
        : `Namaste ${b.buyerName},\n\nWe could not confirm your reservation request for unit ${unit}.${r.reason ? `\nReason: ${r.reason}` : ""}\n\nIf you paid, ${ctx.business.name} will contact you about the refund. You can also reply to this email.\n\n${ctx.business.name}` }).catch(() => undefined);
    return { message: r.decision === "confirm" ? `Confirmed. ${b.email ? "The buyer was emailed." : "This buyer gave no email: call them."}` : `Rejected. The unit is free again. ${b.email ? "The buyer was emailed." : "This buyer gave no email: call them."}` };
  });

  app.get<{ Params: { id: string } }>("/reservations/:id/proof", async (req) => {
    const ctx = capContext(await opts.contextOf(req), "projects");
    const p = await service.proofOf(ctx, req.params.id);
    if (!p.file) throw notFound("This reservation has no payment screenshot.");
    const f = await readPrivateFile(host.config.MEDIA_DIR, "proofs", p.file);
    if (!f) throw notFound("The screenshot file is missing.");
    return { data: { type: f.type, data: f.data.toString("base64"), ref: p.ref } };
  });
}
