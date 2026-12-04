/* Renders one effect in isolation, across its parameter range, as a contact
 * sheet. For judging an effect by eye — the tests can prove a filter graph is
 * well-formed, they cannot tell you it looks right.
 *
 *   node scripts/compare.mjs displacementMap intensity 1,25,50,100
 *   node scripts/compare.mjs halftoneRegions coverage 20,50,80
 *   node scripts/compare.mjs dotScreen density 30,60,90
 *
 * Chromium is the renderer because it supports SMIL and the full filter set.
 */

import { chromium } from "playwright";
import sharp from "sharp";
import { mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ART = process.env.ART ?? join(ROOT, "../decayprojesi");
const OUT = join(ROOT, "preview");

const core = await import(join(ROOT, "dist/core/index.js"));
const svgMod = await import(join(ROOT, "dist/svg/index.js"));

const [effect, param, listArg] = process.argv.slice(2);
if (!effect) {
  console.error("usage: node scripts/compare.mjs <effect> [param] [v1,v2,v3]");
  process.exit(1);
}
const values = (listArg ?? "").split(",").filter(Boolean).map(Number);

const W = 360, H = 475;

const png = await sharp(join(ART, process.env.PIECE ?? "patin1.png"))
  .flatten({ background: "#0a0a0f" })
  .resize(W, H, { kernel: "lanczos3" })
  .png({ compressionLevel: 9, palette: true, colours: 16, dither: 0 })
  .toBuffer();
const image = "data:image/png;base64," + png.toString("base64");

/** The effect alone, so nothing else can be blamed for how it looks. */
function render(value) {
  const effects = core.initEffects();
  effects[effect].enabled = true;
  if (param && value !== undefined) effects[effect].params[param] = value;
  return svgMod.buildSVG({ image, width: W, height: H, effects, only: [effect] });
}

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H } });

const cells = [];
const labels = [];
const shots = values.length ? values : [undefined];

/* A pristine render first, so degradation is measured against something. */
{
  const effects = core.initEffects();
  const out = svgMod.buildSVG({ image, width: W, height: H, effects });
  await page.setContent(`<body style="margin:0">${out}</body>`, { waitUntil: "load" });
  await page.waitForTimeout(400);
  cells.push(await page.screenshot({ type: "png" }));
  labels.push("source");
}

for (const v of shots) {
  const out = render(v);
  await page.setContent(`<body style="margin:0">${out}</body>`, { waitUntil: "load" });
  /* Let SMIL advance past t=0 — several layers are mid-animation by design. */
  await page.waitForTimeout(900);
  cells.push(await page.screenshot({ type: "png" }));
  labels.push(v === undefined ? effect : `${param}=${v}`);
  console.log(`${labels.at(-1).padEnd(16)} ${(out.length / 1024).toFixed(0)} KB`);
}

await browser.close();

const cw = 300, ch = Math.round((H / W) * cw);
const composite = await Promise.all(
  cells.map(async (buf, i) => ({
    input: await sharp(buf).resize(cw, ch).png().toBuffer(),
    left: i * cw,
    top: 0,
  })),
);
const name = `_cmp_${effect}${param ? "_" + param : ""}.png`;
await sharp({ create: { width: cw * cells.length, height: ch, channels: 3, background: "#111" } })
  .composite(composite)
  .png()
  .toFile(join(OUT, name));

console.log(`\n${labels.join("  |  ")}`);
console.log(`wrote preview/${name}`);
