// The small shop-style card used on phones (three across): picture, price, title, place, and a heart to save it.
// Used by the phone home page and the phone search results, so a card looks the same everywhere.

import { useState } from "react";
import { Link } from "react-router-dom";
import { LoopStrip } from "./PhoneApp";
import { BedDouble, Bath, Ruler, MapPin } from "lucide-react";
import { fmtPrice, images, isSold, linkOf, purposeOf, smallThumb, specs, titleOf } from "../utils/format";

/** Only what a small card shows (also what the home page keeps on the phone). */
export const slimProp = (p) => {
  const rent = purposeOf(p) === "Rent";
  return { id: p.id, t: titleOf(p), l: linkOf(p), img: p.thumbnail || images(p)[0] || "", price: rent ? (p.rent_per_month || p.total_price || p.price) : (p.total_price || p.price), per: rent ? (p.price_per === "night" ? "/ night" : "/ month") : "", loc: p.property_location || "", sold: !!isSold(p) };
};

export function MiniSkeleton({ n = 3 }) {
  return Array.from({ length: n }, (_, i) => <div key={i} className="pa-mini"><div className="pa-mini-img sk" /><div className="sk" style={{ height: 11, width: "70%", marginTop: 7 }} /><div className="sk" style={{ height: 10, width: "50%", marginTop: 5 }} /></div>);
}

export function PropMini({ p }) {
  const sm = smallThumb(p.img);
  const [smBad, setSmBad] = useState(false);
  return (
    <div className="pa-mini">
      <Link to={p.l} className="pa-mini-img">
        {p.img ? <img src={p.img} alt="" loading="lazy" decoding="async" {...(sm && !smBad ? { srcSet: `${sm} 400w, ${p.img} 800w`, sizes: "(max-width: 600px) 34vw, 220px", onError: () => setSmBad(true) } : {})} /> : null}
        {p.sold && <span className="pa-mini-sold">Sold</span>}
      </Link>
      <Link to={p.l} className="pa-mini-t"><b className="tnum">{p.pt || fmtPrice(p.price)}{p.per && <small> {p.per}</small>}</b><span>{p.t}</span>{p.loc && <em>{p.loc}</em>}</Link>
    </div>
  );
}

/** One property as a row: photo on the left, price, title, place and the main numbers on the right (the "List" view on a phone). */
export function PropRow({ p, m: slim }) {
  const m = slim || slimProp(p), s = p ? specs(p) : {}, sm = smallThumb(m.img);
  const [smBad, setSmBad] = useState(false);
  return (
    <Link to={m.l} className="pa-prow">
      <span className="pa-prow-img">
        {m.img ? <img src={m.img} alt="" loading="lazy" decoding="async" {...(sm && !smBad ? { srcSet: `${sm} 400w, ${m.img} 800w`, sizes: "40vw", onError: () => setSmBad(true) } : {})} /> : null}
        {m.sold && <span className="pa-mini-sold">Sold</span>}
      </span>
      <span className="pa-prow-t">
        <b className="tnum">{m.pt || fmtPrice(m.price)}{m.per && <small> {m.per}</small>}</b>
        <span className="pa-prow-n">{m.t}</span>
        {m.loc && <em><MapPin size={12} />{m.loc}</em>}
        <span className="pa-prow-s">
          {s.beds > 0 && <i><BedDouble size={13} />{s.beds}</i>}
          {s.baths > 0 && <i><Bath size={13} />{s.baths}</i>}
          {s.area && <i><Ruler size={13} />{s.area}</i>}
          {!s.beds && p?.property_type && <i>{p.property_type}</i>}
        </span>
      </span>
    </Link>
  );
}

/** The loading shape of the list view: the same rows, so nothing jumps when the real ones arrive. */
export function RowSkeleton({ n = 8 }) {
  return Array.from({ length: n }, (_, i) => (
    <div key={i} className="pa-prow pa-prow-sk" aria-hidden="true">
      <span className="pa-prow-img sk" />
      <span className="pa-prow-t">
        <span className="sk" style={{ display: "block", height: 16, width: "42%" }} />
        <span className="sk" style={{ display: "block", height: 12, width: "92%", marginTop: 6 }} />
        <span className="sk" style={{ display: "block", height: 12, width: "68%" }} />
        <span className="sk" style={{ display: "block", height: 11, width: "36%", marginTop: 4 }} />
      </span>
    </div>
  ));
}

/** The phone's chosen way to show results: a list of rows (the default) or the small grid. Remembered on the phone. */
export function usePview() {
  const [v, setV] = useState(() => { try { return localStorage.getItem("sheetal.phoneview") === "grid" ? "grid" : "list"; } catch { return "list"; } });
  const flip = () => setV((x) => { const n = x === "list" ? "grid" : "list"; try { localStorage.setItem("sheetal.phoneview", n); } catch { /* fine */ } return n; });
  return [v, flip];
}

/** A sideways row of small cards. With three or more it goes round like a circle (no end); with one or two they share the width. */
export function MiniStrip({ count, loop = true, className = "pa-minis", children }) {
  const n = Math.min(count, 3);
  return loop && count >= 3 ? <LoopStrip className={className} data-n={n}>{children}</LoopStrip> : <div className={className} data-n={n}>{children}</div>;
}
