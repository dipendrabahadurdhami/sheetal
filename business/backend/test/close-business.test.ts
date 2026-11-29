import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type {} from "@sheetal/platform/test/setup-db";
import type { FastifyInstance } from "fastify";
import { loadConfig } from "@sheetal/platform/core/config";
import { PLANS } from "@sheetal/backend-core/domain/plans";
import { createWorkspace } from "@sheetal/backend-core/modules/accounts/workspace";
import { createSession } from "@sheetal/backend-core/modules/auth/sessions";
import { buildApp } from "../src/app.js";

// Deleting a business (owners only, the name typed to confirm): members lose access, listings leave the website, the data is kept for a restore.
let app: FastifyInstance;
const tok: Record<string, string> = {};
const ids: Record<string, string> = {};
const call = (who: string, url: string, body?: object, tenant = ids.biz) =>
  app.inject({ method: body ? "POST" : "GET", url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${tok[who]}`, ...(tenant ? { "x-tenant-id": tenant } : {}) } });

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetal.test" }, "business"));
  const db = app.db!;
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, app_settings, notifications, audit_logs, listings RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  for (const k of ["owner", "agent"]) {
    const u = await db.user.create({ data: { email: `${k}@close.test`, userName: k, emailVerifiedAt: new Date() } });
    ids[k] = u.id;
    tok[k] = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
  }
  ids.biz = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Lake Stays", type: "host", planId: "host-business" }))).id;
  ids.other = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Main Realty", type: "agency", planId: "agency-business" }))).id;
  await db.tenant.updateMany({ data: { status: "active" } });
  await db.membership.create({ data: { tenantId: ids.biz!, userId: ids.agent!, roleId: (await db.role.findFirstOrThrow({ where: { tenantId: ids.biz, key: { not: "owner" } } })).id, status: "active" } });
  await db.listing.create({ data: { code: "LS-0001", slug: "lake-home", tenantId: ids.biz!, kind: "stay_unit", purpose: "rent", category: "Stay", title: "Lake home", status: "published" } });
});
afterAll(async () => { await app.close(); });

describe("delete a business", () => {
  it("only an owner, and only with the exact name", async () => {
    expect((await call("agent", "/workspace/close", { confirm: "Lake Stays" })).statusCode).toBe(403);
    const wrong = await call("owner", "/workspace/close", { confirm: "Lake" });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().message).toMatch(/Lake Stays/);
  });

  it("closes it: gone from the list, listings off the website, other businesses untouched, data kept", async () => {
    const r = await call("owner", "/workspace/close", { confirm: "lake stays" });
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toMatchObject({ members: 2, listings: 1 });
    const db = app.db!;
    expect((await db.tenant.findUniqueOrThrow({ where: { id: ids.biz } })).status).toBe("cancelled");
    expect((await db.listing.findUniqueOrThrow({ where: { code: "LS-0001" } })).status).toBe("archived");
    expect(await db.membership.count({ where: { tenantId: ids.biz, status: "active" } })).toBe(0);
    expect(await db.membership.count({ where: { tenantId: ids.other, status: "active" } })).toBe(1);
    // The owner's switcher no longer lists it (a fresh sign-in reads the memberships again).
    tok.owner2 = await createSession(app, ids.owner!, { ip: "127.0.0.1", headers: {} } as never);
    const list = (await call("owner2", "/workspaces", undefined, "")).json().data.workspaces.map((w: { name: string }) => w.name);
    expect(list).toEqual(["Main Realty"]);
    const settings = (await db.tenant.findUniqueOrThrow({ where: { id: ids.biz } })).settings as { closed?: { members: string[]; listings: unknown[] } };
    expect(settings.closed?.members).toHaveLength(2);
    expect(settings.closed?.listings).toEqual([[expect.any(Number), "published"]]);
  });
});
