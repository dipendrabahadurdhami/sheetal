// Payroll and payslips for the Business app: /business/payroll (managers and accountants) and /business/my-payslips (every staff member, own payslips only).
// Where it fits: BusinessApp.jsx shows Payroll to people with people.payroll.read; the server is apps/people/backend/payroll.*.
// How it works: Payroll has three page tabs (they sit in the side column under the open page): Payroll runs (summary tiles of the latest month and a list; a run opens in a side
// panel with its payslips and the next step: check, approve, mark paid, email, reopen); Staff pay (each person's basic pay, allowances, SSF and tax status); Rules (SSF percentages
// and the TDS slabs, kept editable because Nepal's rates change). A payslip opens as a clean sheet with the net pay on top, Download PDF and Print. Rows keep their text on top and
// their figure under it on a phone, so nothing scrolls sideways.
// Amounts come from the server in paisa and are shown in rupees. Rules: the server checks everything (roles, one business, a locked run); this page never works out pay, SSF or tax.

import React, { useEffect, useState } from "react";
import { Badge, Button, Drawer, Empty, Field, Input, Loading, PageHead, SaveBar, Select, Stat, Tabs, ToggleRow, useToast } from "@sheetal/ui/primitives";
import { FxLabel, FxLine, FxList, FxRow } from "@sheetal/ui/fx";
import { bizApi } from "@sheetal/sdk/client";
import { can } from "@sheetal/shared/core/rbac";

const rs = (paisa) => { const v = Number(paisa || 0) / 100; return `${v < 0 ? "−" : ""}Rs. ${Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`; };
const STATUS = { draft: ["neutral", "Draft"], approved: ["action", "Approved"], paid: ["done", "Paid"] };
const METHODS = ["bank", "cash", "fonepay", "esewa", "khalti", "cheque", "other"].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) }));
const today = () => new Date().toLocaleDateString("en-CA");
const lastMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toLocaleDateString("en-CA").slice(0, 7); };
const run = (toast, p, after) => p.then((r) => { if (r?.message) toast(r.message); after?.(r); return r; }).catch((e) => { toast(e.message); throw e; });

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

/** Opens the server's PDF of a payslip in a new tab (the file needs the sign-in token, so it is fetched, not linked). */
async function openPdf(id, toast) {
  try {
    const blob = await bizApi("GET", `/payroll/slips/${id}/pdf`);
    window.open(URL.createObjectURL(blob), "_blank", "noopener");
  } catch (e) { toast(e.message || "The PDF couldn't open."); }
}

/** One payslip as a sheet: the net pay first, then earnings and deductions. */
function PayslipSheet({ s }) {
  const keep = (list) => list.filter((r) => r.amount);
  const earn = keep([{ label: "Basic pay", amount: s.basic }, ...s.allowances.map((a) => ({ label: a.name, amount: a.amount })), { label: s.extraNote || "Extra pay", amount: s.extra }]);
  const ded = keep([{ label: `Unpaid days (${s.unpaidDays})`, amount: s.absenceDeduction }, { label: "SSF (employee share)", amount: s.ssfEmployee }, { label: "Income tax (TDS)", amount: s.tds }, { label: s.otherNote || "Other deduction", amount: s.otherDeduction }]);
  return (
    <div className="fx-sheet">
      <div className="fx-sheet-head">
        <span className="fx-sub">{s.business ? `${s.business} · ` : ""}{s.label}</span>
        <span className="fx-meter-big">{rs(s.net)} <small>net pay</small></span>
        <span className="fx-sub">{s.workingDays} working days · {s.paidDays} paid{s.unpaidDays ? ` · ${s.unpaidDays} unpaid` : ""}{s.presentDays != null ? ` · ${s.presentDays} days checked in` : ""}</span>
      </div>
      <div className="fx-sheet-lines">
        <h4>Earnings</h4>
        {earn.map((r, i) => <FxLine key={i} label={r.label} value={rs(r.amount)} />)}
        <FxLine label="Pay before deductions" value={rs(s.gross)} total />
        <h4>Deductions</h4>
        {ded.length ? ded.map((r, i) => <FxLine key={i} label={r.label} value={`− ${rs(r.amount)}`} />) : <FxLine label="None" value={rs(0)} />}
        <FxLine label="Net pay" value={rs(s.net)} total />
      </div>
      {s.ssfEmployer > 0 && <p className="fx-fine">The business also pays {rs(s.ssfEmployer)} into SSF for you (employer share). It is not taken from your pay.</p>}
    </div>
  );
}

