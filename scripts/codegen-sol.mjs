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

import { readFile, writeFile } from "node:fs/promises";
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

/** A doc comment, wrapped at 100 columns; an empty line starts a paragraph. */
const doc = (t, pad = "    ") => t.split("\n\n").map((par) => {
  const lines = [];
  let line = `${pad}///`;
  for (const w of par.split(/\s+/)) {
    if (line.length + 1 + w.length > 100) { lines.push(line); line = `${pad}///`; }
    line += ` ${w}`;
  }
  return [...lines, line].join("\n");
}).join(`\n${pad}///\n`) + "\n";

const lit = (name, bytes, note) =>
  `${note ? doc(`@dev ${note}`) : ""}    bytes internal constant ${name} = hex"${hex(bytes)}";\n`;
const num = (name, value, note, type = "uint256") =>
  `${note ? doc(`@dev ${note}`) : ""}    ${type} internal constant ${name} = ${value};\n`;

const sol = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Patina by Duygu Saltik
${doc("@title The tables", "")}${doc(`@dev Every number that decides how a token decays: how likely each effect is at each level, which effects go together, and how far every parameter may go.

A level is a category as a number: 0 Slight, 1 Medium, 2 Hard, 3 Extreme. A set of levels is a mask whose bit 0 is Slight, and a set of effects one whose bit i is effect i. Parameters are numbered through all effects, in order.

The tables are packed into bytes, because Solidity has no constant arrays. Numbers of more than one byte are big-endian.`, "")}library PatinaTables {
${num("EFFECTS", KEYS.length, "How many effects there are, and how many parameters they have in all.")}${num("PARAMS", PARAMS.length)}
${doc("@dev The names of the effects, in order.")}    string internal constant EFFECT_KEYS = "${KEYS.join(",")}";

${num("LEVELS", LEVELS, "How many levels there are.")}
${lit("PARAM_OFFSET", PARAM_OFFSET.flatMap(u16), "The first parameter of each effect, two bytes each, and one entry more for the end.")}
${lit("CHANCE", chance, "How likely each effect is at each level, in percent: four bytes an effect.")}
${lit("PRIORITY", priority, "The rank of each effect. When two that block each other are both rolled, the lower number stays.")}
${num("BREAKS_SHAPE", effectMask(T.BREAKS_SHAPE), "The shape-breakers: effects that destroy the shape of what the picture shows.", "uint32")}
${num("ADDITIVE", effectMask(L.LAYERS.filter((l) => l.additive).map((l) => l.key)), "The effects that add light. They share one budget, or several together would turn the picture white.", "uint32")}
${num("SAMPLES_TREATED", effectMask(L.LAYERS.filter((l) => l.samplesTreated).map((l) => l.key)), "The effects that read the picture as the base chain has left it.", "uint32")}
${lit("SOLO", solo, "The levels at which an effect clears all others, at which it needs another shape-breaker beside it, and at which it must be the only one. Half a byte an effect; see `nib`.")}${lit("WANTS_COMPANY", wants)}${lit("ONLY_BREAKER", onlyBr)}
${num("CONFLICT_COUNT", T.CONFLICTS.length, "Pairs that block each other: two effects, and the levels at which they do. Their order is part of the rules.")}${lit("CONFLICTS", conflicts)}
${lit("PARAM_META", paramMeta, "The least, the most and the default of each parameter, two bytes each. For a list of options these are places in the list.")}
${num("SELECT_MASK", selectMask, "Bit i is set when parameter i is a list of options.")}
${lit("SEED_PARAM", seedParam, "The parameter of each effect that is a seed, two bytes each, or 0xffff for none.")}
${lit("RANGES", ranges, "The range each parameter is rolled in at each level: least and most, two bytes each.")}
${num("RANGE_HAS_LO", rangeHas & ((1n << 256n) - 1n), "Bit (4 * parameter + level) is set when there is such a range, which tells none from one of [0, 0].")}${num("RANGE_HAS_HI", rangeHas >> 256n)}
${lit("OPT_BLOB", optBlob, "The options that may be rolled, one list after another. An option listed twice is twice as likely.")}
${num("OPT_COUNT", PARAMS.filter((p) => p.type === "select").length, "Where those lists are: for each parameter with options, its number in two bytes, then for each level the start of its list in two bytes and the length in one.")}${num("OPT_STRIDE", OPT_STRIDE)}${lit("OPT_LOOKUP", optLookup)}
${num("COMPANION_COUNT", tuning.COMPANIONS.length, "Effects that keep only certain others beside them: the effect, the levels at which it does, and, in four bytes, the set of those that may stay.")}${num("COMPANION_STRIDE", companions.length / Math.max(1, tuning.COMPANIONS.length))}${lit("COMPANIONS", companions)}
${lit("COMPANION_ORDER", T.COMPANION_ORDER, "The order in which the rules of COMPANIONS, SOLO and ONLY_BREAKER are applied, by rank. The first is a list of rules, the other two are lists of effects.")}${lit("SOLO_ORDER", T.SOLO_ORDER.map((k) => IDX[k]))}${lit("ONLY_BREAKER_ORDER", T.ONLY_BREAKER_ORDER.map((k) => IDX[k]))}
${num("SOFT_PAIR_COUNT", tuning.SOFT_PAIRS.length, "Pairs that are softened together: two effects, the levels, and the strength that is left, in percent.")}${num("SOFT_PAIR_STRIDE", softPairs.length / Math.max(1, tuning.SOFT_PAIRS.length))}${lit("SOFT_PAIRS", softPairs)}
${num("PAIR_CAP_COUNT", tuning.PAIR_CAPS.length, "Pairs in which one parameter gives way: two effects, the levels, the parameter in two bytes, whether it is rolled again or only limited, and the least and the most in two bytes each.")}${num("PAIR_CAP_STRIDE", pairCaps.length / Math.max(1, tuning.PAIR_CAPS.length))}${lit("PAIR_CAPS", pairCaps)}
${lit("CAP", tuning.CAP, "The limits of a roll at each level: the most effects, the most shape-breakers, the fewest shape-breakers, and the strength in percent of shape-breakers when there are as many as allowed. 0 means there is no such rule.")}${lit("SHAPE_CAP", tuning.SHAPE_CAP)}${lit("SHAPE_MIN", tuning.SHAPE_MIN)}${lit("SHAPE_DAMP", tuning.SHAPE_DAMP)}
${lit("SEVERITY_BANDS", tuning.SEVERITY_BANDS, "The last transfer of Slight, Medium and Hard. Extreme has no end.")}
${lit("GROWTH_MIN", T.GROWTH_MIN, "The fewest and the most effects that join at the first transfer of each level, if there is room. Nothing joins at Slight.")}${lit("GROWTH_MAX", T.GROWTH_MAX)}
${num("EXTREME_SPAN", T.EXTREME_SPAN, "How many transfers Extreme takes to bring every value to its strongest.")}
${lit("EDIT_CAP", T.EDIT_CAP, "The most effects an edit may choose at each level.")}
${num("EDITS_PER_BURN", T.EDITS_PER_BURN, "How many edits a burned token is worth.")}
${num("BLOOM_LOSS_DAYS", B.BLOOM_LOSS_DAYS, "The days of growth a transfer takes from a garden, and the days after which a garden is grown.")}${num("BLOOM_GROWN_DAYS", B.BLOOM_GROWN_DAYS)}
${doc("@dev Byte i of a table.")}    function u8(bytes memory b, uint256 i) internal pure returns (uint256) {
        return uint8(b[i]);
    }

${doc("@dev The two bytes at i, as a number.")}    function u16At(bytes memory b, uint256 i) internal pure returns (uint256) {
        return (uint256(uint8(b[i])) << 8) | uint8(b[i + 1]);
    }

${doc("@dev The two bytes at i, as a signed number.")}    function i16At(bytes memory b, uint256 i) internal pure returns (int256) {
        return int256(int16(uint16((uint256(uint8(b[i])) << 8) | uint8(b[i + 1]))));
    }

${doc("@dev Item i of a table with two to a byte, the first in the upper half.")}    function nib(bytes memory b, uint256 i) internal pure returns (uint256) {
        uint256 v = uint8(b[i >> 1]);
        return i & 1 == 0 ? v >> 4 : v & 0x0f;
    }

${doc("@dev Whether a parameter has a range at a level.")}    function rangeHas(uint256 param, uint256 level) internal pure returns (bool) {
        uint256 bit = param * LEVELS + level;
        return bit < 256 ? RANGE_HAS_LO >> bit & 1 == 1 : RANGE_HAS_HI >> (bit - 256) & 1 == 1;
    }

${doc("@dev Whether a parameter is a list of options.")}    function isSelect(uint256 param) internal pure returns (bool) {
        return SELECT_MASK >> param & 1 == 1;
    }
}
`;

await writeFile(join(OUT_DIR, "PatinaTables.sol"), sol);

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
  return `${note ? doc(`@dev ${note}`) : ""}    bytes internal constant ${name} = '${t}';\n`;
};
const toneOf = (k) => I.vineTone("t", 360, 475, 0, k).match(/ values="([^"]*)"/)[1];

const ivy = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Patina by Duygu Saltik
${doc("@title The garden's numbers and drawings", "")}${doc(`@dev What the garden is made with: how a plant grows, how it is drawn, and how the wind moves it.

