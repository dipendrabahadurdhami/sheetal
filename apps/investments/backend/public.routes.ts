// Invest in an investment listing on the website: public addresses (no sign-in), and the staff addresses that answer a request.
// Where it fits: the business API registers it (business/backend/src/app.ts) with a system context builder, like the stay booking; the website's listing page
// (website/frontend/src/components/InvestOnline.jsx) calls it.
// How it works:
//   GET  /public/invest/:listingId            the offering, the smallest amount, and how to pay (the business's Fonepay QR, else Sheetal's)
//   POST /public/invest/:listingId/invest     the investor's amount and details with their payment screenshot: a "requested" pledge
//   GET  /investments/online-invest           the business's switch and smallest amount; PUT changes it (people who manage settings)
//   POST /commitments/:id/decide              confirm (money seen: paid) or reject; the investor is emailed either way
//   GET  /commitments/:id/proof               the screenshot, for staff who see offerings
// Rules: the amount is checked on the server (not below the business's smallest, not above the offering's target); off by default per business; only published
// investment listings of an active business; the screenshot is a private file; rate limits keep bots out. The older "Raise funds online" pledge (no payment) is unchanged.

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
import { InvestmentService } from "./investment.service.js";
import { publishedInvestment } from "./repositories.js";

export interface PublicInvestOptions {
  contextOf: (req: FastifyRequest) => Promise<BusinessContext>;
  systemContextOf: (tenantId: string, requestId: string) => Promise<BusinessContext>;
}

const rs = (n: number) => `Rs. ${n.toLocaleString("en-IN")}`;

