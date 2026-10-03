/* The studio toolkit: what the high-quality paints share.
 *
 * The SVG renderer is limited to what filter primitives can say, and the
 * first GPU paints reproduced those primitives one for one: feTurbulence's
 * lattice noise, three-box blurs, screen blends in sRGB. That made the GPU
 * match the SVG, and look exactly as flat as it. The paints built on this
 * file keep every decision the plans make (which effects, where every band,
 * block, drip and tile falls) and draw them the way a film-post or
 * motion-design pipeline would:
 *
 *   light is added in LINEAR light, then encoded, so a glow brightens
 *   instead of washing to grey;
 *
 *   noise is smooth gradient noise that moves continuously in time (3D
 *   simplex, curl), not a fixed lattice table re-seeded per frame;
 *
 *   wide blurs are a mip pyramid (Jimenez's 13-tap down, tent up), so a
 *   glow has the long soft tail of a real lens instead of one Gaussian;
 *
 *   grain and dither are hashed per device pixel and per frame, so they
 *   never band and never pattern.
 */

import { type Engine, WORK_FORMAT } from "./engine.js";

/** WGSL helpers. Include in a pass's `code` when it needs them. */
export const HQ = /* wgsl */ `
/* sRGB <-> linear, the exact curves. */
fn lin3(c: vec3f) -> vec3f {
  let lo = c / 12.92;
  let hi = pow(max((c + 0.055) / 1.055, vec3f(0.0)), vec3f(2.4));
  return select(hi, lo, c <= vec3f(0.04045));
}
fn enc3(c: vec3f) -> vec3f {
  let lo = c * 12.92;
  let hi = 1.055 * pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.4)) - 0.055;
  return select(hi, lo, c <= vec3f(0.0031308));
}
/* A premultiplied sRGB texel to linear premultiplied, and back. */
fn toLin(c: vec4f) -> vec4f { let u = unpremul(c); return vec4f(lin3(u.rgb) * c.a, c.a); }
fn toEnc(c: vec4f) -> vec4f { if (c.a <= 0.0) { return vec4f(0.0); } return vec4f(enc3(c.rgb / c.a) * c.a, c.a); }
fn lumL(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

/* Integer hashes (PCG): stable on every GPU, unlike fract(sin()). */
fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn pcg3(v: vec3u) -> vec3u {
  var q = v * 1664525u + 1013904223u;
  q.x += q.y * q.z; q.y += q.z * q.x; q.z += q.x * q.y;
  q ^= q >> vec3u(16u);
  q.x += q.y * q.z; q.y += q.z * q.x; q.z += q.x * q.y;
  return q;
}
fn h11(n: f32) -> f32 { return f32(pcg(u32(i32(floor(n)) + 0x40000000))) / 4294967295.0; }
fn h21(p: vec2f) -> f32 {
  let q = vec2u(vec2i(floor(p)) + 0x40000000);
  return f32(pcg(q.x ^ pcg(q.y))) / 4294967295.0;
}
fn h22(p: vec2f) -> vec2f {
  let q = pcg3(vec3u(vec3i(vec2i(floor(p)), 7) + 0x40000000));
  return vec2f(q.xy) / 4294967295.0;
}
fn h33(p: vec3f) -> vec3f {
  return vec3f(pcg3(vec3u(vec3i(floor(p)) + 0x40000000))) / 4294967295.0;
}

/* Interleaved gradient noise (Jimenez): the cheapest dither that does not
   read as a pattern. Offset per frame by a golden-ratio step. */
fn ign(p: vec2f, frame: f32) -> f32 {
  let q = p + 5.588238 * frame;
  return fract(52.9829189 * fract(dot(q, vec2f(0.06711056, 0.00583715))));
}

/* 3D simplex noise (Gustavson / McEwan), range about [-1, 1]. The third
   axis is time: a field that evolves without ever restarting. */
fn mod289_3(x: vec3f) -> vec3f { return x - floor(x * (1.0 / 289.0)) * 289.0; }
fn mod289_4(x: vec4f) -> vec4f { return x - floor(x * (1.0 / 289.0)) * 289.0; }
fn perm4(x: vec4f) -> vec4f { return mod289_4(((x * 34.0) + 10.0) * x); }
fn snoise(v: vec3f) -> f32 {
  let C = vec2f(1.0 / 6.0, 1.0 / 3.0);
  var i = floor(v + dot(v, vec3f(C.y)));
  let x0 = v - i + dot(i, vec3f(C.x));
  let g = step(x0.yzx, x0.xyz);
  let l = 1.0 - g;
  let i1 = min(g.xyz, l.zxy);
  let i2 = max(g.xyz, l.zxy);
  let x1 = x0 - i1 + C.x;
  let x2 = x0 - i2 + C.y;
  let x3 = x0 - 0.5;
  i = mod289_3(i);
  let p = perm4(perm4(perm4(i.z + vec4f(0.0, i1.z, i2.z, 1.0)) + i.y + vec4f(0.0, i1.y, i2.y, 1.0)) + i.x + vec4f(0.0, i1.x, i2.x, 1.0));
  let ns = vec3f(2.0 / 7.0, -0.92857142857, 0.14285714285);
  let j = p - 49.0 * floor(p * ns.z * ns.z);
  let x_ = floor(j * ns.z);
  let y_ = floor(j - 7.0 * x_);
  let x = x_ * ns.x + ns.y;
  let y = y_ * ns.x + ns.y;
  let h = 1.0 - abs(x) - abs(y);
  let b0 = vec4f(x.xy, y.xy);
  let b1 = vec4f(x.zw, y.zw);
  let s0 = floor(b0) * 2.0 + 1.0;
  let s1 = floor(b1) * 2.0 + 1.0;
  let sh = -step(h, vec4f(0.0));
  let a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  let a1 = b1.xzyw + s1.xzyw * sh.zzww;
  var p0 = vec3f(a0.xy, h.x);
  var p1 = vec3f(a0.zw, h.y);
  var p2 = vec3f(a1.xy, h.z);
  var p3 = vec3f(a1.zw, h.w);
  let nrm = 1.79284291400159 - 0.85373472095314 * vec4f(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3));
  p0 *= nrm.x; p1 *= nrm.y; p2 *= nrm.z; p3 *= nrm.w;
  var m = max(0.5 - vec4f(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), vec4f(0.0));
  m = m * m;
  return 105.0 * dot(m * m, vec4f(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
/* Fractal sum, octaves rotated against each other so the lattice never
   lines up into visible grain. */
fn fbm3(p: vec3f, oct: i32) -> f32 {
  var v = 0.0;
  var a = 0.5;
  var q = p;
  for (var o = 0; o < oct; o++) {
    v += a * snoise(q);
    q = vec3f(q.x * 1.6 - q.y * 1.2, q.x * 1.2 + q.y * 1.6, q.z * 1.7 + 3.1);
    a *= 0.5;
  }
  return v;
}
/* Divergence-free flow: the curl of a scalar potential, by central
   differences. Advecting along it swirls without sources or sinks, which
   is what makes a liquid read as liquid. */
fn curl2(p: vec2f, z: f32) -> vec2f {
  let e = 0.08;
  let a = snoise(vec3f(p + vec2f(0.0, e), z));
  let b = snoise(vec3f(p - vec2f(0.0, e), z));
  let c = snoise(vec3f(p + vec2f(e, 0.0), z));
  let d = snoise(vec3f(p - vec2f(e, 0.0), z));
  return vec2f(a - b, -(c - d)) / (2.0 * e);
}

/* Bicubic (Catmull-Rom, 5 taps) sample of a frame-sized texture at user
   coordinates: what an upscaled intermediate is read with so it does not
   go soft. */
fn atC(t: texture_2d<f32>, u: vec2f) -> vec4f {
  if (!inside(u)) { return vec4f(0.0); }
  let sz = vec2f(textureDimensions(t));
  let p = u / F.user * sz;
  let tc = floor(p - 0.5) + 0.5;
  let f = p - tc;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let o12 = w2 / w12;
  let t0p = (tc - 1.0) / sz;
  let t3p = (tc + 2.0) / sz;
  let t12 = (tc + o12) / sz;
  var r = textureSampleLevel(t, sL, vec2f(t12.x, t0p.y), 0.0) * w12.x * w0.y;
  r += textureSampleLevel(t, sL, vec2f(t0p.x, t12.y), 0.0) * w0.x * w12.y;
  r += textureSampleLevel(t, sL, t12, 0.0) * w12.x * w12.y;
  r += textureSampleLevel(t, sL, vec2f(t3p.x, t12.y), 0.0) * w3.x * w12.y;
  r += textureSampleLevel(t, sL, vec2f(t12.x, t3p.y), 0.0) * w12.x * w3.y;
  let w = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(r / w, vec4f(0.0));
}
`;

