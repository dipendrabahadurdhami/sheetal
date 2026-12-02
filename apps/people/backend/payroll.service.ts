// Payroll and payslips (People app): the pay set-up of each staff member, the business's payroll rules, the monthly run and the payslips.
// Where it fits: payroll.routes.ts calls one method per address. The books (Accounting, in the Invoicing app) post a run by listening to the events published here
// (people.payroll.approved / paid / reopened): this file never writes to the books.
// How it works: a run is made for one month in draft: every active staff member with a pay set-up gets a payslip worked out by payroll.calc.ts from their basic pay and
// allowances, the working days of the month (Saturday is the weekly off day), approved leave (unpaid leave types take pay away) and, if switched on for that person,
// days with no check-in. A manager can add extra pay or a deduction to a payslip and refresh the run while it is a draft. Approving locks it, tells each person, and posts
// "salaries to pay" to the books; marking it paid (date and way) posts the payout. A paid run cannot be changed; an approved one can be reopened (the books reverse it).
// Rules: people.payroll.manage changes things, people.payroll.read looks at every payslip; any member reads only their OWN payslips, and only once the run is approved.
// Payroll is business-wide (not cut by branch). Money is BigInt paisa inside and plain paisa numbers in answers. Nothing here is a hard delete except a draft run.

import { z } from "zod";
import type { Prisma } from "@prisma/client";
import type { BusinessContext } from "@sheetal/platform/core/context";
import { actorIdOf } from "@sheetal/platform/core/context";
import { badRequest, conflict, forbidden, notFound } from "@sheetal/platform/core/errors";
import type { EventBus } from "@sheetal/platform/core/events";
import { notify } from "@sheetal/platform/notify/index";
import { PayrollRules, computeSlip, defaultPayrollRules } from "./payroll.calc.js";
import { monthWord, payslipPdf, rs } from "./payslip.pdf.js";
import { days, isOff, monthEnd, nameOf, today, valid, workDays, ymd, dayOf } from "./time.js";

type Tx = Prisma.TransactionClient;
const tx = (ctx: BusinessContext): Tx => (ctx.tx ?? ctx.db) as unknown as Tx;
const READ = "people.payroll.read", MANAGE = "people.payroll.manage";
const P = (rupees: number) => BigInt(Math.round(rupees * 100));
const n = (p: bigint) => Number(p);
const METHODS = ["cash", "bank", "fonepay", "esewa", "khalti", "cheque", "other"] as const;

export const PAYROLL_EVENTS = { approved: "people.payroll.approved", paid: "people.payroll.paid", reopened: "people.payroll.reopened" } as const;

const money = z.coerce.number().min(0).max(1e9);
const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a month like 2026-11.");
const Allowance = z.object({ name: z.string().trim().min(1).max(60), amount: money });
const PayBody = z.object({
  basic: money.refine((v) => v > 0, "Basic pay must be more than zero."),
  allowances: z.array(Allowance).max(12).default([]),
  ssf: z.boolean().default(true), married: z.boolean().default(false), byAttendance: z.boolean().default(false),
  panNo: z.string().trim().max(20).nullish(), ssfNo: z.string().trim().max(30).nullish(), active: z.boolean().default(true),
}).strict();
const SlipBody = z.object({
  extra: money.optional(), extraNote: z.string().trim().max(120).nullish(),
  otherDeduction: money.optional(), otherNote: z.string().trim().max(120).nullish(),
}).strict();
const PayRunBody = z.object({ paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), method: z.enum(METHODS) }).strict();

type Slip = Awaited<ReturnType<Tx["payslip"]["findFirstOrThrow"]>>;
const allowancesOf = (j: unknown): { name: string; amountPaisa: bigint }[] => (Array.isArray(j) ? j : []).map((a: { name?: string; amountPaisa?: string | number }) => ({ name: String(a.name ?? ""), amountPaisa: BigInt(a.amountPaisa ?? 0) }));

