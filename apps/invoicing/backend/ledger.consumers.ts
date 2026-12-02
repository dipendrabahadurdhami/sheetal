// The events that make the books post by themselves (ledger.posting.ts), one handler per event, as listed in app.manifest.ts events.consumes.
// Where it fits: business/backend/src/jobs.ts merges LEDGER_CONSUMERS into CONSUMERS; registerConsumers() subscribes them at start; the outbox
// dispatcher delivers each event at least once, with a system context of the event's business.
// How it works: every handler only says WHICH document changed; PostingService reads the document as it is now and makes the books match it, so a
// late, repeated or out-of-order event never posts twice or posts an old amount.
// Rules: a business without the Accounting pack (Invoicing) is skipped inside PostingService. Payload fields are the ones the publishers list.

import type { ConsumerImpls } from "@sheetal/platform/jobs/consumers";
import type { DomainEvent } from "@sheetal/platform/core/events";
import type { SystemContext } from "@sheetal/platform/core/context";
import { PostingService } from "./ledger.posting.js";

type Run = (e: DomainEvent<Record<string, unknown>>, ctx: SystemContext) => Promise<void>;
const posting = new PostingService();
const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const on = (f: (ctx: SystemContext, id: string, e: DomainEvent<Record<string, unknown>>) => Promise<unknown>, field: string): { run: Run } => ({
  run: async (e, ctx) => { const id = str(e.payload?.[field]); if (id) await f(ctx, id, e); },
});

const invoice = on((ctx, id) => posting.syncInvoice(ctx, id), "id");
const expense = on((ctx, id) => posting.syncExpense(ctx, id), "expenseId");
const posBill = on((ctx, id) => posting.syncPosBill(ctx, id), "id");
const stay = on((ctx, id) => posting.syncStay(ctx, id), "id");
const payroll = on((ctx, id) => posting.syncPayroll(ctx, id), "runId");
const rent = on((ctx, id) => posting.syncRentPayment(ctx, id), "paymentId");

/** Handler id -> code. The ids and event names are in apps/invoicing/app.manifest.ts (events.consumes). */
export const LEDGER_CONSUMERS: ConsumerImpls = {
  "invoicing.books.invoice-sent": invoice as never,
  "invoicing.books.invoice-paid": invoice as never,
  "invoicing.books.invoice-cancelled": invoice as never,
  "invoicing.books.credit-note": on(async (ctx, id, e) => { await posting.syncInvoice(ctx, id); const of = str(e.payload?.invoiceId); if (of) await posting.syncInvoice(ctx, of); }, "id") as never,
  "invoicing.books.invoices-imported": { run: (async (e: DomainEvent<unknown>, ctx: SystemContext) => {
    const since = new Date(new Date(e.at).getTime() - 10 * 60_000);
    const rows = await (ctx.db as unknown as { bizInvoice: { findMany(a: object): Promise<{ id: string }[]> } }).bizInvoice.findMany({ where: { tenantId: ctx.business.id, createdAt: { gte: since }, status: "sent" }, select: { id: true }, take: 2000 });
    for (const r of rows) await posting.syncInvoice(ctx, r.id);
  }) } as never,
  "invoicing.books.expense-confirmed": expense as never,
  "invoicing.books.expense-updated": expense as never,
  "invoicing.books.expense-deleted": expense as never,
  "invoicing.books.pos-paid": posBill as never,
  "invoicing.books.pos-voided": posBill as never,
  "invoicing.books.guest-paid": stay as never,
  "invoicing.books.checked-out": stay as never,
  "invoicing.books.stay-cancelled": stay as never,
  "invoicing.books.payroll-approved": payroll as never,
  "invoicing.books.payroll-paid": payroll as never,
  "invoicing.books.payroll-reopened": payroll as never,
  "invoicing.books.rent-recorded": rent as never,
  "invoicing.books.rent-confirmed": rent as never,
  "invoicing.books.rent-removed": rent as never,
  "invoicing.books.rent-rejected": rent as never,
};

/** For the manifest and its test: handler id -> event name. */
export const LEDGER_EVENTS: Record<string, string> = {
  "invoicing.books.invoice-sent": "invoicing.invoice.sent",
  "invoicing.books.invoice-paid": "invoicing.invoice.paid",
  "invoicing.books.invoice-cancelled": "invoicing.invoice.cancelled",
  "invoicing.books.credit-note": "invoicing.invoice.credited",
  "invoicing.books.invoices-imported": "invoicing.invoice.imported",
  "invoicing.books.expense-confirmed": "expenses.expense.confirmed",
  "invoicing.books.expense-updated": "expenses.expense.updated",
  "invoicing.books.expense-deleted": "expenses.expense.deleted",
  "invoicing.books.pos-paid": "pos.bill.paid",
  "invoicing.books.pos-voided": "pos.bill.voided",
  "invoicing.books.guest-paid": "hotel.payment.received",
  "invoicing.books.checked-out": "hotel.booking.checked_out",
  "invoicing.books.stay-cancelled": "hotel.booking.cancelled",
  "invoicing.books.payroll-approved": "people.payroll.approved",
  "invoicing.books.payroll-paid": "people.payroll.paid",
  "invoicing.books.payroll-reopened": "people.payroll.reopened",
  "invoicing.books.rent-recorded": "rentals.payment.recorded",
  "invoicing.books.rent-confirmed": "rentals.payment.confirmed",
  "invoicing.books.rent-removed": "rentals.payment.removed",
  "invoicing.books.rent-rejected": "rentals.payment.rejected",
};
