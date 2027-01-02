/* Generates src/core/tables.ts from presets/*.csv + presets/tuning.mjs.
 *
 * The CSVs are the source of truth. They were exported from a spreadsheet
 * once; it was removed on 28 Dec 2026, having fallen behind them. Before this
 * script existed the tables were hand-transcribed into page.tsx and could
 * drift from their source silently. With a
 * Solidity port coming that would have become three hand-synced copies, so
 * this script is the only thing allowed to write tables.ts (and later
 * PatinaTables.sol) and it fails loudly rather than emitting something inconsistent.
 *
 * It also VALIDATES src/core/schema.ts against the CSVs. The schema is
 * hand-maintained because param order is part of the determinism spec and the
 * CSVs cannot express it, so cross-checking is the only defence against drift.
 */

import { readFile, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PRESETS = join(ROOT, "presets");
const LEVELS = ["Slight", "Medium", "Hard", "Extreme"];
const LEVEL_CODES = "SMHE";

const problems = [];
const fail = (msg) => problems.push(msg);

/* ── CSV ────────────────────────────────────────────────────────────────── */

/** RFC4180-ish: quoted fields may contain commas, newlines and "" escapes. */
function parseCSV(text) {
  const rows = [];
  let row = [], field = "", quoted = false, i = 0;
  text = text.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  while (i < text.length) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { quoted = true; i++; continue; }
    if (c === ",") { row.push(field); field = ""; i++; continue; }
    if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; i++; continue; }
    field += c; i++;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

async function readTable(name) {
  const rows = parseCSV(await readFile(join(PRESETS, name), "utf8"));
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const o = {};
    header.forEach((h, i) => { o[h] = (r[i] ?? "").trim(); });
    o.__row = r;
    return o;
  });
}

/** "S, M, H" / "SMH" / "X" / "" -> canonical level-code string, validated.
 *
 * "X" (every level) is expanded to "SMHE" here rather than carried through.
 * The original only special-cased it in the conflicts loop; SOLO, COMPANIONS,
 * WANTS_COMPANY and ONLY_BREAKER all used a plain .includes(lv), so an "X"
 * authored in those columns would have silently matched nothing. Expanding at
 * codegen makes every table mean the same thing and removes the special case
 * from the Solidity port too. */
function levelCodes(raw, where) {
  const s = (raw ?? "").replace(/[\s,]/g, "").toUpperCase();
  if (s === "") return "";
  if (s === "X") return LEVEL_CODES;
  for (const c of s) if (!LEVEL_CODES.includes(c)) fail(`${where}: bad level code ${JSON.stringify(c)} in ${JSON.stringify(raw)}`);
  return s;
}

function num(raw, where) {
  if (raw === "" || raw == null) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) { fail(`${where}: ${JSON.stringify(raw)} is not a number`); return null; }
  return n;
}

/* ── load ───────────────────────────────────────────────────────────────── */

const chanceRows = await readTable("enable-chance.csv");
const rangeRows = await readTable("ranges.csv");
const optionRows = await readTable("options.csv");
const conflictRows = await readTable("conflicts.csv");
const tuning = await import(pathToFileURL(join(PRESETS, "tuning.mjs")).href);
const schemaSrc = await readFile(join(ROOT, "src/core/schema.ts"), "utf8");

/* schema.ts is TypeScript, so pull the EFFECTS literal out the same way
   extract-schema.mjs did rather than adding a compile step to codegen. */
const decl = "export const EFFECTS: readonly EffectDef[] = [";
const at = schemaSrc.indexOf(decl);
if (at < 0) throw new Error("EFFECTS literal not found in src/core/schema.ts");
let depth = 0, end = -1;
for (let i = at + decl.length - 1; i < schemaSrc.length; i++) {
  const c = schemaSrc[i];
  if (c === "[") depth++;
  else if (c === "]" && --depth === 0) { end = i + 1; break; }
}
const EFFECTS = new Function(`return ${schemaSrc.slice(at + decl.length - 1, end)};`)();
const KEYS = EFFECTS.map((e) => e.key);
const KEYSET = new Set(KEYS);
const paramOf = (ek, pk) => EFFECTS.find((e) => e.key === ek)?.params.find((p) => p.key === pk);

