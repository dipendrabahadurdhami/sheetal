// The books' rules (docs/architecture/ACCOUNTING.md): chart of accounts, posting and reversing entries, and the reports
// (overview, account ledger, trial balance, profit and loss, balance sheet, VAT summary), on Nepal's fiscal year.
// Where it fits: ledger.routes.ts calls one method per address; postAuto() is what the automatic entries (invoices, expenses, POS,
// hotel, rent) will call, once per source document.
// How it works: money is BigInt paisa inside and plain numbers (paisa) in answers; the ready chart is created the first time a
// business opens its books; balances are summed in the database. Profit for the balance sheet is income minus expenses up to that day
// (no year-end closing entry is needed: the books are always in balance).
// Rules: an entry needs two or more lines, each a debit or a credit (not both, not zero), debits equal to credits, active accounts of
// this business only, and a date no more than a year ahead. Nothing is edited or deleted: reverse() posts the mirror entry once.
// Who: invoicing.ledger.read to look, invoicing.ledger.post to post or reverse, invoicing.ledger.manage to add or rename accounts.
// The business must have the Invoicing app (Accounting pack).

import { z } from "zod";
import type { BusinessContext } from "@sheetal/platform/core/context";
import { badRequest, conflict, forbidden, notFound } from "@sheetal/platform/core/errors";
import { fiscalYearOf, fiscalYearRange, ymd } from "@sheetal/backend-core/domain/money";
import { ACCOUNT_TYPES, STARTER_CHART, growsOnDebit, type AccountType } from "./ledger.chart.js";
import { LedgerRepository, type NewLine } from "./ledger.repository.js";

const READ = "invoicing.ledger.read", POST = "invoicing.ledger.post", MANAGE = "invoicing.ledger.manage";
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-01.");
const money = z.coerce.number().min(0).max(1e12);
const toPaisa = (rupees: number) => BigInt(Math.round(rupees * 100));
const n = (p: bigint) => Number(p);
const dateOf = (s: string) => new Date(`${s}T00:00:00.000Z`);

const Period = z.object({ fy: z.string().regex(/^\d{4}-\d{2}$/).optional(), from: day.optional(), to: day.optional() });
const NewEntryBody = z.object({
  date: day, memo: z.string().trim().min(2, "Write what this entry is for.").max(300),
  lines: z.array(z.object({ accountId: z.string().min(1).max(40), debit: money.default(0), credit: money.default(0), note: z.string().trim().max(200).optional() })).min(2, "An entry needs at least two lines.").max(60),
});
const NewAccount = z.object({ code: z.string().trim().regex(/^[0-9A-Za-z-]{2,12}$/, "Use a short code like 6100."), name: z.string().trim().min(2).max(120), type: z.enum(ACCOUNT_TYPES as [AccountType, ...AccountType[]]) });
const EditAccount = z.object({ code: NewAccount.shape.code.optional(), name: NewAccount.shape.name.optional(), active: z.boolean().optional() });

export class LedgerService {
  private repo = new LedgerRepository();

  private need(ctx: BusinessContext, perm: string) {
    if (!ctx.entitlements.hasApp("invoicing")) throw forbidden("Accounting is part of the Accounting pack. Add it in Apps and billing.");
    if (!ctx.permissions.can(perm) && !(perm === READ && ctx.permissions.can(POST))) throw forbidden("Your role can't do this in Accounting.");
  }

  /** The business's accounts, creating the ready chart the first time. */
  async chart(ctx: BusinessContext) {
    let rows = await this.repo.accounts(ctx);
    // The first time: the whole ready chart. Later: ready accounts added to Sheetal since (a code the owner already used moves up to a free one).
    const have = new Set(rows.map((a) => a.systemKey).filter(Boolean));
    const missing = STARTER_CHART.filter((a) => !have.has(a.key));
    if (missing.length) {
      const codes = new Set(rows.map((a) => a.code));
      const free = (c: string) => { let x = Number(c); while (codes.has(String(x))) x += 1; codes.add(String(x)); return String(x); };
      await this.repo.createAccounts(ctx, missing.map((a) => ({ code: free(a.code), name: a.name, type: a.type, systemKey: a.key })));
      rows = await this.repo.accounts(ctx);
    }
    return rows;
  }