export class PayrollService {
  constructor(private deps: { bus: EventBus }) {}

  private base(ctx: BusinessContext) {
    if (!ctx.entitlements.hasApp("people")) throw forbidden("Payroll is part of the People app. Add it in Apps and billing.");
  }
  private need(ctx: BusinessContext, perm: string) {
    this.base(ctx);
    if (!ctx.permissions.can(perm) && !(perm === READ && ctx.permissions.can(MANAGE))) throw forbidden("Your role can't do this in Payroll.");
  }
  private writable(ctx: BusinessContext) {
    this.need(ctx, MANAGE);
    if (ctx.impersonation?.readOnly) throw forbidden("A read-only support session can't change payroll.");
  }
  private async audit(t: BusinessContext, action: string, target: string, meta?: object) {
    await tx(t).auditLog.create({ data: { actorId: actorIdOf(t), tenantId: t.business.id, action, target: target.slice(0, 200), meta: (meta ?? {}) as Prisma.InputJsonValue } });
  }

  // ───── Rules ─────

  async rules(ctx: BusinessContext): Promise<PayrollRules> {
    const row = await tx(ctx).payrollRules.findUnique({ where: { tenantId: ctx.business.id } });
    const parsed = row ? PayrollRules.safeParse(row.rules) : null;
    return parsed?.success ? parsed.data : defaultPayrollRules();
  }
  async getRules(ctx: BusinessContext) { this.need(ctx, READ); return { rules: await this.rules(ctx), canManage: ctx.permissions.can(MANAGE), defaults: defaultPayrollRules() }; }
  async saveRules(ctx: BusinessContext, raw: unknown) {
    this.writable(ctx);
    const b = PayrollRules.parse(raw);
    await ctx.transaction(async (t) => {
      await tx(t).payrollRules.upsert({ where: { tenantId: ctx.business.id }, create: { tenantId: ctx.business.id, rules: b as unknown as Prisma.InputJsonValue, updatedBy: actorIdOf(ctx) }, update: { rules: b as unknown as Prisma.InputJsonValue, updatedBy: actorIdOf(ctx) } });
      await this.audit(t, "payroll.rules_saved", "Payroll rules", { ssfEmployeePct: b.ssfEmployeePct, ssfEmployerPct: b.ssfEmployerPct, tdsOn: b.tdsOn });
    });
    return { message: "Payroll rules saved. They apply to payslips worked out from now on." };
  }

  // ───── Pay set-up ─────

  private async members(ctx: BusinessContext) {
    const ms = await tx(ctx).membership.findMany({ where: { tenantId: ctx.business.id, status: "active" }, include: { user: { select: { id: true, userName: true, firstName: true, lastName: true, email: true } }, role: { select: { key: true } } } });
    return ms.map((m) => ({ userId: m.userId, name: nameOf(m.user), email: m.user.email, role: m.role.key }));
  }
  private payJson(p: Awaited<ReturnType<Tx["staffPay"]["findFirstOrThrow"]>>) {
    return { basic: n(p.basicPaisa), allowances: allowancesOf(p.allowances).map((a) => ({ name: a.name, amount: n(a.amountPaisa) })), ssf: p.ssf, married: p.married, byAttendance: p.byAttendance, panNo: p.panNo, ssfNo: p.ssfNo, active: p.active };
  }

  /** Everyone in the business with their pay set-up (or none yet). */
  async staff(ctx: BusinessContext) {
    this.need(ctx, READ);
    const [ms, pays] = await Promise.all([this.members(ctx), tx(ctx).staffPay.findMany({ where: { tenantId: ctx.business.id } })]);
    const byUser = new Map(pays.map((p) => [p.userId, p]));
    return ms.map((m) => { const p = byUser.get(m.userId); return { userId: m.userId, name: m.name, role: m.role, pay: p ? this.payJson(p) : null }; });
  }

