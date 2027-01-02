/* Progressive decay — what a token looks like after `transfers` transfers.
 *
 * A token used to re-roll its whole composition on every transfer: one press
 * of the tool's Randomize at the severity its count put it in, so consecutive
 * owners saw unrelated pictures. Now a token has one life and moves along it:
 *
 *   - Its first effects come from its Slight roll, exactly as before, and it
 *     keeps them for good.
 *   - Every transfer pushes each effect a little further along the workbook's
 *     own arc, from where it sits in this level's range towards where it will
 *     sit in the next level's. Nothing is re-rolled.
 *   - At the first transfer of each new band (5, 21, 51 with bands [4, 20, 50])
 *     1-2 new effects join (GROWTH). They are drawn under that level's rules,
 *     but only from what can join the frame as it stands: nothing already on
 *     is switched off or retuned to make room. At Extreme nothing already on
 *     is painted over either (COVERS): a draw that would do that is made again.
 *   - Past the last band there is no next level, so each value climbs in even
 *     steps to the intense end of its Extreme range, arriving EXTREME_SPAN
 *     transfers in, and holds there.
 *
 *   - A holder with an edit right may choose the effects instead, and set
 *     their parameters (Edit, below). The token goes on decaying from the
 *     frame it was given.
 *
 * Still a pure function of (seed, transfers), and of the last edit if there
 * was one: no history, no other stored state.
 * Every decision is integer arithmetic over the preset tables with bounded
 * loops, and patina-contracts mirrors it (src/solver/PatinaProgress.sol), proven
 * vector-for-vector by test/solver/Progressive.t.sol against gen-fixtures-sol.mjs's
 * progressive.hex: every band frame, the enabled set and every parameter.
 *
 * Streams. Each decision has its own stream, so no decision can move another:
 *   - the Slight set:       transferSeed(seed, 0), through generateLevel(0)
 *   - joining at band L:    transferSeed(seed, GROWTH_SALT + L)
 *   - effect i's character: transferSeed(seed, CHARACTER_SALT + i)
 * An effect's character is one raw draw per parameter (plus four signs for
 * Channel Shift), taken whether or not the effect is ever on. The same raw
 * draw is scaled into every level's range, so an effect that sits low in its
 * Slight range sits low in its Medium, Hard and Extreme ranges too: it keeps
 * its personality and only its strength moves.
 */

import { EFFECTS, EFFECT_KEYS, type ParamDef } from "./schema.js";
import * as T from "./tables.js";
import { appliesAt, severityFor, type Level } from "./severity.js";
import { generateLevel, initEffects, type Effects } from "./generate.js";
import { mulberry32, transferSeed, index, roundHalfUp, type Rng } from "./rng.js";

const TWO32 = 4294967296;
const EXTREME = T.SEVERITY_BANDS.length as Level;

/* Far above any transfer count a token will reach, so these streams can never
   be the stream of a real transfer. transferSeed folds the count in through a
   uint32 multiply, so any uint32 is a valid salt. */
const GROWTH_SALT = 0x40000000;
const CHARACTER_SALT = 0x40000100;

/** Effects that wear an Old look when they arrive at Extreme. See step 10 of
 *  generateLevel; here it is decided once, at arrival, so a tube that has been
 *  on since Slight does not swap its look at transfer 51. */
const OLD_AT_EXTREME = ["crtStatic"] as const;

/** First transfer of a band. */
export function bandStart(level: Level): number {
  return level === 0 ? 0 : T.SEVERITY_BANDS[level - 1]! + 1;
}

/** `lo + floor(raw * span / 2^32)` — rr's scaling with a draw taken earlier,
 *  so one draw can be placed in every level's range. uint64 in Solidity. */
const scale = (raw: number, lo: number, hi: number): number =>
  hi < lo ? lo : lo + Math.floor((raw * (hi - lo + 1)) / TWO32);

const clampP = (v: number, p: ParamDef): number =>
  Math.min(p.max ?? v, Math.max(p.min ?? v, v));

/** a + (b - a) * n / d, the difference taken as a magnitude so nothing
 *  negative is ever divided (JS floors, Solidity truncates — see CLAUDE.md).
 *
 *  `up` rounds towards b instead of to nearest. Inside a band the nearest
 *  value is right: a coarse parameter (ASCII's letter size, 1 or 2) then
 *  steps over in the middle of the band rather than on its first or last
 *  transfer. Extreme's climb rounds up, so a value with any distance left
 *  moves on the very first step: to nearest, a 20-point gap over 50
 *  transfers did not, and one token in four came out of transfer 52
 *  identical to transfer 51. */
