// Accounting posts by itself (docs/architecture/ACCOUNTING.md, "Automatic entries"): invoices, payments, expenses, POS sales, hotel stays and rent
// payments write balanced entries into the books, and a cancel, void, delete or change posts a reversal.
// Where it fits: ledger.consumers.ts calls sync*() when an event arrives (through the outbox, at least once); ledger.routes.ts serves the Posting
// rules page (rules() / saveRules()) and "post earlier records" (catchUp()).
// How it works: every source document has ONE wanted entry, worked out from the document as it is now (or none: a draft, a cancelled invoice,
// a voided bill, a deleted expense, a POS bill put on a room). syncDoc() compares it with the live (not reversed) automatic entries of that document:
// an entry that no longer matches is reversed, and the wanted one is posted if no live entry matches it. An entry's sourceId is
// "<document id>|<fingerprint of date and lines>|<n>", so a delivery that arrives twice finds its entry and posts nothing, and a document that
// changes and changes back posts again correctly. All of it runs in one transaction under the business's books lock.
// Rules: amounts are paisa (BigInt). Hotel revenue posts at check-out, unless the booking has its own sent invoice (then the invoice posts it and the
// check-out entry is reversed). Guest payments post when taken; an invoice's receipts copied from them ("gp:" ref) never post again. POS bills
// put on a room post with the stay. Rent posts when it is paid (confirmed). Documents dated before the rules' start date, and sources switched
// off, are left alone (nothing posted, nothing reversed). Reads other apps' tables only (dependencies.reads in the manifest), never writes them.

import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import type { BusinessContext } from "@sheetal/platform/core/context";
import { badRequest, forbidden } from "@sheetal/platform/core/errors";
import { actorIdOf } from "@sheetal/platform/core/context";
import { hotelBill, ymd } from "@sheetal/backend-core/domain/money";
import { LedgerService } from "./ledger.service.js";

type Tx = Prisma.TransactionClient;
const tx = (ctx: BusinessContext): Tx => (ctx.tx ?? ctx.db) as unknown as Tx;

export const POSTING_SOURCES = ["invoices", "expenses", "pos", "hotel", "rent", "payroll"] as const;
export type PostingSource = (typeof POSTING_SOURCES)[number];
export const PAY_METHODS = ["cash", "bank", "card", "cheque", "fonepay", "esewa", "khalti", "other", "sheetal"] as const;

/** Default accounts by their ready key ("key:<systemKey>"); owners can pick another account of the same kind (its id). */
export const DEFAULT_INCOME: Record<"invoices" | "pos" | "hotel" | "rent", string> = { invoices: "key:sales_other", pos: "key:sales_food", hotel: "key:sales_rooms", rent: "key:sales_rent" };
export const DEFAULT_MONEY: Record<(typeof PAY_METHODS)[number], string> = {
  cash: "key:cash", bank: "key:bank", card: "key:bank", cheque: "key:bank", fonepay: "key:wallet", esewa: "key:wallet", khalti: "key:wallet", other: "key:cash", sheetal: "key:sheetal_due",
};
/** Expense categories (Admin → Listing setup) to expense accounts; a category not listed goes to "Other expenses". */
export const DEFAULT_EXPENSE: Record<string, string> = {
  salaries: "key:exp_salaries", rent: "key:exp_rent", utilities: "key:exp_utilities", repairs: "key:exp_repairs", marketing: "key:exp_marketing",
  supplies: "key:exp_office", travel: "key:exp_travel", commissions: "key:exp_commissions", taxes: "key:exp_taxes", other: "key:exp_other",
};
const EXPENSE_FALLBACK = "key:exp_other";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-01.");
const ref = z.string().trim().min(1).max(60);
export const Rules = z.object({
  on: z.boolean(),
  from: day,
  sources: z.object({ invoices: z.boolean(), expenses: z.boolean(), pos: z.boolean(), hotel: z.boolean(), rent: z.boolean(), payroll: z.boolean().default(true) }),
  income: z.object({ invoices: ref, pos: ref, hotel: ref, rent: ref }),
  money: z.record(z.enum(PAY_METHODS), ref),
  expense: z.record(z.string().max(40), ref),
}).strict();
export type Rules = z.infer<typeof Rules>;

/** Nepal's date of a moment (UTC+5:45): a bill at 00:30 in Kathmandu belongs to that day, not yesterday. */
export const nepalDay = (d: Date) => ymd(new Date(d.getTime() + 345 * 60_000));

