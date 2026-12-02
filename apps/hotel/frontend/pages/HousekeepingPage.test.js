// The housekeeping board's page: lanes, the filters, "just dragged" cards, and that every card has a no-drag way to move. Pure helpers and the page source (no browser).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { LANES, WORD, lane, stateOf } from "./HousekeepingPage.jsx";

const src = readFileSync(new URL("./HousekeepingPage.jsx", import.meta.url), "utf8");
const rooms = [
  { id: "a", no: "101", state: "dirty", floor: "1", assigneeId: "me" },
  { id: "b", no: "102", state: "dirty", floor: "2", assigneeId: null },
  { id: "c", no: "103", state: "vacant", floor: "1", assigneeId: null },
  { id: "d", no: "104", state: "occupied", floor: "1", assigneeId: null },
];

describe("housekeeping board", () => {
  it("has the four lanes the hotel works with, in cleaning order", () => {
    expect(LANES.map((l) => l.id)).toEqual(["dirty", "cleaning", "vacant", "blocked"]);
    expect(LANES.map((l) => l.label)).toEqual(["Dirty", "In progress", "Clean", "Out of order"]);
    expect(WORD.occupied).toBe("Guest in room");
  });
  it("puts rooms in their lane, a dragged room in its new lane at once, and filters by cleaner and floor", () => {
    expect(lane(rooms, {}, "dirty").map((r) => r.no)).toEqual(["101", "102"]);
    expect(lane(rooms, { b: "cleaning" }, "cleaning").map((r) => r.no)).toEqual(["102"]);
    expect(lane(rooms, { b: "cleaning" }, "dirty").map((r) => r.no)).toEqual(["101"]);
    expect(lane(rooms, {}, "dirty", { mine: true, me: "me" }).map((r) => r.no)).toEqual(["101"]);
    expect(lane(rooms, {}, "dirty", { floor: "2" }).map((r) => r.no)).toEqual(["102"]);
    expect(stateOf(rooms[0], {})).toBe("dirty");
  });
  it("moves by drag or by a Move to box, asks why before out of order, and never moves a room with a guest", () => {
    expect(src).toMatch(/onDrop=/);
    expect(src).toMatch(/aria-label=\{`Move room \$\{r\.no\} to`\}/);
    expect(src).toMatch(/if \(status === "blocked"\) \{ setWhy/);
    expect(src).toMatch(/room\.state === "occupied"\) return/);
    expect(src).toMatch(/draggable=\{!locked\}/);
  });
  it("shows the cleaner box only to people who may give rooms out", () => {
    expect(src).toMatch(/\{canAssign && <Select/);
  });
  it("sends the room's version with every change, so a stale board gets a clear answer", () => {
    expect(src).toMatch(/\{ \.\.\.patch, version: room\.version \}/);
  });
});
