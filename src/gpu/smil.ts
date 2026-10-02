/* SMIL timing, evaluated by hand.
 *
 * The SVG animates through <animate> and <animateTransform>, and the browser's
 * clock decides what each one shows. The GPU renderer has no such clock, so
 * these reproduce the parts of SMIL the layers use: a repeating interval with
 * a begin offset, linear / discrete / spline interpolation, and keyTimes.
 *
 * Durations and begins are rounded exactly as the markup rounds them, through
 * the same fx(), so both renderers loop on the same beat.
 */

import { fx } from "../svg/fmt.js";

/** A number as the SVG writes it, with `d` decimals. */
export const asWritten = (v: number, d = 2): number => Number(fx(v, d));

/** Where a repeating animation is in its cycle at time t, 0..1, or null
 *  before it begins — when SMIL shows the attribute's base value. */
export function cycle(t: number, dur: number, begin = 0): number | null {
  if (t < begin || !(dur > 0)) return null;
  const x = (t - begin) / dur;
  return x - Math.floor(x);
}

function segment(p: number, n: number, keyTimes?: readonly number[]): [number, number] {
  if (keyTimes && keyTimes.length === n) {
    for (let i = 0; i < n - 1; i++) {
      const a = keyTimes[i]!, b = keyTimes[i + 1]!;
      if (p < b || i === n - 2) return [i, b > a ? Math.min(1, Math.max(0, (p - a) / (b - a))) : 1];
    }
  }
  const x = p * (n - 1);
  const i = Math.min(n - 2, Math.floor(x));
  return [i, x - i];
}

/** calcMode="linear" over `values`. */
export function linear(p: number, values: readonly number[], keyTimes?: readonly number[]): number {
  if (values.length === 1) return values[0]!;
  const [i, f] = segment(p, values.length, keyTimes);
  return values[i]! + (values[i + 1]! - values[i]!) * f;
}

/** calcMode="discrete": each value holds for its own interval. */
export function discrete<T>(p: number, values: readonly T[], keyTimes?: readonly number[]): T {
  const n = values.length;
  if (keyTimes && keyTimes.length === n) {
    let i = 0;
    while (i + 1 < n && p >= keyTimes[i + 1]!) i++;
    return values[i]!;
  }
  return values[Math.min(n - 1, Math.floor(p * n))]!;
}

/** keySplines easing for one segment: the cubic Bezier (0,0) (x1,y1) (x2,y2)
 *  (1,1), solved for x = p. */
export function spline(p: number, x1: number, y1: number, x2: number, y2: number): number {
  const bx = (t: number) => 3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t;
  const by = (t: number) => 3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2;
    if (bx(m) < p) lo = m; else hi = m;
  }
  return by((lo + hi) / 2);
}
