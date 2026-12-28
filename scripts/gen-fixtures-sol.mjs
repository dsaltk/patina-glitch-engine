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
 *   [11..]   params       106 x int16 BE, flat in schema order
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

/* ── bloom ────────────────────────────────────────────────────────────────
 *
 * The garden is compared as bytes, not as parameters: its whole output is
 * markup, so the honest check is that both sides write the same string.
 * Each record carries the inputs and the sha256 of the engine's markup, which
 * the test recomputes with the precompile.
 *
 * Record layout, 47 bytes:
 *   [0..3]   seed      uint32 BE   (tokenSeed(id))
 *   [4..5]   days      uint16 BE
 *   [6]      sleep     uint8   (days left asleep, 0-30)
 *   [7..8]   width     uint16 BE
 *   [9..10]  height    uint16 BE
 *   [11..14] length    uint32 BE   (of the markup, for a readable failure)
 *   [15..46] sha256 of bloomMarkup
 *
 * The ages run from nothing at all, through a first shoot and its unrolling
 * curl, tendrils and leaves half open, to a garden that has stopped growing.
 * Odd frame sizes catch a scale or a box that rounds the other way. */
{
  const { createHash } = await import("node:crypto");
  const svg = await import(pathToFileURL(join(ROOT, "dist/svg/index.js")).href);
  const DAYS = [0, 1, 3, 9, 20, 21, 45, 70, 99, 150, 365, 500, 730, 1000, 1094, 1095, 1096, 9000];
  const SIZES = [[360, 475], [480, 640], [300, 300], [17, 23]];
  const rec = [];
  let k = 0;
  for (const days of DAYS) {
    for (const [w, h] of SIZES) {
      const id = 1 + ((k * 37) % 400);
      const seed = core.tokenSeed(id);
      const sleep = [0, 30, 0, 17, 0, 1][k % 6];
      const markup = svg.bloomMarkup({ seed, days, sleep }, w, h), n = markup.length;
      const sha = createHash("sha256").update(markup).digest();
      rec.push(
        (seed >>> 24) & 0xff, (seed >>> 16) & 0xff, (seed >>> 8) & 0xff, seed & 0xff,
        (days >> 8) & 0xff, days & 0xff, sleep,
        (w >> 8) & 0xff, w & 0xff, (h >> 8) & 0xff, h & 0xff,
        (n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff, ...sha,
      );
      k++;
    }
  }
  const bloomOut = join(dirname(OUT), "bloom.hex");
  await writeFile(bloomOut, "0x" + rec.map((b) => b.toString(16).padStart(2, "0")).join(""));
  console.log(`wrote ${k} bloom vectors to ${bloomOut}`);
}

/* ── progressive decay ────────────────────────────────────────────────────
 *
 * What the contract now renders: generateProgressive (src/core/progress.ts),
 * a token's one life, against Progress.sol in test/Progressive.t.sol.
 *
 * Record layout, 242 bytes:
 *   [0..1]   id         uint16 BE
 *   [2..5]   seed       uint32 BE   (tokenSeed(id))
 *   [6..9]   transfers  uint32 BE
 *   [10..25] sets       4 x uint32 BE: composition(seed, top).sets, the frame
 *                       of each band up to the next one; 0 past `top`
 *   [26..29] enabled    uint32 BE
 *   [30..]   params     106 x int16 BE, flat in schema order, as above
 *
 * The sets are there because they pin all three growth streams, including
 * the newcomers of the band AFTER this one: those are not on yet, but they
 * already bend the anchors through the dampers, and the enabled mask alone
 * would not show a disagreement about them.
 *
 * There is no draw count. Every stream here is short and its length is fixed
 * (a character is one draw per parameter, plus four for Channel Shift) or
 * pinned by the sets (a growth stream is one draw per band plus one per
 * join), so a count would only restate what the sets already compare.
 *
 * Coverage: every id 1-400 at three of the boundary counts (each count over
 * 100 ids) and one random count; a few tokens walked through every transfer
 * from 0 to 110, so every step of every band and the whole Extreme climb is
 * checked; and counts far past the climb, up to uint32's top. */
{
  const FIXED = [0, 1, 4, 5, 20, 21, 50, 51, 52, 100, 101, 200];
  const HUGE = [1000, 65535, 4294967295];
  const WALK_IDS = [1, 2, 77, 150, 233, 400];
  const WALK_TO = 110;
  const pickRng = stream(0x9a71a);
  const cases = [];
  for (let id = 1; id <= 400; id++) {
    for (const j of [0, 4, 8]) cases.push([id, FIXED[(id + j) % FIXED.length]]);
    cases.push([id, Math.floor((pickRng.next() * 301) / 4294967296)]);
  }
  for (const id of WALK_IDS) for (let t = 0; t <= WALK_TO; t++) cases.push([id, t]);
  HUGE.forEach((t, i) => { for (let k = 0; k < 4; k++) cases.push([1 + ((i * 4 + k) * 97) % 400, t]); });

  /* Which rare branches the vectors reach. "Every vector matched" says
     nothing about a branch none of them reached, so a zero here is a gap.
     These read the tables and the sets; GROWTH_SALT is progress.ts's own
     private constant, copied only to count how many joins a band drew. */
  const T = core.tables;
  const GROWTH_SALT = 0x40000000;
  const EXTREME = T.SEVERITY_BANDS.length;
  const lvl = (code, l) => code.includes("SMHE"[l]);
  const brk = (k) => T.BREAKS_SHAPE.includes(k);
  const hit = {
    softPair: 0, shapeQuotaFull: 0, pairCapWindow: 0, pairCapClamp: 0,
    crtJoinsAtExtreme: 0, crtEarlierAtExtreme: 0, rgbShiftOn: 0,
    widensBothWaysInClimb: 0, wantBreaker: 0, candidatesRanOut: 0, newcomerAfterBand: 0,
  };

  const rec = [];
  for (const [id, t] of cases) {
    const seed = core.tokenSeed(id);
    const band = core.severityFor(t);
    const top = band < EXTREME ? band + 1 : EXTREME;
    const { sets } = core.composition(seed, top);
    const eff = core.generateProgressive(seed, t);

    const masks = [0, 0, 0, 0];
    sets.forEach((s, l) => { for (const k of s) masks[l] |= 1 << core.EFFECT_KEYS.indexOf(k); });
    let mask = 0;
    core.EFFECT_KEYS.forEach((k, i) => { if (eff[k].enabled) mask |= 1 << i; });

    rec.push((id >> 8) & 0xff, id & 0xff);
    for (const v of [seed, t, ...masks, mask]) {
      rec.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
    }
    for (const p of PARAMS) {
      const v = eff[p.effect].params[p.key];
      const n = p.type === "select" ? (p.options ?? []).indexOf(v) : v;
      if (!Number.isInteger(n)) throw new Error(`progressive ${p.effect}.${p.key} is not an integer: ${v}`);
      if (n < -32768 || n > 32767) throw new Error(`progressive ${p.effect}.${p.key} overflows int16: ${n}`);
      rec.push((n >> 8) & 0xff, n & 0xff);
    }

    const has = (l, k) => sets[l].includes(k);
    for (let l = 0; l <= top; l++) {
      if (T.SOFT_PAIRS.some((s) => s.intensity < 100 && lvl(s.levels, l) && has(l, s.a) && has(l, s.b))) hit.softPair++;
      if (T.SHAPE_DAMP[l] > 0 && T.SHAPE_CAP[l] > 0 && sets[l].filter(brk).length >= T.SHAPE_CAP[l]) hit.shapeQuotaFull++;
      for (const c of T.PAIR_CAPS) {
        if (lvl(c.levels, l) && has(l, c.a) && has(l, c.b)) c.min !== undefined ? hit.pairCapWindow++ : hit.pairCapClamp++;
      }
      if (l === 0) continue;
      const prev = sets[l - 1];
      const br = prev.filter(brk);
      if (br.length < (T.SHAPE_MIN[l] ?? 0) ||
          prev.some((k) => lvl(T.WANTS_COMPANY[k] ?? "", l) && br.every((b) => b === k))) hit.wantBreaker++;
      const lo = T.GROWTH_MIN[l];
      const want = lo + Math.floor((stream(core.transferSeed(seed, GROWTH_SALT + l)).next() * (T.GROWTH_MAX[l] - lo + 1)) / 4294967296);
      if (sets[l].length - prev.length < want) hit.candidatesRanOut++;
    }
    if (top > band && sets[top].length > sets[band].length) hit.newcomerAfterBand++;
    if (band === EXTREME && eff.crtStatic.enabled) sets[EXTREME - 1].includes("crtStatic") ? hit.crtEarlierAtExtreme++ : hit.crtJoinsAtExtreme++;
    if (eff.rgbShift.enabled) hit.rgbShiftOn++;
    if (band === EXTREME && t > core.bandStart(EXTREME)) {
      for (const def of core.EFFECTS) {
        if (!eff[def.key].enabled) continue;
        for (const p of def.params) {
          const r = T.RANGES[def.key]?.[p.key];
          const first = r?.find(Boolean);
          const last = r?.[EXTREME];
          if (first && last && last[0] < first[0] && last[1] > first[1]) hit.widensBothWaysInClimb++;
        }
      }
    }
  }

  const progOut = join(dirname(OUT), "progressive.hex");
  await writeFile(progOut, "0x" + rec.map((b) => b.toString(16).padStart(2, "0")).join(""));
  console.log(`wrote ${cases.length} progressive vectors to ${progOut} (${rec.length / cases.length} bytes each)`);
  console.log("  branches reached:", JSON.stringify(hit));
  const missed = Object.entries(hit).filter(([, n]) => n === 0).map(([k]) => k);
  if (missed.length) console.warn(`  NOT reached: ${missed.join(", ")}`);
}

/* ── edits ────────────────────────────────────────────────────────────────
 *
 * editToken and the life that follows an edit, for test/Edits.t.sol. Every
 * record is a chain of up to two edits and then a read:
 *   [0..1]   id uint16 BE
 *   [2..5]   transfers at the edit, uint32 BE
 *   [6..18]  the edit before it, uint104 BE (0: none)
 *   [19..22] the effects asked for, uint32 BE
 *   [23..35] what the token stores, uint104 BE (0: refused)
 *   [36..39] transfers at the read, uint32 BE
 *   [40..43] enabled uint32 BE     [44..255] params, 106 x int16 BE
 *   [256..467] the values asked for, int16 per parameter of each chosen effect,
 *            padded; all of them always given
 *   [468..679] how far each was moved, as the token stores it, padded
 *   [680]    1 if values were given     [681] 1 if anything moved
 */
{
  const T = core.tables;
  const r = stream(0xed17);
  const under = (n) => Math.floor((r.next() * n) / 4294967296);
  const rec = [];
  const big = (v, n) => { for (let i = n - 1; i >= 0; i--) rec.push(Number((BigInt(v) >> BigInt(8 * i)) & 255n)); };
  const maskOf = (keys) => keys.reduce((m, k) => m | (1n << BigInt(core.EFFECT_KEYS.indexOf(k))), 0n);
  const at = [[0, 4], [5, 20], [21, 50], [51, 120]];
  const hit = { refused: 0, second: 0, keptEarlier: 0, grewAfter: 0, stoppedAtCap: 0, crtJoins: 0, tuned: 0, select: 0, held: 0, outOfRange: 0 };
  let n = 0;
  for (let c = 0; c < 900; c++) {
    const id = 1 + (c % 400);
    const seed = core.tokenSeed(id);
    let level = under(4);
    let t = 0, prev, edit;
    for (let round = 0; round <= (c % 3 === 0 ? 1 : 0); round++) {
      if (round) { level = Math.min(3, level + under(3)); prev = edit; hit.second++; }
      t = Math.max(t, at[level][0] + under(at[level][1] - at[level][0] + 1));
      const now = core.composition(seed, level, prev).sets[level];
      const cap = T.EDIT_CAP[level];
      const pool = core.EFFECT_KEYS.filter((k) => now.includes(k) || T.CHANCE[k][level]);
      const size = c % 7 === 0 ? cap : 1 + under(cap);
      const keys = [];
      /* about half of what is on stays */
      for (const k of now) if (keys.length < size && under(2)) keys.push(k);
      while (keys.length < Math.min(size, pool.length)) { const k = pool[under(pool.length)]; if (!keys.includes(k)) keys.push(k); }
      /* Three in four turn the sliders: some to an end, some anywhere, some
         left where they are. */
      let values;
      if (c % 4) {
        const own = core.generateProgressive(seed, t, core.editToken(seed, t, keys, prev));
        values = {};
        for (const p of PARAMS) if (keys.includes(p.effect)) {
          const how = under(4), pick = (lo, hi) => how === 0 ? null : how === 1 ? (under(2) ? hi : lo) : lo + under(hi - lo + 1);
          const n = p.type === "select" ? pick(0, p.options.length - 1) : pick(Math.ceil(p.min), p.max);
          (values[p.effect] ??= {})[p.key] = n === null ? own[p.effect].params[p.key] : p.type === "select" ? p.options[n] : n;
        }
        hit.tuned++;
      }
      edit = core.editToken(seed, t, keys, prev, values);
      if (values) {
        const got = core.generateProgressive(seed, t, edit);
        for (const p of PARAMS) if (values[p.effect] && got[p.effect].params[p.key] !== values[p.effect][p.key]) throw new Error(`edit did not set ${p.effect}.${p.key}`);
        if (Object.entries(edit.moved ?? {}).some(([k, m]) => Object.keys(m).some((q) => PARAMS.find((p) => p.effect === k && p.key === q).type === "select"))) hit.select++;
      }
      if (Object.values(edit.joined).some((l) => l < level)) hit.keptEarlier++;
      write(id, t, prev, keys, edit, seed, t + under(3) * under(60), values);
    }
    /* and one the rules refuse, every tenth */
    if (c % 10 === 0) {
      const off = core.EFFECT_KEYS.filter((k) => !T.CHANCE[k][level] && !core.composition(seed, level).sets[level].includes(k));
      const bad = c % 20 === 0 || !off.length ? core.EFFECT_KEYS.slice(0, T.EDIT_CAP[level] + 1) : [off[under(off.length)]];
      if (!core.editRefusal(seed, t, bad)) throw new Error("meant to be refused");
      write(id, t, undefined, bad, undefined, seed, t);
      hit.refused++;
      /* and a slider pushed past its end */
      const k = core.composition(seed, level).sets[level][0], own = core.generateProgressive(seed, t);
      const p = PARAMS.find((x) => x.effect === k && x.type !== "select");
      const values = { [k]: { ...own[k].params, [p.key]: under(2) ? p.max + 1 : Math.ceil(p.min) - 1 } };
      if (core.editRefusal(seed, t, [k], undefined, values) !== "out of range") throw new Error("meant to be out of range");
      write(id, t, undefined, [k], undefined, seed, t, values);
      hit.outOfRange++;
    }
  }
  function write(id, t, prev, keys, edit, seed, read, values) {
    n++;
    big(id, 2); big(t, 4); big(prev ? core.packEdit(prev) : 0, 13); big(maskOf(keys), 4); big(edit ? core.packEdit(edit) : 0, 13); big(read, 4);
    const eff = core.generateProgressive(seed, read, edit);
    const on = core.EFFECT_KEYS.filter((k) => eff[k].enabled);
    if (edit) {
      if (JSON.stringify(core.unpackEdit(core.packEdit(edit), core.packMoved(edit))) !== JSON.stringify(edit)) throw new Error("packEdit does not round trip");
      if (on.length > keys.length) hit.grewAfter++;
      else if (core.severityFor(read) > edit.level) hit.stoppedAtCap++;
      if (edit.joined.crtStatic === 3) hit.crtJoins++;
    }
    big(maskOf(on), 4);
    for (const p of PARAMS) {
      const v = eff[p.effect].params[p.key];
      const x = p.type === "select" ? (p.options ?? []).indexOf(v) : v;
      rec.push((x >> 8) & 0xff, x & 0xff);
      if (edit?.moved?.[p.effect]?.[p.key] && read > t && (x === p.min || x === p.max)) hit.held++;
    }
    const at = rec.length;
    for (const p of PARAMS) if (values && keys.includes(p.effect)) {
      const v = values[p.effect][p.key], x = p.type === "select" ? p.options.indexOf(v) : v;
      rec.push((x >> 8) & 0xff, x & 0xff);
    }
    while (rec.length < at + 212) rec.push(0);
    const m = edit ? core.packMoved(edit) : "";
    for (let i = 0; i < 424; i += 2) rec.push(parseInt(m.slice(i, i + 2) || "0", 16));
    rec.push(values ? 1 : 0, m ? 1 : 0);
  }
  const out = join(dirname(OUT), "edits.hex");
  await writeFile(out, "0x" + rec.map((b) => b.toString(16).padStart(2, "0")).join(""));
  console.log(`wrote ${n} edit vectors to ${out} (${rec.length / n} bytes each)`);
  console.log("  branches reached:", JSON.stringify(hit));
  const missed = Object.entries(hit).filter(([, k]) => k === 0).map(([k]) => k);
  if (missed.length) console.warn(`  NOT reached: ${missed.join(", ")}`);
}
