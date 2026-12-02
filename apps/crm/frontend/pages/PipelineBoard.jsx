// The leads pipeline board (Inbox → Pipeline): one column per stage, drag a lead card to another column to move it.
// Where it fits: InboxPage.jsx shows it on its Pipeline tab and passes in the leads, the move call and how to open a lead.
// How it works: a card is draggable (mouse and pen); dropping on a column calls onMove(lead, stage), which sends the new stage with the version the lead was loaded with.
// The card moves at once and goes back with the server's message if the move fails. Touch screens and the keyboard use the "Move to" box on each card, so nothing needs a drag.
// Columns show how many leads and how much deal value they hold, a count of follow-ups that are due, and a quiet "Drop leads here" when empty. On a phone the columns scroll sideways, one at a time.
// Rules: no business rule here (the server checks every move); a lead can only be moved by someone who may change leads (the server answers 403 otherwise); nothing is kept in the browser.

import React, { useState } from "react";
import { Badge, Select } from "@sheetal/ui/primitives";
import { Icon } from "@sheetal/shared/core/icons";
import { rsShort } from "@sheetal/shared/core/format";
import "./board.css";

/** The stage a lead shows in: the one it was just dragged to (until the server answers), else its own. */
export const stageOf = (lead, moves) => moves[lead.id] ?? lead.stage;

/** Leads of a column, newest activity first as the server sent them. */
export const column = (leads, moves, stage) => leads.filter((x) => stageOf(x, moves) === stage);

const dueText = (iso) => {
  if (!iso) return null;
  const d = new Date(iso);
  const days = Math.round((d.getTime() - Date.now()) / 864e5);
  return { late: days < 0, text: days < 0 ? `Follow up was due ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : days === 0 ? "Follow up today" : `Follow up ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` };
};

export function PipelineBoard({ leads, stages, label, channelIcon, who, onOpen, onMove }) {
  const [moves, setMoves] = useState({});
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);

  const move = async (lead, stage) => {
    if (stageOf(lead, moves) === stage) return;
    setMoves((m) => ({ ...m, [lead.id]: stage }));
    try { await onMove(lead, stage); } catch { /* the page shows the server's message */ }
    setMoves((m) => { const n = { ...m }; delete n[lead.id]; return n; });   // the reloaded list now carries the real stage (or the old one if it failed)
  };

  return (
    <div className="pf-board pb-board" role="group" aria-label="Pipeline">
      {stages.map((s) => {
        const col = column(leads, moves, s);
        const value = col.reduce((a, x) => a + (x.value || 0), 0);
        const due = col.filter((x) => dueText(x.follow)?.late).length;
        return (
          <section key={s} className={`pf-board-col pb-col${over === s && drag ? " is-over" : ""}`} aria-label={`${label(s)}: ${col.length} lead${col.length === 1 ? "" : "s"}`}
            onDragOver={(e) => { if (drag) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setOver(s); } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver((o) => (o === s ? null : o)); }}
            onDrop={(e) => { e.preventDefault(); const lead = leads.find((x) => x.id === drag); setOver(null); setDrag(null); if (lead) move(lead, s); }}>
            <header>
              <b>{label(s)}</b>
              <span className="tnum small muted">{col.length}{value ? ` · ${rsShort(value)}` : ""}</span>
            </header>
            {due > 0 && <Badge tone="problem">{due} follow-up{due === 1 ? "" : "s"} due</Badge>}
            {col.map((x) => {
              const f = dueText(x.follow);
              return (
                <article key={x.id} className={`card pb-card${drag === x.id ? " is-drag" : ""}${moves[x.id] ? " is-moving" : ""}`} draggable
                  onDragStart={(e) => { setDrag(x.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", x.id); }} onDragEnd={() => { setDrag(null); setOver(null); }}>
                  <button type="button" className="pb-open" onClick={() => onOpen(x)}>
                    <span className="pf-person"><span className="pf-ch-ico"><Icon name={channelIcon(x)} size={14} /></span><b>{x.name}</b></span>
                    {x.last && <span className="small pf-ellipsis">{x.last}</span>}
                  </button>
                  {f && <span className={`small pb-due${f.late ? " is-late" : ""}`}><Icon name="clock" size={13} />{f.text}</span>}
                  <span className="pf-board-foot"><span className="tnum small">{x.value ? rsShort(x.value) : "—"}</span><span className="small muted">{who(x)}</span></span>
                  <label className="pb-move"><span className="sr-only">Move {x.name} to</span>
                    <Select value={stageOf(x, moves)} aria-label={`Move ${x.name} to`} onChange={(v) => move(x, v)} options={stages.map((st) => ({ id: st, label: label(st) }))} />
                  </label>
                </article>
              );
            })}
            {!col.length && <p className="pb-empty small muted">{drag ? "Drop here" : "No leads in this stage"}</p>}
          </section>
        );
      })}
    </div>
  );
}
