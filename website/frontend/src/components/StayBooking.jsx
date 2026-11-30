// Book a stay online: the box on a hotel or stay listing (PropertyDetail.jsx) for guests, no sign-in needed.
// Where it fits: shows only when the listing's business has rooms set up in its Hotel app; otherwise the listing keeps Enquire / Call / WhatsApp.
// How it works (business API, apps/hotel/backend/public.routes.ts): 1 dates and guests -> free room types with the night price and total from the
// hotel's calendar; 2 the guest's name and phone; 3 pay the business's Fonepay QR and upload the screenshot; 4 a booking code. The booking is
// "requested" and holds the room until the front desk checks the payment and confirms it (the guest gets an email both ways).
// Rules: the price always comes from the server; dates in the past, closed nights and full rooms are refused there too; no card or wallet
// details are ever asked; the QR shown is the business's own when it collects its own money.

import { useEffect, useState } from "react";
import { CalendarCheck, Check, ChevronLeft, QrCode, Upload } from "lucide-react";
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

export function StayBooking({ listingId }) {
  const { user, toast } = useApp();
  const [info, setInfo] = useState(null);
  const [step, setStep] = useState("dates");
  const [q, setQ] = useState({ from: day(1), to: day(2), adults: 2, children: 0 });
  const [options, setOptions] = useState(null);
  const [pick, setPick] = useState(null);
  const [g, setG] = useState({ name: user?.user_name || "", phone: user?.phone || "", email: user?.email || "", note: "" });
  const [file, setFile] = useState(null);
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  useEffect(() => { let gone = false; call("GET", `/public/stays/${listingId}`).then((r) => !gone && setInfo(r.data)).catch(() => !gone && setInfo({ bookable: false })); return () => { gone = true; }; }, [listingId]);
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
  const back = (to) => <button type="button" className="btn btn-ghost btn-sm" onClick={() => setStep(to)} style={{ alignSelf: "flex-start" }}><ChevronLeft size={15} /> Back</button>;

  return (
    <section className="stack" style={{ gap: 12 }} aria-labelledby="book-h">
      <h3 id="book-h" style={{ margin: 0, fontSize: 18, display: "flex", alignItems: "center", gap: 8 }}><CalendarCheck size={18} /> Book online</h3>

      {step === "dates" && <form className="cform" onSubmit={find}>
        <div className="cform-two compact">
          <div className="field"><label htmlFor="sb-from">Check-in</label><input id="sb-from" className="input" type="date" min={day(0)} value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value, to: e.target.value >= q.to ? day(Math.round((new Date(e.target.value) - new Date(day(0))) / 864e5) + 1) : q.to })} required /></div>
          <div className="field"><label htmlFor="sb-to">Check-out</label><input id="sb-to" className="input" type="date" min={q.from} value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value })} required /></div>
        </div>
        <div className="cform-two compact">
          <div className="field"><label htmlFor="sb-ad">Adults</label><input id="sb-ad" className="input" type="number" min={1} max={20} value={q.adults} onChange={(e) => setQ({ ...q, adults: Math.max(1, Number(e.target.value) || 1) })} /></div>
          <div className="field"><label htmlFor="sb-ch">Children</label><input id="sb-ch" className="input" type="number" min={0} max={20} value={q.children} onChange={(e) => setQ({ ...q, children: Math.max(0, Number(e.target.value) || 0) })} /></div>
        </div>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "Checking…" : "See rooms and prices"}</button>
      </form>}

      {step === "rooms" && <div className="stack" style={{ gap: 10 }}>
        {back("dates")}
        <span className="small muted">{q.from} to {q.to} · {q.adults} adult{q.adults > 1 ? "s" : ""}{q.children ? ` · ${q.children} child${q.children > 1 ? "ren" : ""}` : ""}</span>
        {!options?.length && <p className="muted small">No rooms are set up for online booking yet. Send a message instead.</p>}
        {options?.map((o) => {
          const ok = o.free > 0 && o.fits;
          const why = o.closed ? "Closed on some of these nights" : o.minNights ? `At least ${o.minNights} nights` : !o.fits ? `Up to ${o.maxGuests} guests` : o.free < 1 ? "Full for these dates" : `${o.free} left`;
          return (
            <button key={`${o.branchId}-${o.type}`} type="button" disabled={!ok} aria-pressed={pick?.type === o.type && pick?.branchId === o.branchId} onClick={() => setPick(o)}
              className={`chip ${pick?.type === o.type && pick?.branchId === o.branchId ? "active" : ""}`} style={{ height: "auto", padding: "12px 14px", justifyContent: "space-between", width: "100%", textAlign: "left", opacity: ok ? 1 : 0.6 }}>
              <span><b>{o.type}</b><br /><span className="small muted">{why}</span></span>
              <span className="tnum" style={{ textAlign: "right" }}><b>{rs(o.total)}</b><br /><span className="small muted">{rs(o.rate)} a night</span></span>
            </button>
          );
        })}
        <button type="button" className="btn btn-primary btn-block" disabled={!pick} onClick={() => setStep("guest")}>Continue</button>
      </div>}

      {step === "guest" && <form className="cform" onSubmit={(e) => { e.preventDefault(); setStep("pay"); }}>
        {back("rooms")}
        <div className="field"><label htmlFor="sb-name">Full name</label><input id="sb-name" className="input" autoComplete="name" required minLength={2} value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} /></div>
        <div className="cform-two compact">
          <div className="field"><label htmlFor="sb-phone">Phone</label><input id="sb-phone" className="input" type="tel" autoComplete="tel" required value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} /></div>
          <div className="field"><label htmlFor="sb-email">Email (for the confirmation)</label><input id="sb-email" className="input" type="email" autoComplete="email" value={g.email} onChange={(e) => setG({ ...g, email: e.target.value })} /></div>
        </div>
        <div className="field"><label htmlFor="sb-note">Anything the hotel should know (optional)</label><input id="sb-note" className="input" maxLength={500} value={g.note} onChange={(e) => setG({ ...g, note: e.target.value })} /></div>
        <button className="btn btn-primary btn-block">Continue to payment</button>
      </form>}

      {step === "pay" && <form className="cform" onSubmit={send}>
        {back("guest")}
        <div className="card card-pad stack" style={{ gap: 8, textAlign: "center" }}>
          <span className="small muted">{pick.type} · {q.from} to {q.to}</span>
          <b className="tnum" style={{ fontSize: 22 }}>{rs(pick.total)}</b>
          <img src={qrSrc(info.pay.qr)} alt={`Fonepay QR of ${info.pay.name}`} width={200} height={200} style={{ margin: "0 auto", background: "#FFFFFF", padding: 6, borderRadius: 10, border: "1px solid var(--line)" }} />
          <span className="small"><QrCode size={13} /> <b>{info.pay.name}</b>{info.pay.detail ? <><br />{info.pay.detail}</> : null}</span>
          <span className="small muted">Scan with any bank or wallet app, pay exactly {rs(pick.total)}, and write your name in the remarks.</span>
        </div>
        <div className="field"><label htmlFor="sb-proof">Payment screenshot</label><input id="sb-proof" className="input" style={{ paddingTop: 10 }} type="file" accept="image/*" required onChange={(e) => setFile(e.target.files?.[0] || null)} /></div>
        <div className="field"><label htmlFor="sb-ref">Transaction ID (optional)</label><input id="sb-ref" className="input" maxLength={80} value={ref} onChange={(e) => setRef(e.target.value)} /></div>
        <button className="btn btn-primary btn-block" disabled={busy || !file}><Upload size={16} /> {busy ? "Sending…" : "Send booking request"}</button>
        <span className="tiny muted">The hotel checks your payment and confirms, usually within a few hours. Your room is held until then.</span>
      </form>}

      {step === "done" && done && <div className="stack" style={{ gap: 8, textAlign: "center" }}>
        <Check size={28} style={{ margin: "0 auto", color: "var(--c-red)" }} />
        <b style={{ fontSize: 18 }}>Request sent</b>
        <span>Your booking code is <b className="tnum">{done.code}</b>.</span>
        <span className="small muted">{done.type}, {done.from} to {done.to}, {rs(done.total)}. {done.email ? `We emailed ${done.email}. ` : ""}The hotel confirms after checking your payment.</span>
      </div>}
    </section>
  );
}
