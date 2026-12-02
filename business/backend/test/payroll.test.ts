// Payroll and payslips (apps/people/backend/payroll.*): pay set-up, a monthly run from attendance and leave, SSF and TDS, approve, pay, payslip PDF and email,
// staff reading only their own payslips, and the posting to Accounting (approve = salaries to pay, paid = payout, reopen = reversal).
// Where it fits: business API tests (throwaway PostgreSQL from platform/test/setup-db.ts): npm run test -w @sheetal/business-api
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type {} from "@sheetal/platform/test/setup-db";
import type { FastifyInstance } from "fastify";
import { loadConfig } from "@sheetal/platform/core/config";
import { PLANS } from "@sheetal/backend-core/domain/plans";
import { createWorkspace } from "@sheetal/backend-core/modules/accounts/workspace";
import { createSession } from "@sheetal/backend-core/modules/auth/sessions";
import { buildApp } from "../src/app.js";

let app: FastifyInstance;
const tok: Record<string, string> = {};
const ids: Record<string, string> = {};
const call = (who: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, body?: object, tenant = ids.biz!) =>
  app.inject({ method, url: `/v1${url}`, payload: body, headers: { authorization: `Bearer ${tok[who]}`, "x-tenant-id": tenant } });
const drain = async () => { const r = await app.events!.dispatcher.drain() as { failed: number }; expect(r.failed).toBe(0); };
async function books() {
  const rows = (await call("owner", "GET", "/ledger/accounts")).json().data as { systemKey: string | null; balance: number }[];
  return Object.fromEntries(rows.filter((r) => r.systemKey).map((r) => [r.systemKey, r.balance / 100])) as Record<string, number>;
}
const MONTH = "2026-10";   // 31 days, five Saturdays: 26 working days

beforeAll(async () => {
  app = await buildApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: inject("databaseUrl"), SITE_URL: "https://sheetal.test" }, "business"));
  const db = app.db!;
  await db.$executeRawUnsafe(`TRUNCATE users, tenants, plans, ledger_accounts, journal_entries, journal_lines, ledger_posting_rules, payroll_rules, pay_runs, payslips, staff_pay, leave_types, leave_requests, attendance, audit_logs, event_outbox, outbound_emails RESTART IDENTITY CASCADE`);
  for (const p of PLANS) await db.plan.create({ data: { id: p.id, type: p.type, name: p.name, price: p.price, limits: p.limits, features: p.features, sort: p.sort } });
  for (const k of ["owner", "ram", "sita", "acc"]) {
    const u = await db.user.create({ data: { email: `${k}@payroll.test`, userName: k, firstName: k[0]!.toUpperCase() + k.slice(1), emailVerifiedAt: new Date() } });
    ids[k] = u.id;
    tok[k] = await createSession(app, u.id, { ip: "127.0.0.1", headers: {} } as never);
  }
  ids.biz = (await db.$transaction((tx) => createWorkspace(tx, { ownerId: ids.owner!, name: "Lakeside Inn", type: "hotel", planId: "hotel-pro" }))).id;
  ids.branch = (await db.branch.findFirstOrThrow({ where: { tenantId: ids.biz } })).id;
  const plain = await db.role.findFirstOrThrow({ where: { tenantId: ids.biz, key: { notIn: ["owner", "accountant"] } } });
  const accountant = await db.role.findFirstOrThrow({ where: { tenantId: ids.biz, key: "accountant" } });
  for (const k of ["ram", "sita"]) await db.membership.create({ data: { tenantId: ids.biz!, userId: ids[k]!, roleId: plain.id, status: "active" } });
  await db.membership.create({ data: { tenantId: ids.biz!, userId: ids.acc!, roleId: accountant.id, status: "active" } });
  // Roles made before payroll existed don't hold its permissions yet: the accountant role of this test business gets them like a new business would.
  // The books post from the day their rules start; start early so October's payroll posts.
  const rules = (await call("owner", "GET", "/ledger/posting")).json().data.rules;
  await call("owner", "PUT", "/ledger/posting", { ...rules, from: "2025-01-01" });
  await db.role.update({ where: { id: accountant.id }, data: { perms: { push: ["people.payroll.read:all", "people.payroll.manage:all"] } } });
});
afterAll(async () => { await app.close(); });