/* Jimenez's 13-tap downsample (Next Generation Post Processing in Call of
   Duty: Advanced Warfare, 2014): a 4x4 box filter built from five
   overlapping 2x2 boxes, which is what keeps a bright pixel from shimmering
   as it crosses texel boundaries. The first level optionally prefilters:
   soft-knee threshold, so only light above it blooms. Works in whatever
   space the input is in; the bloom callers feed it linear light. */
const DOWN13 = HQ + /* wgsl */ `
fn kar(c: vec4f) -> f32 { return 1.0 / (1.0 + max(c.r, max(c.g, c.b))); }
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let osz = vec2f(f32(U[1].z), f32(U[1].w));
  let sz = vec2f(textureDimensions(t0));
  let c = i.pos.xy / osz * sz;
  let a = textureSampleLevel(t0, sL, (c + vec2f(-2.0, -2.0)) / sz, 0.0);
  let b = textureSampleLevel(t0, sL, (c + vec2f(0.0, -2.0)) / sz, 0.0);
  let cc = textureSampleLevel(t0, sL, (c + vec2f(2.0, -2.0)) / sz, 0.0);
  let d = textureSampleLevel(t0, sL, (c + vec2f(-2.0, 0.0)) / sz, 0.0);
  let e = textureSampleLevel(t0, sL, c / sz, 0.0);
  let f = textureSampleLevel(t0, sL, (c + vec2f(2.0, 0.0)) / sz, 0.0);
  let g = textureSampleLevel(t0, sL, (c + vec2f(-2.0, 2.0)) / sz, 0.0);
  let h = textureSampleLevel(t0, sL, (c + vec2f(0.0, 2.0)) / sz, 0.0);
  let ii = textureSampleLevel(t0, sL, (c + vec2f(2.0, 2.0)) / sz, 0.0);
  let j = textureSampleLevel(t0, sL, (c + vec2f(-1.0, -1.0)) / sz, 0.0);
  let k = textureSampleLevel(t0, sL, (c + vec2f(1.0, -1.0)) / sz, 0.0);
  let l = textureSampleLevel(t0, sL, (c + vec2f(-1.0, 1.0)) / sz, 0.0);
  let m = textureSampleLevel(t0, sL, (c + vec2f(1.0, 1.0)) / sz, 0.0);
  if (U[0].w > 0.5) {
    /* First level: Karis-average the five boxes so a single fierce texel
       cannot flicker into a firefly, then the soft-knee threshold. */
    let g0 = (j + k + l + m) * 0.25;
    let g1 = (a + b + d + e) * 0.25;
    let g2 = (b + cc + e + f) * 0.25;
    let g3 = (d + e + g + h) * 0.25;
    let g4 = (e + f + h + ii) * 0.25;
    let w0 = kar(g0) * 0.5; let w1 = kar(g1) * 0.125; let w2 = kar(g2) * 0.125;
    let w3 = kar(g3) * 0.125; let w4 = kar(g4) * 0.125;
    var o = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
    let th = U[0].x;
    let knee = max(U[0].y, 1e-4);
    let br = lumL(o.rgb);
    var rq = clamp(br - th + knee, 0.0, 2.0 * knee);
    rq = rq * rq / (4.0 * knee);
    let w = max(rq, br - th) / max(br, 1e-4);
    return vec4f(o.rgb * w, o.a * w);
  }
  var o = e * 0.125;
  o += (a + cc + g + ii) * 0.03125;
  o += (b + d + f + h) * 0.0625;
  o += (j + k + l + m) * 0.125;
  return o;
}`;

