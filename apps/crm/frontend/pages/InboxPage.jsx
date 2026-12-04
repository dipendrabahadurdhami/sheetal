// The Inbox on the business API: every conversation is a lead (website enquiries, chat channels, online forms, the lead finder).
// Where it fits: Business → Inbox when signed in. business/frontend/src/pages/Inbox.jsx renders it for a real business and passes in the lead finder
// (`Finder`, the AI studio, which is a Business page an app may not import). Moved here in P2-W6, on the kit.
// How it works: useApiList loads GET /leads again when the business, the branch picked at the top, or a change happen; the team for "Assign to"
// comes from GET /team (a role that can't read the team just sees "Unassigned"). A stage, assignee or follow-up change sends the version the lead
// was loaded with, so a stale page gets 409 and reloads. Opening an unread lead marks it read. `onChanged` lets the top bar re-count unread leads.
// Rules: nothing is kept in the browser; every change goes to the server and shows its message. Channels are connected in Settings → Channels.

import React, { useEffect, useRef, useState } from "react";
import { DataActions } from "@sheetal/shared/components/DataIO";
import { useT } from "@sheetal/shared/core/i18n";
import { useRouter } from "@sheetal/shared/core/router";
import { fdate, fdatetime, inDays, rsShort } from "@sheetal/shared/core/format";
import { Icon } from "@sheetal/shared/core/icons";
import { Badge, Button, Drawer, Empty, Field, Input, Modal, PageHead, Select, Tabs, useToast } from "@sheetal/ui/primitives";
import { bizApi } from "@sheetal/sdk/client";
import { PipelineBoard } from "./PipelineBoard.jsx";
import { FollowCalendar, TimeRow, toClock } from "./FollowCalendar.jsx";
import { DONE, REMOVED, ViewingsList, sortBookings } from "./ViewingsList.jsx";
import { useApiGet, useApiList } from "@sheetal/sdk/hooks";

export const CHANNELS = {
  whatsapp: { icon: "message-circle", label: "WhatsApp" }, messenger: { icon: "facebook", label: "Messenger" }, instagram: { icon: "instagram", label: "Instagram" },
  website: { icon: "house", label: "Website enquiry" }, web: { icon: "globe", label: "Web chat" }, sms: { icon: "smartphone", label: "SMS" }, email: { icon: "mail", label: "Email" },
};
export const STAGES = ["new", "contacted", "viewing", "negotiating", "won", "lost"];
const QUICK = ["qr_thanks", "qr_visit", "qr_price", "qr_location", "qr_payment"];
const channelOf = (c) => CHANNELS[c.channel] || (c.channel === "manual" ? { icon: "phone", label: "Added by hand" } : CHANNELS.web);
const TONE = { won: "done", lost: "neutral", new: "action" };
const initials = (name) => String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const clock = (at) => fdatetime(at).split(", ")[1];
/** "Today", "Yesterday" or the date: the line between two days of a chat, and the time column of the list. */
export const dayOf = (at, now = new Date()) => {
  const d = fdate(at);
  return d === fdate(now.toISOString()) ? "Today" : d === fdate(new Date(now.getTime() - 864e5).toISOString()) ? "Yesterday" : d;
};
const listTime = (at) => (dayOf(at) === "Today" ? clock(at) : dayOf(at) === "Yesterday" ? "Yesterday" : fdate(at).replace(/ \d{4}$/, ""));

/** The person's initials with the channel's icon on the corner. */
const Face = ({ lead }) => <span className="pf-face" aria-hidden="true">{initials(lead.name)}<i><Icon name={channelOf(lead).icon} size={11} /></i></span>;

/** The fields of a lead change the server takes, with the version the lead was loaded with. */
export const editBody = (lead, patch) => ({ ...patch, version: lead.version });

/** A WhatsApp chat with this number (a 10-digit Nepali mobile gets 977 in front); free, sent from the person's own WhatsApp. */
const whatsApp = (phone, text) => {
  const d = String(phone).replace(/\D/g, "").replace(/^00/, "");
  return `https://wa.me/${/^9\d{9}$/.test(d) ? `977${d}` : d}?text=${encodeURIComponent(text)}`;
};