describe("Pay set-up and rules", () => {
  it("only people with payroll permissions see or change pay", async () => {
    expect((await call("ram", "GET", "/payroll/staff")).statusCode).toBe(403);
    expect((await call("ram", "PUT", `/payroll/staff/${ids.ram}`, { basic: 1000 })).statusCode).toBe(403);
    expect((await call("owner", "PUT", `/payroll/staff/${ids.ram}`, { basic: 50000, allowances: [{ name: "Food", amount: 10000 }], ssf: true, married: false })).statusCode).toBe(200);
    expect((await call("acc", "PUT", `/payroll/staff/${ids.sita}`, { basic: 30000, ssf: false, byAttendance: true })).statusCode).toBe(200);
    expect((await call("owner", "PUT", `/payroll/staff/${ids.ram}`, { basic: 0 })).statusCode).toBe(422);
    const list = (await call("owner", "GET", "/payroll/staff")).json().data as { userId: string; pay: { basic: number } | null }[];
    expect(list.find((x) => x.userId === ids.ram)?.pay?.basic).toBe(5_000_000);
    expect(list.find((x) => x.userId === ids.owner)?.pay).toBeNull();
  });
  it("keeps the rules configurable, with Nepal's as the default", async () => {
    const d = (await call("owner", "GET", "/payroll/rules")).json().data;
    expect(d.rules).toMatchObject({ ssfEmployeePct: 11, ssfEmployerPct: 20, tdsOn: true });
    expect((await call("owner", "PUT", "/payroll/rules", { ...d.rules, single: [{ upTo: 100, pct: 1 }, { upTo: 50, pct: 5 }, { upTo: null, pct: 9 }] })).statusCode).toBe(422);
  });
});