/* 3x3 tent upsample, added onto the next finer level. */
const UP9 = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let osz = vec2f(textureDimensions(t1));
  let sz = vec2f(textureDimensions(t0));
  let uv = i.pos.xy / osz;
  let r = U[0].x / sz;
  var o = textureSampleLevel(t0, sL, uv + vec2f(-r.x, -r.y), 0.0);
  o += textureSampleLevel(t0, sL, uv + vec2f(0.0, -r.y), 0.0) * 2.0;
  o += textureSampleLevel(t0, sL, uv + vec2f(r.x, -r.y), 0.0);
  o += textureSampleLevel(t0, sL, uv + vec2f(-r.x, 0.0), 0.0) * 2.0;
  o += textureSampleLevel(t0, sL, uv, 0.0) * 4.0;
  o += textureSampleLevel(t0, sL, uv + vec2f(r.x, 0.0), 0.0) * 2.0;
  o += textureSampleLevel(t0, sL, uv + vec2f(-r.x, r.y), 0.0);
  o += textureSampleLevel(t0, sL, uv + vec2f(0.0, r.y), 0.0) * 2.0;
  o += textureSampleLevel(t0, sL, uv + vec2f(r.x, r.y), 0.0);
  o = o / 16.0;
  return textureLoad(t1, vec2i(i.pos.xy), 0) * U[0].y + o * U[0].z;
}`;

/** Copy a premultiplied sRGB texture into linear premultiplied, optionally
 *  expanding it to HDR: the artwork is display-referred, clamped at 1, and a
 *  bloom of a clamped image has no highlights to find, only a uniformly
 *  bright frame. The expansion leaves everything below mid-grey alone and
 *  lifts near-white up to `hdr` times, so whites become light sources and
 *  saturated mid-tones stay paint. */
const TO_LIN = HQ + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let c = toLin(textureLoad(t0, vec2i(i.pos.xy), 0));
  let l = lumL(c.rgb / max(c.a, 1e-4));
  let x = smoothstep(0.18, 1.0, l);
  return vec4f(c.rgb * (1.0 + (U[0].y - 1.0) * x * x), c.a) * U[0].x;
}`;

