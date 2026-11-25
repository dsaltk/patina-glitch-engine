/* One effect at the tool's working size and 2x device pixels, with a crop,
 * in full Chromium: the CRT cannot be judged at 360 px on the CPU raster.
 *   node scripts/crt-look.mjs <out.png> <piece> <effect[@param=v...]>...
 *   DIST=<other build> to render an older engine beside it
 */
import { chromium } from "playwright";
import sharp from "sharp";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ART = process.env.ART ?? join(ROOT, "../decayprojesi");
const core = await import(join(process.env.DIST ?? join(ROOT, "dist"), "core/index.js"));
const svgMod = await import(join(process.env.DIST ?? join(ROOT, "dist"), "svg/index.js"));
const [out, piece, ...specs] = process.argv.slice(2);
const W = 719, H = 949, SW = 360, SH = 475;
const png = await sharp(join(ART, piece)).flatten({ background: "#0a0a0f" }).resize(SW, SH).png().toBuffer();
const image = "data:image/png;base64," + png.toString("base64");
const effects = core.initEffects();
const only = [];
for (const s of specs) {
  const [k, ...kv] = s.split("@");
  effects[k].enabled = true; only.push(k);
  for (const a of kv) { const [p, v] = a.split("="); effects[k].params[p] = isNaN(+v) ? v : +v; }
}
const svg = svgMod.buildSVG({ image, width: W, height: H, effects, scale: W / SW, only });
const browser = await chromium.launch({ channel: process.env.CH ?? "chromium" });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
await page.setContent(`<body style="margin:0;background:#000">${svg}</body>`);
await page.waitForTimeout(600);
await page.evaluate(() => document.querySelector("svg")?.pauseAnimations?.());
const full = await page.screenshot();
await browser.close();
const left = await sharp(full).resize(W, H).toBuffer();
const crop = await sharp(full).extract({ left: 500, top: 700, width: 600, height: 800 }).resize(W, H * 0 + 949, { fit: "contain" }).toBuffer();
await sharp({ create: { width: W * 2, height: H, channels: 3, background: "#000" } })
  .composite([{ input: left, left: 0, top: 0 }, { input: crop, left: W, top: 0 }]).png().toFile(out);
console.log("wrote", out);
