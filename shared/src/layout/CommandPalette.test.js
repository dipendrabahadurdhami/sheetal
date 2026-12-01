// The search box's typed filters: "type:" / "in:" pick a group by its first letters; every other word must match.
import { describe, expect, it } from "vitest";
import { groupMatches, parseQuery } from "./CommandPalette.jsx";

describe("search words", () => {
  it("splits words and a group filter", () => {
    expect(parseQuery("  Ram  type:bookings ")).toEqual({ words: ["ram"], group: "bookings" });
    expect(parseQuery("in:settings tax")).toEqual({ words: ["tax"], group: "settings" });
    expect(parseQuery("")).toEqual({ words: [], group: null });
  });
  it("a group filter matches singular, plural and the start of the name", () => {
    expect(groupMatches("booking", "Bookings")).toBe(true);
    expect(groupMatches("bookings", "Bookings")).toBe(true);
    expect(groupMatches("set", "Settings")).toBe(true);
    expect(groupMatches("people", "Listings")).toBe(false);
  });
});
