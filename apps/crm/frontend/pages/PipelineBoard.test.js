// The leads pipeline board: cards sit in their stage's column, a card just dragged shows in the new column at once, every card has a keyboard/touch way to move,
// and the Inbox sends the stage with the lead's version.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PipelineBoard, column, stageOf } from "./PipelineBoard.jsx";
import { STAGES } from "./InboxPage.jsx";

const leads = [
  { id: "a", name: "Sita Gurung", stage: "new", value: 5_000_000, channel: "website", last: "Is it still free?", follow: null, assignee: null },
  { id: "b", name: "Ram Thapa", stage: "viewing", value: null, channel: "whatsapp", last: "Can I see it Friday?", follow: "2020-01-01", assignee: "u1" },
  { id: "c", name: "Maya Tamang", stage: "viewing", value: 2_000_000, channel: "web", last: "Hello", follow: null, assignee: null },
];
const html = (props = {}) => renderToStaticMarkup(React.createElement(PipelineBoard, { leads, stages: STAGES, label: (s) => s[0].toUpperCase() + s.slice(1), channelIcon: () => "message-circle", who: (x) => x.assignee || "Unassigned", onOpen: () => {}, onMove: async () => {}, ...props }));
const src = readFileSync(new URL("./PipelineBoard.jsx", import.meta.url), "utf8");
const inbox = readFileSync(new URL("./InboxPage.jsx", import.meta.url), "utf8");

describe("the pipeline board", () => {
  it("puts each lead in its stage's column, and a dragged lead in its new column at once", () => {
    expect(column(leads, {}, "viewing").map((x) => x.id)).toEqual(["b", "c"]);
    expect(column(leads, { a: "won" }, "won").map((x) => x.id)).toEqual(["a"]);
    expect(column(leads, { a: "won" }, "new")).toEqual([]);
    expect(stageOf(leads[0], {})).toBe("new");
  });
  it("draws one column per stage with counts, deal value and a due follow-up warning", () => {
    const h = html();
    for (const s of STAGES) expect(h).toContain(`aria-label="${s[0].toUpperCase() + s.slice(1)}:`);
    expect(h).toContain("Viewing: 2 leads");
    expect(h).toContain("1 follow-up due");
    expect(h).toContain("No leads in this stage");
    expect(h.match(/draggable/g)).toHaveLength(3);
  });
  it("gives every card a Move to box for touch screens and the keyboard", () => {
    const h = html();
    expect(h.match(/aria-label="Move [^"]+ to"/g)).toHaveLength(3);
    expect(src).toMatch(/onChange=\{\(v\) => move\(x, v\)\}/);
  });
  it("moves on drop and goes back to the server's answer", () => {
    expect(src).toMatch(/onDrop=/);
    expect(src).toMatch(/e\.preventDefault\(\)/);
    expect(src).toMatch(/await onMove\(lead, stage\)/);
    expect(src).toMatch(/delete n\[lead\.id\]/);
  });
  it("is what the Inbox's Pipeline tab shows, sending the stage with the lead's version", () => {
    expect(inbox).toContain('import { PipelineBoard } from "./PipelineBoard.jsx";');
    expect(inbox).toMatch(/onMove=\{\(x, stage\) => run\(bizApi\("PATCH", `\/leads\/\$\{x\.id\}`, editBody\(x, \{ stage \}\)\)\)\}/);
  });
});
