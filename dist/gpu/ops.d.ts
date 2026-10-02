import { type Engine } from "./engine.js";
/** WGSL helpers for clip geometry, in user units, antialiased over one
 *  device pixel. Include in a pass's `code` when it needs them. */
export declare const COVERAGE = "\n/* How much of this device pixel lies inside the rect r = (x, y, w, h). */\nfn rectCov(u: vec2f, r: vec4f) -> f32 {\n  let h = 0.5 / F.k;\n  let lo = max(u - h, r.xy);\n  let hi = min(u + h, r.xy + r.zw);\n  let d = max(hi - lo, vec2f(0.0)) / (2.0 * h);\n  return d.x * d.y;\n}\n/* Rounded rect r with corner radius rx. */\nfn rrectCov(u: vec2f, r: vec4f, rx: f32) -> f32 {\n  let c = r.xy + r.zw * 0.5;\n  let rad = min(rx, min(r.z, r.w) * 0.5);\n  let q = abs(u - c) - (r.zw * 0.5 - rad);\n  let d = length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - rad;\n  return clamp(0.5 - d * F.k, 0.0, 1.0);\n}\n/* 1D coverage of a periodic bar [0, w) repeating every p, over the pixel\n   centred at x: the exact box-filtered pattern, so dashes and scan lines\n   neither alias nor shimmer at any scale. */\nfn barIntegral(x: f32, p: f32, w: f32) -> f32 {\n  let n = floor(x / p);\n  return n * w + min(x - n * p, w);\n}\nfn barCov(x: f32, p: f32, w: f32) -> f32 {\n  let h = 0.5 / F.k;\n  return clamp((barIntegral(x + h, p, w) - barIntegral(x - h, p, w)) / (2.0 * h), 0.0, 1.0);\n}\n";
/** The box width the SVG spec (and Chromium) uses for stdDeviation s:
 *  d = floor(s * 3 * sqrt(2 * pi) / 4 + 0.5). Below 2 the blur is a no-op,
 *  which is why a stdDeviation of 0.6 leaves a line crisp in the canonical
 *  render, and must here too. Measured, not assumed: Chromium blurs a 1px
 *  line not at all at 0.3-0.6, then [1 3 4 3 1]/12 from 0.8 to 1.2. */
export declare const boxWidth: (s: number) => number;
/** feGaussianBlur with stdDeviation (sx, sy) in user units, as Chromium
 *  renders it at the size it was tuned: three box blurs of width d, and
 *  nothing at all when d < 2. Returns a texture the caller owns, possibly
 *  smaller than the frame, since wide blurs run on a box-downsampled copy.
 *  Sample it with `at()`, which is resolution-free. */
export declare function blur(e: Engine, src: GPUTexture, sx: number, sy: number): GPUTexture;
export type BlendMode = "over" | "screen" | "multiply" | "overlay";
/** `out` = `base` with `layer` blended on top at `opacity`. */
export declare function composite(e: Engine, base: GPUTexture, layer: GPUTexture, mode: BlendMode, opacity: number, out: GPUTexture): void;
/** A static noise field, baked once per size into an 8-bit texture, the
 *  precision feTurbulence outputs at anyway. `code` is a fragment shader
 *  returning the field's channels; it gets the noise tables. Layers whose
 *  turbulence never changes, or cycles through a few fixed seeds, sample
 *  these each frame instead of re-running the noise per pixel. */
export declare function bakeField(e: Engine, key: string, code: string, uniforms: number[]): GPUTexture;
/** The pixel's texel of a frame-sized field. */
export declare const FIELD = "\nfn fieldAt(t: texture_2d<f32>, pos: vec4f) -> vec4f { return textureLoad(t, vec2i(pos.xy), 0); }\n";
//# sourceMappingURL=ops.d.ts.map