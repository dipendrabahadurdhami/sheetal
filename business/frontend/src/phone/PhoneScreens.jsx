// The areas of the phone app: Home, Messages (leads), Bookings, Listings and Me (staff self-service: attendance, leave, payslips, documents, notifications).
// Where it fits: PhoneApp.jsx shows one of these at a time. Each loads from the business API and shows plain words; the server checks every action.
// Rules: a person with no permission for an area never sees its tab; a failed load says so and offers "Try again".

import React, { useState } from "react";
import { Icon } from "@sheetal/shared/core/icons";
import { bizApi } from "../api.js";
import { useLoad } from "./useLoad.js";
import { can, leaveProblem, rs, statusWord, telHref } from "./phoneLogic.js";
import { disablePush, enablePush, pushKind } from "./push.js";

const Err = ({ error, reload }) => error ? <div className="ph-card"><p className="ph-err" role="alert">{error}</p><button className="ph-btn small" onClick={reload}>Try again</button></div> : null;
const Wait = ({ loading }) => loading ? <p className="ph-muted">Loading…</p> : null;
const Empty = ({ children }) => <p className="ph-empty">{children}</p>;
const today = () => new Date(Date.now() + 5.75 * 3600e3).toISOString().slice(0, 10);   // the Nepal day
const here = () => new Promise((ok) => { if (!navigator.geolocation) return ok({}); navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), () => ok({}), { timeout: 4000, maximumAge: 60000 }); });
const open = async (path, name) => {
  if (/SheetalApp\/android/i.test(navigator.userAgent || "")) throw new Error("The app cannot open files yet. Open sheetalproperty.com/business/m in your phone's browser to see this file.");
  const blob = await bizApi("GET", path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = name; a.target = "_blank"; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};

// ───────────── Home ─────────────
export function Home({ workspace, perms, go, user }) {
  const leads = useLoad(() => (can(perms, "crm.lead.read") ? bizApi("GET", "/leads?take=100").then((r) => r.data) : null), [workspace.id]);
  const books = useLoad(() => (can(perms, "hotel.booking.read") ? bizApi("GET", "/bookings").then((r) => r.data) : null), [workspace.id]);
  const me = useLoad(() => bizApi("GET", "/people/me").then((r) => r.data).catch(() => null), [workspace.id]);
  const t = today();
  const unread = (leads.data || []).filter((l) => l.unread).length;
  const arrivals = (books.data || []).filter((b) => b.from === t && b.status !== "cancelled").length;
  const inHouse = (books.data || []).filter((b) => b.status === "checked_in").length;
  const hour = new Date().getHours();
  return (
    <section>
      <h1 className="ph-h1">{hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}{user?.name ? `, ${user.name.split(" ")[0]}` : ""}</h1>
      {me.data && <CheckCard me={me.data} reload={me.reload} />}
      <div className="ph-grid">
        {can(perms, "crm.lead.read") && <button className="ph-tile" onClick={() => go("inbox")}><Icon name="message-square" /><b>{leads.loading ? "…" : unread}</b><span>New messages</span></button>}
        {can(perms, "hotel.booking.read") && <button className="ph-tile" onClick={() => go("bookings")}><Icon name="log-in" /><b>{books.loading ? "…" : arrivals}</b><span>Arriving today</span></button>}
        {can(perms, "hotel.booking.read") && <button className="ph-tile" onClick={() => go("bookings")}><Icon name="users" /><b>{books.loading ? "…" : inHouse}</b><span>In the hotel</span></button>}
        <button className="ph-tile" onClick={() => go("me")}><Icon name="clock" /><b>{me.data?.balances?.length ?? "–"}</b><span>My leave types</span></button>
      </div>
      <Err error={leads.error || books.error} reload={() => { leads.reload(); books.reload(); }} />
    </section>
  );
}

// ───────────── Messages ─────────────
export function Inbox({ workspace, perms }) {
  const { loading, data, error, reload } = useLoad(() => bizApi("GET", "/leads?take=100").then((r) => r.data), [workspace.id]);
  const [open_, setOpen] = useState(null);
  const lead = (data || []).find((l) => l.id === open_);
  if (lead) return <Thread lead={lead} canReply={can(perms, "crm.message.reply")} back={() => { setOpen(null); reload(); }} />;
  return (
    <section>
      <h1 className="ph-h1">Messages</h1>
      <Wait loading={loading} /><Err error={error} reload={reload} />
      {!loading && !error && !(data || []).length && <Empty>No messages yet. New enquiries from your listings will show here.</Empty>}
      {(data || []).map((l) => (
        <button key={l.id} className={`ph-row${l.unread ? " on" : ""}`} onClick={() => setOpen(l.id)}>
          <span className="ph-av">{(l.name || "?").slice(0, 1).toUpperCase()}</span>
          <span className="ph-row-main"><b>{l.name || "Someone"}</b><span>{l.last}</span><small>{l.listingTitle || l.kind} · {l.at}</small></span>
          {l.unread ? <i className="ph-pip" aria-label="New" /> : <Icon name="chevron-right" size={18} />}
        </button>
      ))}
    </section>
  );
}

function Thread({ lead, canReply, back }) {
  const [text, setText] = useState("");
  const [msgs, setMsgs] = useState(lead.msgs);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const send = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true); setErr("");
    try { await bizApi("POST", `/leads/${lead.id}/reply`, { text: text.trim() }); setMsgs([...msgs, ["out", text.trim(), "now"]]); setText(""); }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <section>
      <div className="ph-bar"><button className="ph-icon" onClick={back} aria-label="Back"><Icon name="chevron-left" size={22} /></button><h1 className="ph-h2">{lead.name || "Message"}</h1>
        {telHref(lead.phone) && <a className="ph-icon" href={telHref(lead.phone)} aria-label="Call"><Icon name="phone" size={20} /></a>}</div>
      {lead.listingTitle && <p className="ph-muted">About: {lead.listingTitle}</p>}
      <div className="ph-chat">{msgs.map(([dir, body, at], i) => <p key={i} className={`ph-bub ${dir === "out" ? "out" : "in"}`}>{body}<small>{at}</small></p>)}</div>
      {canReply ? (
        <form className="ph-reply" onSubmit={send}>
          <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a reply" aria-label="Reply" />
          <button className="ph-btn" disabled={busy || !text.trim()} aria-label="Send"><Icon name="send" size={18} /></button>
        </form>
      ) : <p className="ph-muted">Your role can read messages but not reply.</p>}
      {err && <p className="ph-err" role="alert">{err}</p>}
    </section>
  );
}

