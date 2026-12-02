// Files (apps/files/backend/files.service.ts): folders, uploads checked by name and first bytes, preview and download, sharing with staff, and the storage limit.
// Where it fits: business API tests (throwaway PostgreSQL from platform/test/setup-db.ts): npm run test -w @sheetal/business-api
// The pack, add-on and edition parts of the storage limit are in packs.test.ts (a real pack purchase) and platform/test/storage.test.ts.
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {} from "@sheetal/platform/test/setup-db";
import type { FastifyInstance } from "fastify";
import { loadConfig } from "@sheetal/platform/core/config";
import { PLANS } from "@sheetal/backend-core/domain/plans";
import { createWorkspace } from "@sheetal/backend-core/modules/accounts/workspace";
import { createSession } from "@sheetal/backend-core/modules/auth/sessions";
import { cleanName, kindOf } from "@sheetal/app-files/backend/files.service";
import { buildApp } from "../src/app.js";

let app: FastifyInstance;
const media = mkdtempSync(join(tmpdir(), "sheetal-files-"));
const tok: Record<string, string> = {};
const ids: Record<string, string> = {};
const call = (who: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, body?: object, tenant = ids.biz!) =>
  app.inject({ method, url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${tok[who]}`, "x-tenant-id": tenant } });
const pdf = (pad = 40) => Buffer.concat([Buffer.from("%PDF-1.4\n% test\n"), Buffer.alloc(pad, 0x20), Buffer.from("\n%%EOF\n")]);
const b64 = (b: Buffer) => b.toString("base64");
const up = (who: string, name: string, data: Buffer, folderId?: string | null, tenant = ids.biz!) => call(who, "POST", "/files", { name, folderId: folderId ?? null, data: b64(data) }, tenant);
const names = (r: { json(): { data: { files: { name: string }[]; folders: { name: string }[] } } }) => ({ files: r.json().data.files.map((f) => f.name), folders: r.json().data.folders.map((f) => f.name) });

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetal.test", MEDIA_DIR: media }, "business"));
  const db = app.db!;
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, file_folders, stored_files, file_shares, notifications, audit_logs RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  for (const k of ["owner", "acc", "ram", "sita"]) {
    const u = await db.user.create({ data: { email: `${k}@files.test`, userName: k, firstName: k[0]!.toUpperCase() + k.slice(1), emailVerifiedAt: new Date() } });
    ids[k] = u.id;
    tok[k] = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
  }
  ids.biz = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Lakeside Inn", type: "hotel", planId: "hotel-pro" }))).id;
  const plain = await db.role.findFirstOrThrow({ where: { tenantId: ids.biz, key: { notIn: ["owner", "accountant"] } } });
  const accountant = await db.role.findFirstOrThrow({ where: { tenantId: ids.biz, key: "accountant" } });
  for (const k of ["ram", "sita"]) await db.membership.create({ data: { tenantId: ids.biz!, userId: ids[k]!, roleId: plain.id, status: "active" } });
  await db.membership.create({ data: { tenantId: ids.biz!, userId: ids.acc!, roleId: accountant.id, status: "active" } });
  // Roles made before Files existed don't hold its permissions: the accountant (uploads) and a made-up "manager" style role (manages) get them like a new business would.
  await db.role.update({ where: { id: accountant.id }, data: { perms: { push: ["files.files.upload:all"] } } });
  const lead = await db.role.create({ data: { tenantId: ids.biz!, key: "files_lead", name: "Files lead", perms: ["files.files.upload:all", "files.files.manage:all"] } });
  await db.membership.updateMany({ where: { tenantId: ids.biz!, userId: ids.sita! }, data: { roleId: lead.id } });
});
afterAll(async () => { await app.close(); rmSync(media, { recursive: true, force: true }); });

describe("What a file is", () => {
  it("is told by its first bytes, never by its name alone", () => {
    expect(kindOf(pdf())).toBe("pdf");
    expect(kindOf(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("jpg");
    expect(kindOf(Buffer.from("name,amount\nRam,100\n"))).toBe("text");
    expect(kindOf(Buffer.concat([Buffer.from("MZ"), Buffer.alloc(100, 0)]))).toBeNull();   // a Windows program
    expect(cleanName("..\\..\\evil/plan?.pdf")).toBe("..-..-evil-plan.pdf");
  });
});

describe("Folders and uploads", () => {
  it("lets people with upload access make folders and upload; refuses others and refuses bad files", async () => {
    expect((await call("ram", "POST", "/files/folders", { name: "Nope" })).statusCode).toBe(403);
    expect((await up("ram", "a.pdf", pdf())).statusCode).toBe(403);
    const f = await call("acc", "POST", "/files/folders", { name: "Contracts" });
    expect(f.statusCode).toBe(200);
    ids.contracts = f.json().data.id;
    expect((await call("acc", "POST", "/files/folders", { name: "contracts" })).statusCode).toBe(409);   // same name, any case
    expect((await up("acc", "plan.pdf", pdf(), ids.contracts)).statusCode).toBe(200);
    const again = await up("acc", "plan.pdf", pdf(), ids.contracts);
    expect(again.json().data.name).toBe("plan (2).pdf");
    expect((await up("acc", "setup.exe", Buffer.from("MZ..."))).statusCode).toBe(400);
    expect((await up("acc", "fake.pdf", Buffer.from("this is not a pdf at all"))).statusCode).toBe(400);   // the name says pdf, the bytes don't
    expect((await up("acc", "photo.jpg", pdf())).statusCode).toBe(400);
    expect([400, 422]).toContain((await up("acc", "empty.txt", Buffer.alloc(0))).statusCode);
    expect((await up("acc", "sheet.csv", Buffer.from("a,b\n1,2\n"))).statusCode).toBe(200);
    expect(readdirSync(join(media, "private", "files"))).toHaveLength(3);
  });
  it("keeps one person's files out of another's view until shared; managers see everything", async () => {
    const mine = await call("acc", "GET", "/files/list");
    expect(names(mine)).toEqual({ files: ["sheet.csv"], folders: ["Contracts"] });
    expect(names(await call("ram", "GET", "/files/list"))).toEqual({ files: [], folders: [] });
    expect((await call("ram", "GET", `/files/list?folderId=${ids.contracts}`)).statusCode).toBe(404);
    const inside = (await call("acc", "GET", `/files/list?folderId=${ids.contracts}`)).json().data;
    expect(inside.path).toEqual([{ id: ids.contracts, name: "Contracts" }]);
    ids.plan = inside.files.find((x: { name: string }) => x.name === "plan.pdf").id;
    expect((await call("ram", "GET", `/files/${ids.plan}/file`)).statusCode).toBe(404);
    expect(names(await call("sita", "GET", "/files/list")).folders).toEqual(["Contracts"]);   // sita manages files
    expect((await call("sita", "GET", `/files/${ids.plan}/file`)).statusCode).toBe(200);
    expect(await app.db!.auditLog.count({ where: { tenantId: ids.biz, action: "files.opened" } })).toBe(1);
  });
});

describe("Sharing", () => {
  it("shares a file with one person, then a folder with everyone; a folder covers what is inside", async () => {
    expect((await call("ram", "PUT", "/files/share", { targetType: "file", targetId: ids.plan, everyone: false, userIds: [ids.ram] })).statusCode).toBe(404);   // not even visible to ram yet
    const share = await call("acc", "PUT", "/files/share", { targetType: "file", targetId: ids.plan, everyone: false, userIds: [ids.ram, "nobody"] });
    expect(share.statusCode).toBe(400);
    expect((await call("acc", "PUT", "/files/share", { targetType: "file", targetId: ids.plan, everyone: false, userIds: [ids.ram] })).statusCode).toBe(200);
    expect(await app.db!.notification.count({ where: { userId: ids.ram, type: "files" } })).toBe(1);
    const open = await call("ram", "GET", `/files/${ids.plan}/file`);
    expect(open.statusCode).toBe(200);
    expect(open.headers["content-type"]).toBe("application/pdf");
    expect(String(open.headers["content-disposition"])).toContain("inline");
    expect(open.headers["x-content-type-options"]).toBe("nosniff");
    expect(names(await call("ram", "GET", "/files/list")).files).toEqual(["plan.pdf"]);   // shown at the top: its folder is not shared
    expect((await call("ram", "DELETE", `/files/${ids.plan}`)).statusCode).toBe(403);   // shared to read only
    expect((await call("ram", "PATCH", `/files/${ids.plan}`, { name: "mine" })).statusCode).toBe(403);
    expect((await call("acc", "GET", `/files/share?targetType=file&targetId=${ids.plan}`)).json().data).toEqual({ everyone: false, userIds: [ids.ram] });
    expect((await call("ram", "GET", `/files/share?targetType=file&targetId=${ids.plan}`)).statusCode).toBe(403);

    expect((await call("acc", "PUT", "/files/share", { targetType: "folder", targetId: ids.contracts, everyone: true, userIds: [] })).statusCode).toBe(200);
    expect(names(await call("ram", "GET", "/files/list")).folders).toEqual(["Contracts"]);
    const inFolder = names(await call("ram", "GET", `/files/list?folderId=${ids.contracts}`));
    expect(inFolder.files).toEqual(["plan (2).pdf", "plan.pdf"]);
    expect((await up("ram", "mine.pdf", pdf(), ids.contracts)).statusCode).toBe(403);   // a viewer
    expect((await call("acc", "PUT", "/files/share", { targetType: "folder", targetId: ids.contracts, everyone: false, userIds: [] })).statusCode).toBe(200);
    expect((await call("ram", "GET", `/files/list?folderId=${ids.contracts}`)).statusCode).toBe(404);   // unshared again
  });
});

describe("Changing and deleting", () => {
  it("renames and moves your own files, refuses clashes and loops, and deleting frees the space and the bytes", async () => {
    const b = (await call("acc", "POST", "/files/folders", { name: "Archive", parentId: ids.contracts })).json().data.id;
    expect((await call("acc", "PATCH", `/files/folders/${ids.contracts}`, { parentId: b })).statusCode).toBe(400);   // a folder inside itself
    expect((await call("acc", "PATCH", `/files/${ids.plan}`, { name: "plan (2)" })).statusCode).toBe(409);
    expect((await call("acc", "PATCH", `/files/${ids.plan}`, { name: "contract-2083", folderId: b })).statusCode).toBe(200);
    expect(names(await call("acc", "GET", `/files/list?folderId=${b}`)).files).toEqual(["contract-2083.pdf"]);
    const before = (await call("acc", "GET", "/files/usage")).json().data;
    expect(before.files).toBe(3);
    expect(before.usedBytes).toBeGreaterThan(0);
    expect((await call("ram", "DELETE", `/files/folders/${ids.contracts}`)).statusCode).toBe(404);
    expect((await call("acc", "DELETE", `/files/folders/${ids.contracts}`)).statusCode).toBe(200);
    const after = (await call("acc", "GET", "/files/usage")).json().data;
    expect(after.files).toBe(1);
    expect(readdirSync(join(media, "private", "files"))).toHaveLength(1);
    expect(await app.db!.fileFolder.count({ where: { tenantId: ids.biz } })).toBe(0);
    expect(existsSync(join(media, "private", "files"))).toBe(true);
  });
});

describe("The storage limit and other businesses", () => {
  it("refuses an upload that would pass the limit with the usual 402, and a smaller one still fits", async () => {
    const free = (await app.db!.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Tiny Hut", type: "hotel", planId: PLANS.find((p) => p.type === "hotel" && p.price === 0)!.id }))).id;
    const u0 = (await call("owner", "GET", "/files/usage", undefined, free)).json().data;
    expect(u0).toMatchObject({ quotaMb: 100, usedBytes: 0 });
    const big = pdf(20 * 1024 * 1024 - 23);   // exactly 20 MB
    for (let i = 0; i < 5; i++) expect((await up("owner", `big${i}.pdf`, big, null, free)).statusCode).toBe(200);
    const over = await up("owner", "one-more.pdf", pdf(), null, free);
    expect(over.statusCode).toBe(402);
    expect(over.json()).toMatchObject({ code: "limit_reached", details: { appId: "files", key: "storage_mb", limit: 100 } });
    expect((await call("owner", "GET", "/files/usage", undefined, free)).json().data.percent).toBe(100);
    // Deleting gives the space back.
    const list = (await call("owner", "GET", "/files/list", undefined, free)).json().data.files as { id: string }[];
    expect((await call("owner", "DELETE", `/files/${list[0]!.id}`, undefined, free)).statusCode).toBe(200);
    expect((await up("owner", "one-more.pdf", pdf(), null, free)).statusCode).toBe(200);
  }, 60_000);
  it("never shows one business's files to another", async () => {
    const other = (await app.db!.$transaction((tx) => createWorkspace(tx, { ownerId: ids.ram!, name: "Other Inn", type: "hotel", planId: "hotel-pro" }))).id;
    const mine = (await call("acc", "GET", "/files/list")).json().data.files as { id: string }[];
    expect((await call("ram", "GET", `/files/${mine[0]!.id}/file`, undefined, other)).statusCode).toBe(404);
    expect(names(await call("ram", "GET", "/files/list", undefined, other))).toEqual({ files: [], folders: [] });
  });
});