export const defaultRules = (from: string): Rules => ({
  on: true, from, sources: { invoices: true, expenses: true, pos: true, hotel: true, rent: true, payroll: true },
  income: { ...DEFAULT_INCOME }, money: { ...DEFAULT_MONEY }, expense: { ...DEFAULT_EXPENSE },
});

const p = (rupees: number) => BigInt(Math.round(rupees)) * 100n;
type Line = { ref: string; fb?: string; debit?: bigint; credit?: bigint; note?: string };
type Want = { date: string; memo: string; lines: Line[] };
/** What a document asks for: an entry, nothing ("none": anything posted is reversed), or "leave" (switched off or before the start date). */
type Wish = Want | "none" | "leave";

export class PostingService {
  constructor(private ledger = new LedgerService()) {}

  // ───── Rules ─────

  /** The business's rules; the first read saves the defaults with today as the start date (nothing before it is posted by itself). */
  async rules(ctx: BusinessContext): Promise<Rules> {
    const row = await tx(ctx).ledgerPostingRules.findUnique({ where: { tenantId: ctx.business.id } });
    if (row) {
      const parsed = Rules.safeParse(row.rules);
      const base = defaultRules(nepalDay(ctx.now ?? new Date()));
      if (parsed.success) return { ...parsed.data, money: { ...base.money, ...parsed.data.money }, expense: { ...base.expense, ...parsed.data.expense } };
      return { ...base, ...(row.rules as object) } as Rules;
    }
    const fresh = defaultRules(nepalDay(ctx.now ?? new Date()));
    await tx(ctx).ledgerPostingRules.upsert({ where: { tenantId: ctx.business.id }, create: { tenantId: ctx.business.id, rules: fresh as unknown as Prisma.InputJsonValue }, update: {} });
    return fresh;
  }

  private needRead(ctx: BusinessContext) {
    if (!ctx.entitlements.hasApp("invoicing")) throw forbidden("Accounting is part of the Accounting pack. Add it in Apps and billing.");
    if (!ctx.permissions.can("invoicing.ledger.read") && !ctx.permissions.can("invoicing.ledger.manage")) throw forbidden("Your role can't see Accounting.");
  }
  private needManage(ctx: BusinessContext) {
    if (!ctx.entitlements.hasApp("invoicing")) throw forbidden("Accounting is part of the Accounting pack. Add it in Apps and billing.");
    if (!ctx.permissions.can("invoicing.ledger.manage")) throw forbidden("Only owners and accountants change the posting rules.");
  }

  /** The Posting rules page: the rules, the accounts to choose from, the expense categories and what was posted by itself so far. */
  async page(ctx: BusinessContext) {
    this.needRead(ctx);
    const [rules, accounts, categories, counts] = await Promise.all([
      this.rules(ctx), this.ledger.chart(ctx), this.expenseCategories(ctx),
      tx(ctx).journalEntry.groupBy({ by: ["source"], where: { tenantId: ctx.business.id, source: { notIn: ["manual"] } }, _count: { _all: true } }),
    ]);
    return {
      rules,
      accounts: accounts.filter((a) => a.active).map((a) => ({ id: a.id, code: a.code, name: a.name, type: a.type, key: a.systemKey })),
      categories,
      posted: Object.fromEntries(counts.map((c) => [c.source, c._count._all])),
      canManage: ctx.permissions.can("invoicing.ledger.manage"),
    };
  }

  async saveRules(ctx: BusinessContext, raw: unknown) {
    this.needManage(ctx);
    const b = Rules.parse(raw);
    const accounts = await this.ledger.chart(ctx);
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const keys = new Map(accounts.filter((a) => a.systemKey).map((a) => [a.systemKey!, a]));
    const check = (r: string, types: string[], what: string) => {
      const a = r.startsWith("key:") ? keys.get(r.slice(4)) : byId.get(r);
      if (!a || !a.active) throw badRequest(`Pick an account for ${what}.`);
      if (!types.includes(a.type)) throw badRequest(`${a.code} ${a.name} can't be used for ${what}.`);
    };
    for (const s of ["invoices", "pos", "hotel", "rent"] as const) check(b.income[s], ["income", "liability"], `${s === "pos" ? "POS" : s} income`);
    for (const [m, r] of Object.entries(b.money)) check(r, ["asset"], `money received by ${m}`);
    for (const [c, r] of Object.entries(b.expense)) check(r, ["expense", "asset"], `the ${c} expense category`);
    if (b.from > nepalDay(new Date(Date.now() + 366 * 864e5))) throw badRequest("The start date can be at most a year ahead.");
    await ctx.transaction(async (t) => {
      await tx(t).ledgerPostingRules.upsert({ where: { tenantId: ctx.business.id }, create: { tenantId: ctx.business.id, rules: b as unknown as Prisma.InputJsonValue, updatedBy: actorIdOf(ctx) },
        update: { rules: b as unknown as Prisma.InputJsonValue, updatedBy: actorIdOf(ctx) } });
      await tx(t).auditLog.create({ data: { actorId: actorIdOf(ctx), tenantId: ctx.business.id, action: "ledger.rules_saved", target: b.on ? `Posting on from ${b.from}` : "Posting off", meta: { sources: b.sources } } });
    });
    return { message: b.on ? "Posting rules saved." : "Automatic posting is off. Nothing new goes into the books by itself." };
  }

