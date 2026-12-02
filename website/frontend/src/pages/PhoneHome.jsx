// The home page on a phone (up to 600 px wide). Built like a shop app: a banner at the very top with nothing written on it,
// a pull-down menu, search and filters under the banner, and small cards (three across) that load only when you scroll to them.
// How it fast: what is on the first screen is drawn at once; every row below fetches only when it is near the screen, and each
// answer is kept on the phone, so the next visit shows it instantly while the fresh copy loads quietly behind it.
// Where it fits: App.jsx shows HomeEntry on "/": the phone gets this page, bigger screens get pages/Home.jsx.

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Heart, ChevronDown, Search, SlidersHorizontal } from "lucide-react";
import { api } from "../api/endpoints";
import { toList } from "../api/client";
import { useApp } from "../context/AppContext";
import { useMedia } from "../hooks/useAsync";
import { useSEO } from "../utils/seo";
import { Avatar } from "../components/ui";
import { PhoneSearch, HomeTiles } from "../components/PhoneApp";
import { fmtPrice, images, isSold, linkOf, purposeOf, titleOf, agencyName, fmtDate, imgUrl } from "../utils/format";

const Rows = lazy(() => import("../market/PhoneRows"));

// ---- answers kept on the phone -------------------------------------------------------------------------------------------
const KEY = "pa.c1.";
const readKept = (k) => { try { const c = JSON.parse(localStorage.getItem(KEY + k)); return c && Array.isArray(c.d) ? c.d : null; } catch { return null; } };
const keep = (k, d) => { try { localStorage.setItem(KEY + k, JSON.stringify({ d })); } catch { /* storage full or blocked */ } };

