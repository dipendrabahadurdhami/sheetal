// A property's page: photos, details, price, area map, contact and visit forms, reviews and similar listings.
// Rules: the exact location stays private for sale and rent (area only, also in the Google listing data).

import { clean } from "../utils/sanitize";
import { onlineBar, useOnlineInfo } from "../components/OnlinePay";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, MapPin, Heart, Share2, BedDouble, Bath, Ruler, Compass, Car, Calendar, Layers, Phone, MessageCircle, Mail, Check, Eye, Hash, Route as RoadIcon, Sofa,
  Wallet, Navigation, Home as HomeIcon, Waves, Globe, Star, HandCoins, ShieldCheck, UtensilsCrossed, Sparkles, LayoutGrid, Info, Users, Images,  Clock, Mountain, Wifi, Zap, Droplets, Trash2, Route, Cctv, Trees, Wind, Flame, ArrowUpDown, Dumbbell, Tv, Sun, Fence, Bell, ConciergeBell, Shirt, Lock, Thermometer, Utensils } from "lucide-react";

// An icon for any detail row by its words, so details added by hand in the business panel get one too.
const ICON_RULES = [
  [/nearby|airport|temple|park|hospital|school|thamel|km\b/i, Navigation], [/night|price|rate|cost|rs\.|lakh|crore|\bcr\b|payment|fee/i, Wallet],
  [/invest|return|fund/i, HandCoins], [/location|address|area\b|place/i, MapPin], [/bed|bedroom|sleep/i, BedDouble], [/bath|toilet|shower/i, Bath],
  [/plot|aana|ropani|sq ft|sq\. ft|built|size|land/i, Ruler], [/floor|basement|roof|storey|layout/i, Layers], [/pool|jacuzzi|sauna/i, Waves],
  [/parking|car/i, Car], [/phone|call/i, Phone], [/email/i, Mail], [/website/i, Globe], [/star/i, Star], [/restaurant|dining|kitchen|food/i, UtensilsCrossed],
  [/spa|massage|wellness/i, Sparkles], [/cancel|rule|policy/i, ShieldCheck], [/guest|people|investor/i, Users], [/check-in|check-out|time|hour/i, Clock],
  [/view|mountain/i, Mountain], [/wi-?fi|internet/i, Wifi], [/project|units|houses|plots/i, LayoutGrid], [/room|suite|villa|cottage|apartment|house|home/i, HomeIcon],
];
const iconFor = (label) => (ICON_RULES.find(([re]) => re.test(label)) || [null, Info])[1];
import { AskAi } from "../components/AskAi";
import { AreaMap } from "../components/LocationMap";
import { useSEO, trackView, SITE_URL } from "../utils/seo";
import { api } from "../api/endpoints";
import { toItem, toList } from "../api/client";
import { useAsync, useMedia } from "../hooks/useAsync";
import { MiniStrip, PropMini, slimProp } from "../components/PhoneCards";
import { useApp } from "../context/AppContext";
import { Lightbox, Empty } from "../components/ui";
import { Reviews } from "../components/Forms";
import { DetailSide, kindOf } from "../components/DetailSide";
import { PropertyCard } from "../components/PropertyCard";
import { fmtPrice, images, isSold, purposeOf, specs, titleOf, fmtDate } from "../utils/format";

