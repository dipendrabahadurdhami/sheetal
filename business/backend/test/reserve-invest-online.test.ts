// Reserve a project unit and invest from the website (apps/projects and apps/investments backend public.routes.ts): a visitor pays the business's Fonepay QR
// and sends the screenshot; the unit is taken (or the pledge recorded) as "requested"; the business sees the screenshot and confirms or rejects; the buyer is emailed.
// Where it fits: runs with the business API tests (throwaway PostgreSQL from platform/test/setup-db.ts): npm run test -w @sheetal/business-api
// Rules covered: off until the business switches it on (owners only); the price and the token come from the server; the last unit goes to one buyer only;
// a screenshot is required and only that business's staff can open it; an answered request can't be answered again; a rejected unit is free again;
// an investment amount below the minimum or above the target is refused.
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
const media = mkdtempSync(join(tmpdir(), "sheetal-reserve-"));
const tok: Record<string, string> = {};
const ids: Record<string, string> = {};
let projectId = 0, investId = 0;
const staff = (who: string, method: "GET" | "POST" | "PUT", url: string, body: object | undefined, tenant: string) =>
  app.inject({ method, url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${tok[who]}`, "x-tenant-id": tenant } });
const pubP = (method: "GET" | "POST", url: string, body?: object) => app.inject({ method, url: `/v1/public/projects/${projectId}${url}`, payload: body });
const pubI = (method: "GET" | "POST", url: string, body?: object) => app.inject({ method, url: `/v1/public/invest/${investId}${url}`, payload: body });
// A tiny real PNG, the "screenshot".
const png = (() => {
  const crc = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(4, 0); head.writeUInt32BE(4, 4); head[8] = 8; head[9] = 2;
  const raw = Buffer.concat(Array.from({ length: 4 }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(12, 0x99)])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
})();
const reserve = (unitId: string, over: object = {}) => ({ unitId, name: "Sita Sharma", phone: "9800000001", email: "sita@buyer.test", proof: png, ref: "FP123", ...over });
const invest = (over: object = {}) => ({ name: "Hari Karki", phone: "9800000002", email: "hari@investor.test", amount: 500000, proof: png, ref: "FP9", ...over });

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetal.test", MEDIA_DIR: media }, "business"));
  const db = app.db!;
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, units, reservations, collections, commitments, listings, outbound_emails, notifications, audit_logs, event_outbox RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  for (const k of ["dev", "sponsor", "other"]) {
    const u = await db.user.create({ data: { email: `${k}@reserve-online.test`, userName: `ro-${k}`, emailVerifiedAt: new Date() } });
    ids[`u${k}`] = u.id;
    tok[k] = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
  }
  ids.dev = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.udev!, name: "Himal Developers", type: "developer", planId: "developer-business" }))).id;
  ids.sponsor = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.usponsor!, name: "Himal Capital", type: "sponsor", planId: "sponsor-business" }))).id;
  ids.other = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.uother!, name: "Other Developers", type: "developer", planId: "developer-business" }))).id;
  await db.tenant.update({ where: { id: ids.dev }, data: { settings: { payments: { mode: "own", own: { fonepay: { on: true, merchant: "HIMAL · terminal 1", qr: "https://sheetal.test/qr.png" } } } } } });
  const b1 = (await db.branch.findFirstOrThrow({ where: { tenantId: ids.dev } })).id;
  const b2 = (await db.branch.findFirstOrThrow({ where: { tenantId: ids.sponsor } })).id;
  projectId = (await db.listing.create({ data: { code: "ER-0951", slug: "himal-heights", tenantId: ids.dev!, branchId: b1, kind: "project", purpose: "sale", category: "Apartment", title: "Himal Heights", status: "published" } })).id;
  investId = (await db.listing.create({ data: { code: "ER-0952", slug: "himal-fund", tenantId: ids.sponsor!, branchId: b2, kind: "invest", purpose: "sale", category: "Fund", title: "Himal Fund", status: "published", price: BigInt(5000000) } })).id;
  expect((await staff("dev", "POST", `/projects/${projectId}/units`, { block: "A", type: "2BHK", price: 8000000, nos: ["101", "102"] }, ids.dev!)).statusCode).toBe(200);
});
afterAll(async () => { await app.close(); });

describe("Reserving a project unit on the website", () => {
  it("stays off until the business sets the booking amount and switches it on (owners only)", async () => {
    expect((await pubP("GET", "")).json().data).toMatchObject({ reservable: false, units: [] });
    const u = await app.db!.unit.findFirstOrThrow({ where: { tenantId: ids.dev, no: "101" } });
    expect((await pubP("POST", "/reserve", reserve(u.id))).statusCode).toBe(404);
    expect((await staff("dev", "GET", "/projects/online-reserve", undefined, ids.dev!)).json().data).toEqual({ on: false, token: 0, canChange: true });
    expect((await staff("dev", "PUT", "/projects/online-reserve", { on: true, token: 0 }, ids.dev!)).statusCode).toBe(400);
    expect((await staff("other", "PUT", "/projects/online-reserve", { on: true, token: 100000 }, ids.dev!)).statusCode).not.toBe(200);
    expect((await staff("dev", "PUT", "/projects/online-reserve", { on: true, token: 100000 }, ids.dev!)).statusCode).toBe(200);
  });

  it("shows the free units with the server's price and the token, and the business's own QR", async () => {
    const info = (await pubP("GET", "")).json().data;
    expect(info).toMatchObject({ reservable: true, business: "Himal Developers", pay: { qr: "https://sheetal.test/qr.png", name: "Himal Developers" } });
    expect(info.units).toEqual([expect.objectContaining({ no: "101", price: 8000000, token: 100000 }), expect.objectContaining({ no: "102", price: 8000000, token: 100000 })]);
  });

  it("refuses a missing screenshot and a unit of another project; sells the last unit to one buyer only", async () => {
    const u = await app.db!.unit.findFirstOrThrow({ where: { tenantId: ids.dev, no: "101" } });
    expect((await pubP("POST", "/reserve", reserve(u.id, { proof: undefined }))).statusCode).toBe(400);
    expect((await pubP("POST", "/reserve", reserve("nope"))).statusCode).toBe(409);
    const [a, b] = await Promise.all([pubP("POST", "/reserve", reserve(u.id)), pubP("POST", "/reserve", reserve(u.id, { name: "Ram Thapa", email: "ram@buyer.test" }))]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    const won = (a.statusCode === 200 ? a : b).json().data;
    expect(won).toMatchObject({ unit: "A101", price: 8000000, token: 100000 });
    const r = await app.db!.reservation.findFirstOrThrow({ where: { tenantId: ids.dev } });
    expect(r).toMatchObject({ status: "requested", paymentRef: "FP123" });
    expect(Number(r.price)).toBe(8000000);
    expect(r.paymentProof).toMatch(/\.png$/);
    ids.reservation = r.id;
    expect((await app.db!.unit.findUniqueOrThrow({ where: { id: u.id } })).status).toBe("reserved");
    expect(await app.db!.outboundEmail.count({ where: { subject: { startsWith: `Reservation request ${won.code}` } } })).toBe(1);
    expect((await pubP("GET", "")).json().data.units.map((x: { no: string }) => x.no)).toEqual(["102"]);
  });

  it("lets only that business's staff see the screenshot, confirms once, and records the token as received", async () => {
    expect((await staff("other", "GET", `/reservations/${ids.reservation}/proof`, undefined, ids.other!)).statusCode).toBe(404);
    expect((await staff("other", "POST", `/reservations/${ids.reservation}/decide`, { decision: "confirm" }, ids.other!)).statusCode).toBe(400);
    const proof = (await staff("dev", "GET", `/reservations/${ids.reservation}/proof`, undefined, ids.dev!)).json().data;
    expect(proof).toMatchObject({ type: "image/png", ref: "FP123" });
    expect((await staff("dev", "POST", `/reservations/${ids.reservation}/collections`, { amount: 5, method: "cash" }, ids.dev!)).statusCode).toBe(400);
    expect((await staff("dev", "POST", `/reservations/${ids.reservation}/decide`, { decision: "confirm" }, ids.dev!)).statusCode).toBe(200);
    const r = await app.db!.reservation.findUniqueOrThrow({ where: { id: ids.reservation }, include: { collections: true } });
    expect(r.status).toBe("reserved");
    expect(r.collections.map((c) => [Number(c.amount), c.method])).toEqual([[100000, "fonepay"]]);
    expect(await app.db!.outboundEmail.count({ where: { to: { in: ["sita@buyer.test", "ram@buyer.test"] }, subject: { contains: "reserved for you" } } })).toBe(1);
    expect((await staff("dev", "POST", `/reservations/${ids.reservation}/decide`, { decision: "reject" }, ids.dev!)).statusCode).toBe(400);
  });

  it("frees the unit again when a request is rejected", async () => {
    const u = await app.db!.unit.findFirstOrThrow({ where: { tenantId: ids.dev, no: "102" } });
    expect((await pubP("POST", "/reserve", reserve(u.id, { name: "Gita Rai", email: "gita@buyer.test" }))).statusCode).toBe(200);
    const id = (await app.db!.reservation.findFirstOrThrow({ where: { tenantId: ids.dev, buyerName: "Gita Rai" } })).id;
    expect((await staff("dev", "POST", `/reservations/${id}/decide`, { decision: "reject", reason: "The payment did not arrive." }, ids.dev!)).statusCode).toBe(200);
    expect((await app.db!.reservation.findUniqueOrThrow({ where: { id } })).status).toBe("cancelled");
    expect((await app.db!.unit.findUniqueOrThrow({ where: { id: u.id } })).status).toBe("available");
    expect((await pubP("GET", "")).json().data.units.map((x: { no: string }) => x.no)).toEqual(["102"]);
  });
});

describe("Investing on the website", () => {
  it("stays off until the business switches it on (owners only)", async () => {
    expect((await pubI("GET", "")).json().data.investable).toBe(false);
    expect((await pubI("POST", "/invest", invest())).statusCode).toBe(404);
    expect((await staff("other", "PUT", "/investments/online-invest", { on: true, min: 100000 }, ids.sponsor!)).statusCode).not.toBe(200);
    expect((await staff("sponsor", "PUT", "/investments/online-invest", { on: true, min: 100000 }, ids.sponsor!)).statusCode).toBe(200);
    expect((await pubI("GET", "")).json().data).toMatchObject({ investable: true, min: 100000, target: 5000000, pay: { name: "SHETAL REAL ESTATE PVT LTD" } });
  });

  it("refuses a missing screenshot, an amount below the minimum or above the target", async () => {
    expect((await pubI("POST", "/invest", invest({ proof: undefined }))).statusCode).toBe(400);
    expect((await pubI("POST", "/invest", invest({ amount: 5000 }))).statusCode).toBe(400);
    expect((await pubI("POST", "/invest", invest({ amount: 9000000 }))).statusCode).toBe(400);
  });

  it("records the request, lets only that business see the screenshot, confirms once and emails the investor", async () => {
    const r = await pubI("POST", "/invest", invest());
    expect(r.statusCode).toBe(200);
    const c = await app.db!.commitment.findFirstOrThrow({ where: { tenantId: ids.sponsor } });
    expect(c).toMatchObject({ status: "requested", paymentRef: "FP9" });
    expect(Number(c.amount)).toBe(500000);
    expect(await app.db!.outboundEmail.count({ where: { to: "hari@investor.test", subject: { startsWith: "Investment request" } } })).toBe(1);
    expect((await staff("other", "GET", `/commitments/${c.id}/proof`, undefined, ids.other!)).statusCode).toBe(404);
    expect((await staff("sponsor", "GET", `/commitments/${c.id}/proof`, undefined, ids.sponsor!)).json().data).toMatchObject({ type: "image/png", ref: "FP9" });
    expect((await staff("sponsor", "POST", `/commitments/${c.id}/decide`, { decision: "confirm" }, ids.sponsor!)).statusCode).toBe(200);
    const after = await app.db!.commitment.findUniqueOrThrow({ where: { id: c.id } });
    expect(after.status).toBe("paid");
    expect(after.paidAt).not.toBeNull();
    expect(await app.db!.outboundEmail.count({ where: { to: "hari@investor.test", subject: { contains: "confirmed" } } })).toBe(1);
    expect((await staff("sponsor", "POST", `/commitments/${c.id}/decide`, { decision: "reject" }, ids.sponsor!)).statusCode).toBe(400);
  });

  it("marks a rejected request rejected, and the investor is emailed", async () => {
    expect((await pubI("POST", "/invest", invest({ name: "Mina Gurung", email: "mina@investor.test", amount: 200000 }))).statusCode).toBe(200);
    const c = await app.db!.commitment.findFirstOrThrow({ where: { tenantId: ids.sponsor, name: "Mina Gurung" } });
    expect((await staff("sponsor", "POST", `/commitments/${c.id}/decide`, { decision: "reject", reason: "No money arrived." }, ids.sponsor!)).statusCode).toBe(200);
    expect((await app.db!.commitment.findUniqueOrThrow({ where: { id: c.id } })).status).toBe("rejected");
    expect(await app.db!.outboundEmail.count({ where: { to: "mina@investor.test", subject: { contains: "could not be confirmed" } } })).toBe(1);
  });
});
