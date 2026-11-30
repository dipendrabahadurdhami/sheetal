// Book a stay online: the booking window on a hotel or stay listing (DetailSide.jsx), for guests, no sign-in needed.
// Where it fits: shows only when the listing's business has rooms set up in its Hotel app; otherwise the listing keeps Enquire / Call / WhatsApp.
// How it works (business API, apps/hotel/backend/public.routes.ts): a step bar leads through 1 dates and guests -> free room types with the night
// price and total from the hotel's calendar; 2 the guest's name and phone; 3 pay the business's Fonepay QR and upload the screenshot; 4 a booking
// code. The booking is "requested" and holds the room until the front desk checks the payment and confirms it (the guest gets an email both ways).
// Rules: the price always comes from the server; dates in the past, closed nights and full rooms are refused there too; no card or wallet
// details are ever asked; the QR shown is the business's own when it collects its own money.

import { useEffect, useState } from "react";
import { CalendarCheck, Check, QrCode, Upload } from "lucide-react";
import { useApp } from "../context/AppContext";

const WEB_API = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");
// The business API: set it with VITE_BUSINESS_API_URL, else it is worked out from the website API's address (live, test copy and this computer).
const BIZ_API = (import.meta.env.VITE_BUSINESS_API_URL || WEB_API.replace("/api/website/", "/api/business/").replace("://api.", "://api-business.").replace(":4000/", ":4001/")).replace(/\/+$/, "");

