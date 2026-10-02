/* The GPU renderer against the SVG, across many compositions at once.
 *
 *   node scripts/gpu-check.mjs                 every effect alone, then tokens
 *   node scripts/gpu-check.mjs --tokens 40     more tokens
 *
 * Each composition is drawn both ways at 1x and the mean difference reported.
 * Grain, dot masks and glyph rasterisation leave a floor — single digits on
 * the stand-in painting — so this is a tripwire, not a proof: a layer that is
 * mis-wired, missing or composited in the wrong place shows as tens, and
 * fails the run. Anything flagged is then looked at with gpu-compare.mjs.
 *
 * The effects are the engine's own; nothing here rolls parameters.
 */

import { openHarness } from "./gpu-harness.mjs";

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const tokens = Number(arg("--tokens", "16"));
const LIMIT = Number(arg("--limit", "16"));

const svg = await import("../dist/svg/index.js");
const keys = svg.LAYERS.map((l) => l.key).concat(["rgbShift", "colorChannel"]);

const specs = [
  ...keys.map((effect) => ({ name: effect, spec: { effect }, t: 1.3 })),
  ...Array.from({ length: tokens }, (_, i) => {
    const transfers = [3, 12, 30, 80][i % 4];
    return { name: `token ${i + 1}@${transfers}`, spec: { token: i + 1, transfers }, t: 0.7 + (i % 5) * 0.9 };
  }),
];

const h = await openHarness({ scale: 1 });
let failed = 0;
try {
  for (const { name, spec, t } of specs) {
    const r = await h.render(spec, t);
    const d = await h.diff();
    /* A CRT at pitch 3-4 draws its phosphor dots below a pixel wide at 1x,
       and two rasterisers disagree about sub-pixel dots pixel by pixel while
       agreeing about the picture — tokens that look identical measure ~25.
       So the tube gets twice the room. */
    const limit = r.on.includes("crtStatic") ? LIMIT * 2 : LIMIT;
    const bad = d > limit || h.errors.length > 0;
    if (bad) failed++;
    console.log(`${bad ? "FAIL" : "ok  "}  ${d.toFixed(2).padStart(6)}  ${name.padEnd(22)} ${r.on.length} effects`);
    for (const e of h.errors.splice(0)) console.log("      [page]", e);
  }
} finally {
  await h.close();
}
console.log(`\n${specs.length - failed}/${specs.length} within ${LIMIT} (${LIMIT * 2} with CRT)`);
process.exit(failed ? 1 : 0);