  async savePay(ctx: BusinessContext, userId: string, raw: unknown) {
    this.writable(ctx);
    const b = PayBody.parse(raw);
    if (!(await this.members(ctx)).some((m) => m.userId === userId)) throw notFound("That person isn't an active member of this business.");
    const data = { basicPaisa: P(b.basic), allowances: b.allowances.map((a) => ({ name: a.name, amountPaisa: String(P(a.amount)) })) as Prisma.InputJsonValue, ssf: b.ssf, married: b.married, byAttendance: b.byAttendance,
      panNo: b.panNo || null, ssfNo: b.ssfNo || null, active: b.active, updatedBy: actorIdOf(ctx) };
    await ctx.transaction(async (t) => {
      await tx(t).staffPay.upsert({ where: { tenantId_userId: { tenantId: ctx.business.id, userId } }, create: { tenantId: ctx.business.id, userId, ...data }, update: data });
      await this.audit(t, "payroll.pay_saved", `Pay set-up of ${userId}`, { userId });   // amounts stay out of the audit line
    });
    return { message: "Pay set-up saved. It applies to the next payroll run or refresh." };
  }

  // ───── What a month's payslip is made of ─────

  private async figures(ctx: BusinessContext, month: string, pays: { userId: string; basicPaisa: bigint; allowances: unknown; ssf: boolean; married: boolean; byAttendance: boolean }[], rules: PayrollRules) {
    const first = `${month}-01`, last = monthEnd(month);
    const ids = pays.map((p) => p.userId);
    const [att, leaves, types] = await Promise.all([
      tx(ctx).attendance.findMany({ where: { tenantId: ctx.business.id, userId: { in: ids }, day: { gte: dayOf(first), lte: dayOf(last) }, deletedAt: null }, select: { userId: true, day: true } }),
      tx(ctx).leaveRequest.findMany({ where: { tenantId: ctx.business.id, userId: { in: ids }, status: "approved", deletedAt: null, fromDay: { lte: dayOf(last) }, toDay: { gte: dayOf(first) } } }),
      tx(ctx).leaveType.findMany({ where: { tenantId: ctx.business.id } }),
    ]);
    const typeOf = new Map(types.map((t) => [t.id, t]));
    const wd = workDays(first, last);
    const upTo = ymd(new Date(Math.min(dayOf(last).getTime(), dayOf(today()).getTime() - 86_400_000)));   // absences are counted up to yesterday
    return new Map(pays.map((p) => {
      const present = new Set(att.filter((a) => a.userId === p.userId).map((a) => ymd(a.day)));
      const covered = new Set<string>();
      let unpaidLeave = 0;
      const leave: Record<string, number> = {};
      for (const l of leaves.filter((x) => x.userId === p.userId)) {
        const t = typeOf.get(l.typeId);
        for (const d of days(ymd(l.fromDay) < first ? first : ymd(l.fromDay), ymd(l.toDay) > last ? last : ymd(l.toDay)).filter((x) => !isOff(x))) {
          const w = l.halfDay ? 0.5 : 1;
          covered.add(d);
          leave[t?.name ?? "Leave"] = (leave[t?.name ?? "Leave"] ?? 0) + w;
          if (t && !t.paid) unpaidLeave += w;
        }
      }
      let absent = 0;
      if (p.byAttendance) for (const d of days(first, upTo)) if (!isOff(d) && !present.has(d) && !covered.has(d)) absent += 1;
      const unpaid = unpaidLeave + absent;
      return [p.userId, { workingDays: wd, unpaidDays: unpaid, paidDays: Math.max(0, wd - unpaid), details: { presentDays: present.size, absentDays: absent, leave, byAttendance: p.byAttendance, ssf: p.ssf, married: p.married, rules: { ssfEmployeePct: rules.ssfEmployeePct, ssfEmployerPct: rules.ssfEmployerPct, tdsOn: rules.tdsOn } } }] as const;
    }));
  }

