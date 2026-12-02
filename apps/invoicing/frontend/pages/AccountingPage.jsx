// Accounting (the books) for the Business app: /business/accounting. Docs: docs/architecture/ACCOUNTING.md.
// Where it fits: BusinessApp.jsx shows it to people with invoicing.ledger.read (owners, accountants, hotel managers); the server is
// apps/invoicing/backend/ledger.*.
// How it works: four tabs. Overview (money in hand, owed to you, you owe, VAT due, profit this fiscal year); Journal (entries of a fiscal
// year, a new balanced entry, reverse an entry); Accounts (the chart with balances, each account's ledger, add or rename an account);
// Reports (profit and loss, balance sheet, trial balance, VAT); Posting rules (what posts to the books by itself, from which date, to which accounts,
// and "post earlier records"). Amounts come from the server in paisa and are shown in rupees.
// Rules: the server checks everything (balanced entries, roles, one business only); this page never sums money for the books itself
// except the running difference in the new-entry form, to help the person balance it.

import React, { useEffect, useMemo, useState } from "react";
import { Badge, Button, Drawer, Empty, Field, Input, PageHead, Panel, SaveBar, Select, Stat, Table, Tabs, Toggle, useToast, Loading } from "@sheetal/ui/primitives";
import { FxLabel, FxList, FxRow } from "@sheetal/ui/fx";
import { bizApi } from "@sheetal/sdk/client";
import { can } from "@sheetal/shared/core/rbac";

const money = (paisa) => { const v = Number(paisa || 0) / 100; return `${v < 0 ? "−" : ""}Rs. ${Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`; };
const TYPE_WORD = { asset: "What you own", liability: "What you owe", equity: "Owner's money", income: "Income", expense: "Expenses" };
const SOURCE_WORD = { manual: "Manual", reversal: "Reversal", invoice: "Invoice", receipt: "Payment received", expense: "Expense", pos: "POS sale", stay: "Hotel stay", guest_payment: "Guest payment", rent: "Rent", payroll: "Payroll" };
// Today in the person's own time zone (Nepal), not world time: early in the Nepali morning world time is still yesterday.
const today = () => new Date().toLocaleDateString("en-CA");
const prevFy = (fy) => { const a = Number(fy.slice(0, 4)) - 1; return `${a}-${String((a + 1) % 100).padStart(2, "0")}`; };
const run = (toast, p, after) => p.then((r) => { if (r?.message) toast(r.message); after?.(r); return r; }).catch((e) => { toast(e.message); throw e; });

// Answers are kept with the address they came from: after switching report or year, the old answer (another shape) is never drawn,
// and an answer that arrives late for an address no longer shown is dropped.
function useGet(url, deps = []) {
  const [got, setGot] = useState({ url: null, data: null });
  const [err, setErr] = useState(null);
  const load = () => {
    if (!url) return undefined;
    let gone = false;
    setErr(null);
    bizApi("GET", url).then((r) => { if (!gone) setGot({ url, data: r.data ?? r }); }).catch((e) => { if (!gone) setErr(e.message); });
    return () => { gone = true; };
  };
  useEffect(load, [url, ...deps]);
  return [got.url === url ? got.data : null, load, err];
}

export function AccountingPage({ tenant, role, initialTab }) {
  const [tab, setTab] = useState(initialTab || "overview");
  const [overview, reloadOverview, overviewErr] = useGet("/ledger/overview", [tenant?.id]);
  const fy = overview?.fy;
  const canPost = can(role, "invoicing.ledger.post"), canManage = can(role, "invoicing.ledger.manage");
  if (overviewErr) return <><PageHead title="Accounting" /><Empty icon="circle-alert" title="The books couldn't open">{overviewErr}</Empty></>;
  return (
    <>
      <PageHead title="Accounting" sub={`Your books on Nepal's fiscal year${fy ? ` (${fy})` : ""}: journal, accounts, profit and loss, balance sheet and VAT.`} />
      <section className="card pf-panel">
        <div className="pf-pad-x"><Tabs value={tab} onChange={setTab} tabs={[{ id: "overview", label: "Overview" }, { id: "journal", label: "Journal" }, { id: "accounts", label: "Accounts" }, { id: "reports", label: "Reports" }, { id: "rules", label: "Posting rules" }]} /></div>
      </section>
      {!overview ? <p className="muted pf-pad">Opening the books…</p>
        : tab === "overview" ? <Overview o={overview} />
        : tab === "journal" ? <Journal fy={fy} canPost={canPost} onChange={reloadOverview} />
        : tab === "accounts" ? <Accounts fy={fy} canManage={canManage} />
        : tab === "rules" ? <PostingRules onChange={reloadOverview} />
        : <Reports fy={fy} />}
    </>
  );
}

