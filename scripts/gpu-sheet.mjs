/* Every effect alone, GPU only, on one contact sheet: the quickest way to
 * see the whole set at the resolution animation_url draws it.
 *
 *   node scripts/gpu-sheet.mjs                         all effects, t = 0
 *   node scripts/gpu-sheet.mjs --effects edgeGlow,mirror --t 1.5 --scale 2
 *   node scripts/gpu-sheet.mjs --effects "glowBloom@intensity=10;glowBloom@intensity=100@radius=50"
 *   node scripts/gpu-sheet.mjs --token 12 --transfers 30,60,90
 */

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { openHarness, ROOT, W, H } from "./gpu-harness.mjs";
import { EFFECT_KEYS } from "../dist/core/schema.js";

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const scale = Number(arg("--scale", "1.5"));
const t = Number(arg("--t", "0"));
const cols = Number(arg("--cols", "6"));
const out = arg("--out", join(ROOT, "preview", "gpu-sheet.png"));
const sets = argv.flatMap((a, i) => (a === "--set" ? [argv[i + 1]] : []));

let specs;
if (arg("--token")) {
  specs = arg("--transfers", "10").split(",").map((tr) => ({ label: `#${arg("--token")}@${tr}`, spec: { token: arg("--token"), transfers: tr, sets } }));
} else {
  /* "key" or "key@param=v@param=v": one tile per entry, separated by ";"
     (or "," when no entry carries parameters). */
  const raw = arg("--effects");
  const entries = raw ? raw.split(raw.includes("@") ? ";" : ",") : EFFECT_KEYS;
  specs = entries.map((ent) => {
    const [k, ...ps] = ent.split("@");
    return { label: ent, spec: { effect: k, sets: [...sets, ...ps.map((x) => `${k}.${x}`)], alone: true } };
  });
}

await mkdir(join(ROOT, "preview"), { recursive: true });
const h = await openHarness({ scale, gpuOnly: true });
const tiles = [];
try {
  for (const { label, spec } of specs) {
    const r = await h.render(spec, t);
    const png = await (await h.page.$("body > div > canvas:last-of-type")).screenshot();
    const svgText = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W * scale)}" height="22"><rect width="100%" height="100%" fill="#000"/><text x="6" y="16" font-family="monospace" font-size="14" fill="#fff">${label}  ${r.msN}ms</text></svg>`);
    tiles.push(await sharp(png).extend({ top: 22, background: "#000" }).composite([{ input: svgText, top: 0, left: 0 }]).png().toBuffer());
    console.log(label, r.msN, "ms");
  }
  for (const e of h.errors) console.log("[page]", e);
} finally {
  await h.close();
}
const tw = Math.round(W * scale), th = Math.round(H * scale) + 22;
const rows = Math.ceil(tiles.length / cols);
const c = Math.min(cols, tiles.length);
await sharp({ create: { width: c * tw, height: rows * th, channels: 3, background: "#111" } })
  .composite(tiles.map((input, i) => ({ input, left: (i % cols) * tw, top: Math.floor(i / cols) * th })))
  .png().toFile(out);
console.log(out);
