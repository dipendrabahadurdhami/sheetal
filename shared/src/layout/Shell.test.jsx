// The panel frame: the phone "+ New" button, its area filter, and the offline line. Rendered with react-dom/server (no browser),
// so what shows is the first draw: a narrow screen is set through window.innerWidth before rendering.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StoreProvider } from "../core/store";
import { I18nProvider } from "../core/i18n";
import { RouterProvider } from "../core/router";
import { Shell } from "./Shell";

const nav = [
  { id: "home", label: "Home", icon: "home", items: [{ to: "/business", label: "Overview", icon: "home" }] },
  { id: "sales", label: "Sales", icon: "tag", items: [{ to: "/business/listings", label: "Listings", icon: "tag" }, { to: "/business/leads", label: "Leads", icon: "users" }] },
];
const quick = [{ to: "/business/listings/new", label: "New listing", icon: "plus", area: "sales" }, { to: "/business/bookings/new", label: "New booking", icon: "plus", area: "work" }];
const settings = { to: "/business/settings", groups: [{ group: "Business", items: [{ to: "/business/settings", label: "Profile", icon: "settings" }, { to: "/business/billing", label: "Billing", icon: "receipt" }, { to: "/business/branches", label: "Branches", icon: "map-pin" }] }] };
const draw = () => renderToStaticMarkup(<StoreProvider><I18nProvider lang="en"><RouterProvider mode="hash"><Shell sub="t" nav={nav} settings={settings} quickCreate={quick}><p>page</p></Shell></RouterProvider></I18nProvider></StoreProvider>);

// No browser here: a small stand-in window and an online flag the frame reads on its first draw.
const realNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
let isOnline = true;
beforeEach(() => {
  globalThis.window = { innerWidth: 1440, location: { hash: "", pathname: "/" }, addEventListener() {}, removeEventListener() {} };
  const el = { setAttribute() {}, removeAttribute() {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, style: { setProperty() {}, removeProperty() {} }, dataset: {} };
  globalThis.document = { documentElement: el, body: el, addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { get onLine() { return isOnline; } } });
  isOnline = true;
});
afterEach(() => { delete globalThis.window; delete globalThis.document; if (realNav) Object.defineProperty(globalThis, "navigator", realNav); else delete globalThis.navigator; });

describe("panel frame", () => {
  it("shows the round + New button on a phone, with all create actions on Home", () => {
    window.innerWidth = 375;
    const html = draw();
    expect(html).toContain("sh-fab");
    expect(html).toContain("sh-bnav");
  });
  it("has no + New button on a computer (the column has its own New menu)", () => {
    window.innerWidth = 1440;
    expect(draw()).not.toContain("sh-fab");
  });
  it("shows the offline line only when the device is offline", () => {
    window.innerWidth = 1440;
    expect(draw()).not.toContain("sh-offline");
    isOnline = false;
    expect(draw()).toContain("sh-offline");
  });
  it("on a phone, Settings shows every section as page tabs", () => {
    window.innerWidth = 375;
    window.location.hash = "#/business/billing";
    const html = draw();
    expect(html).toContain("sh-phtabs");
    for (const name of ["Profile", "Billing", "Branches"]) expect(html).toContain(`>${name}</a>`);
    expect(html).not.toContain("sh-fab"); // no + New in Settings
  });
  it("no access and not found say what to do and lead back home", async () => {
    const { NoAccess, Pending } = await import("./Shell");
    const wrap = (el) => renderToStaticMarkup(<StoreProvider><I18nProvider lang="en"><RouterProvider mode="hash">{el}</RouterProvider></I18nProvider></StoreProvider>);
    expect(wrap(<NoAccess home="/business" />)).toContain("owner or manager");
    expect(wrap(<NoAccess home="/admin" who="Ask a Sheetal super admin." />)).toContain("super admin");
    expect(wrap(<Pending home="/business" />)).toContain("Page not found");
    expect(wrap(<Pending home="/business" />)).toContain("btn-outline");
  });
  it("a page with sub-pages shows them under it when it or one of them is open, and lights only the open one", () => {
    window.innerWidth = 1440;
    window.location.hash = "#/business/checkups";
    const withKids = [{ id: "sales", label: "Sales", icon: "tag", items: [
      { to: "/business/listings", label: "Listings", icon: "home", children: [{ to: "/business/listings/new", label: "New listing", icon: "plus" }, { to: "/business/checkups", label: "Check-ups", icon: "list-checks" }] },
      { to: "/business/reviews", label: "Reviews", icon: "star" },
    ] }];
    const html = renderToStaticMarkup(<StoreProvider><I18nProvider lang="en"><RouterProvider mode="hash"><Shell sub="t" nav={withKids}><p>page</p></Shell></RouterProvider></I18nProvider></StoreProvider>);
    expect(html).toContain("sh-sub");
    expect(html).toContain("New listing");
    expect(html).toMatch(/<a[^>]*class="on"[^>]*aria-current="page"[^>]*><span>Check-ups<\/span>/);
    expect(html).not.toMatch(/<a[^>]*class="on"[^>]*><span>New listing/);
  });
});