function SlipDrawer({ id, onClose }) {
  const toast = useToast();
  const [s] = useGet(id ? `/payroll/slips/${id}` : null);
  return (
    <Drawer open={!!id} onClose={onClose} title={s ? `${s.name} · ${s.label}` : "Payslip"}
      footer={s && <><Button variant="outline" icon="printer" onClick={() => window.print()}>Print</Button><Button icon="download" onClick={() => openPdf(s.id, toast)}>Download PDF</Button></>}>
      {!s ? <Loading rows={6} /> : <PayslipSheet s={s} />}
    </Drawer>
  );
}

/** Every staff member's own payslips. */
export function MyPayslipsPage({ tenant }) {
  const [rows, , err] = useGet("/payroll/my", [tenant?.id]);
  const [open, setOpen] = useState(null);
  const latest = rows?.[0];
  return (
    <>
      <PageHead title="My payslips" sub="Your payslips from this business, once each month's payroll is approved." />
      {err ? <Empty icon="circle-alert" title="Your payslips couldn't open" sub={err} />
        : !rows ? <Loading rows={5} />
        : !rows.length ? <section className="card pf-panel"><Empty icon="receipt" title="No payslips yet" sub="They appear here when your employer approves the month's payroll." /></section>
        : <>
            <div className="pf-stats">
              <Stat label={`Latest · ${latest.label}`} value={rs(latest.net)} note={latest.status === "paid" ? `Paid ${latest.paidOn}` : "Approved, payment on its way"} noteIcon={latest.status === "paid" ? "circle-check" : "clock"} />
              <Stat label="Payslips kept" value={rows.length} note="Open one to print it or save it as a PDF" />
            </div>
            <FxLabel>All payslips</FxLabel>
            <FxList>{rows.map((r) => (
              <FxRow key={r.id} icon="receipt" title={r.label} onClick={() => setOpen(r.id)} sub={`${r.paidDays} of ${r.workingDays} days · Pay before deductions ${rs(r.gross)}`}
                aside={<><span className="fx-amount">{rs(r.net)}</span>{r.status === "paid" ? <Badge tone="done">Paid</Badge> : <Badge tone="action">Approved</Badge>}</>} />
            ))}</FxList>
          </>}
      <SlipDrawer id={open} onClose={() => setOpen(null)} />
    </>
  );
}

export function PayrollPage({ tenant, role }) {
  const [tab, setTab] = useState("runs");
  const canManage = can(role, "people.payroll.manage");
  return (
    <>
      <PageHead title="Payroll" sub="Pay set-up, monthly runs and payslips. Approved runs post to Accounting by themselves." />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "runs", label: "Payroll runs" }, { id: "staff", label: "Staff pay" }, { id: "rules", label: "Rules" }]} />
      {tab === "runs" ? <Runs canManage={canManage} tenant={tenant} /> : tab === "staff" ? <StaffPay canManage={canManage} tenant={tenant} /> : <Rules canManage={canManage} tenant={tenant} />}
    </>
  );
}

