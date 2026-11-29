import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type {} from "@sheetal/platform/test/setup-db";
import type { FastifyInstance } from "fastify";
import { loadConfig } from "@sheetal/platform/core/config";
import { PLANS } from "@sheetal/backend-core/domain/plans";
import { createWorkspace } from "@sheetal/backend-core/modules/accounts/workspace";
import { createSession } from "@sheetal/backend-core/modules/auth/sessions";
import { buildApp } from "../src/app.js";

// Webmail (sheetalproperty.com/mail): an owner sets a mailbox's own password; then that mailbox, and only it, opens without a Sheetal account.
let app: FastifyInstance;
const ids: Record<string, string> = {};
let ownerTok = "";
const owner = (method: "GET" | "POST" | "PUT", url: string, body?: object) =>
  app.inject({ method, url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${ownerTok}`, "x-tenant-id": ids.tenant } });
const web = (tok: string | null, method: "GET" | "POST" | "PATCH" | "DELETE" | "PUT", url: string, body?: object) =>
  app.inject({ method, url: `/v1${url}`, payload: body, headers: tok ? { "x-webmail": tok } : {} });

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), MAIL_HOST: "mail.sheetal.test" }, "business"));
  const db = app.db!;
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, mail_domains RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  const u = await db.user.create({ data: { email: "owner@lake.test", userName: "owner", emailVerifiedAt: new Date() } });
  ownerTok = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
  ids.tenant = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: u.id, name: "Lake Realty", type: "agency", planId: "agency-business" }))).id;
  await db.tenant.update({ where: { id: ids.tenant }, data: { status: "active" } });
  const d = (await owner("POST", "/mail/domains", { name: "lake.test" })).json().data;
  await db.mailDomain.update({ where: { id: d.id }, data: { verified: true } });
  for (const local of ["admin", "info"]) {
    const r = await owner("POST", "/mail/mailboxes", { domainId: d.id, local, name: local, kind: "shared" });
    expect(r.statusCode).toBe(200);
    ids[local] = r.json().data.id;
  }
});
afterAll(async () => { await app.close(); });

describe("webmail", () => {
  it("is off until an owner sets the mailbox password", async () => {
    expect((await web(null, "POST", "/webmail/login", { address: "admin@lake.test", password: "anything-long" })).statusCode).toBe(401);
    expect((await owner("PUT", `/mail/mailboxes/${ids.admin}/webmail`, { password: "short" })).statusCode).toBe(422);
    expect((await owner("PUT", `/mail/mailboxes/${ids.admin}/webmail`, { password: "a-strong-box-pass-1" })).statusCode).toBe(200);
    expect((await owner("GET", "/mail")).json().data.mailboxes.find((m: { id: string }) => m.id === ids.admin).webmail).toBe(true);
  });

  it("opens only that mailbox: reads its mail, never another mailbox's", async () => {
    const login = await web(null, "POST", "/webmail/login", { address: "ADMIN@lake.test", password: "a-strong-box-pass-1" });
    expect(login.statusCode).toBe(200);
    const tok = login.json().data.token as string;
    const ov = (await web(tok, "GET", "/webmail")).json().data;
    expect(ov.mailboxes.map((m: { address: string }) => m.address)).toEqual(["admin@lake.test"]);
    // A message to admin@ (from info@, delivered at once inside Sheetal), and one only info@ has.
    const db = app.db!;
    const sent = await web(tok, "POST", "/webmail/send", { mailboxId: ids.info, to: ["info@lake.test"], subject: "Your sign-in code", text: "123456" });
    expect(sent.statusCode).toBe(200);
    // It was sent FROM admin@ whatever the body said.
    const inInfo = await db.mailMessage.findFirstOrThrow({ where: { mailboxId: ids.info, subject: "Your sign-in code" } });
    expect(inInfo.fromAddress).toBe("admin@lake.test");
    expect((await web(tok, "GET", `/webmail/messages/${inInfo.id}`)).statusCode).toBe(404);
    expect((await web(tok, "GET", `/webmail/mailboxes/${ids.info}/messages`)).statusCode).toBe(404);
    const list = (await web(tok, "GET", `/webmail/mailboxes/${ids.admin}/messages?folder=sent`)).json();
    expect(list.data.map((m: { subject: string }) => m.subject)).toEqual(["Your sign-in code"]);
    expect((await web(tok, "GET", `/webmail/messages/${list.data[0].id}`)).json().data.text).toBe("123456");
    // Signing out ends the token.
    await web(tok, "POST", "/webmail/logout");
    expect((await web(tok, "GET", "/webmail")).statusCode).toBe(401);
  });

  it("locks after 5 wrong passwords, and a new password signs everyone out", async () => {
    const good = (await web(null, "POST", "/webmail/login", { address: "admin@lake.test", password: "a-strong-box-pass-1" })).json().data.token as string;
    for (let i = 0; i < 5; i++) expect((await web(null, "POST", "/webmail/login", { address: "admin@lake.test", password: "wrong-one" })).statusCode).toBe(401);
    expect((await web(null, "POST", "/webmail/login", { address: "admin@lake.test", password: "a-strong-box-pass-1" })).statusCode).toBe(429);
    expect((await owner("PUT", `/mail/mailboxes/${ids.admin}/webmail`, { password: "another-strong-pass-2" })).statusCode).toBe(200);
    expect((await web(good, "GET", "/webmail")).statusCode).toBe(401);
    expect((await web(null, "POST", "/webmail/login", { address: "admin@lake.test", password: "another-strong-pass-2" })).statusCode).toBe(200);
    // Off: nobody can sign in.
    expect((await owner("PUT", `/mail/mailboxes/${ids.admin}/webmail`, { password: null })).statusCode).toBe(200);
    expect((await web(null, "POST", "/webmail/login", { address: "admin@lake.test", password: "another-strong-pass-2" })).statusCode).toBe(401);
  });
});

describe("manage mail from webmail (mail admin)", () => {
  it("only a mailbox an owner made mail admin; it manages mailboxes but can't make admins", async () => {
    expect((await owner("PUT", `/mail/mailboxes/${ids.info}/webmail`, { password: "info-strong-pass-9" })).statusCode).toBe(200);
    const infoTok = (await web(null, "POST", "/webmail/login", { address: "info@lake.test", password: "info-strong-pass-9" })).json().data.token as string;
    expect((await web(infoTok, "GET", "/webmail/admin/mailboxes")).statusCode).toBe(403);
    // The owner makes info@ a mail admin (in the business panel).
    expect((await owner("PUT", `/mail/mailboxes/${ids.info}/webmail`, { admin: true })).statusCode).toBe(200);
    expect((await web(infoTok, "GET", "/webmail")).json().data.webAdmin).toBe(true);
    const list = (await web(infoTok, "GET", "/webmail/admin/mailboxes")).json().data;
    expect(list.mailboxes.map((m: { address: string }) => m.address).sort()).toEqual(["admin@lake.test", "info@lake.test"]);
    // New mailbox, its webmail password, switch it off; never another business's mailbox, never itself off, never admin rights.
    const made = await web(infoTok, "POST", "/webmail/admin/mailboxes", { local: "sales", name: "Sales" });
    expect(made.statusCode).toBe(200);
    const salesId = made.json().data.id as string;
    expect((await web(infoTok, "PUT", `/webmail/admin/mailboxes/${salesId}/password`, { password: "sales-strong-pass-3" })).statusCode).toBe(200);
    expect((await web(null, "POST", "/webmail/login", { address: "sales@lake.test", password: "sales-strong-pass-3" })).statusCode).toBe(200);
    expect((await web(infoTok, "PATCH", `/webmail/admin/mailboxes/${salesId}`, { active: false })).statusCode).toBe(200);
    expect((await web(infoTok, "PATCH", `/webmail/admin/mailboxes/${ids.info}`, { active: false })).statusCode).toBe(400);
    expect((await web(infoTok, "PUT", `/webmail/admin/mailboxes/${ids.info}/password`, { password: null })).statusCode).toBe(400);
    expect((await web(infoTok, "PUT", `/webmail/admin/mailboxes/${salesId}/password`, { password: "x-long-enough-1", admin: true })).json().data).toBeUndefined();
    expect((await app.db!.mailbox.findUniqueOrThrow({ where: { id: salesId } })).webAdmin).toBe(false);
    expect((await web(infoTok, "PATCH", `/webmail/admin/mailboxes/not-a-real-id`, { active: false })).statusCode).toBe(404);
    // Domains: connect one, see its records; never remove the signed-in mailbox's domain; delete a mailbox with its address typed.
    const dom = await web(infoTok, "POST", "/webmail/admin/domains", { name: "lakestays.test" });
    expect(dom.statusCode).toBe(200);
    expect(dom.json().data.records.length).toBeGreaterThan(2);
    const all = (await web(infoTok, "GET", "/webmail/admin/mailboxes")).json().data;
    expect(all.domains.map((x: { name: string }) => x.name).sort()).toEqual(["lake.test", "lakestays.test"]);
    expect((await web(infoTok, "DELETE", `/webmail/admin/domains/${all.myDomainId}`)).statusCode).toBe(400);
    expect((await web(infoTok, "DELETE", `/webmail/admin/domains/${dom.json().data.id}`)).statusCode).toBe(200);
    expect((await web(infoTok, "DELETE", `/webmail/admin/mailboxes/${salesId}`, { confirm: "sales@lake.test" })).statusCode).toBe(200);
    expect((await web(infoTok, "DELETE", `/webmail/admin/mailboxes/${ids.info}`, { confirm: "info@lake.test" })).statusCode).toBe(400);
  });
});
