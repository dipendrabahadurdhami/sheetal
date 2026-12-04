// Requirements: what buyers asked this business for, who says they have a property, payment screenshots, and the form's settings.
// How it works: GET /requirements gives the list and settings; "Form and payment" edits the questions the website's step-by-step form
// asks, the business's own extra questions, the fee and QR, and who is told about payments.
// "Find match" shows the listings that fit a requirement (GET /requirements/:id/matches), with a ready WhatsApp message to the buyer.
// Rules: people who handle leads see requirements; only owners and managers check payments or change the form.

import React, { useEffect, useState } from "react";
import { fdatetime, rsShort } from "@sheetal/shared/core/format";
import { Icon } from "@sheetal/shared/core/icons";
import { Badge, Button, Empty, Field, Input, Loading, Modal, PageHead, Panel, Select, Textarea, ToggleRow, useToast } from "@sheetal/shared/core/ui";
import { bizApi } from "../api";

const QUESTION_NAMES = { areas: "Areas", budget: "Budget", when: "When they need it", bedrooms: "Bedrooms", road: "Road access", parking: "Parking", facilities: "Must have (water, parking…)", notes: "Anything else (free text)", email: "Email", contactBy: "Best way to reach them" };
const TYPES = [["short", "Short answer"], ["long", "Long answer"], ["single", "Pick one"], ["multi", "Pick many"], ["number", "Number"], ["money", "Amount (Rs.)"], ["date", "Date"]];
const rs = (n) => `Rs. ${Number(n).toLocaleString("en-IN")}`;
const DETAIL_NAMES = { tenant_option: "Wants to", property_type: "Property", location: "Areas", min_budget: "Budget from", max_budget: "Budget up to", bedrooms: "Bedrooms", vehicles: "Parking", facilities: "Must have" };

const MONEY = ["min_budget", "max_budget"];
/** What was asked, as short labelled facts. */
const facts = (l) => Object.entries(DETAIL_NAMES).filter(([k]) => l.details?.[k]?.length)
  .map(([k, n]) => [n, [l.details[k]].flat().map((v) => (MONEY.includes(k) && Number(v) > 0 ? rsShort(v) : v)).join(", ")])
  .concat((l.details?.extra || []).map((a) => [a.label, a.text]));
/** A WhatsApp chat with this number (a Nepali mobile number gets its country code). */
const wa = (phone, text) => { const d = String(phone || "").replace(/\D/g, ""); return `https://wa.me/${d.length === 10 && d.startsWith("9") ? `977${d}` : d}?text=${encodeURIComponent(text)}`; };

function Matches({ req, tenant, onClose }) {
  const [res, setRes] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => { bizApi("GET", `/requirements/${req.id}/matches`).then((r) => setRes(r.data)).catch((e) => setError(e.message)); }, [req.id]);
  const card = (m) => (
    <li key={m.id} className="pf-match">
      <div className="pf-match-text">
        <b>{m.title}</b>
        <small className="tnum">{[m.code, m.place, m.bedrooms ? `${m.bedrooms} bed` : "", m.business].filter(Boolean).join(" · ")}</small>
        <span className="row-wrap" style={{ gap: 6 }}>
          <Badge tone={m.public ? "done" : "action"}>{m.public ? "Public" : "Private"}</Badge>
          {m.fits.map((x) => <Badge key={x} tone="done">{x}</Badge>)}
          {m.misses.map((x) => <Badge key={x} tone="neutral">{x}</Badge>)}
        </span>
      </div>
      <div className="pf-match-side">
        <b className="tnum">{m.price != null ? `${rsShort(m.price)}${m.purpose === "rent" ? " / month" : ""}` : "No price"}</b>
        <span className="row-wrap" style={{ gap: 6 }}>
          {m.url && <a className="btn btn-outline btn-sm" href={m.url} target="_blank" rel="noreferrer">View</a>}
          {m.url && req.phone && <a className="btn btn-outline btn-sm" href={wa(req.phone, `Namaste ${req.name}, this may suit you: ${m.title} ${m.url} — ${tenant.name}`)} target="_blank" rel="noreferrer"><Icon name="message-circle" size={15} />Send</a>}
        </span>
      </div>
    </li>
  );
  const group = (title, rows) => rows.length > 0 && <section><h3 className="pf-subhead">{title} ({rows.length})</h3><ul className="pf-matches">{rows.map(card)}</ul></section>;
  return (
    <Modal open wide onClose={onClose} title={`Matches for ${req.name} · ${req.code}`}>
      <p className="pf-hint">{facts(req).map(([n, v]) => `${n}: ${v}`).join(" · ")}</p>
      {error ? <p className="pf-hint">{error}</p> : !res ? <Loading /> : !res.mine.length && !res.others.length
        ? <Empty icon="search" title="Nothing matches yet">No listing has this kind of property for that deal and budget.</Empty>
        : <>{group("Your listings", res.mine)}{group("Other public listings on Sheetal", res.others)}</>}
    </Modal>
  );
}

