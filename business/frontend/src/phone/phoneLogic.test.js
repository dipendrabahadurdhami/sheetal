// Tests of the phone app's pure helpers: which tabs a role gets, money words, notification links, the leave form check.
import { describe, expect, it } from "vitest";
import { ago, can, leaveProblem, pickWorkspace, rs, statusWord, tabForLink, tabsFor, telHref } from "./phoneLogic.js";

describe("tabsFor", () => {
  const ids = (p, type) => tabsFor(p, type).map((t) => t.id);
  it("gives everyone Home and Me, and an owner everything", () => {
    expect(ids([])).toEqual(["home", "me"]);
    expect(ids(["*"], "agency")).toEqual(["home", "inbox", "bookings", "listings", "me"]);
  });
  it("follows the role, and a hotel has no listings tab", () => {
    expect(ids(["crm.lead.read:branch"])).toEqual(["home", "inbox", "me"]);
    expect(ids(["hotel.booking.read"], "hotel")).toEqual(["home", "bookings", "me"]);
    expect(ids(["*"], "hotel")).toEqual(["home", "inbox", "bookings", "me"]);
  });
  it("can() reads a scope suffix and refuses a longer name", () => {
    expect(can(["crm.lead.read:branch"], "crm.lead.read")).toBe(true);
    expect(can(["crm.lead.readall"], "crm.lead.read")).toBe(false);
    expect(can(undefined, "x")).toBe(false);
  });
});

describe("words", () => {
  it("writes money from paisa", () => {
    expect(rs(1250000)).toBe("Rs. 12,500");
    expect(rs(1250050)).toBe("Rs. 12,500.50");
    expect(rs(0)).toBe("Rs. 0");
    expect(rs(-500)).toBe("−Rs. 5");
  });
  it("tells how long ago", () => {
    const now = Date.parse("2026-12-02T10:00:00Z");
    expect(ago("2026-12-02T09:59:30Z", now)).toBe("just now");
    expect(ago("2026-12-02T09:50:00Z", now)).toBe("10 min ago");
    expect(ago("2026-12-02T07:00:00Z", now)).toBe("3 h ago");
    expect(ago("2026-12-01T07:00:00Z", now)).toBe("yesterday");
    expect(ago("2026-11-20T07:00:00Z", now)).toBe("2026-11-20");
    expect(ago("nonsense", now)).toBe("");
  });
  it("names statuses and phone links", () => {
    expect(statusWord("pending")).toBe("Waiting");
    expect(statusWord("some_new_one")).toBe("some new one");
    expect(telHref("+977 98-1234 5678")).toBe("tel:+9779812345678");
    expect(telHref("12")).toBe("");
  });
});

describe("where a notification leads", () => {
  it("maps links to tabs", () => {
    expect(tabForLink("/business/inbox")).toBe("inbox");
    expect(tabForLink("/business/hotel/bookings/1")).toBe("bookings");
    expect(tabForLink("/business/listings")).toBe("listings");
    expect(tabForLink("/business/people/leave")).toBe("me");
    expect(tabForLink("/something/else")).toBeNull();
    expect(tabForLink(undefined)).toBeNull();
  });
});

describe("leave form and business pick", () => {
  it("says what is missing", () => {
    expect(leaveProblem({ typeId: "", from: "2026-12-03", to: "2026-12-03" })).toMatch(/kind/);
    expect(leaveProblem({ typeId: "a", from: "", to: "" })).toMatch(/first day/);
    expect(leaveProblem({ typeId: "a", from: "2026-12-05", to: "2026-12-03" })).toMatch(/before/);
    expect(leaveProblem({ typeId: "a", from: "2026-12-03", to: "2026-12-03" })).toBe("");
  });
  it("reopens the business used last, else the first", () => {
    const list = [{ id: "a" }, { id: "b" }];
    expect(pickWorkspace(list, "b").id).toBe("b");
    expect(pickWorkspace(list, "gone").id).toBe("a");
    expect(pickWorkspace([], "a")).toBeNull();
  });
});
