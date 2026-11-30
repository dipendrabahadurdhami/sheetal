# Sheetal Accounting (the books)

Status: building, 1 Dec 2026. Owner asked for it as step 2 of the finish plan.

## What it is

Double-entry books for each business, on Nepal's fiscal year (Shrawan 1 to the end of Asar, named like "2083-84"):

- **Chart of accounts**: a ready list for a Nepali business (cash, bank, Fonepay, customers, VAT 13 % in and out, owner's capital,
  room/food/rent/commission sales, salaries, rent, utilities…). Owners can add their own; system accounts can be renamed, not deleted.
- **Journal**: every money event is one entry whose debits equal its credits (to the paisa). Manual entries for anything else.
- **Reports**: account ledger with running balance, trial balance, profit and loss, balance sheet, VAT return summary (output VAT
  minus input VAT for a period), each for a fiscal year or any dates.
- **Automatic entries** (second part): invoices, invoice payments, expenses, POS sales, hotel check-outs and rent payments post
  themselves through the event outbox, once each (an entry remembers its source, so a repeated event never posts twice).

## Rules

- Money is BigInt paisa (`debitPaisa`, `creditPaisa`), never floats. An entry with unequal sides is refused.
- An entry is never edited or deleted once saved: a mistake is fixed with a reversing entry (the audit trail accountants and the
  IRD expect).
- One business never sees another's books (kernel repositories add the business to every query).
- Who: owners and accountants see and post; managers see reports; nobody else by default (`accounting.*` permissions).
- Plan: part of the Accounting pack. The books are built **inside the Invoicing app** (tables `@app invoicing`, permissions
  `invoicing.ledger.*`, code in `apps/invoicing/backend/ledger*`), so every business that has Invoicing has them with no new catalog
  entry, price or subscription. Its menu item is called "Accounting".

## Tables (`@app invoicing`)

| Table | Holds |
|---|---|
| `ledger_accounts` | code, name, type (asset, liability, equity, income, expense), system key, active |
| `journal_entries` | number per business, date, fiscal year, memo, source and source id (unique per business), reversal link |
| `journal_lines` | entry, account, debit paisa, credit paisa, note |

## Screens (/business/accounting)

Overview (cash and bank, owed to you, you owe, VAT due) · Journal (list + new entry) · Accounts · Reports (P&L, balance sheet,
trial balance, VAT) · each account's ledger.
