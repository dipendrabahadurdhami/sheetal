// A business's requirement form: settings, a requirement with a fee arriving from the website's rules, checking the payment, and that
// only the owning business sees it.
// Rules: runs with the business API tests (throwaway PostgreSQL from platform/test/setup-db.ts).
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
const call = (who: string, method: "GET" | "PUT" | "PATCH", url: string, body?: object) =>
  app.inject({ method, url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${tok[who]}`, "x-tenant-id": ids[`biz-${who}`]! } });

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetal.test" }, "business"));
  const db = app.db!;
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, leads, audit_logs, app_settings, outbound_emails RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  for (const k of ["owner", "other"]) {
    const u = await db.user.create({ data: { email: `${k}@requirements.test`, userName: `rq-${k}`, emailVerifiedAt: new Date() } });
    ids[k] = u.id;
    tok[k] = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
    ids[`biz-${k}`] = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: u.id, name: `${k} Realty`, type: "agency", planId: "agency-business" }))).id;
  }
  ids.lead = (await db.lead.create({ data: { tenantId: ids["biz-owner"], kind: "requirement", name: "Gita", phone: "9811111111", feeStatus: "pending", feeAmount: 500 } })).id;
});
afterAll(async () => { await app.close(); });

describe("Business -> Requirements", () => {
  it("saves the form; a fee needs a QR and extra questions need labels", async () => {
    expect((await call("owner", "PUT", "/requirements/settings", { enabled: true, fee: 500 })).statusCode).toBe(400);
    expect((await call("owner", "PUT", "/requirements/settings", { enabled: true, extra: [{ id: "a", type: "payment", label: "Pay" }] })).statusCode).toBe(422);
    expect((await call("owner", "PUT", "/requirements/settings", { enabled: true, fee: 500, qrUrl: "/pay/fonepay-qr.png", hidden: ["road"], extra: [{ id: "face", type: "single", label: "Facing", opts: ["East", "West"] }], alertUserIds: [ids.owner] })).statusCode).toBe(200);
    const got = (await call("owner", "GET", "/requirements")).json();
    expect(got.meta.settings).toMatchObject({ enabled: true, fee: 500, hidden: ["road"] });
    expect(got.data).toEqual([expect.objectContaining({ name: "Gita", feeStatus: "pending", public: false })]);
  });

  it("lists it only for its own business, and confirming the payment publishes it once", async () => {
    expect((await call("other", "GET", "/requirements")).json().data).toEqual([]);
    expect((await call("other", "PATCH", `/requirements/${ids.lead}`, { fee: "confirmed" })).statusCode).toBe(404);
    expect((await call("owner", "PATCH", `/requirements/${ids.lead}`, { public: true })).statusCode).toBe(400);
    expect((await call("owner", "PATCH", `/requirements/${ids.lead}`, { fee: "confirmed" })).statusCode).toBe(200);
    expect((await call("owner", "PATCH", `/requirements/${ids.lead}`, { fee: "confirmed" })).statusCode).toBe(400);
    expect((await app.db!.lead.findUniqueOrThrow({ where: { id: ids.lead } })).public).toBe(true);
  });
});
