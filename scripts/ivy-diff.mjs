/* The token's ivy (ivyGarden) against the drawing it was tightened from
 * (ivyMarkup), rendered at 2x: the picture must not move when the markup does.
 *
 *   CHROME=<path> node scripts/ivy-diff.mjs            # prints, writes preview/ivy-diff-*.png
 *
 * Each case is one still: a token, an age, asleep or awake, and a moment of
 * the wind (the SVG clock is paused and set, so both sides hold the same one).
 * Prints the mean difference (of 255), the share of pixels off by more than
 * 24, and how long each took to first paint. Cases run side by side.
 */
import { chromium } from "playwright";
import sharp from "sharp";
import { mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ART = process.env.ART ?? join(ROOT, "../decayprojesi");
const { ivyMarkup, ivyGarden } = await import(join(ROOT, "dist/svg/index.js"));
const { tokenSeed } = await import(join(ROOT, "dist/core/index.js"));
const W = 360, H = 475, JOBS = Number(process.env.JOBS ?? 4);

/* [token, days, sleep, seconds] */
const CASES = [[1, 30, 0, 0], [12, 300, 0, 7.6], [12, 1500, 12, 0], [18, 1500, 0, 0], [18, 1500, 0, 22], [77, 900, 0, 13.5], [200, 3000, 0, 33.8], [333, 100, 5, 0]];

const doc = (img, g) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs><image id="srcImg" href="${img}" width="${W}" height="${H}" style="image-rendering:pixelated" preserveAspectRatio="none"/></defs><use href="#srcImg"/>${g}</svg>`;

await mkdir(join(ROOT, "preview"), { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME });
async function shot(svg, at) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  const t0 = Date.now();
  await page.setContent(`<body style="margin:0">${svg}`);
  await page.evaluate((t) => { const s = document.querySelector("svg"); s.pauseAnimations(); s.setCurrentTime(t); }, at);
  const png = await page.screenshot();
  const nodes = await page.evaluate(() => document.querySelectorAll("*").length);
  await page.close();
  return { png, ms: Date.now() - t0, nodes };
}
async function run([id, days, sleep, at]) {
  const png = await sharp(join(ART, `patin${id}.png`)).flatten({ background: "#0a0a0f" }).resize(W, H).png({ palette: true, colours: 16, dither: 0 }).toBuffer();
  const img = "data:image/png;base64," + png.toString("base64"), st = { seed: tokenSeed(id), days, sleep };
  const a = await shot(doc(img, ivyMarkup(st, W, H)), at), b = await shot(doc(img, ivyGarden(st, W, H)), at);
  const [ra, rb] = await Promise.all([a, b].map((s) => sharp(s.png).removeAlpha().raw().toBuffer()));
  let sum = 0, off = 0;
  const d = Buffer.alloc(ra.length);
  for (let i = 0; i < ra.length; i += 3) {
    let m = 0;
    for (let c = 0; c < 3; c++) { const e = Math.abs(ra[i + c] - rb[i + c]); sum += e; if (e > m) m = e; }
    if (m > 24) off++;
    d[i] = d[i + 1] = d[i + 2] = Math.min(255, m * 4);
  }
  const strip = await sharp({ create: { width: W * 6, height: H * 2, channels: 3, background: "#000" } })
    .composite([{ input: a.png, left: 0, top: 0 }, { input: b.png, left: W * 2, top: 0 }, { input: await sharp(d, { raw: { width: W * 2, height: H * 2, channels: 3 } }).png().toBuffer(), left: W * 4, top: 0 }]).png().toBuffer();
  await sharp(strip).toFile(join(ROOT, `preview/ivy-diff-${id}-${days}-${sleep}-${at}.png`));
  console.log(`token ${id} day ${days} sleep ${sleep} at ${at}s: mean ${(sum / ra.length).toFixed(3)}, off ${(300 * off / ra.length).toFixed(3)}%, ${a.ms} -> ${b.ms} ms, nodes ${a.nodes} -> ${b.nodes}`);
}
const queue = [...CASES];
await Promise.all(Array.from({ length: JOBS }, async () => { while (queue.length) await run(queue.shift()); }));
await browser.close();