  private slipData(p: { basicPaisa: bigint; allowances: unknown; ssf: boolean; married: boolean }, f: { workingDays: number; unpaidDays: number; paidDays: number; details: object }, rules: PayrollRules, extra = 0n, other = 0n) {
    const al = allowancesOf(p.allowances);
    const c = computeSlip({ basicPaisa: p.basicPaisa, allowances: al, workingDays: f.workingDays, unpaidDays: f.unpaidDays, ssf: p.ssf, married: p.married, extraPaisa: extra, otherDeductionPaisa: other, rules });
    return { workingDays: f.workingDays, paidDays: f.paidDays, unpaidDays: f.unpaidDays, basicPaisa: p.basicPaisa, allowances: al.map((a) => ({ name: a.name, amountPaisa: String(a.amountPaisa) })) as Prisma.InputJsonValue,
      grossPaisa: c.grossPaisa, extraPaisa: extra, absenceDeductionPaisa: c.absenceDeductionPaisa, ssfEmployeePaisa: c.ssfEmployeePaisa, ssfEmployerPaisa: c.ssfEmployerPaisa, tdsPaisa: c.tdsPaisa,
      otherDeductionPaisa: other, netPaisa: c.netPaisa, details: f.details as Prisma.InputJsonValue, short: c.short };
  }

  // ───── Runs ─────

  private totals(slips: { grossPaisa: bigint; netPaisa: bigint; tdsPaisa: bigint; ssfEmployeePaisa: bigint; ssfEmployerPaisa: bigint }[]) {
    return { people: slips.length, gross: n(slips.reduce((s, x) => s + x.grossPaisa, 0n)), net: n(slips.reduce((s, x) => s + x.netPaisa, 0n)), tds: n(slips.reduce((s, x) => s + x.tdsPaisa, 0n)),
      ssf: n(slips.reduce((s, x) => s + x.ssfEmployeePaisa + x.ssfEmployerPaisa, 0n)) };
  }
  private runJson(r: { id: string; month: string; status: string; note: string | null; approvedAt: Date | null; paidOn: Date | null; paidMethod: string | null; slips: Parameters<PayrollService["totals"]>[0] }) {
    return { id: r.id, month: r.month, label: monthWord(r.month), status: r.status, note: r.note, approvedAt: r.approvedAt, paidOn: r.paidOn ? ymd(r.paidOn) : null, paidMethod: r.paidMethod, ...this.totals(r.slips) };
  }
  private slipJson(s: Slip, canSeeAll = true) {
    const d = (s.details ?? {}) as { presentDays?: number; absentDays?: number; leave?: Record<string, number> };
    return { id: s.id, runId: s.runId, userId: s.userId, name: s.name, month: s.month, label: monthWord(s.month), workingDays: s.workingDays, paidDays: s.paidDays, unpaidDays: s.unpaidDays,
      basic: n(s.basicPaisa), allowances: allowancesOf(s.allowances).map((a) => ({ name: a.name, amount: n(a.amountPaisa) })), gross: n(s.grossPaisa), extra: n(s.extraPaisa), extraNote: s.extraNote,
      absenceDeduction: n(s.absenceDeductionPaisa), ssfEmployee: n(s.ssfEmployeePaisa), ssfEmployer: n(s.ssfEmployerPaisa), tds: n(s.tdsPaisa), otherDeduction: n(s.otherDeductionPaisa), otherNote: s.otherNote,
      net: n(s.netPaisa), presentDays: d.presentDays ?? null, absentDays: d.absentDays ?? 0, leave: d.leave ?? {}, emailedAt: canSeeAll ? s.emailedAt : undefined };
  }

  async runs(ctx: BusinessContext) {
    this.need(ctx, READ);
    const rows = await tx(ctx).payRun.findMany({ where: { tenantId: ctx.business.id }, orderBy: { month: "desc" }, take: 36, include: { slips: true } });
    return rows.map((r) => this.runJson(r));
  }
  async run(ctx: BusinessContext, id: string) {
    this.need(ctx, READ);
    const r = await tx(ctx).payRun.findFirst({ where: { id, tenantId: ctx.business.id }, include: { slips: { orderBy: { name: "asc" } } } });
    if (!r) throw notFound("Payroll run not found.");
    return { ...this.runJson(r), slips: r.slips.map((s) => this.slipJson(s)) };
  }

