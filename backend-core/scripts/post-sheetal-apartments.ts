// Posts a Shetal Living (Sheetal's serviced apartments) location as a stay on the website (the owner's photos and rate card of 27 Nov 2026).
// Run:   npx tsx scripts/post-sheetal-apartments.ts --place=hattigauda --dir=<photos folder> [--tenant=<id>] [--apply]
//        add --update to rewrite an existing post of that place (title, words, rooms, prices; the photos stay); --code=SP-0000 names the post.
// Without --apply it only says what it would do. Safe to run twice: a listing with the same title for the business is left alone.
// Each place is one stay listing with its apartment types as rooms (price per night), the long-stay rates, facilities, house rules and
// what is nearby. Boudha is added here when its photos come. Distances are approximate ("about"); the business can edit them later.

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { loadConfig, loadEnvFiles } from "@sheetal/platform/core/config";
import { listingCode, prefixFor } from "../src/domain/codes.js";
import { savePhoto } from "../src/lib/photos.js";

loadEnvFiles();
const config = loadConfig(process.env, "website");
const db = new PrismaClient({ datasources: { db: { url: config.DATABASE_URL } } });
const args = process.argv.slice(2);
const arg = (k: string) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const apply = args.includes("--apply");
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70);
const rs = (n: number) => `Rs. ${n.toLocaleString("en-IN")}`;

// Apartment-wide facilities (the owner: lift, Wi-Fi, AC, fridge, attached bathrooms, electricity, and what the photos show).
const FACILITIES = ["Free Wi-Fi", "Air conditioning", "Lift", "Refrigerator", "Kitchen with gas stove", "Dining table", "Smart TV", "Attached bathroom",
  "Hot shower", "Towels and toiletries", "Washing machine", "Balcony", "City and mountain view", "24-hour electricity", "Fully furnished"];
const RULES = ["No smoking inside", "No parties or loud music after 10 PM", "Valid ID for every guest at check-in", "Pets on request"];