/* ── enable-chance.csv ──────────────────────────────────────────────────── */

const CHANCE = {}, SOLO = {}, WANTS_COMPANY = {}, ONLY_BREAKER = {};
const BREAKS_SHAPE = [];
const csvOrder = [];

for (const r of chanceRows) {
  const k = r["Effect Key"];
  if (!k) continue;
  csvOrder.push(k);
  if (!KEYSET.has(k)) { fail(`enable-chance.csv: "${k}" is not in schema.ts`); continue; }

  CHANCE[k] = LEVELS.map((L) => {
    const v = num(r[`${L} %`], `enable-chance.csv ${k} ${L} %`);
    if (v === null) return 0;
    if (v < 0 || v > 100) fail(`enable-chance.csv ${k} ${L}: ${v} out of 0-100`);
    return v;
  });

  const solo = levelCodes(r["Solo Levels"], `enable-chance.csv ${k} Solo Levels`);
  if (solo) SOLO[k] = solo;
  if (/^(yes|y|true|1)$/i.test(r["Breaks Shape"])) BREAKS_SHAPE.push(k);
  const wants = levelCodes(r["Wants Company"], `enable-chance.csv ${k} Wants Company`);
  if (wants) WANTS_COMPANY[k] = wants;
  const only = levelCodes(r["Only Breaker"], `enable-chance.csv ${k} Only Breaker`);
  if (only) ONLY_BREAKER[k] = only;
}

for (const k of KEYS) if (!(k in CHANCE)) fail(`enable-chance.csv: missing effect "${k}"`);

/* Only the SET has to match. The CSVs are keyed lookups, so their row order is
   a spreadsheet convenience — schema.ts alone defines iteration order, and that
   is what generateLevel draws against and what Solidity indexes by position.
   Worth surfacing when they diverge (the file currently ends
   ...dotScreen, noiseMask, glowBloom, blueScreen against the schema's
   ...dotScreen, blueScreen, noiseMask, glowBloom) but it changes nothing. */
for (const k of csvOrder) if (!KEYSET.has(k)) fail(`enable-chance.csv: "${k}" is not in schema.ts`);
if (csvOrder.join("|") !== KEYS.join("|") && csvOrder.length === KEYS.length) {
  console.warn("note: enable-chance.csv row order differs from schema.ts. Harmless —\n" +
    "      schema.ts defines iteration order — but the file reads more clearly if they match.");
}

/* ── ranges.csv ─────────────────────────────────────────────────────────── */

const RANGES = {};
for (const r of rangeRows) {
  const ek = r["Effect Key"], pk = r["Param Key"];
  if (!ek || !pk) continue;
  const where = `ranges.csv ${ek}.${pk}`;
  const p = paramOf(ek, pk);
  if (!p) { fail(`${where}: not in schema.ts`); continue; }
  if (p.type !== "range") { fail(`${where}: schema says type "${p.type}", ranges.csv is for sliders`); continue; }

  /* Slider bounds and default must agree with the schema, since generateLevel
     clamps rolled values into them. */
  const sMin = num(r["Slider Min"], where), sMax = num(r["Slider Max"], where), def = num(r["Default"], where);
  if (sMin !== null && p.min !== undefined && sMin !== p.min) fail(`${where}: slider min ${sMin} vs schema ${p.min}`);
  if (sMax !== null && p.max !== undefined && sMax !== p.max) fail(`${where}: slider max ${sMax} vs schema ${p.max}`);
  if (def !== null && def !== p.value) fail(`${where}: default ${def} vs schema ${p.value}`);

  const perLevel = LEVELS.map((L) => {
    const lo = num(r[`${L} Min`], `${where} ${L}`), hi = num(r[`${L} Max`], `${where} ${L}`);
    if (lo === null || hi === null) return null;
    if (lo > hi) fail(`${where} ${L}: min ${lo} > max ${hi}`);
    return [lo, hi];
  });
  if (perLevel.some((x) => x !== null)) (RANGES[ek] ??= {})[pk] = perLevel;
}

