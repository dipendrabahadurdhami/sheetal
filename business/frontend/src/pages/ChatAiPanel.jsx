// Channels -> AI replies: the business connects its own free AI key, chooses what the AI may know, tries it as a customer would, and
// publishes it so it answers the connected chats.
// Where it fits: LiveGrowth.jsx (the Channels page). The server is business/backend/src/modules/chatai.
// Rules: the key is typed by the business and never shown again; the screen says what the AI can and cannot see before publishing.

import React, { useEffect, useState } from "react";
import { Button, Field, Input, Panel, Textarea, ToggleRow, useToast } from "@sheetal/shared/core/ui";
import { bizApi } from "../api";

const STEPS = {
  groq: ["Open the key page below and sign in (a Google account works).", "Create a new API key and copy it.", "Paste it here and press Connect."],
  gemini: ["Open the key page below and sign in with your Google account.", "Press Create API key and copy it.", "Paste it here and press Connect."],
};
const NOTE = {
  groq: "Free with daily limits. Groq says it does not keep what is sent, by default.",
  gemini: "Free with limits, but Google may use what is sent on the free plan to improve its products, and people may read it. Google says not to send personal information.",
};
const SHARE = [
  ["business", "Business details", "Name, address, office phone, email and website."],
  ["listings", "Public listings", "Only published ones: title, place, price, bedrooms, land and link."],
  ["requirement", "Requirement form link", "So people can post what they are looking for."],
];
const NEVER = "Never given to the AI: your customers' records and chats, unpublished listings, owners' names and private notes, payments, accounts, staff and documents. Phone numbers and emails a customer types are blanked.";
const TRY = ["Do you have a house for sale?", "What is the price?", "Where is your office?", "kotha bhada ma cha?"];