function Runs({ canManage, tenant }) {
  const toast = useToast();
  const [rows, reload, err] = useGet("/payroll/runs", [tenant?.id]);
  const [open, setOpen] = useState(null);
  const [form, setForm] = useState(null);
  if (err) return <Empty icon="circle-alert" title="Payroll couldn't open" sub={err} />;
  const latest = rows?.[0];
  return (
    <>
      {canManage && <div style={{ display: "flex", justifyContent: "flex-end" }}><Button icon="plus" onClick={() => setForm({ month: lastMonth() })}>New payroll run</Button></div>}
      {!rows ? <Loading rows={5} />
        : !rows.length ? <section className="card pf-panel"><Empty icon="wallet" title="No payroll runs yet" sub={canManage ? "Set each person's pay in Staff pay, then start a run for the month." : "Runs appear here once your employer starts one."}
            action={canManage ? <Button icon="plus" onClick={() => setForm({ month: lastMonth() })}>New payroll run</Button> : undefined} /></section>
        : <>
            <div className="pf-stats">
              <Stat label={`Net pay · ${latest.label}`} value={rs(latest.net)} note={STATUS[latest.status][1]} noteIcon={latest.status === "paid" ? "circle-check" : "clock"} />
              <Stat label="People paid" value={latest.people} note="On the latest run" />
              <Stat label="Income tax (TDS)" value={rs(latest.tds)} note="Owed to the tax office" />
              <Stat label="SSF (both shares)" value={rs(latest.ssf)} note="Owed to the Social Security Fund" />
            </div>
            <FxLabel right={`${rows.length} run${rows.length === 1 ? "" : "s"}`}>Runs</FxLabel>
            <FxList>{rows.map((r) => (
              <FxRow key={r.id} icon="calendar-days" title={r.label} onClick={() => setOpen(r.id)} sub={`${r.people} people · Pay before deductions ${rs(r.gross)}`}
                aside={<><span className="fx-amount">{rs(r.net)}</span><Badge tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Badge></>} />
            ))}</FxList>
          </>}
      <Drawer open={!!form} onClose={() => setForm(null)} title="New payroll run" sub="Works out every payslip from pay set-up, attendance and leave. You check it before it is approved."
        footer={form && <><Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button><Button onClick={() => run(toast, bizApi("POST", "/payroll/runs", { month: form.month }), (r) => { setForm(null); reload(); setOpen(r.data.id); }).catch(() => {})}>Start run</Button></>}>
        {form && <Field label="Month" hint="Pick the month the salaries are for."><Input type="month" value={form.month} onChange={(e) => setForm({ month: e.target.value })} /></Field>}
      </Drawer>
      <RunDrawer id={open} canManage={canManage} onClose={() => { setOpen(null); reload(); }} onChange={reload} />
    </>
  );
}

