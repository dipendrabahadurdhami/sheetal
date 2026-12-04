// The follow-up date of a lead, picked on a small month calendar (days that have passed can't be picked).
// Where it fits: InboxPage.jsx shows it in the lead panel. Dates are plain "YYYY-MM-DD" text, as the server stores them.
import React, { useState } from "react";
import { Icon } from "@sheetal/shared/core/icons";
import { inDays } from "@sheetal/shared/core/format";

const WEEK = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const at = (month) => new Date(`${month}-01T00:00:00Z`);

/** The cells of a month ("YYYY-MM"), weeks starting Sunday: empty strings before the 1st, then every date. */
export function monthCells(month) {
  const first = at(month);
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return [...Array(first.getUTCDay()).fill(""), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];
}
/** The month `n` months after "YYYY-MM". */
export function shiftMonth(month, n) {
  const d = at(month);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}

export function FollowCalendar({ value, onPick }) {
  const today = inDays(0);
  const [month, setMonth] = useState((value && value > today ? value : today).slice(0, 7));
  const title = at(month).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div className="pf-due">
      <div className="pf-due-top">
        <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} disabled={month <= today.slice(0, 7)} aria-label="Previous month"><Icon name="chevron-left" size={16} /></button>
        <b aria-live="polite">{title}</b>
        <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month"><Icon name="chevron-right" size={16} /></button>
      </div>
      <div className="pf-due-grid">
        {WEEK.map((w) => <small key={w}>{w}</small>)}
        {monthCells(month).map((d, i) => (d
          ? <button key={d} type="button" className={`tnum${d === value ? " on" : ""}${d === today ? " today" : ""}`} disabled={d < today} aria-pressed={d === value} aria-label={d}
              onClick={() => onPick(d === value ? null : d)}>{Number(d.slice(8))}</button>
          : <span key={`gap${i}`} />))}
      </div>
    </div>
  );
}