  /** The period asked for: a fiscal year ("2083-84"), or from/to dates; by default the current fiscal year up to today. */
  private period(raw: unknown) {
    const q = Period.parse(raw ?? {});
    if (q.fy) { const r = fiscalYearRange(q.fy); return { ...r, fy: q.fy }; }
    const fy = fiscalYearOf(new Date());
    const from = q.from ? dateOf(q.from) : fiscalYearRange(fy).from;
    const to = q.to ? dateOf(q.to) : dateOf(ymd(new Date()));
    if (to < from) throw badRequest("The end date is before the start date.");
    return { from, to, fy: q.fy ?? null };
  }

  async listAccounts(ctx: BusinessContext) {
    this.need(ctx, READ);
    const [rows, all] = await Promise.all([this.chart(ctx), this.repo.totals(ctx, {})]);
    return rows.map((a) => {
      const t = all.get(a.id) ?? { debit: 0n, credit: 0n };
      return { id: a.id, code: a.code, name: a.name, type: a.type, systemKey: a.systemKey, active: a.active, balance: n(growsOnDebit(a.type) ? t.debit - t.credit : t.credit - t.debit) };
    });
  }

  async addAccount(ctx: BusinessContext, raw: unknown) {
    this.need(ctx, MANAGE);
    const b = NewAccount.parse(raw);
    await this.chart(ctx);
    if (await this.repo.codeTaken(ctx, b.code)) throw conflict(`Code ${b.code} is already used.`);
    await this.repo.createAccounts(ctx, [b]);
    return { message: `${b.code} ${b.name} added.` };
  }

  async editAccount(ctx: BusinessContext, id: string, raw: unknown) {
    this.need(ctx, MANAGE);
    const b = EditAccount.parse(raw);
    const a = await this.repo.account(ctx, id);
    if (!a) throw notFound("Account not found.");
    if (b.code && await this.repo.codeTaken(ctx, b.code, id)) throw conflict(`Code ${b.code} is already used.`);
    if (b.active === false && a.systemKey) throw badRequest("This ready account is used by automatic entries; rename it instead of turning it off.");
    await this.repo.updateAccount(ctx, id, b);
    return { message: "Account saved." };
  }

  /** A manual entry from the screen (rupees in, paisa inside). */
  async postManual(ctx: BusinessContext, raw: unknown) {
    this.need(ctx, POST);
    const b = NewEntryBody.parse(raw);
    const lines = b.lines.map((l) => ({ accountId: l.accountId, debitPaisa: toPaisa(l.debit), creditPaisa: toPaisa(l.credit), note: l.note ?? null }));
    const e = await this.post(ctx, { date: b.date, memo: b.memo, source: "manual", sourceId: null, lines });
    return { message: `Entry JE-${e.seq} saved.`, data: this.entryJson(e) };
  }

  /**
   * An automatic entry from another part of Sheetal (an invoice, an expense, a POS sale, a hotel check-out, a rent payment). Accounts are named
   * by their key (STARTER_CHART). Posted once per (source, sourceId): a second call returns the first entry. Zero lines are dropped.
   */
  async postAuto(ctx: BusinessContext, o: { source: string; sourceId: string; date: string; memo: string; lines: { key: string; debitPaisa?: bigint; creditPaisa?: bigint; note?: string }[] }) {
    const before = await this.repo.bySource(ctx, o.source, o.sourceId);
    if (before) return before;
    await this.chart(ctx);
    const lines = o.lines.filter((l) => (l.debitPaisa ?? 0n) !== 0n || (l.creditPaisa ?? 0n) !== 0n);
    const accounts = new Map((await this.repo.accountsByKeys(ctx, [...new Set(lines.map((l) => l.key))])).map((a) => [a.systemKey, a.id]));
    const missing = lines.find((l) => !accounts.has(l.key));
    if (missing) throw badRequest(`The ready account "${missing.key}" is missing from this business's chart.`);
    return this.post(ctx, { date: o.date, memo: o.memo, source: o.source, sourceId: o.sourceId,
      lines: lines.map((l) => ({ accountId: accounts.get(l.key)!, debitPaisa: l.debitPaisa ?? 0n, creditPaisa: l.creditPaisa ?? 0n, note: l.note ?? null })) });
  }