function RunDrawer({ id, canManage, onClose, onChange }) {
  const toast = useToast();
  const [r, reload] = useGet(id ? `/payroll/runs/${id}` : null);
  const [slip, setSlip] = useState(null);
  const [edit, setEdit] = useState(null);
  const [pay, setPay] = useState(null);
  const act = (path, body, method = "POST", after) => run(toast, bizApi(method, `/payroll/runs/${id}${path}`, body), (x) => { reload(); onChange?.(); after?.(x); }).catch(() => {});
  const draft = r?.status === "draft";
  return (
    <>
      <Drawer open={!!id} onClose={onClose} title={r ? `Payroll · ${r.label}` : "Payroll"} sub={r ? `${STATUS[r.status][1]} · ${r.people} people` : ""}
        footer={r && canManage && (draft
          ? <><Button variant="ghost" onClick={() => act("", undefined, "DELETE", onClose)}>Delete draft</Button><Button variant="outline" onClick={() => act("/refresh")}>Work out again</Button><Button onClick={() => act("/approve")}>Approve and post</Button></>
          : r.status === "approved"
            ? <><Button variant="ghost" onClick={() => act("/reopen")}>Reopen</Button><Button variant="outline" onClick={() => act("/email")}>Email payslips</Button><Button onClick={() => setPay({ paidOn: today(), method: "bank" })}>Mark as paid</Button></>
            : <Button variant="outline" onClick={() => act("/email")}>Email payslips</Button>)}>
        {!r ? <Loading rows={6} /> : (
          <div className="pf-stack">
            <div className="pf-stats" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
              <Stat label="Pay before deductions" value={rs(r.gross)} />
              <Stat label="Net pay to staff" value={rs(r.net)} />
              <Stat label="Income tax (TDS)" value={rs(r.tds)} />
              <Stat label="SSF (both shares)" value={rs(r.ssf)} />
            </div>
            {draft && <p className="fx-fine">This is a draft. Open a payslip to add extra pay or a deduction. Nothing is posted to Accounting until you approve.</p>}
            {r.status === "paid" && <p className="fx-fine">Paid on {r.paidOn} by {r.paidMethod}.</p>}
            <FxList>{r.slips.map((s) => (
              <FxRow key={s.id} name={s.name} title={s.name} onClick={() => (draft && canManage ? setEdit({ ...s, extra: String(s.extra / 100 || ""), otherDeduction: String(s.otherDeduction / 100 || "") }) : setSlip(s.id))}
                sub={`${s.paidDays} of ${s.workingDays} days · Pay ${rs(s.gross)}${s.emailedAt ? " · emailed" : ""}`}
                aside={<span className="fx-amount">{rs(s.net)}</span>} />
            ))}</FxList>
          </div>
        )}
      </Drawer>
      <Drawer open={!!edit} onClose={() => setEdit(null)} title={edit ? `Payslip · ${edit.name}` : ""} sub="Extra pay and deductions for this month only."
        footer={edit && <><Button variant="ghost" onClick={() => { setSlip(edit.id); setEdit(null); }}>View payslip</Button><Button onClick={() => run(toast, bizApi("PATCH", `/payroll/slips/${edit.id}`, { extra: Number(edit.extra) || 0, extraNote: edit.extraNote || null, otherDeduction: Number(edit.otherDeduction) || 0, otherNote: edit.otherNote || null }), () => { setEdit(null); reload(); onChange?.(); }).catch(() => {})}>Save</Button></>}>
        {edit && <div className="pf-stack">
          <p className="fx-fine">Pay {rs(edit.gross)} · SSF {rs(edit.ssfEmployee)} · TDS {rs(edit.tds)} · Net {rs(edit.net)}. Saving works them out again.</p>
          <div className="pf-grid-2 tight">
            <Field label="Extra pay (Rs.)" hint="A bonus or overtime."><Input className="input tnum" inputMode="decimal" value={edit.extra} onChange={(e) => setEdit({ ...edit, extra: e.target.value.replace(/[^\d.]/g, "") })} /></Field>
            <Field label="What for"><Input value={edit.extraNote || ""} placeholder="Dashain bonus" onChange={(e) => setEdit({ ...edit, extraNote: e.target.value })} /></Field>
            <Field label="Deduction (Rs.)" hint="An advance taken back, a fine."><Input className="input tnum" inputMode="decimal" value={edit.otherDeduction} onChange={(e) => setEdit({ ...edit, otherDeduction: e.target.value.replace(/[^\d.]/g, "") })} /></Field>
            <Field label="What for"><Input value={edit.otherNote || ""} placeholder="Advance taken back" onChange={(e) => setEdit({ ...edit, otherNote: e.target.value })} /></Field>
          </div>
        </div>}
      </Drawer>
      <Drawer open={!!pay} onClose={() => setPay(null)} title="Mark as paid" sub="When and how you paid the salaries. This posts the payout to Accounting."
        footer={pay && <><Button variant="ghost" onClick={() => setPay(null)}>Cancel</Button><Button onClick={() => act("/pay", pay, "POST", () => setPay(null))}>Mark as paid</Button></>}>
        {pay && <div className="pf-stack">
          <Field label="Paid on"><Input type="date" value={pay.paidOn} max={today()} onChange={(e) => setPay({ ...pay, paidOn: e.target.value })} /></Field>
          <Field label="Paid by"><Select value={pay.method} onChange={(v) => setPay({ ...pay, method: v })} options={METHODS} /></Field>
        </div>}
      </Drawer>
      <SlipDrawer id={slip} onClose={() => setSlip(null)} />
    </>
  );
}

