/* Emits the vectors the Solidity port is tested against.
 *
 * test/fixtures/presets.json is the human-readable record, generated against
 * patina-glitch-tool's original. This is the same data in a form a Foundry test can
 * read cheaply: fixed-width records concatenated into one hex blob, so the test
 * indexes into bytes instead of parsing JSON a thousand times.
 *
 * Record layout, 245 bytes:
 *   [0]      level        uint8
 *   [1..4]   seed         uint32 BE
 *   [5..6]   draws        uint16 BE
 *   [7..10]  enabled      uint32 BE, bit i = effect i
 *   [11..]   params       117 x int16 BE, flat in schema order
 *
 * Every parameter is included, not just those of enabled effects. A disabled
 * effect keeps its schema default in both implementations, so comparing all of
 * them is a strictly stronger check than comparing the visible ones.
 *
 *   node scripts/gen-fixtures-sol.mjs [outPath]
 */

import { writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = process.argv[2] ?? join(ROOT, "../patina-contracts/test/fixtures/presets.hex");

const core = await import(pathToFileURL(join(ROOT, "dist/core/index.js")).href);

/* Fewer than the TypeScript suite's 1000: a Foundry test re-runs the whole
   solver per case, and 250 across all four levels already exercises every
   stage — the shape caps, the Hard-only companion rules, the damping. */
const SEEDS = 250;
const LEVELS = [0, 1, 2, 3];

const PARAMS = [];
for (const e of core.EFFECTS) for (const p of e.params) PARAMS.push({ effect: e.key, ...p });

function stream(seed) {
  let a = seed >>> 0;
  let n = 0;
  return {
    next() {
      n++;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return (t ^ (t >>> 14)) >>> 0;
    },
    count: () => n,
  };
}

const bytes = [];
const push8 = (v) => bytes.push(v & 0xff);
const push16 = (v) => { bytes.push((v >> 8) & 0xff, v & 0xff); };
const push32 = (v) => { bytes.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff); };

let count = 0;
for (const level of LEVELS) {
  for (let s = 0; s < SEEDS; s++) {
    const seed = core.transferSeed(core.tokenSeed(s + 1), level * 977 + s);
    const rng = stream(seed);
    const eff = core.generateLevel(level, rng);

    let mask = 0;
    core.EFFECT_KEYS.forEach((k, i) => { if (eff[k].enabled) mask |= 1 << i; });

    push8(level);
    push32(seed);
    push16(rng.count());
    push32(mask >>> 0);
    for (const p of PARAMS) {
      const v = eff[p.effect].params[p.key];
      /* Selects travel as an index into the param's own option list — that is
         how Tables.sol stores them, and it keeps every value an int16. */
      const n = p.type === "select" ? (p.options ?? []).indexOf(v) : v;
      if (!Number.isInteger(n)) throw new Error(`${p.effect}.${p.key} is not an integer: ${v}`);
      if (n < -32768 || n > 32767) throw new Error(`${p.effect}.${p.key} overflows int16: ${n}`);
      push16(n);
    }
    count++;
  }
}

const RECORD = 11 + PARAMS.length * 2;
if (bytes.length !== count * RECORD) {
  throw new Error(`record size mismatch: ${bytes.length} bytes for ${count} records of ${RECORD}`);
}

await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, "0x" + bytes.map((b) => b.toString(16).padStart(2, "0")).join(""));

console.log(`wrote ${count} vectors to ${OUT}`);
console.log(`  ${PARAMS.length} params, ${RECORD} bytes per record, ${(bytes.length / 1024).toFixed(0)} KB total`);
