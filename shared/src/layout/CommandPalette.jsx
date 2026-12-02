// Ctrl/Cmd + K (or "/" outside a text box): search every page, action, setting and record this person may see.
// Where it fits: the search box in the panels' top bar (Shell.jsx).
// How it works: everything is one list with a group (Pages, Create, Settings, and each record kind the panel passes as `group`).
// Filter chips show how many match in each group; Tab moves between them. Every word typed must match. Words like
// "type:booking" or "in:settings" pick a group. Matching words are highlighted. The last five searches are remembered on this
// device (try/catch: storage may be off). Arrows move, Enter opens, Esc closes.
// Rules: only what the panel passed is searched (the panel already applied role, plan and type), so nothing here can show a
// page the person may not open.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../core/i18n";
import { useRouter } from "../core/router";
import { Icon } from "../core/icons";

const RECENT_KEY = "sheetal_recent_search";
const readRecent = () => { try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); return Array.isArray(v) ? v.slice(0, 5) : []; } catch { return []; } };
const saveRecent = (q) => { try { const v = [q, ...readRecent().filter((x) => x !== q)].slice(0, 5); localStorage.setItem(RECENT_KEY, JSON.stringify(v)); } catch { /* storage off */ } };

/** Splits the query into words, an optional group filter (type:… or in:…) and field filters (status:unpaid → { status: "unpaid" }). */
export function parseQuery(q) {
  const words = [];
  const fields = {};
  let group = null;
  for (const w of q.trim().toLowerCase().split(/\s+/).filter(Boolean)) {
    const m = w.match(/^([a-z]+):(.+)$/);
    if (m && (m[1] === "type" || m[1] === "in")) group = m[2];
    else if (m) fields[m[1]] = m[2];
    else words.push(w);
  }
  return { words, group, fields };
}
/** A record matches field filters when each named field holds the value (status:review finds "in_review"). */
export const fieldsMatch = (x, fields) => Object.entries(fields).every(([k, v]) => String(x[k] ?? "").toLowerCase().replace(/_/g, " ").includes(v.replace(/_/g, " ")));
/** A group filter matches a group by its first letters, so "booking", "bookings" and "book" all find Bookings. */
export const groupMatches = (want, group) => {
  const g = group.toLowerCase(), w = want.replace(/s$/, "");
  return g.startsWith(w) || g.replace(/s$/, "").startsWith(w);
};

function Marked({ text, words }) {
  const s = String(text || "");
  if (!words.length || !s) return s;
  const re = new RegExp(`(${words.filter((w) => w.length > 1).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") || "$^"})`, "ig");
  return s.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : <React.Fragment key={i}>{part}</React.Fragment>));
}

