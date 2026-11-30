// Booking a stay on the website: public addresses (no sign-in) for a hotel or stay listing, and the staff address that shows a guest's payment screenshot.
// Where it fits: the business API registers it (business/backend/src/app.ts) with a system context builder, like webmail; the website's listing page
// (website/frontend/src/pages/StayBooking.jsx) calls it.
// How it works:
//   GET  /public/stays/:listingId                 the listing's business, how to pay (its own Fonepay QR, else Sheetal's) and whether it can be booked online
//   GET  /public/stays/:listingId/options         free room types for from/to/adults/children, with night price and total from the calendar
//   POST /public/stays/:listingId/book            the guest's request with their payment screenshot: a "requested" booking that holds the room
//   GET  /hotel/bookings/:id/proof                the screenshot, for staff who can see bookings (front desk confirms or rejects in Bookings)
// Each public call works inside ONE business (the listing's) through a system context, so the hotel rules (free rooms, closed nights, minimum stay,
// no double booking) are the very ones the front desk uses. Rules: only published stay listings of an active hotel or host; never shows other
// guests; a screenshot is a private file read only by that business's staff; rate limits keep bots out.

import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { actorIdOf, type BusinessContext } from "@sheetal/platform/core/context";
import { badRequest, forbidden, notFound } from "@sheetal/platform/core/errors";
import { busOf } from "@sheetal/platform/core/host";
import { capContext } from "@sheetal/platform/core/scope-cap";
import { dbOf } from "@sheetal/platform/db/client";
import { notify, teamWith } from "@sheetal/platform/notify/index";
import { readPrivateFile, savePrivateFile } from "@sheetal/backend-core/lib/files";
import { HotelService } from "./hotel.service.js";

export interface PublicStayOptions {
  contextOf: (req: FastifyRequest) => Promise<BusinessContext>;
  systemContextOf: (tenantId: string, requestId: string) => Promise<BusinessContext>;
}

const STAY_KINDS = ["stay_hotel", "stay_unit"];
const SETTINGS = "workspace.settings.update+workspace.profile.update+workspace.branding.update+workspace.branch.create+workspace.branch.update+workspace.branch.delete";
const SHEETAL_QR = { qr: "/pay/fonepay-qr.png", name: "SHETAL REAL ESTATE PVT LTD", detail: "Terminal 2222410020190905 · NMB Bank, Budhanilkantha" };

/** A business takes bookings on the website only after it switches this on (Bookings → Online booking), so rooms set up for testing never sell. */
export const onlineOn = (settings: unknown) => (settings as { onlineBooking?: boolean } | null)?.onlineBooking === true;

/** How a guest pays this business: its own Fonepay QR when it collects its own money, else Sheetal's. */
export function payTo(settings: unknown, businessName: string) {
  const p = (settings as { payments?: { mode?: string; own?: { fonepay?: { on?: boolean; qr?: string; merchant?: string } } } } | null)?.payments;
  const f = p?.mode === "own" ? p.own?.fonepay : undefined;
  if (f?.on && typeof f.qr === "string" && f.qr.trim()) return { qr: f.qr.trim(), name: businessName, detail: typeof f.merchant === "string" ? f.merchant.trim() : "" };
  return SHEETAL_QR;
}

