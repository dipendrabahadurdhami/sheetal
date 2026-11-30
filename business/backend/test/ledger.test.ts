// The books (Accounting inside Invoicing, apps/invoicing/backend/ledger.*): ready chart, double entry, reversal, and reports that add up.
// Where it fits: business API tests (throwaway PostgreSQL from platform/test/setup-db.ts): npm run test -w @sheetal/business-api
// Rules covered: unequal or one-sided entries are refused; numbers are per business; a reversal happens once; an automatic entry posts once
// per source; trial balance, profit and loss, balance sheet and VAT agree with the entries; another business sees nothing; roles without
// the permission are refused.
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type {} from "@sheetal/platform/test/setup-db";
import type { FastifyInstance } from "fastify";
import { loadConfig } from "@sheetal/platform/core/config";
import { buildSystemContext } from "@sheetal/platform/tenancy/system-context";
import { effectiveLimits } from "@sheetal/backend-core/domain/addons";
import { PLANS } from "@sheetal/backend-core/domain/plans";
import { createWorkspace } from "@sheetal/backend-core/modules/accounts/workspace";
import { createSession } from "@sheetal/backend-core/modules/auth/sessions";
import { LedgerService } from "@sheetal/app-invoicing/backend";
import { buildApp } from "../src/app.js";