  /** Makes the draft run of a month with a payslip for every active staff member who has a pay set-up. */
  async createRun(ctx: BusinessContext, raw: unknown) {
    this.writable(ctx);
    const { month } = z.object({ month: Month }).parse(raw);
    if (!valid(`${month}-01`) || `${month}-01` > today()) throw badRequest("You can run payroll for this month or an earlier one.");
    if (await tx(ctx).payRun.findFirst({ where: { tenantId: ctx.business.id, month }, select: { id: true } })) throw conflict(`There is already a payroll run for ${monthWord(month)}.`);
    const member = new Set((await this.members(ctx)).map((m) => m.userId));
    const pays = (await tx(ctx).staffPay.findMany({ where: { tenantId: ctx.business.id, active: true } })).filter((p) => member.has(p.userId));
    if (!pays.length) throw badRequest("Add each person's pay set-up first (Payroll → Staff pay).");
    const rules = await this.rules(ctx);
    const f = await this.figures(ctx, month, pays, rules);
    const names = new Map((await this.members(ctx)).map((m) => [m.userId, m.name]));
    const id = await ctx.transaction(async (t) => {
      const run = await tx(t).payRun.create({ data: { tenantId: ctx.business.id, month, createdBy: actorIdOf(ctx) } });
      for (const p of pays) {
        const { short: _s, ...d } = this.slipData(p, f.get(p.userId)!, rules);
        void _s;
        await tx(t).payslip.create({ data: { tenantId: ctx.business.id, runId: run.id, userId: p.userId, name: names.get(p.userId) ?? "Staff", month, ...d } });
      }
      await this.audit(t, "payroll.run_created", `Payroll ${month}`, { people: pays.length });
      return run.id;
    });
    return { message: `Payroll for ${monthWord(month)} is ready to check.`, data: await this.run(ctx, id) };
  }

  private async draft(ctx: BusinessContext, id: string) {
    const r = await tx(ctx).payRun.findFirst({ where: { id, tenantId: ctx.business.id } });
    if (!r) throw notFound("Payroll run not found.");
    if (r.status !== "draft") throw badRequest(r.status === "paid" ? "This run is paid and can't be changed." : "This run is approved. Reopen it to change it.");
    return r;
  }

  /** Works the draft's payslips out again from the latest pay set-up, attendance and leave (extra pay and deductions typed on a payslip stay). */
  async refreshRun(ctx: BusinessContext, id: string) {
    this.writable(ctx);
    const r = await this.draft(ctx, id);
    const slips = await tx(ctx).payslip.findMany({ where: { runId: r.id } });
    const pays = await tx(ctx).staffPay.findMany({ where: { tenantId: ctx.business.id, userId: { in: slips.map((s) => s.userId) } } });
    const rules = await this.rules(ctx);
    const f = await this.figures(ctx, r.month, pays, rules);
    await ctx.transaction(async (t) => {
      for (const s of slips) {
        const p = pays.find((x) => x.userId === s.userId);
        if (!p) continue;
        const { short: _s, ...d } = this.slipData(p, f.get(p.userId)!, rules, s.extraPaisa, s.otherDeductionPaisa);
        void _s;
        await tx(t).payslip.update({ where: { id: s.id }, data: d });
      }
      await this.audit(t, "payroll.run_refreshed", `Payroll ${r.month}`);
    });
    return { message: "Payslips worked out again.", data: await this.run(ctx, id) };
  }

