// Writes a ready-made page for every property and blog post, for search engines and link previews (WhatsApp, Facebook).
// Where it fits: the site is a single-page app, so a crawler that does not run scripts sees an empty page. nginx hands
// these files to known crawlers only (see the "$seo_bot" map in the nginx file); everyone else gets the normal app.
// How it works: reads the built dist/index.html, swaps in the title, description, canonical address, share card tags and
// structured data of each item, and puts the plain text into the page body. The app's own script is kept, so a crawler
// that does run scripts (Google) ends up on exactly the same page people see.
//   SEO_API=https://api.sheetalproperty.com/v1 SEO_DIST=/srv/sheetal/dist node scripts/generate-seo-pages.mjs
// Rules: files are written to <dist>/_seo/ only; a failed run leaves the old files in place.

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SITE = (process.env.VITE_SITE_URL || "https://sheetalproperty.com").replace(/\/$/, "");
const API = (process.env.SEO_API || "https://api.sheetalproperty.com/v1").replace(/\/$/, "");
const DIST = process.env.SEO_DIST || "dist";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clip = (s, n) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).replace(/\s\S*$/, "") + "…" : t; };
const rs = (n) => (Number(n) > 0 ? `Rs. ${Number(n).toLocaleString("en-IN")}` : "");

async function all(path) {
  const out = [];
  for (let page = 1; page <= 500; page++) {
    const r = await fetch(`${API}/${path}${path.includes("?") ? "&" : "?"}page=${page}&per_page=${path === "blog" ? 50 : 100}`);
    if (!r.ok) throw new Error(`${path} page ${page}: ${r.status}`);
    const j = await r.json();
    const items = Array.isArray(j) ? j : j.data || [];
    out.push(...items);
    const last = j.meta?.last_page ?? j.last_page ?? 1;
    if (page >= last || !items.length) break;
  }
  return out;
}

const shell = readFileSync(join(DIST, "index.html"), "utf8");

function page({ title, description, url, image, type, ld, body }) {
  let h = shell
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${esc(description)}" />`);
  const tags = [
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    `<meta property="og:type" content="${type}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    image ? `<meta property="og:image" content="${esc(image)}" />` : "",
    `<meta name="twitter:title" content="${esc(title)}" />`,
    `<meta name="twitter:description" content="${esc(description)}" />`,
    image ? `<meta name="twitter:image" content="${esc(image)}" />` : "",
    `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`,
  ].filter(Boolean).join("\n    ");
  h = h.replace("</head>", `    ${tags}\n  </head>`);
  return h.replace('<div id="root"></div>', `<div id="root">${body}</div>`);
}

const propertyPage = (p) => {
  const url = `${SITE}/property/${p.url}`;
  const place = [p.tol || p.property_location, p.city, p.district].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ");
  const rent = /rent/i.test(p.purpose || "");
  const price = rs(p.price || p.total_price);
  const facts = [p.property_type, p.bedrooms > 0 ? `${p.bedrooms} bedrooms` : "", p.bathrooms > 0 ? `${p.bathrooms} bathrooms` : "", p.area || ""].filter(Boolean);
  const title = clip(`${p.title || p.name} | Sheetal Property`, 70);
  const description = clip(`${p.title || p.name}${place ? ` in ${place}` : ""}${price ? `. ${price}${rent ? " per month" : ""}` : ""}${facts.length ? `. ${facts.join(", ")}` : ""}. See photos and contact the owner on Sheetal Property.`, 160);
  const image = p.feature_image || p.thumbnail || "";
  const ld = {
    "@context": "https://schema.org", "@type": "Product", name: p.title || p.name, description, url, ...(image ? { image } : {}), sku: p.property_code,
    ...(Number(p.price || p.total_price) > 0 ? { offers: { "@type": "Offer", priceCurrency: "NPR", price: Number(p.price || p.total_price), availability: Number(p.sold) ? "https://schema.org/SoldOut" : "https://schema.org/InStock", url } } : {}),
  };
  const body = `<main><h1>${esc(p.title || p.name)}</h1><p>${esc(place)}</p>${price ? `<p>${esc(price)}${rent ? " per month" : ""}</p>` : ""}<ul>${facts.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>${image ? `<img src="${esc(image)}" alt="${esc(p.title || p.name)}" width="800" />` : ""}<p><a href="${SITE}">Sheetal Property</a> · <a href="${SITE}/${rent ? "rent" : "sale"}">More properties for ${rent ? "rent" : "sale"}</a></p></main>`;
  return page({ title, description, url, image, type: "product", ld, body });
};

const blogPage = (b) => {
  const url = `${SITE}/blog/${b.slug}`;
  const title = clip(`${b.title} | Sheetal Property Journal`, 70);
  const description = clip(b.excerpt || b.title, 160);
  const image = b.featured_image || b.image || "";
  const ld = { "@context": "https://schema.org", "@type": "Article", headline: b.title, description, url, ...(image ? { image } : {}), datePublished: b.published_at || b.created_at, publisher: { "@type": "Organization", name: "Sheetal Property", logo: { "@type": "ImageObject", url: `${SITE}/brand/logo-full.png` } } };
  const body = `<main><article><h1>${esc(b.title)}</h1>${b.category?.name ? `<p>${esc(b.category.name)}</p>` : ""}${image ? `<img src="${esc(image)}" alt="${esc(b.title)}" width="800" />` : ""}<p>${esc(b.excerpt || "")}</p><p><a href="${SITE}/blog">More from the Sheetal Property Journal</a></p></article></main>`;
  return page({ title, description, url, image, type: "article", ld, body });
};

const props = await all("all-properties");
const posts = await all("blog");
const tmp = join(DIST, "_seo.new");
rmSync(tmp, { recursive: true, force: true });
mkdirSync(join(tmp, "property"), { recursive: true });
mkdirSync(join(tmp, "blog"), { recursive: true });
let n = 0;
const safe = (s) => /^[A-Za-z0-9._-]{1,200}$/.test(s);
for (const p of props) if (p.url && safe(p.url)) { writeFileSync(join(tmp, "property", `${p.url}.html`), propertyPage(p)); n++; }
for (const b of posts) if (b.slug && safe(b.slug)) { writeFileSync(join(tmp, "blog", `${b.slug}.html`), blogPage(b)); n++; }
if (!n) throw new Error("no pages made");
rmSync(join(DIST, "_seo"), { recursive: true, force: true });
renameSync(tmp, join(DIST, "_seo"));
console.log(`SEO pages: ${n} written to ${join(DIST, "_seo")}`);
