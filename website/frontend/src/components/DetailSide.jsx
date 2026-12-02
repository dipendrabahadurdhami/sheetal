// The box on the right of a listing page (sale, rent, stay, project, invest), and the bar at the bottom on phones.
// Where it fits: PropertyDetail.jsx. It stays short so it can stay in view while the page scrolls: price, the business, one main action
// for the listing's type and small icon buttons. Each action opens its own form in a window (ActionWindow), never all forms at once.
// How it works: the page holds which window is open (`open`), so the phone bar opens the same windows. Booking a stay (StayBooking) only shows
// when the business has rooms online; otherwise the main action asks about dates instead.

import { Building2, CalendarCheck, CalendarDays, ChevronRight, HandCoins, Mail, MessageCircle, MessageSquareText, Phone, ShieldCheck, User } from "lucide-react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { Avatar, Modal, Stars } from "./ui";
import { ContactForm, TourForm } from "./Forms";
import { StayBooking, useStayInfo } from "./StayBooking";
import { InvestOnline, ReserveUnit, useOnlineInfo } from "./OnlinePay";
import { agencyTier, agentName, fmtFull, fmtPrice, images, isSold, titleOf } from "../utils/format";

const BUSINESS_TYPE = { agency: "Real estate agency", hotel: "Hotel or resort", host: "Serviced apartments and stays", developer: "Developer", sponsor: "Investment sponsor" };
const waLink = (n, p) => `https://wa.me/${String(n).replace(/\D/g, "")}?text=${encodeURIComponent(`Hello, I am asking about ${titleOf(p)} (#${p.property_code || p.id})`)}`;

/** What this listing is, for the labels and the main action. */
export function kindOf(p) {
  if (String(p.kind || "").startsWith("stay") || p.price_per === "night") return "stay";
  if (p.kind === "invest") return "invest";
  if (p.kind === "project") return "project";
  return String(p.purpose || "").toLowerCase() === "rent" || p.rent_per_month ? "rent" : "sale";
}

/** The windows each kind offers, the first is the main button. */
function actionsFor(kind, p, bookable, online) {
  const message = { id: "message", icon: MessageSquareText, label: kind === "stay" ? "Ask the host" : kind === "invest" ? "Ask the sponsor" : kind === "project" ? "Ask the developer" : "Message agency" };
  const visit = { id: "visit", icon: CalendarDays, label: "Book a site visit" };
  if (kind === "stay") return bookable ? [{ id: "book", icon: CalendarCheck, label: "Book online" }, message] : [{ ...message, label: "Check dates and price" }];
  if (kind === "invest" && online) return [{ id: "investpay", icon: HandCoins, label: "Invest now" }, message, visit];
  if (kind === "project" && online) return [{ id: "reserve", icon: CalendarCheck, label: "Reserve a unit" }, visit, message];
  if (kind === "invest") return p.raise_funds ? [{ id: "invest", icon: HandCoins, label: "Invest now" }, message, visit] : [{ ...message, label: "Ask about investing" }, visit];
  if (kind === "project") return [visit, message];
  return [visit, message, { id: "owner", icon: User, label: "Contact owner" }];
}

const TITLES = {
  book: ["Book your stay", "Pick dates, choose a room, pay by QR. The room is held until the hotel confirms."],
  message: ["Send a message", "The business replies by phone or email. You can follow replies in My profile, Messages."],
  owner: ["Contact the owner", "Your message goes to the property owner."],
  visit: ["Book a site visit", "Pick a day and time. The business calls to confirm."],
  invest: ["Invest in this project", "No payment now. The sponsor sends the agreement and how to pay."],
  reserve: ["Reserve a unit", "Pick a free unit and pay the booking amount by QR. The unit is kept for you until the developer confirms."],
  investpay: ["Invest online", "Enter the amount and pay by QR. The business confirms after checking your payment."],
};

export function DetailSide({ p, price: listed, unit: per, open, setOpen, InvestForm }) {
  const kind = kindOf(p);
  // A project with no single price shows its cheapest unit ("from").
  const unitPrices = (Array.isArray(p.units) ? p.units : []).map((u) => Number(u?.price)).filter((x) => x > 0);
  const from = !(Number(listed) > 0) && kind === "project" && unitPrices.length ? Math.min(...unitPrices) : 0;
  const price = from || listed;
  const unit = from ? "onwards" : per;
  const stay = useStayInfo(kind === "stay" ? p.id : null);
  const online = useOnlineInfo(kind, p.id);   // project and invest listings: reserve or invest online when the business switched it on
  const agent = p.agent || {};
  const acts = actionsFor(kind, p, !!stay?.bookable, !!online?.on);
  const [main, ...rest] = acts;
  const type = BUSINESS_TYPE[agent.business_type] || (kind === "stay" ? (p.kind === "stay_hotel" ? "Hotel or resort" : "Serviced apartments and stays")
    : kind === "project" ? "Developer" : kind === "invest" ? "Investment sponsor" : agent.tier ? `${agencyTier(agent.tier)} agency` : "Real estate agency");
  const tag = { sale: "For sale", rent: "For rent", stay: p.property_type || "Stay", project: "Project", invest: "Investment" }[kind];
  return (
    <div id="enquire" className="card ds" aria-label="Price and contact">
      <div className="ds-price">
        <div><span className="price-big tnum">{Number(price) > 0 ? fmtPrice(price) : "Price on request"}</span>{Number(price) > 0 && unit && <span className="muted"> {unit}</span>}</div>
        <span className="ds-tag">{tag}</span>
      </div>
      {Number(price) > 0 && <div className="small muted tnum ds-full">{fmtFull(price)}{p.price_negotiable ? " · negotiable" : ""}</div>}

      <Link to={agent.id ? `/agency/${agent.id}` : "#"} className="ds-biz" aria-label={`${agentName(agent)}: view profile`}>
        <Avatar src={agent.photo} name={agentName(agent)} size={44} logo />
        <span className="ds-biz-text"><b>{agentName(agent)}</b><small className="muted">{type}</small>{agent.avg_rating ? <Stars value={agent.avg_rating} size={11} /> : null}</span>
        <ChevronRight size={18} className="muted" aria-hidden="true" />
      </Link>

      {isSold(p) ? <p className="small muted ds-note">This listing is no longer available. Ask the business about similar ones.</p> : null}
      {/* While a stay checks for online booking, a placeholder, so the wrong button never flashes. */}
      {(kind === "stay" && stay === null) || (["project", "invest"].includes(kind) && online === null) ? <div className="sk ds-wait" aria-label="Loading" /> : <>
      <button type="button" className="btn btn-primary btn-block ds-main" onClick={() => setOpen(isSold(p) ? "message" : main.id)}><main.icon size={17} />{isSold(p) ? "Ask about similar" : main.label}</button>
      {rest.length > 0 && <div className={`ds-more n${rest.length}`}>
        {rest.map((a) => <button key={a.id} type="button" className="btn btn-outline" onClick={() => setOpen(a.id)}><a.icon size={15} />{a.label}</button>)}
      </div>}
      </>}

      <div className="ds-icons" role="group" aria-label="Reach the business">
        {agent.phone && <a href={`tel:${agent.phone}`} className="ds-ico"><Phone size={17} /><span>Call</span></a>}
        {agent.whatsapp && <a href={waLink(agent.whatsapp, p)} target="_blank" rel="noreferrer" className="ds-ico"><MessageCircle size={17} /><span>WhatsApp</span></a>}
        {agent.email && <a href={`mailto:${agent.email}`} className="ds-ico"><Mail size={17} /><span>Email</span></a>}
        <Link to={agent.id ? `/agency/${agent.id}` : "#"} className="ds-ico"><Building2 size={17} /><span>Profile</span></Link>
      </div>
      <p className="tiny muted ds-trust"><ShieldCheck size={13} aria-hidden="true" />{kind === "stay" && stay?.bookable ? "Pay by Fonepay QR. Your room is held until the hotel confirms." : online?.on ? "Pay by Fonepay QR. The business confirms after checking your payment." : "Free to ask. Your details go only to this business."}</p>

      <ActionWindow open={open} onClose={() => setOpen(null)} p={p} stay={stay} online={online} kind={kind} InvestForm={InvestForm} />
    </div>
  );
}

/** One form at a time, in a window with the listing on top. */
function ActionWindow({ open, onClose, p, stay, online, kind, InvestForm }) {
  if (!open) return null;
  const agent = p.agent || {};
  const [title, sub] = TITLES[open] || TITLES.message;
  const cover = images(p)[0];
  const common = { agentId: agent.id || p.agent_id, agentName: agentName(agent), agentPhoto: agent.photo, propertyId: p.id, propertyName: titleOf(p), onDone: onClose };
  // Drawn at page level: the sticky box would otherwise hold the window inside itself.
  return createPortal(
    <Modal open onClose={onClose}>
      <div className="aw">
        <div className="aw-head">
          {cover ? <img src={cover} alt="" className="aw-thumb" onError={(e) => { e.currentTarget.style.display = "none"; }} /> : null}
          <div className="aw-head-text"><h3>{title}</h3><span className="small muted aw-prop">{titleOf(p)}</span></div>
        </div>
        <p className="small muted aw-sub">{sub}</p>
        {open === "book" && stay?.bookable && <StayBooking listingId={p.id} info={stay} />}
        {open === "message" && <ContactForm key="m" to="agent" stay={kind === "stay"} {...common} />}
        {open === "owner" && <ContactForm key="o" to="owner" {...common} />}
        {open === "visit" && <TourForm propertyId={p.id} onDone={onClose} />}
        {open === "invest" && InvestForm && <InvestForm p={p} />}
        {open === "reserve" && online?.on && <ReserveUnit listingId={p.id} info={online} />}
        {open === "investpay" && online?.on && <InvestOnline listingId={p.id} info={online} />}
      </div>
    </Modal>,
    document.body,
  );
}
