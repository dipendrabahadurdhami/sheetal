// The Sheetal phone app (Android app and phone browsers): /business/m
// Where it fits: App.jsx shows this instead of the desktop panel for the path /business/m. The Android app opens it as its start page.
// How it works: signs in with the same Sheetal account (website API), picks the business (the last one used is remembered on this phone), and shows
// the "Areas" look as a phone: a top bar with the business and the bell, one area at a time, a bottom bar (Home, Messages, Bookings, Listings, Me).
// The tabs follow the person's role. Everything comes from the business API (the same one the desktop panel uses); nothing is stored but the sign-in.
// Rules: logo colours only; big tap targets; errors in plain words; the server decides what each person may do.

import React, { useEffect, useState } from "react";
import { Icon } from "@sheetal/shared/core/icons";
import { CodeInput } from "@sheetal/shared/components/CodeInput";
import { bizApi, setActiveTenant } from "../api.js";
import { keepSignIn, siteCall } from "../siteAuth.js";
import { ago, pickWorkspace, tabForLink, tabsFor } from "./phoneLogic.js";
import { forgetDevice, refreshPush } from "./push.js";
import { useLoad } from "./useLoad.js";
import { Bookings, Inbox, Listings, Me, Home } from "./PhoneScreens.jsx";
import "./phone.css";

const TENANT_KEY = "sheetal_phone_tenant";
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* storage off */ } };

