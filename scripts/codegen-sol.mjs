/* Emits PatinaTables.sol from the same model codegen.mjs builds tables.ts from.
 *
 * Both files come from presets/*.csv and presets/tuning.mjs, so they
 * stay the single source of truth for three consumers — the editor, the
 * websites, and the contract. Hand-syncing three copies of a 29x29 conflict
 * matrix was never going to hold.
 *
 * Everything is packed into `bytes constant` hex literals rather than Solidity
 * arrays. A `uint8[116]` constant costs a storage slot per element to
 * initialise; a hex blob lives in code and is read with a single byte index,
 * which is what keeps the renderer inside a sane deploy cost.
 *
 *   node scripts/codegen-sol.mjs [outDir]
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = process.argv[2] ?? join(ROOT, "../patina-contracts/src");
const LEVELS = 4;

/* Reuse the generated tables.ts as the model — it is already validated against
   the CSVs by codegen.mjs, so parsing it here cannot introduce a third
   interpretation of the CSVs. */
const T = await import(pathToFileURL(join(ROOT, "dist/core/tables.js")).href);
const S = await import(pathToFileURL(join(ROOT, "dist/core/schema.js")).href);
const tuning = await import(pathToFileURL(join(ROOT, "presets/tuning.mjs")).href);
/* The layer registry, so the two render-side masks below are derived from the
   same declarations the engine renders from rather than hand-kept in Solidity.
   Both drifted once: Pixel Sort stopped screening its streaks and the contract
   went on counting it against the additive budget, dimming every light layer
   on chain. The differential test compares parameters and draw counts, not
   this. */
const L = await import(pathToFileURL(join(ROOT, "dist/svg/layers/index.js")).href);

/* The garden's own constants go to PatinaIvyTables.sol, below; what a
   transfer takes off and where it is grown are what the token's clock shares. */
const B = await import(pathToFileURL(join(ROOT, "dist/svg/bloom.js")).href);

const KEYS = S.EFFECT_KEYS;
const IDX = Object.fromEntries(KEYS.map((k, i) => [k, i]));

/* Flat parameter indexing: every param in the collection gets one number, so
   Solidity can hold the whole effect state as a single int16 array. */
const PARAM_OFFSET = [];
const PARAMS = [];
for (const e of S.EFFECTS) {
  PARAM_OFFSET.push(PARAMS.length);
  for (const p of e.params) PARAMS.push({ effect: e.key, ...p });
}
PARAM_OFFSET.push(PARAMS.length);

const hex = (bytes) => bytes.map((b) => (b & 0xff).toString(16).padStart(2, "0")).join("");
const i16 = (v) => { const n = Math.round(v) & 0xffff; return [n >> 8, n & 0xff]; };
const u16 = i16;

/** Level-code string -> 4-bit mask, bit 0 = Slight. */
const levelMask = (codes) => {
  let m = 0;
  "SMHE".split("").forEach((c, i) => { if (codes.includes(c)) m |= 1 << i; });
  return m;
};

/** Effect-key list -> 32-bit membership mask. */
const effectMask = (keys) => {
  let m = 0;
  for (const k of keys) m |= 1 << IDX[k];
  return m >>> 0;
};

/* ── pack ────────────────────────────────────────────────────────────────── */

const chance = [];
for (const k of KEYS) for (let l = 0; l < LEVELS; l++) chance.push(T.CHANCE[k]?.[l] ?? 0);

const priority = KEYS.map((k) => T.PRIORITY[k] ?? 99);

/* One nibble of level mask per effect, two effects per byte. */
const packNibbles = (get) => {
  const out = [];
  for (let i = 0; i < KEYS.length; i += 2) {
    const a = get(KEYS[i]) & 0xf;
    const b = i + 1 < KEYS.length ? get(KEYS[i + 1]) & 0xf : 0;
    out.push((a << 4) | b);
  }
  return out;
};
const solo = packNibbles((k) => levelMask(T.SOLO[k] ?? ""));
const wants = packNibbles((k) => levelMask(T.WANTS_COMPANY[k] ?? ""));
const onlyBr = packNibbles((k) => levelMask(T.ONLY_BREAKER[k] ?? ""));

/* Conflicts, in the emitted order — step 2 skips pairs an earlier pair already
   disabled, so this sequence is part of the result. */
const conflicts = [];
for (const [a, b, code] of T.CONFLICTS) conflicts.push(IDX[a], IDX[b], levelMask(code));

