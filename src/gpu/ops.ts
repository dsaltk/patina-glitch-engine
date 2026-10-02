/* Operations every effect reaches for: blur, compositing, and the coverage
 * helpers that give a clip edge its antialiasing.
 */

import { type Engine, WORK_FORMAT } from "./engine.js";

/** WGSL helpers for clip geometry, in user units, antialiased over one
 *  device pixel. Include in a pass's `code` when it needs them. */
export const COVERAGE = /* wgsl */ `
/* How much of this device pixel lies inside the rect r = (x, y, w, h). */
fn rectCov(u: vec2f, r: vec4f) -> f32 {
  let h = 0.5 / F.k;
  let lo = max(u - h, r.xy);
  let hi = min(u + h, r.xy + r.zw);
  let d = max(hi - lo, vec2f(0.0)) / (2.0 * h);
  return d.x * d.y;
}
/* Rounded rect r with corner radius rx. */
fn rrectCov(u: vec2f, r: vec4f, rx: f32) -> f32 {
  let c = r.xy + r.zw * 0.5;
  let rad = min(rx, min(r.z, r.w) * 0.5);
  let q = abs(u - c) - (r.zw * 0.5 - rad);
  let d = length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - rad;
  return clamp(0.5 - d * F.k, 0.0, 1.0);
}
/* 1D coverage of a periodic bar [0, w) repeating every p, over the pixel
   centred at x: the exact box-filtered pattern, so dashes and scan lines
   neither alias nor shimmer at any scale. */
fn barIntegral(x: f32, p: f32, w: f32) -> f32 {
  let n = floor(x / p);
  return n * w + min(x - n * p, w);
}
fn barCov(x: f32, p: f32, w: f32) -> f32 {
  let h = 0.5 / F.k;
  return clamp((barIntegral(x + h, p, w) - barIntegral(x - h, p, w)) / (2.0 * h), 0.0, 1.0);
}
`;

/** One-dimensional Gaussian over texels of the target's own size, with
 *  transparent outside — what feGaussianBlur sees past the filter region. */
const BLUR1D = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let dir = vec2i(i32(U[0].x), i32(U[0].y));
  let sigma = U[0].z;
  let taps = i32(U[0].w);
  let sz = vec2i(textureDimensions(t0));
  let p = vec2i(i.pos.xy);
  var acc = vec4f(0.0);
  var wsum = 0.0;
  for (var n = -taps; n <= taps; n++) {
    let q = p + dir * n;
    let w = exp(-0.5 * f32(n * n) / (sigma * sigma));
    wsum += w;
    if (q.x >= 0 && q.y >= 0 && q.x < sz.x && q.y < sz.y) {
      acc += textureLoad(t0, q, 0) * w;
    }
  }
  return acc / wsum;
}`;

/** One box pass of the SVG spec's Gaussian approximation: the mean over a
 *  window `width` pixels wide, centred `shift` pixels off this one. */
const BOX1D = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let dir = U[0].xy;
  let width = U[0].z;
  let shift = U[0].w;
  let sz = vec2f(textureDimensions(t0));
  let n = i32(ceil(width));
  var acc = vec4f(0.0);
  for (var j = 0; j < n; j++) {
    let o = shift - width * 0.5 + (f32(j) + 0.5) * width / f32(n);
    let q = i.pos.xy + dir * o;
    if (q.x >= 0.0 && q.y >= 0.0 && q.x <= sz.x && q.y <= sz.y) {
      acc += textureSampleLevel(t0, sL, q / sz, 0.0);
    }
  }
  return acc / f32(n);
}`;

