// Channels -> Automatic replies: welcome and keyword answers on chat, and the thank-you email for new enquiries.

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