/* Per param: slider min, slider max, default. Selects store the default as an
   index into their own option list. */
const paramMeta = [];
for (const p of PARAMS) {
  const isSelect = p.type === "select";
  const def = isSelect ? (p.options ?? []).indexOf(p.value) : p.value;
  paramMeta.push(
    ...i16(isSelect ? 0 : (p.min ?? -32768)),
    ...i16(isSelect ? ((p.options?.length ?? 1) - 1) : (p.max ?? 32767)),
    ...i16(def),
  );
}

let selectMask = 0n;
PARAMS.forEach((p, i) => { if (p.type === "select") selectMask |= 1n << BigInt(i); });

/* Ranges: min/max per (param, level), with a presence bitmask so "no range for
   this level" stays distinguishable from a range of [0,0]. */
const ranges = [];
let rangeHas = 0n;
PARAMS.forEach((p, i) => {
  for (let l = 0; l < LEVELS; l++) {
    const r = T.RANGES[p.effect]?.[p.key]?.[l];
    if (r) {
      rangeHas |= 1n << BigInt(i * LEVELS + l);
      ranges.push(...i16(r[0]), ...i16(r[1]));
    } else {
      ranges.push(0, 0, 0, 0);
    }
  }
});

/* Options: every allowed list concatenated, with a per (param, level) offset
   and length. Repeats are weights and are preserved verbatim. */
const optBlob = [];
const optLookup = [];
PARAMS.forEach((p, i) => {
  if (p.type !== "select") return;
  const perLevel = [];
  for (let l = 0; l < LEVELS; l++) {
    const list = T.OPTIONS[p.effect]?.[p.key]?.[l] ?? [];
    perLevel.push([optBlob.length, list.length]);
    for (const v of list) optBlob.push((p.options ?? []).indexOf(v));
  }
  optLookup.push(...u16(i), ...perLevel.flatMap(([o, n]) => [...u16(o), n]));
});

/* Which flat param is each effect's "seed", so damp() can skip it — a seed
   picks a pattern, not a level, and scaling it would reshuffle the geometry
   rather than quieten it. 0xffff means the effect has none. */
const seedParam = [];
for (const e of S.EFFECTS) {
  const i = PARAMS.findIndex((p) => p.effect === e.key && p.key === "seed");
  seedParam.push(...u16(i < 0 ? 0xffff : i));
}

/* listEnabled walks the bitmask in ascending index order, where the TypeScript
   walks the BREAKS_SHAPE array in its own order. Those agree only while the
   array is sorted by effect index — true today, and load-bearing, because step
   5a indexes into the resulting list with a PRNG draw. */
const breakIdx = T.BREAKS_SHAPE.map((k) => IDX[k]);
if (breakIdx.some((v, i) => i && v <= breakIdx[i - 1])) {
  console.error("BREAKS_SHAPE is not in ascending effect order:", T.BREAKS_SHAPE.join(", "));
  console.error("Solidity iterates it as a bitmask, so the two would disagree on draw order.");
  process.exit(1);
}

/* PatinaProgress.sol reads one GROWTH byte per level and walks every level up to
   Extreme, so both lists must cover all four and fit a byte. */
if (T.GROWTH_MIN.length !== LEVELS || T.GROWTH_MAX.length !== LEVELS ||
    T.GROWTH_MIN.some((v, i) => !(v >= 0 && v <= T.GROWTH_MAX[i] && T.GROWTH_MAX[i] < 256))) {
  console.error("GROWTH_MIN / GROWTH_MAX need one byte per level with min <= max:", T.GROWTH_MIN, T.GROWTH_MAX);
  process.exit(1);
}

/* Record strides next to the packers so a layout change cannot silently
   desynchronise the readers in PatinaGenerate.sol. */
const OPT_STRIDE = optLookup.length / Math.max(1, optLookup.length && PARAMS.filter((p) => p.type === "select").length);

const companions = tuning.COMPANIONS.flatMap((c) => {
  const m = effectMask(c.allow);
  return [IDX[c.key], levelMask(c.levels), (m >>> 24) & 0xff, (m >>> 16) & 0xff, (m >>> 8) & 0xff, m & 0xff];
});
const softPairs = tuning.SOFT_PAIRS.flatMap((p) => [IDX[p.a], IDX[p.b], levelMask(p.levels), p.intensity]);
const pairCaps = tuning.PAIR_CAPS.flatMap((p) => {
  const flat = PARAMS.findIndex((q) => q.effect === p.key && q.key === p.param);
  return [IDX[p.a], IDX[p.b], levelMask(p.levels), ...u16(flat),
    p.min === undefined ? 0 : 1, ...i16(p.min ?? 0), ...i16(p.max)];
});