function SignIn({ onDone }) {
  const [step, setStep] = useState("form");
  const [f, setF] = useState({ email: "", password: "" });
  const [ticket, setTicket] = useState(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const finish = (res) => { keepSignIn(res); onDone(); };
  const login = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      const r = await siteCall("POST", "/login", { email: f.email.trim().toLowerCase(), password: f.password });
      if (r.otp_required) { setTicket(r); setCode(""); setStep("code"); } else finish(r);
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  const verify = async (c = code) => {
    setBusy(true); setErr("");
    try { finish(await siteCall("POST", "/login/code", { ticket: ticket.ticket, code: c })); } catch (x) { setErr(x.message); setCode(""); } finally { setBusy(false); }
  };
  return (
    <main className="ph-signin">
      <img className="ph-logo" src="/business/brand/icon-192.png" alt="" width="72" height="72" />
      <h1>Sheetal</h1>
      <p className="ph-sub">Sign in to run your business from your phone.</p>
      {step === "form" ? (
        <form onSubmit={login} className="ph-form">
          <label>Email<input type="email" autoComplete="username" inputMode="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label>Password<input type="password" autoComplete="current-password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
          {err && <p className="ph-err" role="alert">{err}</p>}
          <button className="ph-btn" disabled={busy}>{busy ? "Please wait…" : "Sign in"}</button>
        </form>
      ) : (
        <div className="ph-form">
          <p>We sent a 6-digit code to your email. Type it here.</p>
          <CodeInput value={code} onChange={setCode} onComplete={verify} disabled={busy} />
          {err && <p className="ph-err" role="alert">{err}</p>}
          <button className="ph-btn" disabled={busy || code.length < 6} onClick={() => verify()}>{busy ? "Please wait…" : "Continue"}</button>
          <button className="ph-link" type="button" onClick={() => { setStep("form"); setErr(""); }}>Back</button>
        </div>
      )}
    </main>
  );
}

function Bell({ open, onClose, onGo }) {
  const { loading, data, error, reload } = useLoad(() => bizApi("GET", "/notifications"), []);
  const items = data?.data || [];
  const readAll = async () => { await bizApi("POST", "/notifications/read-all").catch(() => undefined); reload(); };
  const tap = async (n) => { if (!n.read) bizApi("POST", `/notifications/${n.id}/read`).catch(() => undefined); onGo(tabForLink(n.link)); };
  if (!open) return null;
  return (
    <div className="ph-sheet" role="dialog" aria-label="Notifications">
      <header className="ph-sheet-top">
        <button className="ph-icon" onClick={onClose} aria-label="Close"><Icon name="chevron-left" size={22} /></button>
        <h2>Notifications</h2>
        <button className="ph-link" onClick={readAll}>Mark all read</button>
      </header>
      <div className="ph-scroll">
        {loading && <p className="ph-muted">Loading…</p>}
        {error && <p className="ph-err">{error}</p>}
        {!loading && !error && !items.length && <p className="ph-empty">Nothing new. You are up to date.</p>}
        {items.map((n) => (
          <button key={n.id} className={`ph-note${n.read ? "" : " on"}`} onClick={() => tap(n)}>
            <b>{n.title}</b>{n.message && <span>{n.message}</span>}<small>{ago(n.at)}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

function Workspaces({ onSignOut }) {
  const ws = useLoad(() => bizApi("GET", "/workspaces"), []);
  const [bell, setBell] = useState(false);
  const [tab, setTab] = useState("home");
  const [tenantId, setTenantId] = useState(read(TENANT_KEY));
  const list = ws.data?.data?.workspaces || [];
  const current = pickWorkspace(list, tenantId);
  useEffect(() => { if (current) { setActiveTenant(current.id); write(TENANT_KEY, current.id); } }, [current?.id]);  
  useEffect(() => { if (current) refreshPush(); }, [current?.id]);  
  const unread = useLoad(() => (current ? bizApi("GET", "/notifications") : null), [current?.id, bell]);

  if (ws.loading) return <main className="ph-center"><p className="ph-muted">Loading…</p></main>;
  if (ws.error) return <main className="ph-center"><p className="ph-err">{ws.error}</p><button className="ph-btn" onClick={ws.reload}>Try again</button><button className="ph-link" onClick={onSignOut}>Sign out</button></main>;
  if (!current) return <main className="ph-center"><h2>No business yet</h2><p className="ph-muted">Open an invitation from your email, or add your business on a computer at sheetalproperty.com/business.</p><button className="ph-link" onClick={onSignOut}>Sign out</button></main>;

  const perms = current.role?.perms || [];
  const tabs = tabsFor(perms, current.type);
  const active = tabs.some((t) => t.id === tab) ? tab : "home";
  const screen = { workspace: current, perms, go: setTab, user: ws.data.data.user };
  const count = unread.data?.meta?.unread || 0;
  return (
    <div className="ph-app">
      <header className="ph-top">
        {list.length > 1 ? (
          <select aria-label="Business" value={current.id} onChange={(e) => { setTenantId(e.target.value); setTab("home"); }}>{list.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
        ) : <strong>{current.name}</strong>}
        <button className="ph-icon" onClick={() => setBell(true)} aria-label={`Notifications${count ? `, ${count} new` : ""}`}>
          <Icon name="bell" size={22} />{count > 0 && <i className="ph-dot">{count > 9 ? "9+" : count}</i>}
        </button>
      </header>
      <main className="ph-body" key={`${current.id}:${active}`}>
        {active === "home" && <Home {...screen} />}
        {active === "inbox" && <Inbox {...screen} />}
        {active === "bookings" && <Bookings {...screen} />}
        {active === "listings" && <Listings {...screen} />}
        {active === "me" && <Me {...screen} onSignOut={onSignOut} />}
      </main>
      <nav className="ph-tabs" aria-label="Areas">
        {tabs.map((t) => <button key={t.id} className={active === t.id ? "on" : ""} aria-current={active === t.id ? "page" : undefined} onClick={() => setTab(t.id)}><Icon name={t.icon} size={22} /><span>{t.label}</span></button>)}
      </nav>
      <Bell open={bell} onClose={() => setBell(false)} onGo={(t) => { setBell(false); if (t && tabs.some((x) => x.id === t)) setTab(t); }} />
    </div>
  );
}

export default function PhoneApp() {
  const [signedIn, setSignedIn] = useState(!!read("sheetal_token"));
  const out = async () => { await forgetDevice(); write("sheetal_token", null); write(TENANT_KEY, null); setSignedIn(false); };
  return <div className="ph-root">{signedIn ? <Workspaces onSignOut={out} /> : <SignIn onDone={() => setSignedIn(true)} />}</div>;
}