function StaffPay({ canManage, tenant }) {
  const toast = useToast();
  const [rows, reload, err] = useGet("/payroll/staff", [tenant?.id]);
  const [form, setForm] = useState(null);
  const open = (p) => setForm({ userId: p.userId, name: p.name, basic: String((p.pay?.basic || 0) / 100 || ""), allowances: (p.pay?.allowances || []).map((a) => ({ name: a.name, amount: String(a.amount / 100) })), ssf: p.pay?.ssf ?? true, married: p.pay?.married ?? false, byAttendance: p.pay?.byAttendance ?? false, panNo: p.pay?.panNo || "", ssfNo: p.pay?.ssfNo || "", active: p.pay?.active ?? true });
  const save = () => run(toast, bizApi("PUT", `/payroll/staff/${form.userId}`, { basic: Number(form.basic) || 0, allowances: form.allowances.filter((a) => a.name.trim() && Number(a.amount)).map((a) => ({ name: a.name, amount: Number(a.amount) })), ssf: form.ssf, married: form.married, byAttendance: form.byAttendance, panNo: form.panNo || null, ssfNo: form.ssfNo || null, active: form.active }), () => { setForm(null); reload(); }).catch(() => {});
  if (err) return <Empty icon="circle-alert" title="Staff pay couldn't open" sub={err} />;
  const set = rows ? rows.filter((p) => p.pay).length : 0;
  return (
    <>
      {!rows ? <Loading rows={5} />
        : !rows.length ? <section className="card pf-panel"><Empty icon="users" title="No staff yet" sub="Invite your team in People → Team, then set their pay here." /></section>
        : <>
            <FxLabel right={`${set} of ${rows.length} have pay set`}>Staff</FxLabel>
            <FxList>{rows.map((p) => (
              <FxRow key={p.userId} name={p.name} title={p.name} onClick={canManage ? () => open(p) : undefined} sub={p.role}
                aside={p.pay ? <><span className="fx-amount">{rs(p.pay.basic)}</span><span className="fx-sub">a month</span>{p.pay.ssf && <Badge tone="neutral">SSF</Badge>}{!p.pay.active && <Badge tone="neutral">Off</Badge>}</>
                  : <Badge tone="action">Pay not set</Badge>} />
            ))}</FxList>
          </>}
      <Drawer open={!!form} onClose={() => setForm(null)} title={form ? `Pay · ${form.name}` : ""} sub="Used for every payroll run from now on."
        footer={form && <><Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button><Button disabled={!(Number(form.basic) > 0)} onClick={save}>Save pay</Button></>}>
        {form && <div className="pf-stack">
          <Field label="Basic pay a month (Rs.)"><Input className="input tnum" inputMode="decimal" value={form.basic} onChange={(e) => setForm({ ...form, basic: e.target.value.replace(/[^\d.]/g, "") })} /></Field>
          {form.allowances.map((a, i) => (
            <div key={i} className="pf-grid-2 tight">
              <Field label="Allowance"><Input value={a.name} placeholder="Food, transport…" onChange={(e) => setForm({ ...form, allowances: form.allowances.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} /></Field>
              <Field label="Rs. a month"><Input className="input tnum" inputMode="decimal" value={a.amount} onChange={(e) => setForm({ ...form, allowances: form.allowances.map((x, j) => (j === i ? { ...x, amount: e.target.value.replace(/[^\d.]/g, "") } : x)) })} /></Field>
            </div>
          ))}
          <Button variant="ghost" icon="plus" onClick={() => setForm({ ...form, allowances: [...form.allowances, { name: "", amount: "" }] })}>Add an allowance</Button>
          <ToggleRow title="In the Social Security Fund (SSF)" sub="Takes the employee share off the pay; the business pays the employer share." checked={form.ssf} onChange={(v) => setForm({ ...form, ssf: v })} />
          <ToggleRow title="Married (for income tax)" sub="Married people have a higher tax-free slab." checked={form.married} onChange={(v) => setForm({ ...form, married: v })} />
          <ToggleRow title="Take off days with no check-in" sub="Off: full pay except unpaid leave. On: every working day without a check-in or approved leave is unpaid." checked={form.byAttendance} onChange={(v) => setForm({ ...form, byAttendance: v })} />
          <div className="pf-grid-2 tight">
            <Field label="PAN number"><Input value={form.panNo} onChange={(e) => setForm({ ...form, panNo: e.target.value })} /></Field>
            <Field label="SSF number"><Input value={form.ssfNo} onChange={(e) => setForm({ ...form, ssfNo: e.target.value })} /></Field>
          </div>
          <ToggleRow title="Include in payroll" checked={form.active} onChange={(v) => setForm({ ...form, active: v })} />
        </div>}
      </Drawer>
    </>
  );
}

function Rules({ canManage, tenant }) {
  const toast = useToast();
  const [page, reload, err] = useGet("/payroll/rules", [tenant?.id]);
  const [form, setForm] = useState(null);
  useEffect(() => { if (page) setForm(page.rules); }, [page]);
  if (err) return <Empty icon="circle-alert" title="The rules couldn't open" sub={err} />;
  if (!page || !form) return <Loading rows={6} />;
  const dirty = JSON.stringify(form) !== JSON.stringify(page.rules);
  const num = (v) => Number(String(v).replace(/[^\d.]/g, "")) || 0;
  const slabs = (key, title, sub) => (
    <section className="card pf-panel pf-pad">
      <div className="pf-stack">
        <div><b>{title}</b><p className="fx-fine" style={{ marginTop: 2 }}>{sub}</p></div>
        {form[key].map((s, i) => (
          <div key={i} className="fx-slab">
            <Field label={s.upTo === null ? "Above the last limit" : "Yearly income up to (Rs.)"}>{s.upTo === null ? <Input value="No limit" disabled aria-label="No limit" /> : <Input className="input tnum" inputMode="numeric" disabled={!canManage} value={s.upTo} onChange={(e) => setForm({ ...form, [key]: form[key].map((x, j) => (j === i ? { ...x, upTo: num(e.target.value) } : x)) })} />}</Field>
            <Field label="Tax (%)"><Input className="input tnum" inputMode="decimal" disabled={!canManage} value={s.pct} onChange={(e) => setForm({ ...form, [key]: form[key].map((x, j) => (j === i ? { ...x, pct: num(e.target.value) } : x)) })} /></Field>
          </div>
        ))}
      </div>
    </section>
  );
  return (
    <div className="pf-stack">
      <div className="fx-cols">
        <section className="card pf-panel pf-pad">
          <div className="pf-stack">
            <div><b>Social Security Fund (SSF)</b><p className="fx-fine" style={{ marginTop: 2 }}>A percent of the basic pay earned.</p></div>
            <div className="pf-grid-2 tight">
              <Field label="Employee share (%)"><Input className="input tnum" inputMode="decimal" disabled={!canManage} value={form.ssfEmployeePct} onChange={(e) => setForm({ ...form, ssfEmployeePct: num(e.target.value) })} /></Field>
              <Field label="Employer share (%)"><Input className="input tnum" inputMode="decimal" disabled={!canManage} value={form.ssfEmployerPct} onChange={(e) => setForm({ ...form, ssfEmployerPct: num(e.target.value) })} /></Field>
            </div>
          </div>
        </section>
        <section className="card pf-panel pf-pad">
          <div className="pf-stack">
            <div><b>Income tax at source (TDS)</b><p className="fx-fine" style={{ marginTop: 2 }}>Worked out each month from the yearly slabs below.</p></div>
            <ToggleRow title="Take TDS off salaries" checked={form.tdsOn} disabled={!canManage} onChange={(v) => setForm({ ...form, tdsOn: v })} />
            <ToggleRow title="No 1% social security tax in SSF" sub="The first slab is not charged to people in the Social Security Fund." checked={form.firstSlabWaivedForSsf} disabled={!canManage} onChange={(v) => setForm({ ...form, firstSlabWaivedForSsf: v })} />
          </div>
        </section>
      </div>
      <div className="fx-cols">
        {slabs("single", "Tax slabs: single", "Yearly income up to each limit is taxed at that rate.")}
        {slabs("married", "Tax slabs: married", "Married people have a higher first limit.")}
      </div>
      <p className="fx-fine">These are Nepal's usual rates, set by the government each year. Check them with your accountant. A change applies to payslips worked out from now on.</p>
      {canManage && <div><Button variant="ghost" onClick={() => setForm(page.defaults)}>Put back Nepal's usual rates</Button></div>}
      <SaveBar dirty={canManage && dirty} onSave={() => run(toast, bizApi("PUT", "/payroll/rules", form), () => reload()).catch(() => {})} onDiscard={() => setForm(page.rules)} />
    </div>
  );
}
