// "Continue with Facebook" on the Channels page: off until Sheetal saves its Meta app; start gives Facebook's sign-in address; the returned code is
// swapped for the person's pages (tokens never sent to the browser); connecting subscribes the page and saves a sealed token; another business or a
// tampered value is refused. Meta is a stand-in fetch.
// Rules: runs with the business API tests (needs the throwaway PostgreSQL started by platform/test/setup-db.ts).
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type {} from "@sheetal/platform/test/setup-db";
import type { FastifyInstance } from "fastify";
import { loadConfig } from "@sheetal/platform/core/config";
import { Vault } from "@sheetal/platform/auth/vault";
import { PLANS } from "@sheetal/backend-core/domain/plans";
import { createWorkspace } from "@sheetal/backend-core/modules/accounts/workspace";
import { createSession } from "@sheetal/backend-core/modules/auth/sessions";
import { buildApp } from "../src/app.js";
import { dialogUrl, pagesFor } from "../../../apps/workspace/backend/facebook.js";

let app: FastifyInstance;
const tok: Record<string, string> = {};
const ids: Record<string, string> = {};
const asked: string[] = [];
const meta = (async (url: string, init?: { method?: string }) => {
  asked.push(`${init?.method ?? "GET"} ${url}`);
  const body = url.includes("/me/accounts") ? { data: [{ id: "1218129084951370", name: "Lakeside Page", access_token: "PAGE-TOKEN-abcdefghijklmnop" }] } : url.includes("subscribed_apps") ? { success: true } : { access_token: "USER-TOKEN-abcdefghij" };
  return { ok: true, status: 200, json: async () => body };
}) as unknown as typeof fetch;
const call = (who: string, method: "GET" | "POST", url: string, body?: object, tenant?: string) =>
  app.inject({ method, url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${tok[who]}`, "x-tenant-id": tenant ?? ids.biz! } });

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetal.test" }, "business"), { fetch: meta });
  const db = app.db!;
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, audit_logs, event_outbox, channel_accounts, app_settings RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  for (const k of ["owner", "other"]) {
    const u = await db.user.create({ data: { email: `${k}@facebook-connect.test`, userName: `fb-${k}`, emailVerifiedAt: new Date() } });
    ids[k] = u.id;
    tok[k] = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
  }
  ids.biz = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Lakeside Hotel", type: "hotel", planId: "hotel-business" }))).id;
  ids.otherBiz = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.other!, name: "Other Hotel", type: "hotel", planId: "hotel-business" }))).id;
});
afterAll(async () => { await app.close(); });

describe("Continue with Facebook", () => {
  it("is off until the Meta app is saved", async () => {
    expect((await call("owner", "GET", "/channels/facebook")).json().data).toEqual({ enabled: false });
    expect((await call("owner", "POST", "/channels/facebook/start")).statusCode).toBe(400);
  });

  it("finds the ticked page from the token's record when Facebook's page list is empty", async () => {
    const found = await pagesFor((async (url: string) => {
      const body = url.includes("/me/accounts") ? { data: [] } : url.includes("debug_token") ? { data: { granular_scopes: [{ scope: "pages_show_list", target_ids: ["1218129084951370"] }, { scope: "business_management", target_ids: ["999999"] }] } }
        : url.includes("/1218129084951370?") ? { id: "1218129084951370", name: "Lakeside Page", access_token: "PAGE-TOKEN" } : { access_token: "USER-TOKEN" };
      return { ok: true, status: 200, json: async () => body };
    }) as unknown as typeof fetch, { appId: "1", appSecret: "s" }, "https://sheetal.test/business/channels", "code");
    expect(found).toEqual([{ id: "1218129084951370", name: "Lakeside Page", token: "PAGE-TOKEN" }]);
  });

  it("asks for Instagram only from its own button, and reads the account linked to the page", async () => {
    const f = (async (url: string) => ({ ok: true, status: 200, json: async () => (url.includes("/me/accounts") ? { data: [{ id: "5555555", name: "Lake", access_token: "T", instagram_business_account: { id: "17841400000000000", username: "lake.np" } }] } : { access_token: "U" }) })) as unknown as typeof fetch;
    expect((await pagesFor(f, { appId: "1", appSecret: "s" }, "https://x.test", "code", true))[0]!.ig).toEqual({ id: "17841400000000000", name: "lake.np" });
    expect(dialogUrl({ appId: "1", appSecret: "s" }, "https://x.test", "st")).not.toContain("instagram");
    expect(dialogUrl({ appId: "1", appSecret: "s" }, "https://x.test", "st", true)).toContain("instagram_manage_messages");
  });

  it("connects a page without showing any token, and only for the business that started", async () => {
    const vault = new Vault((app as unknown as { config: { SECRETS_KEY: string } }).config.SECRETS_KEY, false);
    await app.db!.appSetting.create({ data: { key: "meta", value: { appId: "974587395609439", appSecret: vault.seal("meta-app-secret-123456") } } });
    const url = new URL((await call("owner", "POST", "/channels/facebook/start")).json().data.url);
    expect(url.searchParams.get("redirect_uri")).toBe("https://sheetal.test/business/channels");
    expect(url.searchParams.get("scope")).toContain("pages_messaging");
    const state = url.searchParams.get("state")!;

    expect((await call("other", "POST", "/channels/facebook/pages", { code: "code-12345", state }, ids.otherBiz)).statusCode).toBe(400);
    expect((await call("owner", "POST", "/channels/facebook/pages", { code: "code-12345", state: state.slice(0, -4) + "AAAA" })).statusCode).toBe(400);
    const listed = await call("owner", "POST", "/channels/facebook/pages", { code: "code-12345", state });
    expect(listed.json().data.pages).toEqual([{ id: "1218129084951370", name: "Lakeside Page", connected: false }]);
    expect(listed.body).not.toContain("PAGE-TOKEN");
    const { ticket } = listed.json().data;

    expect((await call("other", "POST", "/channels/facebook/connect", { ticket, pageId: "1218129084951370" }, ids.otherBiz)).statusCode).toBe(400);
    expect((await call("owner", "POST", "/channels/facebook/connect", { ticket, pageId: "99999999" })).statusCode).toBe(400);
    expect((await call("owner", "POST", "/channels/facebook/connect", { ticket, pageId: "1218129084951370" })).statusCode).toBe(200);
    expect((await call("owner", "POST", "/channels/facebook/connect", { ticket, pageId: "1218129084951370" })).statusCode).toBe(200); // again: renews, no copy
    expect(asked.some((a) => a.startsWith("POST ") && a.includes("/1218129084951370/subscribed_apps"))).toBe(true);
    const rows = await app.db!.channelAccount.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tenantId: ids.biz, kind: "messenger", externalId: "1218129084951370", name: "Lakeside Page" });
    expect(rows[0]!.accessToken).not.toContain("PAGE-TOKEN");
  });
});
