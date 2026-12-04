// Channels -> Automatic replies (free: chat answers, thank-you email) and WhatsApp alerts (templates the business pays Meta for): which
// team numbers hear about what, and the messages customers get.

import React, { useEffect, useState } from "react";
import { Button, Field, Input, Panel, Textarea, ToggleRow, useToast } from "@sheetal/shared/core/ui";
import { bizApi } from "../api";

export function AutoReplyPanel({ tenant }) {
  const toast = useToast();
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { bizApi("GET", "/auto-reply").then((r) => setF(r.data)).catch(() => setF(null)); }, [tenant.id]);
  if (!f) return null; // not for this role
  const set = (patch) => setF((v) => ({ ...v, ...patch }));
  const rule = (i, patch) => set({ rules: f.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const save = () => {
    setBusy(true);
    bizApi("PUT", "/auto-reply", f).then((r) => toast(r.message)).catch((e) => toast(e.errors ? Object.values(e.errors).flat()[0] : e.message)).finally(() => setBusy(false));
  };
  return (
    <Panel title="Automatic replies" sub="Free. Answers a message the moment it arrives on a connected channel.">
      <div className="pf-pad pf-stack">
        <ToggleRow title="Reply automatically on chat" sub="WhatsApp may charge after its free monthly limit." checked={f.enabled} onChange={(v) => set({ enabled: v })} />
        {f.enabled && <>
          <Field label="Welcome message" hint="Sent to a new person's first message."><Textarea value={f.welcome} maxLength={900} onChange={(e) => set({ welcome: e.target.value })} placeholder="Namaste! Thank you for your message. Tell us what you are looking for." /></Field>
          {f.rules.map((r, i) => (
            <div key={i} className="pf-grid-2 tight">
              <Field label="If the message has (comma between)"><Input value={r.words} maxLength={200} onChange={(e) => rule(i, { words: e.target.value })} placeholder="price, rate, kati" /></Field>
              <Field label="Answer with"><Textarea value={r.reply} maxLength={900} onChange={(e) => rule(i, { reply: e.target.value })} /></Field>
              <div><Button size="sm" variant="ghost" onClick={() => set({ rules: f.rules.filter((_, j) => j !== i) })}>Remove</Button></div>
            </div>
          ))}
          {f.rules.length < 10 && <Button variant="outline" icon="plus" onClick={() => set({ rules: [...f.rules, { words: "", reply: "" }] })}>Add a keyword answer</Button>}
        </>}
        <ToggleRow title="Thank-you email for new enquiries" sub="When someone writes on the website and leaves an email." checked={f.thankYou} onChange={(v) => set({ thankYou: v })} />
        {f.thankYou && <Field label="Thank-you words" hint="Left empty, a short standard thank-you is sent."><Textarea value={f.thankYouText} maxLength={1500} onChange={(e) => set({ thankYouText: e.target.value })} /></Field>}
        <div><Button disabled={busy} onClick={save}>{busy ? "Saving…" : "Save replies"}</Button></div>
      </div>
    </Panel>
  );
}

const EVENTS = [["enquiry", "New enquiry"], ["visit", "Visit / meeting"], ["requirement", "Requirement"], ["payment", "Payment to check"], ["chat", "New chat message"]];
const COPY = [
  ["Team alert", "New alert: {{1}}. From: {{2}}. Please open Sheetal to check."],
  ["Visit booked", "Namaste {{1}}, your visit is booked for {{2}} (Nepal time). From {{3}}. Reply here to change it."],
  ["New enquiry", "Namaste {{1}}, thank you for contacting {{2}}. We will reply soon."],
];

export function WhatsAppAlerts({ tenant }) {
  const toast = useToast();
  const [f, setF] = useState(null);
  const [saved, setSaved] = useState([]);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    bizApi("GET", "/whatsapp-messages").then((r) => { setF(r.data); setSaved(r.data.numbers.map((n) => n.phone)); setConnected(r.meta.connected); }).catch((e) => setProblem(e.message));
  }, [tenant.id]);
  if (!f) return <p className="muted">{problem || "Loading…"}</p>;
  const set = (patch) => setF((v) => ({ ...v, ...patch }));
  const number = (i, patch) => set({ numbers: f.numbers.map((n, j) => (j === i ? { ...n, ...patch } : n)) });
  const flip = (i, id) => number(i, { events: f.numbers[i].events.includes(id) ? f.numbers[i].events.filter((x) => x !== id) : [...f.numbers[i].events, id] });
  const call = (p) => { setBusy(true); return p.then((r) => { toast(r.message); return true; }).catch((e) => toast(e.errors ? Object.values(e.errors).flat()[0] : e.message)).finally(() => setBusy(false)); };
  const save = () => {
    const numbers = f.numbers.map((n) => ({ ...n, phone: n.phone.trim() })).filter((n) => n.phone);
    call(bizApi("PUT", "/whatsapp-messages", { ...f, numbers })).then((ok) => { if (ok) { set({ numbers }); setSaved(numbers.map((n) => n.phone)); } });
  };
  const test = (phone) => window.confirm(`Send a test alert to ${phone}? Meta may charge for it.`) && call(bizApi("POST", "/whatsapp-messages/test", { phone }));
  const name = (key, label, hint, example) => <Field label={label} hint={hint}><Input value={f[key]} onChange={(e) => set({ [key]: e.target.value.trim() })} placeholder={example} /></Field>;
  return (
    <>
      {!connected && <p className="pf-hint">Connect your WhatsApp Business number under &quot;Connections&quot; first. Nothing is sent until then.</p>}
      <div className="pf-wa">
        <Panel title="Who gets alerts" sub="Add any number of phones and choose what each one is told.">
          <div className="pf-pad pf-stack">
            <ToggleRow title="Send alerts to my team on WhatsApp" sub="Meta charges your WhatsApp account for each message." checked={f.alerts} onChange={(v) => set({ alerts: v })} />
            {name("alertTemplate", "Alert template name", "The approved template in Meta with {{1}} = what happened, {{2}} = who.", "team_alert")}
            {f.numbers.map((n, i) => (
              <div key={i} className="pf-alertno">
                <div className="pf-grid-2 tight">
                  <Field label="Name"><Input value={n.name} maxLength={60} onChange={(e) => number(i, { name: e.target.value })} placeholder="e.g. Sales desk" /></Field>
                  <Field label="WhatsApp number"><Input className="input tnum" inputMode="tel" value={n.phone} maxLength={20} onChange={(e) => number(i, { phone: e.target.value })} placeholder="98XXXXXXXX" /></Field>
                </div>
                <div className="pf-alertno-events" role="group" aria-label={`What ${n.name || n.phone || "this number"} is told`}>
                  {EVENTS.map(([id, label]) => <button key={id} type="button" className={n.events.includes(id) ? "chip active" : "chip"} aria-pressed={n.events.includes(id)} onClick={() => flip(i, id)}>{label}</button>)}
                </div>
                <div className="pf-alertno-acts">
                  {!n.events.length && <span className="pf-hint">Nothing chosen: this number gets no alerts.</span>}
                  {connected && saved.includes(n.phone) && <Button size="sm" variant="outline" disabled={busy} onClick={() => test(n.phone)}>Send test</Button>}
                  <Button size="sm" variant="ghost" icon="trash-2" onClick={() => set({ numbers: f.numbers.filter((_, j) => j !== i) })}>Remove</Button>
                </div>
              </div>
            ))}
            <div><Button variant="outline" icon="plus" onClick={() => set({ numbers: [...f.numbers, { name: "", phone: "", events: EVENTS.map(([id]) => id) }] })}>Add a number</Button></div>
          </div>
        </Panel>
        <Panel title="Messages to customers" sub="Sent by themselves from your own WhatsApp number.">
          <div className="pf-pad pf-stack">
            <ToggleRow title="Tell the customer when a visit is booked" sub="With the day and time, when you book or move it." checked={f.autoVisit} onChange={(v) => set({ autoVisit: v })} />
            {name("visitTemplate", "Visit template name", "With {{1}} = name, {{2}} = day and time, {{3}} = your business.", "visit_booked")}
            <ToggleRow title="Greet every new website enquiry" sub="Once a day per number." checked={f.autoLead} onChange={(v) => set({ autoLead: v })} />
            {name("leadTemplate", "Enquiry template name", "With {{1}} = name, {{2}} = your business. Also used by “Send template” in the Inbox.", "thank_you_lead")}
            {name("lang", "Template language", "As chosen in Meta, e.g. en, en_US or ne.", "en")}
            <details className="pf-copy">
              <summary>Words to use when you make the templates in Meta</summary>
              {COPY.map(([title, text]) => <p key={title}><b>{title}</b><span>{text}</span></p>)}
            </details>
          </div>
        </Panel>
      </div>
      <div className="pf-wa-save"><Button disabled={busy} onClick={save}>{busy ? "Saving…" : "Save WhatsApp settings"}</Button></div>
    </>
  );
}
