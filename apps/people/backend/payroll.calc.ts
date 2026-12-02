// Payroll arithmetic: SSF and TDS (Nepal), the pay for the days worked, and the figures of one payslip. Pure: no database, no clock.
// Where it fits: payroll.service.ts gathers each person's pay set-up, attendance and leave, then asks computeSlip() for the figures.
// How it works: money is paisa (BigInt in, BigInt out; Number inside, exact for any real salary). Pay for the month is basic + allowances; each unpaid day
// takes away 1/working-days of it. SSF (Social Security Fund) is a percent of the basic pay earned: the employee's share comes off the pay, the employer's share is
// a cost of the business. TDS (income tax at source) is worked out by projecting the month's taxable pay to a year and applying the slabs, so it is the same
// each month; the SSF employee share is not taxed, and the first slab (1%, the social security tax) is waived for people in SSF.
// Rules: the rates and slabs are only DEFAULTS (Nepal changes them each budget); each business keeps its own in Payroll → Rules (validate with Rules below).
// Net pay is never negative: a deduction larger than the pay is refused by the caller using `short`.

import { z } from "zod";

export const SSF_DEFAULT = { employeePct: 11, employerPct: 20 };
/** Cumulative yearly slabs in rupees: up to this income the rate applies (null = no limit). Nepal FY 2082/83 values; check them with your accountant each year. */
export const TDS_SINGLE = [{ upTo: 500_000, pct: 1 }, { upTo: 700_000, pct: 10 }, { upTo: 1_000_000, pct: 20 }, { upTo: 2_000_000, pct: 30 }, { upTo: 5_000_000, pct: 36 }, { upTo: null, pct: 39 }];
export const TDS_MARRIED = [{ upTo: 600_000, pct: 1 }, { upTo: 800_000, pct: 10 }, { upTo: 1_100_000, pct: 20 }, { upTo: 2_100_000, pct: 30 }, { upTo: 5_100_000, pct: 36 }, { upTo: null, pct: 39 }];

const Slab = z.object({ upTo: z.number().positive().max(1e10).nullable(), pct: z.number().min(0).max(100) });
const Slabs = z.array(Slab).min(1).max(10).refine((s) => s.every((x, i) => i === s.length - 1 ? x.upTo === null : x.upTo !== null && (i === 0 || x.upTo > s[i - 1]!.upTo!)), "Each slab must end higher than the one before, and the last has no end.");
export const PayrollRules = z.object({
  ssfEmployeePct: z.number().min(0).max(50),
  ssfEmployerPct: z.number().min(0).max(50),
  /** TDS on or off for the whole business (some small employers pay below the tax line). */
  tdsOn: z.boolean(),
  /** The first slab (the 1% social security tax) is not charged to people in SSF. */
  firstSlabWaivedForSsf: z.boolean(),
  single: Slabs,
  married: Slabs,
}).strict();
export type PayrollRules = z.infer<typeof PayrollRules>;
export const defaultPayrollRules = (): PayrollRules => ({
  ssfEmployeePct: SSF_DEFAULT.employeePct, ssfEmployerPct: SSF_DEFAULT.employerPct, tdsOn: true, firstSlabWaivedForSsf: true,
  single: TDS_SINGLE.map((s) => ({ ...s })), married: TDS_MARRIED.map((s) => ({ ...s })),
});

const num = (p: bigint) => Number(p);
const paisa = (n: number) => BigInt(Math.round(n));

/** Yearly tax in rupees on a yearly taxable income in rupees. */
export function yearlyTax(income: number, slabs: readonly { upTo: number | null; pct: number }[], waiveFirst: boolean): number {
  let tax = 0, from = 0;
  slabs.forEach((s, i) => {
    const top = s.upTo ?? Infinity;
    if (income > from) tax += (Math.min(income, top) - from) * ((i === 0 && waiveFirst ? 0 : s.pct) / 100);
    from = top;
  });
  return tax;
}

export interface SlipInput {
  basicPaisa: bigint;
  allowances: { name: string; amountPaisa: bigint }[];
  workingDays: number;
  unpaidDays: number;
  ssf: boolean;
  married: boolean;
  extraPaisa?: bigint;
  otherDeductionPaisa?: bigint;
  rules: PayrollRules;
}
export interface SlipFigures {
  /** Basic and allowances for a full month. */
  fixedPaisa: bigint;
  /** What is taken off for unpaid days. */
  absenceDeductionPaisa: bigint;
  /** Pay for the month before deductions (fixed − unpaid days + extra): the salary expense. */
  grossPaisa: bigint;
  ssfEmployeePaisa: bigint;
  ssfEmployerPaisa: bigint;
  tdsPaisa: bigint;
  otherDeductionPaisa: bigint;
  netPaisa: bigint;
  /** The deductions are more than the pay. */
  short: boolean;
}

export function computeSlip(i: SlipInput): SlipFigures {
  const wd = Math.max(1, i.workingDays);
  const unpaid = Math.min(Math.max(0, i.unpaidDays), wd);
  const fixed = num(i.basicPaisa) + i.allowances.reduce((s, a) => s + num(a.amountPaisa), 0);
  const absence = Math.round(fixed * unpaid / wd);
  const extra = num(i.extraPaisa ?? 0n);
  const gross = fixed - absence + extra;
  const basicEarned = num(i.basicPaisa) - Math.round(num(i.basicPaisa) * unpaid / wd);
  const ssfEe = i.ssf ? Math.round(basicEarned * i.rules.ssfEmployeePct / 100) : 0;
  const ssfEr = i.ssf ? Math.round(basicEarned * i.rules.ssfEmployerPct / 100) : 0;
  const taxableYear = Math.max(0, (gross - ssfEe) * 12) / 100;   // rupees a year
  const tds = i.rules.tdsOn ? Math.round(yearlyTax(taxableYear, i.married ? i.rules.married : i.rules.single, i.ssf && i.rules.firstSlabWaivedForSsf) * 100 / 12) : 0;
  const other = num(i.otherDeductionPaisa ?? 0n);
  const net = gross - ssfEe - tds - other;
  return {
    fixedPaisa: paisa(fixed), absenceDeductionPaisa: paisa(absence), grossPaisa: paisa(gross), ssfEmployeePaisa: paisa(ssfEe), ssfEmployerPaisa: paisa(ssfEr),
    tdsPaisa: paisa(tds), otherDeductionPaisa: paisa(other), netPaisa: paisa(Math.max(0, net)), short: net < 0,
  };
}