function Overview({ o }) {
  return (
    <div className="pf-stack">
      <div className="pf-stats">
        <Stat label="Cash, bank and Fonepay" value={money(o.cash)} />
        <Stat label="Customers owe you" value={money(o.receivable)} />
        <Stat label="You owe suppliers" value={money(o.payable)} />
        <Stat label="VAT to pay (13%)" value={money(o.vatDue)} />
        <Stat label={`Profit this year (${o.fy})`} value={money(o.profitThisYear)} />
      </div>
      <Panel title="How the books work" pad>
        <p className="small" style={{ margin: 0 }}>Every money event is one entry whose debits equal its credits. Add entries in <b>Journal</b>; see each account in <b>Accounts</b>;
          profit and loss, balance sheet, trial balance and VAT are in <b>Reports</b>. A saved entry is never changed: a mistake is fixed with <b>Reverse</b>.
          {o.entries === 0 ? " Your books are empty: start with the owner's capital and your opening bank balance." : ` ${o.entries} entries so far.`}
          {" "}Invoices, payments, expenses, POS sales, hotel stays and rent post here by themselves: see <b>Posting rules</b>.</p>
      </Panel>
    </div>
  );
}

function PeriodPicker({ fy, value, onChange }) {
  const list = fy ? [fy, prevFy(fy), prevFy(prevFy(fy))] : [];
  return <Select value={value} onChange={onChange} aria-label="Fiscal year" style={{ width: 200 }} options={list.map((f) => ({ id: f, label: `Fiscal year ${f}` }))} />;
}

