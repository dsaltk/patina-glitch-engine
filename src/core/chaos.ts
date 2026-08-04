/* Chaos — everything on, everything maxed.
 *
 * Ported from patina-glitch-tool/src/app/page.tsx:1075-1216. Unlike generateLevel
 * it consults none of the workbook tables: no chance rolls, no conflict
 * resolution, no caps, no damping. It switches effects on directly and rolls
 * each parameter near the top of its range, which is the point — it produces
 * genuinely broken output rather than tuned damage.
 *
 * The NFT path never calls this. Severity is a function of transfer count and
 * tops out at Extreme, which is generateLevel's business. Chaos exists for the
 * editor, as the button that shows what the effects do with the rules removed.
 *
 * Draw order is preserved anyway, so a seeded Chaos is reproducible and could
 * become a terminal severity tier later without changing behaviour.
 */

import { EFFECTS } from "./schema.js";
import { initEffects, type Effects } from "./generate.js";
import { rr, pick, roll, type Rng } from "./rng.js";

/** One parameter assignment. `signed` draws a direction after the magnitude,
 *  matching `rr(20, 50) * pick(-1, 1)` in the original — two draws, in that
 *  order. */
type Step =
  | readonly [param: string, lo: number, hi: number]
  | readonly [param: string, lo: number, hi: number, signed: true]
  | readonly [param: string, options: readonly string[]];

/** Effects in the order the original applied them. The order is the draw
 *  sequence, so it is not alphabetical and should not be tidied. */
const CHAOS: readonly (readonly [string, readonly Step[]])[] = [
  ["pixelSort", [["threshold", 200, 255], ["streak", 140, 200], ["passes", 5, 8],
    ["direction", ["horizontal", "vertical"]]]],
  ["rgbShift", [["redX", 20, 50, true], ["redY", 5, 30, true],
    ["blueX", 20, 50, true], ["blueY", 5, 30, true]]],
  ["scanLines", [["spacing", 2, 4], ["opacity", 60, 100], ["thickness", 3, 10]]],
  ["meltDrip", [["intensity", 60, 100], ["columns", 20, 60], ["dripLength", 60, 100],
    ["speed", 45, 80], ["seed", 1, 99]]],
  ["byteBend", [["intensity", 60, 100], ["chunkSize", 20, 50], ["diagonal", 60, 100],
    ["direction", ["down", "up", "diagonal-down", "diagonal-up", "left", "right"]]]],
  ["dataMosh", [["blockSize", 2, 12], ["shift", 60, 120], ["corruption", 70, 100]]],
  ["blockCorrupt", [["density", 80, 150], ["maxSize", 40, 80], ["spread", 100, 200],
    ["seed", 1, 99]]],
  ["slitScan", [["amplitude", 35, 50], ["frequency", 8, 20], ["phase", 0, 100],
    ["direction", ["horizontal", "vertical"]]]],
  ["pixelDistortion", [["intensity", 50, 100], ["frequency", 20, 50]]],
  ["colorChannel", [["redBoost", -100, 100], ["greenBoost", -100, 100], ["blueBoost", -100, 100]]],
  ["displacementMap", [["intensity", 50, 100], ["scale", 15, 50]]],
  ["edgeGlow", [["strength", 60, 100], ["thickness", 3, 8],
    ["color", ["cyan", "magenta", "green"]]]],
  ["vhsTracking", [["intensity", 60, 100], ["bands", 6, 15], ["bleed", 60, 100]]],
  ["halftoneRegions", [["regionCount", 8, 20], ["dotSize", 15, 40], ["coverage", 40, 80]]],
  ["mirror", [["mode", ["kaleidoscope", "horizontal", "vertical"]], ["position", 20, 80]]],
  ["glowBloom", [["intensity", 70, 100], ["radius", 15, 30], ["threshold", 30, 80]]],
  ["mapCollage", [["blockSize", 15, 45], ["shuffle", 60, 100], ["stretch", 40, 90],
    ["motion", 50, 100], ["marks", 50, 100], ["seed", 1, 99]]],
  ["oilSlick", [["coverage", 55, 95], ["spread", 50, 90], ["ripple", 55, 95],
    ["shimmer", 55, 95], ["flicker", 45, 90], ["seed", 1, 99]]],
  ["liquidFlow", [["warp", 55, 95], ["detail", 30, 80], ["fringe", 40, 90],
    ["holo", 60, 100], ["haze", 35, 75], ["speed", 40, 85], ["seed", 1, 99]]],
  ["meltStreams", [["streak", 55, 100], ["bands", 25, 55], ["coverage", 50, 95],
    ["speed", 40, 80], ["seed", 1, 99]]],
];

/** Frequency Mod only sometimes, on a 35% roll, and it lands between the block
 *  above and CRT Static below — that position is one draw in the sequence. */
const FREQ_MOD: readonly Step[] = [
  ["mode", ["waves", "scan"]], ["pitch", 2, 7], ["amp", 55, 100],
  ["dots", 30, 80], ["focus", 50, 220],
  ["color", ["cyan", "white", "green", "blue", "image"]],
];

const CRT: readonly Step[] = [
  ["opacity", 75, 100], ["pitch", 3, 7], ["glow", 60, 100],
  ["shift", 30, 80], ["static", 3, 8], ["flicker", 40, 80],
];

function apply(eff: Effects, rng: Rng, key: string, steps: readonly Step[]): void {
  eff[key]!.enabled = true;
  for (const step of steps) {
    if (Array.isArray(step[1])) {
      eff[key]!.params[step[0] as string] = pick(rng, step[1] as readonly string[])!;
    } else {
      const [param, lo, hi, signed] = step as readonly [string, number, number, boolean?];
      const magnitude = rr(rng, lo, hi);
      eff[key]!.params[param] = signed ? magnitude * (rr(rng, 0, 1) ? 1 : -1) : magnitude;
    }
  }
}

export function generateChaos(rng: Rng): Effects {
  const eff = initEffects();
  for (const [key, steps] of CHAOS) apply(eff, rng, key, steps);
  if (roll(rng, 35)) apply(eff, rng, "freqMod", FREQ_MOD);
  apply(eff, rng, "crtStatic", CRT);
  return eff;
}

/** Every effect Chaos touches must still exist in the schema. */
export function chaosCoverage(): { missing: string[]; unused: string[] } {
  const keys = new Set(EFFECTS.map((e) => e.key));
  const used = new Set([...CHAOS.map(([k]) => k), "freqMod", "crtStatic"]);
  return {
    missing: [...used].filter((k) => !keys.has(k)),
    unused: [...keys].filter((k) => !used.has(k)),
  };
}