/* ── emit ──────────────────────────────────────────────────────────────────
 *
 * What is written here is deployed and verified for good, and read by people
 * who will never see this repository: the comments explain the tables on their
 * own and name no file of ours. */

/** A NatSpec tag, wrapped at 100 columns; nothing for an empty note. */
const comment = (t, tag = "@dev", indent = "    ") => {
  if (!t) return "";
  const lines = [];
  let line = `${indent}/// ${tag}`;
  for (const w of t.replace(/\.?$/, ".").split(/\s+/)) {
    if (line.length + 1 + w.length > 100) { lines.push(line); line = `${indent}///`; }
    line += ` ${w}`;
  }
  return [...lines, line].join("\n") + "\n";
};
const header = (name, notice) => `/// @title ${name}
/// @author Duygu Saltik
${comment(notice, "@notice", "")}library ${name} {`;

const lit = (name, bytes, note) =>
  `${comment(note)}    bytes internal constant ${name} = hex"${hex(bytes)}";\n`;
const num = (name, value, note, type = "uint256") =>
  `${comment(note)}    ${type} internal constant ${name} = ${value};\n`;

const sol = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

${header("PatinaTables", "Every number that decides how a token decays. Sets of levels are masks with Slight at bit 0, sets of effects have effect i at bit i, and parameters are numbered through all effects in order. Packed big-endian, since Solidity has no constant arrays.")}
${num("EFFECTS", KEYS.length, "Number of effects, and of parameters of all effects together")}${num("PARAMS", PARAMS.length)}
${comment("Names of the effects in bit order")}    string internal constant EFFECT_KEYS = "${KEYS.join(",")}";

