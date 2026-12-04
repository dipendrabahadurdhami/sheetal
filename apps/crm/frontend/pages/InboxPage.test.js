// Tests for the Inbox on the kit: it uses the kit and the SDK (never the old panel store, the old UI file or a Business page), sends the version
// with every lead change (a stale page gets 409 and reloads), and the old Inbox hands real businesses to it with the lead finder passed in.
import { clock12, toClock } from "./FollowCalendar.jsx";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { editBody, STAGES } from "./InboxPage.jsx";
import { groupViewings, sortBookings } from "./ViewingsList.jsx";
import { daysFrom, shiftMonth } from "./FollowCalendar.jsx";

const src = readFileSync(new URL("./InboxPage.jsx", import.meta.url), "utf8");
const old = readFileSync(new URL("../../../../business/frontend/src/pages/Inbox.jsx", import.meta.url), "utf8");

describe("Inbox on the kit", () => {
  it("imports the kit and the SDK only", () => {
    expect(src).toContain('from "@sheetal/ui/primitives"');
    expect(src).toContain('from "@sheetal/sdk/hooks"');
    expect(src).not.toContain("@sheetal/shared/core/ui");
    expect(src).not.toContain("@sheetal/shared/core/store");
    expect(src).not.toMatch(/from "\.\.\/\.\.\/\.\.\/\.\.\/business/);
  });
  it("sends the version with a lead change and reloads on 409", () => {
    expect(editBody({ id: "l1", version: 4 }, { stage: "won" })).toEqual({ stage: "won", version: 4 });
    expect(src).toMatch(/bizApi\("PATCH", `\/leads\/\$\{c\.id\}`, editBody\(c, patch\)\)/);
    expect(src).toMatch(/e\.status === 409/);
  });
  it("keeps the six pipeline stages the server knows", () => {
    expect(STAGES).toEqual(["new", "contacted", "viewing", "negotiating", "won", "lost"]);
  });
  it("is what the old Inbox renders (a shim since the sample workspace went), with the lead finder passed in", () => {
    expect(old).toContain('import { InboxPage } from "@sheetal/app-crm/frontend";');
    expect(old).toMatch(/return <InboxPage tenant=\{tenant\} Finder=\{AIStudio\} onChanged=\{workRefresh\} \/>/);
  });
});

describe("the follow-up date rows", () => {
  it("shows only the days of a month that have not passed, and moves between months", () => {
    expect(daysFrom("2026-12", "2026-12-04")[0]).toBe("2026-12-04");
    expect(daysFrom("2026-12", "2026-12-04").at(-1)).toBe("2026-12-31");
    expect(daysFrom("2027-02", "2026-12-04")).toHaveLength(28);
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
  });
});

describe("booked viewings", () => {
  it("lists the coming ones soonest first, and keeps passed and undated ones apart", () => {
    const rows = [{ id: "b", follow: "2026-12-20" }, { id: "old", follow: "2026-12-01" }, { id: "a", follow: "2026-12-04" }, { id: "none", follow: null }];
    const g = groupViewings(rows, "2026-12-04");
    expect(g.coming.map((x) => x.id)).toEqual(["a", "b"]);
    expect(g.passed.map((x) => x.id)).toEqual(["old"]);
    expect(g.undated.map((x) => x.id)).toEqual(["none"]);
  });
});

describe("the bookings page", () => {
  it("keeps old and unreadable website requests apart, and hides deleted ones", () => {
    const visit = (id, date, extra = {}) => ({ id, kind: "site_visit", stage: "new", tags: [], details: { date }, follow: null, ...extra });
    const g = sortBookings(
      [{ id: "b", kind: "site_visit", stage: "viewing", tags: [], follow: "2026-12-09", details: {} }, { id: "d", stage: "viewing", tags: ["visit done"], follow: "2026-12-01", details: {} }],
      [visit("fresh", "2026-12-06"), visit("old", "2001-04-21"), visit("bad", "11"), visit("gone", "2026-12-07", { tags: ["visit removed"] })],
      "2026-12-04");
    expect(g.requests.map((x) => x.id)).toEqual(["fresh"]);
    expect(g.old.map((x) => x.id)).toEqual(["old", "bad"]);
    expect(g.coming.map((x) => x.id)).toEqual(["b"]);
    expect(g.done.map((x) => x.id)).toEqual(["d"]);
  });
});

describe("visit times", () => {
  it("reads the visitor's time and shows the booked one", () => {
    expect([toClock("2:30 PM"), toClock("11:30 AM"), toClock("12:00 AM"), toClock("morning"), toClock(undefined)]).toEqual(["14:30", "11:30", "00:00", "", ""]);
    expect([clock12("14:30"), clock12("00:30"), clock12("12:00")]).toEqual(["2:30 PM", "12:30 AM", "12:00 PM"]);
  });
});
