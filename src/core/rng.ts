/* The determinism contract.
 *
 * Everything here has a Solidity twin that must produce identical values for
 * identical inputs, because the chain and the website render the same token
 * from the same recipe. That rules out floating point entirely: Solidity has
 * no doubles, so any operation whose result depends on IEEE-754 rounding
 * cannot be mirrored.
 *
 * The original in patina-glitch-tool used bare Math.random():
 *
 *     const rr = (min, max) => Math.floor(min + Math.random() * (max - min + 1));
 *
 * Each function below reproduces one of those call sites exactly while
 * consuming exactly one PRNG draw, so the sequence of decisions in
 * generateLevel is unchanged. Draw order IS the specification — inserting,
 * removing or reordering a draw changes every preset every token would render.
 */

const TWO32 = 4294967296;

export interface Rng {
  /** Raw 32-bit draw. Every other method is built from exactly one of these. */
  next(): number;
  /** Draws taken so far. Differential tests compare this across languages. */
  count(): number;
}

/** mulberry32, returning the raw uint32 rather than a float.
 *
 * Ported from patina-website/src/lib/corruption/seed.ts, which already used it for
 * the same reason. It is pure uint32 arithmetic — add, xor, shift, multiply —
 * so Solidity mirrors it with masked uint32 ops and no tricks. Dropping the
 * final `/ 4294967296` is the whole change; the float was the only part that
 * would not port. */
export function mulberry32(seed: number): Rng {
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

/** Token seed from an id. Knuth's multiplicative hash, uint32. */
export function tokenSeed(id: number): number {
  return Math.imul(id, 2654435761) >>> 0;
}

/** Seed for a specific point in a token's history.
 *
 * The re-roll model (generateLevel per transfer, no longer on chain) draws a
 * fresh stream per transfer; the progressive model (progress.ts) uses the same
 * function with salted counts for its per-band and per-effect streams. Either
 * way the stream must stay reproducible from on-chain state alone. Both operands
 * are mixed rather than concatenated so that token 2 at transfer 1 and token 1
 * at transfer 2 do not collide. */
export function transferSeed(seed: number, transfers: number): number {
  /* The seed is avalanched BEFORE transfers is folded in, and the two stages
     use unrelated constants. An earlier version xored the seed against
     imul(transfers + 1, 0x9e3779b9) in one step, which collided 52 times across
     400 tokens x 200 transfers — 0x9e3779b9 is one bit away from tokenSeed's
     own 0x9e3779b1 multiplier, so the two products cancelled along the
     id+1 / transfers-1 diagonal and distinct tokens decayed into identical
     artworks. Chance alone would predict under one collision at that scale. */
  let h = Math.imul(seed ^ 0x85ebca6b, 0xcc9e2d51) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  h = (h + Math.imul(transfers + 1, 0x1b873593)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

/** Integer in [min, max], both inclusive. One draw.
 *
 * Reproduces `Math.floor(min + Math.random() * span)` exactly: substituting
 * rand = r32 / 2^32 gives min + floor(r32 * span / 2^32). The product peaks
 * around 1.3e12 for the widest range in the schema (focus, 0-300), far inside
 * a double's exact integer range, so no BigInt is needed here and a uint64
 * suffices in Solidity.
 *
 * Note this is a scaled division, not a modulo. `min + r32 % span` would also
 * be integer-only but is a different value for the same state, and biased. */
export function rr(rng: Rng, min: number, max: number): number {
  const span = max - min + 1;
  if (span <= 0) return min;
  return min + Math.floor((rng.next() * span) / TWO32);
}

/** Index into an array of `len`. One draw. Mirrors `Math.floor(Math.random() * len)`. */
export function index(rng: Rng, len: number): number {
  return len <= 0 ? 0 : Math.floor((rng.next() * len) / TWO32);
}

/** Uniform pick from a list. One draw. Repeats in the list act as weights. */
export function pick<T>(rng: Rng, list: readonly T[]): T | undefined {
  return list.length ? list[index(rng, list.length)] : undefined;
}

/** True with probability `percent`/100. One draw.
 *
 * Mirrors `Math.random() * 100 < percent` without floats: the comparison
 * rand < percent/100 is r32/2^32 < percent/100, i.e. r32 * 100 < percent * 2^32.
 * Both sides peak near 4.3e11 — exact as doubles, and uint64 in Solidity. */
export function roll(rng: Rng, percent: number): boolean {
  return rng.next() * 100 < percent * TWO32;
}

/* ── integer helpers shared with the Solidity port ────────────────────────── */

/** Floor division. JS `/` yields a float and Solidity `/` truncates toward
 *  zero; neither matches `Math.floor` for negative operands, so both sides use
 *  this instead. floorDiv(-7, 2) is -4, where truncation would give -3. */
export function floorDiv(a: number, b: number): number {
  const q = Math.trunc(a / b);
  return q * b === a || (a >= 0) === (b > 0) ? q : q - 1;
}

/** JS `Math.round` semantics: halves go toward +Infinity, so -2.5 rounds to -2
 *  and not -3. The original damp() relied on this, and colorChannel's ranges
 *  are negative, so getting it wrong is visible rather than theoretical.
 *  Expressed as scaled integers: round(num / den). */
export function roundHalfUp(num: number, den: number): number {
  return floorDiv(num * 2 + den, den * 2);
}
