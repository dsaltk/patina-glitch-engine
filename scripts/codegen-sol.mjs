/* Emits Tables.sol from the same model codegen.mjs builds tables.ts from.
 *
 * Both files come from presets/*.csv and presets/tuning.mjs, so the workbook
 * stays the single source of truth for three consumers — the editor, the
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
   interpretation of the workbook. */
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

/* The garden's own constants go to IvyTables.sol, below; the pause is the
   one number the token's clock shares with it. */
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

/* Progress.sol reads one GROWTH byte per level and walks every level up to
   Extreme, so both lists must cover all four and fit a byte. */
if (T.GROWTH_MIN.length !== LEVELS || T.GROWTH_MAX.length !== LEVELS ||
    T.GROWTH_MIN.some((v, i) => !(v >= 0 && v <= T.GROWTH_MAX[i] && T.GROWTH_MAX[i] < 256))) {
  console.error("GROWTH_MIN / GROWTH_MAX need one byte per level with min <= max:", T.GROWTH_MIN, T.GROWTH_MAX);
  process.exit(1);
}

/* Record strides next to the packers so a layout change cannot silently
   desynchronise the readers in Generate.sol. */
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

/* ── emit ────────────────────────────────────────────────────────────────── */

const lit = (name, bytes, note) =>
  `${note ? `    /// ${note}\n` : ""}    bytes internal constant ${name} = hex"${hex(bytes)}";\n`;