const lerp = (a: number, b: number, n: number, d: number, up = false): number => {
  const step = (gap: number) => up ? Math.floor((gap * n + d - 1) / d) : Math.floor((2 * gap * n + d) / (2 * d));
  return b >= a ? a + step(b - a) : a - step(a - b);
};

const breaks = (k: string): boolean => T.BREAKS_SHAPE.includes(k);

/* ── edits ──────────────────────────────────────────────────────────────── */

/** What an edit leaves on a token: the level it was made at, and every effect
 *  it left on with the level that effect arrived at. An effect the edit kept
 *  keeps its arrival, and with it its look; one it brought in arrives now.
 *  That is a composition like the Slight roll is one (level 0, everything
 *  arrived at 0), so growth and strength need no second set of rules.
 *
 *  `moved` is what the holder did to the parameters: how far each was set from
 *  where the transfer count has it at that moment, a select counted in places
 *  along its options. A distance, not the value, so decay has something to go
 *  on moving: the value is exactly what was set until the next transfer, then
 *  takes the same steps it would have taken anyway, held inside the slider.
 *  A parameter left alone is 0 away and nothing is stored for it. */
export interface Edit {
  readonly level: Level;
  readonly joined: Readonly<Record<string, Level>>;
  readonly moved?: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

/** Parameters as a holder sets them: any slider, anywhere on it. The category
 *  limits which effects and how many, not how far they are turned. Whole
 *  numbers: a slider that starts at a half (dotScreen.dotSize) starts at 1. */
export type EditValues = Readonly<Record<string, Readonly<Record<string, number | string>>>>;

/** A parameter's value as a number: a select by its place in its options. */
const asNumber = (p: ParamDef, v: number | string): number =>
  p.type === "select" ? (p.options ?? []).indexOf(v as string) : (v as number);
const inRange = (p: ParamDef, n: number): boolean => Number.isInteger(n) &&
  (p.type === "select" ? n >= 0 && n < (p.options ?? []).length : n >= (p.min ?? n) && n <= (p.max ?? n));

/** Why a choice of effects is refused, or null when it stands. The category
 *  decides both limits: how many (EDIT_CAP) and which, those the workbook ever
 *  gives that level, or what the token already carries. The pair rules
 *  (CONFLICTS and the rest) are the solver's taste, not a limit on a holder. */
export function editRefusal(seed: number, transfers: number, keys: readonly string[], prev?: Edit, values: EditValues = {}): string | null {
  const level = severityFor(transfers);
  const now = composition(seed, level, prev).joined;
  const want = new Set(keys);
  if (!want.size) return "empty";
  if (want.size > T.EDIT_CAP[level]!) return "too many";
  for (const k of want) {
    if (!EFFECT_KEYS.includes(k)) return "unknown";
    if (now[k] === undefined && !T.CHANCE[k]![level]) return "not at this level";
    for (const p of EFFECTS[EFFECT_KEYS.indexOf(k)]!.params) {
      const v = values[k]?.[p.key];
      if (v !== undefined && !inRange(p, asNumber(p, v))) return "out of range";
    }
  }
  return null;
}

/** The token's effects become `keys`, their parameters `values`; one that is
 *  not given stays where the transfer count has it. */
export function editToken(seed: number, transfers: number, keys: readonly string[], prev?: Edit, values: EditValues = {}): Edit {
  const why = editRefusal(seed, transfers, keys, prev, values);
  if (why) throw new Error(`edit refused: ${why}`);
  const level = severityFor(transfers);
  const now = composition(seed, level, prev).joined;
  const joined: Record<string, Level> = {};
  for (const k of EFFECT_KEYS) if (keys.includes(k)) joined[k] = now[k] ?? level;

  /* Against the new set, not the old: which effects are on bends the curves. */
  const own = generateProgressive(seed, transfers, { level, joined });
  const moved: Record<string, Record<string, number>> = {};
  for (const def of EFFECTS) {
    if (joined[def.key] === undefined) continue;
    for (const p of def.params) {
      const v = values[def.key]?.[p.key];
      if (v === undefined) continue;
      const d = asNumber(p, v) - asNumber(p, own[def.key]!.params[p.key]!);
      if (d) (moved[def.key] ??= {})[p.key] = d;
    }
  }
  return Object.keys(moved).length ? { level, joined, moved } : { level, joined };
}

/** An edit as the contract stores it: bit i for effect i, then two bits of
 *  arrival level per effect from bit 32, then the level at bit 96. Never 0,
 *  because an edit leaves something on; 0 is a token nobody edited. */
export function packEdit(e: Edit): bigint {
  let v = BigInt(e.level) << 96n;
  for (const [k, l] of Object.entries(e.joined)) {
    const i = BigInt(EFFECT_KEYS.indexOf(k));
    v |= (1n << i) | (BigInt(l) << (32n + 2n * i));
  }
  return v;
}

/** `moved` as the contract stores it beside that word: one int16 for every
 *  parameter of every effect the edit left on, in schema order, as hex; empty
 *  when nothing was moved. */
export function packMoved(e: Edit): string {
  if (!e.moved) return "";
  let out = "";
  for (const def of EFFECTS) {
    if (e.joined[def.key] === undefined) continue;
    for (const p of def.params) out += ((e.moved[def.key]?.[p.key] ?? 0) & 0xffff).toString(16).padStart(4, "0");
  }
  return out;
}

export function unpackEdit(v: bigint, packed = ""): Edit | undefined {
  if (v === 0n) return undefined;
  const joined: Record<string, Level> = {};
  EFFECT_KEYS.forEach((k, i) => {
    if ((v >> BigInt(i)) & 1n) joined[k] = Number((v >> BigInt(32 + 2 * i)) & 3n) as Level;
  });
  const level = Number(v >> 96n) as Level;
  if (!packed) return { level, joined };
  const moved: Record<string, Record<string, number>> = {};
  let at = 0;
  for (const def of EFFECTS) {
    if (joined[def.key] === undefined) continue;
    for (const p of def.params) {
      const d = (parseInt(packed.slice(at, at + 4), 16) << 16) >> 16;
      if (d) (moved[def.key] ??= {})[p.key] = d;
      at += 4;
    }
  }
  return { level, joined, moved };
}

/* ── who is on ──────────────────────────────────────────────────────────── */

/** One of `cand`, weighted by the level's own enable chance: what the workbook
 *  makes common at this level is what usually arrives. One draw, none when
 *  there is nothing to choose from. */
function pick(rng: Rng, cand: readonly string[], level: Level): string | undefined {
  if (!cand.length) return undefined;
  let total = 0;
  for (const k of cand) total += T.CHANCE[k]![level]!;
  let r = index(rng, total);
  for (const k of cand) {
    const c = T.CHANCE[k]![level]!;
    if (r < c) return k;
    r -= c;
  }
  return cand[cand.length - 1];
}

/** Whether `k`, joining now, would paint over an effect that is already on.
 *  The tube moves layers in front of or behind itself, so it has its own list. */
const covers = (k: string, on: readonly string[]): boolean =>
  !!T.COVERS[k]?.[on.includes("crtStatic") ? 1 : 0]!.some((h) => on.includes(h));

/**
 * The effects a token carries in each band, and the band each one joined in.
 *
 * `sets[l]` is the frame for all of band l. Computed for every level up to
 * `upTo`; a level's set always contains the one before it.
 */
export function composition(seed: number, upTo: Level = EXTREME, edit?: Edit): { sets: string[][]; joined: Record<string, Level> } {
  const joined: Record<string, Level> = {};
  if (edit) {
    Object.assign(joined, edit.joined);
  } else {
    const base = generateLevel(0, mulberry32(transferSeed(seed, 0)));
    for (const k of EFFECT_KEYS) if (base[k]!.enabled) joined[k] = 0;
  }
  /* Up to the level it starts from, a frame is what had arrived by then. */
  const start = edit?.level ?? 0;
  const sets: string[][] = [];
  for (let l = 0; l <= Math.min(start, upTo); l++) sets.push(EFFECT_KEYS.filter((k) => joined[k]! <= l));
  const on = [...sets[sets.length - 1]!];

  for (let L = start + 1; L <= upTo; L++) {
    const level = L as Level;
    const rng = mulberry32(transferSeed(seed, GROWTH_SALT + L));
    const lo = T.GROWTH_MIN[L] ?? 0;
    const hi = T.GROWTH_MAX[L] ?? lo;
    const n = lo + index(rng, hi - lo + 1); // always one draw
    for (let j = 0; j < n; j++) {
      const cand = candidates(on, level);
      /* Drawn again while the pick would bury what is there. Sifting `cand`
         before the draw would move the weights, and with them the newcomers of
         tokens that had nothing wrong with them. */
      let pickK = pick(rng, cand, level);
      while (pickK && level === EXTREME && covers(pickK, on)) {
        cand.splice(cand.indexOf(pickK), 1);
        pickK = pick(rng, cand, level);
      }
      if (!pickK) break;
      on.push(pickK);
      joined[pickK] = level;
    }
    // Keep schema order, which is the order everything else walks in.
    on.sort((a, b) => EFFECT_KEYS.indexOf(a) - EFFECT_KEYS.indexOf(b));
    sets.push([...on]);
  }
  return { sets, joined };
}

/**
 * What may join a frame at `level` without disturbing anything already in it.
 *
 * generateLevel resolves its rules by switching effects OFF; a token that
 * keeps what it has cannot do that, so every one of those rules becomes a
 * filter on the newcomer instead.
 */
function candidates(on: readonly string[], level: Level): string[] {
  /* EDIT_CAP, not CAP: the same but at Extreme, where only an edited token can
     ever reach it. */
  if (on.length >= T.EDIT_CAP[level]!) return [];
  if (on.some((k) => appliesAt(T.SOLO[k] ?? "", level))) return [];

  const gates = T.COMPANIONS.filter((c) => appliesAt(c.levels, level));
  const active = gates.filter((c) => on.includes(c.key));
  const breakers = on.filter(breaks);
  const shapeCap = T.SHAPE_CAP[level] ?? 0;
  const loner = on.some((k) => appliesAt(T.ONLY_BREAKER[k] ?? "", level));

  const cand = EFFECT_KEYS.filter((k) =>
    !on.includes(k) &&
    (T.CHANCE[k]?.[level] ?? 0) > 0 &&
    // a solo effect would clear the frame it joined
    !appliesAt(T.SOLO[k] ?? "", level) &&
    // every companion list in force must admit it…
    active.every((c) => c.allow.includes(k)) &&
    // …and its own list, if it brings one, must admit everything already on
    gates.filter((c) => c.key === k).every((c) => on.every((o) => c.allow.includes(o))) &&
    !T.CONFLICTS.some(([a, b, code]) =>
      appliesAt(code, level) && ((a === k && on.includes(b)) || (b === k && on.includes(a)))) &&
    (!breaks(k) || ((shapeCap === 0 || breakers.length < shapeCap) && !loner)) &&
    (!appliesAt(T.ONLY_BREAKER[k] ?? "", level) || breakers.length === 0),
  );

  /* SHAPE_MIN and WANTS_COMPANY ask for a breaker. generateLevel forces one
     in; here they only steer the choice, towards a breaker when one can
     join at all. */
  const wantBreaker =
    breakers.length < (T.SHAPE_MIN[level] ?? 0) ||
    on.some((k) => appliesAt(T.WANTS_COMPANY[k] ?? "", level) && breakers.every((b) => b === k));
  if (wantBreaker) {
    const b = cand.filter(breaks);
    if (b.length) return b;
  }
  return cand;
}

/* ── how strong ─────────────────────────────────────────────────────────── */

/** One effect's fixed character: a raw draw per parameter, then Channel
 *  Shift's four directions. A fixed count of draws, whatever the effect. */
function character(seed: number, i: number): { raw: number[]; sign: number[] } {
  const def = EFFECTS[i]!;
  const rng = mulberry32(transferSeed(seed, CHARACTER_SALT + i));
  const raw = def.params.map(() => rng.next());
  const sign = def.key === "rgbShift" ? [0, 1, 2, 3].map(() => (index(rng, 2) ? 1 : -1)) : [];
  return { raw, sign };
}

/**
 * The token's effects after `transfers` transfers.
 *
 * Per ranged parameter, an anchor is placed in each level's range from the
 * effect's character, and the dampers generateLevel applies (soft pairs, the
 * Hard shape damp, pair caps) are applied to the anchor of the level whose
 * frame triggers them. A transfer inside band l then sits between anchor l
 * and anchor l+1 by how far through the band it is. Because the dampers act
 * on anchors rather than on the live value, a newcomer that brings a damper
 * bends the curve of what was already on from the start of the band before,
 * and nothing ever jumps at a boundary.
 */
export function generateProgressive(seed: number, transfers: number, edit?: Edit): Effects {
  const t = Math.max(0, Math.floor(transfers));
  const band = severityFor(t);
  const top = (band < EXTREME ? band + 1 : EXTREME) as Level;
  const { sets, joined } = composition(seed, top, edit);
  const eff = initEffects();

  for (let i = 0; i < EFFECTS.length; i++) {
    const def = EFFECTS[i]!;
    const from = joined[def.key];
    if (from === undefined || from > band) continue;
    const e = eff[def.key]!;
    e.enabled = true;
    const { raw, sign } = character(seed, i);

    def.params.forEach((p, pi) => {
      if (p.type === "select") {
        // Chosen from the options of the level it arrived in, and kept.
        const allowed = T.OPTIONS[def.key]?.[p.key]?.[from];
        if (allowed?.length) e.params[p.key] = allowed[Math.floor((raw[pi]! * allowed.length) / TWO32)]!;
        return;
      }
      const ranges = T.RANGES[def.key]?.[p.key];
      if (!ranges?.some(Boolean)) return; // keeps its default, as in generateLevel

      // anchors[l] for every level from arrival to `top`
      const anchors: number[] = [];
      for (let l = from; l <= top; l++) {
        const r = ranges[l];
        const prev = l > from ? anchors[l - 1]! : (p.value as number);
        anchors[l] = r ? clampP(scale(raw[pi]!, r[0], r[1]), p) : prev;
        anchors[l] = damped(def.key, p, raw[pi]!, anchors[l]!, l as Level, sets[l]!);
      }

      let v: number;
      if (band < EXTREME) {
        const s = bandStart(band);
        v = lerp(anchors[band]!, anchors[band + 1]!, t - s, bandStart((band + 1) as Level) - s);
      } else {
        const k = Math.min(t - bandStart(EXTREME), T.EXTREME_SPAN);
        v = lerp(anchors[EXTREME]!, intenseEnd(ranges, anchors[EXTREME]!), k, T.EXTREME_SPAN, true);
      }
      v = clampP(v, p);
      // Channel Shift ranges are magnitudes; each offset keeps one direction.
      if (sign.length) v = v * sign[pi]!;
      e.params[p.key] = v;
    });

    if (from === EXTREME && (OLD_AT_EXTREME as readonly string[]).includes(def.key)) e.params.look = 0;

    /* What the holder moved, on top of all of it. */
    const moved = edit?.moved?.[def.key];
    if (moved) def.params.forEach((p) => {
      const n = asNumber(p, e.params[p.key]!) + (moved[p.key] ?? 0);
      e.params[p.key] = p.type === "select"
        ? p.options![Math.min(p.options!.length - 1, Math.max(0, n))]!
        : clampP(n, p);
    });
  }
  return eff;
}

/** One level's anchor after the dampers that level's frame triggers, in
 *  generateLevel's order: soft pairs (7), shape damp (8), pair caps (9). */
function damped(key: string, p: ParamDef, raw: number, v: number, level: Level, on: readonly string[]): number {
  if (p.key === "seed") return v; // a seed picks a pattern, not a level
  const has = (k: string) => on.includes(k);
  const floor = T.RANGES[key]?.[p.key]?.[level]?.[0] ?? p.min ?? 0;
  const damp = (pct: number) => clampP(roundHalfUp(floor * 100 + (v - floor) * pct, 100), p);

  for (const { a, b, levels, intensity } of T.SOFT_PAIRS) {
    if (intensity >= 100 || !appliesAt(levels, level) || !has(a) || !has(b)) continue;
    if (key === a || key === b) v = damp(intensity);
  }

  const shapeCap = T.SHAPE_CAP[level] ?? 0;
  const pct = T.SHAPE_DAMP[level] ?? 0;
  if (pct > 0 && pct < 100 && shapeCap > 0 && breaks(key) && on.filter(breaks).length >= shapeCap) v = damp(pct);

  for (const c of T.PAIR_CAPS) {
    if (c.key !== key || c.param !== p.key || !appliesAt(c.levels, level) || !has(c.a) || !has(c.b)) continue;
    // With a window the value takes the same place inside it its character
    // gives it everywhere else; without one it is only held down.
    v = c.min !== undefined ? clampP(scale(raw, c.min, c.max), p) : Math.min(v, c.max);
  }
  return v;
}

/** Where a value heads once it is past the last band: the end of its Extreme
 *  range that the workbook's arc points at. An arc that widens both ways
 *  (Channel Corruption: [-5, 9] at Slight, [-45, 70] at Extreme) pushes a
 *  value outwards on whichever side it already leans; one that does not move
 *  (seeds, phase, speed) holds. */
function intenseEnd(ranges: readonly T.LevelRange[], v: number): number {
  const first = ranges.find(Boolean);
  const last = ranges[EXTREME];
  if (!first || !last) return v;
  if (last[0] < first[0] && last[1] > first[1]) return 2 * v < first[0] + first[1] ? last[0] : last[1];
  const was = first[0] + first[1];
  const now = last[0] + last[1];
  return now > was ? last[1] : now < was ? last[0] : v;
}