  /** An automatic entry with account ids (ledger.posting.ts); the same checks as every entry. Not reachable from a request. */
  postLines(ctx: BusinessContext, o: { source: string; sourceId: string; date: string; memo: string; lines: NewLine[] }) {
    return this.post(ctx, { ...o, reversalOf: null });
  }

  /** The mirror entry of an automatic entry whose document changed or was cancelled (ledger.posting.ts); once only. */
  async reverseAuto(ctx: BusinessContext, id: string, date: string) {
    const e = await this.repo.entry(ctx, id);
    if (!e || e.reversalOf || (await this.repo.reversalOf(ctx, id))) return null;
    return this.post(ctx, { date: date < ymd(e.date) ? ymd(e.date) : date, memo: `Reversal of JE-${e.seq}: ${e.memo}`.slice(0, 300), source: "reversal", sourceId: e.id, reversalOf: e.id,
      lines: e.lines.map((l) => ({ accountId: l.accountId, debitPaisa: l.creditPaisa, creditPaisa: l.debitPaisa, note: l.note })) });
  }

  /** Every entry goes through here: the double-entry checks. */
  private async post(ctx: BusinessContext, o: { date: string; memo: string; source: string; sourceId: string | null; reversalOf?: string | null; lines: NewLine[] }) {
    const date = dateOf(o.date);
    if (Number.isNaN(date.getTime())) throw badRequest("That date doesn't exist.");
    if (date.getTime() > Date.now() + 366 * 864e5) throw badRequest("An entry can be dated up to a year ahead.");
    let dr = 0n, cr = 0n;
    for (const l of o.lines) {
      if (l.debitPaisa < 0n || l.creditPaisa < 0n) throw badRequest("Amounts can't be negative.");
      if ((l.debitPaisa > 0n) === (l.creditPaisa > 0n)) throw badRequest("Each line is either a debit or a credit, not both and not zero.");
      dr += l.debitPaisa; cr += l.creditPaisa;
    }
    if (o.lines.length < 2) throw badRequest("An entry needs at least two lines.");
    if (dr !== cr) throw badRequest(`Debits (Rs. ${(Number(dr) / 100).toLocaleString("en-IN")}) and credits (Rs. ${(Number(cr) / 100).toLocaleString("en-IN")}) must be equal.`);
    await this.chart(ctx);
    const ids = [...new Set(o.lines.map((l) => l.accountId))];
    const found = await this.repo.accountsByIds(ctx, ids);
    if (found.length !== ids.length) throw badRequest("One of the accounts isn't in this business's chart.");
    if (found.some((a) => !a.active) && o.source === "manual") throw badRequest("One of the accounts is turned off.");
    return this.repo.post(ctx, { date, fiscalYear: fiscalYearOf(date), memo: o.memo, source: o.source, sourceId: o.sourceId, reversalOf: o.reversalOf ?? null, lines: o.lines });
  }

  async reverse(ctx: BusinessContext, id: string, raw: unknown) {
    this.need(ctx, POST);
    const b = z.object({ date: day.optional() }).parse(raw ?? {});
    const e = await this.repo.entry(ctx, id);
    if (!e) throw notFound("Entry not found.");
    if (e.reversalOf) throw badRequest("This entry is itself a reversal.");
    if (await this.repo.reversalOf(ctx, id)) throw conflict("This entry was already reversed.");
    const r = await this.post(ctx, { date: b.date ?? ymd(new Date()), memo: `Reversal of JE-${e.seq}: ${e.memo}`.slice(0, 300), source: "reversal", sourceId: e.id, reversalOf: e.id,
      lines: e.lines.map((l) => ({ accountId: l.accountId, debitPaisa: l.creditPaisa, creditPaisa: l.debitPaisa, note: l.note })) });
    return { message: `JE-${e.seq} reversed by JE-${r.seq}.`, data: this.entryJson(r) };
  }

