// Invoicing: invoices, receipts and payouts.
// Where it fits: read as data by scripts/gen-permissions.mjs (permission lists, role templates) and scripts/check-manifests.mjs.
// How it works: a plain object, declaration only (id, name, icon, business types, permissions, roles, models): customer invoices and payouts (read only; staff write them on the admin API) are in backend/ (P2-W3).
// Rules: no functions or logic, only "import type" lines; every permission starts with "invoicing."; models match the "/// @app invoicing" tags in schema.prisma.

import type { AppManifest } from "@sheetal/platform/core/manifest";

const manifest = {
  manifestVersion: 1,
  id: "invoicing",
  kind: "app",
  name: { en: "Invoicing", ne: "बिल तथा रसिद" },
  tagline: { en: "Invoices, receipts and payouts." },
  icon: "file-text",
  category: "money",
  businessTypes: "all",
  // Phase 3 (P3-BE-1): first values only. The live values (prices, limits, trial) are the platform.catalog setting, edited in Admin -> Pricing;
  // prices are in platform/src/billing/catalog.seed.ts, not here.
  trialDays: 14,
  limits: [
    { key: "invoices_per_month", label: { en: "Invoices a month" }, unit: "per_month" },
  ],
  editions: [
    { id: "free", name: { en: "Free" }, free: true, limits: { invoices_per_month: 20 }, features: [], price: null },
    { id: "full", name: { en: "Full" }, free: false, limits: { invoices_per_month: null }, features: ["invoicing.credit_notes", "invoicing.tax_link"], price: null },
  ],
  permissions: [
    { id: "invoicing.invoice.read", label: { en: "See invoices and receipts", ne: "बिल र रसिद हेर्ने" }, scopes: ["branch", "all"], default: "branch", group: "Invoices" },
    { id: "invoicing.invoice.create", label: { en: "Create invoices" }, scopes: ["branch", "all"], default: "branch", group: "Invoices" },
    { id: "invoicing.ledger.read", label: { en: "See the books and accounting reports" }, scopes: ["all"], default: "all", group: "Accounting" },
    { id: "invoicing.ledger.post", label: { en: "Post and reverse journal entries" }, scopes: ["all"], default: "all", group: "Accounting" },
    { id: "invoicing.ledger.manage", label: { en: "Add and rename accounts" }, scopes: ["all"], default: "all", group: "Accounting" },
    {
      id: "invoicing.payout.read",
      label: { en: "See payouts and statements", ne: "भुक्तानी विवरण हेर्ने" },
      scopes: ["branch", "all"],
      default: "branch",
      group: "Payouts",
    },
  ],
  roles: [
    {
      key: "accountant",
      types: ["hotel", "developer", "agency"],
      add: ["invoicing.invoice.read:branch", "invoicing.invoice.create:branch", "invoicing.payout.read:branch", "invoicing.ledger.read:all", "invoicing.ledger.post:all", "invoicing.ledger.manage:all"],
    },
    { key: "sales_manager", types: ["developer"], add: ["invoicing.invoice.read:branch"] },
    { key: "accountant", types: ["sponsor"], add: ["invoicing.invoice.read:branch", "invoicing.payout.read:branch", "invoicing.ledger.read:all", "invoicing.ledger.post:all", "invoicing.ledger.manage:all"] },
    { key: "manager", types: ["hotel"], add: ["invoicing.ledger.read:all"] },
  ],
  approvals: [],
  menu: [],
  events: {
    publishes: [
      { name: "invoicing.invoice.drafted", v: 1, label: "An invoice draft was saved", payload: { id: "id", no: "string", total: "number" } },
      { name: "invoicing.invoice.sent", v: 1, label: "An invoice was sent (it got its tax number)", payload: { id: "id", no: "string", total: "number" } },
      { name: "invoicing.invoice.paid", v: 1, label: "A payment (receipt) was recorded", payload: { id: "id", receipt: "string", amount: "number" } },
      { name: "invoicing.invoice.cancelled", v: 1, label: "An invoice was cancelled (it keeps its number)", payload: { id: "id", no: "string" } },
      { name: "invoicing.invoice.credited", v: 1, label: "A credit note was issued", payload: { id: "id", no: "string", invoiceId: "id", total: "number" } },
      { name: "invoicing.invoice.deleted", v: 1, label: "A draft was deleted", payload: { id: "id" } },
      { name: "invoicing.invoice.imported", v: 1, label: "Invoices were imported", payload: { count: "number" } },
    ],
    consumes: [
      { name: "invoicing.invoice.sent", handler: "invoicing.books.invoice-sent", why: "A sent invoice posts to the books (customer owes, sales, VAT 13%)." },
      { name: "invoicing.invoice.paid", handler: "invoicing.books.invoice-paid", why: "A payment on an invoice posts (money in, customer owes less)." },
      { name: "invoicing.invoice.cancelled", handler: "invoicing.books.invoice-cancelled", why: "A cancelled invoice's entry is reversed." },
      { name: "invoicing.invoice.credited", handler: "invoicing.books.credit-note", why: "A credit note posts (sales and VAT back, customer owes less)." },
      { name: "invoicing.invoice.imported", handler: "invoicing.books.invoices-imported", why: "Imported invoices and their payments post." },
      { name: "expenses.expense.confirmed", handler: "invoicing.books.expense-confirmed", why: "An expense posts (expense account, money out)." },
      { name: "expenses.expense.updated", handler: "invoicing.books.expense-updated", why: "A changed expense: the old entry is reversed and the new one posted." },
      { name: "expenses.expense.deleted", handler: "invoicing.books.expense-deleted", why: "A deleted expense's entry is reversed." },
      { name: "pos.bill.paid", handler: "invoicing.books.pos-paid", why: "A paid POS bill posts (money in, food and drinks sales, VAT)." },
      { name: "pos.bill.voided", handler: "invoicing.books.pos-voided", why: "A voided POS bill's entry is reversed." },
      { name: "hotel.payment.received", handler: "invoicing.books.guest-paid", why: "A guest's payment at the desk posts." },
      { name: "hotel.booking.checked_out", handler: "invoicing.books.checked-out", why: "A stay posts at check-out (room sales, VAT), unless its invoice does." },
      { name: "hotel.booking.cancelled", handler: "invoicing.books.stay-cancelled", why: "A cancelled booking is checked against the books." },
      { name: "people.payroll.approved", handler: "invoicing.books.payroll-approved", why: "An approved payroll run posts salaries to pay (salary cost, SSF, TDS)." },
      { name: "people.payroll.paid", handler: "invoicing.books.payroll-paid", why: "A paid payroll run posts the payout (salaries to pay, money out)." },
      { name: "people.payroll.reopened", handler: "invoicing.books.payroll-reopened", why: "A reopened payroll run's entry is reversed." },
      { name: "rentals.payment.recorded", handler: "invoicing.books.rent-recorded", why: "A rent payment posts (money in, rent income)." },
      { name: "rentals.payment.confirmed", handler: "invoicing.books.rent-confirmed", why: "An online rent payment posts once staff confirm it." },
      { name: "rentals.payment.removed", handler: "invoicing.books.rent-removed", why: "A removed rent payment's entry is reversed." },
      { name: "rentals.payment.rejected", handler: "invoicing.books.rent-rejected", why: "A rejected rent payment is checked against the books." },
    ],
  },
  ai: [],
  dependencies: { requires: [], optional: ["hotel"], reads: ["Booking", "FolioLine", "GuestPayment", "Expense", "PosBill", "RentPayment", "RentBill", "AppSetting", "PayRun", "Payslip"] },
  models: ["BizInvoice", "BizReceipt", "Payout", "PayoutItem", "LedgerAccount", "JournalEntry", "JournalLine", "LedgerPostingRules"],
  branchOwned: [{ model: "BizInvoice", label: { en: "invoice" } }, { model: "Payout", label: { en: "payout" } }, { model: "PayoutItem", label: { en: "payout line" } }],
  settings: [],
  jobs: [],
} satisfies AppManifest;

export default manifest;
