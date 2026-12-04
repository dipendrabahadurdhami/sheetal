// Booked viewings: website visit requests waiting for a day, every booked viewing (soonest first), the ones done, and old requests
// nobody answered; add, edit or delete a booking from here.
// Where it fits: InboxPage.jsx shows it on its "Booked viewings" tab. A booking is a lead with stage "viewing" and a follow-up date; a
// request is a lead of kind "site_visit" that nobody has booked yet. "Done" and "Delete" only mark the lead (a tag), so its chat stays.
import React, { useState } from "react";
import { fdate, inDays } from "@sheetal/shared/core/format";
import { Icon } from "@sheetal/shared/core/icons";
import { Button, Empty } from "@sheetal/ui/primitives";
import { clock12 } from "./FollowCalendar.jsx";

export const DONE = "visit done";
export const REMOVED = "visit removed";
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || "");
/** The day a website visitor asked for, exactly as they sent it (old ones may not be a real date). */
export const askedDay = (x) => x.details?.date || x.details?.preferred_date || "";

/** The bookings in three groups: today and later (soonest first), days that have passed (latest first), and those with no day. */
export function groupViewings(leads, today) {
  const dated = leads.filter((x) => x.follow);
  return {
    coming: dated.filter((x) => x.follow >= today).sort((a, b) => `${a.follow} ${a.followTime || ""}`.localeCompare(`${b.follow} ${b.followTime || ""}`)),
    passed: dated.filter((x) => x.follow < today).sort((a, b) => b.follow.localeCompare(a.follow)),
    undated: leads.filter((x) => !x.follow),
  };
}

/** Everything the page shows. `booked` are leads at the Viewing stage, `visits` are website visit requests. */
export function sortBookings(booked, visits, today) {
  const has = (x, tag) => (x.tags || []).includes(tag);
  const all = [...new Map([...visits, ...booked].map((x) => [x.id, x])).values()].filter((x) => !has(x, REMOVED));
  const open = all.filter((x) => !has(x, DONE));
  const waiting = open.filter((x) => x.stage !== "viewing" && x.kind === "site_visit" && (x.stage === "new" || x.stage === "contacted"));
  const fresh = (x) => isDay(askedDay(x)) && askedDay(x) >= today;
  return {
    requests: waiting.filter(fresh).sort((a, b) => askedDay(a).localeCompare(askedDay(b))),
    ...groupViewings(open.filter((x) => x.stage === "viewing"), today),
    done: all.filter((x) => has(x, DONE)),
    old: waiting.filter((x) => !fresh(x)),
  };
}

const weekday = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
const SECTIONS = [["requests", "Asked on the website"], ["coming", "Coming"], ["undated", "No day chosen"], ["passed", "Day has passed"], ["done", "Done"], ["old", "Old website requests (the day passed, never confirmed)"]];
const SHUT = ["done", "old"]; // shown only when asked for

export function ViewingsList({ groups, who, onOpen, onBook, onEdit, onDone, onRemove, onClearOld, onNew }) {
  const today = inDays(0);
  const [shown, setShown] = useState({});
  const day = (d) => (d === today ? "Today" : d === inDays(1) ? "Tomorrow" : weekday(d));
  const row = (x, key) => {
    const request = key === "requests" || key === "old";
    const date = request ? askedDay(x) : x.follow || askedDay(x);
    // A request shows the time the visitor picked; a booking the time that was booked.
    const time = request ? x.details?.time || x.details?.preferred_contact_time : x.followTime && clock12(x.followTime);
    return (
      <div key={x.id} className="card pf-visit">
        <span className="pf-visit-day tnum">{isDay(date) ? <><b>{fdate(date)}</b><small>{[day(date), time].filter(Boolean).join(" · ")}</small></> : <><b>No date</b>{date && <small>They wrote: {date}</small>}</>}</span>
        <span className="pf-visit-who"><b>{x.name}</b><small>{[x.phone, x.email].filter(Boolean).join(" · ")}</small></span>
        <span className="pf-visit-what">{x.listing ? <>{x.listingTitle || x.listing}<small className="tnum">{x.listing}</small></> : <small>{x.channel === "manual" ? "Added by hand" : "No property chosen"}</small>}<small>{who(x)}</small></span>
        <span className="pf-visit-acts">
          {request && <Button size="sm" icon="calendar-check" onClick={() => onBook(x)}>{key === "old" ? "Book again" : "Confirm"}</Button>}
          {(key === "coming" || key === "passed" || key === "undated") && <Button size="sm" variant="outline" icon="check" onClick={() => onDone(x)}>Done</Button>}
          {!request && key !== "done" && <button type="button" className="btn btn-outline btn-sm pf-visit-ico" onClick={() => onEdit(x)} title="Edit booking" aria-label={`Edit booking of ${x.name}`}><Icon name="pencil" size={15} /></button>}
          {x.phone && <a className="btn btn-outline btn-sm pf-visit-ico" href={`tel:${x.phone}`} title="Call" aria-label={`Call ${x.name}`}><Icon name="phone" size={15} /></a>}
          <button type="button" className="btn btn-outline btn-sm pf-visit-ico" onClick={() => onOpen(x)} title="Open chat" aria-label={`Open chat with ${x.name}`}><Icon name="message-circle" size={15} /></button>
          <button type="button" className="btn btn-ghost btn-sm pf-visit-ico" onClick={() => onRemove(x)} title="Delete booking" aria-label={`Delete booking of ${x.name}`}><Icon name="trash-2" size={15} /></button>
        </span>
      </div>
    );
  };
  const none = SECTIONS.every(([key]) => !groups[key].length);
  return (
    <div className="pf-visits">
      <div className="pf-visits-top"><h1>Booked viewings</h1><Button icon="plus" onClick={onNew}>New booking</Button></div>
      {none && <Empty icon="calendar-check" title="No viewings yet">Press &quot;New booking&quot;, or &quot;Book a viewing&quot; in a chat. Website visit requests show here too.</Empty>}
      {SECTIONS.map(([key, title]) => groups[key].length > 0 && (
        <section key={key}>
          <div className="pf-visits-head">
            <h2>{title} <small className="tnum">{groups[key].length}</small></h2>
            {SHUT.includes(key) && <button type="button" className="chip" aria-expanded={!!shown[key]} onClick={() => setShown({ ...shown, [key]: !shown[key] })}>{shown[key] ? "Hide" : "Show"}</button>}
            {key === "old" && shown.old && <button type="button" className="chip" onClick={onClearOld}>Delete all old</button>}
          </div>
          {(!SHUT.includes(key) || shown[key]) && groups[key].map((x) => row(x, key))}
        </section>
      ))}
    </div>
  );
}
