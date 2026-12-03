// "Continue with Facebook" sign-in: new account with its business, return again with the same Facebook account, and the refusals.
// Rules: Facebook is a stand-in fetch; runs with the website API tests (throwaway PostgreSQL from platform/test/setup-db.ts).
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import type {} from "@sheetal/platform/test/setup-db";
import type { FastifyInstance } from "fastify";
import { loadConfig } from "@sheetal/platform/core/config";
import { PLANS } from "@sheetal/backend-core/domain/plans";
import { buildApp } from "../src/app.js";

let app: FastifyInstance;
let on = true;
let me: Record<string, unknown> = {};
let n = 0;
const ip = () => `10.9.0.${++n}`;
const fake = (async (url: unknown) => new Response(JSON.stringify(String(url).includes("/oauth/access_token") ? { access_token: "t" } : me), { status: 200 })) as unknown as typeof fetch;

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetalproperty.com", API_URL: "https://api.sheetalproperty.com" }),
    { facebook: async () => (on ? { appId: "974587395609439", appSecret: "shh" } : null), fetch: fake });
  for (const p of PLANS) await app.db!.plan.upsert({ where: { id: p.id }, create: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort }, update: {} });
});
afterAll(async () => { await app.close(); });
beforeEach(async () => {
  on = true; me = { id: "111", email: "Hari@Example.com", name: "Hari Rai" };
  await app.db!.$executeRawUnsafe(`TRUNCATE users, tenants, audit_logs RESTART IDENTITY CASCADE`);
});

async function go(query = "") {
  const start = await app.inject({ method: "GET", url: `/v1/auth/facebook/start${query}`, remoteAddress: ip() });
  const loc = new URL(String(start.headers.location));
  const state = loc.searchParams.get("state");
  const done = await app.inject({ method: "GET", url: `/v1/auth/facebook/callback?code=c&state=${state}`, remoteAddress: ip(), headers: { cookie: String(start.headers["set-cookie"]).split(";")[0]! } });
  return { loc, to: String(done.headers.location) };
}

describe("Continue with Facebook (sign-in)", () => {
  it("creates an account with its business, and the same Facebook account signs in again", async () => {
    const a = await go("?from=business&type=hotel&name=Hari%20Lodge");
    expect(a.loc.searchParams.get("redirect_uri")).toBe("https://api.sheetalproperty.com/v1/auth/facebook/callback");
    expect(a.to).toContain("/business/#google_token=");
    expect((await app.db!.tenant.findMany()).map((t) => [t.name, t.type])).toEqual([["Hari Lodge", "hotel"]]);
    expect((await go()).to).toContain("/google-signin#token=");
    expect(await app.db!.user.count()).toBe(1);
  });
  it("never takes over an account it did not create, and never signs in staff", async () => {
    await app.db!.user.create({ data: { email: "hari@example.com", userName: "Hari", passwordHash: "x" } });
    expect((await go()).to).toContain("#error=exists&via=facebook");
    await app.db!.user.update({ where: { email: "hari@example.com" }, data: { platformRole: "super_admin" } });
    expect((await go()).to).toContain("#error=staff");
  });
  it("refuses a different Facebook account with the same email, a missing email, and is off unless switched on", async () => {
    await go();
    me = { ...me, id: "222" };
    expect((await go()).to).toContain("#error=exists");
    me = { id: "333" };
    expect((await go()).to).toContain("#error=noemail");
    on = false;
    const off = await app.inject({ method: "GET", url: "/v1/auth/facebook/start", remoteAddress: ip() });
    expect(String(off.headers.location)).toContain("#error=off");
    expect((await app.inject({ method: "GET", url: "/v1/site", remoteAddress: ip() })).json().data.facebookSignIn).toBe(false);
  });
});
