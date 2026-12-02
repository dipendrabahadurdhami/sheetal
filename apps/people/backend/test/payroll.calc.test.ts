// Payroll arithmetic (payroll.calc.ts): SSF, TDS slabs, unpaid days, and the PDF writer's output shape. Pure: no database.
import { describe, expect, it } from "vitest";
import { computeSlip, defaultPayrollRules, yearlyTax, TDS_MARRIED, TDS_SINGLE } from "../payroll.calc.js";
import { payslipPdf } from "../payslip.pdf.js";

const rs = (r: number) => BigInt(r * 100);
const base = { allowances: [], workingDays: 26, unpaidDays: 0, ssf: true, married: false, rules: defaultPayrollRules() };

describe("TDS slabs", () => {
  it("charges nothing on a small pay and the slabs above it", () => {
    expect(yearlyTax(0, TDS_SINGLE, true)).toBe(0);
    expect(yearlyTax(500_000, TDS_SINGLE, false)).toBe(5_000);       // 1% social security tax
    expect(yearlyTax(500_000, TDS_SINGLE, true)).toBe(0);            // waived in SSF
    expect(yearlyTax(1_000_000, TDS_SINGLE, true)).toBe(20_000 + 60_000);
    expect(yearlyTax(600_000, TDS_MARRIED, false)).toBe(6_000);      // married: first slab runs to 6,00,000
  });
});

describe("A payslip", () => {
  it("takes SSF off the basic, taxes the rest, and keeps net = pay - deductions", () => {
    const f = computeSlip({ ...base, basicPaisa: rs(50_000), allowances: [{ name: "Food", amountPaisa: rs(10_000) }] });
    expect(f.grossPaisa).toBe(rs(60_000));
    expect(f.ssfEmployeePaisa).toBe(rs(5_500));
    expect(f.ssfEmployerPaisa).toBe(rs(10_000));
    expect(f.netPaisa).toBe(f.grossPaisa - f.ssfEmployeePaisa - f.tdsPaisa);
    expect(f.short).toBe(false);
  });
  it("docks unpaid days from pay and from the SSF base", () => {
    const f = computeSlip({ ...base, basicPaisa: rs(26_000), unpaidDays: 2 });
    expect(f.absenceDeductionPaisa).toBe(rs(2_000));
    expect(f.grossPaisa).toBe(rs(24_000));
    expect(f.ssfEmployeePaisa).toBe(rs(2_640));
  });
  it("is not in SSF or tax when switched off, and refuses to go below zero", () => {
    const rules = { ...defaultPayrollRules(), tdsOn: false };
    const f = computeSlip({ ...base, ssf: false, rules, basicPaisa: rs(100_000) });
    expect(f).toMatchObject({ ssfEmployeePaisa: 0n, tdsPaisa: 0n, netPaisa: rs(100_000) });
    const s = computeSlip({ ...base, ssf: false, rules, basicPaisa: rs(1_000), otherDeductionPaisa: rs(5_000) });
    expect(s.short).toBe(true);
    expect(s.netPaisa).toBe(0n);
  });
});

describe("The PDF", () => {
  it("has a header, a cross-reference table with true offsets, and an end marker", () => {
    const buf = payslipPdf({ business: "Lakeside Inn", month: "2026-10", name: "Ram Thapa", workingDays: 26, paidDays: 26, unpaidDays: 0, earnings: [{ label: "Basic pay", paisa: rs(50_000) }], deductions: [], employerSsfPaisa: 0n, netPaisa: rs(50_000) });
    const t = buf.toString("latin1");
    expect(t.startsWith("%PDF-1.4")).toBe(true);
    expect(t).toContain("Rs. 50,000");
    const start = Number(/startxref\n(\d+)/.exec(t)![1]);
    expect(t.slice(start, start + 4)).toBe("xref");
    const first = /0000000000 65535 f \n(\d{10})/.exec(t)![1]!;
    expect(t.slice(Number(first), Number(first) + 7)).toBe("1 0 obj");
  });
});