export function ChatAiPanel({ tenant }) {
  const toast = useToast();
  const [f, setF] = useState(null);
  const [meta, setMeta] = useState(null);
  const [problem, setProblem] = useState("");
  const [provider, setProvider] = useState("groq");
  const [key, setKey] = useState("");
  const [models, setModels] = useState([]);
  const [seen, setSeen] = useState("");
  const [ideas, setIdeas] = useState(null);
  const [turns, setTurns] = useState([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState("");

  const load = () => bizApi("GET", "/chat-ai").then((r) => { setF(r.data); setMeta(r.meta); if (r.data.provider) setProvider(r.data.provider); }).catch((e) => setProblem(e.message));
  useEffect(() => { load(); bizApi("GET", "/chat-ai/models").then((r) => setModels(r.data)).catch(() => {}); }, [tenant.id]);
  if (!f) return <p className="muted">{problem || "Loading…"}</p>;

  const set = (patch) => setF((v) => ({ ...v, ...patch }));
  const settings = (patch = {}) => {
    const v = { ...f, ...patch };
    return { published: v.published, model: v.model || "", share: v.share, about: v.about, instructions: v.instructions, qa: v.qa.filter((x) => x.q.trim() && x.a.trim()) };
  };
  const say = (e) => toast(e.errors ? Object.values(e.errors).flat()[0] : e.message);
  const run = (name, p) => { setBusy(name); return p.catch(say).finally(() => setBusy("")); };
  // After the key changes, only its own fields are refreshed, so what is being typed below is kept.
  const refresh = () => bizApi("GET", "/chat-ai").then(({ data: d }) => set({ hasKey: d.hasKey, provider: d.provider, last4: d.last4, model: d.model, published: d.published }));
  const connect = () => run("key", bizApi("PUT", "/chat-ai/key", { provider, key: key.trim() }).then((r) => { toast(r.message); setKey(""); setModels(r.data.models); return refresh(); }));
  const remove = () => window.confirm("Remove the AI key? The AI will stop replying.") && run("key", bizApi("DELETE", "/chat-ai/key").then((r) => { toast(r.message); setModels([]); return refresh(); }));
  const save = (patch) => run("save", bizApi("PUT", "/chat-ai", settings(patch)).then((r) => { toast(r.message); set(patch || {}); }));
  const look = () => run("look", bizApi("POST", "/chat-ai/knowledge", settings()).then((r) => setSeen(r.data.text)));
  const suggest = () => run("ideas", bizApi("GET", "/chat-ai/suggestions").then((r) => setIdeas(r.data)));
  const add = (x) => { set({ qa: [...f.qa, x] }); setIdeas((list) => list.filter((y) => y !== x)); };
  const qa = (i, patch) => set({ qa: f.qa.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const test = (text) => {
    if (!text.trim() || busy) return;
    const next = [...turns, { from: "customer", text: text.trim() }];
    setTurns(next); setDraft("");
    run("test", bizApi("POST", "/chat-ai/test", { settings: settings(), turns: next.slice(-20) }).then((r) => setTurns([...next, { from: "business", text: r.data.reply }])));
  };
  const chosen = meta.providers.find((p) => p.id === provider);

  return (
    <div className="pf-wa">
      <div className="pf-aicol">
        <Panel title="1. Connect a free AI" sub="Your own key, so it is your own free allowance.">
          <div className="pf-pad pf-stack">
            {f.hasKey ? <>
              <p className="pf-hint">Connected to {meta.providers.find((p) => p.id === f.provider)?.label} (key ending {f.last4}).</p>
              {models.length > 0 && <Field label="AI model" hint="Keep the first one unless answers are poor. Save after changing.">
                <select className="select" value={f.model} onChange={(e) => set({ model: e.target.value })}>{(models.includes(f.model) ? models : [f.model, ...models]).map((m) => <option key={m} value={m}>{m}</option>)}</select>
              </Field>}
              <div><Button size="sm" variant="ghost" onClick={remove}>Remove key</Button></div>
            </> : <>
              <div className="pf-alertno-events" role="group" aria-label="AI service">
                {meta.providers.map((p) => <button key={p.id} type="button" className={provider === p.id ? "chip active" : "chip"} aria-pressed={provider === p.id} onClick={() => setProvider(p.id)}>{p.label}</button>)}
              </div>
              <p className="pf-hint">{NOTE[provider]}</p>
              <ol className="pf-steps">{STEPS[provider].map((s) => <li key={s}>{s}</li>)}</ol>
              <div><a className="btn btn-outline btn-sm" href={chosen.keyUrl} target="_blank" rel="noopener noreferrer">Get a free {chosen.label} key</a></div>
              <Field label="Your key" hint="Stored locked. Nobody can read it back, not even you."><Input type="password" autoComplete="new-password" value={key} onChange={(e) => setKey(e.target.value)} /></Field>
              <div><Button disabled={busy === "key" || key.trim().length < 20} onClick={connect}>{busy === "key" ? "Checking…" : "Connect"}</Button></div>
            </>}
          </div>
        </Panel>

        <Panel title="2. Teach it" sub="It answers only from what you switch on and type here.">
          <div className="pf-pad pf-stack">
            {SHARE.map(([id, title, sub]) => <ToggleRow key={id} title={id === "listings" ? `${title} (${meta.listings})` : title} sub={sub} checked={f.share[id]} onChange={(v) => set({ share: { ...f.share, [id]: v } })} />)}
            <p className="pf-never">{NEVER}</p>
            <Field label="About your business" hint="Office hours, areas you work in, how a visit works, commission… Don't type anything secret."><Textarea rows={5} maxLength={4000} value={f.about} onChange={(e) => set({ about: e.target.value })} /></Field>
            <Field label="How it should talk (optional)"><Input maxLength={800} value={f.instructions} onChange={(e) => set({ instructions: e.target.value })} placeholder="e.g. Be polite, use Nepali, ask for the area they like" /></Field>
            <b>Questions and answers</b>
            {f.qa.map((x, i) => (
              <div key={i} className="pf-alertno">
                <Field label="Customer asks"><Input maxLength={200} value={x.q} onChange={(e) => qa(i, { q: e.target.value })} /></Field>
                <Field label="Answer"><Textarea rows={2} maxLength={600} value={x.a} onChange={(e) => qa(i, { a: e.target.value })} /></Field>
                <div className="pf-alertno-acts"><Button size="sm" variant="ghost" icon="trash-2" onClick={() => set({ qa: f.qa.filter((_, j) => j !== i) })}>Remove</Button></div>
              </div>
            ))}
            <div className="pf-alertno-events">
              <Button size="sm" variant="outline" icon="plus" disabled={f.qa.length >= 60} onClick={() => set({ qa: [...f.qa, { q: "", a: "" }] })}>Add a question</Button>
              <Button size="sm" variant="outline" disabled={busy === "ideas"} onClick={suggest}>Pick from past chats</Button>
              <Button size="sm" variant="outline" disabled={busy === "look"} onClick={look}>See what the AI sees</Button>
            </div>
            {ideas && (ideas.length === 0 ? <p className="pf-hint">No answered chats yet.</p> : <>
              <p className="pf-hint">Answers your team gave. Names and numbers are blanked: read each one before you add it.</p>
              {ideas.map((x) => <div key={x.q} className="pf-alertno"><b>{x.q}</b><span>{x.a}</span><div className="pf-alertno-acts"><Button size="sm" variant="outline" disabled={f.qa.length >= 60} onClick={() => add(x)}>Add</Button></div></div>)}
            </>)}
            {seen && <pre className="pf-seen">{seen}</pre>}
            <div><Button disabled={busy === "save"} onClick={() => save()}>Save</Button></div>
          </div>
        </Panel>
      </div>

      <div className="pf-aicol pf-aiside">
        <Panel title="3. Test it as a customer" sub="Only you see this. Nothing is sent to anyone.">
          <div className="pf-pad pf-stack">
            {!f.hasKey && <p className="pf-hint">Connect your key first.</p>}
            <div className="pf-aitest" aria-live="polite">
              {turns.length === 0 && <p className="pf-hint">Ask what a customer would ask.</p>}
              {turns.map((x, i) => <p key={i} className={x.from === "customer" ? "pf-say me" : "pf-say"}>{x.text}</p>)}
              {busy === "test" && <p className="pf-say">…</p>}
            </div>
            <div className="pf-alertno-events">{TRY.map((q) => <button key={q} type="button" className="chip" disabled={!f.hasKey || !!busy} onClick={() => test(q)}>{q}</button>)}</div>
            <form className="pf-aiask" onSubmit={(e) => { e.preventDefault(); test(draft); }}>
              <Input value={draft} maxLength={500} disabled={!f.hasKey} onChange={(e) => setDraft(e.target.value)} placeholder="Type as a customer" aria-label="Test question" />
              <Button type="submit" disabled={!f.hasKey || !!busy || !draft.trim()}>Ask</Button>
            </form>
            {turns.length > 0 && <div><Button size="sm" variant="ghost" onClick={() => setTurns([])}>Start again</Button></div>}
          </div>
        </Panel>
        <Panel title="4. Publish" sub="When the test answers are good.">
          <div className="pf-pad pf-stack">
            <ToggleRow title="Let the AI answer customers" sub="On your connected WhatsApp, Facebook and Instagram chats." checked={f.published} disabled={!f.hasKey || busy === "save"} onChange={(v) => save({ published: v })} />
            {meta.chats === 0 && <p className="pf-hint">Connect a chat under &quot;Connections&quot; first.</p>}
            <p className="pf-hint">Your keyword answers go first. The AI stays quiet for 12 hours after someone in your team writes in a chat. If the free limit runs out, your welcome message still goes to new people.</p>
          </div>
        </Panel>
      </div>
    </div>
  );
}
