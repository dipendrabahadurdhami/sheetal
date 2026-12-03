// Channels -> Automatic replies (free: chat answers, thank-you email) and Paid WhatsApp messages (templates the business pays Meta for).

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
        <Button disabled={busy} onClick={save}>{busy ? "Saving…" : "Save replies"}</Button>
      </div>
    </Panel>
  );
}

export function WhatsAppPaidPanel({ tenant }) {
  const toast = useToast();
  const [f, setF] = useState(null);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { bizApi("GET", "/whatsapp-messages").then((r) => { setF({ ...r.data, numbers: r.data.numbers.join("\n") }); setConnected(r.meta.connected); }).catch(() => setF(null)); }, [tenant.id]);
  if (!f) return null;
  const set = (patch) => setF((v) => ({ ...v, ...patch }));
  const body = () => ({ ...f, numbers: f.numbers.split(/[\n,]/).map((x) => x.trim()).filter(Boolean) });
  const call = (p) => { setBusy(true); p.then((r) => toast(r.message)).catch((e) => toast(e.errors ? Object.values(e.errors).flat()[0] : e.message)).finally(() => setBusy(false)); };
  return (
    <Panel title="Paid WhatsApp messages" sub="Meta charges your own WhatsApp account for each one. Sheetal takes nothing.">
      <div className="pf-pad pf-stack">
        {!connected && <p className="muted small" style={{ margin: 0 }}>Connect your WhatsApp Business number above first. Nothing is sent until then.</p>}
        <ToggleRow title="Payment alert on WhatsApp" sub="When a buyer sends a payment screenshot." checked={f.alerts} onChange={(v) => set({ alerts: v })} />
        {f.alerts && <>
          <Field label="Numbers (one per line, up to 6)"><Textarea rows={4} value={f.numbers} onChange={(e) => set({ numbers: e.target.value })} placeholder="98XXXXXXXX" /></Field>
          <Field label="Alert template name" hint="Approved in Meta, with {{1}} = what was paid and {{2}} = who paid."><Input value={f.alertTemplate} onChange={(e) => set({ alertTemplate: e.target.value.trim() })} placeholder="payment_alert" /></Field>
        </>}
        <Field label="Lead message template name" hint="Approved in Meta, with {{1}} = the person's name and {{2}} = your business name. Used by “Send template” in the Inbox."><Input value={f.leadTemplate} onChange={(e) => set({ leadTemplate: e.target.value.trim() })} placeholder="thank_you_lead" /></Field>
        <ToggleRow title="Send it to every new website enquiry" sub="Once a day per number. Each one is charged." checked={f.autoLead} onChange={(v) => set({ autoLead: v })} />
        <Field label="Template language" hint="The language you chose in Meta, e.g. en, en_US or ne."><Input value={f.lang} onChange={(e) => set({ lang: e.target.value.trim() })} /></Field>
        <div className="row-wrap" style={{ gap: 8 }}>
          <Button disabled={busy} onClick={() => call(bizApi("PUT", "/whatsapp-messages", body()))}>Save</Button>
          {f.alerts && connected && <Button variant="outline" disabled={busy} onClick={() => window.confirm("Send a test alert to the saved numbers? Meta may charge for it.") && call(bizApi("POST", "/whatsapp-messages/test"))}>Send a test alert</Button>}
        </div>
      </div>
    </Panel>
  );
}
