/* The GPU renderer next to the SVG, by eye.
 *
 * Renders the same composition both ways in one Chromium — the SVG as the
 * canonical image, the WebGPU renderer as animation_url would draw it — and
 * writes them side by side: SVG at 1x, GPU at 1x, GPU at --scale. The SVG at
 * 1x is the size it was tuned at, so that pair should agree; the large one is
 * what the GPU path is for.
 *
 *   node scripts/gpu-compare.mjs --effect halftoneRegions          one effect, defaults
 *   node scripts/gpu-compare.mjs --effect crtStatic --t 0.5,1.2    at given times
 *   node scripts/gpu-compare.mjs --token 12 --transfers 30         a real composition
 *   node scripts/gpu-compare.mjs --token 12 --transfers 30 --only rgbShift+mirror
 *   node scripts/gpu-compare.mjs --chaos 3
 *   node scripts/gpu-compare.mjs --effect dotScreen --set dotScreen.target=dark
 *   node scripts/gpu-compare.mjs --effect edgeGlow --svg-hi        the SVG big too
 *   node scripts/gpu-compare.mjs --token 4 --dump                  print the params
 *
 * Prints the mean difference between the two 1x renders. Grain and dot
 * patterns put a floor under it; a broken layer shows as tens.
 */

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { openHarness, ROOT } from "./gpu-harness.mjs";

const OUT = join(ROOT, "preview");
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const all = (n) => argv.flatMap((a, i) => (a === n ? [argv[i + 1]] : []));
const has = (n) => argv.includes(n);

const spec = {
  effect: arg("--effect"), sets: all("--set"),
  token: arg("--token"), transfers: arg("--transfers"), chaos: arg("--chaos"),
  alone: !has("--with-others"), only: arg("--only"),
};
const scale = Number(arg("--scale", "3"));
const times = arg("--t", "0").split(",").map(Number);

await mkdir(OUT, { recursive: true });
const h = await openHarness({ scale, svgHi: has("--svg-hi") });
try {
  for (const t of times) {
    const r = await h.render(spec, t);
    if (has("--dump")) console.log(JSON.stringify(r.effects));
    const name = (spec.effect ?? (spec.token ? `token${spec.token}@${spec.transfers ?? 10}` : `chaos${spec.chaos}`)) +
      (spec.only ? `-only-${spec.only}` : "") +
      (spec.sets.length ? "-" + spec.sets.join("-").replace(/[^\w=.-]/g, "") : "") + `-t${t}`;
    const file = join(OUT, `gpu-${name}.png`);
    await h.shot(file);
    const d = await h.diff();
    console.log(`${file}  [${r.on.join(", ")}]  diff ${d.toFixed(2)}  1x ${r.ms1} ms, ${scale}x ${r.msN} ms`);
  }
  for (const e of h.errors) console.log("[page]", e);
} finally {
  await h.close();
}