const AMENITY = { parking: "Parking", water_supply: "Water supply", security: "Security guard", cctv: "CCTV", power_backup: "Power backup", garden: "Garden", balcony: "Balcony", lift: "Lift", wifi: "WiFi", gym: "Gym", swimming_pool: "Swimming pool", intercom: "Intercom", air_conditioning: "Air conditioning", laundry: "Laundry", gas: "Gas line" };
// One small picture per facility (phones show these as tiles); anything unknown gets a tick.
const AMEN_ICONS = [[/park|garage/i, Car], [/electric|power|generator|inverter/i, Zap], [/water|tank|borewell/i, Droplets], [/waste|garbage|trash|drain|sewage/i, Trash2], [/road|street/i, Route], [/security|guard|gate/i, ShieldCheck], [/cctv|camera/i, Cctv], [/garden|lawn|park view|tree/i, Trees], [/wi-?fi|internet/i, Wifi], [/air cond|ac|cooling/i, Wind], [/heat|geyser|hot water|fireplace/i, Flame], [/lift|elevator/i, ArrowUpDown], [/pool|swim/i, Waves], [/gym|fitness/i, Dumbbell], [/tv|television/i, Tv], [/terrace|roof|balcony|sun/i, Sun], [/fence|boundary|wall/i, Fence], [/alarm|bell|fire/i, Bell], [/concierge|room service|reception/i, ConciergeBell], [/laundry/i, Shirt], [/lock|safe/i, Lock], [/kitchen|restaurant|dining|cafe|bar/i, Utensils], [/furnish|sofa/i, Sofa], [/spa|sauna|jacuzzi/i, Thermometer]];
// Tiles are small, so each facility gets one short word (the full name stays as the tooltip).
const AMEN_SHORT = { "Water supply": "Water", "Waste management": "Waste", "Road access": "Road", "Power backup": "Backup", "Security guard": "Security" };
const amenShort = (a) => AMEN_SHORT[a] || String(a).split(/s+/).slice(0, 2).join(" ");
const amenIcon = (name) => (AMEN_ICONS.find(([re]) => re.test(String(name))) || [])[1] || Check;
const ESSENTIALS = ["Parking", "Electricity", "Water supply", "Waste management", "Road access"];
const ytId = (u = "") => (u.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})/) || [])[1];

// Google listing card. Area only: the exact location stays private for sale and rent.
function listingSeo(p) {
  const abs = (u) => (u ? new URL(u, SITE_URL).href : undefined);
  const img = abs(images(p)[0]);
  const rent = purposeOf(p) === "Rent";
  return {
    type: "article", image: img,
    jsonLd: {
      "@context": "https://schema.org", "@type": "RealEstateListing", name: titleOf(p), url: SITE_URL + window.location.pathname, image: img, datePosted: p.created_at,
      offers: { "@type": "Offer", price: Number(rent ? p.rent_per_month || p.total_price : p.total_price) || undefined, priceCurrency: "NPR", availability: isSold(p) ? "https://schema.org/SoldOut" : "https://schema.org/InStock" },
      address: { "@type": "PostalAddress", addressLocality: p.property_location, addressRegion: p.district, addressCountry: "NP" },
    },
  };
}