describe("A payroll run", () => {
  it("works out each payslip from pay, SSF, TDS, unpaid leave and absent days", async () => {
    const db = app.db!;
    const unpaid = await db.leaveType.create({ data: { tenantId: ids.biz!, name: "Unpaid", daysPerYear: 0, paid: false } });
    // Sita: two unpaid leave days (Mon 5 and Tue 6 Oct) and she checked in on 10 working days only, so the rest count as absent.
    await db.leaveRequest.create({ data: { tenantId: ids.biz!, branchId: ids.branch!, userId: ids.sita!, typeId: unpaid.id, fromDay: new Date("2026-10-05T00:00:00Z"), toDay: new Date("2026-10-06T00:00:00Z"), days: 2, status: "approved" } });
    for (const d of [7, 8, 9, 11, 12, 13, 14, 15, 16, 18]) await db.attendance.create({ data: { tenantId: ids.biz!, branchId: ids.branch!, userId: ids.sita!, day: new Date(`2026-10-${String(d).padStart(2, "0")}T00:00:00Z`), inAt: new Date(`2026-10-${String(d).padStart(2, "0")}T04:00:00Z`) } });
    expect((await call("owner", "POST", "/payroll/runs", { month: "2999-01" })).statusCode).toBe(400);
    const r = await call("owner", "POST", "/payroll/runs", { month: MONTH });
    expect(r.statusCode).toBe(200);
    expect((await call("owner", "POST", "/payroll/runs", { month: MONTH })).statusCode).toBe(409);
    ids.run = r.json().data.id;
    const slips = r.json().data.slips as { userId: string; gross: number; ssfEmployee: number; ssfEmployer: number; tds: number; net: number; unpaidDays: number; workingDays: number; absentDays: number }[];
    const ram = slips.find((s) => s.userId === ids.ram)!;
    // Rs 50,000 basic + 10,000 food. SSF employee 11% of 50,000 = 5,500, employer 20% = 10,000. Taxable a year (60,000 - 5,500) x 12 = 6,54,000;
    // the 1% first slab is waived for SSF; 1,54,000 at 10% = 15,400 a year = 1,283.33 a month.
    expect(ram).toMatchObject({ workingDays: 26, unpaidDays: 0, gross: 6_000_000, ssfEmployee: 550_000, ssfEmployer: 1_000_000, tds: 128_333, net: 6_000_000 - 550_000 - 128_333 });
    const sita = slips.find((s) => s.userId === ids.sita)!;
    expect(sita.unpaidDays).toBe(2 + (26 - 2 - 10));   // two unpaid leave days + 14 working days with no check-in
    expect(sita.gross).toBe(Math.round(3_000_000 * (26 - 16) / 26));
    expect(sita.ssfEmployee).toBe(0);
  });

  it("lets a manager add extra pay or a deduction to a draft, and refuses a deduction bigger than the pay", async () => {
    const run = (await call("owner", "GET", `/payroll/runs/${ids.run}`)).json().data;
    const ram = run.slips.find((s: { userId: string }) => s.userId === ids.ram);
    ids.ramSlip = ram.id;
    const ok = await call("acc", "PATCH", `/payroll/slips/${ram.id}`, { extra: 5000, extraNote: "Dashain bonus", otherDeduction: 2000, otherNote: "Advance back" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data).toMatchObject({ extra: 500_000, otherDeduction: 200_000 });
    expect((await call("acc", "PATCH", `/payroll/slips/${ram.id}`, { otherDeduction: 900000 })).statusCode).toBe(400);
    expect((await call("ram", "PATCH", `/payroll/slips/${ram.id}`, { extra: 1 })).statusCode).toBe(403);
  });

  it("keeps drafts private: a person sees their own payslip only after approval, and never another person's", async () => {
    expect((await call("ram", "GET", "/payroll/my")).json().data).toEqual([]);
    expect((await call("ram", "GET", `/payroll/slips/${ids.ramSlip}`)).statusCode).toBe(404);
    expect((await call("owner", "POST", `/payroll/runs/${ids.run}/email`)).statusCode).toBe(400);   // not approved yet
  });

  it("approves, tells people, posts salaries to pay once, and the payslips open", async () => {
    expect((await call("ram", "POST", `/payroll/runs/${ids.run}/approve`)).statusCode).toBe(403);
    const a = await call("owner", "POST", `/payroll/runs/${ids.run}/approve`);
    expect(a.statusCode).toBe(200);
    expect((await call("owner", "POST", `/payroll/runs/${ids.run}/approve`)).statusCode).toBe(400);
    expect((await call("owner", "POST", `/payroll/runs/${ids.run}/refresh`)).statusCode).toBe(400);   // locked
    await drain();
    const ram = (await call("ram", "GET", "/payroll/my")).json().data as { id: string; month: string; net: number }[];
    expect(ram).toHaveLength(1);
    expect(ram[0]!.id).toBe(ids.ramSlip);
    expect(await app.db!.notification.count({ where: { userId: ids.ram, type: "payroll" } })).toBe(1);
    // Ram: gross 60,000 + 5,000 bonus = 65,000. SSF 5,500 / 10,000. TDS on (65,000 - 5,500) x 12 = 7,14,000: first slab waived, 2,00,000 at 10% + 14,000 at 20% = 22,800 a year = 1,900 a month. Sita is not in SSF: 1% from the first rupee.
    const sita = (await call("sita", "GET", "/payroll/my")).json().data[0];
    expect((await call("sita", "GET", `/payroll/slips/${ids.ramSlip}`)).statusCode).toBe(404);
    expect((await call("sita", "GET", `/payroll/slips/${sita.id}`)).statusCode).toBe(200);
    const b = await books();
    const tds = 1_900 + sita.tds / 100;
    expect(b.exp_salaries).toBeCloseTo(65_000 + sita.gross / 100, 2);
    expect(b.exp_ssf).toBe(10_000);
    expect(b.ssf_payable).toBe(15_500);
    expect(b.tds).toBeCloseTo(tds, 2);
    expect(b.advances).toBe(-2_000);   // the advance taken back
    expect(b.salaries_payable).toBeCloseTo(65_000 - 5_500 - 1_900 - 2_000 + sita.net / 100, 2);
    const tb = (await call("owner", "GET", "/ledger/reports/trial-balance")).json().data;
    expect(tb.balanced).toBe(true);
    ids.sitaSlip = sita.id;
  });

  it("makes a real PDF for the person's own payslip", async () => {
    const r = await call("ram", "GET", `/payroll/slips/${ids.ramSlip}/pdf`);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("application/pdf");
    const body = r.rawPayload.toString("latin1");
    expect(body.startsWith("%PDF-1.4")).toBe(true);
    expect(body).toContain("Net pay");
    expect(body.trimEnd().endsWith("%%EOF")).toBe(true);
    expect((await call("sita", "GET", `/payroll/slips/${ids.ramSlip}/pdf`)).statusCode).toBe(404);
  });

  it("emails each person their payslip", async () => {
    const r = await call("owner", "POST", `/payroll/runs/${ids.run}/email`);
    expect(r.statusCode).toBe(200);
    expect(r.json().message).toMatch(/^2 payslips emailed/);
    const mail = await app.db!.outboundEmail.findFirstOrThrow({ where: { to: "ram@payroll.test" } });
    expect(mail.subject).toBe("Your payslip for October 2026");
    expect(mail.text).toContain("Net pay:");
  });

  it("reopens (the entry is reversed), then approves and pays: the payout posts once", async () => {
    expect((await call("owner", "POST", `/payroll/runs/${ids.run}/reopen`)).statusCode).toBe(200);
    await drain();
    expect((await books()).exp_salaries).toBe(0);
    expect((await call("owner", "POST", `/payroll/runs/${ids.run}/approve`)).statusCode).toBe(200);
    await drain();
    const salaries = (await books()).exp_salaries;
    expect(salaries).toBeGreaterThan(65_000);
    expect((await call("owner", "POST", `/payroll/runs/${ids.run}/pay`, { paidOn: "2026-09-01", method: "bank" })).statusCode).toBe(400);   // before the month
    expect((await call("owner", "POST", `/payroll/runs/${ids.run}/pay`, { paidOn: "2026-11-02", method: "bank" })).statusCode).toBe(200);
    expect((await call("owner", "POST", `/payroll/runs/${ids.run}/pay`, { paidOn: "2026-11-02", method: "bank" })).statusCode).toBe(400);
    await drain();
    await drain();
    const b = await books();
    expect(b.salaries_payable).toBeCloseTo(0, 2);
    expect(b.bank).toBeLessThan(0);
    expect(b.exp_salaries).toBe(salaries);
    expect((await call("owner", "POST", `/payroll/runs/${ids.run}/reopen`)).statusCode).toBe(400);   // paid: closed
    expect((await call("owner", "GET", "/ledger/reports/trial-balance")).json().data.balanced).toBe(true);
    expect((await call("owner", "DELETE", `/payroll/runs/${ids.run}`)).statusCode).toBe(400);
  });

  it("never shows one business's payroll to another", async () => {
    const other = (await app.db!.$transaction((tx) => createWorkspace(tx, { ownerId: ids.ram!, name: "Other Inn", type: "hotel", planId: "hotel-pro" }))).id;
    expect((await call("ram", "GET", "/payroll/runs", undefined, other)).json().data).toEqual([]);
    expect((await call("ram", "GET", `/payroll/runs/${ids.run}`, undefined, other)).statusCode).toBe(404);
    expect((await call("ram", "GET", `/payroll/slips/${ids.ramSlip}`, undefined, other)).statusCode).toBe(404);
  });
});