function Journal({ fy, canPost, onChange }) {
  const toast = useToast();
  const [period, setPeriod] = useState(fy);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState(null);
  const [meta, setMeta] = useState(null);
  const [open, setOpen] = useState(null);
  const [form, setForm] = useState(null);
  const [accounts] = useGet("/ledger/accounts");
  const load = () => bizApi("GET", `/ledger/entries?fy=${period}&page=${page}`).then((r) => { setRows(r.data); setMeta(r.meta); }).catch((e) => toast(e.message));
  useEffect(() => { load(); }, [period, page]);
  const active = (accounts || []).filter((a) => a.active);
  const opts = [{ id: "", label: "Choose an account…" }, ...active.map((a) => ({ id: a.id, label: `${a.code} ${a.name}` }))];
  const dr = (form?.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0), cr = (form?.lines || []).reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const balanced = dr > 0 && Math.round(dr * 100) === Math.round(cr * 100);
  const setLine = (i, patch) => setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const save = () => run(toast, bizApi("POST", "/ledger/entries", { date: form.date, memo: form.memo, lines: form.lines.filter((l) => l.accountId && (Number(l.debit) || Number(l.credit))).map((l) => ({ accountId: l.accountId, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, note: l.note || undefined })) }), () => { setForm(null); load(); onChange?.(); }).catch(() => {});
  return (
    <>
      <section className="card pf-panel">
        <div className="pf-toolbar pf-pad-x" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", paddingBlock: 12 }}>
          <PeriodPicker fy={fy} value={period} onChange={(v) => { setPeriod(v); setPage(1); }} />
          <span style={{ flex: 1 }} />
          {canPost && <Button icon="plus" onClick={() => setForm({ date: today(), memo: "", lines: [{ accountId: "", debit: "", credit: "" }, { accountId: "", debit: "", credit: "" }] })}>New entry</Button>}
        </div>
        {!rows ? <Loading /> : <Table rows={rows} onRowClick={(e) => setOpen(e)} minWidth={640} empty={<Empty icon="book-open" title="No entries in this fiscal year" />} columns={[
          { key: "n", label: "Entry", render: (e) => <span className="pf-two"><b className="tnum">{e.no}</b><small>{SOURCE_WORD[e.source] || e.source}</small></span> },
          { key: "d", label: "Date", num: true, render: (e) => e.date },
          { key: "m", label: "What for", render: (e) => e.memo },
          { key: "t", label: "Amount", num: true, align: "right", render: (e) => money(e.total) },
        ]} />}
        {meta && meta.total > meta.per && <div className="pf-pad" style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</Button>
          <Button size="sm" variant="ghost" disabled={page * meta.per >= meta.total} onClick={() => setPage(page + 1)}>Older</Button>
        </div>}
      </section>

      <Drawer open={!!open} onClose={() => setOpen(null)} title={open ? `${open.no} · ${open.date}` : ""} sub={open?.memo}
        footer={open && canPost && !open.reversalOf && open.source !== "reversal" && <Button variant="outline" onClick={() => run(toast, bizApi("POST", `/ledger/entries/${open.id}/reverse`, {}), () => { setOpen(null); load(); onChange?.(); }).catch(() => {})}>Reverse this entry</Button>}>
        {open && <Table rows={open.lines} minWidth={420} columns={[
          { key: "a", label: "Account", render: (l) => <span className="pf-two"><b>{l.account}</b>{l.note && <small>{l.note}</small>}</span> },
          { key: "d", label: "Debit", num: true, align: "right", render: (l) => (l.debit ? money(l.debit) : "") },
          { key: "c", label: "Credit", num: true, align: "right", render: (l) => (l.credit ? money(l.credit) : "") },
        ]} />}
      </Drawer>

      <Drawer open={!!form} onClose={() => setForm(null)} title="New journal entry" sub="Debits must equal credits."
        footer={form && <><Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button><Button disabled={!balanced || form.memo.trim().length < 2} onClick={save}>Save entry</Button></>}>
        {form && <div className="pf-stack">
          <div className="pf-grid-2 tight">
            <Field label="Date"><Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
            <Field label="What is it for?"><Input value={form.memo} placeholder="e.g. Owner's opening capital" onChange={(e) => setForm({ ...form, memo: e.target.value })} /></Field>
          </div>
          {form.lines.map((l, i) => (
            <div key={i} className="pf-stack" style={{ gap: 6, borderTop: "1px solid var(--line)", paddingTop: 10 }}>
              <Field label={`Line ${i + 1}: account`}><Select value={l.accountId} onChange={(v) => setLine(i, { accountId: v })} options={opts} /></Field>
              <div className="pf-grid-2 tight">
                <Field label="Debit (Rs.)"><Input className="input tnum" inputMode="decimal" value={l.debit} onChange={(e) => setLine(i, { debit: e.target.value.replace(/[^\d.]/g, ""), credit: e.target.value ? "" : l.credit })} /></Field>
                <Field label="Credit (Rs.)"><Input className="input tnum" inputMode="decimal" value={l.credit} onChange={(e) => setLine(i, { credit: e.target.value.replace(/[^\d.]/g, ""), debit: e.target.value ? "" : l.debit })} /></Field>
              </div>
            </div>
          ))}
          <Button variant="ghost" icon="plus" onClick={() => setForm({ ...form, lines: [...form.lines, { accountId: "", debit: "", credit: "" }] })}>Add a line</Button>
          <p className="small" style={{ margin: 0 }}>Debits {money(Math.round(dr * 100))} · Credits {money(Math.round(cr * 100))} · {balanced ? <Badge tone="done">Balanced</Badge> : <Badge tone="action">Difference {money(Math.round((dr - cr) * 100))}</Badge>}</p>
        </div>}
      </Drawer>
    </>
  );
}