export function LiveRequirements({ tenant }) {
  const toast = useToast();
  const [res, setRes] = useState(null);
  const [tick, setTick] = useState(0);
  const [tab, setTab] = useState("list");
  const [matching, setMatching] = useState(null);
  useEffect(() => { bizApi("GET", "/requirements").then(setRes).catch((e) => { toast(e.message); setRes({ data: [], meta: null }); }); }, [tenant.id, tick]);
  if (!res) return <Loading />;
  const { data, meta } = res;
  const reload = () => setTick((n) => n + 1);
  const act = (l, body) => bizApi("PATCH", `/requirements/${l.id}`, body).then((r) => { toast(r.message); reload(); }).catch((e) => toast(e.message));
  const proof = (l) => bizApi("GET", `/requirements/${l.id}/proof`).then((b) => window.open(URL.createObjectURL(b), "_blank", "noopener")).catch((e) => toast(e.message));
  const reject = (l) => { const note = window.prompt("Why is the payment not accepted? The buyer gets this by email."); if (note?.trim()) act(l, { fee: "rejected", note: note.trim() }); };
  return (
    <>
      <PageHead title="Requirements" sub="What buyers asked you for, and who says they have it." />
      {meta?.canManage && <div className="seg" style={{ alignSelf: "flex-start", marginBottom: 12 }}><button className={tab === "list" ? "on" : ""} onClick={() => setTab("list")}>Requests</button><button className={tab === "form" ? "on" : ""} onClick={() => setTab("form")}>Form and payment</button></div>}
      {tab === "form" && meta ? <FormSettings meta={meta} onSaved={reload} /> : !data.length ? (
        <Panel><Empty icon="file-text" title="No requirements yet">{meta?.settings.enabled ? "They appear here when someone sends your form." : "Switch your requirement form on under Form and payment."}</Empty></Panel>
      ) : (
        <div className="pf-needs">
          {data.map((l) => (
            <article key={l.id} className="card pf-need">
              <header>
                <div className="pf-need-who"><b>{l.name}</b><small className="tnum">{l.code} · {fdatetime(l.createdAt)}</small><small className="tnum">{[l.phone, l.email].filter(Boolean).join(" · ")}</small></div>
                <span className="pf-need-badges">
                  {l.feeStatus === "pending" && <Badge tone="action">{rs(l.feeAmount)} to check</Badge>}
                  {l.feeStatus === "confirmed" && <Badge tone="done">Paid {rs(l.feeAmount)}</Badge>}
                  {l.feeStatus === "rejected" && <Badge tone="neutral">Payment rejected</Badge>}
                  <Badge tone={l.public ? "done" : "neutral"}>{l.public ? "Listed publicly" : "Not listed"}</Badge>
                </span>
              </header>
              <dl className="pf-need-facts">{facts(l).map(([n, v], i) => <div key={i}><dt>{n}</dt><dd>{v}</dd></div>)}</dl>
              {l.message && <p className="small muted pf-need-note">{l.message}</p>}
              {l.offers.length > 0 && <div><b className="small">Say they have it ({l.offers.length})</b>
                <ul className="pf-list">{l.offers.map((o) => <li key={o.id}><div><b>{o.name || "Someone"}{o.phone ? ` · ${o.phone}` : ""}</b><span className="small muted">{[o.listing ? `${o.listing.title} (${o.listing.code})` : "", o.message].filter(Boolean).join(" · ")}</span></div>{o.phone && <a className="btn btn-outline btn-sm" href={`tel:${o.phone}`}>Call</a>}</li>)}</ul></div>}
              <footer>
                <Button size="sm" icon="search" onClick={() => setMatching(l)}>Find match</Button>
                {l.phone && <a className="btn btn-outline btn-sm" href={`tel:${l.phone}`}><Icon name="phone" size={15} />Call</a>}
                {l.phone && <a className="btn btn-outline btn-sm" href={wa(l.phone, `Namaste ${l.name}, this is ${tenant.name}. `)} target="_blank" rel="noreferrer"><Icon name="message-circle" size={15} />WhatsApp</a>}
                {meta?.canManage && <>
                  {l.hasProof && <Button size="sm" variant="outline" onClick={() => proof(l)}>See payment screenshot{l.feeRef ? ` (${l.feeRef})` : ""}</Button>}
                  {l.feeStatus === "pending" ? <><Button size="sm" onClick={() => act(l, { fee: "confirmed" })}>Payment received</Button><Button size="sm" variant="ghost" onClick={() => reject(l)}>Reject</Button></>
                    : <Button size="sm" variant="ghost" onClick={() => act(l, { public: !l.public })}>{l.public ? "Hide from public list" : "Show publicly"}</Button>}
                </>}
              </footer>
            </article>
          ))}
        </div>
      )}
      {matching && <Matches req={matching} tenant={tenant} onClose={() => setMatching(null)} />}
    </>
  );
}