  async editSlip(ctx: BusinessContext, slipId: string, raw: unknown) {
    this.writable(ctx);
    const b = SlipBody.parse(raw);
    const s = await tx(ctx).payslip.findFirst({ where: { id: slipId, tenantId: ctx.business.id } });
    if (!s) throw notFound("Payslip not found.");
    await this.draft(ctx, s.runId);
    const p = await tx(ctx).staffPay.findFirst({ where: { tenantId: ctx.business.id, userId: s.userId } });
    if (!p) throw badRequest("This person has no pay set-up any more.");
    const rules = await this.rules(ctx);
    const f = (await this.figures(ctx, s.month, [p], rules)).get(p.userId)!;
    const extra = b.extra === undefined ? s.extraPaisa : P(b.extra), other = b.otherDeduction === undefined ? s.otherDeductionPaisa : P(b.otherDeduction);
    const { short, ...d } = this.slipData(p, f, rules, extra, other);
    if (short) throw badRequest("The deductions are more than the pay. Lower them.");
    await ctx.transaction(async (t) => {
      await tx(t).payslip.update({ where: { id: s.id }, data: { ...d, extraNote: b.extraNote === undefined ? s.extraNote : b.extraNote || null, otherNote: b.otherNote === undefined ? s.otherNote : b.otherNote || null } });
      await this.audit(t, "payroll.slip_edited", `Payslip ${s.month} ${s.userId}`);
    });
    return { message: "Payslip saved.", data: this.slipJson(await tx(ctx).payslip.findFirstOrThrow({ where: { id: s.id } })) };
  }

  async deleteRun(ctx: BusinessContext, id: string) {
    this.writable(ctx);
    const r = await this.draft(ctx, id);
    await ctx.transaction(async (t) => { await tx(t).payRun.delete({ where: { id: r.id } }); await this.audit(t, "payroll.run_deleted", `Payroll ${r.month}`); });
    return { message: "Draft payroll deleted." };
  }

  /** Draft → approved: locks the figures, tells each person, and lets the books post "salaries to pay". */
  async approve(ctx: BusinessContext, id: string) {
    this.writable(ctx);
    const r = await this.draft(ctx, id);
    const slips = await tx(ctx).payslip.findMany({ where: { runId: r.id } });
    if (!slips.length) throw badRequest("This run has no payslips.");
    await ctx.transaction(async (t) => {
      const done = await tx(t).payRun.updateMany({ where: { id: r.id, status: "draft" }, data: { status: "approved", approvedBy: actorIdOf(ctx), approvedAt: new Date() } });
      if (!done.count) throw conflict("Someone else just approved this run.");
      await this.audit(t, "payroll.approved", `Payroll ${r.month}`, { people: slips.length });
      await this.deps.bus.publish(t, PAYROLL_EVENTS.approved, { runId: r.id, month: r.month }, 1);
    });
    await notify(ctx.db as never, slips.map((s) => s.userId), { type: "payroll", title: `Your payslip for ${monthWord(r.month)} is ready`, link: "/business/my-payslips", tenantId: ctx.business.id });
    return { message: `Payroll for ${monthWord(r.month)} approved and posted to Accounting.`, data: await this.run(ctx, id) };
  }

  async reopen(ctx: BusinessContext, id: string) {
    this.writable(ctx);
    const r = await tx(ctx).payRun.findFirst({ where: { id, tenantId: ctx.business.id } });
    if (!r) throw notFound("Payroll run not found.");
    if (r.status !== "approved") throw badRequest(r.status === "paid" ? "This run is paid and can't be reopened." : "This run is still a draft.");
    await ctx.transaction(async (t) => {
      await tx(t).payRun.update({ where: { id: r.id }, data: { status: "draft", approvedBy: null, approvedAt: null } });
      await this.audit(t, "payroll.reopened", `Payroll ${r.month}`);
      await this.deps.bus.publish(t, PAYROLL_EVENTS.reopened, { runId: r.id, month: r.month }, 1);
    });
    return { message: "Payroll reopened. Its entry in Accounting is reversed.", data: await this.run(ctx, id) };
  }