let app: FastifyInstance;
const tok: Record<string, string> = {};
const ids: Record<string, string> = {};
const acct: Record<string, string> = {};
const call = (who: string, method: "GET" | "POST" | "PATCH", url: string, body: object | undefined, tenant: string) =>
  app.inject({ method, url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${tok[who]}`, "x-tenant-id": tenant } });
const today = new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetal.test" }, "business"));
  const db = app.db!;
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, ledger_accounts, journal_entries, journal_lines, audit_logs RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  for (const k of ["owner", "other"]) {
    const u = await db.user.create({ data: { email: `${k}@ledger.test`, userName: `lg-${k}`, emailVerifiedAt: new Date() } });
    ids[k] = u.id;
    tok[k] = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
  }
  ids.biz = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Lakeside Inn", type: "hotel", planId: "hotel-pro" }))).id;
  ids.otherBiz = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.other!, name: "Other Inn", type: "hotel", planId: "hotel-pro" }))).id;
});
afterAll(async () => { await app.close(); });

describe("The books", () => {
  it("creates the ready chart the first time, with zero balances", async () => {
    const r = await call("owner", "GET", "/ledger/accounts", undefined, ids.biz!);
    expect(r.statusCode).toBe(200);
    const rows = r.json().data as { id: string; systemKey: string; balance: number }[];
    expect(rows.length).toBeGreaterThan(25);
    for (const x of rows) if (x.systemKey) acct[x.systemKey] = x.id;
    expect(rows.every((x) => x.balance === 0)).toBe(true);
  });

  it("refuses unequal, one-sided and single-line entries", async () => {
    const bad = (lines: object[]) => call("owner", "POST", "/ledger/entries", { date: today, memo: "Bad entry", lines }, ids.biz!);
    expect((await bad([{ accountId: acct.cash, debit: 100 }, { accountId: acct.capital, credit: 90 }])).statusCode).toBe(400);
    expect((await bad([{ accountId: acct.cash, debit: 100, credit: 100 }, { accountId: acct.capital, credit: 0 }])).statusCode).toBe(400);
    expect([400, 422]).toContain((await bad([{ accountId: acct.cash, debit: 100 }])).statusCode);
  });

  it("posts entries and the reports add up", async () => {
    const post = (memo: string, lines: object[]) => call("owner", "POST", "/ledger/entries", { date: today, memo, lines }, ids.biz!);
    // Owner puts in Rs 1,00,000; a room sale of Rs 11,300 with 13% VAT paid by Fonepay; electricity Rs 2,260 with VAT, paid from the bank.
    expect((await post("Owner's capital", [{ accountId: acct.bank, debit: 100000 }, { accountId: acct.capital, credit: 100000 }])).statusCode).toBe(200);
    expect((await post("Room sale", [{ accountId: acct.wallet, debit: 11300 }, { accountId: acct.sales_rooms, credit: 10000 }, { accountId: acct.vat_output, credit: 1300 }])).statusCode).toBe(200);
    const e = await post("NEA bill", [{ accountId: acct.exp_utilities, debit: 2000 }, { accountId: acct.vat_input, debit: 260 }, { accountId: acct.bank, credit: 2260 }]);
    expect(e.json().data.no).toBe("JE-3");
    const pl = (await call("owner", "GET", "/ledger/reports/profit-loss", undefined, ids.biz!)).json().data;
    expect(pl).toMatchObject({ totalIncome: 1_000_000, totalExpenses: 200_000, profit: 800_000 });
    const tb = (await call("owner", "GET", "/ledger/reports/trial-balance", undefined, ids.biz!)).json().data;
    expect(tb.balanced).toBe(true);
    const bs = (await call("owner", "GET", "/ledger/reports/balance-sheet", undefined, ids.biz!)).json().data;
    expect(bs).toMatchObject({ balanced: true, totalAssets: 10_930_000, earnings: 800_000 });
    const vat = (await call("owner", "GET", "/ledger/reports/vat", undefined, ids.biz!)).json().data;
    expect(vat).toMatchObject({ output: 130_000, input: 26_000, payable: 104_000 });
    const ov = (await call("owner", "GET", "/ledger/overview", undefined, ids.biz!)).json().data;
    expect(ov).toMatchObject({ cash: 10_904_000, vatDue: 104_000, profitThisYear: 800_000, entries: 3 });
    const led = (await call("owner", "GET", `/ledger/accounts/${acct.bank}/ledger`, undefined, ids.biz!)).json().data;
    expect(led.lines.map((l: { balance: number }) => l.balance)).toEqual([10_000_000, 9_774_000]);
    ids.entry = e.json().data.id;
  });

  it("reverses an entry once, and the reversal undoes it", async () => {
    const r = await call("owner", "POST", `/ledger/entries/${ids.entry}/reverse`, {}, ids.biz!);
    expect(r.statusCode).toBe(200);
    expect((await call("owner", "POST", `/ledger/entries/${ids.entry}/reverse`, {}, ids.biz!)).statusCode).toBe(409);
    const pl = (await call("owner", "GET", "/ledger/reports/profit-loss", undefined, ids.biz!)).json().data;
    expect(pl.totalExpenses).toBe(0);
  });

  it("posts an automatic entry once per source document", async () => {
    const ctx = await buildSystemContext({ db: app.db as never, log: app.log, tenantId: ids.biz!, handlerId: "test.ledger", requestId: "t1" }, { effectiveLimits: (db: never, t: never, plan: never) => effectiveLimits(db, t, plan) } as never);
    const s = new LedgerService();
    const one = () => s.postAuto(ctx as never, { source: "invoice", sourceId: "inv-1", date: today, memo: "Invoice INV-1", lines: [{ key: "receivable", debitPaisa: 565_000n }, { key: "sales_other", creditPaisa: 500_000n }, { key: "vat_output", creditPaisa: 65_000n }] });
    const [a, b] = [await one(), await one()];
    expect(a.id).toBe(b.id);
    expect(await app.db!.journalEntry.count({ where: { tenantId: ids.biz, source: "invoice" } })).toBe(1);
  });

  it("never shows one business's books to another, and checks the role", async () => {
    expect((await call("other", "GET", `/ledger/accounts/${acct.bank}/ledger`, undefined, ids.otherBiz!)).statusCode).toBe(404);
    expect((await call("other", "POST", `/ledger/entries/${ids.entry}/reverse`, {}, ids.otherBiz!)).statusCode).toBe(404);
    expect((await call("other", "GET", "/ledger/overview", undefined, ids.otherBiz!)).json().data.entries).toBe(0);
    expect((await call("other", "GET", "/ledger/overview", undefined, ids.biz!)).statusCode).toBeGreaterThanOrEqual(400);
  });
});
