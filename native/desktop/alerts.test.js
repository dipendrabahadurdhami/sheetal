// Tests of the Windows app's notification picking (alerts.js): which notes are shown, where a click goes, the window title.
import { describe, expect, it } from "vitest";
import alerts from "./alerts.js";

const n = (id, extra = {}) => ({ id, title: `T${id}`, message: `M${id}`, link: "/business/inbox", read: false, ...extra });

describe("newNotes", () => {
  it("shows only unread notes not shown before, oldest first", () => {
    const shown = new Set(["a"]);
    const out = alerts.newNotes([n("c"), n("b"), n("a"), n("r", { read: true })], shown);
    expect(out.map((x) => x.id)).toEqual(["b", "c"]);   // the list comes newest first
    expect(out[0]).toMatchObject({ title: "Tb", body: "Mb", link: "/business/inbox" });
  });
  it("folds a flood into one note that covers them all", () => {
    const out = alerts.newNotes(["e", "d", "c", "b", "a"].map((id) => n(id)), new Set());
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe("5 new notifications");
    expect(out[0].all).toHaveLength(5);
  });
  it("copes with nothing and with rubbish", () => {
    expect(alerts.newNotes(undefined, new Set())).toEqual([]);
    expect(alerts.newNotes([null, {}, { id: "x", read: false }], new Set()).map((x) => x.title)).toEqual(["Sheetal"]);
  });
  it("cuts long text", () => {
    const [x] = alerts.newNotes([n("a", { title: "T".repeat(300), message: "M".repeat(900) })], new Set());
    expect(x.title).toHaveLength(120);
    expect(x.body).toHaveLength(200);
  });
});

describe("linkFor", () => {
  it("opens site pages and falls back to the panel for anything else", () => {
    expect(alerts.linkFor("/business/inbox")).toBe("https://sheetalproperty.com/business/inbox");
    expect(alerts.linkFor("https://sheetalproperty.com/business/people")).toBe("https://sheetalproperty.com/business/people");
    expect(alerts.linkFor("https://evil.example/x")).toBe("https://sheetalproperty.com/business/");
    expect(alerts.linkFor("//evil.example/x")).toBe("https://sheetalproperty.com/business/");
    expect(alerts.linkFor(undefined)).toBe("https://sheetalproperty.com/business/");
  });
});

describe("titleWith", () => {
  it("shows the unread count", () => {
    expect(alerts.titleWith("Sheetal Business", 0)).toBe("Sheetal Business");
    expect(alerts.titleWith("Sheetal Business", 3)).toBe("(3) Sheetal Business");
    expect(alerts.titleWith("Sheetal Business", 250)).toBe("(99+) Sheetal Business");
  });
  it("only ever talks to the business API", () => {
    expect(alerts.apiBase()).toBe("https://api-business.sheetalproperty.com/v1");
  });
});
