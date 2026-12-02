// Stays, featured projects and open investments on the phone home page, as the same small cards (three across, scrolls both
// ways) as the property rows. Loaded only when scrolled near (see pages/PhoneHome.jsx), because the catalog brings its own data.
// How it works: reuses useCatalog from Market.jsx, so it shows exactly what the website shows; a row with nothing in it is left out.

import { Link } from "react-router-dom";
import { rsShort } from "@sheetal/shared/core/format";
import { useCatalog } from "./Market";
import { PlatformWrap } from "./SiteRows";
import { MiniStrip } from "../components/PhoneCards";

const price = (x, per) => (Number(x) > 0 ? <b className="tnum">{rsShort(x)}{per && <small> {per}</small>}</b> : <b>On request</b>);

function Mini({ to, img, top, line, sub }) {
  return (
    <div className="pa-mini">
      <Link to={to} className="pa-mini-img">{img ? <img src={img} alt="" loading="lazy" decoding="async" onError={(e) => { e.currentTarget.style.display = "none"; }} /> : null}</Link>
      <Link to={to} className="pa-mini-t">{top}<span>{line}</span>{sub && <em>{sub}</em>}</Link>
    </div>
  );
}

function Section({ title, to, items }) {
  if (!items.length) return null;
  return (
    <section className="pa-sec">
      <div className="pa-sh"><h2>{title}</h2><Link to={to}>View all</Link></div>
      <MiniStrip count={items.length}>{items}</MiniStrip>
    </section>
  );
}

function Inner() {
  const { stays, projects, invests } = useCatalog();
  return (
    <>
      <Section title="Popular stays" to="/stays" items={stays.slice(0, 9).map((s) => <Mini key={s.id} to={s.href || `/stays/${s.id}`} img={s.img} top={price(s.price, "/ night")} line={s.name} sub={[s.area || s.city, s.rating ? `★ ${s.rating}` : ""].filter(Boolean).join(" · ")} />)} />
      <Section title="Featured projects" to="/project" items={projects.slice(0, 9).map((p) => <Mini key={p.id} to={p.href || `/project/${p.id}`} img={p.img} top={price(p.from || p.price)} line={p.name} sub={[p.area || p.city, p.status].filter(Boolean).join(" · ")} />)} />
      <Section title="Open investments" to="/investment/explore" items={invests.slice(0, 9).map((v) => <Mini key={v.id} to={v.href || `/investment/${v.id}`} img={v.img} top={<b className="tnum">{v.ret || "Invest"}</b>} line={v.name} sub={v.target ? `${rsShort(v.raised || 0)} of ${rsShort(v.target)}` : v.city} />)} />
    </>
  );
}

export default function PhoneRows() {
  return <PlatformWrap><Inner /></PlatformWrap>;
}