Lengths are in units of which V cross the frame, unless a comment says otherwise, and angles in degrees. Tables are packed as signed numbers of two bytes, big-endian; see \`at\`.`, "")}library PatinaIvyTables {
${num("V", V, "The width of the frame, in the plant's units.", "int256")}
${ints(I, [
  ["The vines that start at the edge of the frame, the branches of each, and the twigs of each branch.", "PRIMARY", "BRANCHES", "TWIGS"],
  ["The length of a segment.", "SEG"],
  ["Segments a primary grows in a hundred days: the fewest, and the most there can be on top. A branch grows at three quarters of that and a twig at half.", "RATE", "RATE_SPREAD"],
  ["The most the bend of a vine changes from one segment to the next, and the most it can be.", "CURV_STEP", "CURV_MAX"],
  ["How near the edge a vine turns back, and the most it turns back in a segment.", "EDGE", "TURN"],
  ["In the lower part of the frame a vine turns upwards by one part in CLIMB of what is missing. CLIMB_ZONE is the height of that part in percent.", "CLIMB", "CLIMB_ZONE"],
  ["All primaries have started within PRIMARY_DAYS. A side shoot starts BRANCH_DELAY days after its parent has passed the place, or less than BRANCH_SPREAD later.", "PRIMARY_DAYS", "BRANCH_DELAY", "BRANCH_SPREAD"],
  ["How far outside the frame a primary begins.", "ROOT_OUT"],
  ["The width of a primary, and how much narrower each level is.", "VINE_W", "VINE_TAPER"],
  ["The curl at the end of a vine: its segments, the length of the first in percent of a vine's, how much shorter each is, how far the first turns, and how much further each does.", "CURL", "CURL_LEN", "CURL_SHRINK", "CURL_TURN", "CURL_TIGHTEN"],
  ["Tendrils: the chance of one, in percent, at each node without a leaf; the fewest segments, and how many more there can be; the days one takes to uncoil; its width, and that of its dark line.", "TENDRIL_CHANCE", "TENDRIL_MIN", "TENDRIL_SPREAD", "TENDRIL_DAYS", "TENDRIL_W", "TENDRIL_INK"],
  ["The day a garden is grown: three years.", "GROWN_DAYS"],
  ["The size from which a leaf has a second colour. About a quarter of them do.", "TWO_TONE"],
  ["How many leaf drawings there are, and the size they are drawn at.", "LEAF_VARS", "REF"],
  ["The size of a full leaf, and the days it takes to open.", "LEAF", "LEAF_DAYS"],
  ["The room around a group of leaves for their shadow.", "SHADE_PAD"],
  ["The dark line on either side of a stem, and that of a stalk, which is in hundredths of a unit of the leaf drawings.", "STEM_INK", "STALK_INK"],
])}
${ints(G, [
  ["The weight of all dark lines, in percent.", "INK_K"],
  ["How much the artwork is enlarged inside a leaf, so that the leaf lies within a single pixel.", "ZOOM"],
  ["Added before a place is rounded to a pixel, in 8000ths of one: it settles which of two pixels a leaf on their border takes.", "SPECK_X", "SPECK_Y"],
  ["Stalks have one of STALK_CLASSES widths, STALK_STEP apart.", "STALK_STEP", "STALK_CLASSES"],
])}
${ints(D, [
  ["The grid that leaves are grouped on.", "WIND_COLS", "WIND_ROWS"],
  ["The wind repeats after CYCLE and is sampled every STEP, both in hundredths of a second.", "CYCLE", "STEP"],
  ["How far a full breeze pushes everything downwind, in thousandths.", "PUSH"],
  ["A leaf follows the air of two moments, now and this many hundredths of a second ago. How much of each is an angle: 0 is all now and 90 all then, and it grows from left to right.", "LAG"],
  ["By how many degrees that angle may differ from the one of the leaf's place.", "JITTER"],
  ["The share of the wind a leaf takes, in percent: the least, and how many values there are from there up.", "GIVE", "GIVE_SPREAD"],
  ["The movements a leaf can have: LEVELS strengths, BEATS of those angles that lie BEAT degrees apart, and directions DIR degrees apart.", "LEVELS", "BEATS", "BEAT", "DIR"],
  ["The length of a leaf, times its share of the wind, that moves with the greatest strength.", "FULL"],
  ["How far the tip of such a leaf moves, and how far a full colour of the map moves a point, both in thousandths of the frame's width.", "LEAF_GO", "RANGE"],
  ["How much a leaf that points along the wind still moves, in percent.", "EDGE_ON"],
  ["The noise that bends the stems: its waves across the frame, its strength in percent of the map, and its strength up and down in percent of that across.", "WAVES", "BOUGH", "LIFT"],
  ["A last blur, in hundredths of a pixel on a frame 719 wide.", "SOFT"],
  ["How far the whole garden sways together, in thousandths of the frame's width.", "DRAG"],
])}
${blob("SIN", "The sine of 0 to 359 degrees, in thousandths.", Array.from({ length: 360 }, (_, d) => sin(d)))}
${blob("MAX_SEG", "The most segments of a primary, a branch and a twig.", I.MAX_SEG)}
${blob("GREENER", "The chance of a primary, a branch and a twig to be one of the two fresher greens, in thousandths.", I.GREENER)}
${blob("STEM_DROP", "How far the second copy of the dark line is moved, across and down.", I.STEM_DROP)}
${blob("ART", "Of each leaf drawing: where the blade begins, its middle and its tip, then the point the stalk bends by and where the stalk ends.", G.LEAF_ART.map((l) => [l.base, l.half, l.tip, l.stalk]))}
${blob("STIR", "The stir that never stops, as three waves: turns in a round, strength in thousandths, and the degree it starts at.", D.STIR)}
${blob("BREEZES", "Three breezes: when each starts, peaks and dies, in hundredths of a second, and its strength in percent.", D.BREEZES)}
${blob("SHAKE", "How a breeze shakes, as two waves: turns in a round, and strength in thousandths.", D.SHAKE)}
${[0, 1, 2].map((k) => text(`TONE${k}`, k ? "" : "The three greens, each a colour matrix that makes it from the light of the picture.", toneOf(k))).join("")}
${text("LEAF_DEFS", "The leaf drawings.", G.LEAF_DEFS)}
${text("MAP_DEFS", "What the wind's map needs of them.", G.MAP_DEFS)}
${doc("@dev Number i of a table.")}    function at(bytes memory b, uint256 i) internal pure returns (int256 v) {
        assembly ("memory-safe") { v := signextend(1, shr(240, mload(add(add(b, 32), mul(i, 2))))) }
    }
}
`;
await writeFile(join(OUT_DIR, "PatinaIvyTables.sol"), ivy);

const total = [chance, priority, solo, wants, onlyBr, conflicts, paramMeta, ranges, optBlob, optLookup,
  companions, softPairs, pairCaps].reduce((a, b) => a + b.length, 0);
console.log(`PatinaTables.sol written to ${OUT_DIR}`);
console.log(`  ${KEYS.length} effects, ${PARAMS.length} params, ${T.CONFLICTS.length} conflicts`);
console.log(`  ${total} bytes of packed tables (${(total / 1024).toFixed(1)} KB of the 24 KB contract limit)`);