type Unit = { type: string; beds: string; bedrooms: number; guests: number; night: number; n3: number; n7: number; n15: number; n30: number; about: string };
// Each place may list its own facilities and kitchen (what its photos and the owner say); otherwise the lists above are used.
const PLACES: Record<string, { title: string; area: string; city: string; district: string; intro: string; units: Unit[]; nearby: [string, string][]; facilities?: string[]; kitchen?: string[] }> = {
  hattigauda: {
    title: "Shetal Living Hattigauda: furnished 1BHK and 3BHK serviced apartments, Budhanilkantha",
    area: "Hattigauda", city: "Budhanilkantha", district: "Kathmandu",
    intro: `<b>Shetal Living</b>: fully furnished serviced apartments in <b>Hattigauda, Budhanilkantha</b>, on the quiet north side of Kathmandu, for a night, a week or a month.
Warm wooden floors and lighting, air-conditioned bedrooms, a bright living and dining room, a kitchen with gas, and a long balcony with a view
over the city to the hills. Ready to move in, for short and extended stays.`,
    units: [
      { type: "1BHK apartment", beds: "1 bedroom", bedrooms: 1, guests: 2, night: 5500, n3: 5300, n7: 5000, n15: 55000, n30: 90000, about: "Bedroom, living and dining, kitchen and bathroom" },
      { type: "3BHK apartment", beds: "3 bedrooms", bedrooms: 3, guests: 6, night: 10000, n3: 9800, n7: 9500, n15: 80000, n30: 130000, about: "Three bedrooms, living and dining, kitchen and bathrooms" },
    ],
    nearby: [
      ["Budhanilkantha Temple (Sleeping Vishnu)", "about 3 km"],
      ["Shivapuri Nagarjun National Park, Budhanilkantha gate", "about 4 km"],
      ["Budhanilkantha School", "about 2 km"],
      ["Grande International Hospital, Dhapasi", "about 5 km"],
      ["Maharajgunj and the Ring Road", "about 5 km"],
      ["Thamel", "about 9 km"],
      ["Tribhuvan International Airport", "about 12 km"],
    ],
  },
  boudha: {
    title: "Shetal Living Boudha: furnished 1BK and 2BHK serviced apartments near Boudhanath",
    area: "Boudha", city: "Kathmandu", district: "Kathmandu",
    intro: `<b>Shetal Living</b>: bright, fully furnished serviced apartments in <b>Boudha, Kathmandu</b>, close to Boudhanath Stupa and a short drive from the airport, for a
night, a week or a month. Wooden floors, air conditioning, a modern kitchen with microwave and fridge, a cosy living room, and a rooftop
terrace with a view of the mountains. Ready to move in, for short and extended stays.`,
    units: [
      { type: "1BK apartment", beds: "1 bedroom", bedrooms: 1, guests: 2, night: 4000, n3: 3800, n7: 3500, n15: 45000, n30: 75000, about: "Bedroom with a double bed, kitchen with dining table, and bathroom" },
      { type: "2BHK apartment", beds: "2 bedrooms", bedrooms: 2, guests: 4, night: 8000, n3: 7800, n7: 7500, n15: 65000, n30: 100000, about: "Two bedrooms, living room with sofa, kitchen with dining table, and bathroom" },
    ],
    nearby: [
      ["Boudhanath Stupa", "about 1 km"],
      ["Om Hospital, Chabahil", "about 2 km"],
      ["Kopan Monastery", "about 3 km"],
      ["Pashupatinath Temple", "about 3 km"],
      ["Tribhuvan International Airport", "about 4 km"],
      ["Thamel", "about 7 km"],
    ],
    facilities: ["Free Wi-Fi", "Air conditioning", "Refrigerator", "Microwave", "Electric kettle", "Kitchen with stove and chimney", "Dining table",
      "Living room with sofa", "Attached bathroom", "Hot shower", "Towels and toiletries", "Rooftop terrace", "Mountain view", "24-hour electricity", "Fully furnished"],
    kitchen: ["Stove", "Chimney hood", "Refrigerator", "Microwave", "Electric kettle", "Dining table", "Cooking basics"],
  },
  // Swayambhu (owner, 30 Nov 2026): "like the Boudha apartment", so the Boudha units and rates until the owner says otherwise.
  swayambhu: {
    title: "Shetal Living Swayambhu: furnished 1BK and 2BHK serviced apartments with garden, Kathmandu",
    area: "Swayambhu", city: "Kathmandu", district: "Kathmandu",
    intro: `<b>Shetal Living</b>: fully furnished serviced apartments in <b>Swayambhu, Kathmandu</b>, close to Swayambhunath Stupa, for a night, a
week or a month. A quiet, green place with a large lawn under a big shade tree, terraces and steps up to the houses: a classic red-brick house
and a modern cream house with bright corner windows. Ready to move in, for short and extended stays.`,
    units: [
      { type: "1BK apartment", beds: "1 bedroom", bedrooms: 1, guests: 2, night: 4000, n3: 3800, n7: 3500, n15: 45000, n30: 75000, about: "Bedroom with a double bed, kitchen and bathroom" },
      { type: "2BHK apartment", beds: "2 bedrooms", bedrooms: 2, guests: 4, night: 8000, n3: 7800, n7: 7500, n15: 65000, n30: 100000, about: "Two bedrooms, living room, kitchen and bathroom" },
    ],
    nearby: [
      ["Swayambhunath Stupa", "about 1 km"],
      ["Ring Road", "about 1 km"],
      ["Thamel", "about 3 km"],
      ["Kathmandu Durbar Square", "about 3 km"],
      ["Tribhuvan International Airport", "about 8 km"],
    ],
    facilities: ["Free Wi-Fi", "Fully furnished", "Equipped kitchen", "Refrigerator", "Dining table", "Living room", "Attached bathroom", "Hot shower",
      "Towels and toiletries", "Garden and lawn", "Terrace", "Parking", "24-hour electricity"],
  },
};

