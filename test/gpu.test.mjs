/* The WebGPU renderer, as far as it can be tested without a GPU.
 *
 * What a GPU frame looks like is checked by scripts/gpu-check.mjs, in a
 * browser, against the SVG. These cover what must hold before any frame is
 * drawn: every layer has a paint, the timing helpers mean what SMIL means,
 * the noise tables are the spec's, and the animation bundle renders the same
 * SVG as the on-chain one: it is the fallback, so it has to be the artwork.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const core = await import(join(ROOT, "dist/core/index.js"));
const svg = await import(join(ROOT, "dist/svg/index.js"));
const { PAINTS } = await import(join(ROOT, "dist/gpu/layers/index.js"));
const smil = await import(join(ROOT, "dist/gpu/smil.js"));
const { turbulenceTable, TURB_FLOATS } = await import(join(ROOT, "dist/gpu/turbulence.js"));
const { boxWidth } = await import(join(ROOT, "dist/gpu/ops.js"));

test("every SVG layer has a GPU paint, and no paint is orphaned", () => {
  /* The GPU scene throws on a layer it cannot draw, which on a live page
     means falling back to the SVG for that token. Catch it here instead. */
  const layers = svg.LAYERS.map((l) => l.key).sort();
  assert.deepEqual(Object.keys(PAINTS).sort(), layers);
});

test("SMIL timing: begin, repeat, keyTimes, discrete steps, splines", () => {
  assert.equal(smil.cycle(0.5, 2), 0.25);
  assert.equal(smil.cycle(4.5, 2), 0.25, "repeats");
  assert.equal(smil.cycle(-1, 2, 0), null, "before begin shows the base value");
  assert.ok(Math.abs(smil.cycle(0, 2, -0.5) - 0.25) < 1e-12, "a negative begin starts mid-cycle");

  assert.equal(smil.linear(0.5, [0, 10]), 5);
  assert.equal(smil.linear(0.25, [0, 1, 0, 1, 0]), 1, "evenly spaced by default");
  assert.equal(smil.linear(0.03, [0, 1, 1, 0], [0, 0.06, 0.92, 1]), 0.5, "keyTimes");

  assert.equal(smil.discrete(0.49, [1, 1, 0, 0], [0, 0.5, 0.5, 1]), 1, "cursor on");
  assert.equal(smil.discrete(0.5, [1, 1, 0, 0], [0, 0.5, 0.5, 1]), 0, "cursor off at the half");
  assert.equal(smil.discrete(0.99, [4, 9, 14, 19, 24, 29, 34, 39]), 39);

  assert.ok(Math.abs(smil.spline(0.5, 0.4, 0, 0.6, 1) - 0.5) < 1e-6, "symmetric ease at its midpoint");
  assert.ok(smil.spline(0.1, 0.4, 0, 0.6, 1) < 0.1, "eases in");
  assert.equal(smil.asWritten(1.234567, 1), 1.2, "rounded as the markup writes it");
});

test("feTurbulence tables follow the spec's construction", () => {
  for (const seed of [1, 2, 29, 57, 2147483647, -5]) {
    const t = turbulenceTable(seed);
    assert.equal(t.length, TURB_FLOATS);
    /* The lattice is a permutation of 0..255, repeated. */
    const lat = Array.from(t.slice(0, 256));
    assert.deepEqual([...lat].sort((a, b) => a - b), Array.from({ length: 256 }, (_, i) => i));
    assert.deepEqual(Array.from(t.slice(256, 512)), lat);
    /* Every gradient is a unit vector, or zero where the spec divides 0/0. */
    for (let ch = 0; ch < 4; ch++) {
      for (let i = 0; i < 514; i++) {
        const o = 514 + (ch * 514 + i) * 2;
        const len = Math.hypot(t[o], t[o + 1]);
        assert.ok(len === 0 || Math.abs(len - 1) < 1e-5, `seed ${seed} ch ${ch} grad ${i}`);
      }
    }
  }
  assert.notDeepEqual(turbulenceTable(1), turbulenceTable(2), "a seed picks a field");
});

test("blur box widths: below stdDeviation 0.8 a blur is a no-op, as in Chromium", () => {
  /* Measured on a 1px line: no blur at 0.3-0.6, [1 3 4 3 1]/12 from 0.8. */
  assert.equal(boxWidth(0.6), 1);
  assert.equal(boxWidth(0.79), 1);
  assert.equal(boxWidth(0.8), 2);
  assert.equal(boxWidth(1.2), 2);
  assert.equal(boxWidth(2), 4);
});

test("the animation bundle renders the on-chain bundle's SVG, byte for byte", () => {
  /* animation.min.js replaces onchain.min.js wherever it is used, and its
     SVG is both the first frame and the fallback. */
  const load = (file) => {
    const ctx = vm.createContext({});
    vm.runInContext(readFileSync(join(ROOT, "dist", file), "utf8") + ";globalThis.PG = PatinaGlitch;", ctx);
    return ctx.PG;
  };
  const onchain = load("onchain.min.js");
  const anim = load("animation.min.js");
  assert.equal(typeof anim.mount, "function");
  const img = "data:image/png;base64,iVBORw0KGgo=";
  for (let id = 1; id <= 20; id++) {
    for (const t of [0, 7, 25, 60]) {
      const seed = core.tokenSeed(id);
      assert.equal(anim.render(seed, t, img, 360, 475), onchain.render(seed, t, img, 360, 475), `token ${id}@${t}`);
    }
  }
});
