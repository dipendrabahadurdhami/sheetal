// The rules that match listings to a buyer requirement (no database).
import { describe, expect, it } from "vitest";
import { fit, wantedFrom } from "../src/modules/requirements/match.js";

const house = { purpose: "sale", category: "House", title: "House at Tokha", area: "Tokha", city: "Kathmandu", district: "Kathmandu", price: 55_000_000, bedrooms: 4 };

describe("requirement matching", () => {
  const w = wantedFrom({ tenant_option: "Buy", property_type: "House", location: "Tokha, Kapan", min_budget: "50000000", max_budget: "60000000", bedrooms: "3" });
  it("reads what was asked", () => {
    expect(w).toMatchObject({ purpose: "sale", areas: ["tokha", "kapan"], min: 50_000_000, max: 60_000_000, bedrooms: 3 });
    expect(w.categories).toContain("House");
  });
  it("scores area, budget and bedrooms, and says what doesn't fit", () => {
    expect(fit(w, house)).toEqual({ score: 8, fits: ["Area", "Budget", "Bedrooms"], misses: [] });
    expect(fit(w, { ...house, area: "Baneshwor", title: "House", price: 65_000_000, bedrooms: 2 })!.misses).toEqual(["Other area", "A little over budget", "Fewer bedrooms"]);
  });
  it("never offers the wrong deal, the wrong kind, or a price far over budget", () => {
    expect(fit(w, { ...house, purpose: "rent" })).toBeNull();
    expect(fit(w, { ...house, category: "Land" })).toBeNull();
    expect(fit(w, { ...house, price: 90_000_000 })).toBeNull();
  });
});