export default function PropertyDetail() {
  const { id } = useParams();
  const { favs, toggleFav, toast } = useApp();
  const { data: p, loading, error } = useAsync(() => api.property(id).then(toItem), [id]);
  const [box, setBox] = useState(null);
  const [open, setOpen] = useState(null);
  const [ai, setAi] = useState(false);
  const phone = useMedia("(max-width: 600px)");
  const nav = useNavigate();
  const [slide, setSlide] = useState(0);
  useSEO(p ? titleOf(p) : "Property", p?.property_description ? String(p.property_description).replace(/<[^>]*>/g, "").slice(0, 160) : undefined, p ? listingSeo(p) : {});
  useEffect(() => { if (p?.name) trackView(window.location.pathname, p.name); }, [p?.name]);
  const related = useAsync(async () => {
    if (!p) return { items: [] };
    const purpose = purposeOf(p).toLowerCase();
    const r = toList(await api.byPurpose(purpose, 1, 9));
    return { items: r.items.filter((x) => x.id !== p.id).slice(0, 4) };
  }, [p?.id]);

  const onl = useOnlineInfo(p?.kind, p?.id);   // a project or investment that takes payment online: the phone bar opens that window
  if (loading) return <div className="container" style={{ paddingTop: 32 }}><div className="sk" style={{ height: 470, borderRadius: "var(--r-md)" }} /><div className="sk" style={{ height: 40, width: "60%", marginTop: 32 }} /></div>;
  if (error || !p) return <div className="container"><Empty title="Property not found">It may have been sold or removed. <Link to="/search">Browse other listings</Link>.</Empty></div>;

  const imgs = images(p);
  const s = specs(p);
  const purpose = purposeOf(p);
  const isRent = purpose === "Rent";
  // A stay (hotel, serviced apartment, homestay) shows the business first, then booking and a stay-style message, not the sale and rent tools.
  const isStay = String(p.kind || "").startsWith("stay") || p.price_per === "night";
  const price = isRent ? (p.rent_per_month || p.total_price) : p.total_price;
  const fav = favs.has(Number(p.id));
  const agent = p.agent;
  const amen = [...Object.keys(AMENITY).filter((k) => p[k] && p[k] !== "0" && p[k] !== "no" && typeof p[k] !== "object"), ...(Array.isArray(p.amenities) ? p.amenities : [])]
    .map((a) => (typeof a === "object" ? a.name : AMENITY[a] || a)).filter((v, i, arr) => v && arr.indexOf(v) === i);
  // Every house, flat, apartment, office and shop for sale or rent has the basic services; land, stays and investments do not list them.
  const isLand = /land|plot|field|farm/i.test(`${p.category || ""} ${p.property_type || ""}`);
  if (!isStay && !isLand && p.kind !== "invest") {
    const have = amen.map((a) => String(a).toLowerCase());
    [...ESSENTIALS].reverse().forEach((e) => { if (!have.some((h) => h === e.toLowerCase() || (e === "Electricity" && /electric|power/.test(h)) || (e === "Water supply" && /water/.test(h)))) amen.unshift(e); });
  }
  const facts = [
    [BedDouble, "Bedrooms", s.beds || null], [Bath, "Bathrooms", s.baths || null], [Ruler, "Land area", s.area],
    [Layers, "Floors", p.floors || null], [Ruler, "Built-up", p.built_up_area], [RoadIcon, "Road access", p.road_access || p.main_road_width],
    [Compass, "Facing", p.facing || p.land_facing], [Car, "Parking", typeof p.parking === "string" ? p.parking : null], [Sofa, "Furnishing", p.furnishing],
    [Calendar, "Built in", p.built_year || p.completion_year], [Hash, "Property code", p.property_code], [Eye, "Views", p.views],
  ].filter(([, , v]) => v);
  const vid = ytId(p.youtube_url || "");
  const share = async () => {
    const url = window.location.href;
    if (navigator.share) { try { await navigator.share({ title: titleOf(p), url }); } catch {} }
    else { await navigator.clipboard.writeText(url); toast("Link copied"); }
  };

  return (
    <>
      {phone ? (
        <>
          <div className="pd-hero">
            <div className="pd-slides" onScroll={(e) => setSlide(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
              {(imgs.length ? imgs : ["/demo/1.jpg"]).slice(0, 12).map((src, i) => <button key={i} type="button" className="pd-slide" aria-label="Open photo" onClick={() => setBox(i)}><img src={src} alt="" loading={i ? "lazy" : "eager"} /></button>)}
            </div>
            <button type="button" className="pd-fab pd-back" aria-label="Back" onClick={() => (window.history.length > 1 ? nav(-1) : nav("/"))}><ArrowLeft size={20} /></button>
            <div className="pd-fabs">
              <button type="button" className="pd-fab" aria-label="Share" onClick={share}><Share2 size={18} /></button>
              <button type="button" className="pd-fab" aria-label={fav ? "Remove from saved" : "Save"} onClick={() => toggleFav(p.id)}><Heart size={18} fill={fav ? "var(--c-crimson)" : "none"} color={fav ? "var(--c-crimson)" : "currentColor"} /></button>
            </div>
            {imgs.length > 1 && <span className="pd-count">{slide + 1} / {Math.min(imgs.length, 12)}</span>}
          </div>
          <div className="pd-info">
            <div className="pd-top">
              <div className="pd-price tnum">{price ? fmtPrice(price) : "Price on request"}{price && isStay ? <small> / night</small> : price && isRent ? <small> / month</small> : null}</div>
            <div className="pd-chips">
              <span className="tag tag-red">{isStay ? "Stay" : p.kind === "invest" ? "Invest" : p.kind === "project" ? "Project" : `For ${purpose}`}</span>
              {p.property_type && <span className="tag tag-line">{p.property_type}</span>}
              {isSold(p) && <span className="tag tag-line">{isRent ? "Rented out" : "Sold"}</span>}
            </div>
            </div>
            <h1 className="pd-title">{titleOf(p)}</h1>
            <div className="pd-loc"><MapPin size={14} />{p.property_location}{p.district && !String(p.property_location).includes(p.district) ? `, ${p.district}` : ""}</div>
          </div>
        </>
      ) : (
      <div className="container" style={{ paddingTop: 24 }}>
        <div className="crumbs"><Link to="/">Home</Link><span>/</span><Link to={`/${purpose.toLowerCase()}`}>{purpose === "Sale" ? "Buy" : purpose}</Link><span>/</span><span>{p.district || p.property_type}</span></div>
        <div className="row between detail-head" style={{ flexWrap: "wrap", alignItems: "center", gap: 16, marginBottom: 20 }}>
          <div className="stack" style={{ gap: 10, flex: "1 1 520px", minWidth: 0 }}>
            <h1 className="detail-title" title={titleOf(p)}>{titleOf(p)}</h1>
            <div className="row-wrap" style={{ gap: 8 }}>
              <span className="tag tag-red">{p.price_per === "night" || String(p.kind || "").startsWith("stay") ? "Stay" : p.kind === "invest" ? "Invest" : p.kind === "project" ? "Project" : `For ${purpose}`}</span>
              {p.property_type && <span className="tag tag-line">{p.property_type}</span>}
              {isSold(p) && <span className="tag tag-line">{isRent ? "Rented out" : "Sold"}</span>}
            </div>
            <span className="row muted" style={{ gap: 6 }}><MapPin size={16} color="var(--c-red)" />{p.property_location}{p.district && !String(p.property_location).includes(p.district) ? `, ${p.district}` : ""}</span>
          </div>
          <div className="row detail-actions" style={{ gap: 8 }}>
            <button className="btn btn-outline" onClick={() => setAi(true)}>Ask AI</button>
            <button className="btn btn-outline" onClick={share}><Share2 size={16} /> Share</button>
            <button className="btn btn-outline" onClick={() => toggleFav(p.id)}><Heart size={16} fill={fav ? "var(--c-red)" : "none"} color={fav ? "var(--c-red)" : "currentColor"} /> {fav ? "Saved" : "Save"}</button>
          </div>
        </div>

        {(() => {
          // The same balanced box for every listing: up to 5 photos in a fixed layout (first one big); more photos open from "All N photos".
          const list = imgs.length ? imgs : ["/demo/1.jpg"];
          const n = list.length;
          const shown = list.slice(0, 5);
          return (
            <div className={`gallery g-${shown.length}`}>
              {shown.map((src, i) => <button key={i} className="g-item" onClick={() => setBox(i)}><img src={src} alt="" loading={i ? "lazy" : "eager"} /></button>)}
              {n > 1 && <button type="button" className="g-all" onClick={() => setBox(0)}><Images size={15} /> All {n} photos</button>}
            </div>
          );
        })()}
      </div>
      )}

      {!phone && <nav className="subnav" style={{ marginTop: 24 }}>
        <div className="container">{[["overview", "Overview"], ["details", "Details"], Array.isArray(p.rooms) && p.rooms.length > 0 && ["rooms", "Rooms"], Array.isArray(p.units) && p.units.length > 0 && ["units", "Units"], amen.length > 0 && ["amenities", "Amenities"], vid && ["video", "Video"], ["location", "Location"], ["reviews", "Reviews"]].filter(Boolean).map(([k, l]) => <a key={k} href={`#${k}`}>{l}</a>)}</div>
      </nav>}

      <div className="container detail-layout" style={{ marginTop: 0 }}>
        <div>
          <section id="overview" className="detail-section" style={{ paddingTop: 32 }}>
            {phone && p.created_at && <div className="muted small" style={{ marginBottom: 10 }}>Listed {fmtDate(p.created_at)}</div>}
            {!phone && <div className="row-wrap" style={{ gap: 28, marginBottom: 24 }}>
              {s.beds > 0 && <span className="row"><BedDouble size={20} strokeWidth={1.4} />{s.beds} bedrooms</span>}
              {s.baths > 0 && <span className="row"><Bath size={20} strokeWidth={1.4} />{s.baths} bathrooms</span>}
              {s.area && <span className="row"><Ruler size={20} strokeWidth={1.4} />{s.area}</span>}
              {p.created_at && <span className="row muted small">Listed {fmtDate(p.created_at)}</span>}
            </div>}
            {p.property_highlights && <div className="card card-pad prose" style={{ background: "var(--surface)", borderColor: "transparent", marginBottom: 24 }} dangerouslySetInnerHTML={{ __html: clean(p.property_highlights) }} />}
            {p.property_description && <Clamp on={phone && String(p.property_description).replace(/<[^>]*>/g, "").length > 380}><div className="prose" dangerouslySetInnerHTML={{ __html: clean(p.property_description) }} /></Clamp>}
            {p.other_description && <div className="prose" dangerouslySetInnerHTML={{ __html: clean(p.other_description) }} />}
          </section>

          <section id="details" className="detail-section">
            <h3>Property details</h3>
            <div className="facts">{facts.map(([I, l, v]) => <div key={l}><I size={18} strokeWidth={1.6} aria-hidden="true" /><span>{l}</span><b className="tnum">{v}</b></div>)}</div>
          </section>

          {amen.length > 0 && (
            <section id="amenities" className="detail-section">
              <h3>What this place offers</h3>
              <div className={`amenities${phone ? " amen-tiles" : ""}`} {...(phone ? { style: { "--n": Math.min(amen.length, 5) } } : {})}>{amen.map((a) => { const AI = phone ? amenIcon(a) : Check; return <div key={a} title={a}><AI size={phone ? 20 : 18} strokeWidth={1.6} /><span>{phone ? amenShort(a) : a}</span></div>; })}</div>
            </section>
          )}

          <MoreDetails p={p} />
          <ProjectUnits p={p} />
          <StayRooms p={p} />

          {vid && (
            <section id="video" className="detail-section">
              <h3>Video tour</h3>
              <div style={{ aspectRatio: "16/9", borderRadius: "var(--r-md)", overflow: "hidden" }}>
                <iframe title="Video tour" src={`https://www.youtube-nocookie.com/embed/${vid}`} style={{ width: "100%", height: "100%", border: 0 }} allowFullScreen />
              </div>
            </section>
          )}

          <section id="location" className="detail-section">
            <h3>Location</h3>
            <p className="muted" style={{ marginBottom: 16 }}>{p.property_location}{p.district ? `, ${p.district}` : ""}</p>
            <AreaMap lat={p.latitude ?? p.lat} lng={p.longitude ?? p.lng} seed={p.property_code || p.id} area={p.property_location} shifted={!!p.location_approximate} />
          </section>

          <section id="reviews" className="detail-section">
            <h3>Reviews</h3>
            <Reviews type="property" id={p.id} />
          </section>

        </div>

        {/* Price, the business and one main action stay in view on the right while the details scroll (computers). Each action opens its own window. */}
        <aside className="detail-aside">
          <DetailSide p={p} price={price} unit={isStay ? "/ night" : isRent ? "/ month" : ""} open={open} setOpen={setOpen} InvestForm={InvestForm} />
        </aside>
      </div>

      {related.data?.items?.length > 0 && (
        <section className="container section-sm">
          <h2 style={{ marginBottom: 28 }}>Similar properties</h2>
          {phone
            ? <MiniStrip count={related.data.items.length}>{related.data.items.map((r) => <PropMini key={r.id} p={slimProp(r)} />)}</MiniStrip>
            : <div className="grid-cards">{related.data.items.map((r) => <PropertyCard key={r.id} p={r} />)}</div>}
        </section>
      )}

      {!phone && <div className="pa-listbar" role="group" aria-label="Contact">
        <a className="pa-sq" href={`tel:${agent?.phone || "+9779801136817"}`} aria-label="Call"><Phone size={20} /></a>
        <a className="pa-sq" href={`https://wa.me/${String(agent?.whatsapp || "9779801136817").replace(/\D/g, "")}?text=${encodeURIComponent(`Hello, I am asking about ${titleOf(p)} (#${p.property_code || p.id})`)}`} target="_blank" rel="noreferrer" aria-label="WhatsApp"><MessageCircle size={20} /></a>
        <button type="button" className="btn btn-primary" onClick={() => setOpen(isSold(p) ? "message" : onlineBar(kindOf(p), onl)?.[0] || { stay: "book", invest: p.raise_funds ? "invest" : "message", project: "visit" }[kindOf(p)] || "visit")}>
          {isSold(p) ? "Ask about similar" : onlineBar(kindOf(p), onl)?.[1] || { stay: "Book or ask", invest: p.raise_funds ? "Invest now" : "Ask about investing", project: "Book a site visit" }[kindOf(p)] || "Book a site visit"}</button>
      </div>}

      {box !== null && <Lightbox images={imgs} index={box} onClose={() => setBox(null)} />}
      {ai && <AskAi open={ai} onClose={() => setAi(false)} start={p} />}
    </>
  );
}

// Phones: a long description shows its first lines, with "Read more" to open the rest.
function Clamp({ on, children }) {
  const [open, setOpen] = useState(false);
  if (!on) return children;
  return <div className={`pd-clamp${open ? " open" : ""}`}>{children}{!open && <button type="button" className="pd-more" onClick={() => setOpen(true)}>Read more</button>}</div>;
}

// Rooms, beds, bathrooms and the other stay details the host chose in the listing form (business panel).
function StayRooms({ p }) {
  const rooms = Array.isArray(p.rooms) ? p.rooms : [];
  const sleeping = Array.isArray(p.sleeping) ? p.sleeping : [];
  const arr = (x) => (Array.isArray(x) ? x : []).filter(Boolean);
  const lists = [["Bathroom", [p.bathroom_type, ...arr(p.bathroom_items)]], ["Kitchen and dining", p.kitchen], ["Views", p.views], ["Safety", p.safety], ["Accessibility", p.accessibility], ["House rules", p.house_rules]]
    .map(([l, x]) => [l, arr(x)]).filter(([, x]) => x.length);
  const times = [p.check_in && `Check-in from ${p.check_in}`, p.check_out && `check-out by ${p.check_out}`, p.cancellation && `${p.cancellation} cancellation`].filter(Boolean).join(" · ");
  if (!rooms.length && !sleeping.length && !lists.length && !times) return null;
  const bedText = (r) => [r.bed && (r.beds > 1 ? `${r.beds} × ${r.bed} bed` : `${r.bed} bed`), r.bathroom && `${r.bathroom} bathroom`].filter(Boolean).join(" · ");
  return (
    <section id="rooms" className="detail-section">
      <h3>{rooms.length ? "Rooms" : "Where you'll sleep"}</h3>
      {rooms.length > 0 && <div className="facts">{rooms.map((r, i) => (
        <div key={i}><BedDouble size={18} strokeWidth={1.6} aria-hidden="true" /><span>{[r.type, r.count > 1 && `${r.count} rooms`].filter(Boolean).join(" · ")}</span>
          <b>{[bedText(r), r.guests && `up to ${r.guests} guests`, r.view, r.size && `${r.size} sq ft`, Number(r.price) > 0 && `${fmtPrice(r.price)} / night`].filter(Boolean).join(" · ")}</b>
          {arr(r.amenities).length > 0 && <small className="muted">{arr(r.amenities).join(", ")}</small>}</div>
      ))}</div>}
      {sleeping.length > 0 && <div className="facts">{sleeping.map((r, i) => <div key={i}><span>{r.room}</span><b>{bedText(r)}</b></div>)}</div>}
      {lists.map(([l, x]) => <div key={l} style={{ marginTop: 16 }}><b className="small">{l}</b><div className="amenities">{x.map((a) => <div key={a}><Check size={18} />{a}</div>)}</div></div>)}
      {times && <p className="muted small" style={{ marginTop: 12 }}>{times}</p>}
    </section>
  );
}

// A project's unit types: type, how many, size and price ("Price on request" when the business left it empty).
function ProjectUnits({ p }) {
  const units = (Array.isArray(p.units) ? p.units : []).filter((u) => u && u.type);
  if (!units.length) return null;
  return (
    <section id="units" className="detail-section">
      <h3>Units</h3>
      <div className="facts">{units.map((u, i) => (
        <div key={i}><HomeIcon size={18} strokeWidth={1.6} aria-hidden="true" /><span>{[u.type, Number(u.count) > 1 && `${u.count} units`].filter(Boolean).join(" · ")}</span>
          <b>{[Number(u.size) > 0 && `${Number(u.size).toLocaleString("en-IN")} sq ft`, fmtPrice(u.price)].filter(Boolean).join(" · ")}</b></div>
      ))}</div>
    </section>
  );
}

// Invest online: shown when the business switched on "Raise funds online". The pledge (amount and contact) goes to the business, which
// sends the agreement and payment details; nothing is charged here.
function InvestForm({ p }) {
  const [f, setF] = useState({ amount: "", name: "", phone: "", email: "", note: "", website: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const send = async (e) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { const r = await api.invest(p.id, { ...f, amount: Number(String(f.amount).replace(/\D/g, "")) }); setMsg(r?.message || "Thank you. Your pledge is recorded."); }
    catch (x) { setErr(x.errors ? Object.values(x.errors).flat()[0] : x.message); }
    finally { setBusy(false); }
  };
  if (msg) return <div className="invest-done"><Check size={22} /><p className="small">{msg}</p></div>;
  return (
    <form className="stack invest-form" style={{ gap: 10 }} onSubmit={send}>
      <label className="field"><span className="small">Amount (Rs.)</span><input className="input tnum" inputMode="numeric" required placeholder="e.g. 5,00,000" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d,]/g, "") })} /></label>
      <input className="input" required minLength={2} maxLength={80} placeholder="Your name" autoComplete="name" value={f.name} onChange={set("name")} />
      <input className="input" type="tel" required placeholder="Phone" autoComplete="tel" value={f.phone} onChange={set("phone")} />
      <input className="input" type="email" placeholder="Email (optional)" autoComplete="email" value={f.email} onChange={set("email")} />
      <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="sr-only" value={f.website} onChange={set("website")} />
      {err && <p className="error small" style={{ margin: 0 }}>{err}</p>}
      <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "Sending…" : "Pledge to invest"}</button>
      <p className="tiny muted" style={{ margin: 0 }}>No payment now. The business calls you with the agreement and how to pay.</p>
    </form>
  );
}

// The extra facts the listing form asks for each type (floor, society fee, land shape…) and fields Sheetal added.
function MoreDetails({ p }) {
  const rows = (Array.isArray(p.more) ? p.more : []).filter((r) => Array.isArray(r) && r[0] && r[1]);
  if (!rows.length) return null;
  return (
    <section id="more" className="detail-section">
      <h3>More details</h3>
      <div className="facts">{rows.map(([l, v]) => { const I = iconFor(`${l} ${v}`); return <div key={l}><I size={18} strokeWidth={1.6} aria-hidden="true" /><span>{l}</span><b>{v}</b></div>; })}</div>
    </section>
  );
}