export async function publicStayRoutes(app: FastifyInstance, opts: PublicStayOptions) {
  const host = app as FastifyInstance & { config: { MEDIA_DIR: string; SITE_URL: string }; mailer: { send: (m: { to: string; subject: string; text: string }) => Promise<unknown> } };
  const db = () => dbOf(app as never);
  const service = new HotelService({ bus: busOf(app, "hotel") });
  const site = host.config.SITE_URL.replace(/\/$/, "");

  /** The published stay listing and its business, or 404. */
  async function stayOf(req: FastifyRequest<{ Params: { listingId: string } }>) {
    const id = Number(req.params.listingId);
    if (!Number.isInteger(id) || id < 1) throw notFound("This place can't be booked online.");
    const found = await db().listing.findFirst({ where: { id, status: "published", kind: { in: STAY_KINDS }, tenantId: { not: null } }, select: { id: true, title: true, branchId: true, tenantId: true } });
    const tenant = found?.tenantId ? await db().tenant.findUnique({ where: { id: found.tenantId }, select: { id: true, name: true, type: true, status: true, settings: true } }) : null;
    if (!found || !tenant || !["hotel", "host"].includes(tenant.type) || ["suspended", "cancelled"].includes(tenant.status)) throw notFound("This place can't be booked online.");
    const l = { ...found, tenant };
    const stays = await db().listing.count({ where: { tenantId: l.tenantId, status: "published", kind: { in: STAY_KINDS } } });
    const ctx = await opts.systemContextOf(l.tenant.id, req.id);
    return { l, t: l.tenant, ctx, ref: { id: l.id, branchId: l.branchId, onlyStay: stays === 1 } };
  }

  app.get<{ Params: { listingId: string } }>("/public/stays/:listingId", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req) => {
    const { l, t, ctx, ref } = await stayOf(req);
    const today = new Date(), tomorrow = new Date(Date.now() + 864e5);
    const ymd = (d: Date) => d.toISOString().slice(0, 10);
    const types = await service.publicOptions(ctx, ref, { from: ymd(today), to: ymd(tomorrow), adults: 1, children: 0 }).catch(() => []);
    return { data: { listingId: l.id, title: l.title, business: t.name, bookable: onlineOn(t.settings) && types.length > 0, types: onlineOn(t.settings) ? types.map((x) => ({ type: x.type, maxGuests: x.maxGuests })) : [], pay: onlineOn(t.settings) ? payTo(t.settings, t.name) : null } };
  });

  app.get<{ Params: { listingId: string } }>("/public/stays/:listingId/options", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const { t, ctx, ref } = await stayOf(req);
    if (!onlineOn(t.settings)) throw notFound("This place doesn't take online bookings yet. Send a message instead.");
    return { data: await service.publicOptions(ctx, ref, req.query) };
  });

  app.post<{ Params: { listingId: string } }>("/public/stays/:listingId/book", { bodyLimit: 12 * 1024 * 1024, config: { rateLimit: { max: 6, timeWindow: "1 hour" } } }, async (req) => {
    const { l, t, ctx, ref } = await stayOf(req);
    if (!onlineOn(t.settings)) throw notFound("This place doesn't take online bookings yet. Send a message instead.");
    const body = (req.body ?? {}) as Record<string, unknown>;
    const proof = z.string().min(16, "Upload the payment screenshot.").max(11 * 1024 * 1024).safeParse(body.proof);
    if (!proof.success) throw badRequest("Upload the payment screenshot.", { proof: ["Upload the payment screenshot."] });
    const file = await savePrivateFile(host.config.MEDIA_DIR, "proofs", Buffer.from(proof.data, "base64"));
    const done = await service.requestOnline(ctx, ref, { ...body, proof: undefined }, file);
    const rs = (n: number) => `Rs. ${n.toLocaleString("en-IN")}`;
    // The guest's own copy, and a heads-up for the people who confirm bookings at that branch.
    if (done.email) await host.mailer.send({ to: done.email, subject: `Booking request ${done.code} at ${t.name}`,
      text: `Namaste ${done.name},\n\nWe received your booking request ${done.code} for ${l.title}: ${done.type}, ${done.from} to ${done.to} (${done.nights} night${done.nights > 1 ? "s" : ""}), ${rs(done.total)}.\n\n${t.name} checks your payment screenshot and confirms the booking, usually within a few hours. We will email you when it is confirmed.\n\n${site}\n\nSheetal Property` }).catch(() => undefined);
    const team = await teamWith(db(), t.id, ["hotel.booking.update"], (body.branchId as string) ?? null).catch(() => [] as string[]);
    await notify(db(), team as string[], { type: "booking", tenantId: t.id, title: `New online booking ${done.code}: payment to check`, message: `${done.name} · ${done.type} · ${done.from} to ${done.to} · ${rs(done.total)}`, link: "/business/bookings" }).catch(() => undefined);
    return { message: `Request sent. Your booking code is ${done.code}. ${t.name} confirms it after checking your payment.`, data: done };
  });

  /** The business's online booking switch: read by anyone who sees bookings, changed only by people who manage the business's settings. */
  app.get("/hotel/online-booking", async (req) => {
    const ctx = capContext(await opts.contextOf(req), "hotel");
    const t = await db().tenant.findUniqueOrThrow({ where: { id: ctx.business.id }, select: { settings: true } });
    return { data: { on: onlineOn(t.settings), canChange: ctx.permissions.can(SETTINGS) } };
  });
  app.put("/hotel/online-booking", async (req) => {
    const ctx = capContext(await opts.contextOf(req), "hotel");
    if (!ctx.permissions.can(SETTINGS)) throw forbidden("Only people who manage the business's settings can switch online booking.");
    const { on } = z.object({ on: z.boolean() }).parse(req.body ?? {});
    const t = await db().tenant.findUniqueOrThrow({ where: { id: ctx.business.id }, select: { settings: true } });
    await db().tenant.update({ where: { id: ctx.business.id }, data: { settings: { ...((t.settings as object | null) ?? {}), onlineBooking: on } } });
    await db().auditLog.create({ data: { actorId: actorIdOf(ctx), tenantId: ctx.business.id, action: on ? "hotel.online_booking.on" : "hotel.online_booking.off", target: ctx.business.name, ip: req.ip } }).catch(() => undefined);
    return { message: on ? "Online booking is on. Guests can book your rooms on your listings." : "Online booking is off. Your listings show Enquire only.", data: { on } };
  });

  /** Front desk's answer to an online booking: confirm (payment seen) or reject (with a reason the guest reads). The guest is emailed either way. */
  app.post<{ Params: { id: string } }>("/hotel/bookings/:id/decide", async (req) => {
    const ctx = capContext(await opts.contextOf(req), "hotel");
    const b = z.object({ decision: z.enum(["confirm", "reject"]), reason: z.string().trim().max(300).optional() }).parse(req.body ?? {});
    const before = await db().booking.findFirst({ where: { id: req.params.id, tenantId: ctx.business.id, deletedAt: null }, select: { status: true, guestName: true, email: true, roomType: true, checkIn: true, checkOut: true, seq: true } });
    if (!before) throw notFound("Booking not found.");
    if (before.status !== "requested") throw badRequest("This booking was already answered.");
    const r = await service.edit(ctx, req.params.id, { status: b.decision === "confirm" ? "confirmed" : "cancelled" });
    const code = (r as { data?: { code?: string } }).data?.code ?? "";
    const d = (x: Date) => x.toISOString().slice(0, 10);
    if (before.email) await host.mailer.send({ to: before.email,
      subject: b.decision === "confirm" ? `Booking ${code} confirmed at ${ctx.business.name}` : `Booking ${code} at ${ctx.business.name} could not be confirmed`,
      text: b.decision === "confirm"
        ? `Namaste ${before.guestName},\n\nYour booking ${code} is confirmed: ${before.roomType}, ${d(before.checkIn)} to ${d(before.checkOut)}.\n\nShow this code at the front desk. See you soon!\n\n${ctx.business.name}`
        : `Namaste ${before.guestName},\n\nWe could not confirm your booking ${code} (${before.roomType}, ${d(before.checkIn)} to ${d(before.checkOut)}).${b.reason ? `\nReason: ${b.reason}` : ""}\n\nIf you paid, the hotel will contact you about the refund. You can also reply to this email.\n\n${ctx.business.name}` }).catch(() => undefined);
    return { message: b.decision === "confirm" ? `Confirmed. ${before.email ? "The guest was emailed." : "This guest gave no email: call them."}` : `Rejected. ${before.email ? "The guest was emailed." : "This guest gave no email: call them."}`, data: (r as { data?: unknown }).data };
  });

  app.get<{ Params: { id: string } }>("/hotel/bookings/:id/proof", async (req) => {
    const ctx = capContext(await opts.contextOf(req), "hotel");
    const p = await service.proofOf(ctx, req.params.id);
    if (!p.file) throw notFound("This booking has no payment screenshot.");
    const f = await readPrivateFile(host.config.MEDIA_DIR, "proofs", p.file);
    if (!f) throw notFound("The screenshot file is missing.");
    return { data: { type: f.type, data: f.data.toString("base64"), ref: p.ref } };
  });
}
