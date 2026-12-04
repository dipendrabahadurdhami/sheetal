// A business's own AI for chats: the key is checked and kept secret, it is told only public facts, and it answers a connected chat
// only when published and nobody in the team is already talking.
// Rules: runs with the business API tests (throwaway PostgreSQL from platform/test/setup-db.ts); the AI and Meta are faked.
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import type {} from "@sheetal/platform/test/setup-db";
import type { FastifyInstance } from "fastify";
import { loadConfig } from "@sheetal/platform/core/config";
import { PLANS } from "@sheetal/backend-core/domain/plans";
import { createWorkspace } from "@sheetal/backend-core/modules/accounts/workspace";
import { createSession } from "@sheetal/backend-core/modules/auth/sessions";
import { Vault } from "@sheetal/platform/auth/vault";
import { scrub } from "@sheetal/backend-core/domain/chatAi";
import { buildApp } from "../src/app.js";

let app: FastifyInstance;
let tok = "", tenant = "";
const sent: { text: { body: string } }[] = [];
const asked: { model: string; messages: { role: string; content: string }[] }[] = [];
const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  if (u.includes("graph.facebook.com")) { sent.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ messages: [{ id: "wamid" }] })); }
  if (u.endsWith("/models")) {
    return String((init?.headers as Record<string, string>).Authorization).includes("bad") ? new Response("{}", { status: 401 }) : new Response(JSON.stringify({ data: [{ id: "whisper-large-v3" }, { id: "openai/gpt-oss-120b" }, { id: "openai/gpt-oss-20b" }] }));
  }
  if (u.endsWith("/chat/completions")) { asked.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ choices: [{ message: { content: "Yes, the Tokha house is Rs. 5 crore." } }] })); }
  return new Response("not found", { status: 404 });
}) as typeof fetch;