function Accounts({ fy, canManage }) {
  const toast = useToast();
  const [rows, reload] = useGet("/ledger/accounts");
  const [open, setOpen] = useState(null);
  const [period, setPeriod] = useState(fy);
  const [ledger, setLedger] = useState(null);
  const [form, setForm] = useState(null);
  useEffect(() => { if (open) bizApi("GET", `/ledger/accounts/${open.id}/ledger?fy=${period}`).then((r) => setLedger(r.data)).catch((e) => toast(e.message)); else setLedger(null); }, [open?.id, period]);
  const groups = useMemo(() => ["asset", "liability", "equity", "income", "expense"].map((t) => ({ t, rows: (rows || []).filter((a) => a.type === t) })), [rows]);
  return (
    <>
      {canManage && <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}><Button icon="plus" onClick={() => setForm({ code: "", name: "", type: "expense" })}>Add account</Button></div>}
      {!rows ? <Loading /> : groups.map((g) => g.rows.length > 0 && (
        <Panel key={g.t} title={TYPE_WORD[g.t]}>
          <Table rows={g.rows} onRowClick={(a) => setOpen(a)} minWidth={480} columns={[
            { key: "c", label: "Code", render: (a) => <b className="tnum">{a.code}</b> },
            { key: "n", label: "Account", render: (a) => <span>{a.name}{!a.active && <> <Badge tone="neutral">Off</Badge></>}</span> },
            { key: "b", label: "Balance", num: true, align: "right", render: (a) => money(a.balance) },
          ]} />
        </Panel>
      ))}
      <Drawer open={!!open} onClose={() => setOpen(null)} title={open ? `${open.code} ${open.name}` : ""} sub={open ? TYPE_WORD[open.type] : ""}>
        {open && <div className="pf-stack">
          <PeriodPicker fy={fy} value={period} onChange={setPeriod} />
          {!ledger ? <Loading /> : <>
            <p className="small" style={{ margin: 0 }}>Opening {money(ledger.opening)} · Closing <b>{money(ledger.closing)}</b></p>
            <Table rows={ledger.lines} minWidth={520} empty={<Empty icon="book-open" title="Nothing on this account in this year" />} columns={[
              { key: "d", label: "Date", render: (l) => <span className="pf-two"><b className="tnum">{l.date}</b><small>{l.no}</small></span> },
              { key: "m", label: "What for", render: (l) => l.memo },
              { key: "dr", label: "Debit", num: true, align: "right", render: (l) => (l.debit ? money(l.debit) : "") },
              { key: "cr", label: "Credit", num: true, align: "right", render: (l) => (l.credit ? money(l.credit) : "") },
              { key: "b", label: "Balance", num: true, align: "right", render: (l) => money(l.balance) },
            ]} />
          </>}
          {canManage && <Button variant="ghost" icon="pencil" onClick={() => { setForm({ id: open.id, code: open.code, name: open.name, type: open.type }); setOpen(null); }}>Rename or renumber</Button>}
        </div>}
      </Drawer>
      <Drawer open={!!form} onClose={() => setForm(null)} title={form?.id ? "Edit account" : "Add account"}
        footer={form && <><Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button><Button disabled={!form.code.trim() || form.name.trim().length < 2}
          onClick={() => run(toast, form.id ? bizApi("PATCH", `/ledger/accounts/${form.id}`, { code: form.code, name: form.name }) : bizApi("POST", "/ledger/accounts", { code: form.code, name: form.name, type: form.type }), () => { setForm(null); reload(); }).catch(() => {})}>Save</Button></>}>
        {form && <div className="pf-stack">
          <Field label="Code"><Input className="input tnum" value={form.code} placeholder="e.g. 6100" onChange={(e) => setForm({ ...form, code: e.target.value })} /></Field>
          <Field label="Name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          {!form.id && <Field label="Kind"><Select value={form.type} onChange={(v) => setForm({ ...form, type: v })} options={Object.entries(TYPE_WORD).map(([id, label]) => ({ id, label }))} /></Field>}
        </div>}
      </Drawer>
    </>
  );
}