async function call(method, path, body) {
  const r = await fetch(`${BIZ_API}${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || "Something went wrong. Try again.");
  return j;
}
const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toLocaleDateString("en-CA"); }; // the guest's own date, not world time
const rs = (n) => `Rs. ${Number(n || 0).toLocaleString("en-IN")}`;
const toBase64 = (file) => new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = fail; r.readAsDataURL(file); });
const qrSrc = (qr) => (/^https?:\/\//.test(qr) || qr.startsWith("/") ? qr : `/${qr}`);
const nightsOf = (a, b) => Math.max(1, Math.round((new Date(b) - new Date(a)) / 864e5));
const nice = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const STEPS = [["dates", "Dates"], ["rooms", "Room"], ["guest", "Your details"], ["pay", "Pay"]];

/** Whether this stay can be booked online, and the business's QR (null while loading or with no listing, { bookable: false } when not). */
export function useStayInfo(listingId) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    if (!listingId) { setInfo(null); return undefined; }
    let gone = false;
    call("GET", `/public/stays/${listingId}`).then((r) => !gone && setInfo(r.data)).catch(() => !gone && setInfo({ bookable: false }));
    return () => { gone = true; };
  }, [listingId]);
  return info;
}

export function StayBooking({ listingId, info }) {
  const { user, toast } = useApp();
  const [step, setStep] = useState("dates");
  const [q, setQ] = useState({ from: day(1), to: day(2), adults: 2, children: 0 });
  const [options, setOptions] = useState(null);
  const [pick, setPick] = useState(null);
  const [g, setG] = useState({ name: user?.user_name || "", phone: user?.phone || "", email: user?.email || "", note: "" });
  const [file, setFile] = useState(null);
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  if (!info?.bookable) return null;

  const find = async (e) => {
    e?.preventDefault(); setBusy(true); setPick(null);
    try { const r = await call("GET", `/public/stays/${listingId}/options?${new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]))}`); setOptions(r.data); setStep("rooms"); }
    catch (x) { toast(x.message); } finally { setBusy(false); }
  };
  const send = async (e) => {
    e.preventDefault();
    if (!file) return toast("Upload the payment screenshot first.");
    setBusy(true);
    try {
      const r = await call("POST", `/public/stays/${listingId}/book`, { ...q, branchId: pick.branchId, type: pick.type, ...g, ref, proof: await toBase64(file) });
      setDone(r.data); setStep("done"); toast(r.message);
    } catch (x) { toast(x.message); } finally { setBusy(false); }
  };
  const at = STEPS.findIndex(([id]) => id === step);
  const n = nightsOf(q.from, q.to);
  const guests = q.adults + q.children;
  const count = (k, min) => (
    <div className="sb-count">
      <button type="button" aria-label={`Fewer ${k}`} disabled={q[k] <= min} onClick={() => setQ({ ...q, [k]: q[k] - 1 })}>−</button>
      <b className="tnum" aria-live="polite">{q[k]}</b>
      <button type="button" aria-label={`More ${k}`} disabled={q[k] >= 20} onClick={() => setQ({ ...q, [k]: q[k] + 1 })}>+</button>
    </div>
  );
  const summary = (
    <div className="sb-sum"><CalendarCheck size={15} aria-hidden="true" />
      <span>{nice(q.from)} – {nice(q.to)} · {n} night{n > 1 ? "s" : ""} · {guests} guest{guests > 1 ? "s" : ""}</span>
      <button type="button" className="link small" onClick={() => setStep("dates")}>Change</button></div>
  );

  return (
    <section className="sb" aria-label="Book online">
      {step !== "done" && <ol className="sb-steps">{STEPS.map(([id, label], i) => (
        <li key={id} className={i < at ? "done" : i === at ? "on" : ""}>
          <button type="button" disabled={i >= at} onClick={() => setStep(id)} aria-current={i === at ? "step" : undefined}><span>{i < at ? <Check size={12} /> : i + 1}</span>{label}</button>
        </li>
      ))}</ol>}

      {step === "dates" && <form className="cform" onSubmit={find}>
        <div className="cform-two">
          <div className="field"><label htmlFor="sb-from">Check-in</label><input id="sb-from" className="input" type="date" min={day(0)} value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value, to: e.target.value >= q.to ? day(Math.round((new Date(e.target.value) - new Date(day(0))) / 864e5) + 1) : q.to })} required /></div>
          <div className="field"><label htmlFor="sb-to">Check-out</label><input id="sb-to" className="input" type="date" min={q.from} value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value })} required /></div>
        </div>
        <div className="sb-guests">
          <div><b>Adults</b><small className="muted">13 years and over</small></div>{count("adults", 1)}
          <div><b>Children</b><small className="muted">Under 13</small></div>{count("children", 0)}
        </div>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "Checking…" : `See rooms for ${n} night${n > 1 ? "s" : ""}`}</button>
      </form>}

      {step === "rooms" && <div className="stack" style={{ gap: 12 }}>
        {summary}
        {!options?.length && <p className="muted small">No rooms are set up for online booking yet. Send a message instead.</p>}
        <div className="sb-rooms" role="radiogroup" aria-label="Rooms">
          {options?.map((o) => {
            const ok = o.free > 0 && o.fits;
            const on = pick?.type === o.type && pick?.branchId === o.branchId;
            const why = o.closed ? "Closed on some of these nights" : o.minNights ? `At least ${o.minNights} nights` : !o.fits ? `Up to ${o.maxGuests} guests` : o.free < 1 ? "Full for these dates" : o.free <= 3 ? `Only ${o.free} left` : "Available";
            return (
              <button key={`${o.branchId}-${o.type}`} type="button" role="radio" disabled={!ok} aria-checked={on} onClick={() => setPick(o)} className={`sb-room ${on ? "on" : ""}`}>
                <span className="sb-radio" aria-hidden="true" />
                <span className="sb-room-name"><b>{o.type}</b><small className={ok ? "muted" : "sb-no"}>{why}</small></span>
                <span className="sb-room-price tnum"><b>{rs(o.total)}</b><small className="muted">{rs(o.rate)} a night</small></span>
              </button>
            );
          })}
        </div>
        <button type="button" className="btn btn-primary btn-block" disabled={!pick} onClick={() => setStep("guest")}>{pick ? `Continue with ${rs(pick.total)}` : "Pick a room"}</button>
      </div>}

      {step === "guest" && <form className="cform" onSubmit={(e) => { e.preventDefault(); setStep("pay"); }}>
        {summary}
        <div className="field"><label htmlFor="sb-name">Full name</label><input id="sb-name" className="input" autoComplete="name" required minLength={2} value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} /></div>
        <div className="cform-two">
          <div className="field"><label htmlFor="sb-phone">Phone</label><input id="sb-phone" className="input" type="tel" autoComplete="tel" required value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} /></div>
          <div className="field"><label htmlFor="sb-email">Email</label><input id="sb-email" className="input" type="email" autoComplete="email" placeholder="For the confirmation" value={g.email} onChange={(e) => setG({ ...g, email: e.target.value })} /></div>
        </div>
        <div className="field"><label htmlFor="sb-note">Anything the hotel should know (optional)</label><input id="sb-note" className="input" maxLength={500} placeholder="Arrival time, airport pickup…" value={g.note} onChange={(e) => setG({ ...g, note: e.target.value })} /></div>
        <button className="btn btn-primary btn-block">Continue to payment</button>
      </form>}

      {step === "pay" && <form className="cform" onSubmit={send}>
        <div className="sb-bill">
          <div><span>{pick.type}</span><b className="tnum">{rs(pick.total)}</b></div>
          <small className="muted">{nice(q.from)} – {nice(q.to)} · {n} night{n > 1 ? "s" : ""} · {g.name}</small>
        </div>
        <div className="sb-qr">
          <img src={qrSrc(info.pay.qr)} alt={`Fonepay QR of ${info.pay.name}`} width={168} height={168} />
          <div className="sb-qr-text">
            <span className="small"><QrCode size={14} aria-hidden="true" /> Pay to <b>{info.pay.name}</b></span>
            {info.pay.detail ? <span className="small muted">{info.pay.detail}</span> : null}
            <ol className="small sb-how"><li>Scan with any bank or wallet app.</li><li>Pay exactly <b className="tnum">{rs(pick.total)}</b>.</li><li>Write your name in the remarks.</li><li>Upload the screenshot below.</li></ol>
          </div>
        </div>
        <label className={`sb-drop ${file ? "has" : ""}`}>
          <input type="file" accept="image/*" required onChange={(e) => setFile(e.target.files?.[0] || null)} />
          {file ? <Check size={18} aria-hidden="true" /> : <Upload size={18} aria-hidden="true" />}
          <span>{file ? <><b>{file.name}</b><small className="muted">Tap to change</small></> : <><b>Upload payment screenshot</b><small className="muted">A photo from your phone</small></>}</span>
        </label>
        <div className="field"><label htmlFor="sb-ref">Transaction ID (optional)</label><input id="sb-ref" className="input" maxLength={80} value={ref} onChange={(e) => setRef(e.target.value)} /></div>
        <button className="btn btn-primary btn-block" disabled={busy || !file}>{busy ? "Sending…" : "Send booking request"}</button>
        <span className="tiny muted">The hotel checks your payment and confirms, usually within a few hours. Your room is held until then.</span>
      </form>}

      {step === "done" && done && <div className="sb-done">
        <span className="sb-done-ico"><Check size={26} /></span>
        <b style={{ fontSize: 18 }}>Request sent</b>
        <span>Your booking code is <b className="tnum">{done.code}</b></span>
        <span className="small muted">{done.type}, {done.from} to {done.to}, {rs(done.total)}. {done.email ? `We emailed ${done.email}. ` : ""}The hotel confirms after checking your payment.</span>
      </div>}
    </section>
  );
}