${num("LEVELS", LEVELS, "Number of levels: Slight, Medium, Hard and Extreme")}
${lit("PARAM_OFFSET", PARAM_OFFSET.flatMap(u16), "First parameter of each effect, uint16, and one more for the end")}
${lit("CHANCE", chance, "Chance of each effect to be rolled at each level, in percent")}
${lit("PRIORITY", priority, "When two effects that block each other are both rolled, the lower number stays")}
${num("BREAKS_SHAPE", effectMask(T.BREAKS_SHAPE), "Effects that destroy the shape of what the picture shows", "uint32")}
${num("ADDITIVE", effectMask(L.LAYERS.filter((l) => l.additive).map((l) => l.key)), "Light layers, which share one budget so they do not add up to white", "uint32")}
${num("SAMPLES_TREATED", effectMask(L.LAYERS.filter((l) => l.samplesTreated).map((l) => l.key)), "Effects that read the picture as the base chain has left it", "uint32")}
${lit("SOLO", solo, "Levels at which an effect clears all others, needs another shape-breaker, or must be the only one. Half a byte per effect.")}${lit("WANTS_COMPANY", wants)}${lit("ONLY_BREAKER", onlyBr)}
${num("CONFLICT_COUNT", T.CONFLICTS.length, "Two effects and the levels at which they block each other, in the order the rules apply")}${lit("CONFLICTS", conflicts)}
${lit("PARAM_META", paramMeta, "Min, max and default of each parameter, int16. For a list of options, places in the list.")}
${num("SELECT_MASK", selectMask, "Bit i is set when parameter i is a list of options")}
${lit("SEED_PARAM", seedParam, "Seed parameter of each effect, uint16, 0xffff for none")}
${lit("RANGES", ranges, "Min and max of each parameter at each level, int16")}
${num("RANGE_HAS_LO", rangeHas & ((1n << 256n) - 1n), "Bit (4 * parameter + level) is set when there is a range, which tells none from [0, 0]")}${num("RANGE_HAS_HI", rangeHas >> 256n)}
${lit("OPT_BLOB", optBlob, "Lists of options that can be rolled. One listed twice is twice as likely.")}
${num("OPT_COUNT", PARAMS.filter((p) => p.type === "select").length, "Per parameter with options: its index in two bytes, then per level the start of its list in two bytes and the length in one")}${num("OPT_STRIDE", OPT_STRIDE)}${lit("OPT_LOOKUP", optLookup)}
${num("COMPANION_COUNT", tuning.COMPANIONS.length, "An effect, the levels, and the only effects that may stay beside it")}${num("COMPANION_STRIDE", companions.length / Math.max(1, tuning.COMPANIONS.length))}${lit("COMPANIONS", companions)}
${lit("COMPANION_ORDER", T.COMPANION_ORDER, "Order in which COMPANIONS, SOLO and ONLY_BREAKER apply")}${lit("SOLO_ORDER", T.SOLO_ORDER.map((k) => IDX[k]))}${lit("ONLY_BREAKER_ORDER", T.ONLY_BREAKER_ORDER.map((k) => IDX[k]))}
${num("SOFT_PAIR_COUNT", tuning.SOFT_PAIRS.length, "Two effects softened together, the levels, and the percent of strength left")}${num("SOFT_PAIR_STRIDE", softPairs.length / Math.max(1, tuning.SOFT_PAIRS.length))}${lit("SOFT_PAIRS", softPairs)}
${num("PAIR_CAP_COUNT", tuning.PAIR_CAPS.length, "Two effects, the levels, the parameter that gives way, whether it is rolled again or only limited, min and max")}${num("PAIR_CAP_STRIDE", pairCaps.length / Math.max(1, tuning.PAIR_CAPS.length))}${lit("PAIR_CAPS", pairCaps)}
${lit("CAP", tuning.CAP, "Limits of a roll at each level: most effects, most and fewest shape-breakers, and the percent they are softened to at the limit. 0 for no rule.")}${lit("SHAPE_CAP", tuning.SHAPE_CAP)}${lit("SHAPE_MIN", tuning.SHAPE_MIN)}${lit("SHAPE_DAMP", tuning.SHAPE_DAMP)}
${lit("SEVERITY_BANDS", tuning.SEVERITY_BANDS, "Last transfer of Slight, Medium and Hard")}
${lit("GROWTH_MIN", T.GROWTH_MIN, "Fewest and most effects that join at the first transfer of each level")}${lit("GROWTH_MAX", T.GROWTH_MAX)}
${lit("COVERS", KEYS.flatMap((k) => (T.COVERS[k] ?? [[], []]).flatMap((hides) => { const m = effectMask(hides); return [m >>> 24, m >>> 16, m >>> 8, m]; })), "Per effect, those it would paint over if it joined at Extreme, as two uint32 sets: without CRT Static on, and with it")}
${num("EXTREME_SPAN", T.EXTREME_SPAN, "Transfers Extreme takes to bring every value to its strongest")}
${lit("EDIT_CAP", T.EDIT_CAP, "Most effects an edit can choose at each level")}
${num("EDITS_PER_BURN", T.EDITS_PER_BURN, "Edits that burning a token gives to another")}
${num("BLOOM_LOSS_DAYS", B.BLOOM_LOSS_DAYS, "Days a transfer takes off a garden, and days until it is grown")}${num("BLOOM_GROWN_DAYS", B.BLOOM_GROWN_DAYS)}
${comment("Returns the byte at `i`")}    function u8(bytes memory b, uint256 i) internal pure returns (uint256) {
        return uint8(b[i]);
    }

${comment("Returns the uint16 that starts at byte `i`")}    function u16At(bytes memory b, uint256 i) internal pure returns (uint256) {
        return (uint256(uint8(b[i])) << 8) | uint8(b[i + 1]);
    }

${comment("Returns the int16 that starts at byte `i`")}    function i16At(bytes memory b, uint256 i) internal pure returns (int256) {
        return int256(int16(uint16((uint256(uint8(b[i])) << 8) | uint8(b[i + 1]))));
    }

${comment("Returns item `i` of a list with two items to a byte, the first in the upper half")}    function nib(bytes memory b, uint256 i) internal pure returns (uint256) {
        uint256 v = uint8(b[i >> 1]);
        return i & 1 == 0 ? v >> 4 : v & 0x0f;
    }

${comment("Returns whether a parameter has a range at a level")}    function rangeHas(uint256 param, uint256 level) internal pure returns (bool) {
        uint256 bit = param * LEVELS + level;
        return bit < 256 ? RANGE_HAS_LO >> bit & 1 == 1 : RANGE_HAS_HI >> (bit - 256) & 1 == 1;
    }

