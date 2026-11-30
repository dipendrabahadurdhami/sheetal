// Editing a listing never loses what the form did not show (keepUnsent), and an imported listing opens with its facts filled in (formFromSaved).
import { describe, expect, it } from "vitest";
import { keepUnsent, columns } from "./presenter.js";
// @ts-ignore: shared form code is plain JavaScript without type files
import { formFromSaved, summaryOf } from "@sheetal/shared/data/listingForms";
// @ts-ignore: plain JavaScript
import { CATALOG } from "@sheetal/shared/data/catalog";

const imported = { description: "<p>Old story</p>", details: { rooms: [{ type: "Boudha 1BK apartment", price: 4000 }], check_in: "14:00" }, facilities: ["Wi-Fi"], private: {} } as never;

describe("editing a listing", () => {
  it("keeps the description and saved facts when the form did not send them", () => {
    const out = keepUnsent(imported, false, { description: null, facilities: [], details: { stars: "3 star" } }) as Record<string, unknown>;
    expect(out).not.toHaveProperty("description");
    expect(out).not.toHaveProperty("facilities");
    expect(out.details).toEqual({ rooms: [{ type: "Boudha 1BK apartment", price: 4000 }], check_in: "14:00", stars: "3 star" });
  });
  it("saves a new description, cleaned of unsafe tags", () => {
    const cols = columns("stay_unit", { description: "<p>Hi <b>there</b></p><script>x()</script>" } as never) as Record<string, unknown>;
    expect(String(cols.description)).toContain("<b>there</b>");
    expect(String(cols.description)).not.toContain("script");
    expect(keepUnsent(imported, true, cols)).toHaveProperty("description");
  });
  it("fills an imported stay's form from its saved facts", () => {
    const v = formFromSaved("stay_hotel", { title: "Kasturi", __saved: { details: { stars: "3 star", check_in: "14:00", house_rules: ["No smoking", "Pool closed after 10 PM"], rooms: [{ type: "Kasturi Deluxe Twin", bed: "Twin", price: 5000, count: 4, view: "Facing the pool", amenities: ["TV", "Mini bar"] }] }, facilities: ["Infinity swimming pool"], highlights: "Garden, Parking" } }, CATALOG);
    expect(v).not.toHaveProperty("__saved");
    expect(v.stars).toBe("s3");
    expect(v.checkIn).toBe("14");
    expect(v.rooms[0]).toMatchObject({ name: "Kasturi Deluxe Twin", type: "deluxe", bed: "twin", price: 5000, count: 4 });
    expect(v.highlights).toEqual(["Garden", "Parking"]);
    expect(summaryOf("stay_hotel", v, CATALOG).details.rooms[0].type).toBe("Kasturi Deluxe Twin");
    const sum = summaryOf("stay_hotel", v, CATALOG);
    expect(sum.facilities).toContain("Infinity swimming pool");
    expect(sum.details.house_rules).toEqual(["No smoking", "Pool closed after 10 PM"]);
    expect(sum.details.rooms[0]).toMatchObject({ view: "Facing the pool", amenities: ["TV", "Mini bar"] });
  });
});