function Reports({ fy }) {
  const [report, setReport] = useState("profit-loss");
  const [period, setPeriod] = useState(fy);
  const [data] = useGet(`/ledger/reports/${report}?fy=${period}`, [report, period]);
  const list = (rows) => <Table rows={rows} minWidth={420} empty={<Empty icon="book-open" title="Nothing yet" />} columns={[
    { key: "n", label: "Account", render: (r) => <span><span className="tnum muted">{r.code}</span> {r.name}</span> },
    { key: "a", label: "Amount", num: true, align: "right", render: (r) => money(r.amount) },
  ]} />;
  const total = (label, v) => <p style={{ margin: "8px 0 0", display: "flex", justifyContent: "space-between" }}><b>{label}</b><b className="tnum">{money(v)}</b></p>;
  return (
    <>
      <section className="card pf-panel"><div className="pf-pad-x" style={{ display: "flex", gap: 8, flexWrap: "wrap", paddingBlock: 12 }}>
        <Select value={report} onChange={setReport} aria-label="Report" style={{ width: 220 }} options={[{ id: "profit-loss", label: "Profit and loss" }, { id: "balance-sheet", label: "Balance sheet" }, { id: "trial-balance", label: "Trial balance" }, { id: "vat", label: "VAT (13%)" }]} />
        <PeriodPicker fy={fy} value={period} onChange={setPeriod} />
      </div></section>
      {!data ? <Loading />
        : report === "profit-loss" ? <><Panel title={`Income · ${data.from} to ${data.to}`} pad>{list(data.income)}{total("Total income", data.totalIncome)}</Panel>
            <Panel title="Expenses" pad>{list(data.expenses)}{total("Total expenses", data.totalExpenses)}</Panel>
            <Panel pad>{total(data.profit >= 0 ? "Profit" : "Loss", data.profit)}</Panel></>
        : report === "balance-sheet" ? <><Panel title={`What you own · ${data.asOf}`} pad>{list(data.assets)}{total("Total", data.totalAssets)}</Panel>
            <Panel title="What you owe" pad>{list(data.liabilities)}{total("Total", data.totalLiabilities)}</Panel>
            <Panel title="Owner's money" pad>{list(data.equity)}{total("Profit so far", data.earnings)}{total("Total", data.totalEquity)}</Panel>
            <Panel pad><Badge tone={data.balanced ? "done" : "problem"}>{data.balanced ? "Balanced: what you own = what you owe + owner's money" : "Not balanced: tell Sheetal support"}</Badge></Panel></>
        : report === "trial-balance" ? <Panel title={`Trial balance · ${data.asOf}`} pad><Table rows={data.rows} minWidth={480} empty={<Empty icon="book-open" title="Nothing yet" />} columns={[
            { key: "n", label: "Account", render: (r) => <span><span className="tnum muted">{r.code}</span> {r.name}</span> },
            { key: "d", label: "Debit", num: true, align: "right", render: (r) => (r.debit ? money(r.debit) : "") },
            { key: "c", label: "Credit", num: true, align: "right", render: (r) => (r.credit ? money(r.credit) : "") },
          ]} />{total("Debits", data.debit)}{total("Credits", data.credit)}<Badge tone={data.balanced ? "done" : "problem"}>{data.balanced ? "Debits equal credits" : "Not equal"}</Badge></Panel>
        : <Panel title={`VAT · ${data.from} to ${data.to}`} pad>
            {total("VAT collected on sales", data.output)}{total("VAT paid on purchases", data.input)}{total(data.payable >= 0 ? "VAT to pay to IRD" : "VAT to carry forward", Math.abs(data.payable))}
            <p className="small muted" style={{ margin: "10px 0 0" }}>Use these numbers for your monthly VAT return (13%). Check them against your sales and purchase books before filing.</p>
          </Panel>}
    </>
  );
}

const SOURCES = [
  { id: "invoices", icon: "receipt", title: "Invoices and their payments", sub: "A sent invoice: customer owes, sales and VAT 13%. A payment, a credit note or a cancel follows it.", income: true },
  { id: "expenses", icon: "wallet", title: "Expenses", sub: "Each confirmed expense goes to its category's account. A change or delete is reversed." },
  { id: "pos", icon: "store", title: "POS sales", sub: "Paid bills with service charge and VAT 13%. A void is reversed. Bills put on a room go with the stay.", income: true },
  { id: "hotel", icon: "bed-double", title: "Hotel stays", sub: "Guest payments when taken; the stay's sales and VAT at check-out (or by its invoice, if you send one).", income: true },
  { id: "payroll", icon: "users", title: "Payroll", sub: "An approved payroll run posts salaries to pay (salary cost, SSF, tax); marking it paid posts the payout. Reopening reverses it." },
  { id: "rent", icon: "key-round", title: "Rent", sub: "Rent when it is paid (online payments once you confirm them). A removed payment is reversed.", income: true },
];
const METHOD_WORD = { cash: "Cash", bank: "Bank transfer", card: "Card", cheque: "Cheque", fonepay: "Fonepay", esewa: "eSewa", khalti: "Khalti", other: "Other", sheetal: "Collected by Sheetal" };

/** Accounting → Posting rules: one balanced page with a save bar; owners and accountants change it, others read it. Account values are
 *  "key:<ready key>" or an account id, the same as the server keeps them. */
