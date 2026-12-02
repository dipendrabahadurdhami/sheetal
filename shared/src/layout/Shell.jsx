// The frame of both panels ("Areas" look, chosen by the owner 30 Nov 2026): a slate area rail, a page column that can be
// full, icons-only or hidden, a top bar with search, and on phones a bottom tab bar with sliding page tabs.
// Where it fits: BusinessApp and AdminApp render every page inside it.
// How it works: each menu group in `nav` is one area ({ id, label, icon, items }); the area that holds the open page is lit.
// `settings` ({ to, groups: [{ group, items: [{ to, label, icon }] }], match }) is the Settings area at the bottom of the rail; its
// sections fill the page column. Quick-create items may carry `area` so the column's New menu shows only that area's actions.
// Rules: one home per feature (docs/architecture/erp-redesign/02-design-system.md); motion only where it explains a change;
// the column size is remembered per panel (localStorage, try/catch); Ctrl B cycles it.

import React, { useEffect, useState } from "react";
import { Icon } from "../core/icons";
import { Link, useRouter } from "../core/router";
import { LANGS, useLang, useT } from "../core/i18n";
import { useStore } from "../core/store";
import { Avatar, DockCtx, Menu } from "../core/ui";
import { CommandPalette, openPalette } from "./CommandPalette";
import { PANEL_THEMES } from "../core/theme";
import "../styles/shell.css";
import "../styles/pages.css";

const SIDES = ["full", "mini", "hidden"];
const SIDE_LABEL = { full: "Make menu smaller", mini: "Hide menu", hidden: "Show menu" };

/** True while a request the person caused (opening a page, a click, a key) is still running for more than 250 ms.
 *  Requests that start on their own (the notification check every minute) never show the line. */
function useBusy(path) {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let last = Date.now(), open = 0, tm;
    const act = () => { last = Date.now(); };
    const net = (e) => {
      const s = e.detail;
      if (!s) return;
      if (s.d > 0) { if (Date.now() - last > 1200) return; s.track = true; open += 1; }
      else if (s.track) { s.track = false; open = Math.max(0, open - 1); } else return;
      clearTimeout(tm);
      if (open) tm = setTimeout(() => setBusy(true), 250); else setBusy(false);
    };
    window.addEventListener("pointerdown", act, true); window.addEventListener("keydown", act, true); window.addEventListener("sh-net", net); window.addEventListener("sh-route", act);
    return () => { window.removeEventListener("pointerdown", act, true); window.removeEventListener("keydown", act, true); window.removeEventListener("sh-net", net); window.removeEventListener("sh-route", act); clearTimeout(tm); };
  }, []);
  useEffect(() => { window.dispatchEvent(new Event("sh-route")); }, [path]);
  return busy;
}

