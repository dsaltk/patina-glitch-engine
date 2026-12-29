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
export declare function mulberry32(seed: number): Rng;
/** Token seed from an id. Knuth's multiplicative hash, uint32. */
export declare function tokenSeed(id: number): number;
/** Seed for a specific point in a token's history.
 *
 * The re-roll model (generateLevel per transfer, no longer on chain) draws a
 * fresh stream per transfer; the progressive model (progress.ts) uses the same
 * function with salted counts for its per-band and per-effect streams. Either
 * way the stream must stay reproducible from on-chain state alone. Both operands
 * are mixed rather than concatenated so that token 2 at transfer 1 and token 1
 * at transfer 2 do not collide. */
export declare function transferSeed(seed: number, transfers: number): number;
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
export declare function rr(rng: Rng, min: number, max: number): number;
/** Index into an array of `len`. One draw. Mirrors `Math.floor(Math.random() * len)`. */
export declare function index(rng: Rng, len: number): number;
/** Uniform pick from a list. One draw. Repeats in the list act as weights. */
export declare function pick<T>(rng: Rng, list: readonly T[]): T | undefined;
/** True with probability `percent`/100. One draw.
 *
 * Mirrors `Math.random() * 100 < percent` without floats: the comparison
 * rand < percent/100 is r32/2^32 < percent/100, i.e. r32 * 100 < percent * 2^32.
 * Both sides peak near 4.3e11 — exact as doubles, and uint64 in Solidity. */
export declare function roll(rng: Rng, percent: number): boolean;
/** Floor division. JS `/` yields a float and Solidity `/` truncates toward
 *  zero; neither matches `Math.floor` for negative operands, so both sides use
 *  this instead. floorDiv(-7, 2) is -4, where truncation would give -3. */
export declare function floorDiv(a: number, b: number): number;
/** JS `Math.round` semantics: halves go toward +Infinity, so -2.5 rounds to -2
 *  and not -3. The original damp() relied on this, and colorChannel's ranges
 *  are negative, so getting it wrong is visible rather than theoretical.
 *  Expressed as scaled integers: round(num / den). */
export declare function roundHalfUp(num: number, den: number): number;
//# sourceMappingURL=rng.d.ts.map