// The ready chart of accounts for a Nepali business (docs/architecture/ACCOUNTING.md), and the rules every account type follows.
// Where it fits: ledger.service.ts creates these accounts the first time a business opens its books; the automatic entries (invoices,
// expenses, POS, hotel, rent) find accounts by `key`, never by code or name, so owners can rename or renumber them freely.
// Rules: plain data; codes are unique per business; a key is never reused for another meaning.

export type AccountType = "asset" | "liability" | "equity" | "income" | "expense";
export const ACCOUNT_TYPES: AccountType[] = ["asset", "liability", "equity", "income", "expense"];

/** Assets and expenses grow on the debit side; liabilities, equity and income on the credit side. */
export const growsOnDebit = (t: string) => t === "asset" || t === "expense";

export const TYPE_WORD: Record<AccountType, string> = { asset: "What you own", liability: "What you owe", equity: "Owner's money", income: "Income", expense: "Expenses" };

export const STARTER_CHART: { code: string; name: string; type: AccountType; key: string }[] = [
  { code: "1000", name: "Cash in hand", type: "asset", key: "cash" },
  { code: "1010", name: "Bank account", type: "asset", key: "bank" },
  { code: "1020", name: "Fonepay and wallet receipts", type: "asset", key: "wallet" },
  { code: "1100", name: "Customers owe you", type: "asset", key: "receivable" },
  { code: "1110", name: "Sheetal holds for you (paid out to you later)", type: "asset", key: "sheetal_due" },
  { code: "1200", name: "VAT paid on purchases (input VAT 13%)", type: "asset", key: "vat_input" },
  { code: "1300", name: "Advances and deposits paid", type: "asset", key: "advances" },
  { code: "1500", name: "Furniture and equipment", type: "asset", key: "fixed_assets" },
  { code: "2000", name: "You owe suppliers", type: "liability", key: "payable" },
  { code: "2100", name: "VAT collected on sales (output VAT 13%)", type: "liability", key: "vat_output" },
  { code: "2200", name: "Advance payments from customers", type: "liability", key: "customer_advances" },
  { code: "2300", name: "TDS to pay", type: "liability", key: "tds" },
  { code: "2310", name: "SSF to pay (Social Security Fund)", type: "liability", key: "ssf_payable" },
  { code: "2400", name: "Salaries to pay", type: "liability", key: "salaries_payable" },
  { code: "3000", name: "Owner's capital", type: "equity", key: "capital" },
  { code: "3100", name: "Owner's drawings", type: "equity", key: "drawings" },
  { code: "3200", name: "Retained earnings", type: "equity", key: "retained" },
  { code: "4000", name: "Room and stay sales", type: "income", key: "sales_rooms" },
  { code: "4010", name: "Food and drinks sales", type: "income", key: "sales_food" },
  { code: "4020", name: "Rent income", type: "income", key: "sales_rent" },
  { code: "4030", name: "Sales and commission", type: "income", key: "sales_other" },
  { code: "4090", name: "Other income", type: "income", key: "income_other" },
  { code: "5000", name: "Cost of goods sold", type: "expense", key: "cogs" },
  { code: "6000", name: "Salaries and wages", type: "expense", key: "exp_salaries" },
  { code: "6005", name: "Employer SSF contribution", type: "expense", key: "exp_ssf" },
  { code: "6010", name: "Rent", type: "expense", key: "exp_rent" },
  { code: "6020", name: "Electricity, water and internet", type: "expense", key: "exp_utilities" },
  { code: "6030", name: "Repairs and maintenance", type: "expense", key: "exp_repairs" },
  { code: "6040", name: "Marketing", type: "expense", key: "exp_marketing" },
  { code: "6050", name: "Office and supplies", type: "expense", key: "exp_office" },
  { code: "6060", name: "Travel and fuel", type: "expense", key: "exp_travel" },
  { code: "6065", name: "Commissions paid", type: "expense", key: "exp_commissions" },
  { code: "6075", name: "Taxes and fees", type: "expense", key: "exp_taxes" },
  { code: "6070", name: "Bank and payment charges", type: "expense", key: "exp_bank" },
  { code: "6090", name: "Other expenses", type: "expense", key: "exp_other" },
];
