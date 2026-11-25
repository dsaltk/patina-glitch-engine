/* Measures the tube's tone for #crtSkin: eleven flat greys through CRT
 * Static at its default settings (no static, no flicker, no beam — the skin
 * burns that itself), each read back as
 * the mean of a central patch whole triad cells wide, per channel, divided
 * by the skin print's 0.95. Prints SKIN_RB and SKIN_G for svg/layers/crt.ts.
 * Run after any change to the tube's look; the GPU skin imports the same.
 *   node scripts/crt-tone.mjs
 */
import { chromium } from "playwright";
import sharp from "sharp";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const core = await import(join(process.env.DIST ?? join(ROOT, "dist"), "core/index.js"));
const svgMod = await import(join(process.env.DIST ?? join(ROOT, "dist"), "svg/index.js"));
const W = 719, H = 949;
const browser = await chromium.launch({ channel: process.env.CH ?? "chromium" });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
const rb = [], g = [];
for (let i = 0; i <= 10; i++) {
  const v = Math.round(i * 25.5);
  const png = await sharp({ create: { width: 360, height: 475, channels: 3, background: { r: v, g: v, b: v } } }).png().toBuffer();
  const effects = core.initEffects();
  effects.crtStatic.enabled = true;
  effects.crtStatic.params.static = 0;
  effects.crtStatic.params.flicker = 0;
  effects.crtStatic.params.look = Number(process.env.LOOK ?? 100);
  const svg = svgMod.buildSVG({ image: "data:image/png;base64," + png.toString("base64"), width: W, height: H, effects, scale: W / 360, only: ["crtStatic"] });
  await page.setContent(`<body style="margin:0;background:#000">${svg}</body>`);
  await page.waitForTimeout(300);
  /* The glare is not the tube's tone, and the skin burns the beam itself:
     read the tube without either. */
  await page.evaluate(() => document.querySelectorAll('rect[fill="url(#crtGlare)"], rect[fill="url(#crtBeam)"]').forEach((r) => r.remove()));
  const shot = await page.screenshot({ clip: { x: W / 2 - 60, y: H / 2 - 66, width: 120, height: 132.48 } });
  const s = await sharp(shot).stats();
  rb.push((s.channels[0].mean + s.channels[2].mean) / 2 / 255 / 0.95);
  g.push(s.channels[1].mean / 255 / 0.95);
}
await browser.close();
const f = (a) => a.map((x) => (Math.round(Math.min(1, x) * 1000) / 1000).toString()).join(" ");
console.log(`SKIN_RB = "${f(rb)}"`);
console.log(`SKIN_G  = "${f(g)}"`);