  async listEntries(ctx: BusinessContext, raw: unknown) {
    this.need(ctx, READ);
    const p = this.period(raw);
    const q = z.object({ accountId: z.string().max(40).optional(), page: z.coerce.number().int().min(1).max(10_000).default(1) }).parse(raw ?? {});
    const per = 50;
    const [rows, total] = await this.repo.entries(ctx, { from: p.from, to: p.to, accountId: q.accountId, take: per, skip: (q.page - 1) * per });
    return { data: rows.map((e) => this.entryJson(e)), meta: { total, page: q.page, per, from: ymd(p.from), to: ymd(p.to) } };
  }

  async ledger(ctx: BusinessContext, accountId: string, raw: unknown) {
    this.need(ctx, READ);
    const a = await this.repo.account(ctx, accountId);
    if (!a) throw notFound("Account not found.");
    const p = this.period(raw);
    const before = (await this.repo.totals(ctx, { to: new Date(p.from.getTime() - 864e5) })).get(a.id) ?? { debit: 0n, credit: 0n };
    const sign = (d: bigint, c: bigint) => (growsOnDebit(a.type) ? d - c : c - d);
    let running = sign(before.debit, before.credit);
    const opening = running;
    const lines = (await this.repo.accountLines(ctx, a.id, p.from, p.to)).map((l) => {
      running += sign(l.debitPaisa, l.creditPaisa);
      return { entryId: l.entry.id, no: `JE-${l.entry.seq}`, date: ymd(l.entry.date), memo: l.entry.memo, source: l.entry.source, note: l.note, debit: n(l.debitPaisa), credit: n(l.creditPaisa), balance: n(running) };
    });
    return { account: { id: a.id, code: a.code, name: a.name, type: a.type }, from: ymd(p.from), to: ymd(p.to), opening: n(opening), closing: n(running), lines };
  }

  /** Every account's debits, credits and balance up to a day: debits and credits must be equal. */
  async trialBalance(ctx: BusinessContext, raw: unknown) {
    this.need(ctx, READ);
    const p = this.period(raw);
    const [accounts, totals] = await Promise.all([this.chart(ctx), this.repo.totals(ctx, { to: p.to })]);
    const rows = accounts.map((a) => { const t = totals.get(a.id) ?? { debit: 0n, credit: 0n }; const bal = t.debit - t.credit; return { id: a.id, code: a.code, name: a.name, type: a.type, debit: bal > 0n ? n(bal) : 0, credit: bal < 0n ? n(-bal) : 0 }; })
      .filter((r) => r.debit || r.credit);
    const debit = rows.reduce((s, r) => s + r.debit, 0), credit = rows.reduce((s, r) => s + r.credit, 0);
    return { asOf: ymd(p.to), rows, debit, credit, balanced: debit === credit };
  }

  /** Income minus expenses for a period. */
  async profitLoss(ctx: BusinessContext, raw: unknown) {
    this.need(ctx, READ);
    const p = this.period(raw);
    const [accounts, totals] = await Promise.all([this.chart(ctx), this.repo.totals(ctx, { from: p.from, to: p.to })]);
    const pick = (type: AccountType) => accounts.filter((a) => a.type === type).map((a) => { const t = totals.get(a.id) ?? { debit: 0n, credit: 0n }; return { id: a.id, code: a.code, name: a.name, amount: n(type === "income" ? t.credit - t.debit : t.debit - t.credit) }; }).filter((r) => r.amount);
    const income = pick("income"), expenses = pick("expense");
    const ti = income.reduce((s, r) => s + r.amount, 0), te = expenses.reduce((s, r) => s + r.amount, 0);
    return { from: ymd(p.from), to: ymd(p.to), fy: p.fy, income, expenses, totalIncome: ti, totalExpenses: te, profit: ti - te };
  }