  private async expenseCategories(ctx: BusinessContext) {
    const stored = ((await tx(ctx).appSetting.findUnique({ where: { key: "catalog" } }))?.value as { lists?: Record<string, unknown> } | null)?.lists?.expenseCategories;
    const list = Array.isArray(stored) && stored.length
      ? stored.filter((c): c is { id: string; en?: string } => !!c && typeof c === "object" && typeof (c as { id?: unknown }).id === "string").map((c) => ({ id: c.id, name: String(c.en ?? c.id) }))
      : Object.keys(DEFAULT_EXPENSE).map((id) => ({ id, name: id[0]!.toUpperCase() + id.slice(1) }));
    return list;
  }

  // ───── The engine ─────

  /** Whether a source posts for this document date under the rules (and the business has the books at all). */
  private allowed(ctx: BusinessContext, rules: Rules, source: PostingSource, date: string | null) {
    if (!ctx.entitlements.hasApp("invoicing")) return false;
    if (!rules.on || !rules.sources[source]) return false;
    return !date || date >= rules.from;
  }

  /** Makes the books match one document: reverses entries that no longer match and posts the wanted one once. Returns what it did. */
  async syncDoc(ctx: BusinessContext, source: string, docId: string, wish: Wish): Promise<{ posted: number; reversed: number }> {
    if (wish === "leave") return { posted: 0, reversed: 0 };
    const run = async (c: BusinessContext) => {
      await tx(c).$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"ledger:" + c.business.id}))`;
      const mine = await tx(c).journalEntry.findMany({ where: { tenantId: c.business.id, source, sourceId: { startsWith: `${docId}|` } }, select: { id: true, sourceId: true, seq: true, memo: true } });
      const reversed = new Set((await tx(c).journalEntry.findMany({ where: { tenantId: c.business.id, reversalOf: { in: mine.map((e) => e.id) } }, select: { reversalOf: true } })).map((r) => r.reversalOf));
      const live = mine.filter((e) => !reversed.has(e.id));
      let lines: { accountId: string; debitPaisa: bigint; creditPaisa: bigint; note: string | null }[] = [];
      let finger: string | null = null;
      if (wish !== "none") {
        lines = await this.resolve(c, wish.lines);
        finger = createHash("sha1").update(JSON.stringify([wish.date, lines.map((l) => [l.accountId, String(l.debitPaisa), String(l.creditPaisa)])])).digest("hex").slice(0, 12);
      }
      const keep = finger ? live.find((e) => e.sourceId!.split("|")[1] === finger) : undefined;
      let n = 0;
      for (const e of live) if (e !== keep) { await this.ledger.reverseAuto(c, e.id, nepalDay(c.now ?? new Date())); n += 1; }
      if (wish !== "none" && !keep && lines.length >= 2) {
        await this.ledger.postLines(c, { source, sourceId: `${docId}|${finger}|${mine.length + 1}`, date: wish.date, memo: wish.memo.slice(0, 300), lines });
        return { posted: 1, reversed: n };
      }
      return { posted: 0, reversed: n };
    };
    return ctx.tx ? run(ctx) : ctx.transaction(run);
  }

  /** Account refs to this business's account ids; zero lines dropped; a ref to a missing or turned-off account falls back to the ready one. */
  private async resolve(ctx: BusinessContext, lines: Line[]) {
    const accounts = await this.ledger.chart(ctx);
    const byId = new Map(accounts.filter((a) => a.active).map((a) => [a.id, a.id]));
    const byKey = new Map(accounts.filter((a) => a.systemKey).map((a) => [a.systemKey!, a.id]));
    const idOf = (r: string, fallback?: string) => {
      const id = r.startsWith("key:") ? byKey.get(r.slice(4)) : byId.get(r);
      if (id) return id;
      if (fallback) return idOf(fallback);
      throw badRequest(`The account "${r}" is missing from this business's chart.`);
    };
    const merged = new Map<string, { accountId: string; debitPaisa: bigint; creditPaisa: bigint; note: string | null }>();
    for (const l of lines) {
      const d = l.debit ?? 0n, c = l.credit ?? 0n;
      if (d === 0n && c === 0n) continue;
      const accountId = idOf(l.ref, l.fb);
      const side = d > 0n ? "d" : "c";
      const k = `${accountId}:${side}`;
      const m = merged.get(k);
      if (m) { m.debitPaisa += d; m.creditPaisa += c; } else merged.set(k, { accountId, debitPaisa: d, creditPaisa: c, note: l.note ?? null });
    }
    return [...merged.values()];
  }

  // ───── Each kind of document ─────

  /** The account money paid by this method goes into (with the ready one as fallback, should the chosen account be turned off). */
  private money(rules: Rules, method: string) {
    const fb = DEFAULT_MONEY[method as keyof typeof DEFAULT_MONEY] ?? DEFAULT_MONEY.other;
    return { ref: rules.money[method as keyof Rules["money"]] ?? fb, fb };
  }
  private income(rules: Rules, s: keyof Rules["income"]) { return { ref: rules.income[s], fb: DEFAULT_INCOME[s] }; }

  /** An invoice or credit note (and the receipts of an invoice). A booking's invoice also takes its stay's revenue over. */
  async syncInvoice(ctx: BusinessContext, id: string) {
    const rules = await this.rules(ctx);
    const inv = await tx(ctx).bizInvoice.findFirst({ where: { id, tenantId: ctx.business.id }, include: { receipts: true } });
    if (!inv) return;
    const date = inv.issuedOn ? ymd(inv.issuedOn) : null;
    if (!this.allowed(ctx, rules, "invoices", date)) return;
    const live = inv.status === "sent" && !inv.deletedAt;
    const income = this.income(rules, "invoices");
    let wish: Wish = "none";
    if (live && inv.kind === "invoice") {
      wish = { date: date!, memo: `Invoice ${inv.no} to ${inv.toName}`, lines: [{ ref: "key:receivable", debit: p(inv.total) }, { ...income, credit: p(inv.subtotal) }, { ref: "key:vat_output", credit: p(inv.vat) }] };
    } else if (live && inv.kind === "credit") {
      wish = { date: date!, memo: `Credit note ${inv.no} to ${inv.toName}`, lines: [{ ...income, debit: p(inv.subtotal) }, { ref: "key:vat_output", debit: p(inv.vat) }, { ref: "key:receivable", credit: p(inv.total) }] };
    }
    await this.syncDoc(ctx, "invoice", inv.id, wish);
    for (const r of inv.receipts) {
      const rDate = ymd(r.paidOn);
      if (r.ref?.startsWith("gp:") || rDate < rules.from) continue;   // a front-desk payment already posted as a guest payment
      const ok = !r.deletedAt && inv.status !== "cancelled";
      await this.syncDoc(ctx, "receipt", r.id, ok ? { date: rDate, memo: `Payment ${r.no} for ${inv.no ?? "invoice"} (${r.method})`, lines: [{ ...this.money(rules, r.method), debit: p(r.amount) }, { ref: "key:receivable", credit: p(r.amount) }] } : "none");
    }
    if (inv.bookingId) await this.syncStay(ctx, inv.bookingId, rules);
  }

  async syncExpense(ctx: BusinessContext, id: string) {
    const rules = await this.rules(ctx);
    const e = await tx(ctx).expense.findFirst({ where: { id, tenantId: ctx.business.id } });
    if (!e) return;
    const date = ymd(e.spentOn);
    if (!this.allowed(ctx, rules, "expenses", date)) return;
    const amount = e.amountPaisa ?? BigInt(e.amount) * 100n;
    const ok = e.status === "confirmed" && !e.deletedAt && e.method !== "sheetal";
    const no = `EX-${String(e.seq).padStart(4, "0")}`;
    await this.syncDoc(ctx, "expense", e.id, ok ? { date, memo: `Expense ${no}: ${e.vendor ? `${e.vendor}, ` : ""}${e.category}`, lines: [{ ref: rules.expense[e.category] ?? DEFAULT_EXPENSE[e.category] ?? EXPENSE_FALLBACK, fb: DEFAULT_EXPENSE[e.category] ?? EXPENSE_FALLBACK, debit: amount }, { ...this.money(rules, e.method), credit: amount }] } : "none");
  }

  async syncPosBill(ctx: BusinessContext, id: string) {
    const rules = await this.rules(ctx);
    const b = await tx(ctx).posBill.findFirst({ where: { id, tenantId: ctx.business.id } });
    if (!b) return;
    const date = nepalDay(b.createdAt);
    if (!this.allowed(ctx, rules, "pos", date)) return;
    const ok = b.status === "paid" && !b.deletedAt && b.method !== "room";   // a bill on a room is part of the stay's bill
    const no = `POS-${String(b.seq).padStart(4, "0")}`;
    await this.syncDoc(ctx, "pos", b.id, ok ? { date, memo: `POS sale ${no} (${b.outlet}, ${b.method})`, lines: [
      { ...this.money(rules, b.method), debit: p(b.total) }, { ...this.income(rules, "pos"), credit: p(b.subtotal - b.discount + b.service) }, { ref: "key:vat_output", credit: p(b.vat) },
    ] } : "none");
  }

  /** A hotel booking: its guest payments, and its revenue at check-out (unless its own invoice was sent). */
  async syncStay(ctx: BusinessContext, id: string, given?: Rules) {
    const rules = given ?? await this.rules(ctx);
    const bk = await tx(ctx).booking.findFirst({ where: { id, tenantId: ctx.business.id }, include: { folio: true, payments: true } });
    if (!bk) return;
    const code = `BK-${String(bk.seq).padStart(4, "0")}`;
    for (const g of bk.payments) {
      const gDate = nepalDay(g.createdAt);
      if (!this.allowed(ctx, rules, "hotel", gDate)) continue;
      await this.syncDoc(ctx, "guest_payment", g.id, { date: gDate, memo: `Guest payment ${code} ${bk.guestName} (${g.method})`, lines: [{ ...this.money(rules, g.method), debit: p(g.amount) }, { ref: "key:receivable", credit: p(g.amount) }] });
    }
    const outDate = bk.checkedOut ? nepalDay(bk.checkedOut) : null;
    if (!outDate || !this.allowed(ctx, rules, "hotel", outDate)) return;
    const invoiced = await tx(ctx).bizInvoice.findFirst({ where: { tenantId: ctx.business.id, bookingId: bk.id, kind: "invoice", status: "sent", deletedAt: null }, select: { id: true } });
    const charges = bk.folio.filter((l) => l.kind !== "discount").reduce((s, l) => s + l.amount, 0);
    const discount = -bk.folio.filter((l) => l.kind === "discount").reduce((s, l) => s + l.amount, 0);
    const bill = hotelBill(charges, discount);
    const ok = bk.status === "completed" && !bk.deletedAt && !invoiced && bill.total > 0;
    await this.syncDoc(ctx, "stay", bk.id, ok ? { date: outDate, memo: `Stay ${code} ${bk.guestName} checked out`, lines: [
      { ref: "key:receivable", debit: p(bill.total) }, { ...this.income(rules, "hotel"), credit: p(bill.total - bill.vat) }, { ref: "key:vat_output", credit: p(bill.vat) },
    ] } : "none");
  }

  async syncRentPayment(ctx: BusinessContext, id: string) {
    const rules = await this.rules(ctx);
    const r = await tx(ctx).rentPayment.findFirst({ where: { id, tenantId: ctx.business.id }, include: { bill: { select: { month: true } } } });
    if (!r) return;
    const date = ymd(r.paidOn);
    if (!this.allowed(ctx, rules, "rent", date)) return;
    const amount = r.amountPaisa ?? BigInt(r.amount) * 100n;
    const ok = r.status === "confirmed" && !r.deletedAt;
    const into = r.collectedBy === "sheetal" ? { ref: "key:sheetal_due" } : this.money(rules, r.method);
    await this.syncDoc(ctx, "rent", r.id, ok ? { date, memo: `Rent for ${r.bill.month} (${r.method})`, lines: [{ ...into, debit: amount }, { ...this.income(rules, "rent"), credit: amount }] } : "none");
  }

  /** A payroll run (People app): when approved, salaries to pay (salary cost, employer SSF, SSF and TDS owed, net owed); when paid, the payout. Reopened = reversed. */
  async syncPayroll(ctx: BusinessContext, id: string) {
    const rules = await this.rules(ctx);
    const r = await tx(ctx).payRun.findFirst({ where: { id, tenantId: ctx.business.id }, include: { slips: true } });
    if (!r) return;
    const last = new Date(`${r.month}-01T00:00:00.000Z`); last.setUTCMonth(last.getUTCMonth() + 1); last.setUTCDate(0);
    const now = nepalDay(ctx.now ?? new Date());
    const date = ymd(last) > now ? now : ymd(last);
    if (!this.allowed(ctx, rules, "payroll", date)) return;
    const slips = r.slips;
    const sum = (f: (s: (typeof slips)[number]) => bigint) => slips.reduce((t, s) => t + f(s), 0n);
    const gross = sum((s) => s.grossPaisa), er = sum((s) => s.ssfEmployerPaisa), ee = sum((s) => s.ssfEmployeePaisa), tds = sum((s) => s.tdsPaisa), other = sum((s) => s.otherDeductionPaisa), net = sum((s) => s.netPaisa);
    const posted = r.status === "approved" || r.status === "paid";
    await this.syncDoc(ctx, "payroll", r.id, posted ? { date, memo: `Payroll ${r.month} (${r.slips.length} people)`, lines: [
      { ref: "key:exp_salaries", debit: gross }, { ref: "key:exp_ssf", debit: er }, { ref: "key:ssf_payable", credit: ee + er }, { ref: "key:tds", credit: tds },
      { ref: "key:advances", credit: other }, { ref: "key:salaries_payable", credit: net },
    ] } : "none");
    await this.syncDoc(ctx, "payroll_pay", r.id, r.status === "paid" && r.paidOn ? { date: ymd(r.paidOn), memo: `Salaries paid for ${r.month} (${r.paidMethod})`, lines: [
      { ref: "key:salaries_payable", debit: net }, { ...this.money(rules, r.paidMethod ?? "cash"), credit: net },
    ] } : "none");
  }

  /** "Post earlier records": every document of the switched-on sources dated from the start date, in date order. At most 2,000 per source a run. */
  async catchUp(ctx: BusinessContext) {
    this.needManage(ctx);
    const rules = await this.rules(ctx);
    if (!rules.on) throw badRequest("Switch automatic posting on first.");
    const from = new Date(`${rules.from}T00:00:00.000Z`);
    const b = ctx.business.id, take = 2000;
    let docs = 0;
    const each = async (ids: { id: string }[], f: (id: string) => Promise<unknown>) => { for (const { id } of ids) { await f(id); docs += 1; } };
    if (rules.sources.invoices) await each(await tx(ctx).bizInvoice.findMany({ where: { tenantId: b, issuedOn: { gte: from }, status: { not: "draft" } }, select: { id: true }, orderBy: { issuedOn: "asc" }, take }), (id) => this.syncInvoice(ctx, id));
    if (rules.sources.expenses) await each(await tx(ctx).expense.findMany({ where: { tenantId: b, spentOn: { gte: from } }, select: { id: true }, orderBy: { spentOn: "asc" }, take }), (id) => this.syncExpense(ctx, id));
    if (rules.sources.pos) await each(await tx(ctx).posBill.findMany({ where: { tenantId: b, createdAt: { gte: new Date(from.getTime() - 345 * 60_000) } }, select: { id: true }, orderBy: { createdAt: "asc" }, take }), (id) => this.syncPosBill(ctx, id));
    if (rules.sources.hotel) await each(await tx(ctx).booking.findMany({ where: { tenantId: b, OR: [{ checkedOut: { gte: from } }, { payments: { some: { createdAt: { gte: from } } } }] }, select: { id: true }, orderBy: { checkIn: "asc" }, take }), (id) => this.syncStay(ctx, id));
    if (rules.sources.rent) await each(await tx(ctx).rentPayment.findMany({ where: { tenantId: b, paidOn: { gte: from } }, select: { id: true }, orderBy: { paidOn: "asc" }, take }), (id) => this.syncRentPayment(ctx, id));
    if (rules.sources.payroll) await each(await tx(ctx).payRun.findMany({ where: { tenantId: b, status: { not: "draft" } }, select: { id: true }, orderBy: { month: "asc" }, take: 120 }), (id) => this.syncPayroll(ctx, id));
    const after = await tx(ctx).journalEntry.count({ where: { tenantId: b, source: { notIn: ["manual"] } } });
    return { message: `Checked ${docs} record${docs === 1 ? "" : "s"} from ${rules.from}. The books now hold ${after} automatic entr${after === 1 ? "y" : "ies"}.` };
  }
}
