// The housekeeping board (apps/hotel/backend/housekeeping.ts + hotel.service.ts): room states clean / in progress / dirty / out of order, a guest in the room, who is cleaning,
// and the log of every change. Check-out makes a room dirty by itself; a room that isn't clean can't be checked into; housekeepers move rooms but only managers give them out.
// Where it fits: business API tests (throwaway PostgreSQL from platform/test/setup-db.ts): npm run test -w @sheetal/business-api
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type {} from "@sheetal/platform/test/setup-db";
import type { FastifyInstance } from "fastify";
import { loadConfig } from "@sheetal/platform/core/config";
import { PLANS } from "@sheetal/backend-core/domain/plans";
import { createWorkspace } from "@sheetal/backend-core/modules/accounts/workspace";
import { createSession } from "@sheetal/backend-core/modules/auth/sessions";
import { buildApp } from "../src/app.js";

let app: FastifyInstance;
const tok: Record<string, string> = {};
const ids: Record<string, string> = {};
const room: Record<string, { id: string; version: number }> = {};
const call = (who: string, method: "GET" | "POST" | "PATCH", url: string, body?: object, tenant = ids.biz!) =>
  app.inject({ method, url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${tok[who]}`, "x-tenant-id": tenant } });
const day = (n: number) => new Date(Date.now() + n * 864e5 + 345 * 60_000).toISOString().slice(0, 10);
const board = async (who = "owner") => (await call(who, "GET", "/housekeeping")).json().data as { rooms: { id: string; no: string; state: string; assignee: string | null; assigneeId: string | null; guest: string | null; version: number; note: string | null }[]; counts: Record<string, number>; canAssign: boolean; people: { id: string }[] };
const state = async (no: string) => (await board()).rooms.find((r) => r.no === no)!;
const move = async (who: string, no: string, body: object) => { const r = await state(no); return call(who, "PATCH", `/rooms/${r.id}`, { ...body, version: r.version }); };

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetal.test" }, "business"));
  const db = app.db!;
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, rooms, bookings, housekeeping_log, audit_logs, event_outbox RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  for (const k of ["owner", "hk", "nobody", "other"]) {
    const u = await db.user.create({ data: { email: `${k}@hk.test`, userName: k, firstName: k[0]!.toUpperCase() + k.slice(1), emailVerifiedAt: new Date() } });
    ids[k] = u.id;
    tok[k] = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
  }
  ids.biz = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Lakeside Inn", type: "hotel", planId: "hotel-pro" }))).id;
  ids.otherBiz = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.other!, name: "Other Inn", type: "hotel", planId: "hotel-pro" }))).id;
  const roleOf = async (key: string) => db.role.findFirstOrThrow({ where: { tenantId: ids.biz, key } });
  await db.membership.create({ data: { tenantId: ids.biz!, userId: ids.hk!, roleId: (await roleOf("housekeeping")).id, status: "active" } });
  const none = await db.role.create({ data: { tenantId: ids.biz!, key: "no_hotel", name: "No hotel", perms: ["workspace.overview.read:all"] } });
  await db.membership.create({ data: { tenantId: ids.biz!, userId: ids.nobody!, roleId: none.id, status: "active" } });
  expect((await call("owner", "POST", "/rooms", { type: "Deluxe", rate: 5000, nos: ["101", "102", "103"] })).statusCode).toBe(200);
});
afterAll(async () => { await app.close(); });

describe("The housekeeping board", () => {
  it("shows every room by state, to people who may see rooms only", async () => {
    const b = await board();
    expect(b.rooms.map((r) => r.no)).toEqual(["101", "102", "103"]);
    expect(b.counts).toMatchObject({ vacant: 3, dirty: 0, cleaning: 0, blocked: 0, occupied: 0 });
    expect(b.canAssign).toBe(true);
    expect((await call("hk", "GET", "/housekeeping")).statusCode).toBe(200);
    expect((await board("hk")).canAssign).toBe(false);
    expect((await call("nobody", "GET", "/housekeeping")).statusCode).toBe(403);
    expect((await call("nobody", "GET", "/housekeeping/log")).statusCode).toBe(403);
  });

  it("lets a housekeeper move a room dirty → in progress → clean; managers give rooms out, housekeepers can't", async () => {
    expect((await move("hk", "101", { status: "dirty" })).statusCode).toBe(200);
    expect((await move("hk", "101", { assigneeId: ids.hk })).statusCode).toBe(403);
    expect((await move("owner", "101", { assigneeId: "nobody-here" })).statusCode).toBe(400);
    expect((await move("owner", "101", { assigneeId: ids.hk })).statusCode).toBe(200);
    expect(await state("101")).toMatchObject({ state: "dirty", assignee: "Hk", assigneeId: ids.hk });
    expect((await move("hk", "101", { status: "cleaning" })).json().message).toBe("Cleaning started.");
    expect((await state("101")).assignee).toBe("Hk");   // still hers while she cleans
    expect((await move("hk", "101", { status: "vacant", note: "Fresh sheets" })).json().message).toBe("Room is ready.");
    expect(await state("101")).toMatchObject({ state: "vacant", assigneeId: null, note: "Fresh sheets" });   // finished: nobody is left on it
  });

  it("keeps a log of every change, newest first, with who did it and why", async () => {
    const log = (await call("owner", "GET", "/housekeeping/log?roomId=" + (await state("101")).id)).json().data as { from: string | null; to: string; by: string; note: string | null; assignee: string | null; toWord: string }[];
    expect(log.map((l) => [l.from, l.to])).toEqual([["cleaning", "vacant"], ["dirty", "cleaning"], ["dirty", "dirty"], ["vacant", "dirty"]]);
    expect(log[0]).toMatchObject({ by: "Hk", note: "Fresh sheets", toWord: "Clean" });
    expect(log[2]).toMatchObject({ assignee: "Hk" });   // the manager gave it to her
    expect((await call("owner", "GET", "/housekeeping/log")).json().data.length).toBe(4);
  });

  it("needs a reason for out of order, and a room that isn't clean can't be checked into", async () => {
    expect((await move("hk", "102", { status: "blocked" })).statusCode).toBe(400);
    expect((await move("hk", "102", { status: "blocked", note: "Leaking tap" })).statusCode).toBe(200);
    const bk = (await call("owner", "POST", "/bookings", { type: "Deluxe", guest: "Ram Thapa", from: day(0), to: day(1) })).json().data;
    const r102 = await state("102");
    const refused = await call("owner", "POST", `/bookings/${bk.id}/check-in`, { roomId: r102.id, idChecked: true });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().message).toMatch(/out of order/);
    await move("hk", "102", { status: "cleaning" });
    expect((await call("owner", "POST", `/bookings/${bk.id}/check-in`, { roomId: r102.id, idChecked: true })).json().message).toMatch(/isn't ready \(in progress\)/);
    await move("hk", "102", { status: "vacant" });
    ids.booking = bk.id;
  });

  it("shows a guest in the room, refuses to change it, and makes the room dirty at check-out, with the log to say so", async () => {
    const r102 = await state("102");
    expect((await call("owner", "POST", `/bookings/${ids.booking}/check-in`, { roomId: r102.id, idChecked: true })).statusCode).toBe(200);
    expect(await state("102")).toMatchObject({ state: "occupied", guest: "Ram Thapa" });
    expect((await board()).counts.occupied).toBe(1);
    expect((await move("hk", "102", { status: "dirty" })).statusCode).toBe(400);
    const due = (await call("owner", "GET", `/bookings/${ids.booking}`)).json().data.bill.due as number;
    expect((await call("owner", "POST", `/bookings/${ids.booking}/payments`, { method: "cash", amount: due })).statusCode).toBe(200);
    expect((await call("owner", "POST", `/bookings/${ids.booking}/check-out`)).statusCode).toBe(200);
    expect((await state("102")).state).toBe("dirty");
    const log = (await call("owner", "GET", `/housekeeping/log?roomId=${r102.id}&take=2`)).json().data as { from: string; to: string; note: string }[];
    expect(log[0]).toMatchObject({ from: "occupied", to: "dirty", note: "Ram Thapa checked out" });
    expect(log[1]).toMatchObject({ from: "vacant", to: "occupied", note: "Ram Thapa checked in" });
  });

  it("never shows another business's rooms or log", async () => {
    expect((await call("other", "GET", "/housekeeping", undefined, ids.otherBiz!)).json().data.rooms).toEqual([]);
    expect((await call("other", "GET", "/housekeeping/log", undefined, ids.otherBiz!)).json().data).toEqual([]);
    const r = await state("103");
    expect((await call("other", "PATCH", `/rooms/${r.id}`, { status: "dirty" }, ids.otherBiz!)).statusCode).toBe(404);
  });
});