export function InboxPage({ tenant, Finder, onChanged }) {
  const t = useT();
  const toast = useToast();
  const { navigate } = useRouter();
  // ?extract=1 (old website "lead extractor" links) opens the lead finder straight away.
  const [finder, setFinder] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("extract") === "1");
  const { rows, error, refresh } = useApiList("/leads");
  // Bookings are asked for on their own: the main list holds only the newest leads, and an older one may have a viewing.
  const booked = useApiList("/leads?stage=viewing&take=500");
  const asked = useApiList("/leads?kind=site_visit&take=500"); // "Book a site visit" on the website
  const team = useApiGet("/team");
  useEffect(() => { if (error) toast(error.message); }, [error, toast]);
  const leads = rows || [];
  const members = team.data?.members || [];
  const [view, setView] = useState("inbox");
  const [ch, setCh] = useState("all");
  const [sel, setSel] = useState(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  // On a small screen one thing shows at a time: the list, then the chat someone tapped; the lead's details open over the chat.
  const [opened, setOpened] = useState(false);
  const [details, setDetails] = useState(false);
  const msgBox = useRef(null);
  // Booking a viewing: { lead, date } for someone in the enquiries, { lead: null, name, phone, date } for someone new; null means the box is shut.
  const [visit, setVisit] = useState(null);
  const list = leads.filter((c) => ch === "all" || (ch === "unread" ? c.unread : c.channel === ch));
  const c = leads.find((x) => x.id === sel) || booked.rows?.find((x) => x.id === sel) || asked.rows?.find((x) => x.id === sel) || null;
  useEffect(() => { if (!sel && leads.length) setSel(leads[0].id); }, [leads.length, sel]);

  // The newest message stays in view, and new ones are fetched while the page is open.
  const count = c?.msgs?.length || 0;
  useEffect(() => { const el = msgBox.current; if (el) el.scrollTop = el.scrollHeight; }, [sel, count, view, opened]);
  useEffect(() => { const id = setInterval(() => { if (!document.hidden) refresh(); }, 15000); return () => clearInterval(id); }, [refresh]);

  const viewings = (booked.rows || []).filter((x) => x.stage === "viewing");
  const bookings = sortBookings(viewings, asked.rows || [], inDays(0));
  const waiting = bookings.requests.length + bookings.coming.length + bookings.undated.length;
  const stays = tenant.type === "hotel" || tenant.type === "host"; // those book rooms on their own Bookings page
  const done = () => { refresh(); booked.refresh(); asked.refresh(); onChanged?.(); };
  /** One call: shows the server's message and reloads; a stale lead (409) reloads too. */
  const run = (p) => p.then((r) => { if (r?.message) toast(r.message); done(); return r; })
    .catch((e) => { toast(e.message); if (e.status === 409) done(); throw e; });
  const upd = (patch) => { if (c) run(bizApi("PATCH", `/leads/${c.id}`, editBody(c, patch))).catch(() => {}); };
  const open = (x) => { setSel(x.id); setOpened(true); setDetails(false); setDraft(""); if (x.unread) bizApi("PATCH", `/leads/${x.id}`, { read: true }).then(done).catch(() => {}); };
  const send = (text) => {
    if (!c || !text.trim() || busy) return;
    setBusy(true);
    run(bizApi("POST", `/leads/${c.id}/reply`, { text })).then(() => setDraft("")).catch(() => {}).finally(() => setBusy(false));
  };
  // "Done" and "Delete" mark the lead with a tag: the person and their chat stay in the Inbox.
  const clean = (x) => (x.tags || []).filter((tag) => tag !== DONE && tag !== REMOVED);
  const finish = (x) => run(bizApi("PATCH", `/leads/${x.id}`, editBody(x, { tags: [...clean(x), DONE].slice(-10) }))).catch(() => {});
  const removal = (x) => editBody(x, { tags: [...clean(x), REMOVED].slice(-10), ...(x.stage === "viewing" ? { stage: "contacted", follow: null } : {}) });
  const remove = (x) => { if (window.confirm(`Delete the booking of ${x.name}? Their chat stays in the Inbox.`)) run(bizApi("PATCH", `/leads/${x.id}`, removal(x))).catch(() => {}); };
  const clearOld = async () => {
    if (!window.confirm(`Delete all ${bookings.old.length} old website requests from this page? The people stay in the Inbox.`)) return;
    try { for (const x of bookings.old) await bizApi("PATCH", `/leads/${x.id}`, removal(x)); toast("Old requests deleted."); }
    catch (e) { toast(e.message); }
    done();
  };
  const editBooking = (x) => setVisit({ lead: x, edit: true, name: x.name, phone: x.phone || "", date: x.follow && x.follow >= inDays(0) ? x.follow : "", time: x.followTime || "" });
  // The day the website visitor asked for, when it has not passed, is already picked.
  const book = (lead) => {
    const day = (lead.stage === "viewing" ? lead.follow : lead.details?.date || lead.details?.preferred_date) || "";
    setVisit({ lead, date: day >= inDays(0) ? day : "", time: (lead.stage === "viewing" ? lead.followTime : toClock(lead.details?.time || lead.details?.preferred_contact_time)) || "" });
  };
  const typed = !!visit && (!visit.lead || visit.edit); // the name and number are typed for someone new, and when editing
  const ready = !!visit && (visit.edit ? visit.name.trim().length > 1 : !!visit.date && (!!visit.lead || (visit.name.trim().length > 1 && visit.phone.replace(/\D/g, "").length >= 7)));
  const saveVisit = () => {
    const x = visit.lead;
    const change = x && { stage: "viewing", ...(visit.date ? { follow: visit.date, time: visit.time || null, tell: true } : {}), tags: clean(x),
      ...(visit.edit ? { name: visit.name.trim(), ...(visit.phone.trim() ? { phone: visit.phone.trim() } : {}) } : {}) };
    run(x ? bizApi("PATCH", `/leads/${x.id}`, editBody(x, change)) : bizApi("POST", "/leads/book", { name: visit.name, phone: visit.phone, date: visit.date, time: visit.time || null }))
      .then(() => setVisit(null)).catch(() => {});
  };
  const who = (x) => members.find((m) => m.id === x.assignee)?.name || x.assigneeName || t("inbox.unassigned");

  return (
    <>
      {/* One slim row: the side menu already names this page, so no heading takes up the screen. */}
      <div className="pf-inbox-top">
        <Tabs value={view} onChange={setView} tabs={[{ id: "inbox", label: t("inbox.inbox"), icon: "inbox" }, { id: "pipeline", label: t("inbox.pipeline"), icon: "kanban" }, ...(stays ? [] : [{ id: "viewings", label: t("inbox.viewings"), icon: "calendar-check", count: waiting || undefined }])]} />
        <PageHead dock title={t("nav.inbox")} sub={t("inbox.sub")} actions={<><DataActions kind="leads" />{Finder && <Button variant="outline" icon="radar" onClick={() => setFinder(true)}>{t("ai.findLeads")}</Button>}<Button variant="ghost" icon="plug" onClick={() => navigate("/business/channels")}>{t("inbox.channels")}</Button></>} />
      </div>
      {/* A viewing is the lead at the Viewing stage with its date, which Home counts under "viewings this week". */}
      <Modal open={visit !== null} onClose={() => setVisit(null)} title={visit?.edit ? "Edit booking" : visit?.lead ? t("inbox.bookVisit") : t("inbox.newBooking")}
        footer={<Button disabled={!ready} onClick={saveVisit}>{visit?.edit ? "Save" : visit?.date ? t("inbox.bookOn", { d: fdate(visit.date) }) : t("inbox.bookPick")}</Button>}>
        {visit?.lead && !visit.edit && <p className="pf-hint">{t("inbox.bookHelp", { name: visit.lead.name })}</p>}
        {typed && <>
          <Field label="Customer name"><Input className="input" value={visit.name} maxLength={80} onChange={(e) => setVisit({ ...visit, name: e.target.value })} /></Field>
          <Field label="Phone number"><Input className="input tnum" inputMode="tel" value={visit.phone} maxLength={30} onChange={(e) => setVisit({ ...visit, phone: e.target.value })} /></Field>
        </>}
        {visit && <FollowCalendar value={visit.date || null} onPick={(d) => setVisit({ ...visit, date: d || "" })} />}
        {visit && <TimeRow value={visit.time || ""} onPick={(time) => setVisit({ ...visit, time })} />}
      </Modal>
      {Finder && <Drawer open={finder} onClose={() => setFinder(false)} title={t("ai.leadsTitle")} sub={t("ai.leadsSub")}><Finder tenant={tenant} only="leads" /></Drawer>}
      {view === "inbox" && (
        <div className={`card pf-inbox${opened ? " opened" : ""}${details ? " details" : ""}`}>
          <aside className="pf-inbox-list">
            <div className="pf-inbox-filters">
              {["all", "unread", ...Object.keys(CHANNELS)].map((k) => (
                <button key={k} className={`chip ${ch === k ? "active" : ""}`} onClick={() => setCh(k)} title={CHANNELS[k]?.label} aria-label={CHANNELS[k]?.label}>
                  {CHANNELS[k] ? <Icon name={CHANNELS[k].icon} size={15} /> : null}{k === "all" ? t("common.all") : k === "unread" ? t("inbox.unread") : null}
                </button>
              ))}
            </div>
            <div className="pf-inbox-rows">
              {rows === null ? <Empty icon="inbox" title="Loading…" /> : list.length ? list.map((x) => (
                <button key={x.id} className={`pf-chatrow${x.id === sel ? " on" : ""}${x.unread ? " unread" : ""}`} onClick={() => open(x)}>
                  <Face lead={x} />
                  <span className="pf-chatrow-text"><b>{x.name}</b><small>{x.last}</small></span>
                  <span className="pf-inbox-meta"><small className="tnum">{listTime(x.at)}</small>{x.unread ? <span className="pf-count solid">{x.unread}</span> : null}</span>
                </button>
              )) : <Empty icon="inbox" title={t("inbox.empty")} />}
            </div>
          </aside>
          {c ? (
            <section className="pf-thread">
              <header>
                <button type="button" className="btn btn-ghost btn-sm pf-chat-back" onClick={() => setOpened(false)} aria-label="Back to the list"><Icon name="arrow-left" size={18} /></button>
                <Face lead={c} />
                <span className="pf-two pf-thread-name"><b>{c.name}</b><small>{channelOf(c).label}{c.phone ? ` · ${c.phone}` : ""}</small></span>
                <Badge tone={TONE[c.stage] || "progress"}>{t(`stage.${c.stage}`)}</Badge>
                <button type="button" className="btn btn-outline btn-sm pf-chat-info" onClick={() => setDetails(!details)}>{details ? "Chat" : "Details"}</button>
              </header>
              <div className="pf-bubbles" ref={msgBox}>
                {(c.msgs || []).map(([dir, text, at], i) => {
                  const dated = String(at).length > 5;
                  const newDay = dated && (i === 0 || fdate(at) !== fdate(c.msgs[i - 1][2]));
                  return (
                    <React.Fragment key={i}>
                      {newDay && <div className="pf-day"><span>{dayOf(at)}</span></div>}
                      <div className={`pf-bubble ${dir}`}><p>{text}</p><small className="tnum">{dated ? clock(at) : at}</small></div>
                    </React.Fragment>
                  );
                })}
              </div>
              <div className="pf-compose">
                <div className="pf-replies">{QUICK.map((k) => <button key={k} className="chip" onClick={() => setDraft(t(`inbox.${k}`))}>{t(`inbox.${k}Label`)}</button>)}</div>
                <div className="pf-compose-row">
                  <textarea aria-label="Reply" className="textarea" rows={1} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(draft); } }} placeholder={t("inbox.reply", { ch: channelOf(c).label })} />
                  <Button icon="send" disabled={busy || !draft.trim()} onClick={() => send(draft)}>{t("inbox.send")}</Button>
                </div>
              </div>
            </section>
          ) : <div className="pf-thread pf-thread-none"><Empty icon="messages-square" title={t("inbox.pick")} /></div>}
          {c && (
            <aside className="pf-lead">
              <div className="pf-lead-who">
                <Face lead={c} />
                <div>
                <b>{c.name}</b>
                {c.phone && <a className="tnum" href={`tel:${c.phone}`}>{c.phone}</a>}
                {c.email && <a href={`mailto:${c.email}`}>{c.email}</a>}
                </div>
              </div>
              {c.phone && <div className="pf-lead-acts">
                <a className="btn btn-outline btn-sm" href={`tel:${c.phone}`}><Icon name="phone" size={15} />Call</a>
                <a className="btn btn-outline btn-sm" href={whatsApp(c.phone, `Namaste ${c.name}, this is ${tenant.name}. `)} target="_blank" rel="noreferrer" title="Opens a chat from your own WhatsApp (free)"><Icon name="message-circle" size={15} />WhatsApp</a>
                <button type="button" className="btn btn-ghost btn-sm pf-wide" title="Sends your approved template from your business number. Meta charges you for it." onClick={() => window.confirm(`Send your paid WhatsApp template to ${c.phone}?`) && run(bizApi("POST", `/leads/${c.id}/whatsapp-template`)).catch(() => {})}>Send template (paid)</button>
              </div>}
              <div className="pf-lead-box">
                <div className="pf-lead-two">
                  <Field label={t("inbox.stage")}><Select value={c.stage} onChange={(v) => upd({ stage: v })} options={STAGES.map((s) => ({ id: s, label: t(`stage.${s}`) }))} /></Field>
                  <Field label={t("inbox.assign")}><Select value={c.assignee || ""} onChange={(v) => upd({ assignee: v || null })} options={[{ id: "", label: t("inbox.unassigned") }, ...members.map((m) => ({ id: m.id, label: m.name })), ...(c.assignee && !members.some((m) => m.id === c.assignee) ? [{ id: c.assignee, label: c.assigneeName || c.assignee }] : [])]} /></Field>
                </div>
                <Field label={t("inbox.follow")}><FollowCalendar key={c.id} value={c.follow} onPick={(d) => upd({ follow: d })} />
                  {c.follow && <span className="pf-hint tnum"><Icon name="bell" size={13} />{t("inbox.remind", { d: fdate(c.follow) })}</span>}</Field>
              </div>
              {(c.value || c.listing || c.tags?.length || (c.kind === "form" && c.details?.formTitle)) ? <dl className="pf-kv pf-lead-box">
                {c.value ? <><dt>{t("inbox.value")}</dt><dd className="tnum">{rsShort(c.value)}</dd></> : null}
                {c.listing && <><dt>{t("inbox.listing")}</dt><dd className="tnum"><a href="#" onClick={(e) => { e.preventDefault(); navigate("/business/listings"); }}>{c.listing}</a></dd></>}
                {c.tags?.length ? <><dt>{t("inbox.tags")}</dt><dd>{c.tags.join(", ")}</dd></> : null}
                {c.kind === "form" && c.details?.formTitle && <><dt>Form</dt><dd><a href="#" onClick={(e) => { e.preventDefault(); navigate("/business/forms/responses"); }}>{c.details.formTitle}</a></dd></>}
              </dl> : null}
              {Array.isArray(c.details?.matches) && <div className="pf-lead-box">
                <b className="pf-subhead" style={{ margin: 0 }}>Listings that match</b>
                {c.details.matches.length ? c.details.matches.map((m) => <a key={m.id} href="#" className="small" onClick={(e) => { e.preventDefault(); navigate("/business/listings"); }}><span className="tnum">{m.code}</span> · {m.title}{m.price != null ? ` · ${rsShort(m.price)}` : ""}</a>)
                  : <span className="small muted">None of your listings match yet.</span>}
              </div>}
              <div className="pf-lead-more">
                <Button variant="outline" size="sm" icon="calendar-plus" onClick={() => (tenant.type === "hotel" || tenant.type === "host" ? navigate("/business/bookings") : book(c))}>{t("inbox.bookVisit")}</Button>
                <Button variant="outline" size="sm" icon="file-pen-line" onClick={() => navigate(`/business/agreements/new/lead/${c.id}`)}>{t("inbox.makeAgreement")}</Button>
              </div>
            </aside>
          )}
        </div>
      )}
      {view === "viewings" && <ViewingsList groups={bookings} who={who} onBook={book} onEdit={editBooking} onDone={finish} onRemove={remove} onClearOld={clearOld} onNew={() => setVisit({ lead: null, name: "", phone: "", date: "", time: "" })} onOpen={(x) => { setSel(x.id); setOpened(true); setView("inbox"); }} />}
      {view === "pipeline" && (
        <PipelineBoard leads={leads} stages={STAGES} label={(s) => t(`stage.${s}`)} channelIcon={(x) => channelOf(x).icon} who={who}
          onOpen={(x) => { setSel(x.id); setOpened(true); setView("inbox"); }} onMove={(x, stage) => run(bizApi("PATCH", `/leads/${x.id}`, editBody(x, { stage })))} />
      )}
    </>
  );
}
