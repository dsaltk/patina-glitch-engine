/* Proves the ported solver is faithful, then freezes the evidence.
 *
 * generateLevel was rewritten to draw from a seeded Rng instead of
 * Math.random(). That rewrite is only correct if it makes the SAME decisions in
 * the SAME order — a single extra or missing draw desynchronises everything
 * downstream and silently changes every token.
 *
 * So this runs both implementations over one shared stream of random numbers:
 * the original from patina-glitch-tool with Math.random() stubbed, and the port
 * with an Rng whose next()/2^32 yields exactly those same floats. Identical
 * inputs, identical decisions — or the port is wrong.
 *
 * Matching output is then written to test/fixtures/presets.json, because
 * page.tsx stops being a reference once Phase 4 rewires that app onto this
 * package. The frozen vectors outlive it and become the target the Solidity
 * port has to hit too.
 *
 *   node scripts/gen-fixtures.mjs            verify only
 *   node scripts/gen-fixtures.mjs --write    verify, then write fixtures
 */

import { transform } from "esbuild";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PAGE = process.env.PAGE ?? join(ROOT, "../patina-glitch-tool/src/app/page.tsx");
const WRITE = process.argv.includes("--write");

/* How many (level, seed) pairs to compare. Every level, so the level-specific
   stages — shape caps, damping, the Hard-only companion rules — are all
   exercised rather than just whichever one seed 0 happens to hit. */
const SEEDS = 250;
const LEVELS = [0, 1, 2, 3];

/* ── load the original ──────────────────────────────────────────────────── */

const page = await readFile(PAGE, "utf8");
const from = page.indexOf("interface ParamDef {");
const to = page.indexOf("function generateChaos(");
if (from < 0 || to < 0) throw new Error("could not locate the preset block in page.tsx");

/* Types are erased by the transform, so the block compiles standalone even
   though it annotates with `Effects` from another module. */
const snippet = page.slice(from, to) + "\nexport { EFFECTS, initEffects, generateLevel };\n";
const { code } = await transform(snippet, { loader: "tsx", format: "esm", target: "es2020" });
const original = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));

/* ── load the port ─────────────────────────────────────────────────────── */

const port = await import(join(ROOT, "dist/core/index.js"));

/* ── shared stream ─────────────────────────────────────────────────────── */

/* mulberry32 again, but exposed twice: as raw uint32 for the port's Rng and as
   uint32/2^32 for the Math.random() the original expects. Same state, so both
   implementations walk the identical sequence. */
function stream(seed) {
  let a = seed >>> 0;
  let n = 0;
  const u32 = () => {
    n++;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
  return { u32, float: () => u32() / 4294967296, count: () => n };
}

/* ── compare ───────────────────────────────────────────────────────────── */

/** Enabled effects and their params, in schema order, ignoring disabled ones —
 *  a disabled effect's params are never read, so they are not part of the
 *  artwork and would only add noise to a mismatch report. */
function normalise(eff, keys) {
  const out = {};
  for (const k of keys) {
    if (!eff[k]?.enabled) continue;
    out[k] = eff[k].params;
  }
  return out;
}

const keys = port.EFFECT_KEYS;
const realRandom = Math.random;
const fixtures = [];
const mismatches = [];

for (const level of LEVELS) {
  for (let s = 0; s < SEEDS; s++) {
    const seed = port.transferSeed(port.tokenSeed(s + 1), level * 977 + s);

    const a = stream(seed);
    Math.random = a.float;
    let expected, expectedDraws;
    try {
      expected = normalise(original.generateLevel(level), keys);
      expectedDraws = a.count();
    } finally {
      Math.random = realRandom;
    }

    const b = stream(seed);
    const rng = { next: b.u32, count: b.count };
    const actual = normalise(port.generateLevel(level, rng), keys);
    const actualDraws = b.count();

    const sameOut = JSON.stringify(expected) === JSON.stringify(actual);
    const sameDraws = expectedDraws === actualDraws;
    if (!sameOut || !sameDraws) {
      mismatches.push({ level, s, seed, expected, actual, expectedDraws, actualDraws });
    }
    fixtures.push({ level, seed, draws: actualDraws, effects: actual });
  }
}

if (mismatches.length) {
  console.error(`${mismatches.length}/${LEVELS.length * SEEDS} cases differ.\n`);
  for (const m of mismatches.slice(0, 3)) {
    console.error(`level ${m.level} seed ${m.seed}  draws ${m.expectedDraws} vs ${m.actualDraws}`);
    const all = new Set([...Object.keys(m.expected), ...Object.keys(m.actual)]);
    for (const k of all) {
      const e = JSON.stringify(m.expected[k]), a = JSON.stringify(m.actual[k]);
      if (e !== a) console.error(`  ${k}\n    original: ${e}\n    port:     ${a}`);
    }
    console.error("");
  }
  process.exit(1);
}

const draws = fixtures.map((f) => f.draws);
console.log(`${fixtures.length} cases match the original exactly (output and draw count).`);
console.log(`draws per preset: min ${Math.min(...draws)}, max ${Math.max(...draws)}`);
const onCounts = fixtures.map((f) => Object.keys(f.effects).length);
console.log(`effects enabled:  min ${Math.min(...onCounts)}, max ${Math.max(...onCounts)}, ` +
  `mean ${(onCounts.reduce((x, y) => x + y, 0) / onCounts.length).toFixed(1)}`);

if (WRITE) {
  await mkdir(join(ROOT, "test/fixtures"), { recursive: true });
  await writeFile(
    join(ROOT, "test/fixtures/presets.json"),
    JSON.stringify({
      note: "Generated by scripts/gen-fixtures.mjs against patina-glitch-tool's original " +
        "generateLevel. Both TypeScript and Solidity must reproduce these exactly.",
      generator: "mulberry32(seed) -> uint32",
      cases: fixtures,
    }, null, 1),
  );
  console.log(`wrote test/fixtures/presets.json`);
}
