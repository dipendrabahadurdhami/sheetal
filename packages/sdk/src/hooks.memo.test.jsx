// Page memory in useApiGet / useApiList: a page opened before draws its last answer on the very first render (no "Loading" first),
// then refreshes. Rendered with react-dom/server, where effects never run, so what shows comes only from the memory.
import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { memoKey, useApiGet, useApiList } from "./hooks.js";
import { forget, remember } from "./requests.js";

const api = async () => ({ data: [] });
function Rooms() { const { data } = useApiGet("/rooms", { api, tenantId: "t1" }); return <p>{data ? data.map((r) => r.name).join(",") : "loading"}</p>; }
function Leads() { const { rows } = useApiList("/leads", { status: "new" }, { api, tenantId: "t1" }); return <p>{rows ? rows.length : "loading"}</p>; }

describe("page memory in the API hooks", () => {
  it("shows Loading the first time, and the remembered answer when the page is opened again", () => {
    forget();
    expect(renderToStaticMarkup(<Rooms />)).toContain("loading");
    remember(memoKey(api, "t1", "all", "/rooms"), { data: [{ name: "101" }, { name: "102" }] });
    expect(renderToStaticMarkup(<Rooms />)).toContain("101,102");
  });
  it("keeps each business apart", () => {
    forget();
    remember(memoKey(api, "t2", "all", "/rooms"), { data: [{ name: "other" }] });
    expect(renderToStaticMarkup(<Rooms />)).toContain("loading");
  });
  it("works for lists with filters", () => {
    forget();
    remember(memoKey(api, "t1", "all", "/leads?status=new"), { data: [{ id: 1 }, { id: 2 }, { id: 3 }] });
    expect(renderToStaticMarkup(<Leads />)).toContain("<p>3</p>");
  });
});
