/* What one frame costs when the SVG is rasterised on the CPU, the way the
 * website's Save PNG / GIF buttons do it: SVG -> <img> -> canvas, SMIL
 * stripped, at a small size (cost is linear in pixels).
 *
 *   node scripts/raster-cost.mjs                        token 18 @ 80, total only
 *   node scripts/raster-cost.mjs --ablate               + each effect switched off
 *   node scripts/raster-cost.mjs --token 12 --transfers 90 --size 455x600
 *   node scripts/raster-cost.mjs --only byteBend,mirror   just these effects on
 *   node scripts/raster-cost.mjs --png out.png            also save the frame
 *
 * Runs `channel: "chromium"`, not the headless shell: see ../CLAUDE.md.
 * ART / PIECE pick the artwork (default patin<token>.png in ART).
 */
import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const has = (n) => argv.includes(n);
/* ENGINE=<checkout> times another build of the engine, e.g. the main one. */
const E = await import(join(process.env.ENGINE ?? ROOT, "dist/index.js"));
const token = Number(arg("--token", "18")), transfers = Number(arg("--transfers", "80"));
const [RW, RH] = arg("--size", "228x300").split("x").map(Number);
const W = 719, H = 949;
const ART = process.env.ART ?? join(process.env.HOME, "Desktop/decayprojesi");
const piece = process.env.PIECE ?? `patin${token}.png`;
let fx = E.generateForToken(E.tokenSeed(token), transfers, E.severityFor(transfers));
const only = arg("--only", null)?.split(",");
if (only) fx = Object.fromEntries(Object.entries(fx).map(([k, v]) => [k, v && typeof v === "object" && "enabled" in v ? { ...v, enabled: v.enabled && only.includes(k) } : v]));
const off = arg("--off", null)?.split(",") ?? [];
for (const k of off) if (fx[k]) fx[k] = { ...fx[k], enabled: false };
/* --set effect.param=value, e.g. mapCollage.look=0 for an effect's Old look */
for (const kv of arg("--set", null)?.split(",") ?? []) {
  const [k, v] = kv.split("="); const [e, p] = k.split(".");
  if (fx[e]) fx[e] = { ...fx[e], params: { ...fx[e].params, [p]: isNaN(Number(v)) ? v : Number(v) } };
}
const on = Object.keys(fx).filter((k) => fx[k] && typeof fx[k] === "object" && fx[k].enabled);
const img = "data:image/png;base64," + readFileSync(join(ART, piece)).toString("base64");
const strip = (s) => s.replace(/<(animate|animateTransform|animateMotion|set)\b[^>]*?(\/>|>[\s\S]*?<\/\1>)/g, "");
const svgFor = (effects) => patch(strip(E.buildSVG({ image: img, width: W, height: H, effects })));
const browser = await chromium.launch({ channel: "chromium" });
const page = await browser.newPage();
await page.setContent("<html><body></body></html>");
const time = (markup, png) => page.evaluate(async ({ markup, RW, RH, png }) => {
  const t0 = performance.now();
  const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" }));
  const im = new Image(); im.src = url; await im.decode();
  const c = document.createElement("canvas"); c.width = RW; c.height = RH;
  const cx = c.getContext("2d", { willReadFrequently: true }); cx.drawImage(im, 0, 0, RW, RH); cx.getImageData(0, 0, 1, 1);
  const ms = Math.round(performance.now() - t0);
  return { ms, data: png ? c.toDataURL("image/png") : null };
}, { markup, RW, RH, png });
const pngOut = arg("--png", null);
/* --patch <module>: a default-exported (svg) => svg, to time a markup change
   before it is written into the emitters. --diff compares it to the
   unpatched frame. */
const patchMod = arg("--patch", null);
const patch = patchMod ? (await import(join(process.cwd(), patchMod))).default : (s) => s;
const raw = strip(E.buildSVG({ image: img, width: W, height: H, effects: fx }));
const markup = svgFor(fx);
const base = await time(markup, !!pngOut);
if (pngOut) writeFileSync(pngOut, Buffer.from(base.data.split(",")[1], "base64"));
console.log(`token ${token} @ ${transfers}, ${RW}x${RH}, ${on.length} effects, ${(markup.length / 1024) | 0} KB, ${(markup.match(/<fe[A-Z]/g) ?? []).length} primitives: ${base.ms} ms`);
console.log(`  on: ${on.join(" ")}`);
if (patchMod && has("--diff")) {
  const a = await time(raw, true);
  const b = await time(markup, true);
  const d = await page.evaluate(async ({ a, b }) => {
    const load = async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const x = c.getContext("2d"); x.drawImage(i, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
    const A = await load(a), B = await load(b);
    let sum = 0, big = 0, n = A.length / 4;
    for (let i = 0; i < A.length; i += 4) {
      const m = Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2]));
      sum += m; if (m > 16) big++;
    }
    return { mean: sum / n, big: big / n };
  }, { a: a.data, b: b.data });
  console.log(`  unpatched ${a.ms} ms, patched ${b.ms} ms; mean |diff| ${d.mean.toFixed(2)}/255, ${(d.big * 100).toFixed(2)}% of pixels off by >16`);
}
if (has("--ablate")) {
  for (const k of on) {
    const { ms } = await time(svgFor({ ...fx, [k]: { ...fx[k], enabled: false } }));
    console.log(`  without ${k.padEnd(16)} ${String(ms).padStart(7)} ms  (saves ${base.ms - ms})`);
  }
}
await browser.close();
