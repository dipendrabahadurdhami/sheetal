// Which listings fit what a buyer asked for: the same deal (buy or rent) and kind of property, then points for area, budget and bedrooms.
// Where it fits: routes.ts (GET /requirements/:id/matches). Pure: no database, so the rules are tested on their own.
// Rules: a listing priced far above the budget is never offered; everything else is shown with what fits and what doesn't.

import { categoriesFor } from "@sheetal/backend-core/domain/forms";

export interface Wanted { purpose: "rent" | "sale" | null; categories: string[]; areas: string[]; min: number | null; max: number | null; bedrooms: number | null }
export interface Candidate { purpose: string; category: string; title: string; area: string | null; city: string | null; district: string | null; price: number | null; bedrooms: number | null }
export interface Fit { score: number; fits: string[]; misses: string[] }

const amount = (v: unknown) => { const n = Number(String(v ?? "").replace(/[^\d.]/g, "")); return n > 0 ? n : null; };

/** What the requirement form's answers ask for. */
export function wantedFrom(details: unknown): Wanted {
  const d = (details ?? {}) as Record<string, unknown>;
  const deal = String(d.tenant_option ?? "");
  return {
    purpose: /rent|lease/i.test(deal) ? "rent" : /buy|purchase|invest/i.test(deal) ? "sale" : null,
    categories: categoriesFor(String(d.property_type ?? "")),
    areas: String(d.location ?? "").split(/[,;/]| and /i).map((x) => x.trim().toLowerCase()).filter((x) => x.length >= 3),
    min: amount(d.min_budget), max: amount(d.max_budget), bedrooms: amount(d.bedrooms),
  };
}

/** How well one listing fits, or null when it shouldn't be offered at all. */
export function fit(w: Wanted, l: Candidate): Fit | null {
  if (w.purpose && l.purpose !== w.purpose) return null;
  if (w.categories.length && !w.categories.some((c) => c.toLowerCase() === l.category.toLowerCase())) return null;
  if (w.max && l.price && l.price > w.max * 1.25) return null;
  const fits: string[] = [], misses: string[] = [];
  let score = 0;
  if (w.areas.length) {
    const place = [l.area, l.city, l.district, l.title].filter(Boolean).join(" ").toLowerCase();
    if (w.areas.some((a) => place.includes(a))) { fits.push("Area"); score += 4; } else misses.push("Other area");
  }
  if (w.min || w.max) {
    if (!l.price) misses.push("No price");
    else if (w.max && l.price > w.max) misses.push("A little over budget");
    else if (w.min && l.price < w.min * 0.8) misses.push("Under budget");
    else { fits.push("Budget"); score += 3; }
  }
  if (w.bedrooms) {
    if ((l.bedrooms ?? 0) >= w.bedrooms) { fits.push("Bedrooms"); score += 1; } else misses.push("Fewer bedrooms");
  }
  return { score, fits, misses };
}
