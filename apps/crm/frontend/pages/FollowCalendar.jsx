// The follow-up date of a lead: a row of months and, under it, a row of that month's dates. Both slide sideways (swipe,
// mouse drag or wheel) with no scrollbar; days that have passed are not shown.
// Where it fits: InboxPage.jsx shows it in the lead panel. Dates are plain "YYYY-MM-DD" text, as the server stores them.
import React, { useEffect, useRef, useState } from "react";
import { inDays } from "@sheetal/shared/core/format";

const at = (date) => new Date(`${date.length === 7 ? `${date}-01` : date}T00:00:00Z`);
const show = (date, options) => at(date).toLocaleDateString("en-GB", { timeZone: "UTC", ...options });

/** The month `n` months after "YYYY-MM". */
export function shiftMonth(month, n) {
  const d = at(month);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}
/** The dates of a month ("YYYY-MM") that are today or later. */
export function daysFrom(month, today) {
  const first = at(month);
  const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`).filter((d) => d >= today);
}

/** "14:30" -> "2:30 PM". */
export function clock12(time) {
  const [h, m] = time.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
/** The time a website visitor picked ("2:30 PM") as "14:30", or "" when it is not a time. */
export function toClock(text) {
  const m = /^(\d{1,2}):(\d{2})\s*([ap]m)?$/i.exec((text || "").trim());
  if (!m) return "";
  const h = m[3] ? (Number(m[1]) % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0) : Number(m[1]);
  return h < 24 && Number(m[2]) < 60 ? `${String(h).padStart(2, "0")}:${m[2]}` : "";
}
// Every half hour from 7 am to 7 pm.
const TIMES = Array.from({ length: 25 }, (_, i) => `${String(7 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

/** A row that slides sideways with a mouse too: the wheel moves it, and so does dragging (which then picks nothing). */
function Slide({ className, label, show: keep, children }) {
  const ref = useRef(null);
  const drag = useRef(null);
  useEffect(() => {
    const el = ref.current;
    const wheel = (e) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  // The chosen one is brought into view, without moving the page.
  useEffect(() => {
    const el = ref.current, on = el.querySelector(".on");
    el.scrollLeft = on ? on.offsetLeft - el.offsetLeft - (el.clientWidth - on.offsetWidth) / 2 : 0;
  }, [keep]);
  const down = (e) => { if (e.pointerType === "mouse") drag.current = { x: e.clientX, left: ref.current.scrollLeft, moved: false }; };
  const move = (e) => {
    const d = drag.current;
    if (!d || !e.buttons) return;
    if (Math.abs(e.clientX - d.x) > 4) d.moved = true;
    if (d.moved) ref.current.scrollLeft = d.left - (e.clientX - d.x);
  };
  const click = (e) => { if (drag.current?.moved) { e.preventDefault(); e.stopPropagation(); } drag.current = null; };
  return <div ref={ref} className={className} role="group" aria-label={label} onPointerDown={down} onPointerMove={move} onClickCapture={click}>{children}</div>;
}

export function FollowCalendar({ value, onPick }) {
  const today = inDays(0);
  const now = today.slice(0, 7);
  const [month, setMonth] = useState((value && value > today ? value : today).slice(0, 7));
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(now, i));
  if (!months.includes(month)) months.push(month);
  return (
    <div className="pf-due">
      <Slide className="pf-due-months" label="Month" show={month}>
        {months.map((m) => <button key={m} type="button" className={m === month ? "on" : undefined} aria-pressed={m === month} onClick={() => setMonth(m)}>{show(m, m.slice(0, 4) === now.slice(0, 4) ? { month: "short" } : { month: "short", year: "numeric" })}</button>)}
      </Slide>
      <Slide className="pf-due-days" label="Date" show={`${month} ${value}`}>
        {daysFrom(month, today).map((d) => (
          <button key={d} type="button" className={`${d === value ? "on" : ""}${d === today ? " today" : ""}`} aria-pressed={d === value} aria-label={show(d, { day: "numeric", month: "long", year: "numeric" })}
            onClick={() => onPick(d === value ? null : d)}><small>{show(d, { weekday: "short" })}</small><b className="tnum">{Number(d.slice(8))}</b></button>
        ))}
      </Slide>
    </div>
  );
}

/** The time of a visit (Nepal time) as a sliding row; pressing the chosen one again clears it. */
export function TimeRow({ value, onPick }) {
  const times = value && !TIMES.includes(value) ? [...TIMES, value].sort() : TIMES;
  return (
    <div className="pf-due">
      <span className="pf-hint">Time (Nepal time)</span>
      <Slide className="pf-due-months" label="Time" show={value}>
        {times.map((x) => <button key={x} type="button" className={x === value ? "on" : undefined} aria-pressed={x === value} onClick={() => onPick(x === value ? "" : x)}>{clock12(x)}</button>)}
      </Slide>
    </div>
  );
}
