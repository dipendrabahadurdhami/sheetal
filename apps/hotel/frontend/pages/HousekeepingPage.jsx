// The housekeeping board for the Business app: /business/housekeeping (hotels and hosts).
// Where it fits: BusinessApp.jsx shows it to people who can see rooms (housekeepers included); the server is apps/hotel/backend (GET /housekeeping, PATCH /rooms/:id, GET /housekeeping/log).
// How it works: summary tiles, then one lane per room state: Dirty, In progress, Clean and Out of order (and a read-only lane for rooms with a guest in). A room card shows its number, kind and
// floor, who is in or arrives today, who is cleaning it and since when. Drag a card to another lane, or use the "Move to" box (touch screens and the keyboard); out of order asks why first.
// Managers also give a room to a cleaner on the card. "Assigned to me" and floor filters, and the log (every change: who, what, why) in a side panel for one room or the whole hotel.
// Rules: the server decides (a room with a guest can't be moved; only managers give rooms out; out of order needs a reason). A moved card shows in its new lane at once and goes back with the
// server's message if the move fails. Nothing is kept in the browser.

import React, { useEffect, useState } from "react";
import { Avatar, Badge, Button, Drawer, Empty, Field, Loading, PageHead, Select, Seg, Stat, Textarea, useToast } from "@sheetal/ui/primitives";
import { bizApi } from "@sheetal/sdk/client";
import { Icon } from "@sheetal/shared/core/icons";
import "./housekeeping.css";

export const LANES = [
  { id: "dirty", label: "Dirty", hint: "Needs cleaning", icon: "sparkles" },
  { id: "cleaning", label: "In progress", hint: "Being cleaned now", icon: "clock" },
  { id: "vacant", label: "Clean", hint: "Ready for a guest", icon: "circle-check" },
  { id: "blocked", label: "Out of order", hint: "Can't be used", icon: "ban" },
];
export const WORD = { dirty: "Dirty", cleaning: "In progress", vacant: "Clean", blocked: "Out of order", occupied: "Guest in room" };

/** The state a room shows in: the lane it was just dragged to (until the server answers), else its own. */
export const stateOf = (room, moves) => moves[room.id] ?? room.state;
/** Rooms in a lane after the filters, in room-number order. */
export const lane = (rooms, moves, id, f = {}) => rooms.filter((r) => stateOf(r, moves) === id && (!f.mine || r.assigneeId === f.me) && (!f.floor || r.floor === f.floor));

const since = (iso) => {
  if (!iso) return null;
  const d = new Date(iso), mins = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};