function FormSettings({ meta, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState(() => ({ ...meta.settings, extra: meta.settings.extra.map((q) => ({ ...q, choices: q.opts.join(", ") })) }));
  const [busy, setBusy] = useState(false);
  const set = (patch) => setF((v) => ({ ...v, ...patch }));
  const question = (i, patch) => set({ extra: f.extra.map((q, j) => (j === i ? { ...q, ...patch } : q)) });
  const picture = (file) => {
    if (!file) return;
    if (file.size > 400_000) return toast("Use a QR picture up to 400 KB.");
    const r = new FileReader(); r.onload = () => set({ qrUrl: r.result }); r.readAsDataURL(file);
  };
  const save = () => {
    setBusy(true);
    const extra = f.extra.map(({ choices, ...q }) => ({ ...q, opts: ["single", "multi"].includes(q.type) ? choices.split(",").map((x) => x.trim()).filter(Boolean) : [] }));
    bizApi("PUT", "/requirements/settings", { ...f, extra, fee: Number(f.fee) || 0 }).then((r) => { toast(r.message); onSaved(); }).catch((e) => toast(e.errors ? Object.values(e.errors).flat()[0] : e.message)).finally(() => setBusy(false));
  };
  return (
    <div className="pf-stack">
      <Panel title="Requirement form" sub={meta.isHome ? "The website's “Post a requirement” links come to you." : "Shown as “Send requirement” on your public profile."}>
        <div className="pf-pad pf-stack">
          <ToggleRow title="Take requirements" sub="Off: your profile has only the contact form." checked={f.enabled} onChange={(v) => set({ enabled: v })} />
          <Field label="Your form's link"><Input readOnly value={meta.link} onFocus={(e) => e.target.select()} /></Field>
        </div>
      </Panel>
      <Panel title="Questions" sub="Type of property, name and phone are always asked.">
        <div className="pf-pad pf-stack">
          {meta.questions.map((q) => <ToggleRow key={q} title={QUESTION_NAMES[q] || q} checked={!f.hidden.includes(q)} onChange={(v) => set({ hidden: v ? f.hidden.filter((x) => x !== q) : [...f.hidden, q] })} />)}
          <b>Your own questions</b>
          {f.extra.map((q, i) => (
            <div key={q.id} className="pf-grid-2 tight">
              <Field label="Question"><Input value={q.label} maxLength={200} onChange={(e) => question(i, { label: e.target.value })} /></Field>
              <Field label="Kind"><Select value={q.type} onChange={(v) => question(i, { type: v })} options={TYPES.map(([id, label]) => ({ id, label }))} /></Field>
              {["single", "multi"].includes(q.type) && <Field label="Choices (comma between)"><Input value={q.choices} onChange={(e) => question(i, { choices: e.target.value })} /></Field>}
              <div className="row" style={{ gap: 8 }}><ToggleRow title="Must answer" checked={q.required} onChange={(v) => question(i, { required: v })} /><Button size="sm" variant="ghost" onClick={() => set({ extra: f.extra.filter((_, j) => j !== i) })}>Remove</Button></div>
            </div>
          ))}
          {f.extra.length < 10 && <Button variant="outline" icon="plus" onClick={() => set({ extra: [...f.extra, { id: `q${Date.now().toString(36)}`, type: "short", label: "", required: false, choices: "" }] })}>Add a question</Button>}
        </div>
      </Panel>
      <Panel title="Fee and payment" sub="With a fee, the buyer uploads a payment screenshot and you approve it before it is listed.">
        <div className="pf-pad pf-stack">
          <Field label="Fee in rupees" hint="0 = free. No QR or screenshot is shown then."><Input value={f.fee} inputMode="numeric" onChange={(e) => set({ fee: e.target.value.replace(/\D/g, "") })} /></Field>
          {Number(f.fee) > 0 && <>
            <Field label="Your payment QR" hint="Fonepay or any bank QR, up to 400 KB."><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => picture(e.target.files[0])} /></Field>
            {f.qrUrl && <img src={f.qrUrl} alt="Payment QR" style={{ width: 160, background: "#fff", padding: 8, borderRadius: 8 }} />}
            <Field label="Note under the QR (optional)"><Textarea value={f.note} maxLength={300} onChange={(e) => set({ note: e.target.value })} /></Field>
          </>}
        </div>
      </Panel>
      <Panel title="Payment alerts" sub="These people get an app notification and an email for each payment screenshot (up to 10).">
        <div className="pf-pad pf-stack">
          {meta.members.map((m) => <ToggleRow key={m.id} title={m.name} sub={m.email} checked={f.alertUserIds.includes(m.id)} onChange={(v) => set({ alertUserIds: v ? [...f.alertUserIds, m.id] : f.alertUserIds.filter((x) => x !== m.id) })} />)}
          <p className="small muted" style={{ margin: 0 }}>To add someone here, first invite them on the Team page.</p>
        </div>
      </Panel>
      <Button disabled={busy} onClick={save}>{busy ? "Saving…" : "Save form"}</Button>
    </div>
  );
}
