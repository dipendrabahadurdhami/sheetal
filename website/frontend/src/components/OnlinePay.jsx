// Reserve a project unit and invest online: the two windows of a project or investment listing (DetailSide.jsx), for visitors, no sign-in needed.
// Where it fits: shows only when the listing's business switched the way on in its panel (Projects → Reserve online, Investors → Invest online); otherwise the
// listing keeps Book a site visit / Ask. Looks and steps like the stay booking (StayBooking.jsx), and uses its styles.
// How it works (business API, apps/projects and apps/investments backend public.routes.ts): ReserveUnit: 1 pick a free unit (price and the booking amount come
// from the server), 2 your details, 3 pay the business's Fonepay QR and upload the screenshot, 4 a reference. InvestOnline: 1 amount and details, 2 pay and
// upload the screenshot, 3 done. The request waits as "requested" until the business sees the money and confirms (the buyer is emailed both ways).
// Rules: prices and amounts are always checked on the server; no card or wallet details are ever asked; the QR shown is the business's own when it collects its own money.

import { useEffect, useState } from "react";
import { Check, QrCode, Upload } from "lucide-react";
import { useApp } from "../context/AppContext";

const WEB_API = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");
// The business API: set it with VITE_BUSINESS_API_URL, else it is worked out from the website API's address (live, test copy and this computer).
const BIZ_API = (import.meta.env.VITE_BUSINESS_API_URL || WEB_API.replace("/api/website/", "/api/business/").replace("://api.", "://api-business.").replace(":4000/", ":4001/")).replace(/\/+$/, "");