// ───────────── Bookings ─────────────
export function Bookings({ workspace }) {
  const { loading, data, error, reload } = useLoad(() => bizApi("GET", "/bookings").then((r) => r.data), [workspace.id]);
  const t = today();
  const live = (data || []).filter((b) => b.status !== "cancelled" && b.to >= t).sort((a, b) => a.from.localeCompare(b.from));
  const groups = [["In the hotel", live.filter((b) => b.status === "checked_in")], ["Arriving today", live.filter((b) => b.from === t && b.status !== "checked_in")], ["Coming up", live.filter((b) => b.from > t)]];
  return (
    <section>
      <h1 className="ph-h1">Bookings</h1>
      <Wait loading={loading} /><Err error={error} reload={reload} />
      {!loading && !error && !live.length && <Empty>No bookings coming up.</Empty>}
      {groups.map(([title, rows]) => rows.length > 0 && (
        <div key={title}><h2 className="ph-h3">{title} · {rows.length}</h2>
          {rows.map((b) => (
            <div key={b.id} className="ph-card">
              <div className="ph-line"><b>{b.guest}</b><span className="ph-chip">{statusWord(b.status)}</span></div>
              <p className="ph-muted">{b.from} → {b.to} · {b.nights} night{b.nights === 1 ? "" : "s"} · {b.room ? `Room ${b.room}` : b.type}</p>
              <p className="ph-muted">{b.adults + b.children} guest{b.adults + b.children === 1 ? "" : "s"}{b.bill?.due > 0 ? ` · Due ${rs(b.bill.due * 100)}` : ""}</p>
              {telHref(b.phone) && <a className="ph-btn small ghost" href={telHref(b.phone)}><Icon name="phone" size={16} /> Call guest</a>}
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

// ───────────── Listings ─────────────
export function Listings({ workspace }) {
  const { loading, data, error, reload } = useLoad(() => bizApi("GET", "/listings"), [workspace.id]);
  const [q, setQ] = useState("");
  const rows = (data?.data || []).filter((l) => !q || `${l.title} ${l.id}`.toLowerCase().includes(q.toLowerCase()));
  const counts = data?.meta?.counts || {};
  return (
    <section>
      <h1 className="ph-h1">Listings</h1>
      <p className="ph-muted">{counts.all ?? 0} in total · {counts.published ?? 0} live · {counts.in_review ?? 0} being checked</p>
      <input className="ph-search" type="search" placeholder="Search title or code" value={q} onChange={(e) => setQ(e.target.value)} />
      <Wait loading={loading} /><Err error={error} reload={reload} />
      {!loading && !error && !rows.length && <Empty>No listings found.</Empty>}
      {rows.map((l) => (
        <div key={l.id} className="ph-card">
          <div className="ph-line"><b>{l.title}</b><span className="ph-chip">{statusWord(l.status)}</span></div>
          <p className="ph-muted">{l.id} · {l.kind}{l.branch ? ` · ${l.branch}` : ""}{l.price ? ` · Rs. ${Number(l.price).toLocaleString("en-IN")}` : ""}</p>
        </div>
      ))}
      <p className="ph-muted">To add or edit a listing with photos, use the full panel on a computer.</p>
    </section>
  );
}

// ───────────── Me (staff self-service) ─────────────
const PAGES = [["attendance", "Check in and out", "clock"], ["leave", "My leave", "plane"], ["payslips", "My payslips", "wallet"], ["docs", "My documents", "file-text"], ["alerts", "Notifications", "bell"]];

export function Me({ workspace, user, onSignOut }) {
  const [page, setPage] = useState(null);
  if (page) {
    const P = { attendance: Attendance, leave: Leave, payslips: Payslips, docs: Documents, alerts: Alerts }[page];
    return <section><div className="ph-bar"><button className="ph-icon" onClick={() => setPage(null)} aria-label="Back"><Icon name="chevron-left" size={22} /></button><h1 className="ph-h2">{PAGES.find((p) => p[0] === page)[1]}</h1></div><P workspace={workspace} /></section>;
  }
  return (
    <section>
      <h1 className="ph-h1">{user?.name || "Me"}</h1>
      <p className="ph-muted">{user?.email} · {workspace.role?.name} at {workspace.name}</p>
      {PAGES.map(([id, label, icon]) => <button key={id} className="ph-row" onClick={() => setPage(id)}><span className="ph-av"><Icon name={icon} size={18} /></span><span className="ph-row-main"><b>{label}</b></span><Icon name="chevron-right" size={18} /></button>)}
      <button className="ph-btn ghost" onClick={onSignOut}><Icon name="log-out" size={18} /> Sign out</button>
    </section>
  );
}

function CheckCard({ me, reload }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const act = async (what) => {
    setBusy(true); setErr("");
    try { await bizApi("POST", `/people/${what}`, await here()); await reload(); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="ph-card ph-hero">
      {me.open ? <><b>You checked in at {me.open.inAt}{me.open.late ? " (late)" : ""}</b><p className="ph-muted">Tap when you finish work.</p><button className="ph-btn" disabled={busy} onClick={() => act("check-out")}><Icon name="log-out" size={18} /> Check out</button></>
        : <><b>{me.records.length ? "You are checked out" : "Not checked in today"}</b><p className="ph-muted">Work starts at {me.workStart}.</p><button className="ph-btn" disabled={busy} onClick={() => act("check-in")}><Icon name="log-in" size={18} /> Check in</button></>}
      {err && <p className="ph-err" role="alert">{err}</p>}
    </div>
  );
}

function Attendance({ workspace }) {
  const { loading, data, error, reload } = useLoad(() => bizApi("GET", "/people/me").then((r) => r.data), [workspace.id]);
  return <>
    <Wait loading={loading} /><Err error={error} reload={reload} />
    {data && <><CheckCard me={data} reload={reload} />
      <h2 className="ph-h3">Today · {data.today}</h2>
      {!data.records.length && <Empty>No check-ins yet today.</Empty>}
      {data.records.map((r) => <div key={r.id} className="ph-card"><div className="ph-line"><b>{r.inAt} → {r.outAt || "now"}</b>{r.late && <span className="ph-chip warn">Late</span>}</div></div>)}</>}
  </>;
}

function Leave({ workspace }) {
  const { loading, data, error, reload } = useLoad(() => bizApi("GET", "/people/me").then((r) => r.data), [workspace.id]);
  const [form, setForm] = useState({ typeId: "", from: today(), to: today(), halfDay: false, reason: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ ok: true, text: "" });
  const problem = leaveProblem(form);
  const submit = async (e) => {
    e.preventDefault();
    if (problem) return setMsg({ ok: false, text: problem });
    setBusy(true);
    try { await bizApi("POST", "/people/leave", { ...form, reason: form.reason || undefined }); setMsg({ ok: true, text: "Leave asked. You will be told when it is decided." }); setForm({ ...form, reason: "" }); await reload(); }
    catch (x) { setMsg({ ok: false, text: x.message }); } finally { setBusy(false); }
  };
  const cancel = async (id) => { try { await bizApi("POST", `/people/leave/${id}/cancel`); await reload(); } catch (x) { setMsg({ ok: false, text: x.message }); } };
  const name = (id) => data?.balances.find((b) => b.typeId === id)?.name || "Leave";
  return <>
    <Wait loading={loading} /><Err error={error} reload={reload} />
    {data && <>
      <div className="ph-grid">{data.balances.map((b) => <div key={b.typeId} className="ph-tile"><b>{b.perYear ? Math.max(0, b.perYear - b.used - b.pending) : "∞"}</b><span>{b.name} left{b.perYear ? ` of ${b.perYear}` : ""}</span></div>)}</div>
      <form className="ph-card ph-form" onSubmit={submit}>
        <h2 className="ph-h3">Ask for leave</h2>
        <label>Kind<select value={form.typeId} onChange={(e) => setForm({ ...form, typeId: e.target.value })}><option value="">Pick one</option>{data.balances.map((b) => <option key={b.typeId} value={b.typeId}>{b.name}{b.paid ? "" : " (unpaid)"}</option>)}</select></label>
        <div className="ph-two"><label>From<input type="date" value={form.from} min={today()} onChange={(e) => setForm({ ...form, from: e.target.value, to: form.to < e.target.value ? e.target.value : form.to })} /></label>
          <label>To<input type="date" value={form.to} min={form.from} onChange={(e) => setForm({ ...form, to: e.target.value })} /></label></div>
        <label className="ph-check"><input type="checkbox" checked={form.halfDay} onChange={(e) => setForm({ ...form, halfDay: e.target.checked })} /> Half day</label>
        <label>Reason (optional)<textarea rows={2} maxLength={300} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
        {msg.text && <p className={msg.ok ? "ph-ok" : "ph-err"} role="status">{msg.text}</p>}
        <button className="ph-btn" disabled={busy}>{busy ? "Sending…" : "Send request"}</button>
      </form>
      <h2 className="ph-h3">My requests</h2>
      {!data.leaves.length && <Empty>You have not asked for leave.</Empty>}
      {data.leaves.map((l) => <div key={l.id} className="ph-card"><div className="ph-line"><b>{name(l.typeId)} · {l.days} day{l.days === 1 ? "" : "s"}</b><span className={`ph-chip ${l.status}`}>{statusWord(l.status)}</span></div>
        <p className="ph-muted">{l.from}{l.to !== l.from ? ` → ${l.to}` : ""}{l.note ? ` · ${l.note}` : ""}</p>
        {l.status === "pending" && <button className="ph-btn small ghost" onClick={() => cancel(l.id)}>Cancel request</button>}</div>)}
    </>}
  </>;
}

function Payslips({ workspace }) {
  const { loading, data, error, reload } = useLoad(() => bizApi("GET", "/payroll/my").then((r) => r.data), [workspace.id]);
  const [err, setErr] = useState("");
  return <>
    <Wait loading={loading} /><Err error={error || err} reload={reload} />
    {!loading && !error && !(data || []).length && <Empty>No payslips yet. They appear here once your pay is approved.</Empty>}
    {(data || []).map((s) => (
      <div key={s.id} className="ph-card">
        <div className="ph-line"><b>{s.label}</b><span className="ph-chip">{s.status === "paid" ? "Paid" : "Approved"}</span></div>
        <p className="ph-big">{rs(s.net)}</p>
        <p className="ph-muted">Gross {rs(s.gross)} · Tax {rs(s.tds)} · SSF {rs(s.ssfEmployee)}</p>
        <button className="ph-btn small ghost" onClick={() => open(`/payroll/slips/${s.id}/pdf`, `payslip-${s.month}.pdf`).catch((x) => setErr(x.message))}><Icon name="file-text" size={16} /> Open payslip (PDF)</button>
      </div>
    ))}
  </>;
}

function Documents({ workspace }) {
  const { loading, data, error, reload } = useLoad(() => bizApi("GET", "/staff-docs/mine").then((r) => r.data), [workspace.id]);
  const [err, setErr] = useState("");
  return <>
    <Wait loading={loading} /><Err error={error || err} reload={reload} />
    {!loading && !error && !(data || []).length && <Empty>No documents shared with you yet.</Empty>}
    {(data || []).map((d) => (
      <div key={d.id} className="ph-card">
        <div className="ph-line"><b>{d.title}</b>{d.stage && d.stage !== "ok" && <span className="ph-chip warn">{String(d.stage).replace(/_/g, " ")}</span>}</div>
        <p className="ph-muted">{d.kindWord}{d.expiresOn ? ` · expires ${d.expiresOn}` : ""}</p>
        <button className="ph-btn small ghost" onClick={() => open(`/staff-docs/${d.id}/file`, `${d.title}.${d.fileType}`).catch((x) => setErr(x.message))}>Open</button>
      </div>
    ))}
  </>;
}

function Alerts() {
  const { loading, data, error, reload } = useLoad(() => bizApi("GET", "/push").then((r) => r.data), []);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const kind = pushKind();
  const flip = async () => { setBusy(true); const r = data.enabled ? await disablePush() : await enablePush(); setMsg(r.message); await reload(); setBusy(false); };
  return <>
    <Wait loading={loading} /><Err error={error} reload={reload} />
    {data && <div className="ph-card">
      <div className="ph-line"><b>Notifications on this {kind === "windows" ? "computer" : "phone"}</b><span className={`ph-chip ${data.enabled ? "approved" : ""}`}>{data.enabled ? "On" : "Off"}</span></div>
      <p className="ph-muted">New messages, bookings, leave decisions and payslips. Turning this off stops alerts only; the bell inside the app still fills.</p>
      <button className="ph-btn" disabled={busy} onClick={flip}>{busy ? "Please wait…" : data.enabled ? "Turn off" : "Turn on"}</button>
      {kind === null && <p className="ph-muted">This browser cannot show notifications. Use the Sheetal app.</p>}
      {msg && <p className="ph-ok" role="status">{msg}</p>}
    </div>}
  </>;
}