function PostingRules({ onChange }) {
  const toast = useToast();
  const [page, setPage] = useState(null);
  const [err, setErr] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => bizApi("GET", "/ledger/posting").then((r) => { setPage(r.data); setForm(r.data.rules); setErr(null); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  if (err) return <Empty icon="circle-alert" title="The posting rules couldn't open" sub={err} action={<Button variant="outline" onClick={load}>Try again</Button>} />;
  if (!page || !form) return <Loading rows={6} />;
  const ro = !page.canManage;
  const dirty = JSON.stringify(form) !== JSON.stringify(page.rules);
  const pick = (types) => page.accounts.filter((a) => types.includes(a.type)).map((a) => ({ id: a.key ? `key:${a.key}` : a.id, label: `${a.code} ${a.name}` }));
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const save = () => { setBusy(true); run(toast, bizApi("PUT", "/ledger/posting", form), () => { load(); onChange?.(); }).catch(() => {}).finally(() => setBusy(false)); };
  const catchUp = () => { setBusy(true); run(toast, bizApi("POST", "/ledger/posting/catch-up", {}), () => { load(); onChange?.(); }).catch(() => {}).finally(() => setBusy(false)); };
  const posted = Object.entries(page.posted || {}).filter(([k]) => k !== "reversal").reduce((s, [, n]) => s + n, 0);
  return (
    <div className="pf-stack">
      <FxList>
        <FxRow icon="refresh-cw" title="Post to the books by themselves" sub={`${posted ? `${posted} entries posted so far. ` : ""}When off, nothing new goes into the books by itself. Entries already posted stay.`} aside={<Toggle checked={form.on} disabled={ro} label="Post to the books by themselves" onChange={(v) => set({ on: v })} />} />
        <FxRow icon="calendar-days" plain title="Start from" sub="Records dated before this day are left alone (type them in Journal if you need them)." aside={<Input type="date" aria-label="Start from" style={{ width: 170 }} value={form.from} disabled={ro} onChange={(e) => set({ from: e.target.value })} />} />
      </FxList>

      <div>
        <FxLabel>What posts</FxLabel>
        <FxList>{SOURCES.map((x) => (
          <FxRow key={x.id} icon={x.icon} plain title={x.title} sub={x.sub} aside={<Toggle checked={form.on && form.sources[x.id]} disabled={ro || !form.on} label={x.title} onChange={(v) => set({ sources: { ...form.sources, [x.id]: v } })} />}>
            {x.income && form.on && form.sources[x.id] && <span className="fx-extra"><span className="fx-sub">Sales go to</span><Select value={form.income[x.id]} disabled={ro} aria-label={`${x.title}: sales go to`} onChange={(v) => set({ income: { ...form.income, [x.id]: v } })} options={pick(["income", "liability"])} /></span>}
          </FxRow>
        ))}</FxList>
      </div>

      <div className="fx-cols">
        <section className="card pf-panel pf-pad">
          <div className="pf-stack">
            <div><b>Where money comes in</b><p className="fx-fine" style={{ marginTop: 2 }}>The account each way of paying goes into.</p></div>
            {Object.keys(METHOD_WORD).map((m) => (
              <Field key={m} label={METHOD_WORD[m]}><Select value={form.money[m] || "key:cash"} disabled={ro} onChange={(v) => set({ money: { ...form.money, [m]: v } })} options={pick(["asset"])} /></Field>
            ))}
          </div>
        </section>
        <div className="pf-stack">
          {form.sources.expenses && <section className="card pf-panel pf-pad">
            <div className="pf-stack">
              <div><b>Expense categories</b><p className="fx-fine" style={{ marginTop: 2 }}>The expense account each category posts to.</p></div>
              {page.categories.map((c) => (
                <Field key={c.id} label={c.name}><Select value={form.expense[c.id] || "key:exp_other"} disabled={ro} onChange={(v) => set({ expense: { ...form.expense, [c.id]: v } })} options={pick(["expense", "asset"])} /></Field>
              ))}
            </div>
          </section>}
          <section className="card pf-panel pf-pad">
            <div className="pf-stack">
              <div><b>VAT</b><p className="fx-fine" style={{ marginTop: 2 }}>Sales post VAT at 13% to <b>VAT collected on sales</b>, as shown on the invoice or bill. Nepal's VAT rate is fixed, so there is nothing to choose here.</p></div>
            </div>
          </section>
        </div>
      </div>

      {!ro && <FxList>
        <FxRow icon="history" plain title="Post earlier records" sub={`Posts every record of the switched-on kinds dated from ${form.from}. Records already in the books are not posted again.${dirty ? " Save your changes first." : ""}`}
          aside={<Button variant="outline" icon="refresh-cw" disabled={busy || dirty || !form.on} onClick={catchUp}>Post records</Button>} />
      </FxList>}
      {ro && <p className="fx-fine">Only owners and accountants change these rules.</p>}
      <SaveBar dirty={!ro && dirty} disabled={busy} onSave={save} onDiscard={() => setForm(page.rules)} />
    </div>
  );
}
