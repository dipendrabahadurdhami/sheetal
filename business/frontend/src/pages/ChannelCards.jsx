// Channels -> Connections: one card each for WhatsApp, Facebook and Instagram, with what is connected, "Continue with Facebook" where
// Meta allows it, and the details typed by hand with short steps.
// Where it fits: LiveGrowth.jsx (the Channels page). The server routes are /channels and /channels/facebook/*.
// Rules: the access token is typed by the business and never shown again.

import React, { useEffect, useState } from "react";
import { Badge, Button, Field, Input, Panel, useToast } from "@sheetal/shared/core/ui";
import { bizApi } from "../api";

// "Continue with Facebook": sign in at Facebook, come back with a one-time code, pick the page. The code is read once per visit.
let fbReturn = (() => {
  if (typeof window === "undefined") return null;
  const q = new URLSearchParams(window.location.search);
  return q.get("state") && (q.get("code") || q.get("error")) ? { code: q.get("code"), state: q.get("state") } : null;
})();

const CARDS = [
  {
    kind: "whatsapp", title: "WhatsApp", id: "Phone number ID",
    steps: ["Open your app at developers.facebook.com, then WhatsApp → API setup.", "Copy the Phone number ID and the WhatsApp Business account ID.", "Make a permanent token (Business settings → System users) and paste it."],
  },
  {
    kind: "messenger", title: "Facebook page", id: "Page ID", facebook: "Continue with Facebook",
    steps: ["Copy your Page ID (your page → About → Page transparency).", "In your app at developers.facebook.com, add Messenger and make a page access token.", "Under Messenger → Webhooks, add this page so its messages arrive."],
  },
  {
    kind: "instagram", title: "Instagram", id: "Instagram account ID", facebook: "Continue with Instagram",
    steps: ["Use a professional Instagram account linked to your Facebook page.", "In your app at developers.facebook.com, add Instagram and copy the account ID and token.", "Under Webhooks, turn on Instagram messages so they arrive."],
  },
];
const EMPTY = { name: "", externalId: "", accessToken: "", accountId: "" };

function Manual({ card, onConnected }) {
  const toast = useToast();
  const [c, setC] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const whatsapp = card.kind === "whatsapp";
  const ready = c.name && c.externalId && c.accessToken.length >= 20 && (!whatsapp || c.accountId);
  const connect = () => {
    setBusy(true);
    bizApi("POST", "/channels", { kind: card.kind, ...c }).then((r) => { toast(r.message); setC(EMPTY); onConnected(); })
      .catch((e) => toast(e.errors ? Object.values(e.errors).flat()[0] : e.message)).finally(() => setBusy(false));
  };
  return (
    <details className="pf-copy">
      <summary>Enter the details yourself</summary>
      <div className="pf-stack">
        <ol className="pf-steps">{card.steps.map((s) => <li key={s}>{s}</li>)}</ol>
        <Field label="Name"><Input value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} placeholder="e.g. Front desk" /></Field>
        <Field label={card.id}><Input inputMode="numeric" value={c.externalId} onChange={(e) => setC({ ...c, externalId: e.target.value.replace(/\D/g, "") })} /></Field>
        {whatsapp && <Field label="WhatsApp Business account ID" hint="Without it, messages to your number don't arrive."><Input inputMode="numeric" value={c.accountId} onChange={(e) => setC({ ...c, accountId: e.target.value.replace(/\D/g, "") })} /></Field>}
        <Field label="Access token" hint="Stored locked and never shown again."><Input type="password" autoComplete="new-password" value={c.accessToken} onChange={(e) => setC({ ...c, accessToken: e.target.value })} /></Field>
        <div><Button disabled={!ready || busy} onClick={connect}>{busy ? "Connecting…" : "Connect"}</Button></div>
      </div>
    </details>
  );
}

export function ChannelCards({ tenant, channels, reload }) {
  const toast = useToast();
  const [facebook, setFacebook] = useState(false);
  const [found, setFound] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => { bizApi("GET", "/channels/facebook").then((r) => setFacebook(!!r.data?.enabled)).catch(() => setFacebook(false)); }, [tenant.id]);
  useEffect(() => {
    if (!facebook || !fbReturn) return;
    const back = fbReturn; fbReturn = null;
    window.history.replaceState({}, "", window.location.pathname);
    if (!back.code) { setProblem("Facebook sign-in was cancelled."); return; }
    setBusy(true);
    bizApi("POST", "/channels/facebook/pages", back).then((r) => setFound(r.data)).catch((e) => setProblem(e.message)).finally(() => setBusy(false));
  }, [facebook]);
  const start = (channel) => { setBusy(true); setProblem(""); bizApi("POST", "/channels/facebook/start", { channel }).then((r) => { window.location.href = r.data.url; }).catch((e) => { toast(e.message); setBusy(false); }); };
  const connect = (p) => { setBusy(true); bizApi("POST", "/channels/facebook/connect", { ticket: found.ticket, pageId: p.id }).then((r) => { toast(r.message); setFound(null); reload(); }).catch((e) => toast(e.message)).finally(() => setBusy(false)); };
  const disconnect = (a) => window.confirm(`Disconnect ${a.name}?`) && bizApi("POST", `/channels/${a.id}/disconnect`).then((r) => { toast(r.message); reload(); }).catch((e) => toast(e.message));

  return (
    <>
      {problem && <p className="error" role="alert">{problem}</p>}
      {found && <Panel title="Choose what to connect">
        <div className="pf-pad pf-stack">
          <ul className="pf-list">{found.pages.map((p) => (
            <li key={p.id}><span style={{ flex: 1 }}>{p.name}</span><Button size="sm" variant={p.connected ? "outline" : "primary"} disabled={busy} onClick={() => connect(p)}>{p.connected ? "Connect again" : "Connect"}</Button></li>
          ))}</ul>
          <div><Button size="sm" variant="ghost" onClick={() => setFound(null)}>Cancel</Button></div>
        </div>
      </Panel>}
      <div className="pf-chcards">
        {CARDS.map((card) => {
          const mine = (channels || []).filter((a) => a.kind === card.kind);
          return (
            <Panel key={card.kind} title={card.title}>
              <div className="pf-pad pf-stack">
                {mine.length === 0 && <p className="pf-hint">{channels ? "Not connected yet." : "Loading…"}</p>}
                {mine.map((a) => (
                  <div key={a.id} className="pf-chacct">
                    <span className="pf-two"><b>{a.name}</b><small className="tnum">{a.externalId}</small></span>
                    <Badge tone={a.active ? "done" : "neutral"}>{a.active ? "Connected" : "Off"}</Badge>
                    {a.active && <Button size="sm" variant="ghost" onClick={() => disconnect(a)}>Disconnect</Button>}
                  </div>
                ))}
                {card.facebook && facebook && channels && !mine.some((a) => a.active) && <div><Button icon="message-circle" disabled={busy} onClick={() => start(card.kind)}>{busy ? "Please wait…" : card.facebook}</Button></div>}
                <Manual card={card} onConnected={reload} />
              </div>
            </Panel>
          );
        })}
      </div>
    </>
  );
}