  /** What the business owns, owes and the owner's money on one day; this year's profit so far is part of the owner's money. */
  async balanceSheet(ctx: BusinessContext, raw: unknown) {
    this.need(ctx, READ);
    const p = this.period(raw);
    const [accounts, totals] = await Promise.all([this.chart(ctx), this.repo.totals(ctx, { to: p.to })]);
    const bal = (a: { id: string; type: string }) => { const t = totals.get(a.id) ?? { debit: 0n, credit: 0n }; return n(growsOnDebit(a.type) ? t.debit - t.credit : t.credit - t.debit); };
    const group = (type: AccountType) => accounts.filter((a) => a.type === type).map((a) => ({ id: a.id, code: a.code, name: a.name, amount: bal(a) })).filter((r) => r.amount);
    const assets = group("asset"), liabilities = group("liability"), equity = group("equity");
    const earnings = accounts.filter((a) => a.type === "income").reduce((s, a) => s + bal(a), 0) - accounts.filter((a) => a.type === "expense").reduce((s, a) => s + bal(a), 0);
    const ta = assets.reduce((s, r) => s + r.amount, 0), tl = liabilities.reduce((s, r) => s + r.amount, 0), te = equity.reduce((s, r) => s + r.amount, 0) + earnings;
    return { asOf: ymd(p.to), assets, liabilities, equity, earnings, totalAssets: ta, totalLiabilities: tl, totalEquity: te, balanced: ta === tl + te };
  }

  /** VAT collected on sales minus VAT paid on purchases, for a period (the VAT return's main numbers). */
  async vat(ctx: BusinessContext, raw: unknown) {
    this.need(ctx, READ);
    const p = this.period(raw);
    const [keys, totals] = await Promise.all([this.chart(ctx).then(() => this.repo.accountsByKeys(ctx, ["vat_output", "vat_input"])), this.repo.totals(ctx, { from: p.from, to: p.to })]);
    const of = (k: string) => { const a = keys.find((x) => x.systemKey === k); const t = (a && totals.get(a.id)) ?? { debit: 0n, credit: 0n }; return t; };
    const out = of("vat_output"), inp = of("vat_input");
    const output = n(out.credit - out.debit), input = n(inp.debit - inp.credit);
    return { from: ymd(p.from), to: ymd(p.to), output, input, payable: output - input, rate: 13 };
  }

  /** The Accounting home: money in hand, owed to you, you owe, VAT due and this year's profit. */
  async overview(ctx: BusinessContext) {
    this.need(ctx, READ);
    const fy = fiscalYearOf(new Date());
    const [accounts, all, year] = await Promise.all([this.chart(ctx), this.repo.totals(ctx, {}), this.repo.totals(ctx, { from: fiscalYearRange(fy).from })]);
    const bal = (key: string, m = all) => { const a = accounts.find((x) => x.systemKey === key); const t = (a && m.get(a.id)) ?? { debit: 0n, credit: 0n }; return a ? n(growsOnDebit(a.type) ? t.debit - t.credit : t.credit - t.debit) : 0; };
    const sumType = (type: AccountType, m: typeof all) => accounts.filter((a) => a.type === type).reduce((s, a) => { const t = m.get(a.id) ?? { debit: 0n, credit: 0n }; return s + n(type === "income" ? t.credit - t.debit : t.debit - t.credit); }, 0);
    return { fy, cash: bal("cash") + bal("bank") + bal("wallet"), receivable: bal("receivable"), payable: bal("payable"), vatDue: bal("vat_output") - bal("vat_input"),
      profitThisYear: sumType("income", year) - sumType("expense", year), entries: (await this.repo.entries(ctx, { take: 0, skip: 0 }))[1] };
  }

  entryJson(e: { id: string; seq: number; date: Date; fiscalYear: string; memo: string; source: string; reversalOf: string | null; lines: { accountId: string; debitPaisa: bigint; creditPaisa: bigint; note: string | null; account?: { code: string; name: string } | null }[] }) {
    return { id: e.id, no: `JE-${e.seq}`, date: ymd(e.date), fiscalYear: e.fiscalYear, memo: e.memo, source: e.source, reversalOf: e.reversalOf,
      total: n(e.lines.reduce((s, l) => s + l.debitPaisa, 0n)),
      lines: e.lines.map((l) => ({ accountId: l.accountId, account: l.account ? `${l.account.code} ${l.account.name}` : "", debit: n(l.debitPaisa), credit: n(l.creditPaisa), note: l.note })) };
  }
}
