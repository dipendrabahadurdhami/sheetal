// The search box's typed filters: "type:" / "in:" pick a group by its first letters; every other word must match.
import { describe, expect, it } from "vitest";
import { fieldsMatch, groupMatches, parseQuery } from "./CommandPalette.jsx";

describe("search words", () => {
  it("splits words and a group filter", () => {
    expect(parseQuery("  Ram  type:bookings ")).toEqual({ words: ["ram"], group: "bookings", fields: {} });
    expect(parseQuery("in:settings tax")).toEqual({ words: ["tax"], group: "settings", fields: {} });
    expect(parseQuery("")).toEqual({ words: [], group: null, fields: {} });
  });
  it("a group filter matches singular, plural and the start of the name", () => {
    expect(groupMatches("booking", "Bookings")).toBe(true);
    expect(groupMatches("bookings", "Bookings")).toBe(true);
    expect(groupMatches("set", "Settings")).toBe(true);
    expect(groupMatches("people", "Listings")).toBe(false);
  });
});

describe("field filters", () => {
  it("reads status:… as a field, not a word", () => {
    expect(parseQuery("ram status:draft")).toEqual({ words: ["ram"], group: null, fields: { status: "draft" } });
    expect(parseQuery("type:listings status:in_review").group).toBe("listings");
  });
  it("matches a record whose field holds the value, with _ and spaces alike", () => {
    expect(fieldsMatch({ status: "in_review" }, { status: "review" })).toBe(true);
    expect(fieldsMatch({ status: "in_review" }, { status: "in_review" })).toBe(true);
    expect(fieldsMatch({ status: "published" }, { status: "draft" })).toBe(false);
    expect(fieldsMatch({}, { status: "draft" })).toBe(false);
  });
});
