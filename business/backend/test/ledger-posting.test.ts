// Accounting posts by itself (apps/invoicing/backend/ledger.posting.ts + ledger.consumers.ts): invoices, payments, credit notes, expenses, POS sales,
// hotel stays and rent payments post balanced entries through the event outbox; a cancel, void, delete or change posts a reversal; nothing posts twice.
// Where it fits: business API tests (throwaway PostgreSQL from platform/test/setup-db.ts): npm run test -w @sheetal/business-api
// How it works: each step uses the real API, then drains the outbox (the dispatcher job is off in tests) and reads the books' balances.
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type {} from "@sheetal/platform/test/setup-db";
import type { FastifyInstance } from "fastify";
import { loadConfig } from "@sheetal/platform/core/config";
import { PLANS } from "@sheetal/backend-core/domain/plans";
import { runRentBills } from "@sheetal/app-rentals/backend/bills";
import { createWorkspace } from "@sheetal/backend-core/modules/accounts/workspace";
import { createSession } from "@sheetal/backend-core/modules/auth/sessions";
import { buildApp } from "../src/app.js";

let app: FastifyInstance;
const tok: Record<string, string> = {};
const ids: Record<string, string> = {};
const call = (who: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, body: object | undefined, tenant: string, branch?: string) =>
  app.inject({ method, url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${tok[who]}`, "x-tenant-id": tenant, ...(branch ? { "x-branch": branch } : {}) } });
const day = (n: number) => new Date(Date.now() + n * 864e5 + 345 * 60_000).toISOString().slice(0, 10);
const drain = async () => { const r = await app.events!.dispatcher.drain() as { failed: number }; expect(r.failed).toBe(0); };

/** Balances by ready key, in rupees, for one business. */
async function books(tenant: string) {
  const rows = (await call("owner", "GET", "/ledger/accounts", undefined, tenant)).json().data as { systemKey: string | null; balance: number }[];
  return Object.fromEntries(rows.filter((r) => r.systemKey).map((r) => [r.systemKey, r.balance / 100])) as Record<string, number>;
}
const autoEntries = (tenant: string) => app.db!.journalEntry.count({ where: { tenantId: tenant, source: { not: "manual" } } });

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetal.test" }, "business"));
  const db = app.db!;
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, ledger_accounts, journal_entries, journal_lines, ledger_posting_rules, audit_logs, event_outbox, biz_invoices, doc_counters, expenses, pos_bills, bookings, rooms, app_settings RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  for (const k of ["owner", "staff"]) {
    const u = await db.user.create({ data: { email: `${k}@posting.test`, userName: `post-${k}`, emailVerifiedAt: new Date() } });
    ids[k] = u.id;
    tok[k] = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
  }
  ids.hotel = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Lakeside Inn", type: "hotel", planId: "hotel-pro" }))).id;
  ids.agency = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Everest Realty", type: "agency", planId: "agency-business" }))).id;
  ids.hotelHead = (await db.branch.findFirstOrThrow({ where: { tenantId: ids.hotel } })).id;
  ids.head = (await db.branch.findFirstOrThrow({ where: { tenantId: ids.agency } })).id;
  const role = await db.role.findFirstOrThrow({ where: { tenantId: ids.hotel, key: { notIn: ["owner", "accountant"] } } });
  await db.membership.create({ data: { tenantId: ids.hotel!, userId: ids.staff!, roleId: role.id, status: "active" } });
});
afterAll(async () => { await app.close(); });

describe("Posting rules", () => {
  it("start on, from today, with the ready accounts; only owners and accountants change them", async () => {
    const r = await call("owner", "GET", "/ledger/posting", undefined, ids.hotel!);
    expect(r.statusCode).toBe(200);
    const d = r.json().data;
    expect(d.rules).toMatchObject({ on: true, sources: { invoices: true, expenses: true, pos: true, hotel: true, rent: true, payroll: true }, income: { hotel: "key:sales_rooms" } });
    expect(d.rules.from).toBe(day(0));
    expect(d.accounts.some((a: { key: string }) => a.key === "sheetal_due")).toBe(true);
    expect((await call("staff", "PUT", "/ledger/posting", { ...d.rules, on: false }, ids.hotel!)).statusCode).toBe(403);
    // Start earlier so the test's documents (dated today and before) post.
    for (const t of [ids.hotel!, ids.agency!]) {
      const cur = (await call("owner", "GET", "/ledger/posting", undefined, t)).json().data.rules;
      expect((await call("owner", "PUT", "/ledger/posting", { ...cur, from: "2025-01-01" }, t)).statusCode).toBe(200);
    }
    expect((await call("owner", "PUT", "/ledger/posting", { ...d.rules, income: { ...d.rules.income, pos: "key:cash" } }, ids.hotel!)).statusCode).toBe(400);
  });
});

describe("Invoices", () => {
  it("a sent invoice posts once; a payment, a credit note and a cancel follow it; drafts post nothing", async () => {
    const base = { to: "Sita Gurung", date: day(0), due: day(10), vatPct: 13, lines: [{ what: "Consultation", qty: 1, rate: 10_000 }], branchId: ids.head };
    const draft = (await call("owner", "POST", "/invoices", { ...base, send: false }, ids.agency!)).json().data;
    const sent = (await call("owner", "POST", "/invoices", { ...base, send: true }, ids.agency!)).json().data;
    await drain();
    let b = await books(ids.agency!);
    expect(b).toMatchObject({ receivable: 11_300, sales_other: 10_000, vat_output: 1_300 });
    expect(await autoEntries(ids.agency!)).toBe(1);
    await drain();   // delivering again posts nothing
    expect(await autoEntries(ids.agency!)).toBe(1);

    expect((await call("owner", "POST", `/invoices/${sent.id}/receipts`, { amount: 5_000, method: "fonepay", at: day(0) }, ids.agency!)).statusCode).toBe(200);
    expect((await call("owner", "POST", `/invoices/${sent.id}/credit`, { amount: 1_130, reason: "Discount agreed" }, ids.agency!)).statusCode).toBe(200);
    await drain();
    b = await books(ids.agency!);
    expect(b).toMatchObject({ wallet: 5_000, receivable: 11_300 - 5_000 - 1_130, sales_other: 9_000, vat_output: 1_170 });

    const other = (await call("owner", "POST", "/invoices", { ...base, send: true, lines: [{ what: "Fee", qty: 1, rate: 1_000 }] }, ids.agency!)).json().data;
    await drain();
    expect((await books(ids.agency!)).sales_other).toBe(10_000);
    expect((await call("owner", "POST", `/invoices/${other.id}/cancel`, { reason: "Raised by mistake" }, ids.agency!)).statusCode).toBe(200);
    await drain();
    expect((await books(ids.agency!)).sales_other).toBe(9_000);
    const rev = await app.db!.journalEntry.findFirst({ where: { tenantId: ids.agency, source: "reversal" } });
    expect(rev?.memo).toMatch(/^Reversal of JE-\d+: Invoice/);
    expect(await app.db!.journalEntry.count({ where: { tenantId: ids.agency, sourceId: { startsWith: `${draft.id}|` } } })).toBe(0);
    const tb = (await call("owner", "GET", "/ledger/reports/trial-balance", undefined, ids.agency!)).json().data;
    expect(tb.balanced).toBe(true);
  });
});

describe("Expenses", () => {
  it("post to the category's account; a change reverses and posts again; a delete reverses", async () => {
    const e = (await call("owner", "POST", "/expenses", { date: day(0), category: "utilities", amount: 2_000, method: "cash", branchId: ids.head }, ids.agency!)).json().data;
    await drain();
    expect(await books(ids.agency!)).toMatchObject({ exp_utilities: 2_000, cash: -2_000 });
    expect((await call("owner", "PUT", `/expenses/${e.id}`, { date: day(0), category: "utilities", amount: 2_500, method: "bank", version: e.version ?? 1 }, ids.agency!)).statusCode).toBe(200);
    await drain();
    expect(await books(ids.agency!)).toMatchObject({ exp_utilities: 2_500, cash: 0, bank: -2_500 });
    expect((await call("owner", "DELETE", `/expenses/${e.id}`, undefined, ids.agency!)).statusCode).toBe(200);
    await drain();
    expect(await books(ids.agency!)).toMatchObject({ exp_utilities: 0, bank: 0 });
  });
});

describe("Rent", () => {
  it("a recorded rent payment posts as rent income; removing it reverses", async () => {
    const o = (await call("owner", "POST", "/rentals/owners", { name: "Ram Thapa", feePct: 8, branchId: ids.head }, ids.agency!)).json().data;
    const u = (await call("owner", "POST", "/rentals/units", { ownerId: o.id, property: "Sanepa Apartments", name: "Flat 3A", kind: "2 BHK", rent: 20_000 }, ids.agency!)).json().data;
    expect((await call("owner", "POST", "/rentals/leases", { start: "2025-01-01", end: "2027-12-31", renter: "Sita Sharma", phone: "9800000000", rent: 20_000, deposit: 0, dueDay: 7, lateFeePct: 0, lateAfterDays: 5, unitId: u.id }, ids.agency!)).statusCode).toBe(200);
    await runRentBills(app.db!, { today: "2026-03-10", tenantId: ids.agency });
    const bill = await app.db!.rentBill.findFirstOrThrow({ where: { tenantId: ids.agency } });
    const pay = await call("owner", "POST", `/rentals/bills/${bill.id}/payments`, { amount: 20_000, method: "bank", paidOn: "2026-03-12" }, ids.agency!);
    expect(pay.statusCode).toBe(200);
    await drain();
    expect((await books(ids.agency!)).sales_rent).toBe(20_000);
    const payment = await app.db!.rentPayment.findFirstOrThrow({ where: { tenantId: ids.agency } });
    expect((await call("owner", "DELETE", `/rentals/payments/${payment.id}`, undefined, ids.agency!)).statusCode).toBe(200);
    await drain();
    expect((await books(ids.agency!)).sales_rent).toBe(0);
  });
});

describe("Hotel and POS", () => {
  it("POS sales post with VAT, a void reverses, a bill on a room waits for check-out; a stay posts at check-out", async () => {
    expect((await call("owner", "POST", "/menu", { items: [{ name: "Masala tea", price: 100, category: "Drinks" }] }, ids.hotel!)).statusCode).toBe(200);
    const item = (await call("owner", "GET", "/menu", undefined, ids.hotel!)).json().data[0];
    await call("owner", "POST", "/shifts/open", { float: 0 }, ids.hotel!);
    const sale = (await call("owner", "POST", "/pos/bills", { outlet: "Café", method: "cash", lines: [{ itemId: item.id, name: "tea", qty: 10, price: 100 }] }, ids.hotel!)).json().data;
    await drain();
    // Rs 1,000 + 10% service = 1,100, VAT 13% = 143, total 1,243.
    expect(await books(ids.hotel!)).toMatchObject({ cash: 1_243, sales_food: 1_100, vat_output: 143 });
    expect((await call("owner", "POST", `/pos/bills/${sale.id}/void`, { note: "Wrong table" }, ids.hotel!)).statusCode).toBe(200);
    await drain();
    expect(await books(ids.hotel!)).toMatchObject({ cash: 0, sales_food: 0, vat_output: 0 });

    expect((await call("owner", "POST", "/rooms", { type: "Suite", rate: 5_000, nos: ["501"] }, ids.hotel!)).statusCode).toBe(200);
    const room = (await call("owner", "GET", "/rooms", undefined, ids.hotel!)).json().data[0];
    const bk = (await call("owner", "POST", "/bookings", { type: "Suite", guest: "Ram Thapa", from: day(0), to: day(1) }, ids.hotel!)).json().data;
    expect((await call("owner", "POST", `/bookings/${bk.id}/check-in`, { roomId: room.id, idChecked: true }, ids.hotel!)).statusCode).toBe(200);
    expect((await call("owner", "POST", "/pos/bills", { outlet: "Café", method: "room", bookingId: bk.id, lines: [{ itemId: item.id, name: "tea", qty: 10, price: 100 }] }, ids.hotel!)).statusCode).toBe(200);
    await drain();
    expect((await books(ids.hotel!)).sales_food).toBe(0);
    const open = (await call("owner", "GET", `/bookings/${bk.id}`, undefined, ids.hotel!)).json().data;
    const total = open.bill.total as number;   // (5,000 + 1,000) + 10% = 6,600, VAT 858 = 7,458
    expect(total).toBe(7_458);
    expect((await call("owner", "POST", `/bookings/${bk.id}/payments`, { method: "fonepay", amount: total }, ids.hotel!)).statusCode).toBe(200);
    await drain();
    expect(await books(ids.hotel!)).toMatchObject({ wallet: total, receivable: -total });
    expect((await call("owner", "POST", `/bookings/${bk.id}/check-out`, undefined, ids.hotel!)).statusCode).toBe(200);
    await drain();
    expect(await books(ids.hotel!)).toMatchObject({ wallet: 7_458, receivable: 0, sales_rooms: 6_600, vat_output: 858 });
    const tb = (await call("owner", "GET", "/ledger/reports/trial-balance", undefined, ids.hotel!)).json().data;
    expect(tb.balanced).toBe(true);

    // An invoice made from the stay takes its revenue over: the check-out entry is reversed, the invoice posts; the guest's payment never posts twice.
    const inv = (await call("owner", "POST", "/invoices/from-booking", { booking: open.code }, ids.hotel!)).json().data;
    expect((await call("owner", "POST", `/invoices/${inv.id}/send`, {}, ids.hotel!)).statusCode).toBe(200);
    await drain();
    const after = await books(ids.hotel!);
    expect(after.wallet).toBe(7_458);
    expect(after.receivable).toBe(0);
    expect(after.sales_rooms).toBe(0);
    expect(after.vat_output).toBe(858);
  });

  it("switched off, nothing new posts; earlier records can be posted later", async () => {
    const cur = (await call("owner", "GET", "/ledger/posting", undefined, ids.hotel!)).json().data.rules;
    expect((await call("owner", "PUT", "/ledger/posting", { ...cur, sources: { ...cur.sources, pos: false } }, ids.hotel!)).statusCode).toBe(200);
    const item = (await call("owner", "GET", "/menu", undefined, ids.hotel!)).json().data[0];
    expect((await call("owner", "POST", "/pos/bills", { outlet: "Café", method: "cash", lines: [{ itemId: item.id, name: "tea", qty: 1, price: 100 }] }, ids.hotel!)).statusCode).toBe(200);
    await drain();
    expect((await books(ids.hotel!)).sales_food).toBe(0);
    expect((await call("owner", "PUT", "/ledger/posting", cur, ids.hotel!)).statusCode).toBe(200);
    const r = await call("owner", "POST", "/ledger/posting/catch-up", {}, ids.hotel!);
    expect(r.statusCode).toBe(200);
    expect((await books(ids.hotel!)).sales_food).toBe(110);
    const n = await autoEntries(ids.hotel!);
    expect((await call("owner", "POST", "/ledger/posting/catch-up", {}, ids.hotel!)).statusCode).toBe(200);
    expect(await autoEntries(ids.hotel!)).toBe(n);   // twice posts nothing new
  });
});