/** Box average onto a smaller target, before a wide blur. */
const DOWN = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let d = vec2i(i32(U[0].x), i32(U[0].y));
  let sz = vec2i(textureDimensions(t0));
  let o = vec2i(i.pos.xy) * d;
  var acc = vec4f(0.0);
  for (var y = 0; y < d.y; y++) {
    for (var x = 0; x < d.x; x++) {
      let q = o + vec2i(x, y);
      if (q.x < sz.x && q.y < sz.y) { acc += textureLoad(t0, q, 0); }
    }
  }
  return acc / f32(d.x * d.y);
}`;

/** The box width the SVG spec — and Chromium — uses for stdDeviation s:
 *  d = floor(s * 3 * sqrt(2 * pi) / 4 + 0.5). Below 2 the blur is a no-op,
 *  which is why a stdDeviation of 0.6 leaves a line crisp in the canonical
 *  render, and must here too. Measured, not assumed: Chromium blurs a 1px
 *  line not at all at 0.3-0.6, then [1 3 4 3 1]/12 from 0.8 to 1.2. */
export const boxWidth = (s: number): number => Math.floor(s * 3 * Math.sqrt(2 * Math.PI) / 4 + 0.5);

/** Box widths up to this run as the spec's three boxes; wider ones as a true
 *  Gaussian, which they are indistinguishable from by then. */
const BOX_MAX = 6;

/** feGaussianBlur with stdDeviation (sx, sy) in user units, as Chromium
 *  renders it at the size it was tuned: three box blurs of width d, and
 *  nothing at all when d < 2. Returns a texture the caller owns — possibly
 *  smaller than the frame, since wide blurs run on a box-downsampled copy.
 *  Sample it with `at()`, which is resolution-free. */
export function blur(e: Engine, src: GPUTexture, sx: number, sy: number): GPUTexture {
  const unit = (axis: number) => e.k * (axis === 0 ? src.width / e.W : src.height / e.H);
  let cur = src;
  let owned = false;
  const swap = (out: GPUTexture) => {
    if (owned) e.release(cur);
    cur = out;
    owned = true;
  };

  /* Narrow axes: the spec's three boxes, in user units. Even widths take two
     boxes offset half a unit either way and a third one wider. */
  const gauss: [number, number] = [0, 0];
  [sx, sy].forEach((s, axis) => {
    const d = boxWidth(s);
    if (d < 2) return;
    if (d > BOX_MAX) { gauss[axis] = s; return; }
    const px = unit(axis);
    const dir = axis === 0 ? [1, 0] : [0, 1];
    const passes: [number, number][] = d % 2
      ? [[d, 0], [d, 0], [d, 0]]
      : [[d, -0.5], [d, 0.5], [d + 1, 0]];
    for (const [w, off] of passes) {
      const out = e.take(WORK_FORMAT, cur.width, cur.height);
      e.run({ key: "box1d", code: BOX1D, textures: [cur], uniforms: [dir[0]!, dir[1]!, w * px, off * px], target: out });
      swap(out);
    }
  });

  /* Wide axes: a Gaussian, on a box-downsampled copy when it is wide in
     pixels. */
  if (gauss[0] || gauss[1]) {
    const px = gauss[0] * unit(0), py = gauss[1] * unit(1);
    const factor = (v: number) => (v > 6 ? Math.min(32, 2 ** Math.floor(Math.log2(v / 3))) : 1);
    const fx = factor(px), fy = factor(py);
    if (fx > 1 || fy > 1) {
      const small = e.take(WORK_FORMAT, Math.ceil(cur.width / fx), Math.ceil(cur.height / fy));
      e.run({ key: "down", code: DOWN, textures: [cur], uniforms: [fx, fy], target: small });
      swap(small);
    }
    const pass = (dirX: number, dirY: number, sigma: number) => {
      if (sigma < 0.2) return;
      const out = e.take(WORK_FORMAT, cur.width, cur.height);
      e.run({ key: "blur1d", code: BLUR1D, textures: [cur], uniforms: [dirX, dirY, sigma, Math.ceil(sigma * 3)], target: out });
      swap(out);
    };
    pass(1, 0, px / fx);
    pass(0, 1, py / fy);
  }

  if (!owned) {
    const out = e.take(WORK_FORMAT, src.width, src.height);
    e.copy(src, out);
    cur = out;
  }
  return cur;
}

export type BlendMode = "over" | "screen" | "multiply" | "overlay";

const COMPOSITE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let b = textureLoad(t0, vec2i(i.pos.xy), 0);
  let s = at(t1, u) * U[0].y;
  let m = i32(U[0].x);
  if (m == 1) { return sat4(screenP(b, s)); }
  if (m == 2) { return sat4(multiplyP(b, s)); }
  if (m == 3) { return sat4(overlayP(b, s)); }
  return overP(b, s);
}`;

const MODES: Record<BlendMode, number> = { over: 0, screen: 1, multiply: 2, overlay: 3 };

/** `out` = `base` with `layer` blended on top at `opacity`. */
export function composite(e: Engine, base: GPUTexture, layer: GPUTexture, mode: BlendMode, opacity: number, out: GPUTexture): void {
  e.run({ key: "composite", code: COMPOSITE, textures: [base, layer], uniforms: [MODES[mode], opacity], target: out });
}

