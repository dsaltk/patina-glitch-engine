/* The garden's arc, measured and by eye.
 *
 * Bloom has one requirement the tests cannot check: that it stays subtle for
 * years and only takes the frame over after a thousand days or more. This
 * prints how much of the frame the flowers cover at each age (averaged over
 * many tokens, rasterised flowers only), then renders real Extreme tokens
 * with their gardens at those ages into one sheet.
 *
 *   node scripts/bloom-sheet.mjs                          coverage + sheet
 *   node scripts/bloom-sheet.mjs --tokens 4,12,77 --transfers 80
 *   node scripts/bloom-sheet.mjs --days 1000 --sleep 30,20,10,0   one age, waking
 *   node scripts/bloom-sheet.mjs --coverage               numbers only
 *
 * The coverage pass uses sharp (librsvg) on the flowers alone, which is fine:
 * they are plain shapes, and the static frame is the fully open one. The
 * sheet uses Chromium, because the glitch underneath needs it.
 */

import { mkdir, readdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ART = process.env.ART ?? join(ROOT, "../decayprojesi");
const OUT = join(ROOT, "preview");

const core = await import(join(ROOT, "dist/core/index.js"));
const svg = await import(join(ROOT, "dist/svg/index.js"));

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const has = (name) => process.argv.includes(name);
const list = (s) => s.split(",").map(Number);

const W = 360;
const H = 475;
const HEAD = 56;
const DAYS = list(arg("--days", "0,7,30,100,365,730,1000,1500,2000,3000"));
const SLEEP = list(arg("--sleep", "0"));

const WHITE = "data:image/png;base64," + (await sharp({ create: { width: 1, height: 1, channels: 3, background: "#fff" } }).png().toBuffer()).toString("base64");

async function coverage() {
  console.log("days  flowers  covered (mean / min / max over 24 tokens)");
  for (const d of DAYS) {
    const fr = [];
    for (let id = 1; id <= 24; id++) {
      /* Any opaque picture will do: the tone filters force alpha to 1
         inside the flowers, so coverage does not depend on the artwork. */
      const s = svg.bloomSVG({ seed: core.tokenSeed(id * 13), days: d }, W, H, WHITE);
      const { data } = await sharp(Buffer.from(s)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      let on = 0;
      /* Solid flower only. The aura and the ink under the garden are
         translucent (alpha well under 200), and counting them measured the
         halo, not the flowers — every age read ~1.5x as covered. */
      for (let k = 3; k < data.length; k += 4) if (data[k] > 200) on++;
      fr.push(on / (W * H));
    }
    const pc = (v) => (v * 100).toFixed(1).padStart(5) + "%";
    console.log(
      String(d).padEnd(6) + String(svg.bloomCount(d)).padEnd(9) +
      pc(fr.reduce((a, b) => a + b, 0) / fr.length) + " / " + pc(Math.min(...fr)) + " / " + pc(Math.max(...fr)),
    );
  }
}

async function artwork(file) {
  const buf = await sharp(join(ART, file))
    .flatten({ background: "#0a0a0f" })
    .resize(W, H, { kernel: "lanczos3" })
    .png({ compressionLevel: 9, palette: true, colours: 16, dither: 0 })
    .toBuffer();
  return "data:image/png;base64," + buf.toString("base64");
}

async function sheet() {
  const files = (await readdir(ART)).filter((f) => f.endsWith(".png"))
    .sort(new Intl.Collator(undefined, { numeric: true }).compare);
  if (!files.length) throw new Error(`no artworks in ${ART}. Set ART=<dir>.`);

  const tokens = list(arg("--tokens", "4,12,77"));
  const transfers = Number(arg("--transfers", 80));
  const { chromium } = await import("playwright");
  /* The full Chromium build, not the headless shell — see ../CLAUDE.md. */
  const browser = await chromium.launch({ channel: "chromium" }).catch(() => chromium.launch());
  const page = await browser.newPage({ viewport: { width: W, height: H } });

  /* Columns: every age at every sleep depth, ages outermost. */
  const cols = DAYS.flatMap((d) => SLEEP.map((sl) => ({ d, sl })));
  const tiles = [];
  for (const [row, id] of tokens.entries()) {
    const image = await artwork(files[(id - 1) % files.length]);
    const effects = core.generateForToken(core.tokenSeed(id), transfers, core.severityFor(transfers));
    for (const [col, { d, sl }] of cols.entries()) {
      const out = svg.buildSVG({
        image, width: W, height: H, effects,
        bloom: { seed: core.tokenSeed(id), days: d, sleep: sl },
      });
      await page.setContent(`<body style="margin:0;background:#000">${out}</body>`, { waitUntil: "load" });
      /* Past the three-second unfold, so the young flowers are open. */
      await page.waitForTimeout(3300);
      tiles.push({ input: await page.screenshot(), left: col * W, top: HEAD + row * H });
      process.stdout.write(".");
    }
  }
  await browser.close();

  await mkdir(OUT, { recursive: true });
  const file = join(OUT, "bloom-sheet.png");
  /* Every column labelled, so a sheet read later says what it shows. */
  const label = (c) => [`Day ${c.d}`, `${svg.bloomCount(c.d)} flowers`, c.sl ? `asleep ${c.sl}d` : ""].filter(Boolean).join(" · ");
  const head = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W * cols.length}" height="${HEAD}"><rect width="100%" height="100%" fill="#111"/>` +
    cols.map((c, i) => `<text x="${i * W + W / 2}" y="37" text-anchor="middle" font-family="Helvetica, Arial" font-size="24" font-weight="bold" fill="#f2f2f2">${label(c)}</text>`).join("") + `</svg>`);
  await sharp({ create: { width: W * cols.length, height: HEAD + H * tokens.length, channels: 3, background: "#000" } })
    .composite([{ input: head, left: 0, top: 0 }, ...tiles]).png().toFile(file);
  console.log(`\ncolumns = ${cols.map(label).join(", ")}; rows = tokens ${tokens.join(", ")} at ${transfers} transfers`);
  console.log(`wrote ${file}`);
}

await coverage();
if (!has("--coverage")) await sheet();
