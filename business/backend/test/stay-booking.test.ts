// Booking a stay on the website (apps/hotel/backend/public.routes.ts): a guest sees free rooms with the calendar price, sends a request with the
// payment screenshot, the room is held, the front desk sees the screenshot and confirms or rejects, and the guest is emailed.
// Where it fits: runs with the business API tests (throwaway PostgreSQL from platform/test/setup-db.ts): npm run test -w @sheetal/business-api
// Rules covered: only published stay listings of a hotel; the price comes from the server; the last room goes to one guest only; a screenshot is
// required and only that business's staff can open it; an answered booking can't be answered again; another business can't decide it.
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type {} from "@sheetal/platform/test/setup-db";
import type { FastifyInstance } from "fastify";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { loadConfig } from "@sheetal/platform/core/config";
import { PLANS } from "@sheetal/backend-core/domain/plans";
import { createWorkspace } from "@sheetal/backend-core/modules/accounts/workspace";
import { createSession } from "@sheetal/backend-core/modules/auth/sessions";
import { buildApp } from "../src/app.js";

let app: FastifyInstance;
const media = mkdtempSync(join(tmpdir(), "sheetal-stay-"));
const tok: Record<string, string> = {};
const ids: Record<string, string> = {};
let listingId = 0;
const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const staff = (who: string, method: "GET" | "POST" | "PUT", url: string, body: object | undefined, tenant: string) =>
  app.inject({ method, url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${tok[who]}`, "x-tenant-id": tenant } });
const pub = (method: "GET" | "POST", url: string, body?: object) => app.inject({ method, url: `/v1/public/stays/${listingId}${url}`, payload: body });
// A tiny real PNG, the "screenshot".
const png = (() => {
  const crc = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(4, 0); head.writeUInt32BE(4, 4); head[8] = 8; head[9] = 2;
  const raw = Buffer.concat(Array.from({ length: 4 }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(12, 0x99)])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
})();
const request = (over: object = {}) => ({ from: day(10), to: day(12), adults: 2, children: 0, branchId: ids.branch, type: "Deluxe", name: "Sita Sharma", phone: "9800000001", email: "sita@guest.test", proof: png, ref: "FP123", ...over });

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetal.test", MEDIA_DIR: media }, "business"));
  const db = app.db!;
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, rooms, bookings, listings, outbound_emails, notifications, audit_logs, event_outbox RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  for (const k of ["owner", "other"]) {
    const u = await db.user.create({ data: { email: `${k}@stay-booking.test`, userName: `sb-${k}`, emailVerifiedAt: new Date() } });
    ids[k] = u.id;
    tok[k] = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
  }
  ids.hotel = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Lakeside Inn", type: "hotel", planId: "hotel-business" }))).id;
  ids.other = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.other!, name: "Other Inn", type: "hotel", planId: "hotel-business" }))).id;
  await db.tenant.update({ where: { id: ids.hotel }, data: { settings: { payments: { mode: "own", own: { fonepay: { on: true, merchant: "LAKESIDE INN · terminal 1", qr: "https://sheetal.test/qr.png" } } } } } });
  ids.branch = (await db.branch.findFirstOrThrow({ where: { tenantId: ids.hotel } })).id;
  expect((await staff("owner", "POST", "/rooms", { type: "Deluxe", rate: 5000, nos: ["101"] }, ids.hotel!)).statusCode).toBe(200);
  listingId = (await db.listing.create({ data: { code: "ER-0901", slug: "lakeside-inn", tenantId: ids.hotel!, branchId: ids.branch!, kind: "stay_hotel", purpose: "rent", category: "Hotel", title: "Lakeside Inn, Pokhara", status: "published" } })).id;
});
afterAll(async () => { await app.close(); });

describe("Booking a stay on the website", () => {
  it("stays off until the business switches online booking on (owners only)", async () => {
    expect((await pub("GET", "")).json().data.bookable).toBe(false);
    expect((await pub("GET", `/options?from=${day(10)}&to=${day(12)}&adults=2`)).statusCode).toBe(404);
    expect((await pub("POST", "/book", request())).statusCode).toBe(404);
    expect((await staff("owner", "GET", "/hotel/online-booking", undefined, ids.hotel!)).json().data).toEqual({ on: false, canChange: true });
    expect((await staff("other", "PUT", "/hotel/online-booking", { on: true }, ids.hotel!)).statusCode).not.toBe(200);
    expect((await staff("owner", "PUT", "/hotel/online-booking", { on: true }, ids.hotel!)).statusCode).toBe(200);
    expect((await pub("GET", "")).json().data.bookable).toBe(true);
  });

  it("shows the business, its own Fonepay QR and the free rooms with the calendar price", async () => {
    const info = (await pub("GET", "")).json().data;
    expect(info).toMatchObject({ bookable: true, business: "Lakeside Inn", pay: { qr: "https://sheetal.test/qr.png", name: "Lakeside Inn" } });
    const opts = (await pub("GET", `/options?from=${day(10)}&to=${day(12)}&adults=2`)).json().data;
    expect(opts).toEqual([expect.objectContaining({ type: "Deluxe", free: 1, fits: true, nights: 2, rate: 5000, total: 10000 })]);
  });

  it("refuses a listing that isn't a published stay, a missing screenshot and too many guests", async () => {
    await app.db!.listing.update({ where: { id: listingId }, data: { status: "draft" } });
    expect((await pub("GET", "")).statusCode).toBe(404);
    await app.db!.listing.update({ where: { id: listingId }, data: { status: "published" } });
    expect((await pub("POST", "/book", request({ proof: undefined }))).statusCode).toBe(400);
    expect((await pub("POST", "/book", request({ adults: 5 }))).statusCode).toBe(400);
  });

  it("holds the last room for exactly one of two guests, as requested, with the server's price", async () => {
    const [a, b] = await Promise.all([pub("POST", "/book", request()), pub("POST", "/book", request({ name: "Ram Thapa", email: "ram@guest.test" }))]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    const won = (a.statusCode === 200 ? a : b).json().data;
    expect(won).toMatchObject({ total: 10000, nights: 2 });
    const row = await app.db!.booking.findFirstOrThrow({ where: { tenantId: ids.hotel } });
    expect(row).toMatchObject({ status: "requested", source: "website", rate: 5000, paymentRef: "FP123" });
    expect(row.paymentProof).toMatch(/\.png$/);
    ids.booking = row.id;
    expect(await app.db!.outboundEmail.count({ where: { subject: { startsWith: `Booking request ${won.code}` } } })).toBe(1);
    expect((await pub("GET", `/options?from=${day(10)}&to=${day(12)}&adults=2`)).json().data[0].free).toBe(0);
  });

  it("lets only that business's staff see the screenshot and answer the booking once", async () => {
    expect((await staff("other", "GET", `/hotel/bookings/${ids.booking}/proof`, undefined, ids.other!)).statusCode).toBe(404);
    expect((await staff("other", "POST", `/hotel/bookings/${ids.booking}/decide`, { decision: "confirm" }, ids.other!)).statusCode).toBe(404);
    const proof = (await staff("owner", "GET", `/hotel/bookings/${ids.booking}/proof`, undefined, ids.hotel!)).json().data;
    expect(proof).toMatchObject({ type: "image/png", ref: "FP123" });
    expect(proof.data.length).toBeGreaterThan(20);
    const ok = await staff("owner", "POST", `/hotel/bookings/${ids.booking}/decide`, { decision: "confirm" }, ids.hotel!);
    expect(ok.statusCode).toBe(200);
    expect((await app.db!.booking.findUniqueOrThrow({ where: { id: ids.booking } })).status).toBe("confirmed");
    expect(await app.db!.outboundEmail.count({ where: { to: { in: ["sita@guest.test", "ram@guest.test"] }, subject: { contains: "confirmed" } } })).toBe(1);
    expect((await staff("owner", "POST", `/hotel/bookings/${ids.booking}/decide`, { decision: "reject" }, ids.hotel!)).statusCode).toBe(400);
  });

  it("frees the room again when a request is rejected", async () => {
    const r = await pub("POST", "/book", request({ from: day(20), to: day(21), name: "Gita Rai", email: "gita@guest.test" }));
    expect(r.statusCode).toBe(200);
    const id = (await app.db!.booking.findFirstOrThrow({ where: { tenantId: ids.hotel, guestName: "Gita Rai" } })).id;
    expect((await staff("owner", "POST", `/hotel/bookings/${id}/decide`, { decision: "reject", reason: "The payment did not arrive." }, ids.hotel!)).statusCode).toBe(200);
    expect((await app.db!.booking.findUniqueOrThrow({ where: { id } })).status).toBe("cancelled");
    expect((await pub("GET", `/options?from=${day(20)}&to=${day(21)}&adults=1`)).json().data[0].free).toBe(1);
  });
});