  /** Approved → paid: the date and way the salaries were paid; the books post the payout. */
  async markPaid(ctx: BusinessContext, id: string, raw: unknown) {
    this.writable(ctx);
    const b = PayRunBody.parse(raw);
    const r = await tx(ctx).payRun.findFirst({ where: { id, tenantId: ctx.business.id } });
    if (!r) throw notFound("Payroll run not found.");
    if (r.status !== "approved") throw badRequest(r.status === "paid" ? "This run is already paid." : "Approve the run first.");
    if (!valid(b.paidOn) || b.paidOn < `${r.month}-01` || b.paidOn > ymd(new Date(Date.now() + 864e5 + 345 * 60_000))) throw badRequest("Pick the day you paid, not before the month and not in the future.");
    await ctx.transaction(async (t) => {
      const done = await tx(t).payRun.updateMany({ where: { id: r.id, status: "approved" }, data: { status: "paid", paidOn: dayOf(b.paidOn), paidMethod: b.method, paidBy: actorIdOf(ctx) } });
      if (!done.count) throw conflict("Someone else just marked this run paid.");
      await this.audit(t, "payroll.paid", `Payroll ${r.month}`, { paidOn: b.paidOn, method: b.method });
      await this.deps.bus.publish(t, PAYROLL_EVENTS.paid, { runId: r.id, month: r.month }, 1);
    });
    return { message: `Payroll for ${monthWord(r.month)} marked paid.`, data: await this.run(ctx, id) };
  }

  // ───── Payslips: own, PDF, email ─────

  /** The person's own payslips (runs approved or paid): no Payroll permission needed. */
  async mine(ctx: BusinessContext) {
    this.base(ctx);
    const rows = await tx(ctx).payslip.findMany({ where: { tenantId: ctx.business.id, userId: ctx.member.userId, run: { status: { in: ["approved", "paid"] } } }, orderBy: { month: "desc" }, take: 36, include: { run: { select: { status: true, paidOn: true } } } });
    return rows.map((s) => ({ ...this.slipJson(s, false), status: s.run.status, paidOn: s.run.paidOn ? ymd(s.run.paidOn) : null }));
  }

  private async visible(ctx: BusinessContext, id: string) {
    this.base(ctx);
    const s = await tx(ctx).payslip.findFirst({ where: { id, tenantId: ctx.business.id }, include: { run: true } });
    if (!s) throw notFound("Payslip not found.");
    const own = s.userId === ctx.member.userId && s.run.status !== "draft";
    if (!own && !ctx.permissions.can(READ) && !ctx.permissions.can(MANAGE)) throw notFound("Payslip not found.");   // someone else's payslip is not even admitted to exist
    return s;
  }
  async slip(ctx: BusinessContext, id: string) {
    const s = await this.visible(ctx, id);
    return { ...this.slipJson(s), business: ctx.business.name, status: s.run.status, paidOn: s.run.paidOn ? ymd(s.run.paidOn) : null, paidMethod: s.run.paidMethod };
  }
  async pdf(ctx: BusinessContext, id: string) {
    const s = await this.visible(ctx, id);
    const pay = await tx(ctx).staffPay.findFirst({ where: { tenantId: ctx.business.id, userId: s.userId } });
    const j = this.slipJson(s);
    const earnings = [{ label: "Basic pay", paisa: s.basicPaisa }, ...allowancesOf(s.allowances).map((a) => ({ label: a.name, paisa: a.amountPaisa })), ...(s.extraPaisa > 0n ? [{ label: s.extraNote || "Extra pay", paisa: s.extraPaisa }] : [])];
    const deductions = [
      ...(s.absenceDeductionPaisa > 0n ? [{ label: `Unpaid days (${s.unpaidDays})`, paisa: s.absenceDeductionPaisa }] : []),
      ...(s.ssfEmployeePaisa > 0n ? [{ label: "SSF (employee share)", paisa: s.ssfEmployeePaisa }] : []),
      ...(s.tdsPaisa > 0n ? [{ label: "Income tax (TDS)", paisa: s.tdsPaisa }] : []),
      ...(s.otherDeductionPaisa > 0n ? [{ label: s.otherNote || "Other deduction", paisa: s.otherDeductionPaisa }] : []),
    ];
    void j;
    return { name: `payslip-${s.month}.pdf`, data: payslipPdf({ business: ctx.business.name, month: s.month, name: s.name, panNo: pay?.panNo, ssfNo: pay?.ssfNo, workingDays: s.workingDays, paidDays: s.paidDays, unpaidDays: s.unpaidDays,
      earnings, deductions, employerSsfPaisa: s.ssfEmployerPaisa, netPaisa: s.netPaisa, paidOn: s.run.paidOn ? ymd(s.run.paidOn) : null, method: s.run.paidMethod }) };
  }