export function CommandPalette({ nav, actions = [], records = [], loadRecords }) {
  const t = useT();
  const { navigate } = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const [chip, setChip] = useState("All");
  const [recent, setRecent] = useState([]);
  const input = useRef(null);
  const list = useRef(null);
  useEffect(() => {
    const h = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => !o); return; }
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "") && !document.activeElement?.isContentEditable) { e.preventDefault(); setOpen(true); return; }
      if (e.key === "Escape") setOpen(false);
    };
    const o = () => setOpen(true);
    document.addEventListener("keydown", h); document.addEventListener("pf-open-palette", o);
    return () => { document.removeEventListener("keydown", h); document.removeEventListener("pf-open-palette", o); };
  }, []);
  useEffect(() => { if (open) { setQ(""); setI(0); setChip("All"); setRecent(readRecent()); setTimeout(() => input.current?.focus(), 0); } }, [open]);
  // Live records (listings, bookings, people…) from the panel's loader, fetched when search opens; kept for a minute.
  const [live, setLive] = useState([]);
  const loadedAt = useRef(0);
  useEffect(() => {
    if (!open || !loadRecords || Date.now() - loadedAt.current < 60_000) return undefined;
    let gone = false;
    loadedAt.current = Date.now();
    Promise.resolve().then(loadRecords).then((r) => { if (!gone) setLive(Array.isArray(r) ? r : []); }).catch(() => { loadedAt.current = 0; });
    return () => { gone = true; };
  }, [open, loadRecords]);

  const all = useMemo(() => [
    ...nav.flatMap((g) => g.items.flatMap((it) => [it, ...(it.children || [])])).map((it) => ({ group: "Pages", icon: it.icon, label: it.label || t(it.key), sub: g_label(nav, it, t), to: it.to })),
    ...actions.map((a) => ({ group: "Create", ...a })),
    ...records.map((r) => ({ ...r, group: r.kind === "setting" ? "Settings" : r.group || "Records" })),
    ...live.map((r) => ({ ...r, group: r.group || "Records" })),
  ], [nav, actions, records, live, t]);

  const { words, group, fields } = useMemo(() => parseQuery(q), [q]);
  const matched = useMemo(() => {
    const hasFields = Object.keys(fields).length > 0;
    const byGroup = (group ? all.filter((x) => groupMatches(group, x.group)) : all).filter((x) => !hasFields || fieldsMatch(x, fields));
    if (!words.length) return group || hasFields ? byGroup : byGroup.filter((x) => x.group === "Pages" || x.group === "Create");
    return byGroup.filter((x) => { const hay = `${x.label} ${x.sub || ""} ${x.keywords || ""} ${x.group}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
  }, [all, words, group, fields]);
  const counts = useMemo(() => matched.reduce((m, x) => ({ ...m, [x.group]: (m[x.group] || 0) + 1 }), {}), [matched]);
  const chips = ["All", ...Object.keys(counts)];
  const chipNow = chips.includes(chip) ? chip : "All";
  const shown = useMemo(() => {
    const pick = chipNow === "All" ? matched : matched.filter((x) => x.group === chipNow);
    const per = chipNow === "All" ? 6 : 50;
    const seen = {};
    return pick.filter((x) => (seen[x.group] = (seen[x.group] || 0) + 1) <= per);
  }, [matched, chipNow]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [i]);

  if (!open) return null;
  const go = (x) => { if (q.trim()) saveRecent(q.trim()); setOpen(false); navigate(x.to); };
  const moveChip = (d) => { const k = chips.indexOf(chipNow); setChip(chips[(k + d + chips.length) % chips.length]); setI(0); };
  let lastGroup = null;
  return (
    <div className="overlay pf-palette-wrap" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="pf-palette" role="dialog" aria-modal="true" aria-label={t("cmd.title")}>
        <div className="pf-palette-in"><Icon name="search" size={18} />
          <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} placeholder={t("cmd.placeholder")} aria-label={t("cmd.placeholder")} aria-controls="pf-pal-list" autoComplete="off"
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(shown.length - 1, x + 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
              if (e.key === "Tab") { e.preventDefault(); moveChip(e.shiftKey ? -1 : 1); }
              if (e.key === "Enter" && shown[i]) go(shown[i]);
            }} />
          <button type="button" className="pf-pal-esc" onClick={() => setOpen(false)}>Esc</button></div>
        {chips.length > 2 && <div className="pf-pal-chips" role="group" aria-label="Filter results">
          {chips.map((c) => <button key={c} type="button" className={c === chipNow ? "on" : undefined} aria-pressed={c === chipNow} onClick={() => { setChip(c); setI(0); input.current?.focus(); }}>{c}<i>{c === "All" ? matched.length : counts[c]}</i></button>)}
        </div>}
        <ul role="listbox" id="pf-pal-list" ref={list}>
          {!q.trim() && recent.length > 0 && <>
            <li className="pf-pal-group" aria-hidden="true">Recent searches</li>
            {recent.map((r) => <li key={"r" + r} className="pf-pal-recent" onClick={() => { setQ(r); setI(0); input.current?.focus(); }}><Icon name="history" size={16} /><span>{r}</span></li>)}
          </>}
          {shown.length ? shown.map((x, k) => {
            const head = x.group !== lastGroup ? <li key={"g" + x.group} className="pf-pal-group" aria-hidden="true">{x.group}{chipNow === "All" && counts[x.group] > 6 ? <small>{counts[x.group]}</small> : null}</li> : null;
            lastGroup = x.group;
            return (
              <React.Fragment key={x.group + x.label + x.to + k}>
                {head}
                <li role="option" aria-selected={k === i} className={k === i ? "on" : ""} onMouseEnter={() => setI(k)} onClick={() => go(x)}>
                  <Icon name={x.icon || "file-text"} size={16} /><span><b className="pf-pal-l"><Marked text={x.label} words={words} /></b>{x.sub && <small><Marked text={x.sub} words={words} /></small>}</span>
                </li>
              </React.Fragment>
            );
          }) : <li className="empty">{t("cmd.none")}{q.trim() ? `: "${q.trim()}". Try fewer words.` : ""}</li>}
        </ul>
        <div className="pf-palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> {t("cmd.move")}</span><span><kbd>Enter</kbd> {t("cmd.open")}</span><span><kbd>Tab</kbd> filter</span><span className="pf-pal-tip">Try <b>type:bookings</b> or <b>status:draft</b></span></div>
      </div>
    </div>
  );
}

/** The area a page belongs to (the menu group's label), shown under the page name. */
function g_label(nav, it, t) {
  const g = nav.find((x) => x.items.includes(it));
  return g ? g.label || (g.group ? t(g.group) : "") : "";
}

export const openPalette = () => document.dispatchEvent(new Event("pf-open-palette"));
