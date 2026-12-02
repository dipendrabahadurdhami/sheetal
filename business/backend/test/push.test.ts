// Tests of push notifications through the business API on a real test database: registering a device, the on/off switch, and a notice reaching the device.
// Where it fits: backend-core/src/modules/push.ts (routes) + platform/src/push (sending) + platform/src/notify (the trigger). The phone's push service is a stand-in.
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type {} from "@sheetal/platform/test/setup-db";
import type { FastifyInstance } from "fastify";
import { createECDH, randomBytes } from "node:crypto";
import { loadConfig } from "@sheetal/platform/core/config";
import { PLANS } from "@sheetal/backend-core/domain/plans";
import { createWorkspace } from "@sheetal/backend-core/modules/accounts/workspace";
import { createSession } from "@sheetal/backend-core/modules/auth/sessions";
import { notify } from "@sheetal/platform/notify/index";
import { PushService, setPushHook } from "@sheetal/platform/push/service";
import { makeVapidKeys } from "@sheetal/platform/push/webpush";
import { buildApp } from "../src/app.js";

let app: FastifyInstance;
const tok: Record<string, string> = {};
const ids: Record<string, string> = {};
const posted: string[] = [];
const call = (who: string, method: "GET" | "POST" | "PUT" | "DELETE", url: string, body?: object) =>
  app.inject({ method, url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${tok[who]}`, "x-tenant-id": ids.agency! } });
const vapid = makeVapidKeys();
const fakeFetch = (async (url: string) => { posted.push(String(url)); return new Response(null, { status: String(url).endsWith("/gone") ? 410 : 201 }); }) as never;
const browserSub = (name: string) => { const e = createECDH("prime256v1"); e.generateKeys(); return { kind: "webpush", token: `https://push.example.test/${name}`, p256dh: e.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url"), platform: "windows" }; };

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetal.test" }, "business"));
  const db = app.db!;
  const svc = new PushService(db, async () => ({ vapid: { ...vapid, subject: "mailto:a@b.test" } }), fakeFetch);
  setPushHook((u, n) => svc.send(u, n));
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, device_tokens, push_prefs RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  for (const k of ["owner", "staff"]) {
    const u = await db.user.create({ data: { email: `${k}@push.test`, userName: k, emailVerifiedAt: new Date() } });
    ids[k] = u.id;
    tok[k] = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
  }
  ids.agency = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Push Realty", type: "agency", planId: "agency-business" }))).id;
});
afterAll(async () => { setPushHook(null); await app.close(); });

describe("push devices and the switch", () => {
  it("shows what the app needs, with no secret", async () => {
    const r = (await call("owner", "GET", "/push")).json().data;
    expect(r).toMatchObject({ enabled: true, devices: [] });
    expect(JSON.stringify(r)).not.toContain(vapid.privateKey);
  });

  it("registers a device, keeps it once, and lists it for its owner only", async () => {
    const sub = browserSub("owner-pc");
    expect((await call("owner", "POST", "/push/devices", sub)).statusCode).toBe(200);
    await call("owner", "POST", "/push/devices", sub);   // the same device again changes nothing
    expect((await call("owner", "GET", "/push")).json().data.devices).toHaveLength(1);
    expect((await call("staff", "GET", "/push")).json().data.devices).toHaveLength(0);
    expect((await call("owner", "POST", "/push/devices", { kind: "webpush", token: "http://insecure.test/x", p256dh: "x", auth: "y" })).statusCode).toBe(422);
    expect((await call("owner", "POST", "/push/devices", { kind: "fcm", token: "short" })).statusCode).toBe(422);
  });

  it("sends a notice to the device, not to people with push off, and drops a device the service says is gone", async () => {
    await call("staff", "POST", "/push/devices", browserSub("staff-phone"));
    await call("owner", "POST", "/push/devices", browserSub("gone"));
    posted.length = 0;
    await notify(app.db!, [ids.owner, ids.staff], { type: "lead", title: "New lead", link: "/business/inbox", tenantId: ids.agency });
    await new Promise((r) => setTimeout(r, 300));
    expect(posted.sort()).toEqual(["https://push.example.test/gone", "https://push.example.test/owner-pc", "https://push.example.test/staff-phone"]);
    expect((await call("owner", "GET", "/push")).json().data.devices).toHaveLength(1);   // "gone" was removed

    expect((await call("staff", "PUT", "/push/settings", { enabled: false })).json().data.enabled).toBe(false);
    posted.length = 0;
    await notify(app.db!, [ids.staff], { type: "lead", title: "Second", tenantId: ids.agency });
    await new Promise((r) => setTimeout(r, 300));
    expect(posted).toEqual([]);                                                          // off = no push
    expect(await app.db!.notification.count({ where: { userId: ids.staff } })).toBe(2);  // the bell still fills
    await call("staff", "PUT", "/push/settings", { enabled: true });
    expect((await call("staff", "GET", "/push")).json().data.enabled).toBe(true);
  });

  it("removes a device on request, only the caller's own", async () => {
    expect((await call("staff", "DELETE", "/push/devices", { token: "https://push.example.test/owner-pc" })).json().data.removed).toBe(0);
    expect((await call("owner", "DELETE", "/push/devices", { token: "https://push.example.test/owner-pc" })).json().data.removed).toBe(1);
  });

  it("needs a signed-in person", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/push" })).statusCode).toBe(401);
  });
});
