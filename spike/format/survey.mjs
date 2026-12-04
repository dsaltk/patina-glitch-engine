/* Phase 0, part E — does the whole collection share the hero's character?

   The PNG-palette recommendation rests on the artwork being flat-colour
   illustration with a small palette. hero.png had 25 colours, but it is the site
   hero, not a gallery piece. If any of the 400 are painterly or gradient-heavy,
   palette PNG balloons for those and the format decision has to account for the
   worst case, not the median.

   Surveys every piece: dimensions, exact unique-colour count, alpha usage, and
   edge energy. Cheap enough to run over all 400 rather than sample. */

import sharp from "sharp";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const DIR = process.env.DIR ?? "../../../decayprojesi";
const BACKDROP = "#0a0a0f";
const CONCURRENCY = 8;

async function analyse(file) {
  const path = join(DIR, file);
  const meta = await sharp(path).metadata();

  let alphaUsed = false;
  if (meta.hasAlpha) {
    const st = await sharp(path).ensureAlpha().extractChannel(3).stats();
    alphaUsed = st.channels[0].min < 255;
  }

  const { data, info } = await sharp(path)
    .flatten({ background: BACKDROP })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const set = new Set();
  for (let i = 0; i < data.length; i += 3) {
    set.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
  }

  /* Mean absolute horizontal neighbour delta. Flat vector art stays low even
     with hard edges because most pixels sit inside a solid region; dithered or
     photographic work runs high. */
  let g = 0, n = 0;
  for (let y = 0; y < info.height; y += 2) {
    for (let x = 1; x < info.width; x++) {
      const i = (y * info.width + x) * 3, j = i - 3;
      g += Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]);
      n += 3;
    }
  }

  return {
    file,
    w: meta.width,
    h: meta.height,
    px: info.width * info.height,
    colours: set.size,
    alphaUsed,
    grad: g / n,
  };
}

async function main() {
  const files = (await readdir(DIR)).filter((f) => f.toLowerCase().endsWith(".png"))
    .sort(new Intl.Collator(undefined, { numeric: true }).compare);
  console.log(`surveying ${files.length} artworks in ${DIR}\n`);

  const rows = [];
  let done = 0;
  const queue = [...files];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let f = queue.shift(); f; f = queue.shift()) {
        try {
          rows.push(await analyse(f));
        } catch (e) {
          rows.push({ file: f, error: e.message });
        }
        if (++done % 50 === 0) process.stderr.write(`  ${done}/${files.length}\n`);
      }
    }),
  );

  const ok = rows.filter((r) => !r.error);
  const bad = rows.filter((r) => r.error);
  if (bad.length) {
    console.log(`${bad.length} unreadable:`);
    for (const b of bad.slice(0, 5)) console.log(`  ${b.file}: ${b.error}`);
  }

  const stat = (key) => {
    const v = ok.map((r) => r[key]).sort((a, b) => a - b);
    const q = (p) => v[Math.min(v.length - 1, Math.floor(v.length * p))];
    return { min: v[0], p25: q(0.25), median: q(0.5), p75: q(0.75), p95: q(0.95), max: v[v.length - 1] };
  };

  const fmt = (s, d = 0) =>
    `min ${s.min.toFixed(d)} | p25 ${s.p25.toFixed(d)} | med ${s.median.toFixed(d)} | p75 ${s.p75.toFixed(d)} | p95 ${s.p95.toFixed(d)} | max ${s.max.toFixed(d)}`;

  console.log(`colours    ${fmt(stat("colours"))}`);
  console.log(`gradient   ${fmt(stat("grad"), 2)}`);
  console.log(`width      ${fmt(stat("w"))}`);
  console.log(`height     ${fmt(stat("h"))}`);
  console.log(`alpha used: ${ok.filter((r) => r.alphaUsed).length}/${ok.length}`);

  const dims = new Map();
  for (const r of ok) dims.set(`${r.w}x${r.h}`, (dims.get(`${r.w}x${r.h}`) ?? 0) + 1);
  console.log(`\ndistinct dimensions: ${dims.size}`);
  for (const [d, c] of [...dims].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`  ${d}  ×${c}`);

  /* The decision boundary: <=256 colours fits an 8-bit palette losslessly. */
  const buckets = [
    ["<=16 (4-bit palette)", (c) => c <= 16],
    ["17-256 (8-bit palette)", (c) => c > 16 && c <= 256],
    ["257-4096", (c) => c > 256 && c <= 4096],
    ["4097-65536", (c) => c > 4096 && c <= 65536],
    [">65536 (photographic)", (c) => c > 65536],
  ];
  console.log("\npalette feasibility:");
  for (const [label, f] of buckets) {
    const n = ok.filter((r) => f(r.colours)).length;
    if (n) console.log(`  ${label.padEnd(24)} ${String(n).padStart(4)}  (${(n / ok.length * 100).toFixed(1)}%)`);
  }

  const worst = [...ok].sort((a, b) => b.colours - a.colours).slice(0, 10);
  console.log("\nlargest palettes (these drive the worst-case on-chain cost):");
  for (const r of worst) console.log(`  ${r.file.padEnd(16)} ${String(r.colours).padStart(7)} colours  ${r.w}x${r.h}  grad ${r.grad.toFixed(1)}`);

  await writeFile("out/survey.json", JSON.stringify(ok, null, 2));
  console.log(`\nwrote out/survey.json`);
}

main().catch((e) => { console.error(e); process.exit(1); });