const call = (method: "GET" | "POST" | "PUT", url: string, body?: object) =>
  app.inject({ method, url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${tok}`, "x-tenant-id": tenant } });
const KEY = "gsk_test_0123456789abcdefghij";
const form = { published: false, model: "", share: { business: true, listings: true, requirement: true }, about: "We open 10 to 6.", instructions: "", qa: [{ q: "Do you charge for a visit?", a: "No, visits are free." }] };

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetal.test" }, "business"), { fetch: fakeFetch });
  const db = app.db!;
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, leads, listings, channel_accounts, app_settings RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  const u = await db.user.create({ data: { email: "owner@chatai.test", userName: "chatai-owner", emailVerifiedAt: new Date() } });
  tok = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
  tenant = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: u.id, name: "Hill Realty", type: "agency", planId: "agency-business" }))).id;
  const house = { tenantId: tenant, purpose: "sale" as const, category: "House", area: "Tokha", price: 50_000_000n };
  await db.listing.create({ data: { ...house, code: "HR-1", slug: "hr-1", title: "House at Tokha", status: "published", private: { owner: "SECRET-OWNER 9800000001" } } });
  await db.listing.create({ data: { ...house, code: "HR-2", slug: "hr-2", title: "Unpublished house", status: "draft" } });
  await db.lead.create({ data: { tenantId: tenant, kind: "contact_agent", name: "Private Customer", phone: "9812345678", message: "PRIVATE-MESSAGE" } });
  const vault = new Vault(undefined, false);
  await db.appSetting.create({ data: { key: "meta", value: { appSecret: vault.seal("meta-app-secret-123"), verifyToken: vault.seal("verify-token-123") } } });
  await db.channelAccount.create({ data: { tenantId: tenant, kind: "whatsapp", externalId: "5500112233", name: "Hill WhatsApp", accessToken: vault.seal("EAAG-test-token-1234567890") } });
});
afterAll(async () => { await app.close(); });

let n = 0;
const message = async (text: string) => {
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { metadata: { phone_number_id: "5500112233" }, contacts: [{ wa_id: "9779811000000", profile: { name: "Sita" } }], messages: [{ from: "9779811000000", id: `m${++n}`, timestamp: String(Math.floor(Date.now() / 1000) + n), type: "text", text: { body: text } }] } }] }] });
  const sig = `sha256=${createHmac("sha256", "meta-app-secret-123").update(body).digest("hex")}`;
  expect((await app.inject({ method: "POST", url: "/v1/webhooks/meta", payload: body, headers: { "content-type": "application/json", "x-hub-signature-256": sig } })).statusCode).toBe(200);
};

describe("the business's own AI for chats", () => {
  it("blanks phones and emails but keeps prices", () => {
    expect(scrub("Call 9841234567 or +977 984-1234567, a@b.com. Budget 15000000")).toBe("Call [phone] or [phone], [email]. Budget 15000000");
  });

  it("keeps only a key the service accepts, and never shows it again", async () => {
    expect((await call("PUT", "/chat-ai", { ...form, published: true })).statusCode).toBe(400);
    expect((await call("PUT", "/chat-ai/key", { provider: "groq", key: "gsk_bad_0123456789abcdefghij" })).statusCode).toBe(400);
    expect((await call("PUT", "/chat-ai/key", { provider: "groq", key: KEY })).json().data.models).toEqual(["openai/gpt-oss-20b", "openai/gpt-oss-120b"]);
    const view = await call("GET", "/chat-ai");
    expect(view.json().data).toMatchObject({ hasKey: true, last4: "ghij", model: "openai/gpt-oss-20b", published: false });
    expect(view.body).not.toContain(KEY);
    expect(JSON.stringify(await app.db!.appSetting.findUnique({ where: { key: `chatai.${tenant}` } }))).not.toContain(KEY);
  });

  it("is told public facts only", async () => {
    const text = (await call("POST", "/chat-ai/knowledge", form)).json().data.text as string;
    expect(text).toContain("House at Tokha");
    expect(text).toContain("No, visits are free.");
    for (const hidden of ["Unpublished", "SECRET-OWNER", "Private Customer", "PRIVATE-MESSAGE", "9812345678"]) expect(text).not.toContain(hidden);
  });

  it("answers a test question without sending anything to anyone", async () => {
    const r = await call("POST", "/chat-ai/test", { settings: form, turns: [{ from: "customer", text: "House in Tokha? My number is 9841234567" }] });
    expect(r.json().data.reply).toBe("Yes, the Tokha house is Rs. 5 crore.");
    expect(asked[0]!.messages.at(-1)).toEqual({ role: "user", content: "House in Tokha? My number is [phone]" });
    expect(sent).toEqual([]);
  });

  it("replies on the connected chat once published, and keeps quiet after a person has written", async () => {
    await message("Hello");
    await new Promise((done) => setTimeout(done, 200));
    expect(sent).toEqual([]); // not published yet, and no automatic reply is on
    expect((await call("PUT", "/chat-ai", { ...form, published: true })).statusCode).toBe(200);
    await message("Any house in Tokha?");
    await vi.waitFor(() => expect(sent.map((x) => x.text.body)).toEqual(["Yes, the Tokha house is Rs. 5 crore."]));
    const lead = await app.db!.lead.findFirstOrThrow({ where: { contactKey: "whatsapp:9779811000000" } });
    expect((await call("POST", `/leads/${lead.id}/reply`, { text: "I am here now." })).statusCode).toBe(200);
    await message("Thanks");
    await new Promise((done) => setTimeout(done, 300));
    expect(sent.map((x) => x.text.body)).toEqual(["Yes, the Tokha house is Rs. 5 crore.", "I am here now."]);
  });

  it("offers past answers with names and phones blanked", async () => {
    const lead = await app.db!.lead.findFirstOrThrow({ where: { contactKey: "whatsapp:9779811000000" } });
    await app.db!.leadMessage.create({ data: { leadId: lead.id, direction: "in", body: "I am Sita, call 9841234567. Is parking there?", createdAt: new Date(Date.now() + 60_000) } });
    await app.db!.leadMessage.create({ data: { leadId: lead.id, direction: "out", body: "Yes Sita, parking for one car.", userId: (await app.db!.user.findFirstOrThrow()).id, createdAt: new Date(Date.now() + 61_000) } });
    expect((await call("GET", "/chat-ai/suggestions")).json().data).toContainEqual({ q: "I am [name], call [phone]. Is parking there?", a: "Yes [name], parking for one car." });
  });
});