  /** Emails each person their payslip (the figures in the message and a link to open or print it); only for an approved or paid run. */
  async emailRun(ctx: BusinessContext, id: string) {
    this.writable(ctx);
    const r = await tx(ctx).payRun.findFirst({ where: { id, tenantId: ctx.business.id }, include: { slips: true } });
    if (!r) throw notFound("Payroll run not found.");
    if (r.status === "draft") throw badRequest("Approve the run before sending payslips.");
    const emails = new Map((await this.members(ctx)).map((m) => [m.userId, m.email]));
    let sent = 0, skipped = 0;
    await ctx.transaction(async (t) => {
      for (const s of r.slips) {
        const to = emails.get(s.userId);
        if (!to) { skipped += 1; continue; }
        const lines = [`Basic pay: ${rs(s.basicPaisa)}`, ...allowancesOf(s.allowances).map((a) => `${a.name}: ${rs(a.amountPaisa)}`), ...(s.extraPaisa > 0n ? [`${s.extraNote || "Extra pay"}: ${rs(s.extraPaisa)}`] : []),
          ...(s.absenceDeductionPaisa > 0n ? [`Unpaid days: -${rs(s.absenceDeductionPaisa)}`] : []), ...(s.ssfEmployeePaisa > 0n ? [`SSF (employee): -${rs(s.ssfEmployeePaisa)}`] : []),
          ...(s.tdsPaisa > 0n ? [`Income tax (TDS): -${rs(s.tdsPaisa)}`] : []), ...(s.otherDeductionPaisa > 0n ? [`${s.otherNote || "Other deduction"}: -${rs(s.otherDeductionPaisa)}`] : []), `Net pay: ${rs(s.netPaisa)}`];
        const link = "https://sheetalproperty.com/business/my-payslips";
        const text = `Namaste ${s.name},\n\nYour payslip for ${monthWord(s.month)} from ${ctx.business.name}:\n\n${lines.join("\n")}\n\nOpen it, or save it as a PDF, here (sign in first):\n${link}\n\nSheetal Property`;
        const html = `<p>Namaste ${esc(s.name)},</p><p>Your payslip for <b>${monthWord(s.month)}</b> from ${esc(ctx.business.name)}:</p><table cellpadding="4">${lines.map((l) => { const [a, b] = l.split(": "); return `<tr><td>${esc(a ?? "")}</td><td align="right">${esc(b ?? "")}</td></tr>`; }).join("")}</table><p><a href="${link}">Open or save it as a PDF</a> (sign in first).</p>`;
        await tx(t).outboundEmail.create({ data: { to, subject: `Your payslip for ${monthWord(s.month)}`, text, html } });
        await tx(t).payslip.update({ where: { id: s.id }, data: { emailedAt: new Date() } });
        sent += 1;
      }
      await this.audit(t, "payroll.emailed", `Payroll ${r.month}`, { sent, skipped });
    });
    return { message: `${sent} payslip${sent === 1 ? "" : "s"} emailed${skipped ? `; ${skipped} had no email address` : ""}.`, data: await this.run(ctx, id) };
  }
}
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