export function toLinear(e: Engine, src: GPUTexture, gain = 1, hdr = 1): GPUTexture {
  const out = e.take(WORK_FORMAT, src.width, src.height);
  e.run({ key: "toLin", code: TO_LIN, textures: [src], uniforms: [gain, hdr], target: out });
  return out;
}

export interface BloomOptions {
  /** Brightness the bloom starts at, in the input's units, and the width
   *  of the soft knee around it. */
  readonly threshold: number;
  readonly knee: number;
  /** Pyramid depth: each level halves. 5-7 gives a lens-like tail. */
  readonly levels: number;
  /** How much each coarser level adds back as it climbs: below 1 shortens
   *  the tail, above 1 lengthens it. */
  readonly spread: number;
}

/** A bloom pyramid of `src` (expected linear, premultiplied), returned at
 *  half the frame's resolution: sample it with `at()` or `atC()`. The
 *  caller releases it. */
export function bloom(e: Engine, src: GPUTexture, o: BloomOptions): GPUTexture {
  const mips: GPUTexture[] = [];
  let cur = src;
  let w = src.width, h = src.height;
  for (let l = 0; l < o.levels; l++) {
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
    if (w < 2 || h < 2) break;
    const out = e.take(WORK_FORMAT, w, h);
    e.run({ key: "down13", code: DOWN13, textures: [cur], target: out,
      uniforms: [o.threshold, o.knee, 0, l === 0 ? 1 : 0, 0, 0, w, h] });
    mips.push(out);
    cur = out;
  }
  /* Climb back up: each level gets the tent-filtered level beneath it. */
  for (let l = mips.length - 1; l > 0; l--) {
    const fine = mips[l - 1]!;
    const out = e.take(WORK_FORMAT, fine.width, fine.height);
    e.run({ key: "up9", code: UP9, textures: [mips[l]!, fine], target: out, uniforms: [1, 1, o.spread] });
    e.release(mips[l]);
    e.release(fine);
    mips[l - 1] = out;
  }
  return mips[0]!;
}
