/**
 * Fixed-decimal string with trailing zeros and a lone "-0" removed.
 *
 * Trimming matters for size as much as for equality: an SVG carrying a few
 * thousand coordinates pays real bytes for "12.00" over "12", and the on-chain
 * bundle is under a hard ceiling.
 */
export declare function fx(value: number, decimals?: number): string;
/**
 * num / den to `decimals` places, rounded half away from zero on the exact
 * integer ratio. Mirrors PatinaFmt.fxDiv. Use it wherever a value is a fraction of
 * integers: fx(29 * 0.035) rounds the double 1.01499..., not 1.015, and
 * comes out a hundredth under what the contract writes.
 */
export declare function fxDiv(num: number, den: number, decimals?: number): string;
/** Integer emit. Rounds rather than truncating, so callers never have to. */
export declare function ix(value: number): string;
/** Percentage 0-100 as a 0-1 ratio, two decimals. */
export declare const pct: (value: number) => string;
/** Clamp helper, used constantly when mapping a slider onto a filter range. */
export declare const clamp: (v: number, lo: number, hi: number) => number;
/** Escape for element content. */
export declare const esc: (s: string) => string;
/** Escape for a double-quoted attribute value. */
export declare const escAttr: (s: string) => string;
/** `rgb(r,g,b)` with channels clamped to bytes. Shorter than hex for small
 *  values and matches what the original emitted. */
export declare const rgb: (r: number, g: number, b: number) => string;
/** Join animation values, each formatted identically. */
export declare const vals: (values: readonly number[], decimals?: number) => string;
/** Evenly spaced keyTimes for `n` frames: "0;0.25;0.5;0.75". */
export declare const keyTimes: (n: number, decimals?: number) => string;
//# sourceMappingURL=fmt.d.ts.map