/** Shows the kept answer at once (if any), then fetches a fresh one when `on` turns true. */
function useKept(k, fetcher, on = true) {
  const [st, setSt] = useState(() => { const d = readKept(k); return { data: d, loading: !d }; });
  useEffect(() => {
    if (!on) return undefined;
    let live = true;
    Promise.resolve().then(fetcher).then((d) => { if (!live) return; setSt({ data: d, loading: false }); keep(k, d); }).catch(() => live && setSt((s) => ({ ...s, loading: false })));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);
  return st;
}

/** True once the element is within ~500 px of the screen (and stays true). */
function useNear() {
  const ref = useRef(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return undefined;
    if (!("IntersectionObserver" in window)) { setNear(true); return undefined; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); io.disconnect(); } }, { rootMargin: "500px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return [ref, near];
}

// ---- small shapes: only what a small card shows --------------------------------------------------------------------------
const slimProp = (p) => {
  const rent = purposeOf(p) === "Rent";
  return { id: p.id, t: titleOf(p), l: linkOf(p), img: p.thumbnail || images(p)[0] || "", price: rent ? (p.rent_per_month || p.total_price || p.price) : (p.total_price || p.price), per: rent ? (p.price_per === "night" ? "/ night" : "/ month") : "", loc: p.property_location || "", sold: !!isSold(p) };
};
const slimBlog = (b) => ({ id: b.id, t: b.title, l: `/blog/${b.slug}`, img: imgUrl(b.thumbnail || b.featured_image || b.image), cat: b.category?.name || "", d: fmtDate(b.published_at || b.created_at) });
const slimAgency = (a) => ({ id: a.id, name: agencyName(a), photo: a.photo, n: Number(a.listings_count) || 0 });

// ---- pieces --------------------------------------------------------------------------------------------------------------
function MiniSkeleton({ n = 3 }) {
  return Array.from({ length: n }, (_, i) => <div key={i} className="pa-mini"><div className="pa-mini-img sk" /><div className="sk" style={{ height: 11, width: "70%", marginTop: 7 }} /><div className="sk" style={{ height: 10, width: "50%", marginTop: 5 }} /></div>);
}

function PropMini({ p }) {
  const { favs, toggleFav } = useApp();
  const fav = favs.has(Number(p.id));
  return (
    <div className="pa-mini">
      <Link to={p.l} className="pa-mini-img">
        {p.img ? <img src={p.img} alt="" loading="lazy" decoding="async" /> : null}
        {p.sold && <span className="pa-mini-sold">Sold</span>}
      </Link>
      <button type="button" className={`pa-mini-heart ${fav ? "on" : ""}`} aria-label={fav ? "Remove from saved" : "Save"} onClick={() => toggleFav(p.id)}><Heart size={14} /></button>
      <Link to={p.l} className="pa-mini-t"><b className="tnum">{fmtPrice(p.price)}{p.per && <small> {p.per}</small>}</b><span>{p.t}</span>{p.loc && <em>{p.loc}</em>}</Link>
    </div>
  );
}

function BlogMini({ b }) {
  return (
    <div className="pa-mini">
      <Link to={b.l} className="pa-mini-img">{b.img ? <img src={b.img} alt="" loading="lazy" decoding="async" /> : null}</Link>
      <Link to={b.l} className="pa-mini-t"><span className="two">{b.t}</span><em>{[b.cat, b.d].filter(Boolean).join(" · ")}</em></Link>
    </div>
  );
}

function Head({ title, to }) {
  return <div className="pa-sh"><h2>{title}</h2>{to && <Link to={to}>View all</Link>}</div>;
}

function PropRow({ title, to, k, fetcher, near }) {
  const r = useKept(k, fetcher, near);
  if (!r.loading && !(r.data || []).length) return null;
  return (
    <section className="pa-sec">
      <Head title={title} to={to} />
      <div className="pa-minis" data-n={r.loading ? 3 : Math.min(r.data.length, 3)}>{r.loading ? <MiniSkeleton /> : r.data.map((p) => <PropMini key={p.id} p={p} />)}</div>
    </section>
  );
}

// ---- the banner: nothing written on it; the whole picture opens the ad ---------------------------------------------------
const PULL = "pa.pull";
function pullState() { try { return JSON.parse(localStorage.getItem(PULL)) || { n: 0, used: false }; } catch { return { n: 0, used: false }; } }
function savePull(s) { try { localStorage.setItem(PULL, JSON.stringify(s)); } catch { /* ignore */ } }

/** The small bar at the top centre: swipe it down (or tap it) to open the menu. Its arrows move until the person has used it once. */
function PullHandle() {
  const [hint] = useState(() => { const s = pullState(); savePull({ ...s, n: s.n + 1 }); return !s.used && s.n < 8; });
  const y0 = useRef(null);
  const open = () => { savePull({ ...pullState(), used: true }); window.dispatchEvent(new Event("pa-open-menu")); };
  return (
    <button type="button" className={`pa-pull ${hint ? "hint" : ""}`} aria-label="Open menu"
      onClick={open}
      onTouchStart={(e) => { y0.current = e.touches[0].clientY; }}
      onTouchMove={(e) => { if (y0.current != null && e.touches[0].clientY - y0.current > 22) { y0.current = null; open(); } }}>
      <i /><ChevronDown size={18} strokeWidth={2.4} />
    </button>
  );
}

function TopBanner() {
  const r = useKept("banners", () => api.banners().then((x) => x?.data || []).catch(() => []));
  const list = r.data || [];
  const [i, setI] = useState(0);
  useEffect(() => {
    if (list.length < 2) return undefined;
    const t = setInterval(() => setI((x) => (x + 1) % list.length), 6000);
    return () => clearInterval(t);
  }, [list.length]);
  useEffect(() => { if (r.data?.length && !r.loading) api.bannerSeen({ ids: r.data.map((b) => b.id) }).catch(() => {}); }, [r.loading]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = list.length ? list[i % list.length] : null;
  let body;
  if (r.loading) body = <div className="pa-tb-fill sk" aria-hidden="true" />;
  else if (!cur) body = <Link to="/business/promote/banner" className="pa-tb-fill pa-tb-own" aria-label="Advertise here"><img src="/brand/logo-mark.png" alt="" /></Link>;
  else {
    const pic = cur.listing
      ? <div className={`hb-grid pa-hb n${Math.min(cur.listing.photos.length, 4)}`}>{cur.listing.photos.slice(0, 4).map((u, k) => <img key={u} src={u} alt="" />)}</div>
      : <img src={cur.mobile || cur.desktop} alt={cur.title || "Advertisement"} fetchpriority="high" />;
    const click = () => api.bannerClick({ id: cur.id }).catch(() => {});
    body = cur.listing || String(cur.link || "").startsWith("/")
      ? <Link to={cur.link} className="pa-tb-fill" onClick={click} aria-label={cur.title || "Open"}>{pic}</Link>
      : <a href={cur.link} className="pa-tb-fill" target="_blank" rel="noopener noreferrer sponsored" onClick={click} aria-label={cur.title || "Open"}>{pic}</a>;
  }
  return <div className="pa-tb">{body}<PullHandle /></div>;
}

// ---- the page ------------------------------------------------------------------------------------------------------------
const CITIES = [["Kathmandu", "/demo/12.jpg"], ["Lalitpur", "/demo/15.jpg"], ["Bhaktapur", "/demo/17.jpg"], ["Pokhara", "/demo/19.jpg"]];
const TYPES = [["All", "/search"], ["Buy", "/sale"], ["Rent", "/rent"], ["Stays", "/stays"], ["Projects", "/project"], ["Invest", "/investment/explore"]];

export default function PhoneHome() {
  useSEO(null, "Buy, sell and rent houses, land, flats and commercial space across Nepal, plus stays, projects and investments.");
  const [searching, setSearching] = useState(false);
  const [saleRef, saleNear] = useNear();
  const [rentRef, rentNear] = useNear();
  const [stayRef, stayNear] = useNear();
  const [partRef, partNear] = useNear();
  const [blogRef, blogNear] = useNear();
  const partners = useKept("partners", () => api.agents().then(toList).then((r) => (r.items || []).map(slimAgency).filter((a) => a.n > 0).sort((x, y) => y.n - x.n).slice(0, 12)), partNear);
  const blogs = useKept("blogs", () => api.blogs(1, 6).then(toList).then((r) => (r.items || []).slice(0, 6).map(slimBlog)), blogNear);
  return (
    <section className="pa-home pa-home2">
      <TopBanner />
      <div className="pa-below">
        <button className="pa-pill" onClick={() => setSearching(true)}><Search size={20} /><span>Search homes, stays, land, projects</span><SlidersHorizontal size={18} /></button>
        <div className="pa-types">{TYPES.map(([l, to], k) => <Link key={l} to={to} className={`pa-chip ${k === 0 ? "on" : ""}`}>{l}</Link>)}</div>
        <HomeTiles />
      </div>

      <PropRow title="Featured properties" to="/featured" k="featured" near fetcher={() => api.featured().then(toList).then((r) => (r.items || []).slice(0, 9).map(slimProp))} />
      <div ref={saleRef}><PropRow title="Latest for sale" to="/sale" k="sale" near={saleNear} fetcher={() => api.byPurpose("sale", 1, 9).then(toList).then((r) => (r.items || []).slice(0, 9).map(slimProp))} /></div>
      <div ref={rentRef}><PropRow title="Latest for rent" to="/rent" k="rent" near={rentNear} fetcher={() => api.byPurpose("rent", 1, 9).then(toList).then((r) => (r.items || []).slice(0, 9).map(slimProp))} /></div>

      <section className="pa-sec">
        <Head title="Browse by city" to="/search" />
        <div className="pa-minis" data-n="3">{CITIES.map(([c, img]) => <div key={c} className="pa-mini"><Link to={`/search?keyword=${c}`} className="pa-mini-img"><img src={img} alt="" loading="lazy" decoding="async" /></Link><Link to={`/search?keyword=${c}`} className="pa-mini-t"><span className="two">{c}</span></Link></div>)}</div>
      </section>

      <div ref={stayRef}>{stayNear && <Suspense fallback={null}><Rows /></Suspense>}</div>

      <div ref={partRef}>
        {(partners.loading || (partners.data || []).length > 0) && <section className="pa-sec">
          <Head title="Partners" to="/partners?type=agency" />
          <div className="pa-circs">
            {partners.loading
              ? Array.from({ length: 5 }, (_, i) => <div key={i} className="pa-circ"><span className="sk" /><div className="sk" style={{ height: 10, width: 48, margin: "6px auto 0" }} /></div>)
              : partners.data.map((a) => <Link key={a.id} to={`/agency/${a.id}`} className="pa-circ" aria-label={a.name}><span><Avatar src={a.photo} name={a.name} logo /></span><small>{a.name}</small></Link>)}
          </div>
        </section>}
      </div>

      <div ref={blogRef}>
        {(blogs.loading || (blogs.data || []).length > 0) && <section className="pa-sec">
          <Head title="Journal" to="/blog" />
          <div className="pa-minis" data-n={blogs.loading ? 3 : Math.min(blogs.data.length, 3)}>{blogs.loading ? <MiniSkeleton /> : blogs.data.map((b) => <BlogMini key={b.id} b={b} />)}</div>
        </section>}
      </div>

      {searching && <PhoneSearch onClose={() => setSearching(false)} />}
    </section>
  );
}

/** On "/": phones get the phone page, everything bigger gets the normal home page. */
export function HomeEntry({ Desktop }) {
  const phone = useMedia("(max-width: 600px)");
  return phone ? <PhoneHome /> : <Desktop />;
}
