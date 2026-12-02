// Makes a smaller copy (400 px wide, WebP) of every property thumbnail, next to the existing 800 px one.
// Where it fits: cards on phones and small card slots on computers show a photo about 130 to 300 px wide; the 800 px
// thumbnail is about 84 KB, this copy is much lighter and looks the same at that size. The site picks the right one
// by itself (srcset). Nothing existing is changed or removed.
//   MEDIA_DIR=/srv/sheetal-media node scripts/make-thumb-variants.mjs            (all that are missing; safe to run again)
//   MEDIA_DIR=... LIMIT=20 node scripts/make-thumb-variants.mjs                  (a quick test)
// How it works: reads <MEDIA_DIR>/property/thumbnail/<name>.<ext>, writes <MEDIA_DIR>/property/thumbnail-sm/<name>.webp,
// quality 80 with a light sharpen (the same recipe as the 800 px thumbnails). A photo that already has its copy is skipped.
// Rules: written through a temporary file, so a stopped run never leaves half a photo; two photos at a time.

import { mkdir, readdir, rename, stat, writeFile } from "node:fs/promises";
import { join, parse } from "node:path";
import sharp from "sharp";

const MEDIA = process.env.MEDIA_DIR || "/srv/sheetal-media";
const LIMIT = Number(process.env.LIMIT) || Infinity;
const from = join(MEDIA, "property", "thumbnail");
const to = join(MEDIA, "property", "thumbnail-sm");
await mkdir(to, { recursive: true });

const have = new Set((await readdir(to)).map((f) => parse(f).name));
const todo = (await readdir(from)).filter((f) => /\.(jpe?g|png|webp)$/i.test(f) && !have.has(parse(f).name)).slice(0, LIMIT);
console.log(`${todo.length} to make (${have.size} already done)`);

let done = 0, failed = 0;
async function one(f) {
  try {
    const out = join(to, `${parse(f).name}.webp`);
    const buf = await sharp(join(from, f), { failOn: "none", limitInputPixels: 120_000_000 })
      .rotate()
      .resize({ width: 400, height: 400, fit: "inside", withoutEnlargement: true, kernel: "lanczos3" })
      .sharpen({ sigma: 0.5 })
      .webp({ quality: 80, effort: 5, smartSubsample: true })
      .toBuffer();
    const tmp = `${out}.${process.pid}.tmp`;
    await writeFile(tmp, buf);
    await rename(tmp, out);
    done++;
  } catch (e) { failed++; console.warn("skipped", f, e.message); }
  if ((done + failed) % 1000 === 0) console.log(`${done + failed} / ${todo.length}`);
}
const queue = [...todo];
await Promise.all([0, 1].map(async () => { for (let f; (f = queue.shift()); ) await one(f); }));
console.log(`made ${done}, skipped ${failed}`);