const when = (iso) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function HousekeepingPage({ tenant }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [moves, setMoves] = useState({});
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const [mine, setMine] = useState("all");
  const [floor, setFloor] = useState("");
  const [open, setOpen] = useState(null);
  const [why, setWhy] = useState(null);
  const [logAll, setLogAll] = useState(false);
  const load = () => bizApi("GET", "/housekeeping").then((r) => { setData(r.data); setErr(null); }).catch((e) => setErr(e.message));
  useEffect(() => { setData(null); load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [tenant?.id]);

  if (err && !data) return <><PageHead title="Housekeeping" /><Empty icon="circle-alert" title="Housekeeping couldn't open" sub={err} action={<Button variant="outline" onClick={load}>Try again</Button>} /></>;
  if (!data) return <><PageHead title="Housekeeping" sub="Which rooms are dirty, being cleaned or ready." /><Loading rows={6} /></>;

  const floors = [...new Set(data.rooms.map((r) => r.floor).filter(Boolean))].sort();
  const f = { mine: mine === "mine", me: data.me, floor };
  const rooms = data.rooms;
  const change = async (room, patch) => {
    const state = patch.status ?? room.state;
    if (patch.status) setMoves((m) => ({ ...m, [room.id]: patch.status }));
    try {
      const r = await bizApi("PATCH", `/rooms/${room.id}`, { ...patch, version: room.version });
      if (r?.message) toast(r.message);
    } catch (e) { toast(e.message); }
    await load();
    setMoves((m) => { const n = { ...m }; delete n[room.id]; return n; });
    return state;
  };
  const moveTo = (room, status) => {
    if (status === stateOf(room, moves) || room.state === "occupied") return;
    if (status === "blocked") { setWhy({ room, note: "" }); return; }
    change(room, { status });
  };
  const people = [{ id: "", label: "Nobody" }, ...data.people.map((p) => ({ id: p.id, label: p.id === data.me ? `${p.name} (me)` : p.name }))];
  const count = (id) => lane(rooms, moves, id, {}).length;

  return (
    <>
      <PageHead title="Housekeeping" sub="Which rooms are dirty, being cleaned or ready. Drag a room to change its state."
        actions={<Button variant="outline" icon="history" onClick={() => setLogAll(true)}>See the log</Button>} />
      <div className="pf-stats">
        <Stat label="To clean" value={count("dirty")} note="Dirty rooms" noteIcon="sparkles" tone={count("dirty") ? "action" : undefined} />
        <Stat label="In progress" value={count("cleaning")} note="Being cleaned now" noteIcon="clock" />
        <Stat label="Ready" value={count("vacant")} note="Clean and free" noteIcon="circle-check" />
        <Stat label="Out of order" value={count("blocked")} note={count("blocked") ? "Needs fixing" : "None"} noteIcon="ban" tone={count("blocked") ? "problem" : undefined} />
      </div>

      <div className="hk-filters">
        <Seg label="Show" value={mine} onChange={setMine} options={[{ id: "all", label: "All rooms" }, { id: "mine", label: "Assigned to me" }]} />
        {floors.length > 0 && <div className="hk-floor"><Select value={floor} aria-label="Floor" onChange={setFloor} options={[{ id: "", label: "All floors" }, ...floors.map((x) => ({ id: x, label: `Floor ${x}` }))]} /></div>}
      </div>

      {!rooms.length ? <section className="card pf-panel"><Empty icon="bed-double" title="No rooms yet" sub="Add your rooms in the Calendar, then they appear here." /></section> : (
        <div className="hk-board" role="group" aria-label="Rooms by state">
          {LANES.map((l) => {
            const col = lane(rooms, moves, l.id, f);
            return (
              <section key={l.id} className={`hk-lane lane-${l.id}${over === l.id && drag ? " is-over" : ""}`} aria-label={`${l.label}: ${col.length} room${col.length === 1 ? "" : "s"}`}
                onDragOver={(e) => { if (drag) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setOver(l.id); } }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver((o) => (o === l.id ? null : o)); }}
                onDrop={(e) => { e.preventDefault(); const room = rooms.find((x) => x.id === drag); setOver(null); setDrag(null); if (room) moveTo(room, l.id); }}>
                <header><span className="hk-lane-ico"><Icon name={l.icon} size={16} /></span><span><b>{l.label}</b><small>{l.hint}</small></span><span className="tnum hk-count">{col.length}</span></header>
                {col.map((r) => <RoomCard key={r.id} r={r} moving={!!moves[r.id]} dragging={drag === r.id} canAssign={data.canAssign} people={people} state={stateOf(r, moves)}
                  onOpen={() => setOpen(r.id)} onDragStart={() => setDrag(r.id)} onDragEnd={() => { setDrag(null); setOver(null); }} onMove={(s) => moveTo(r, s)} onAssign={(id) => change(r, { assigneeId: id || null })} />)}
                {!col.length && <p className="hk-empty">{drag ? "Drop here" : "No rooms"}</p>}
              </section>
            );
          })}
        </div>
      )}

      {rooms.some((r) => stateOf(r, moves) === "occupied") && (
        <section className="card pf-panel pf-pad hk-guests">
          <b>Guests in rooms <span className="tnum muted">· {count("occupied")}</span></b>
          <p className="fx-fine">These rooms change by themselves at check-in and check-out. A room becomes dirty when the guest leaves.</p>
          <div className="hk-chips">{lane(rooms, moves, "occupied", f).map((r) => (
            <button key={r.id} type="button" className="hk-chip" onClick={() => setOpen(r.id)}><b>{r.no}</b><span>{r.guest}{r.leavesToday ? " · leaves today" : ""}</span></button>
          ))}</div>
        </section>
      )}

      <Drawer open={!!why} onClose={() => setWhy(null)} title={why ? `Room ${why.room.no}: out of order` : ""} sub="Say what is wrong, so the next person knows."
        footer={why && <><Button variant="ghost" onClick={() => setWhy(null)}>Cancel</Button><Button disabled={!why.note.trim()} onClick={() => { const w = why; setWhy(null); change(w.room, { status: "blocked", note: w.note }); }}>Mark out of order</Button></>}>
        {why && <Field label="What is wrong?"><Textarea rows={3} autoFocus value={why.note} placeholder="Leaking tap, broken lock…" onChange={(e) => setWhy({ ...why, note: e.target.value })} /></Field>}
      </Drawer>
      <RoomDrawer room={rooms.find((r) => r.id === open) || null} onClose={() => setOpen(null)} canAssign={data.canAssign} people={people} onMove={(r, s) => { setOpen(null); moveTo(r, s); }} onAssign={(r, id) => change(r, { assigneeId: id || null })} />
      <LogDrawer open={logAll} onClose={() => setLogAll(false)} />
    </>
  );
}

