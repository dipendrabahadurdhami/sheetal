import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type {} from "@sheetal/platform/test/setup-db";
import type { FastifyInstance } from "fastify";
import { loadConfig } from "@sheetal/platform/core/config";
import { PLANS } from "@sheetal/backend-core/domain/plans";
import { createWorkspace } from "@sheetal/backend-core/modules/accounts/workspace";
import { createSession } from "@sheetal/backend-core/modules/auth/sessions";
import { buildApp } from "../src/app.js";

// Inviting one person into several of the owner's businesses at once: one email, one accept, a member of every one.
let app: FastifyInstance;
const tok: Record<string, string> = {};
const ids: Record<string, string> = {};
const call = (who: string, url: string, body?: object, tenant = ids.main) =>
  app.inject({ method: body ? "POST" : "GET", url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${tok[who]}`, ...(tenant ? { "x-tenant-id": tenant } : {}) } });

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetal.test" }, "business"));
  const db = app.db!;
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, outbound_emails, audit_logs RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  for (const k of ["owner", "ram", "stranger"]) {
    const u = await db.user.create({ data: { email: `${k}@many.test`, userName: k, emailVerifiedAt: new Date() } });
    ids[k] = u.id;
    tok[k] = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
  }
  ids.main = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Main Realty", type: "agency", planId: "agency-business" }))).id;
  ids.hotel = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Lake Hotel", type: "hotel", planId: "hotel-business" }))).id;
  ids.theirs = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.stranger!, name: "Not Yours", type: "agency" }))).id;
  await db.tenant.updateMany({ data: { status: "active" } });
});
afterAll(async () => { await app.close(); });

describe("invite into several businesses", () => {
  it("only into businesses the inviter owns", async () => {
    const manager = (await app.db!.role.findFirstOrThrow({ where: { tenantId: ids.main, key: "manager" } })).id;
    const r = await call("owner", "/team/invites", { invites: [{ email: "ram@many.test", roleId: manager, alsoIn: [ids.theirs] }] });
    expect(r.statusCode).toBe(403);
  });

  it("one email, one accept: a member of both, with the same role", async () => {
    const db = app.db!;
    const manager = (await db.role.findFirstOrThrow({ where: { tenantId: ids.main, key: "manager" } })).id;
    expect((await call("owner", "/team/invites", { invites: [{ email: "ram@many.test", roleId: manager, alsoIn: [ids.hotel] }] })).statusCode).toBe(200);
    const mails = await db.outboundEmail.findMany({ where: { to: "ram@many.test" } });
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toMatch(/Lake Hotel/);
    const token = mails[0]!.text.match(/token=([A-Za-z0-9_-]+)/)![1]!;
    expect((await call("ram", "/invites/accept", { token }, "")).statusCode).toBe(200);
    const ms = await db.membership.findMany({ where: { userId: ids.ram, status: "active" }, include: { role: true } });
    expect(ms.map((m) => [m.tenantId, m.role.key]).sort()).toEqual([[ids.main, "manager"], [ids.hotel, "manager"]].sort());
  });
});
