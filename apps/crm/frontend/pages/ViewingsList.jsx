// Booked viewings: website visit requests waiting for a day, then every booked viewing (soonest first), and a button to add one by hand.
// Where it fits: InboxPage.jsx shows it on its "Booked viewings" tab. A booking is a lead with stage "viewing" and a follow-up date; a
// request is a lead of kind "site_visit" that nobody has booked yet.
import React from "react";
import { fdate, inDays } from "@sheetal/shared/core/format";
import { Icon } from "@sheetal/shared/core/icons";
import { Button, Empty } from "@sheetal/ui/primitives";

/** The bookings in three groups: today and later (soonest first), days that have passed (latest first), and those with no day. */
export function groupViewings(leads, today) {
  const dated = leads.filter((x) => x.follow);
  return {
    coming: dated.filter((x) => x.follow >= today).sort((a, b) => a.follow.localeCompare(b.follow)),
    passed: dated.filter((x) => x.follow < today).sort((a, b) => b.follow.localeCompare(a.follow)),
    undated: leads.filter((x) => !x.follow),
  };
}

const weekday = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });

export function ViewingsList({ leads, requests = [], who, onOpen, onBook, onNew }) {
  const today = inDays(0);
  const groups = { requests, ...groupViewings(leads, today) };
  const day = (d) => (d === today ? "Today" : d === inDays(1) ? "Tomorrow" : weekday(d));
  const row = (x, request) => {
    const date = request ? x.details?.date || x.details?.preferred_date : x.follow;
    const time = x.details?.time || x.details?.preferred_contact_time;
    return (
      <div key={x.id} className="card pf-visit">
        <span className="pf-visit-day tnum">{date ? <><b>{fdate(date)}</b><small>{[day(date), time].filter(Boolean).join(" · ")}</small></> : <b>—</b>}</span>
        <span className="pf-visit-who"><b>{x.name}</b><small>{[x.phone, x.email].filter(Boolean).join(" · ")}</small></span>
        <span className="pf-visit-what">{x.listing ? <>{x.listingTitle || x.listing}<small className="tnum">{x.listing}</small></> : <small>{x.channel === "manual" ? "Added by hand" : "No property chosen"}</small>}<small>{who(x)}</small></span>
        <span className="pf-visit-acts">
          {request && <Button size="sm" icon="calendar-check" onClick={() => onBook(x)}>Confirm</Button>}
          {x.phone && <a className="btn btn-outline btn-sm" href={`tel:${x.phone}`}><Icon name="phone" size={15} />Call</a>}
          <button type="button" className="btn btn-outline btn-sm" onClick={() => onOpen(x)}><Icon name="message-circle" size={15} />Open chat</button>
        </span>
      </div>
    );
  };
  return (
    <div className="pf-visits">
      <div className="pf-visits-top"><h1>Booked viewings</h1><Button icon="plus" onClick={onNew}>New booking</Button></div>
      {!leads.length && !requests.length && <Empty icon="calendar-check" title="No viewings yet">Press &quot;New booking&quot;, or &quot;Book a viewing&quot; in a chat. Website visit requests show here too.</Empty>}
      {[["requests", "Asked on the website"], ["coming", "Coming"], ["undated", "No day chosen"], ["passed", "Day has passed"]].map(([key, title]) => groups[key].length > 0 && (
        <section key={key}>
          <h2>{title} <small className="tnum">{groups[key].length}</small></h2>
          {groups[key].map((x) => row(x, key === "requests"))}
        </section>
      ))}
    </div>
  );
}