function RoomCard({ r, state, moving, dragging, canAssign, people, onOpen, onDragStart, onDragEnd, onMove, onAssign }) {
  const locked = r.state === "occupied";
  return (
    <article className={`card hk-card${dragging ? " is-drag" : ""}${moving ? " is-moving" : ""}`} draggable={!locked} onDragStart={(e) => { if (locked) return; onDragStart(); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", r.id); }} onDragEnd={onDragEnd}>
      <button type="button" className="hk-open" onClick={onOpen} aria-label={`Room ${r.no}, ${WORD[state]}. Open`}>
        <span className="hk-no">{r.no}</span>
        <span className="hk-meta"><span>{r.type}{r.floor ? ` · Floor ${r.floor}` : ""}</span>{r.changedAt && <small>{WORD[state] === "Dirty" ? "Dirty" : "Changed"} {since(r.changedAt)}{r.changedBy ? ` · ${r.changedBy}` : ""}</small>}</span>
      </button>
      {(r.arrivesToday || r.leavesToday) && <div className="hk-flags">{r.arrivesToday && <Badge tone="action">Arrives today: {r.arrivesToday}</Badge>}{r.leavesToday && <Badge tone="neutral">Guest leaves today</Badge>}</div>}
      {r.note && state === "blocked" && <p className="fx-fine hk-note"><Icon name="circle-alert" size={13} /> {r.note}</p>}
      <div className="hk-who">{r.assignee ? <><Avatar name={r.assignee} size={22} /><span>{r.assignee}</span></> : <span className="muted">Nobody assigned</span>}</div>
      <div className="hk-acts">
        <Select value={state} aria-label={`Move room ${r.no} to`} onChange={onMove} options={LANES.map((l) => ({ id: l.id, label: l.label }))} />
        {canAssign && <Select value={r.assigneeId || ""} aria-label={`Give room ${r.no} to`} onChange={onAssign} options={people} />}
      </div>
    </article>
  );
}

function RoomDrawer({ room, onClose, canAssign, people, onMove, onAssign }) {
  const [log, setLog] = useState(null);
  useEffect(() => { setLog(null); if (room) bizApi("GET", `/housekeeping/log?roomId=${room.id}&take=30`).then((r) => setLog(r.data)).catch(() => setLog([])); }, [room?.id, room?.version]);
  return (
    <Drawer open={!!room} onClose={onClose} title={room ? `Room ${room.no}` : ""} sub={room ? `${room.type}${room.floor ? ` · Floor ${room.floor}` : ""}${room.branch ? ` · ${room.branch}` : ""}` : ""}>
      {room && <div className="pf-stack">
        <div className="hk-now"><Badge tone={room.state === "dirty" ? "action" : room.state === "blocked" ? "problem" : room.state === "vacant" ? "done" : "neutral"}>{WORD[room.state]}</Badge>
          {room.guest && <span className="fx-sub">{room.guest}{room.leavesToday ? " · leaves today" : ""}</span>}</div>
        {room.state !== "occupied" && <div className="hk-quick">
          {LANES.filter((l) => l.id !== room.state).map((l) => <Button key={l.id} size="sm" variant="outline" icon={l.icon} onClick={() => onMove(room, l.id)}>{l.id === "cleaning" ? "Start cleaning" : l.id === "vacant" ? "Mark clean" : l.id === "dirty" ? "Mark dirty" : "Out of order"}</Button>)}
        </div>}
        {canAssign && <Field label="Cleaner"><Select value={room.assigneeId || ""} onChange={(id) => onAssign(room, id)} options={people} /></Field>}
        <div><b>History</b>
          {!log ? <Loading rows={3} /> : !log.length ? <p className="fx-fine">Nothing yet.</p> : <LogList items={log} />}
        </div>
      </div>}
    </Drawer>
  );
}

function LogList({ items }) {
  return (
    <ul className="hk-log">{items.map((l) => (
      <li key={l.id}>
        <span className="hk-dot" aria-hidden="true" />
        <div><b>{l.room ? `Room ${l.room}: ` : ""}{l.fromWord && l.fromWord !== l.toWord ? `${l.fromWord} → ${l.toWord}` : l.toWord}</b>
          <span className="fx-sub">{l.by} · {when(l.at)}{l.assignee ? ` · cleaner ${l.assignee}` : ""}</span>
          {l.note && <span className="fx-fine">“{l.note}”</span>}</div>
      </li>
    ))}</ul>
  );
}

function LogDrawer({ open, onClose }) {
  const [log, setLog] = useState(null);
  useEffect(() => { if (open) { setLog(null); bizApi("GET", "/housekeeping/log?take=100").then((r) => setLog(r.data)).catch(() => setLog([])); } }, [open]);
  return (
    <Drawer open={open} onClose={onClose} title="Housekeeping log" sub="Every room change: who, what and why.">
      {!log ? <Loading rows={5} /> : !log.length ? <Empty icon="history" title="Nothing logged yet" sub="Changes appear here as rooms are cleaned." /> : <LogList items={log} />}
    </Drawer>
  );
}
