// The small shop-style card used on phones (three across): picture, price, title, place, and a heart to save it.
// Used by the phone home page and the phone search results, so a card looks the same everywhere.

import { useState } from "react";
import { Link } from "react-router-dom";
import { LoopStrip } from "./PhoneApp";
import { fmtPrice, images, isSold, linkOf, purposeOf, smallThumb, titleOf } from "../utils/format";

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

/** A sideways row of small cards. With three or more it goes round like a circle (no end); with one or two they share the width. */
export function MiniStrip({ count, loop = true, className = "pa-minis", children }) {
  const n = Math.min(count, 3);
  return loop && count >= 3 ? <LoopStrip className={className} data-n={n}>{children}</LoopStrip> : <div className={className} data-n={n}>{children}</div>;
}
