// Staff documents (apps/people/backend/documents.*): upload per staff member, private files, expiry reminders, and who may see what.
// Where it fits: business API tests (throwaway PostgreSQL from platform/test/setup-db.ts): npm run test -w @sheetal/business-api
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {} from "@sheetal/platform/test/setup-db";
import type { FastifyInstance } from "fastify";
import { loadConfig } from "@sheetal/platform/core/config";
import { PLANS } from "@sheetal/backend-core/domain/plans";
import { createWorkspace } from "@sheetal/backend-core/modules/accounts/workspace";
import { createSession } from "@sheetal/backend-core/modules/auth/sessions";
import { runDocumentReminders, stageOf } from "@sheetal/app-people/backend/documents.service";
import { buildApp } from "../src/app.js";

let app: FastifyInstance;
const media = mkdtempSync(join(tmpdir(), "sheetal-staffdocs-"));
const tok: Record<string, string> = {};
const ids: Record<string, string> = {};
const call = (who: string, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, body?: object, tenant = ids.biz!) =>
  app.inject({ method, url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${tok[who]}`, "x-tenant-id": tenant } });
const pdf = (text = "contract") => Buffer.from(`%PDF-1.4\n% ${text} ${"x".repeat(40)}\n%%EOF\n`).toString("base64");
const day = (n: number) => new Date(Date.now() + n * 864e5 + 345 * 60_000).toISOString().slice(0, 10);
const doc = (userId: string, over: object = {}) => ({ userId, kind: "contract", title: "Employment contract", expiresOn: day(20), data: pdf(), ...over });

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetal.test", MEDIA_DIR: media }, "business"));
  const db = app.db!;
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, staff_documents, notifications, audit_logs, event_outbox RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  for (const k of ["owner", "ram", "sita", "acc"]) {
    const u = await db.user.create({ data: { email: `${k}@docs.test`, userName: k, firstName: k[0]!.toUpperCase() + k.slice(1), emailVerifiedAt: new Date() } });
    ids[k] = u.id;
    tok[k] = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
  }
  ids.biz = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Lakeside Inn", type: "hotel", planId: "hotel-pro" }))).id;
  const plain = await db.role.findFirstOrThrow({ where: { tenantId: ids.biz, key: { notIn: ["owner", "accountant"] } } });
  const accountant = await db.role.findFirstOrThrow({ where: { tenantId: ids.biz, key: "accountant" } });
  for (const k of ["ram", "sita"]) await db.membership.create({ data: { tenantId: ids.biz!, userId: ids[k]!, roleId: plain.id, status: "active" } });
  await db.membership.create({ data: { tenantId: ids.biz!, userId: ids.acc!, roleId: accountant.id, status: "active" } });
  await db.role.update({ where: { id: accountant.id }, data: { perms: { push: ["people.documents.read:all", "people.documents.manage:all"] } } });
});
afterAll(async () => { await app.close(); rmSync(media, { recursive: true, force: true }); });

describe("The reminder stages", () => {
  it("name how close an expiry is", () => {
    expect(stageOf(null, "2026-12-01")).toBeNull();
    expect(stageOf("2027-02-01", "2026-12-01")).toBeNull();
    expect(stageOf("2026-12-31", "2026-12-01")).toBe("30");
    expect(stageOf("2026-12-08", "2026-12-01")).toBe("7");
    expect(stageOf("2026-12-01", "2026-12-01")).toBe("7");
    expect(stageOf("2026-11-30", "2026-12-01")).toBe("expired");
  });
});

describe("Uploading", () => {
  it("lets only people with the permission upload, and checks the file and the days", async () => {
    expect((await call("ram", "POST", "/staff-docs", doc(ids.ram!))).statusCode).toBe(403);
    const bad = await call("owner", "POST", "/staff-docs", doc(ids.ram!, { data: Buffer.from("MZ this is a program, not a document ".repeat(3)).toString("base64") }));
    expect(bad.statusCode).toBe(400);
    expect((await call("owner", "POST", "/staff-docs", doc(ids.ram!, { issuedOn: day(5), expiresOn: day(1) }))).statusCode).toBe(400);
    expect((await call("owner", "POST", "/staff-docs", doc("nobody"))).statusCode).toBe(404);
    const ok = await call("owner", "POST", "/staff-docs", doc(ids.ram!));
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data).toMatchObject({ kind: "contract", fileType: "pdf", stage: "30", visibleToStaff: true });
    ids.contract = ok.json().data.id;
    const secret = await call("acc", "POST", "/staff-docs", doc(ids.ram!, { kind: "other", title: "Warning letter", visibleToStaff: false, expiresOn: null }));
    expect(secret.statusCode).toBe(200);
    ids.warning = secret.json().data.id;
    expect(readdirSync(join(media, "private", "staffdocs"))).toHaveLength(2);
  });
});

describe("Who sees what", () => {
  it("shows a person only their own visible documents, and never someone else's", async () => {
    const mine = (await call("ram", "GET", "/staff-docs/mine")).json().data as { id: string }[];
    expect(mine.map((d) => d.id)).toEqual([ids.contract]);
    expect((await call("ram", "GET", `/staff-docs/${ids.contract}/file`)).statusCode).toBe(200);
    expect((await call("ram", "GET", `/staff-docs/${ids.warning}/file`)).statusCode).toBe(404);   // marked for managers only
    expect((await call("sita", "GET", `/staff-docs/${ids.contract}/file`)).statusCode).toBe(404);
    expect((await call("sita", "GET", `/staff-docs/person/${ids.ram}`)).statusCode).toBe(403);
    expect((await call("sita", "GET", "/staff-docs/mine")).json().data).toEqual([]);
    expect((await call("ram", "GET", "/staff-docs")).statusCode).toBe(403);
    expect((await call("ram", "PATCH", `/staff-docs/${ids.contract}`, { title: "Mine now" })).statusCode).toBe(403);
    expect((await call("ram", "DELETE", `/staff-docs/${ids.contract}`)).statusCode).toBe(403);
  });
  it("shows owners and accountants everyone's, and the file is the real PDF", async () => {
    const sum = (await call("acc", "GET", "/staff-docs")).json().data as { userId: string; count: number; expiring: number }[];
    expect(sum.find((s) => s.userId === ids.ram)).toMatchObject({ count: 2, expiring: 1 });
    expect(sum.find((s) => s.userId === ids.sita)).toMatchObject({ count: 0 });
    expect((await call("acc", "GET", `/staff-docs/person/${ids.ram}`)).json().data).toHaveLength(2);
    const f = await call("owner", "GET", `/staff-docs/${ids.warning}/file`);
    expect(f.headers["content-type"]).toBe("application/pdf");
    expect(f.rawPayload.toString("latin1").startsWith("%PDF-1.4")).toBe(true);
    expect(await app.db!.auditLog.count({ where: { tenantId: ids.biz, action: "staffdoc.opened" } })).toBe(1);   // opening someone else's file is logged
    expect((await call("owner", "GET", "/staff-docs/expiring")).json().data).toHaveLength(1);
  });
});

describe("Expiry reminders", () => {
  const notes = (userId: string) => app.db!.notification.count({ where: { userId, type: "staff_document" } });
  it("tell managers and the person once per stage, and start again when the expiry day changes", async () => {
    const db = app.db!;
    expect((await runDocumentReminders(db as never, { today: day(0) })).notes).toBe(1);   // 20 days left: the 30-day stage
    expect(await notes(ids.owner!)).toBe(1);
    expect(await notes(ids.acc!)).toBe(1);
    expect(await notes(ids.ram!)).toBe(1);
    expect(await notes(ids.sita!)).toBe(0);
    expect((await runDocumentReminders(db as never, { today: day(1) })).notes).toBe(0);   // same stage: nothing again
    expect((await runDocumentReminders(db as never, { today: day(15) })).notes).toBe(1);  // 5 days left: the 7-day stage
    expect((await runDocumentReminders(db as never, { today: day(25) })).notes).toBe(1);  // expired
    expect((await runDocumentReminders(db as never, { today: day(26) })).notes).toBe(0);
    expect(await notes(ids.owner!)).toBe(3);
    // Renewed: a new expiry day, and the reminders start over.
    expect((await call("owner", "PATCH", `/staff-docs/${ids.contract}`, { expiresOn: day(365), data: pdf("renewed") })).statusCode).toBe(200);
    expect((await runDocumentReminders(db as never, { today: day(26) })).notes).toBe(0);
    expect((await runDocumentReminders(db as never, { today: day(340) })).notes).toBe(1);
    expect(await notes(ids.ram!)).toBe(4);
  });
  it("leave a hidden document's person out", async () => {
    await app.db!.staffDocument.update({ where: { id: ids.warning! }, data: { expiresOn: new Date(`${day(3)}T00:00:00Z`) } });
    const before = await notes(ids.ram!);
    await runDocumentReminders(app.db as never, { today: day(0) });
    expect(await notes(ids.ram!)).toBe(before);
  });
});

describe("Deleting and other businesses", () => {
  it("hides a deleted document but keeps its record, and never leaks across businesses", async () => {
    expect((await call("owner", "DELETE", `/staff-docs/${ids.warning}`)).statusCode).toBe(200);
    expect((await call("owner", "GET", `/staff-docs/${ids.warning}/file`)).statusCode).toBe(404);
    expect(await app.db!.staffDocument.count({ where: { id: ids.warning!, deletedAt: { not: null } } })).toBe(1);
    const other = (await app.db!.$transaction((tx) => createWorkspace(tx, { ownerId: ids.ram!, name: "Other Inn", type: "hotel", planId: "hotel-pro" }))).id;
    expect((await call("ram", "GET", `/staff-docs/${ids.contract}/file`, undefined, other)).statusCode).toBe(404);
    expect((await call("ram", "GET", `/staff-docs/person/${ids.ram}`, undefined, other)).json().data).toEqual([]);
  });
});