/** False while the device has no internet connection (the browser says so). */
function useOnline() {
  const [on, setOn] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  useEffect(() => {
    const up = () => setOn(true), down = () => setOn(false);
    window.addEventListener("online", up); window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);
  return on;
}

function useWidth() {
  const [w, setW] = useState(() => (typeof window === "undefined" ? 1400 : window.innerWidth));
  useEffect(() => {
    let tm;
    const on = () => { clearTimeout(tm); tm = setTimeout(() => setW(window.innerWidth), 80); };
    window.addEventListener("resize", on);
    return () => { window.removeEventListener("resize", on); clearTimeout(tm); };
  }, []);
  return w;
}

export function Shell({ sub, nav, settings, mark, markImg, sideFooter, topExtra, topTools, preview = [], userMenu, banner, notifications = [], notifTo, onReadAll, brandSlot, style, quickCreate = [], records = [], loadRecords, themes = PANEL_THEMES, children }) {
  const { path } = useRouter();
  const t = useT();
  const lang = useLang();
  const { db, update } = useStore();
  const width = useWidth();
  const busy = useBusy(path);
  // Page tabs in the page column (see Tabs in packages/ui): who owns the dock for this page, and the tabs they last sent.
  const dockOwner = React.useRef(null);
  const dockPath = React.useRef(path);
  dockPath.current = path;
  const dockSend = React.useRef(null);
  const [dockInfo, setDockInfo] = useState(null);
  const [subClosed, setSubClosed] = useState(false);
  const [foldOpen, setFoldOpen] = useState(() => { try { return localStorage.getItem(`sheetal_fold_${sub || "panel"}`) === "1"; } catch { return false; } });
  const toggleFold = () => setFoldOpen((v) => { try { localStorage.setItem(`sheetal_fold_${sub || "panel"}`, v ? "0" : "1"); } catch { /* storage off */ } return !v; });
  useEffect(() => { setSubClosed(false); }, [path]);
  const phTabsRef = React.useRef(null);
  // The open tab slides into view in the phone tab strip (sections further right would otherwise stay hidden).
  useEffect(() => { phTabsRef.current?.querySelector(".on")?.scrollIntoView?.({ block: "nearest", inline: "center" }); }, [path]);
  const online = useOnline();
  const phone = width < 900;
  const sideKey = `sheetal_side_${sub || "panel"}`;
  const [sideChoice, setSideChoice] = useState(() => { try { const v = localStorage.getItem(sideKey); return SIDES.includes(v) ? v : null; } catch { return null; } });
  const side = sideChoice || (width < 1200 ? "mini" : "full");
  const setSide = (v) => { setSideChoice(v); try { localStorage.setItem(sideKey, v); } catch { /* storage off */ } };
  const cycleSide = () => setSide(SIDES[(SIDES.indexOf(side) + 1) % SIDES.length]);
  const dockOn = !phone && side === "full";
  const [dockSlot, setDockSlot] = useState(null); // the box under the open page in the side column where DockActions put their buttons
  const [dockEpoch, setDockEpoch] = useState(0); // bumps when a claim is let go, so tabs that were turned away try again
  const dockCtx = React.useMemo(() => ({
    on: dockOn,
    claim: (id) => { const o = dockOwner.current; if (!o || o.id === id || o.path !== dockPath.current) { dockOwner.current = { id, path: dockPath.current }; return true; } return false; },
    release: (id) => { if (dockOwner.current?.id === id) { dockOwner.current = null; dockSend.current = null; setDockInfo(null); setDockEpoch((e) => e + 1); } },
    publish: (id, info) => {
      if (dockOwner.current?.id !== id) return;
      dockSend.current = info.onChange;
      const key = JSON.stringify([info.value, info.tabs.map((x) => [x.id, x.label, x.count ?? null])]);
      setDockInfo((cur) => (cur?.key === key ? cur : { key, value: info.value, tabs: info.tabs.map(({ id: i, label, count }) => ({ id: i, label, count })) }));
    },
    slot: dockOn ? dockSlot : null,
  }), [dockOn, dockEpoch, dockSlot]);
  const [sheet, setSheet] = useState(null); // "areas" | "more" | "new" | null (phone sheets)
  useEffect(() => { setSheet(null); }, [path]);
  // A sheet takes the focus when it opens (first link, or the open one) and gives it back to the button that opened it;
  // Tab stays inside the sheet while it is open.
  const sheetRef = React.useRef(null);
  const opener = React.useRef(null);
  useEffect(() => {
    if (!sheet) { opener.current?.focus?.(); opener.current = null; return undefined; }
    opener.current = document.activeElement;
    const box = sheetRef.current;
    (box?.querySelector(".sh-sl.on") || box?.querySelector("a, button"))?.focus();
    const trap = (e) => {
      if (e.key !== "Tab" || !box) return;
      const all = [...box.querySelectorAll("a[href], button:not([disabled])")];
      if (!all.length) return;
      const first = all[0], last = all[all.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", trap);
    return () => document.removeEventListener("keydown", trap);
  }, [sheet]);
  useEffect(() => {
    const k = (e) => {
      if (e.key === "Escape") setSheet(null);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b" && !phone) { e.preventDefault(); cycleSide(); }
    };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  });

  const under = (to) => path === to || path.startsWith(to + "/");
  const isOn = (it) => (it.exact ? path === it.to : under(it.to) || (it.match || []).some(under) || (it.children || []).some(isOn));
  const previewHere = preview.some(under);
  const areas = nav.filter((g) => g.items.length).map((g, i) => ({
    id: g.id || `a${i}`, label: g.label || (g.group ? t(g.group) : t("tab.home")), icon: g.icon || g.items[0].icon, items: g.items,
    badge: g.items.reduce((s, it) => s + [it, ...(it.children || [])].reduce((t2, x) => t2 + (x.countTone === "action" ? Number(x.count) || 0 : 0), 0), 0),
  }));
  const flat = (items) => items.flatMap((it) => [it, ...(it.children || [])]);
  const setItems = settings ? settings.groups.flatMap((g) => flat(g.items)) : [];
  const inSettings = !!settings && (setItems.some(isOn) || (settings.match || []).some(under) || under(settings.to));
  const areaNow = inSettings ? null : areas.find((a) => a.items.some(isOn)) || null;
  const [lastArea, setLastArea] = useState(areaNow?.id);
  useEffect(() => { if (areaNow) setLastArea(areaNow.id); }, [areaNow?.id]);
  const area = areaNow || (inSettings ? null : areas.find((a) => a.id === lastArea) || areas[0]);
  const areaId = inSettings ? "settings" : area?.id;
  const areaLabel = inSettings ? t("nav.settings") : area?.label;
  // Phone page tabs: the area's pages, or in Settings every settings section, so each opens as its own page.
  const phTabs = inSettings ? setItems : flat(area?.items || []);
  // + New lists everything this person can create here (the panel already applied role, plan and business type), grouped by
  // area, with the open area's group first.
  const news = quickCreate;
  const areaOfNew = (q) => (areas.some((a) => a.id === q.area) ? q.area : "");
  const newGroups = [...new Set([areaId, ...areas.map((a) => a.id), ""])]
    .map((id) => ({ id, label: areas.find((a) => a.id === id)?.label || "More", items: quickCreate.filter((q) => areaOfNew(q) === id) }))
    .filter((g) => g.items.length);
  const showGroups = newGroups.length > 1;

  const curLang = LANGS.find((l) => l.id === lang) || LANGS[0];
  const nextLang = LANGS[(LANGS.indexOf(curLang) + 1) % LANGS.length];
  const curTheme = themes.find((x) => x.id === db.session.theme) || themes[0];
  const nextTheme = themes[(themes.indexOf(curTheme) + 1) % themes.length];

  // A page can hold sub-pages (`children`, e.g. Listings → New listing, Check-ups) and the open page's own tabs (the dock). Both
  // show under the open page and fold when its name is clicked again. Text colour only marks the open one.
  const hasTabs = dockOn && dockInfo && dockInfo.tabs.length > 1;
  const tabButtons = () => dockInfo.tabs.map((tb) => (
    <button key={tb.id} type="button" className={tb.id === dockInfo.value ? "on" : undefined} aria-current={tb.id === dockInfo.value ? "true" : undefined} onClick={() => dockSend.current?.(tb.id)}>
      <span>{tb.label}</span>{tb.count != null && tb.count !== "" ? <small className="tnum">{tb.count}</small> : null}
    </button>
  ));
  const pageLink = (it, extra = "") => {
    const kids = it.children || [];
    const kidOn = kids.find(isOn);
    const on = isOn(it);
    const tabsHere = on && !kidOn && hasTabs;
    const expandable = kids.length > 0 || tabsHere;
    const open = on && expandable && !subClosed;
    return (
      <React.Fragment key={it.to}>
        <Link to={it.to} className={`sh-pl ${on ? "on" : ""} ${extra}`} aria-current={on && !kidOn ? "page" : undefined} title={side === "mini" ? (it.label || t(it.key)) : undefined} data-c={it.count ? "1" : undefined}
          onClick={(e) => { if (on && expandable && !kidOn) { e.preventDefault(); setSubClosed((c) => !c); } }} aria-expanded={expandable ? open : undefined}>
          <Icon name={it.icon} size={17} /><span className="sh-t">{it.label || t(it.key)}</span>
          {it.count ? <span className={`sh-c ${it.countTone || ""}`}>{it.count}</span> : null}
          {expandable && <Icon name={open ? "chevron-down" : "chevron-right"} size={15} className="sh-chev" />}
        </Link>
        {open && (
          <div className="sh-sub" role="group" aria-label={it.label || t(it.key)}>
            {kids.map((kid) => (
              <React.Fragment key={kid.to}>
                <Link to={kid.to} className={isOn(kid) ? "on" : undefined} aria-current={isOn(kid) ? "page" : undefined}>
                  <span>{kid.label || t(kid.key)}</span>{kid.count ? <small className="tnum">{kid.count}</small> : null}
                </Link>
                {kid === kidOn && hasTabs && <div className="sh-sub sh-sub2">{tabButtons()}</div>}
              </React.Fragment>
            ))}
            {tabsHere && tabButtons()}
          </div>
        )}
        {on && !kidOn && dockOn && <div className={`sh-actions ${subClosed && expandable ? "closed" : ""}`} ref={setDockSlot} />}
      </React.Fragment>
    );
  };
  const newMenu = news.length > 0 && (
    <Menu trigger={({ toggle }) => <button type="button" className="btn btn-sm sh-new" onClick={toggle} aria-label={t("cmd.new")}><Icon name="plus" size={15} /><span>{t("cmd.new")}</span></button>}>
      {newGroups.map((g) => <React.Fragment key={g.id || "more"}>{showGroups && <div className="sh-new-grp" aria-hidden="true">{g.label}</div>}{g.items.map((q) => <MenuLink key={q.to + q.label} to={q.to} icon={q.icon}>{q.label}</MenuLink>)}</React.Fragment>)}
    </Menu>
  );

  return (
    <div className={`sh-app side-${side}`} style={style}>
      {!phone && (
        <nav className="sh-rail" aria-label={t("a11y.mainNav")}>
          <span className={`sh-mark ${markImg ? "has-img" : ""}`} aria-hidden="true">{markImg ? <img src={markImg} alt="" /> : mark || "S"}</span>
          {areas.map((a) => (
            <Link key={a.id} to={a.items[0].to} className={`sh-area ${a.id === areaId ? "on" : ""}`} aria-current={a.id === areaId ? "true" : undefined}>
              <Icon name={a.icon} size={21} /><span>{a.label}</span>{a.badge ? <b className="sh-badge">{a.badge > 99 ? "99+" : a.badge}</b> : null}
            </Link>
          ))}
          <span className="sh-sp" />
          {settings && <Link to={settings.to} className={`sh-area ${inSettings ? "on" : ""}`}><Icon name="settings" size={21} /><span>{t("nav.settings")}</span></Link>}
        </nav>
      )}
      {!phone && (
        <aside className="sh-col" aria-label={areaLabel}>
          <div className="sh-col-head">
            <h2>{areaLabel}</h2>
            {!inSettings && newMenu}
            <button type="button" className="btn btn-ghost btn-icon sh-ib" onClick={() => setSide(side === "full" ? "mini" : "full")} aria-label={side === "full" ? "Make menu smaller" : "Make menu wider"} title={side === "full" ? "Make menu smaller" : "Make menu wider"}><Icon name="panel-left" size={17} /></button>
          </div>
          <div className="sh-col-list">
            {inSettings
              ? settings.groups.map((g) => {
                // A group marked `fold` (Advanced) is shut until opened, and opens by itself on one of its pages.
                const open = !g.fold || foldOpen || g.items.some(isOn);
                return (
                  <React.Fragment key={g.group}>
                    {g.fold
                      ? <button type="button" className="sh-grp sh-grp-fold" aria-expanded={open} onClick={() => toggleFold()}><span>{g.group}</span><Icon name={open ? "chevron-up" : "chevron-down"} size={14} /></button>
                      : <span className="sh-grp">{g.group}</span>}
                    {open && g.items.map((it) => pageLink(it))}
                  </React.Fragment>
                );
              })
              : area?.items.map((it) => pageLink(it))}
          </div>
          {(brandSlot || sideFooter) && <div className="sh-col-foot">{brandSlot}{side === "full" && sideFooter}</div>}
        </aside>
      )}

      <div className="sh-main">
        <header className="sh-top">
          {!phone && <button type="button" className="btn btn-ghost btn-icon sh-ib" onClick={cycleSide} aria-label={SIDE_LABEL[side]} title={`${SIDE_LABEL[side]} (Ctrl B)`}><Icon name="panel-left" size={18} /></button>}
          {(phone || side !== "full") && <button type="button" className="sh-areasw" onClick={() => setSheet("areas")} aria-label="Switch area"><span>{areaLabel}</span><Icon name="chevron-down" size={16} /></button>}
          {!phone && <button type="button" className="sh-search" onClick={openPalette}><Icon name="search" size={16} /><span>{t("cmd.jump")}</span><kbd>Ctrl K</kbd></button>}
          <span className="sh-sp" />
          {phone && <button type="button" className="btn btn-ghost btn-icon sh-ib" onClick={openPalette} aria-label={t("cmd.jump")}><Icon name="search" size={19} /></button>}
          {!phone && topExtra}
          {!phone && topTools}
          {!phone && <button type="button" className="btn btn-ghost sh-lang" title={`${curLang.label}. Switch to ${nextLang.label}`} aria-label={`${t("a11y.language")}: ${curLang.label}. Switch to ${nextLang.label}`} onClick={() => update((d) => { d.session.lang = nextLang.id; })}>{curLang.short}</button>}
          {!phone && <button type="button" className="btn btn-ghost btn-icon sh-ib" aria-label={`${t(`theme.${curTheme.id}`)}. Switch to ${t(`theme.${nextTheme.id}`)}`} title={`${t(`theme.${curTheme.id}`)} · click for ${t(`theme.${nextTheme.id}`)}`} onClick={() => update((d) => { d.session.theme = nextTheme.id; })}><Icon name={curTheme.icon} size={18} /></button>}
          <Menu trigger={({ toggle }) => (
            <button type="button" className="btn btn-ghost btn-icon sh-ib sh-bell" onClick={toggle} aria-label={t("a11y.notifications")}><Icon name="bell" size={18} />{notifications.some((n) => n.unread) && <i />}</button>
          )}>
            <div className="pf-menu-head"><b>{t("notif.title")}</b><span>{t("notif.unread", { n: notifications.filter((n) => n.unread).length })}</span></div>
            <div className="pf-notif-list">
              {notifications.length ? notifications.map((n) => (
                <Link key={n.id} to={n.to} data-close="" className={n.unread ? "unread" : undefined} onClick={() => n.onOpen?.()}><Icon name={n.icon} size={16} /><span><b>{n.title}</b><small>{n.when}</small></span></Link>
              )) : <p className="small muted" style={{ padding: 12 }}>{t("notif.none")}</p>}
            </div>
            {notifTo && <div className="pf-notif-foot">{onReadAll && notifications.some((n) => n.unread) ? <button type="button" data-close="" onClick={onReadAll}>Mark all read</button> : <span />}<Link to={notifTo} data-close="">See all</Link></div>}
          </Menu>
          <Menu trigger={({ toggle }) => (
            <button type="button" className="sh-user" onClick={toggle} aria-label={t("a11y.account")}><Avatar name={db.session.userName} size={32} /></button>
          )}>
            <div className="pf-menu-head"><b>{db.session.userName}</b><span>{db.session.userEmail}</span></div>
            {phone && topExtra && <div className="sh-menu-extra">{topExtra}</div>}
            {userMenu}
            {phone && <><MenuSep /><MenuButton icon="languages" onClick={() => update((d) => { d.session.lang = nextLang.id; })}>{`Language: ${curLang.label}`}</MenuButton><MenuButton icon={curTheme.icon} onClick={() => update((d) => { d.session.theme = nextTheme.id; })}>{`Look: ${t(`theme.${curTheme.id}`)}`}</MenuButton></>}
          </Menu>
        </header>
        {phone && phTabs.length > 1 && (
          <nav className="sh-phtabs" aria-label={areaLabel} ref={phTabsRef}>{phTabs.map((it) => <Link key={it.to} to={it.to} className={isOn(it) ? "on" : undefined} aria-current={isOn(it) ? "page" : undefined}>{it.label || t(it.key)}</Link>)}</nav>
        )}
        {!online && <div className="sh-offline" role="status"><Icon name="wifi-off" size={15} /><span>You're offline. Showing what was loaded before; changes can't be saved until you're back.</span></div>}
        {banner}
        <div className={`sh-busy ${busy ? "on" : ""}`} role="progressbar" aria-hidden={!busy} aria-label="Loading" />
        <main className="pf-main sh-view" id="main">
          {previewHere && <div className="pf-preview-note" role="note"><Icon name="eye" size={16} /><span><b>Coming soon.</b> This screen shows how it will work, with sample data. Nothing you enter here is saved or sent yet.</span></div>}
          <DockCtx.Provider value={dockCtx}>{children}</DockCtx.Provider>
        </main>
        <CommandPalette nav={nav} actions={quickCreate} loadRecords={loadRecords} records={records.some((r) => r.kind === "setting") ? records : [...records, ...setItems.map((it) => ({ kind: "setting", icon: it.icon, label: it.label, sub: "Settings", to: it.to }))]} />
      </div>

      {phone && !inSettings && news.length > 0 && (news.length === 1
        ? <Link to={news[0].to} className="sh-fab"><Icon name="plus" size={18} /><span>{news[0].label}</span></Link>
        : <button type="button" className="sh-fab" onClick={() => setSheet("new")} aria-expanded={sheet === "new"}><Icon name="plus" size={18} /><span>{t("cmd.new")}</span></button>)}
      {phone && (
        <nav className="sh-bnav" aria-label={t("a11y.mainNav")}>
          {areas.slice(0, 4).map((a) => (
            <Link key={a.id} to={a.items[0].to} className={a.id === areaId ? "on" : undefined} aria-current={a.id === areaId ? "true" : undefined}>
              <span className="sh-ic"><Icon name={a.icon} size={21} />{a.badge ? <b className="sh-badge">{a.badge > 99 ? "99+" : a.badge}</b> : null}</span><span>{a.label.split(" ")[0]}</span>
            </Link>
          ))}
          <button type="button" className={areas.slice(4).some((a) => a.id === areaId) || inSettings ? "on" : undefined} onClick={() => setSheet("more")} aria-expanded={sheet === "more"}>
            <span className="sh-ic"><Icon name="ellipsis" size={21} /></span><span>{t("tab.menu")}</span>
          </button>
        </nav>
      )}
      {sheet && <>
        <div className="sh-scrim" onClick={() => setSheet(null)} />
        <div className="sh-sheet" ref={sheetRef} role="dialog" aria-modal="true" aria-label={sheet === "more" ? t("tab.menu") : sheet === "new" ? t("tab.new") : "Areas"}>
          <i className="sh-grab" aria-hidden="true" />
          {sheet === "more" && (brandSlot || sideFooter) && <div className="sh-sheet-foot">{brandSlot}{sideFooter}</div>}
          {sheet === "new" && newGroups.map((g) => <React.Fragment key={g.id || "more"}><span className="sh-grp">{showGroups ? g.label : t("tab.new")}</span>{g.items.map((q) => <Link key={q.to + q.label} to={q.to} className="sh-sl"><Icon name={q.icon} size={19} /><span>{q.label}</span></Link>)}</React.Fragment>)}
          {sheet !== "new" && (sheet === "more" ? areas.slice(4) : areas).map((a) => (
            <Link key={a.id} to={a.items[0].to} className={`sh-sl ${a.id === areaId ? "on" : ""}`}><Icon name={a.icon} size={19} /><span>{a.label}</span></Link>
          ))}
          {settings && sheet !== "new" && <Link to={settings.to} className={`sh-sl ${inSettings ? "on" : ""}`}><Icon name="settings" size={19} /><span>{t("nav.settings")}</span></Link>}
        </div>
      </>}
    </div>
  );
}

export function MenuLink({ to, icon, children }) {
  return <Link to={to} data-close=""><Icon name={icon} size={16} />{children}</Link>;
}
export function MenuButton({ icon, children, onClick }) {
  return <button data-close="" onClick={onClick}><Icon name={icon} size={16} />{children}</button>;
}
export const MenuSep = () => <div className="pf-menu-sep" />;

/** A link that leads nowhere: "Page not found" with a way back to the panel's home (`home`, optional). */
export function Pending({ home }) {
  const t = useT();
  return (
    <div className="card pf-empty-card">
      <div className="pf-empty"><Icon name="map" size={40} strokeWidth={1.4} /><h3>Page not found</h3><p>This link does not lead to a page. Use the menu or search (Ctrl K) to find what you need.</p>
        {home && <Link to={home} className="btn btn-outline btn-sm"><Icon name="arrow-left" size={15} />{t("tab.home")}</Link>}</div>
    </div>
  );
}

/** A page this person's role may not open: says so, who can change it (`who`, default: an owner or manager), and a way back home. */
export function NoAccess({ home, who }) {
  const t = useT();
  return (
    <div className="card pf-empty-card">
      <div className="pf-empty"><Icon name="lock" size={40} strokeWidth={1.4} /><h3>{t("noaccess.title")}</h3><p>{who || t("noaccess.text")}</p>
        {home && <Link to={home} className="btn btn-outline btn-sm"><Icon name="arrow-left" size={15} />{t("tab.home")}</Link>}</div>
    </div>
  );
}