export async function publicInvestRoutes(app: FastifyInstance, opts: PublicInvestOptions) {
  const host = app as FastifyInstance & { config: { MEDIA_DIR: string; SITE_URL: string }; mailer: { send: (m: { to: string; subject: string; text: string }) => Promise<unknown> } };
  const db = () => dbOf(app as never);
  const service = new InvestmentService({ bus: busOf(app, "investments"), mailer: () => host.mailer });
  const site = host.config.SITE_URL.replace(/\/$/, "");

  /** The published investment listing and its business, or 404. */
  async function offeringOf(req: FastifyRequest<{ Params: { listingId: string } }>) {
    const id = Number(req.params.listingId);
    if (!Number.isInteger(id) || id < 1) throw notFound("This can't be invested in online.");
    const found = await db().listing.findFirst({ where: { id, status: "published", kind: "invest", tenantId: { not: null } }, select: { tenantId: true } });
    const tenant = found?.tenantId ? await db().tenant.findUnique({ where: { id: found.tenantId }, select: { id: true, name: true, status: true, settings: true } }) : null;
    if (!tenant || ["suspended", "cancelled"].includes(tenant.status)) throw notFound("This can't be invested in online.");
    const ctx = await opts.systemContextOf(tenant.id, req.id);
    const l = await publishedInvestment(ctx, id);
    if (!l) throw notFound("This can't be invested in online.");
    return { l, t: tenant, ctx, sw: onlineSwitch(tenant.settings, "onlineInvest") };
  }

  app.get<{ Params: { listingId: string } }>("/public/invest/:listingId", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req) => {
    const { l, t, sw } = await offeringOf(req);
    return { data: { listingId: l.id, title: l.title, business: t.name, investable: sw.on, min: sw.on ? Math.max(sw.min, 1) : 0, target: sw.on && l.price ? Number(l.price) : 0, pay: sw.on ? payTo(t.settings, t.name) : null } };
  });

  app.post<{ Params: { listingId: string } }>("/public/invest/:listingId/invest", { bodyLimit: 12 * 1024 * 1024, config: { rateLimit: { max: 6, timeWindow: "1 hour" } } }, async (req) => {
    const { l, t, ctx, sw } = await offeringOf(req);
    if (!sw.on) throw notFound("This business doesn't take online investments yet. Send a message instead.");
    const body = (req.body ?? {}) as Record<string, unknown>;
    const proof = z.string().min(16, "Upload the payment screenshot.").max(11 * 1024 * 1024).safeParse(body.proof);
    if (!proof.success) throw badRequest("Upload the payment screenshot.", { proof: ["Upload the payment screenshot."] });
    const file = await savePrivateFile(host.config.MEDIA_DIR, "proofs", Buffer.from(proof.data, "base64"));
    const done = await service.requestOnline(ctx, l, Math.max(sw.min, 1), { ...body, proof: undefined }, file);
    if (done.email) await host.mailer.send({ to: done.email, subject: `Investment request for ${l.title}`,
      text: `Namaste ${done.name},\n\nWe received your investment of ${rs(done.amount)} in ${l.title} (${l.code}).\n\n${t.name} checks your payment screenshot and confirms, usually within a day. We will email you when it is confirmed.\n\n${site}\n\nSheetal Property` }).catch(() => undefined);
    const team = await teamWith(db(), t.id, ["investments.offering.update", "investments.investor.read"], l.branchId).catch(() => [] as string[]);
    await notify(db(), team as string[], { type: "booking", tenantId: t.id, title: `New online investment ${rs(done.amount)}: payment to check`, message: `${done.name} · ${l.title}`, link: "/business/investors" }).catch(() => undefined);
    return { message: `Request sent. ${t.name} confirms it after checking your payment.`, data: { amount: done.amount, email: done.email, title: l.title } };
  });

  /** The business's switch and smallest amount: read by anyone who sees investors, changed only by people who manage the business's settings. */
  app.get("/investments/online-invest", async (req) => {
    const ctx = capContext(await opts.contextOf(req), "investments");
    const t = await db().tenant.findUniqueOrThrow({ where: { id: ctx.business.id }, select: { settings: true } });
    const sw = onlineSwitch(t.settings, "onlineInvest");
    return { data: { on: sw.on, min: sw.min, canChange: ctx.permissions.can(SETTINGS_PERMS) } };
  });
  app.put("/investments/online-invest", async (req) => {
    const ctx = capContext(await opts.contextOf(req), "investments");
    if (!ctx.permissions.can(SETTINGS_PERMS)) throw forbidden("Only people who manage the business's settings can switch online investing.");
    const b = z.object({ on: z.boolean(), min: z.number().int().min(0).max(1e12) }).parse(req.body ?? {});
    const t = await db().tenant.findUniqueOrThrow({ where: { id: ctx.business.id }, select: { settings: true } });
    await db().tenant.update({ where: { id: ctx.business.id }, data: { settings: { ...((t.settings as object | null) ?? {}), onlineInvest: { on: b.on, min: b.min } } } });
    await db().auditLog.create({ data: { actorId: actorIdOf(ctx), tenantId: ctx.business.id, action: b.on ? "investments.online_invest.on" : "investments.online_invest.off", target: ctx.business.name, ip: req.ip } }).catch(() => undefined);
    return { message: b.on ? "Online investing is on. Visitors can invest and pay the QR on your investment listings." : "Online investing is off. Your investment listings show Enquire only.", data: { on: b.on, min: b.min } };
  });

  /** The business's answer to an online request: confirm (money seen) or reject (with a reason the investor reads). The investor is emailed either way. */
  app.post<{ Params: { id: string } }>("/commitments/:id/decide", async (req) => {
    const ctx = capContext(await opts.contextOf(req), "investments");
    const r = await service.decide(ctx, req.params.id, req.body ?? {});
    const c = r.before;
    const amount = rs(Number(c.amount));
    if (c.email) await host.mailer.send({ to: c.email,
      subject: r.decision === "confirm" ? `Your investment of ${amount} is confirmed` : `Your investment request of ${amount} could not be confirmed`,
      text: r.decision === "confirm"
        ? `Namaste ${c.name},\n\nYour payment of ${amount} was received. ${ctx.business.name} will contact you with the agreement and updates.\n\n${ctx.business.name}`
        : `Namaste ${c.name},\n\nWe could not confirm your investment request of ${amount}.${r.reason ? `\nReason: ${r.reason}` : ""}\n\nIf you paid, ${ctx.business.name} will contact you about the refund. You can also reply to this email.\n\n${ctx.business.name}` }).catch(() => undefined);
    return { message: r.decision === "confirm" ? `Confirmed. ${c.email ? "The investor was emailed." : "This investor gave no email: call them."}` : `Rejected. ${c.email ? "The investor was emailed." : "This investor gave no email: call them."}` };
  });

  app.get<{ Params: { id: string } }>("/commitments/:id/proof", async (req) => {
    const ctx = capContext(await opts.contextOf(req), "investments");
    const p = await service.proofOf(ctx, req.params.id);
    if (!p.file) throw notFound("This pledge has no payment screenshot.");
    const f = await readPrivateFile(host.config.MEDIA_DIR, "proofs", p.file);
    if (!f) throw notFound("The screenshot file is missing.");
    return { data: { type: f.type, data: f.data.toString("base64"), ref: p.ref } };
  });
}
