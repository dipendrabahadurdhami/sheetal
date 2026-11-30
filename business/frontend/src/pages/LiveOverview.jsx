// Business → Overview on the business API: every number comes from GET /overview (nothing is sample data).
// Where it fits: BusinessApp.jsx shows it at /business when isLive(tenant.id); the sample BusinessOverview stays for the demo.
// How it works: loads once for the open business and branch (the panel remounts it when the branch changes) and every
// minute; shows only the blocks the server sent (the server hides what the role may not see). Each empty block says
// what to do next.
// Rules: whole rupees; dates as the server sends them (Nepal days); every card links to the page behind it.

import React, { useCallback, useEffect, useState } from "react";
import { useT } from "@sheetal/shared/core/i18n";
import { Link, useRouter } from "@sheetal/shared/core/router";
import { rs } from "@sheetal/shared/core/format";
import { can } from "@sheetal/shared/core/rbac";
import { Button, Empty, PageHead, Panel, Stat } from "@sheetal/shared/core/ui";
import { Icon } from "@sheetal/shared/core/icons";
import { bizApi } from "../api";
import { SetupBanner } from "./Setup";
import { useBillingMode } from "../billingMode";


export function LiveOverview({ tenant, role }) {
  const t = useT();
  const { navigate } = useRouter();
  const [d, setD] = useState(null);
  const [failed, setFailed] = useState(false);
  // On per-app billing there is no "plan" to name: the business has apps.
  const onApps = useBillingMode(tenant.id) === "apps";
  const load = useCallback(() => bizApi("GET", "/overview").then((r) => { setD(r.data); setFailed(false); }).catch(() => setFailed(true)), [tenant.id]);
  useEffect(() => { setD(null); load(); const every = setInterval(load, 60_000); return () => clearInterval(every); }, [load]);

  const quick = [
    can(role, "listings.listing.read+listings.listing.create+listings.listing.update+listings.listing.delete+listings.listing.publish") || can(role, "projects.project.read+projects.project.create+projects.project.update+projects.project.delete") || can(role, "investments.offering.read+investments.offering.create+investments.offering.update+investments.offering.delete") || can(role, "hotel.calendar.update") || role.perms.includes("*") ? { icon: "house-plus", label: t("listings.new"), to: "/business/listings/new" } : null,
    // Each shortcut shows only when this role may open its page (the same check as the page itself), so no shortcut ends in "You don't have access".
    can(role, "agreements.agreement.read+agreements.agreement.create+agreements.agreement.update+agreements.agreement.delete") && { icon: "file-pen-line", label: t("ag.new"), to: "/business/agreements" },
    can(role, "workspace.team.read+workspace.team.invite+workspace.team.update+workspace.team.remove") ? { icon: "user-plus", label: t("team.invite"), to: "/business/team" } : null,
    (can(role, "crm.message.reply") || can(role, "crm.lead.read")) && { icon: "messages-square", label: t("nav.inbox"), to: "/business/inbox" },
    (tenant.type === "hotel" || tenant.type === "host") && can(role, "hotel.calendar.read") && { icon: "calendar-days", label: t("nav.calendar"), to: "/business/calendar" },
    can(role, "workspace.settings.update+workspace.profile.update+workspace.branding.update+workspace.branch.create+workspace.branch.update+workspace.branch.delete") && { icon: "git-branch", label: t("nav.branches"), to: "/business/branches" },
  ].filter(Boolean).slice(0, 6);

  const today = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const head = <PageHead title={t("nav.overview")} sub={`${today} · ${tenant.name} · ${t(`type.${tenant.type}`)}${d?.plan && !onApps ? ` · ${d.plan.name} ${t("bdash.plan")}` : ""}`} />;
  if (!d) return (<>{head}<SetupBanner tenant={tenant} />{failed
    ? <div className="card pf-empty-card"><Empty icon="circle-alert" title="The overview couldn't load" action={<Button variant="outline" icon="refresh-cw" onClick={load}>Try again</Button>}>Check your internet connection. Nothing was lost.</Empty></div>
    : <div aria-busy="true" aria-label="Loading" className="sh-skel-page"><div className="pf-stats">{[0, 1, 2, 3].map((i) => <div key={i} className="card pf-stat sh-skel-box" />)}</div><div className="pf-grid-2"><div className="card sh-skel-box tall" /><div className="card sh-skel-box tall" /></div></div>}</>);

  const s = d.today?.stays, ag = d.today?.agency, dev = d.today?.developer;
  // Up to four headline numbers, picked from what this person may see.
  const stats = [
    s && { label: "Occupancy this month", value: s.occupancyPct == null ? "—" : `${s.occupancyPct}%`, note: s.rooms ? `${s.nightsSold} of ${s.rooms * s.days} room nights` : "Add rooms to see this", to: "/business/calendar" },
    s && { label: "Arrivals today", value: s.arrivals, note: `${s.departures} leaving today`, to: "/business/bookings" },
    s && { label: "In the house", value: s.inHouse, note: "Guests checked in now", to: "/business/bookings" },
    d.listings && { label: "Published listings", value: d.listings.published, note: `${d.listings.pending} waiting for review · ${d.listings.drafts} drafts`, to: "/business/listings" },
    d.leads && { label: "New leads this week", value: d.leads.newThisWeek, note: d.leads.unread ? `${d.leads.unread} unread` : "All read", to: "/business/inbox", tone: d.leads.unread ? "action" : undefined },
    ag && { label: "Viewings, next 7 days", value: ag.viewingsThisWeek, note: "Booked in the Inbox", to: "/business/inbox" },
    dev?.siteVisits != null && { label: "Open site visits", value: dev.siteVisits, note: "Requests not closed yet", to: "/business/inbox" },
    dev?.reservations != null && { label: "Reservations", value: dev.reservations, note: `${dev.sold} units sold`, to: "/business/collections" },
    d.rent && { label: "Rent late", value: d.rent.lateCount, note: d.rent.late ? `${rs(d.rent.late)} to collect` : "Nothing late", to: "/business/rentals", tone: d.rent.lateCount ? "action" : undefined },
    d.money?.invoices && { label: "Invoices overdue", value: d.money.invoices.overdue, note: d.money.invoices.overdue ? `${rs(d.money.invoices.overdueTotal)} to collect` : "Nothing overdue", to: "/business/invoices", tone: d.money.invoices.overdue ? "action" : undefined },
  ].filter(Boolean).slice(0, 4);

  const m = d.money || {};
  const rows = [
    m.invoices && ["receipt", "Invoices this month", `${m.invoices.sent} sent (${rs(m.invoices.sentTotal)}) · ${m.invoices.paid} paid · ${m.invoices.overdue} overdue`, "/business/invoices"],
    m.expenses && ["wallet", "Expenses", `${rs(m.expenses.total)} spent · ${m.expenses.count} entries`, "/business/expenses"],
    m.expenses && ["trending-up", "Profit this month", `${rs(m.expenses.profit)} (${rs(m.expenses.received)} received less expenses)`, "/business/expenses"],
    m.payouts && ["hand-coins", "Payouts from Sheetal", `${rs(m.payouts.pending)} on its way · ${rs(m.payouts.waiting)} waiting for the next run`, "/business/payouts"],
    d.rent && ["home", "Rent", `${rs(d.rent.due)} due this month (${d.rent.dueCount} bills) · ${rs(d.rent.late)} late`, "/business/rentals"],
  ].filter(Boolean);

  const pr = d.promote;
  return (
    <>
      {head}
      <SetupBanner tenant={tenant} />
      {stats.length > 0 && <div className="pf-stats">{stats.map((x) => <Stat key={x.label} {...x} />)}</div>}
      <div className="pf-grid-2">
        <Panel title={t("bdash.todo")} sub={t("bdash.todoSub", { n: d.attention.length })}>
          {d.attention.length ? <ul className="pf-list">{d.attention.map((x) => (
            <li key={x.id}><span className="pf-li-ico"><Icon name={x.icon} size={17} /></span><div><span>{x.text}</span></div><Button variant="outline" size="sm" onClick={() => navigate(x.to)}>{x.cta}</Button></li>
          ))}</ul> : <Empty icon="check" title="All clear">{t("bdash.allClear")}</Empty>}
        </Panel>
        {rows.length > 0 ? <Panel title="Money this month">
          <ul className="pf-list">{rows.map(([icon, label, text, to]) => (
            <li key={label}><span className="pf-li-ico"><Icon name={icon} size={17} /></span><div><b>{label}</b><br /><span className="small muted tnum">{text}</span></div><Button variant="ghost" size="sm" onClick={() => navigate(to)}>Open</Button></li>
          ))}</ul>
        </Panel> : <Panel title="Shortcuts"><ShortcutList quick={quick} /></Panel>}
      </div>
      <div className="sh-grid-3">
        {d.listings && <Panel title="Listings" actions={<Link to="/business/listings" className="link small">All listings</Link>}>
          {d.listings.published + d.listings.pending + d.listings.drafts ? <ul className="pf-list">
            <li><div><b className="tnum">{d.listings.published}</b> published</div></li>
            <li><div><b className="tnum">{d.listings.pending}</b> waiting for Sheetal to review</div></li>
            <li><div><b className="tnum">{d.listings.drafts}</b> drafts</div></li>
          </ul> : <Empty icon="house-plus" title="No listings yet" action={<Button size="sm" onClick={() => navigate("/business/listings/new")}>Add your first listing</Button>}>Add one and send it for review to show it on the website.</Empty>}
        </Panel>}
        {pr && <Panel title="Boosts and banners" actions={<Link to="/business/promote" className="link small">Promote</Link>}>
          {pr.liveBoosts + pr.liveBanners + pr.unpaid ? <ul className="pf-list">
            <li><div><b className="tnum">{pr.liveBoosts}</b> boosts live</div></li>
            <li><div><b className="tnum">{pr.liveBanners}</b> home banners live</div></li>
            {pr.unpaid > 0 && <li><div><b className="tnum">{pr.unpaid}</b> waiting for payment</div></li>}
          </ul> : <Empty icon="megaphone" title="Nothing promoted" action={<Button size="sm" variant="outline" onClick={() => navigate("/business/promote")}>See how it works</Button>}>Boost a listing to show it first on the website.</Empty>}
        </Panel>}
        {rows.length > 0 && quick.length > 0 && <Panel title="Shortcuts"><ShortcutList quick={quick} /></Panel>}
      </div>
    </>
  );
}

/** Shortcuts as a plain list (each one only when this role may open the page behind it). */
function ShortcutList({ quick }) {
  return <ul className="pf-list sh-shortcuts">{quick.map((q) => (
    <li key={q.to + q.label}><Link to={q.to} className="sh-shortcut"><span className="pf-li-ico"><Icon name={q.icon} size={17} /></span><span>{q.label}</span><Icon name="chevron-right" size={16} /></Link></li>
  ))}</ul>;
}