async function call(method, path, body) {
  const r = await fetch(`${BIZ_API}${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.errors && Object.values(j.errors).flat()[0]) || j.message || "Something went wrong. Try again.");
  return j;
}
const rs = (n) => `Rs. ${Number(n || 0).toLocaleString("en-IN")}`;
const toBase64 = (file) => new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = fail; r.readAsDataURL(file); });
const qrSrc = (qr) => (/^https?:\/\//.test(qr) || qr.startsWith("/") ? qr : `/${qr}`);

/** What a project or investment listing offers online (null while loading or with no listing; { on: false } when the business has not switched it on). */
export function useOnlineInfo(kind, listingId) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    if (!listingId || !["project", "invest"].includes(kind)) { setInfo(null); return undefined; }
    let gone = false;
    call("GET", `/public/${kind === "project" ? "projects" : "invest"}/${listingId}`)
      .then((r) => !gone && setInfo({ ...r.data, on: kind === "project" ? !!r.data.reservable : !!r.data.investable }))
      .catch(() => !gone && setInfo({ on: false }));
    return () => { gone = true; };
  }, [kind, listingId]);
  return info;
}

/** The phone bar's button for a project or investment that takes online payment: [window, label], else null (the page keeps its usual button). */
export const onlineBar = (kind, info) => (!info?.on ? null : kind === "project" ? ["reserve", "Reserve a unit"] : kind === "invest" ? ["investpay", "Invest now"] : null);

/** The "pay the QR and upload the screenshot" part both windows share. */
function PayStep({ pay, amount, bill, file, setFile, refId, setRef, busy, onSubmit, label, note }) {
  return (
    <form className="cform" onSubmit={onSubmit}>
      <div className="sb-bill"><div><span>{bill[0]}</span><b className="tnum">{rs(amount)}</b></div><small className="muted">{bill[1]}</small></div>
      <div className="sb-qr">
        <img src={qrSrc(pay.qr)} alt={`Fonepay QR of ${pay.name}`} width={168} height={168} />
        <div className="sb-qr-text">
          <span className="small"><QrCode size={14} aria-hidden="true" /> Pay to <b>{pay.name}</b></span>
          {pay.detail ? <span className="small muted">{pay.detail}</span> : null}
          <ol className="small sb-how"><li>Scan with any bank or wallet app.</li><li>Pay exactly <b className="tnum">{rs(amount)}</b>.</li><li>Write your name in the remarks.</li><li>Upload the screenshot below.</li></ol>
        </div>
      </div>
      <label className={`sb-drop ${file ? "has" : ""}`}>
        <input type="file" accept="image/*" required onChange={(e) => setFile(e.target.files?.[0] || null)} />
        {file ? <Check size={18} aria-hidden="true" /> : <Upload size={18} aria-hidden="true" />}
        <span>{file ? <><b>{file.name}</b><small className="muted">Tap to change</small></> : <><b>Upload payment screenshot</b><small className="muted">A photo from your phone</small></>}</span>
      </label>
      <div className="field"><label htmlFor="op-ref">Transaction ID (optional)</label><input id="op-ref" className="input" maxLength={80} value={refId} onChange={(e) => setRef(e.target.value)} /></div>
      <button className="btn btn-primary btn-block" disabled={busy || !file}>{busy ? "Sending…" : label}</button>
      <span className="tiny muted">{note}</span>
    </form>
  );
}

const Details = ({ g, setG, ask, next }) => (
  <>
    <div className="field"><label htmlFor="op-name">Full name</label><input id="op-name" className="input" autoComplete="name" required minLength={2} maxLength={80} value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} /></div>
    <div className="cform-two">
      <div className="field"><label htmlFor="op-phone">Phone</label><input id="op-phone" className="input" type="tel" autoComplete="tel" required minLength={6} value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} /></div>
      <div className="field"><label htmlFor="op-email">Email</label><input id="op-email" className="input" type="email" autoComplete="email" placeholder={ask} value={g.email} onChange={(e) => setG({ ...g, email: e.target.value })} /></div>
    </div>
    {next}
  </>
);

/** Reserve a free unit of a project: pick the unit, pay the booking amount, upload the screenshot. */
export function ReserveUnit({ listingId, info }) {
  const { user, toast } = useApp();
  const [step, setStep] = useState("unit");
  const [unit, setUnit] = useState(null);
  const [g, setG] = useState({ name: user?.user_name || "", phone: user?.phone || "", email: user?.email || "", note: "" });
  const [file, setFile] = useState(null);
  const [refId, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  if (!info?.on) return null;
  const send = async (e) => {
    e.preventDefault();
    if (!file) return toast("Upload the payment screenshot first.");
    setBusy(true);
    try {
      const r = await call("POST", `/public/projects/${listingId}/reserve`, { unitId: unit.id, name: g.name, phone: g.phone, email: g.email, note: g.note, ref: refId, proof: await toBase64(file) });
      setDone(r.data); setStep("done"); toast(r.message);
    } catch (x) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <section className="sb" aria-label="Reserve a unit">
      {step === "unit" && <div className="stack" style={{ gap: 12 }}>
        <div className="sb-rooms" role="radiogroup" aria-label="Units">
          {info.units.map((u) => {
            const on = unit?.id === u.id;
            return (
              <button key={u.id} type="button" role="radio" aria-checked={on} onClick={() => setUnit(u)} className={`sb-room ${on ? "on" : ""}`}>
                <span className="sb-radio" aria-hidden="true" />
                <span className="sb-room-name"><b>{u.block}{u.no} · {u.type}</b><small className="muted">{u.sizeSqft ? `${Number(u.sizeSqft).toLocaleString("en-IN")} sq ft · ` : ""}Available</small></span>
                <span className="sb-room-price tnum"><b>{rs(u.price)}</b><small className="muted">Pay {rs(u.token)} now</small></span>
              </button>
            );
          })}
        </div>
        <button type="button" className="btn btn-primary btn-block" disabled={!unit} onClick={() => setStep("guest")}>{unit ? `Reserve ${unit.block}${unit.no}: pay ${rs(unit.token)}` : "Pick a unit"}</button>
      </div>}

      {step === "guest" && <form className="cform" onSubmit={(e) => { e.preventDefault(); setStep("pay"); }}>
        <div className="sb-sum"><span>Unit {unit.block}{unit.no} · {unit.type} · {rs(unit.price)}</span><button type="button" className="link small" onClick={() => setStep("unit")}>Change</button></div>
        <Details g={g} setG={setG} ask="For the confirmation" next={<>
          <div className="field"><label htmlFor="op-note">Anything the developer should know (optional)</label><input id="op-note" className="input" maxLength={500} value={g.note} onChange={(e) => setG({ ...g, note: e.target.value })} /></div>
          <button className="btn btn-primary btn-block">Continue to payment</button></>} />
      </form>}

      {step === "pay" && <PayStep pay={info.pay} amount={unit.token} bill={[`Booking amount for ${unit.block}${unit.no}`, `Unit price ${rs(unit.price)} · the rest is paid as the developer agrees with you · ${g.name}`]}
        file={file} setFile={setFile} refId={refId} setRef={setRef} busy={busy} onSubmit={send} label="Send reservation request"
        note="The developer checks your payment and confirms, usually within a day. The unit is kept for you until then." />}

      {step === "done" && done && <div className="sb-done">
        <span className="sb-done-ico"><Check size={26} /></span>
        <b style={{ fontSize: 18 }}>Request sent</b>
        <span>Your reference is <b className="tnum">{done.code}</b></span>
        <span className="small muted">Unit {done.unit} ({done.type}), booking amount {rs(done.token)}. {done.email ? `We emailed ${done.email}. ` : ""}The developer confirms after checking your payment.</span>
      </div>}
    </section>
  );
}

/** Invest in an investment listing: amount and details, then pay the QR and upload the screenshot. */
export function InvestOnline({ listingId, info }) {
  const { user, toast } = useApp();
  const [step, setStep] = useState("amount");
  const [g, setG] = useState({ name: user?.user_name || "", phone: user?.phone || "", email: user?.email || "" });
  const [amount, setAmount] = useState("");
  const [file, setFile] = useState(null);
  const [refId, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  if (!info?.on) return null;
  const n = Number(String(amount).replace(/\D/g, "")) || 0;
  const bad = n < info.min ? `The smallest amount is ${rs(info.min)}.` : info.target > 0 && n > info.target ? `The most is ${rs(info.target)}.` : "";
  const send = async (e) => {
    e.preventDefault();
    if (!file) return toast("Upload the payment screenshot first.");
    setBusy(true);
    try {
      const r = await call("POST", `/public/invest/${listingId}/invest`, { ...g, amount: n, ref: refId, proof: await toBase64(file) });
      setDone(r.data); setStep("done"); toast(r.message);
    } catch (x) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <section className="sb" aria-label="Invest online">
      {step === "amount" && <form className="cform" onSubmit={(e) => { e.preventDefault(); if (!bad) setStep("pay"); }}>
        <div className="field"><label htmlFor="op-amount">Amount to invest (Rs.)</label>
          <input id="op-amount" className="input tnum" inputMode="numeric" required placeholder={`e.g. ${Number(Math.max(info.min, 100000)).toLocaleString("en-IN")}`} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d,]/g, ""))} />
          {n > 0 && bad ? <small className="error">{bad}</small> : <small className="muted">{info.min > 0 ? `From ${rs(info.min)}.` : ""}</small>}</div>
        <Details g={g} setG={setG} ask="For the confirmation" next={<button className="btn btn-primary btn-block" disabled={!n || !!bad}>{n ? `Continue with ${rs(n)}` : "Enter an amount"}</button>} />
      </form>}

      {step === "pay" && <PayStep pay={info.pay} amount={n} bill={["Your investment", `${info.title} · ${g.name}`]} file={file} setFile={setFile} refId={refId} setRef={setRef} busy={busy} onSubmit={send}
        label="Send investment request" note="The business checks your payment and confirms, usually within a day. You get an email both ways." />}

      {step === "done" && done && <div className="sb-done">
        <span className="sb-done-ico"><Check size={26} /></span>
        <b style={{ fontSize: 18 }}>Request sent</b>
        <span>Investment of <b className="tnum">{rs(done.amount)}</b></span>
        <span className="small muted">{done.email ? `We emailed ${done.email}. ` : ""}The business confirms after checking your payment.</span>
      </div>}
    </section>
  );
}