const sol = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// GENERATED by patina-glitch-engine/scripts/codegen-sol.mjs — do not edit.
///
/// Sources: presets/enable-chance.csv, ranges.csv, options.csv, conflicts.csv
/// (exports of glitch-preset-ranges.xlsx) and presets/tuning.mjs — the same
/// inputs that produce the TypeScript engine's tables.ts. Edit those and run
/// \`npm run codegen\` in patina-glitch-engine.
///
/// Everything is a packed hex blob rather than a Solidity array: a constant
/// array costs a slot per element to initialise, a blob lives in code and is
/// read with one byte index.
///
/// Level index: 0 Slight, 1 Medium, 2 Hard, 3 Extreme. Level masks are 4 bits,
/// bit 0 = Slight.
library Tables {
    uint256 internal constant EFFECTS = ${KEYS.length};
    uint256 internal constant PARAMS = ${PARAMS.length};
    /// Effect keys in bit order, comma-separated: what GlitchEngine.effectKeys()
    /// publishes, so a consumer can find an effect's bit by name.
    string internal constant EFFECT_KEYS = "${KEYS.join(",")}";
    uint256 internal constant LEVELS = ${LEVELS};

    /// Start index of each effect's parameters in the flat param array, with a
    /// trailing sentinel so \`OFFSET[i+1] - OFFSET[i]\` is the count.
${lit("PARAM_OFFSET", PARAM_OFFSET.flatMap(u16))}
    /// Chance 0-100 that each effect switches on, [effect][level].
${lit("CHANCE", chance)}
    /// Lower number wins when a blocked pair both roll on.
${lit("PRIORITY", priority)}
    /// Effects that destroy the subject's shape rather than treating it.
    uint32 internal constant BREAKS_SHAPE = ${effectMask(T.BREAKS_SHAPE)};

    /// Effects that emit screen-blended light and share the additive budget.
    /// Screen is additive: seven at full strength saturate to white and the
    /// artwork disappears, so decay would erase the work rather than ruin it.
    uint32 internal constant ADDITIVE = ${effectMask(L.LAYERS.filter((l) => l.additive).map((l) => l.key))};

    /// Layers that gate on image content, and so sample the picture as
    /// displayed rather than the untouched artwork. Renderer emits \`#srcT\`
    /// when any of them is on; a layer reading a \`#srcT\` nothing defines
    /// resolves to an empty <use> and silently disappears.
    uint32 internal constant SAMPLES_TREATED = ${effectMask(L.LAYERS.filter((l) => l.samplesTreated).map((l) => l.key))};

    /// One nibble of level mask per effect, two per byte.
${lit("SOLO", solo)}${lit("WANTS_COMPANY", wants)}${lit("ONLY_BREAKER", onlyBr)}
    /// Blocked pairs as (a, b, levelMask) triples. ORDER MATTERS: step 2 skips
    /// a pair whose member an earlier pair already disabled.
    uint256 internal constant CONFLICT_COUNT = ${T.CONFLICTS.length};
${lit("CONFLICTS", conflicts)}
    /// Per parameter: slider min, slider max, default — three int16 each.
    /// A select's min/max bound the index into its own option list.
${lit("PARAM_META", paramMeta)}
    /// Bit i set when parameter i is a dropdown rather than a slider.
    uint256 internal constant SELECT_MASK = ${selectMask};

    /// Each effect's seed parameter as a flat index, 0xffff when it has none.
    /// damp() skips these: a seed picks a pattern, not a level.
${lit("SEED_PARAM", seedParam)}

    /// [param][level] min/max as int16 pairs. Presence is a separate bitmask so
    /// "no range at this level" stays distinct from a range of [0, 0].
${lit("RANGES", ranges)}    uint256 internal constant RANGE_HAS_LO = ${rangeHas & ((1n << 256n) - 1n)};
    uint256 internal constant RANGE_HAS_HI = ${rangeHas >> 256n};

    /// Allowed dropdown values, as indices into each param's own option list.
    /// Repeats are weights, not accidents.
${lit("OPT_BLOB", optBlob)}    /// Per select param: (paramIndex uint16, then 4x (offset uint16, length uint8)).
    uint256 internal constant OPT_COUNT = ${PARAMS.filter((p) => p.type === "select").length};
    uint256 internal constant OPT_STRIDE = ${OPT_STRIDE};
${lit("OPT_LOOKUP", optLookup)}
    /// (key, levelMask, allowMask uint32) — when on, everything not on the list
    /// is switched off.
    uint256 internal constant COMPANION_COUNT = ${tuning.COMPANIONS.length};
    uint256 internal constant COMPANION_STRIDE = ${companions.length / Math.max(1, tuning.COMPANIONS.length)};
${lit("COMPANIONS", companions)}    /// Codegen-resolved orderings. PRIORITY is static, so the three sorts in
    /// generateLevel are precomputed and this contract never sorts.
${lit("COMPANION_ORDER", T.COMPANION_ORDER)}${lit("SOLO_ORDER", T.SOLO_ORDER.map((k) => IDX[k]))}${lit("ONLY_BREAKER_ORDER", T.ONLY_BREAKER_ORDER.map((k) => IDX[k]))}
    /// (a, b, levelMask, intensity) — both effects pulled down their ranges.
    uint256 internal constant SOFT_PAIR_COUNT = ${tuning.SOFT_PAIRS.length};
    uint256 internal constant SOFT_PAIR_STRIDE = ${softPairs.length / Math.max(1, tuning.SOFT_PAIRS.length)};
${lit("SOFT_PAIRS", softPairs)}
    /// (a, b, levelMask, paramIndex uint16, hasMin, min int16, max int16).
    uint256 internal constant PAIR_CAP_COUNT = ${tuning.PAIR_CAPS.length};
    uint256 internal constant PAIR_CAP_STRIDE = ${pairCaps.length / Math.max(1, tuning.PAIR_CAPS.length)};
${lit("PAIR_CAPS", pairCaps)}
    /// Per-level scalars. 0 means no cap / no damping.
${lit("CAP", tuning.CAP)}${lit("SHAPE_CAP", tuning.SHAPE_CAP)}${lit("SHAPE_MIN", tuning.SHAPE_MIN)}${lit("SHAPE_DAMP", tuning.SHAPE_DAMP)}
    /// Upper bound of each severity band by transfer count; the last is open.
${lit("SEVERITY_BANDS", tuning.SEVERITY_BANDS)}
    /* ── progressive decay ──────────────────────────────────────────────── */
    /// From src/core/progress.ts, read by Progress.sol. New effects joining at
    /// the first transfer of each band, [fewest, most] per level (Slight's is
    /// unused: the Slight roll is the starting set).
${lit("GROWTH_MIN", T.GROWTH_MIN)}${lit("GROWTH_MAX", T.GROWTH_MAX)}    /// Transfers into Extreme at which every value reaches its intense end.
    uint256 internal constant EXTREME_SPAN = ${T.EXTREME_SPAN};
    /// Most effects a token may hold once edited, per level.
${lit("EDIT_CAP", T.EDIT_CAP)}    /// Edit rights one burned token gives.
    uint256 internal constant EDITS_PER_BURN = ${T.EDITS_PER_BURN};

    /// Days a garden sleeps after a transfer (src/svg/bloom.ts).
    uint256 internal constant BLOOM_PAUSE_DAYS = ${B.BLOOM_PAUSE_DAYS};
    /// Days of growing after which the garden is as it stays.
    uint256 internal constant BLOOM_GROWN_DAYS = ${B.BLOOM_GROWN_DAYS};

    /* ── readers ────────────────────────────────────────────────────────── */

    function u8(bytes memory b, uint256 i) internal pure returns (uint256) {
        return uint8(b[i]);
    }

    function u16At(bytes memory b, uint256 i) internal pure returns (uint256) {
        return (uint256(uint8(b[i])) << 8) | uint8(b[i + 1]);
    }

    function i16At(bytes memory b, uint256 i) internal pure returns (int256) {
        return int256(int16(uint16((uint256(uint8(b[i])) << 8) | uint8(b[i + 1]))));
    }

    /// Level mask packed two-per-byte.
    function nib(bytes memory b, uint256 i) internal pure returns (uint256) {
        uint256 v = uint8(b[i >> 1]);
        return i & 1 == 0 ? v >> 4 : v & 0x0f;
    }

    function levelBit(uint256 level) internal pure returns (uint256) {
        return 1 << level;
    }

    function rangeHas(uint256 param, uint256 level) internal pure returns (bool) {
        uint256 bit = param * LEVELS + level;
        return bit < 256 ? RANGE_HAS_LO >> bit & 1 == 1 : RANGE_HAS_HI >> (bit - 256) & 1 == 1;
    }

    function isSelect(uint256 param) internal pure returns (bool) {
        return SELECT_MASK >> param & 1 == 1;
    }
}
`;

await writeFile(join(OUT_DIR, "Tables.sol"), sol);

/* ── the garden ────────────────────────────────────────────────────────────
 *
 * Every number and every drawing of the ivy, off the modules that draw it, so
 * IvyPlant / IvyStems / IvyLeaves / IvyWind only walk them. */
const I = await import(pathToFileURL(join(ROOT, "dist/svg/ivy.js")).href);
const G = await import(pathToFileURL(join(ROOT, "dist/svg/ivyGarden.js")).href);
const D = await import(pathToFileURL(join(ROOT, "dist/svg/wind.js")).href);
const { sin, V, PAUSE } = await import(pathToFileURL(join(ROOT, "dist/svg/garden.js")).href);

const ints = (from, names) => names.map((n) => {
  if (!Number.isInteger(from[n])) throw new Error(`${n} is not an integer`);
  return `    int256 internal constant ${n} = ${from[n]};\n`;
}).join("");
const blob = (name, note, list) => `    /// ${note}\n    bytes internal constant ${name} = hex"${hex(list.flat(3).flatMap((n) => {
  if (!Number.isInteger(n) || n < -32768 || n > 32767) throw new Error(`${name}: ${n} is not an int16`);
  return i16(n);
}))}";\n`;
const text = (name, note, t) => {
  if (/['\\\n]/.test(t) || /[^\x20-\x7e]/.test(t)) throw new Error(`${name} cannot be a Solidity literal`);
  return `    /// ${note}\n    bytes internal constant ${name} = '${t}';\n`;
};
const toneOf = (k) => I.vineTone("t", 360, 475, 0, k).match(/ values="([^"]*)"/)[1];

const ivy = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// GENERATED by patina-glitch-engine/scripts/codegen-sol.mjs — do not edit.
///
/// The ivy garden's constants and drawings, from src/svg/ivy.ts, ivyGarden.ts
/// and wind.ts, which say what each is and why. Blobs are big-endian int16.
library IvyTables {
    int256 internal constant V = ${V};
    int256 internal constant PAUSE = ${PAUSE};
${ints(I, ["PRIMARY", "BRANCHES", "TWIGS", "SEG", "RATE", "RATE_SPREAD", "CURV_STEP", "CURV_MAX", "EDGE", "TURN", "CLIMB", "CLIMB_ZONE",
  "PRIMARY_DAYS", "BRANCH_DELAY", "BRANCH_SPREAD", "ROOT_OUT", "VINE_W", "VINE_TAPER", "CURL", "CURL_LEN", "CURL_SHRINK", "CURL_TURN", "CURL_TIGHTEN",
  "TENDRIL_CHANCE", "TENDRIL_MIN", "TENDRIL_SPREAD", "TENDRIL_DAYS", "TENDRIL_W", "TENDRIL_INK",
  "GROWN_DAYS", "TWO_TONE", "LEAF_VARS", "REF", "LEAF", "LEAF_DAYS", "SHADE_PAD", "STEM_INK", "STALK_INK"])}${ints(G, ["INK_K", "ZOOM", "SPECK_X", "SPECK_Y", "STALK_STEP", "STALK_CLASSES"])}${ints(D, ["WIND_COLS", "WIND_ROWS", "CYCLE", "STEP", "PUSH", "LAG", "JITTER", "GIVE", "GIVE_SPREAD", "LEVELS", "BEATS", "BEAT", "DIR", "FULL", "LEAF_GO", "RANGE", "EDGE_ON", "WAVES", "BOUGH", "LIFT", "SOFT", "DRAG"])}
${blob("SIN", "sin of 0..359 degrees, thousandths.", Array.from({ length: 360 }, (_, d) => sin(d)))}${blob("MAX_SEG", "Segments of a vine at most, by level.", I.MAX_SEG)}${blob("GREENER", "Thousandths of a chance to take one of the greens, by level.", I.GREENER)}${blob("STEM_DROP", "The ink's drop.", I.STEM_DROP)}${blob("ART", "Per drawing: base, half, tip, the stalk's control x y and end x.", G.LEAF_ART.map((l) => [l.base, l.half, l.tip, l.stalk]))}${blob("STIR", "[turns a cycle, thousandths, start degree] x 3.", D.STIR)}${blob("BREEZES", "[starts, peaks, dies, percent] x 3.", D.BREEZES)}${blob("SHAKE", "[turns a cycle, thousandths] x 2.", D.SHAKE)}
${text("INK", "The ink.", I.INK)}${text("SHADOW_TONE", "The leaves' shadow.", I.SHADOW_TONE)}${[0, 1, 2].map((k) => text(`TONE${k}`, "A green, as the matrix that takes it from the picture's light.", toneOf(k))).join("")}${text("LEAF_DEFS", "The six leaves.", G.LEAF_DEFS)}${text("MAP_DEFS", "What the wind's maps need of them.", G.MAP_DEFS)}
    /// The \`i\`th int16 of a blob.
    function at(bytes memory b, uint256 i) internal pure returns (int256 v) {
        assembly ("memory-safe") { v := signextend(1, shr(240, mload(add(add(b, 32), mul(i, 2))))) }
    }
}
`;
await writeFile(join(OUT_DIR, "IvyTables.sol"), ivy);

const total = [chance, priority, solo, wants, onlyBr, conflicts, paramMeta, ranges, optBlob, optLookup,
  companions, softPairs, pairCaps].reduce((a, b) => a + b.length, 0);
console.log(`Tables.sol written to ${OUT_DIR}`);
console.log(`  ${KEYS.length} effects, ${PARAMS.length} params, ${T.CONFLICTS.length} conflicts`);
console.log(`  ${total} bytes of packed tables (${(total / 1024).toFixed(1)} KB of the 24 KB contract limit)`);
