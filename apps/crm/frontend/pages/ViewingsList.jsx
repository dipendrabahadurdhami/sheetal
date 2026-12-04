// Booked viewings: every lead at the Viewing stage with its day, soonest first, so a booking is never lost in the chats.
// Where it fits: InboxPage.jsx shows it on its "Booked viewings" tab. A booking is a lead with stage "viewing" and a follow-up date.
import React from "react";
import { fdate, inDays } from "@sheetal/shared/core/format";
import { Icon } from "@sheetal/shared/core/icons";
import { Empty } from "@sheetal/ui/primitives";

/** The bookings in three groups: today and later (soonest first), days that have passed (latest first), and those with no day. */
export function groupViewings(leads, today) {
  const dated = leads.filter((x) => x.follow);
  return {
    coming: dated.filter((x) => x.follow >= today).sort((a, b) => a.follow.localeCompare(b.follow)),
    passed: dated.filter((x) => x.follow < today).sort((a, b) => b.follow.localeCompare(a.follow)),
    undated: leads.filter((x) => !x.follow),
  };
}

export function ViewingsList({ leads, who, onOpen }) {
  const today = inDays(0);
  const groups = groupViewings(leads, today);
  if (!leads.length) return <Empty icon="calendar-check" title="No viewings booked">Open a chat and press &quot;Book a viewing&quot;. It will show here.</Empty>;
  const day = (d) => (d === today ? "Today" : d === inDays(1) ? "Tomorrow" : new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" }));
  return (
    <div className="pf-visits">
      {[["coming", "Coming"], ["undated", "No day chosen"], ["passed", "Day has passed"]].map(([key, title]) => groups[key].length > 0 && (
        <section key={key}>
          <h2>{title} <small className="tnum">{groups[key].length}</small></h2>
          {groups[key].map((x) => (
            <div key={x.id} className="card pf-visit">
              <span className="pf-visit-day tnum">{x.follow ? <><b>{fdate(x.follow)}</b><small>{day(x.follow)}</small></> : <b>—</b>}</span>
              <span className="pf-visit-who"><b>{x.name}</b><small>{[x.phone, who(x)].filter(Boolean).join(" · ")}</small></span>
              {x.phone && <a className="btn btn-outline btn-sm" href={`tel:${x.phone}`}><Icon name="phone" size={15} />Call</a>}
              <button type="button" className="btn btn-outline btn-sm" onClick={() => onOpen(x)}><Icon name="message-circle" size={15} />Open chat</button>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
