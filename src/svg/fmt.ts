/* Every number and every string that reaches the SVG goes through here.
 *
 * This is the second half of the determinism contract (the first is core/rng).
 * Two implementations that agree on which effects are on and what their
 * parameters are can still emit different bytes, and the usual cause is number
 * formatting: a trailing zero, a "-0", or a rounding tie resolved differently.
 * Centralising it means the Solidity port has one small surface to mirror
 * instead of 1,057 lines of inline `.toFixed()` calls.
 *
 * The original used `.toFixed(n)`, which is not portable. toFixed rounds the
 * binary double, so (0.615).toFixed(2) is "0.61" — the stored double is
 * slightly below 0.615. Solidity, working in exact fixed-point, would produce
 * "0.62". So this module rounds half away from zero on the scaled integer,
 * which is exactly reproducible on both sides.
 *
 * Output therefore differs slightly from patina-glitch-tool's bytes in the last
 * decimal place. That is intended: the artwork is defined by the parameters
 * (which do match the original exactly — see test/fixtures), and what has to be
 * byte-identical is TypeScript against Solidity, not against the old tool.
 */

const POW10 = [1, 10, 100, 1000, 10000, 100000, 1000000];

/** Round half away from zero: 0.5 -> 1, -0.5 -> -1. Solidity mirrors this with
 *  (2*|n| + d) / (2*d) on the magnitude and the sign reapplied. */
function roundHalf(v: number): number {
  return v < 0 ? -Math.floor(-v + 0.5) : Math.floor(v + 0.5);
}

/**
 * Fixed-decimal string with trailing zeros and a lone "-0" removed.
 *
 * Trimming matters for size as much as for equality: an SVG carrying a few
 * thousand coordinates pays real bytes for "12.00" over "12", and the on-chain
 * bundle is under a hard ceiling.
 */
export function fx(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return "0";
  const p = POW10[decimals] ?? 10 ** decimals;
  const n = roundHalf(value * p);
  if (n === 0) return "0";

  const neg = n < 0;
  const abs = Math.abs(n);
  const whole = Math.floor(abs / p);
  let frac = String(abs % p).padStart(decimals, "0");
  while (frac.endsWith("0")) frac = frac.slice(0, -1);

  return (neg ? "-" : "") + whole + (frac ? "." + frac : "");
}

/**
 * num / den to `decimals` places, rounded half away from zero on the exact
 * integer ratio. Mirrors PatinaFmt.fxDiv. Use it wherever a value is a fraction of
 * integers: fx(29 * 0.035) rounds the double 1.01499..., not 1.015, and
 * comes out a hundredth under what the contract writes.
 */
export function fxDiv(num: number, den: number, decimals = 2): string {
  const p = POW10[decimals] ?? 10 ** decimals;
  const s = num * p;
  const h = Math.trunc(den / 2);
  const q = s >= 0 ? Math.trunc((s + h) / den) : Math.trunc((s - h) / den);
  return fx(q / p, decimals);
}

/** Integer emit. Rounds rather than truncating, so callers never have to. */
export function ix(value: number): string {
  const n = roundHalf(value);
  return n === 0 ? "0" : String(n);
}

/** Percentage 0-100 as a 0-1 ratio, two decimals. */
export const pct = (value: number): string => fx(value / 100, 2);

/** Clamp helper, used constantly when mapping a slider onto a filter range. */
export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

/* ── XML ─────────────────────────────────────────────────────────────────── */

/* The original escaped inconsistently — one local helper handled only & and <,
 * another added >, and attribute values were never escaped at all. That was
 * safe only because every interpolation happened to be a number or a fixed
 * enum. Rather than rely on that holding, text and attributes now go through
 * these, and everything else is emitted from numbers via fx/ix. */

const TEXT_ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
const ATTR_ESC: Record<string, string> = { ...TEXT_ESC, '"': "&quot;", "'": "&apos;" };

/** Escape for element content. */
export const esc = (s: string): string => s.replace(/[&<>]/g, (c) => TEXT_ESC[c]!);

/** Escape for a double-quoted attribute value. */
export const escAttr = (s: string): string => s.replace(/[&<>"']/g, (c) => ATTR_ESC[c]!);

/* ── colour ──────────────────────────────────────────────────────────────── */

/** `rgb(r,g,b)` with channels clamped to bytes. Shorter than hex for small
 *  values and matches what the original emitted. */
export const rgb = (r: number, g: number, b: number): string =>
  `rgb(${clamp(roundHalf(r), 0, 255)},${clamp(roundHalf(g), 0, 255)},${clamp(roundHalf(b), 0, 255)})`;

/* ── SMIL ────────────────────────────────────────────────────────────────── */

/** Join animation values, each formatted identically. */
export const vals = (values: readonly number[], decimals = 2): string =>
  values.map((v) => fx(v, decimals)).join(";");

/** Evenly spaced keyTimes for `n` frames: "0;0.25;0.5;0.75". */
export const keyTimes = (n: number, decimals = 3): string =>
  Array.from({ length: n }, (_, i) => fx(i / n, decimals)).join(";");
