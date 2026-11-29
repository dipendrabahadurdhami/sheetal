// Webmail at sheetalproperty.com/mail: open one Sheetal mailbox with its own password (set by an owner in Business -> Settings -> Domain and email),
// without a Sheetal account and without a sign-in code. This is where codes and reset links sent to Sheetal mailboxes are read.
// Where it fits: App.jsx's Gate shows it for /mail; nginx serves this app there. The mail screens are the business Email page's (MailApp),
// talking to /webmail/... on the business API instead of /mail/....
// How it works: POST /webmail/login (with the Cloudflare check) gives a token kept in this browser (12 hours from the last use);
// every call sends it in "x-webmail". Signing out ends it on the server too.

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Field, Input } from "@sheetal/shared/core/ui";
import { Icon } from "@sheetal/shared/core/icons";
import { robotToken } from "@sheetal/shared/core/robot";
import { MailApi, MailApp } from "@sheetal/app-workspace/frontend";
import { SITE_API } from "../siteAuth";
import { Domains, DomainsApi } from "./Domains";

const BASE = (import.meta.env.VITE_BUSINESS_API_URL || "").replace(/\/+$/, "");
const KEY = "sheetal_webmail";
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; } };
const keep = (v) => { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* storage off */ } };

class WebmailError extends Error { constructor(status, message) { super(message); this.status = status; } }

/** One call to the webmail API: "/mail/..." paths (as the mail screens write them) go to "/webmail/...". */
async function call(token, method, path, body, extra = {}) {
  const url = `${BASE}${path.replace(/^\/mail(?=\/|$|\?)/, "/webmail")}`;
  const headers = { Accept: "application/json", ...extra };
  if (token) headers["x-webmail"] = token;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res;
  try { res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw new WebmailError(0, "Can't reach the server. Check your connection and try again."); }
  if ((res.headers.get("content-type") || "").includes("application/json")) {
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new WebmailError(res.status, json?.message || "Something went wrong.");
    return json;
  }
  if (!res.ok) throw new WebmailError(res.status, "Something went wrong.");
  return res.blob();
}

export function Webmail() {
  const [who, setWho] = useState(read);
  const [ov, setOv] = useState(null);
  const [err, setErr] = useState(null);
  const signOut = useCallback(() => { const t = who?.token; keep(null); setWho(null); setOv(null); if (t) call(t, "POST", "/webmail/logout").catch(() => {}); }, [who]);
  const api = useCallback((method, path, body) => call(who?.token, method, path, body).catch((e) => {
    if (e.status === 401) { keep(null); setWho(null); setOv(null); }
    throw e;
  }), [who]);
  const load = useCallback(() => api("GET", "/mail").then((r) => { setOv(r.data); setErr(null); }).catch(setErr), [api]);
  useEffect(() => { document.title = "Sheetal Mail"; if (who) load(); }, [who, load]);
  const [view, setView] = useState("mail");
  // Manage mail (mail admins): the business panel's "Domain and email" page, its calls sent to /webmail/admin/...
  const adminApi = useMemo(() => ({
    webmail: true,
    api: async (method, path, body) => {
      if (path === "/mail/team") return { data: [] };
      const pw = path.match(/^\/mail\/mailboxes\/([^/]+)\/webmail$/);
      const to = path === "/mail" ? "/webmail/admin/mailboxes" : pw ? `/webmail/admin/mailboxes/${pw[1]}/password` : path.replace(/^\/mail\//, "/webmail/admin/");
      const r = await api(method, to, body);
      if (path === "/mail" && method === "GET") r.data = { ...r.data, paid: true, canManage: true, mailboxes: r.data.mailboxes.map((m) => ({ ...m, userId: null, accessUserIds: [] })) };
      return r;
    },
  }), [api]);

  if (!who) return <SignIn onIn={(v) => { keep(v); setWho(v); }} />;
  return (
    <div className="wm-page">
      <header className="wm-top">
        <a href="/mail" className="wm-brand"><img src="/brand/logo-mark.png" alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} /><b>Sheetal Mail</b></a>
        <span className="wm-who"><Icon name="mail" size={15} /><span>{who.address}</span></span>
        {ov?.webAdmin && <Button size="sm" variant={view === "admin" ? "primary" : "outline"} icon={view === "admin" ? "inbox" : "settings"} onClick={() => setView(view === "admin" ? "mail" : "admin")}>{view === "admin" ? "Back to mail" : "Manage mail"}</Button>}
        <Button size="sm" variant="outline" icon="log-out" onClick={signOut}>Sign out</Button>
      </header>
      <main className="wm-main">
        {err ? <div className="card pf-panel pf-pad"><b>Mail couldn't load.</b> <span className="muted">{err.message}</span> <Button size="sm" variant="outline" onClick={load}>Try again</Button></div>
          : !ov ? <div className="sk" style={{ height: 520, borderRadius: "var(--r)" }} />
          : view === "admin" && ov.webAdmin ? <DomainsApi.Provider value={adminApi}><Domains /></DomainsApi.Provider>
          : <MailApi.Provider value={api}><MailApp ov={ov} reload={load} /></MailApi.Provider>}
      </main>
    </div>
  );
}

function SignIn({ onIn }) {
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    if (!address.trim() || !password) return setErr("Enter the mailbox address and its password.");
    setBusy(true); setErr("");
    try {
      const captcha = await robotToken(SITE_API);
      const r = await call(null, "POST", "/webmail/login", { address: address.trim(), password }, captcha ? { "x-captcha": captcha } : {});
      onIn({ token: r.data.token, address: r.data.address, name: r.data.name });
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="wm-login">
      <form className="card wm-login-card" onSubmit={submit} noValidate>
        <div className="wm-login-head">
          <span className="wm-login-icon"><Icon name="mail" size={26} /></span>
          <h1>Sheetal Mail</h1>
          <p className="muted">Open your @sheetalproperty.com mailbox</p>
        </div>
        <Field label="Email address"><Input type="email" autoComplete="username" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="name@sheetalproperty.com" autoFocus /></Field>
        <Field label="Mailbox password">
          <div className="row" style={{ gap: 6 }}>
            <Input type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <Button type="button" variant="outline" size="sm" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</Button>
          </div>
        </Field>
        {err && <p className="wm-err" role="alert"><Icon name="circle-alert" size={15} />{err}</p>}
        <Button type="submit" block disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
        <p className="small muted wm-hint">The mailbox password is set by the business owner in <b>Business → Settings → Domain and email → Webmail</b>. It is not your Sheetal account password.</p>
      </form>
    </div>
  );
}