${comment("Returns whether a parameter is a list of options")}    function isSelect(uint256 param) internal pure returns (bool) {
        return SELECT_MASK >> param & 1 == 1;
    }
}
`;

await mkdir(join(OUT_DIR, "solver"), { recursive: true });
await writeFile(join(OUT_DIR, "solver/PatinaTables.sol"), sol);

/* ── the garden ────────────────────────────────────────────────────────────
 *
 * Every number and every drawing of the ivy, off the modules that draw it, so
 * PatinaIvyPlant / PatinaIvyStems / PatinaIvyLeaves / PatinaIvyWind only walk them. */
const I = await import(pathToFileURL(join(ROOT, "dist/svg/ivy.js")).href);
const G = await import(pathToFileURL(join(ROOT, "dist/svg/ivyGarden.js")).href);
const D = await import(pathToFileURL(join(ROOT, "dist/svg/wind.js")).href);
const { sin, V } = await import(pathToFileURL(join(ROOT, "dist/svg/garden.js")).href);

/* A note covers the constants that follow it, up to the next note. */
const ints = (from, groups) => groups.map(([note, ...names]) => names.map((n, i) => {
  if (!Number.isInteger(from[n])) throw new Error(`${n} is not an integer`);
  return num(n, from[n], i ? "" : note, "int256");
}).join("")).join("\n");
const blob = (name, note, list) => lit(name, list.flat(3).flatMap((n) => {
  if (!Number.isInteger(n) || n < -32768 || n > 32767) throw new Error(`${name}: ${n} is not an int16`);
  return i16(n);
}), note);
const text = (name, note, t) => {
  if (/['\\\n]/.test(t) || /[^\x20-\x7e]/.test(t)) throw new Error(`${name} cannot be a Solidity literal`);
  return `${comment(note)}    bytes internal constant ${name} = '${t}';\n`;
};
const toneOf = (k) => I.vineTone("t", 360, 475, 0, k).match(/ values="([^"]*)"/)[1];

const ivy = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

${header("PatinaIvyTables", "How the ivy grows, how it is drawn, and how the wind moves it. Lengths are in units of which V cross the frame and angles in degrees, unless a comment says otherwise. Tables are packed int16, big-endian.")}
${num("V", V, "Units across the frame", "int256")}
${ints(I, [
  ["Vines, branches of each, twigs of each branch", "PRIMARY", "BRANCHES", "TWIGS"],
  ["Length of a segment", "SEG"],
  ["Segments a vine grows in a hundred days, at least and on top. Branches grow at three quarters of that, twigs at half.", "RATE", "RATE_SPREAD"],
  ["Most the bend changes from one segment to the next, and most it can be", "CURV_STEP", "CURV_MAX"],
  ["How near the edge a vine turns back, and by how much per segment", "EDGE", "TURN"],
  ["In the lowest CLIMB_ZONE percent of the frame a vine turns upwards, by one part in CLIMB of what is missing", "CLIMB", "CLIMB_ZONE"],
  ["Vines start within PRIMARY_DAYS, side shoots BRANCH_DELAY days after their parent passed, plus up to BRANCH_SPREAD", "PRIMARY_DAYS", "BRANCH_DELAY", "BRANCH_SPREAD"],
  ["How far outside the frame a vine begins", "ROOT_OUT"],
  ["Width of a vine, and how much narrower each level is", "VINE_W", "VINE_TAPER"],
  ["Curl at the end of a vine: segments, length of the first in percent, shrink, first turn, and how much further each turns", "CURL", "CURL_LEN", "CURL_SHRINK", "CURL_TURN", "CURL_TIGHTEN"],
  ["Tendrils: chance in percent per node without a leaf, fewest segments and spread, days to uncoil, width, and width of the dark line", "TENDRIL_CHANCE", "TENDRIL_MIN", "TENDRIL_SPREAD", "TENDRIL_DAYS", "TENDRIL_W", "TENDRIL_INK"],
  ["Three years", "GROWN_DAYS"],
  ["Size from which a leaf has a second colour, about a quarter of them", "TWO_TONE"],
  ["Leaf drawings, and the size they are drawn at", "LEAF_VARS", "REF"],
  ["Size of a full leaf, and days to open", "LEAF", "LEAF_DAYS"],
  ["Room around a group of leaves for their shadow", "SHADE_PAD"],
  ["Dark line of a stem, and of a stalk in hundredths of a unit of the leaf drawings", "STEM_INK", "STALK_INK"],
])}
${ints(G, [
  ["Weight of all dark lines, in percent", "INK_K"],
  ["Enlarges the artwork until a leaf lies within a single pixel", "ZOOM"],
  ["Added before rounding to a pixel, in 8000ths, to settle leaves on a border", "SPECK_X", "SPECK_Y"],
  ["Stalk widths, STALK_STEP apart", "STALK_STEP", "STALK_CLASSES"],
])}
${ints(D, [
  ["Grid that leaves are grouped on", "WIND_COLS", "WIND_ROWS"],
  ["Hundredths of a second until the wind repeats, and between samples", "CYCLE", "STEP"],
  ["Push of a full breeze downwind, in thousandths", "PUSH"],
  ["A leaf follows the air of now and of LAG hundredths of a second ago. The mix is an angle, 0 for now and 90 for then, growing from left to right.", "LAG"],
  ["Most that angle may differ from the one of the leaf's place", "JITTER"],
  ["Share of the wind a leaf takes in percent, and its spread", "GIVE", "GIVE_SPREAD"],
  ["LEVELS strengths, BEATS angles BEAT degrees apart, and directions DIR degrees apart", "LEVELS", "BEATS", "BEAT", "DIR"],
  ["Leaf length times its share of the wind that moves the most", "FULL"],
  ["How far such a leaf's tip moves, and a full colour of the map, in thousandths of the frame", "LEAF_GO", "RANGE"],
  ["Movement left in a leaf that points along the wind, in percent", "EDGE_ON"],
  ["Noise that bends the stems: waves across the frame, strength in percent of the map, and the share up and down", "WAVES", "BOUGH", "LIFT"],
  ["Last blur, in hundredths of a pixel on a frame 719 wide", "SOFT"],
  ["Sway of the whole garden, in thousandths of the frame", "DRAG"],
])}
${blob("SIN", "Sine of 0 to 359 degrees, in thousandths", Array.from({ length: 360 }, (_, d) => sin(d)))}
${blob("MAX_SEG", "Most segments of a vine, a branch and a twig", I.MAX_SEG)}
${blob("GREENER", "Chance of one of the two fresher greens, in thousandths: vine, branch, twig", I.GREENER)}
${blob("STEM_DROP", "Offset of the second dark line, across and down", I.STEM_DROP)}
${blob("ART", "Per leaf drawing: base, middle and tip of the blade, bend and end of the stalk", G.LEAF_ART.map((l) => [l.base, l.half, l.tip, l.stalk]))}
${blob("STIR", "Three waves that never stop: turns in a round, strength in thousandths, starting degree", D.STIR)}
${blob("BREEZES", "Three breezes: start, peak and end in hundredths of a second, strength in percent", D.BREEZES)}
${blob("SHAKE", "Two waves that shake a breeze: turns in a round, strength in thousandths", D.SHAKE)}
${[0, 1, 2].map((k) => text(`TONE${k}`, k ? "" : "Three greens, each a colour matrix over the light of the picture", toneOf(k))).join("")}
${text("LEAF_DEFS", "The leaf drawings", G.LEAF_DEFS)}
${text("MAP_DEFS", "What the wind's map needs of the leaf drawings", G.MAP_DEFS)}
${comment("Returns entry `i` of a table")}    function at(bytes memory b, uint256 i) internal pure returns (int256 v) {
        assembly ("memory-safe") { v := signextend(1, shr(240, mload(add(add(b, 32), mul(i, 2))))) }
    }
}
`;
await mkdir(join(OUT_DIR, "bloom"), { recursive: true });
await writeFile(join(OUT_DIR, "bloom/PatinaIvyTables.sol"), ivy);

const total = [chance, priority, solo, wants, onlyBr, conflicts, paramMeta, ranges, optBlob, optLookup,
  companions, softPairs, pairCaps].reduce((a, b) => a + b.length, 0);
console.log(`solver/PatinaTables.sol and bloom/PatinaIvyTables.sol written to ${OUT_DIR}`);
console.log(`  ${KEYS.length} effects, ${PARAMS.length} params, ${T.CONFLICTS.length} conflicts`);
console.log(`  ${total} bytes of packed tables (${(total / 1024).toFixed(1)} KB of the 24 KB contract limit)`);
