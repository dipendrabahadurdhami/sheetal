// The books' tables (ledger_accounts, journal_entries, journal_lines): the only code that reads or writes them.
// Where it fits: ledger.service.ts holds the rules and calls these; every query adds the business from the context (never from a caller).
// How it works: an entry and its lines are written in ONE transaction with the next number for the business, taken under a per-business
// advisory lock so two entries saved at the same moment never get the same number. Sums are done in the database (GROUP BY), in paisa.
// Rules: entries are never updated or deleted here; reversing is a new entry. (source, sourceId) is unique per business, so an automatic
// entry that arrives twice finds the first one instead of posting again.

import type { Prisma, PrismaClient } from "@prisma/client";
import { actorIdOf, type BusinessContext } from "@sheetal/platform/core/context";

type Tx = Prisma.TransactionClient;
const db = (ctx: BusinessContext): Tx => (ctx.tx ?? ctx.db) as unknown as Tx;

export interface NewLine { accountId: string; debitPaisa: bigint; creditPaisa: bigint; note?: string | null }
export interface NewEntry { date: Date; fiscalYear: string; memo: string; source: string; sourceId?: string | null; reversalOf?: string | null; lines: NewLine[] }

export class LedgerRepository {
  accounts(ctx: BusinessContext) {
    return db(ctx).ledgerAccount.findMany({ where: { tenantId: ctx.business.id }, orderBy: { code: "asc" } });
  }
  account(ctx: BusinessContext, id: string) {
    return db(ctx).ledgerAccount.findFirst({ where: { id, tenantId: ctx.business.id } });
  }
  accountsByIds(ctx: BusinessContext, ids: string[]) {
    return db(ctx).ledgerAccount.findMany({ where: { id: { in: ids }, tenantId: ctx.business.id } });
  }
  accountsByKeys(ctx: BusinessContext, keys: string[]) {
    return db(ctx).ledgerAccount.findMany({ where: { systemKey: { in: keys }, tenantId: ctx.business.id } });
  }
  async createAccounts(ctx: BusinessContext, rows: { code: string; name: string; type: string; systemKey?: string | null }[]) {
    await db(ctx).ledgerAccount.createMany({ data: rows.map((r) => ({ ...r, tenantId: ctx.business.id })), skipDuplicates: true });
  }
  codeTaken(ctx: BusinessContext, code: string, except?: string) {
    return db(ctx).ledgerAccount.findFirst({ where: { tenantId: ctx.business.id, code, ...(except ? { id: { not: except } } : {}) }, select: { id: true } });
  }
  updateAccount(ctx: BusinessContext, id: string, data: { code?: string; name?: string; active?: boolean }) {
    return db(ctx).ledgerAccount.updateMany({ where: { id, tenantId: ctx.business.id }, data });
  }
  usedCount(ctx: BusinessContext, accountId: string) {
    return db(ctx).journalLine.count({ where: { accountId, entry: { tenantId: ctx.business.id } } });
  }

  bySource(ctx: BusinessContext, source: string, sourceId: string) {
    return db(ctx).journalEntry.findFirst({ where: { tenantId: ctx.business.id, source, sourceId }, include: { lines: true } });
  }
  entry(ctx: BusinessContext, id: string) {
    return db(ctx).journalEntry.findFirst({ where: { id, tenantId: ctx.business.id }, include: { lines: { include: { account: true } } } });
  }
  reversalOf(ctx: BusinessContext, id: string) {
    return db(ctx).journalEntry.findFirst({ where: { tenantId: ctx.business.id, reversalOf: id }, select: { id: true, seq: true } });
  }
  entries(ctx: BusinessContext, o: { from?: Date; to?: Date; accountId?: string; take: number; skip: number }) {
    const where: Prisma.JournalEntryWhereInput = { tenantId: ctx.business.id, date: { ...(o.from ? { gte: o.from } : {}), ...(o.to ? { lte: o.to } : {}) },
      ...(o.accountId ? { lines: { some: { accountId: o.accountId } } } : {}) };
    return Promise.all([
      db(ctx).journalEntry.findMany({ where, orderBy: [{ date: "desc" }, { seq: "desc" }], take: o.take, skip: o.skip, include: { lines: { include: { account: { select: { code: true, name: true } } } } } }),
      db(ctx).journalEntry.count({ where }),
    ]);
  }

  /** Writes an entry with its lines and its audit row; returns it with its number. */
  async post(ctx: BusinessContext, e: NewEntry) {
    const run = async (tx: Tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"ledger:" + ctx.business.id}))`;
      const last = await tx.journalEntry.aggregate({ where: { tenantId: ctx.business.id }, _max: { seq: true } });
      const created = await tx.journalEntry.create({
        data: { tenantId: ctx.business.id, seq: (last._max.seq ?? 0) + 1, date: e.date, fiscalYear: e.fiscalYear, memo: e.memo, source: e.source, sourceId: e.sourceId ?? null,
          reversalOf: e.reversalOf ?? null, createdBy: actorIdOf(ctx), lines: { create: e.lines.map((l) => ({ accountId: l.accountId, debitPaisa: l.debitPaisa, creditPaisa: l.creditPaisa, note: l.note ?? null })) } },
        include: { lines: { include: { account: true } } },
      });
      await tx.auditLog.create({ data: { actorId: actorIdOf(ctx), tenantId: ctx.business.id, action: e.reversalOf ? "ledger.reversed" : "ledger.posted", target: `JE-${created.seq} ${e.memo}`.slice(0, 200), meta: { source: e.source, sourceId: e.sourceId ?? null } } });
      return created;
    };
    return ctx.tx ? run(ctx.tx as unknown as Tx) : (ctx.db as unknown as PrismaClient).$transaction(run);
  }

  /** Debit and credit totals per account for entries in the date range (both ends included; no `from` = since the start). */
  async totals(ctx: BusinessContext, o: { from?: Date; to?: Date }) {
    const rows = await db(ctx).journalLine.groupBy({ by: ["accountId"], where: { entry: { tenantId: ctx.business.id, date: { ...(o.from ? { gte: o.from } : {}), ...(o.to ? { lte: o.to } : {}) } } },
      _sum: { debitPaisa: true, creditPaisa: true } });
    return new Map(rows.map((r) => [r.accountId, { debit: r._sum.debitPaisa ?? 0n, credit: r._sum.creditPaisa ?? 0n }]));
  }

  /** One account's lines in a date range, oldest first, with their entry. */
  accountLines(ctx: BusinessContext, accountId: string, from: Date, to: Date) {
    return db(ctx).journalLine.findMany({ where: { accountId, entry: { tenantId: ctx.business.id, date: { gte: from, lte: to } } },
      include: { entry: { select: { id: true, seq: true, date: true, memo: true, source: true } } }, orderBy: [{ entry: { date: "asc" } }, { entry: { seq: "asc" } }] });
  }
}