/* ── options.csv ────────────────────────────────────────────────────────── */

const OPTIONS = {};
for (const r of optionRows) {
  const ek = r["Effect Key"], pk = r["Param Key"];
  if (!ek || !pk) continue;
  const where = `options.csv ${ek}.${pk}`;
  const p = paramOf(ek, pk);
  if (!p) { fail(`${where}: not in schema.ts`); continue; }
  if (p.type !== "select") { fail(`${where}: schema says type "${p.type}", options.csv is for dropdowns`); continue; }

  const declared = (r["All Options"] ?? "").split("|").map((s) => s.trim()).filter(Boolean);
  const schemaOpts = p.options ?? [];
  if (declared.length && declared.join("|") !== schemaOpts.join("|")) {
    fail(`${where}: All Options [${declared}] vs schema [${schemaOpts}]`);
  }

  /* Repeats are meaningful — they weight the pick. Preserve them verbatim. */
  const perLevel = LEVELS.map((L) => {
    const list = (r[`${L} Allowed`] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    for (const v of list) if (!schemaOpts.includes(v)) fail(`${where} ${L}: "${v}" not among schema options [${schemaOpts}]`);
    return list;
  });
  if (perLevel.some((l) => l.length)) (OPTIONS[ek] ??= {})[pk] = perLevel;
}

/* ── conflicts.csv ──────────────────────────────────────────────────────── */

const PRIORITY = {};
const CONFLICTS = [];
{
  const header = parseCSV(await readFile(join(PRESETS, "conflicts.csv"), "utf8"))[0].map((h) => h.trim());
  /* Columns after Effect and Priority are the effects again, by display name. */
  const nameToKey = new Map(chanceRows.map((r) => [r["Effect"], r["Effect Key"]]));
  const colKeys = header.slice(2).map((name) => {
    const k = nameToKey.get(name);
    if (!k) fail(`conflicts.csv: column "${name}" has no matching effect`);
    return k;
  });

  for (const r of conflictRows) {
    const rowKey = nameToKey.get(r["Effect"]);
    if (!rowKey) { fail(`conflicts.csv: row "${r["Effect"]}" has no matching effect`); continue; }
    const pr = num(r["Priority"], `conflicts.csv ${rowKey} Priority`);
    if (pr !== null) PRIORITY[rowKey] = pr;

    r.__row.slice(2).forEach((cell, i) => {
      const code = levelCodes(cell, `conflicts.csv ${rowKey} x ${colKeys[i]}`);
      if (!code) return;
      const other = colKeys[i];
      if (!other) return;
      /* The matrix is upper-triangular in practice; emit each pair once. */
      if (KEYS.indexOf(rowKey) < KEYS.indexOf(other)) CONFLICTS.push([rowKey, other, code]);
      else if (!CONFLICTS.some(([a, b]) => a === other && b === rowKey)) CONFLICTS.push([other, rowKey, code]);
    });
  }

  const seen = new Set(Object.values(PRIORITY));
  if (seen.size !== Object.keys(PRIORITY).length) fail("conflicts.csv: duplicate Priority values — ties make conflict resolution ambiguous");
  for (const k of KEYS) if (!(k in PRIORITY)) fail(`conflicts.csv: no Priority for "${k}"`);
}

/* ── tuning.mjs cross-checks ────────────────────────────────────────────── */

for (const [name, list] of [["COMPANIONS", tuning.COMPANIONS], ["SOFT_PAIRS", tuning.SOFT_PAIRS], ["PAIR_CAPS", tuning.PAIR_CAPS]]) {
  for (const e of list) {
    for (const k of [e.key, e.a, e.b].filter(Boolean)) {
      if (!KEYSET.has(k)) fail(`tuning.mjs ${name}: unknown effect "${k}"`);
    }
    for (const k of e.allow ?? []) if (!KEYSET.has(k)) fail(`tuning.mjs ${name}: unknown effect "${k}" in allow`);
    if (e.param && !paramOf(e.key, e.param)) fail(`tuning.mjs ${name}: unknown param ${e.key}.${e.param}`);
    levelCodes(e.levels, `tuning.mjs ${name}`);
  }
}
for (const [k, lists] of Object.entries(tuning.COVERS)) {
  if (!Array.isArray(lists) || lists.length !== 2) fail(`tuning.mjs COVERS.${k} must be [without the tube, with it]`);
  for (const h of [k, ...lists.flat()]) if (!KEYSET.has(h)) fail(`tuning.mjs COVERS: unknown effect "${h}"`);
}
if (tuning.SEVERITY_BANDS.some((v, i, a) => i && v <= a[i - 1])) fail("tuning.mjs SEVERITY_BANDS must be strictly ascending");
if (tuning.GROWTH.length !== tuning.SEVERITY_BANDS.length + 1) fail("tuning.mjs GROWTH needs one [min, max] per level");
for (const g of tuning.GROWTH) {
  if (!Array.isArray(g) || g.length !== 2 || !Number.isInteger(g[0]) || !Number.isInteger(g[1]) || g[0] < 0 || g[1] < g[0]) {
    fail(`tuning.mjs GROWTH entry ${JSON.stringify(g)} must be integers [min, max] with 0 <= min <= max`);
  }
}
/* Growth reads EDIT_CAP, so it must never be tighter than the workbook's cap
   or than what a token can grow to by itself: untouched tokens would change. */
{
  let grown = tuning.CAP[0];
  tuning.EDIT_CAP.forEach((n, l) => {
    if (l) grown += tuning.GROWTH[l][1];
    if (tuning.CAP[l] ? n !== tuning.CAP[l] : n <= grown) fail(`tuning.mjs EDIT_CAP[${l}] = ${n} would change tokens nobody edited`);
  });
}
if (!Number.isInteger(tuning.EDITS_PER_BURN) || tuning.EDITS_PER_BURN < 1) fail("tuning.mjs EDITS_PER_BURN must be a positive integer");
if (!Number.isInteger(tuning.EXTREME_SPAN) || tuning.EXTREME_SPAN < 1) fail("tuning.mjs EXTREME_SPAN must be a positive integer");

/* Solidity has no floats, so every value a preset can PRODUCE must be an
   integer. Slider bounds may be fractional — dotScreen.dotSize allows 0.5
   steps in the editor — because generateLevel only ever rolls inside the
   ranges below, and clamping an integer against a fractional bound that lies
   outside the range cannot move it. What must never happen is a fractional
   bound in ranges.csv itself. */
for (const [ek, ps] of Object.entries(RANGES)) {
  for (const [pk, levels] of Object.entries(ps)) {
    for (let i = 0; i < levels.length; i++) {
      const r = levels[i];
      if (!r) continue;
      if (!Number.isInteger(r[0]) || !Number.isInteger(r[1])) {
        fail(`ranges.csv ${ek}.${pk} ${LEVELS[i]}: [${r}] is fractional — presets must roll integers, Solidity has no floats`);
      }
      /* A fractional clamp bound is only safe while it sits outside the rolled
         range; otherwise it could round a rolled integer into a half-step. */
      const p = paramOf(ek, pk);
      for (const [name, bound] of [["min", p.min], ["max", p.max]]) {
        if (bound === undefined || Number.isInteger(bound)) continue;
        const binds = name === "min" ? bound > r[0] : bound < r[1];
        if (binds) fail(`schema ${ek}.${pk}: fractional slider ${name} ${bound} clamps into the ${LEVELS[i]} range [${r}]`);
      }
    }
  }
}

/* ── precomputed orderings ──────────────────────────────────────────────── */

/* generateLevel sorts by PRIORITY in three places. PRIORITY is static, so the
   orderings are resolved here and Solidity never has to implement a sort. */
const byPriority = (a, b) => (PRIORITY[a] ?? 99) - (PRIORITY[b] ?? 99);
const SOLO_ORDER = Object.keys(SOLO).sort(byPriority);
const ONLY_BREAKER_ORDER = Object.keys(ONLY_BREAKER).sort(byPriority);
const COMPANION_ORDER = tuning.COMPANIONS
  .map((c, i) => ({ i, key: c.key }))
  .sort((x, y) => byPriority(x.key, y.key) || x.i - y.i)  // stable, matching JS sort
  .map((x) => x.i);

/* ── emit ───────────────────────────────────────────────────────────────── */

if (problems.length) {
  console.error(`codegen failed with ${problems.length} problem(s):\n`);
  for (const p of problems) console.error("  - " + p);
  process.exit(1);
}

const j = (v) => JSON.stringify(v);
const rec = (obj, fmt = j) =>
  Object.entries(obj).map(([k, v]) => `  ${JSON.stringify(k)}: ${fmt(v)},`).join("\n");

const out = `/* GENERATED by scripts/codegen.mjs — do not edit.
 *
 * Sources: presets/enable-chance.csv, ranges.csv, options.csv, conflicts.csv
 * and presets/tuning.mjs.
 * Edit those, then run \`npm run codegen\`.
 *
 * Level index: 0 Slight, 1 Medium, 2 Hard, 3 Extreme.
 */

export type Level = 0 | 1 | 2 | 3;
export type LevelRange = readonly [number, number] | null;

/** Chance (0-100) that each effect switches on, per level. */
export const CHANCE: Readonly<Record<string, readonly number[]>> = {
${rec(CHANCE)}
};

/** Value range per parameter, per level. null = keep the schema default. */
export const RANGES: Readonly<Record<string, Readonly<Record<string, readonly LevelRange[]>>>> = {
${Object.entries(RANGES).map(([ek, ps]) =>
  `  ${j(ek)}: {\n` +
  Object.entries(ps).map(([pk, lv]) => `    ${j(pk)}: [${lv.map((x) => (x ? `[${x[0]}, ${x[1]}]` : "null")).join(", ")}],`).join("\n") +
  `\n  },`).join("\n")}
};

/** Allowed dropdown values per level. Repeats are weights, not accidents. */
export const OPTIONS: Readonly<Record<string, Readonly<Record<string, readonly (readonly string[])[]>>>> = {
${Object.entries(OPTIONS).map(([ek, ps]) =>
  `  ${j(ek)}: {\n` +
  Object.entries(ps).map(([pk, lv]) => `    ${j(pk)}: [${lv.map((l) => j(l)).join(", ")}],`).join("\n") +
  `\n  },`).join("\n")}
};

/** Who survives when a blocked pair both roll on — lowest number wins. */
export const PRIORITY: Readonly<Record<string, number>> = {
${rec(PRIORITY)}
};

/** Pairs that must not appear together, at the levels listed. Codegen expands
 *  an authored "X" to "SMHE", so every level string here is explicit. */
export const CONFLICTS: readonly (readonly [string, string, string])[] = [
${CONFLICTS.map(([a, b, c]) => `  [${j(a)}, ${j(b)}, ${j(c)}],`).join("\n")}
];

/** Levels at which an effect, once on, takes the whole preset for itself. */
export const SOLO: Readonly<Record<string, string>> = {
${rec(SOLO)}
};

/** Effects that destroy the subject's shape rather than just treating it. */
export const BREAKS_SHAPE: readonly string[] = ${j(BREAKS_SHAPE)};

/** Effects that must not be the only shape-breaker on, at the levels listed. */
export const WANTS_COMPANY: Readonly<Record<string, string>> = {
${rec(WANTS_COMPANY)}
};

/** Effects that must be the ONLY shape-breaker on, at the levels listed. */
export const ONLY_BREAKER: Readonly<Record<string, string>> = {
${rec(ONLY_BREAKER)}
};

/** When one of these is on, every effect not on its list is switched off. */
export const COMPANIONS: readonly { key: string; levels: string; allow: readonly string[] }[] = [
${tuning.COMPANIONS.map((c) => `  { key: ${j(c.key)}, levels: ${j(c.levels)}, allow: ${j(c.allow)} },`).join("\n")}
];

/** Pairs allowed to share a frame provided both run gentler. */
export const SOFT_PAIRS: readonly { a: string; b: string; levels: string; intensity: number }[] = [
${tuning.SOFT_PAIRS.map((p) => `  { a: ${j(p.a)}, b: ${j(p.b)}, levels: ${j(p.levels)}, intensity: ${p.intensity} },`).join("\n")}
];

/** Hold one parameter to a window when two effects land together. */
export const PAIR_CAPS: readonly { a: string; b: string; levels: string; key: string; param: string; min?: number; max: number }[] = [
${tuning.PAIR_CAPS.map((p) =>
  `  { a: ${j(p.a)}, b: ${j(p.b)}, levels: ${j(p.levels)}, key: ${j(p.key)}, param: ${j(p.param)}, ` +
  (p.min !== undefined ? `min: ${p.min}, ` : "") + `max: ${p.max} },`).join("\n")}
];

/** Most effects allowed on at once, per level. 0 = no cap. */
export const CAP: readonly number[] = ${j(tuning.CAP)};

/** How many shape-breakers may run at once, per level. 0 = no cap. */
export const SHAPE_CAP: readonly number[] = ${j(tuning.SHAPE_CAP)};

/** Fewest shape-breakers a level must show. 0 = none forced. */
export const SHAPE_MIN: readonly number[] = ${j(tuning.SHAPE_MIN)};

/** With the shape quota full, how far up their ranges breakers may go (%). */
export const SHAPE_DAMP: readonly number[] = ${j(tuning.SHAPE_DAMP)};

/** Upper bound of each severity band by transfer count; the last band is open. */
export const SEVERITY_BANDS: readonly number[] = ${j(tuning.SEVERITY_BANDS)};

/** New effects joining at the start of each band, [fewest, most] per level. */
export const GROWTH_MIN: readonly number[] = ${j(tuning.GROWTH.map((g) => g[0]))};
export const GROWTH_MAX: readonly number[] = ${j(tuning.GROWTH.map((g) => g[1]))};

/** What an effect would paint over if it joined at Extreme: without CRT Static
 *  on, and with it. */
export const COVERS: Readonly<Record<string, readonly [readonly string[], readonly string[]]>> = {
${rec(tuning.COVERS)}
};

/** Transfers into Extreme at which every value reaches its intense end. */
export const EXTREME_SPAN = ${tuning.EXTREME_SPAN};

/** Most effects a token may hold once edited, per level. */
export const EDIT_CAP: readonly number[] = ${j(tuning.EDIT_CAP)};

/** Edit rights one burned token gives. */
export const EDITS_PER_BURN = ${tuning.EDITS_PER_BURN};

/* ── precomputed orderings ────────────────────────────────────────────────
 * generateLevel sorts by PRIORITY in three places. PRIORITY is static, so the
 * results are resolved at codegen time and the Solidity port never sorts.
 * COMPANION_ORDER holds indices into COMPANIONS, stable on ties like JS sort.
 */
export const SOLO_ORDER: readonly string[] = ${j(SOLO_ORDER)};
export const ONLY_BREAKER_ORDER: readonly string[] = ${j(ONLY_BREAKER_ORDER)};
export const COMPANION_ORDER: readonly number[] = ${j(COMPANION_ORDER)};
`;

await writeFile(join(ROOT, "src/core/tables.ts"), out);

console.log(`tables.ts written`);
console.log(`  ${Object.keys(CHANCE).length} effects, ${Object.values(RANGES).reduce((a, p) => a + Object.keys(p).length, 0)} ranged params, ` +
  `${Object.values(OPTIONS).reduce((a, p) => a + Object.keys(p).length, 0)} dropdowns`);
console.log(`  ${CONFLICTS.length} conflict pairs, ${BREAKS_SHAPE.length} shape-breakers, ${tuning.COMPANIONS.length} companion rules`);
console.log(`  schema.ts validated against all four CSVs`);