async function main() {
  const place = arg("place") ?? "";
  const P = PLACES[place];
  if (!P) throw new Error(`Give --place=${Object.keys(PLACES).join("|")}`);
  const dir = arg("dir");
  if (!dir || !existsSync(dir)) throw new Error("Give --dir=<folder with the photos> (sorted by name: the first is the cover).");
  const photos = readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort();
  if (photos.length < 3) throw new Error("At least 3 photos, please.");
  const tenant = arg("tenant")
    ? await db.tenant.findUniqueOrThrow({ where: { id: arg("tenant")! } })
    : await db.tenant.findFirstOrThrow({ where: { name: { equals: "Sheetal Property", mode: "insensitive" } }, orderBy: { createdAt: "asc" } });
  const head = await db.branch.findFirstOrThrow({ where: { tenantId: tenant.id }, orderBy: { createdAt: "asc" } });
  const owner = await db.membership.findFirst({ where: { tenantId: tenant.id, status: "active", role: { key: "owner" } }, select: { userId: true } });
  console.log(`Business: ${tenant.name}. ${apply ? "APPLYING" : "dry run"}. ${P.title} (${photos.length} photos: ${photos.join(", ")})`);
  const had = await db.listing.findFirst({ where: { tenantId: tenant.id, deletedAt: null, OR: [{ title: P.title }, { title: { startsWith: `Sheetal Apartments ${P.area}` } }, ...(arg("code") ? [{ code: arg("code")! }] : [])] }, select: { id: true, code: true, title: true } });
  const update = args.includes("--update");
  if (had && !update) { console.log(`= ${had.code} already there (${had.title}); add --update to rewrite it`); return; }
  if (had) console.log(`~ ${had.code}: "${had.title}" becomes "${P.title}"`);
  if (!apply) return;

  const lowest = Math.min(...P.units.map((u) => u.night));
  const description = `<p>${P.intro}</p>
<p><b>Apartments and prices</b> (per night, the more nights the lower the price):</p>
<ul>${P.units.map((u) => `<li><b>${u.type}</b>: ${u.about}; up to ${u.guests} guests. ${rs(u.night)} a night; ${rs(u.n3)} a night for 3+ nights; ${rs(u.n7)} a night for 7+ nights; ${rs(u.n15)} for 15 nights; ${rs(u.n30)} for 30 nights.</li>`).join("")}</ul>
<p><b>In every apartment:</b> ${(P.facilities ?? FACILITIES).join(", ")}.</p>
<p><b>To book:</b> call, WhatsApp or send an enquiry with your preferred location (Boudha, Hattigauda or Swayambhu), check-in date, number of
nights and number of guests. We check availability and send you the best option with photos and videos. Long stays (15 and 30 nights) are welcome.</p>
<p>Shetal Living also has apartments in ${Object.values(PLACES).filter((x) => x.area !== P.area).map((x) => x.area === "Hattigauda" ? "Hattigauda, Budhanilkantha" : x.area === "Boudha" ? "Boudha, near Boudhanath" : `${x.area}, ${x.city}`).join(" and ")}.</p>`;
  const more: [string, string][] = [
    ["Location", `${P.area}, ${P.city}, ${P.district}`],
    ...P.units.flatMap((u): [string, string][] => [
      [`${u.type}: 1 night`, rs(u.night)], [`${u.type}: 3+ nights`, `${rs(u.n3)} a night`], [`${u.type}: 7+ nights`, `${rs(u.n7)} a night`],
      [`${u.type}: 15 nights`, `${rs(u.n15)} in total`], [`${u.type}: 30 nights`, `${rs(u.n30)} in total`],
    ]),
    ...P.nearby.map(([k, v]): [string, string] => [`Nearby: ${k}`, v]),
  ];
  const fields = {
    title: P.title, description, price: BigInt(lowest), pricePer: "night", district: P.district, city: P.city, area: P.area,
    furnishing: "Fully furnished", facilities: P.facilities ?? FACILITIES,
    details: {
      rooms: P.units.map((u) => ({ type: `${u.type} (${u.beds})`, bed: "Double", beds: u.bedrooms, guests: u.guests, price: u.night, amenities: ["Air conditioning", "Free Wi-Fi", "Attached bathroom"] })),
      check_in: "14:00", check_out: "12:00", min_nights: 1, max_guests: Math.max(...P.units.map((u) => u.guests)),
      house_rules: RULES, nearby: P.nearby.map(([k]) => k), kitchen: P.kitchen ?? ["Gas stove", "Refrigerator", "Dining table", "Cooking basics"],
      bathroom_items: ["Hot shower", "Towels", "Toiletries"], more,
    },
  };
  if (had) {
    // The address (slug) stays the same, so links already shared keep working.
    await db.listing.update({ where: { id: had.id }, data: { ...fields, version: { increment: 1 } } });
    console.log(`updated ${had.code}`);
    return;
  }
  const files: string[] = [];
  for (const f of photos) files.push(await savePhoto(config.MEDIA_DIR, readFileSync(join(dir, f))));
  const now = new Date();
  const l = await db.listing.create({
    data: {
      code: `TMP-${Date.now()}`, slug: `tmp-${Date.now()}`, tenantId: tenant.id, branchId: head.id, userId: owner?.userId ?? null, createdBy: owner?.userId ?? null,
      kind: "stay_unit", purpose: "rent", category: "Stay", propertyType: "Serviced apartment", ...fields,
      status: "published", publishedAt: now, submittedAt: now, reviewedAt: now, province: "Bagmati",
      photos: { create: files.map((file, sort) => ({ file, sort })) },
    },
  });
  const code = listingCode(await prefixFor(db, tenant.id), l.id);
  const slug = `${slugify(P.title)}-${l.id}`;
  await db.listing.update({ where: { id: l.id }, data: { code, slug } });
  console.log(`posted ${code}: /property/${slug}`);
}

main().catch((e) => { console.error(e.message ?? e); process.exitCode = 1; }).finally(() => db.$disconnect());
