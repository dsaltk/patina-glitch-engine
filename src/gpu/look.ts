/* The base picture: channel split, the treatment chain, the colour transfer.
 *
 * buildSVG folds these into #glitchMain (chain + colour) and #glitchLook
 * (split + chain + colour). Here they are passes over frame-sized textures,
 * in the same order, each the per-pixel form of the filter primitives that
 * layer emits:
 *
 *   Displacement Map, Pixel Distortion, Byte Bend, Slit Scan
 *
 * then Channel Corruption's slopes. Everything reads its plan, so a section,
 * a zone or a band is where the SVG puts it.
 *
 * Where the SVG builds a smooth function out of flood slabs and a blur — Slit
 * Scan's displacement curve, Byte Bend's shatter ramps — the shader evaluates
 * the blurred staircase exactly, as a sum of error functions, instead of
 * approximating the approximation.
 */

import type { Effects } from "../core/generate.js";
import {
  planDisplacementMap, planPixelDistortion, planByteBend, planSlitScan, bbRampLevel,
  splitOffsets, colourSlopes, SS_SLABS, SH_SLABS, type PlanContext,
} from "../svg/plans.js";
import { fx } from "../svg/fmt.js";
import type { Engine } from "./engine.js";
import type { NoiseBank } from "./turbulence.js";

/** The chain stages that are on, in compositing order. */
const CHAIN = ["displacementMap", "pixelDistortion", "byteBend", "slitScan"] as const;

const SPLIT = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let r = srcAt(t0, u - U[0].xy);
  let g = srcAt(t0, u);
  let b = srcAt(t0, u - U[0].zw);
  return vec4f(r.r, g.g, b.b, 1.0 - (1.0 - r.a) * (1.0 - g.a) * (1.0 - b.a));
}`;

const SOURCE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f { return srcAt(t0, user(i.pos)); }`;

const COLOUR = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let c = unpremul(textureLoad(t0, vec2i(i.pos.xy), 0));
  return premul(vec4f(sat3(c.rgb * U[0].xyz), c.a));
}`;

/* Displacement Map: the picture read Scale away on each axis is its own map.
   The colour matrices that isolate a channel also force alpha to 1, so a map
   read off the picture's edge is opaque black — a full negative pull — and
   the flood "neutral" beneath it never shows. That is what the SVG renders,
   so it is what this renders. */
const DISPLACE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let off = U[0].x;
  let amp = U[0].y;
  let mr = unpremul(at(t0, u + vec2f(off, 0.0))).r;
  let mg = unpremul(at(t0, u + vec2f(0.0, off))).g;
  let d = at(t0, u + amp * (vec2f(mr, mg) - 0.5));
  return overP(at(t0, u), d);
}`;

/* Pixel Distortion: two axis-aligned waves and a fine grain, all feTurbulence
   at fixed seeds, summed into one map. */
const DISTORT = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let fy = U[0].x;
  let fxq = U[0].y;
  let amp = U[0].z;
  let wx = turb(u32(U[1].x), u, vec2f(0.0, fy), 1, true).r;
  let wy = turb(u32(U[1].y), u, vec2f(fxq, 0.0), 1, true).g * 0.6 + 0.2;
  let gr = turb(u32(U[1].z), u, vec2f(0.5), 1, true);
  let m = vec2f(0.78 * wx + 0.22 * gr.r, 0.78 * wy + 0.22 * gr.g);
  let d = at(t0, u + amp * (m - 0.5));
  return overP(at(t0, u), d);
}`;

/* Byte Bend stage 1: sections, later band over earlier. Each section is
   (kind, y, h, a, b): shift (a = q, b = rot), swap (a = which), fold
   (a = teeth), smear (a = sx, b = len). Channel matrices act on
   unpremultiplied colour and the result is premultiplied by the alpha the
   matrix produced — so the "next pixel" half of a rotation, whose matrix
   writes alpha 0, contributes nothing, exactly as in the SVG. */
const BB1 = /* wgsl */ `
fn rotA(c: vec4f, r: i32) -> vec4f {
  if (r == 1) { return vec4f(c.g, c.b, c.a, 1.0); }
  if (r == 2) { return vec4f(c.b, c.a, 0.0, 1.0); }
  if (r == 3) { return vec4f(c.a, 0.0, 0.0, 1.0); }
  return vec4f(c.rgb, 1.0);
}
fn fold(v: f32, n: f32) -> f32 {
  let x = clamp(v, 0.0, 1.0) * n;
  let k = min(floor(x), n - 1.0);
  let a = select(1.0, 0.0, (i32(k) % 2) == 0);
  let b = 1.0 - a;
  return a + (b - a) * (x - k);
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  var c = at(t0, u);
  let n = i32(U[0].x);
  for (var s = 0; s < n; s++) {
    let p = U[1 + s * 2];
    let q = U[2 + s * 2];
    let y = p.y;
    let h = p.z;
    if (u.y < y || u.y >= y + h || u.x < 0.0 || u.x > F.user.x) { continue; }
    let kind = i32(p.x);
    var o = vec4f(0.0);
    if (kind == 0) {
      o = premul(sat4(rotA(unpremul(at(t0, u + vec2f(p.w, 0.0))), i32(q.x))));
    } else if (kind == 1) {
      let a = unpremul(at(t0, u));
      if (p.w < 0.5) { o = premul(vec4f(a.b, a.g, a.r, 1.0)); } else { o = premul(vec4f(a.g, a.r, a.b, 1.0)); }
    } else if (kind == 2) {
      let a = unpremul(at(t0, u));
      o = premul(vec4f(fold(a.r, p.w), fold(a.g, p.w), fold(a.b, p.w), a.a));
    } else {
      let sx = p.w;
      let len = q.x;
      o = at(t0, vec2f(sx + (u.x - sx) - floor((u.x - sx) / len) * len, u.y));
    }
    c = overP(c, o);
  }
  return c;
}`;

/* Byte Bend stage 2: the staircase zones, each a tiled ramp of flat slabs
   displacing its band sideways, with wrap. Six vec4s a zone: (a, b, rate,
   period), (slabs, 0, 0, 0), then the slab greys from bbRampLevel. */
const BB2 = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = at(t0, u);
  if (!inside(u)) { return base; }
  let n = i32(U[0].x);
  let vertical = U[0].y > 0.5;
  let along = select(u.x, u.y, vertical);
  let across = select(u.y, u.x, vertical);
  let span = select(F.user.y, F.user.x, vertical);
  for (var z = 0; z < n; z++) {
    let o = 1 + z * 6;
    let p = U[o];
    if (along < p.x || along >= p.y) { continue; }
    let rate = p.z;
    let period = p.w;
    let slabs = i32(U[o + 1].x);
    let c = along - floor(along / period) * period;
    var k = i32(floor(c * f32(slabs) / period));
    if (floor(period * f32(k + 1) / f32(slabs)) <= c) { k = k + 1; }
    k = clamp(k, 0, slabs - 1);
    let g = U[o + 2 + k / 4][k % 4];
    /* The unused channel is pinned to 128, which is not quite 0.5. */
    let side = rate * 2.0 * (128.0 / 255.0 - 0.5);
    var s = across + rate * 2.0 * (g - 0.5);
    s = s - floor(s / span) * span;
    let q = select(vec2f(along + side, s), vec2f(s, along + side), vertical);
    return overP(base, at(t0, q));
  }
  return base;
}`;

/* A staircase of n flat slabs, slab i = (lo_i, hi_i) with value g_i, blurred
   by a Gaussian of sigma — evaluated exactly, as the sum of each slab's
   share of the kernel. */
const ERF = /* wgsl */ `
fn erf(x: f32) -> f32 {
  let s = sign(x);
  let a = abs(x);
  let t = 1.0 / (1.0 + 0.3275911 * a);
  let y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * exp(-a * a);
  return s * y;
}
fn cdf(x: f32, sigma: f32) -> f32 { return 0.5 * (1.0 + erf(x / (sigma * 1.41421356))); }
`;

/* Byte Bend stage 3: the shatter — two quantised ramps at two angles, each
   cell slid rigidly by a scrambled offset. */
const BB3 = ERF + /* wgsl */ `
fn ramp(x: f32, span: f32, pad: f32, sigma: f32) -> f32 {
  var v = 0.0;
  for (var i = 0; i < ${SH_SLABS}; i++) {
    let lo = floor(span * f32(i) / ${SH_SLABS}.0) - pad;
    let hi = floor(span * f32(i + 1) / ${SH_SLABS}.0) - pad;
    let g = floor(255.0 * f32(i) / ${SH_SLABS - 1}.0) / 255.0;
    v += g * (cdf(hi - x, sigma) - cdf(lo - x, sigma));
  }
  return v;
}
fn table(v: f32, n: i32, base: i32) -> f32 {
  let k = clamp(i32(floor(v * f32(n))), 0, n - 1);
  let e = U[base + k / 4];
  return e[k % 4];
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let stair = at(t0, u);
  let cells = i32(U[0].x);
  let shard = U[0].y;
  let wa = U[0].z;
  let wb = U[0].w;
  let X = ramp(u.x, U[1].x, U[1].z, U[1].w);
  let Y = ramp(u.y, U[1].y, U[2].x, U[2].y);
  let A = clamp(wa * X + (1.0 - wa) * Y, 0.0, 1.0);
  let B = clamp(wb * X + (1.0 - wb) * (1.0 - Y), 0.0, 1.0);
  let r = table(A, cells, 3);
  let g = table(B, cells, 6);
  let d = at(t0, u + shard * 2.0 * (vec2f(r, g) - 0.5));
  return overP(stair, d);
}`;

/* Slit Scan: the composed band curve, as the SVG's 64 slabs blurred one slab
   wide, evaluated exactly. Slab i holds the 8-bit grey the markup writes. */
const SLIT = ERF + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let vertical = U[0].x > 0.5;
  let axis = U[0].y;
  let sigma = U[0].z;
  let scale = U[0].w;
  let bleed = U[1].x;
  let a = select(u.y, u.x, vertical);
  var g = 0.0;
  for (var k = 0; k < ${SS_SLABS}; k++) {
    var lo = floor(axis * f32(k) / ${SS_SLABS}.0);
    var hi = floor(axis * f32(k + 1) / ${SS_SLABS}.0);
    if (k == 0) { lo = -bleed; }
    if (k == ${SS_SLABS - 1}) { hi = axis + bleed; }
    let e = U[2 + k / 4];
    g += e[k % 4] * (cdf(hi - a, sigma) - cdf(lo - a, sigma));
  }
  let mid = 128.0 / 255.0 - 0.5;
  let d = scale * (g - 0.5);
  let off = select(vec2f(scale * mid, d), vec2f(d, scale * mid), vertical);
  return at(t0, u + off);
}`;

export interface LookSetup {
  /** Run the split (if asked and on), the chain (if asked) and the colour
   *  transfer on the source. Split and chain give #glitchLook; chain alone
   *  #glitchMain; split alone #laneLook. */
  render(e: Engine, src: GPUTexture, split: boolean, chain: boolean): GPUTexture;
  /** How many chain stages contribute — buildSVG's chainParts.length, which
   *  decides whether #srcT goes lite. */
  readonly parts: number;
}

export function lookSetup(effects: Effects, ctx: PlanContext, on: (k: string) => boolean, noise: NoiseBank): LookSetup {
  type Stage = { key: string; code: string; uniforms: number[]; noise?: boolean };
  const stages: Stage[][] = [];

  for (const key of CHAIN) {
    if (!on(key)) continue;
    if (key === "displacementMap") {
      const { off, amp } = planDisplacementMap(ctx);
      stages.push([{ key: "dm", code: DISPLACE, uniforms: [off, amp] }]);
    } else if (key === "pixelDistortion") {
      const p = planPixelDistortion(ctx);
      /* The markup writes both frequencies to four decimals. */
      const fy = Number(fx(p.freqY, 4)), fq = Number(fx(p.freqX, 4));
      stages.push([{ key: "pd", code: DISTORT, noise: true,
        uniforms: [fy, fq, p.amp, 0, noise.slot(29), noise.slot(41), noise.slot(9), 0] }]);
    } else if (key === "byteBend") {
      const p = planByteBend(ctx);
      if (!p) continue;
      const s1: number[] = [p.sections.length, 0, 0, 0];
      for (const sec of p.sections) {
        if (sec.kind === "shift") s1.push(0, sec.y, sec.h, sec.q, sec.rot, 0, 0, 0);
        else if (sec.kind === "swap") s1.push(1, sec.y, sec.h, sec.which, 0, 0, 0, 0);
        else if (sec.kind === "fold") s1.push(2, sec.y, sec.h, sec.teeth, 0, 0, 0, 0);
        else s1.push(3, sec.y, sec.h, sec.sx, sec.len, 0, 0, 0);
      }
      const s2: number[] = [p.zones.length, p.vertical ? 1 : 0, 0, 0];
      for (const z of p.zones) {
        const slabs = z.reflect ? p.stairs * 2 - 2 : p.stairs;
        const greys = Array.from({ length: 16 }, (_, k) => (k < slabs ? bbRampLevel(k, p.stairs, z.reflect) / 255 : 0));
        s2.push(z.a, z.b, z.rate, z.period, slabs, 0, 0, 0, ...greys);
      }
      const sh = p.shatter;
      const tv = (v: readonly number[]) => {
        const out = v.map((x) => Number(fx(x / 1000, 3)));
        while (out.length < 12) out.push(0);
        return out;
      };
      const s3 = [
        sh.cells, sh.shard, Number(fx(sh.wa / 1000, 3)), Number(fx(sh.wb / 1000, 3)),
        sh.spanX, sh.spanY, sh.padX, sh.sigX,
        sh.padY, sh.sigY, 0, 0,
        ...tv(sh.tvA), ...tv(sh.tvB),
      ];
      stages.push([
        { key: "bb1", code: BB1, uniforms: s1 },
        { key: "bb2", code: BB2, uniforms: s2 },
        { key: "bb3", code: BB3, uniforms: s3 },
      ]);
    } else if (key === "slitScan") {
      const p = planSlitScan(ctx);
      if (!p) continue;
      let ampT = -p.lo > p.hi ? -p.lo : p.hi;
      if (ampT < 1) ampT = 1;
      const greys: number[] = [];
      for (let i = 0; i < SS_SLABS; i++) {
        const sum = p.d[i]! + p.d[i + 1]!;
        greys.push(Math.floor((255 * sum + 512 * ampT) / (4 * ampT)) / 255);
      }
      const sigma = Math.max(1, Math.floor(p.axis / SS_SLABS));
      const scale = Number(fx((ampT * 2) / 10, 1));
      stages.push([{ key: "ss", code: SLIT,
        uniforms: [p.vertical ? 1 : 0, p.axis, sigma, scale, Math.floor(p.axis / 5), 0, 0, 0, ...greys] }]);
    }
  }

  const slopes = on("colorChannel") ? colourSlopes(effects).map((v) => Number(fx(v))) : null;
  const split = on("rgbShift") ? splitOffsets(effects) : null;

  return {
    parts: stages.length,
    render(e, src, withSplit, withChain) {
      let cur = e.take();
      if (withSplit && split) {
        /* The markup writes the offsets to one decimal. */
        const o = [split.rx, split.ry, split.bx, split.by].map((v) => Number(fx(v, 1)));
        e.run({ key: "split", code: SPLIT, textures: [src], uniforms: o, target: cur });
      } else {
        e.run({ key: "source", code: SOURCE, textures: [src], target: cur });
      }
      for (const group of withChain ? stages : []) {
        for (const st of group) {
          const out = e.take();
          e.run({ key: st.key, code: st.code, textures: [cur], uniforms: st.uniforms, target: out, noise: st.noise ?? false });
          e.release(cur);
          cur = out;
        }
      }
      if (slopes) {
        const out = e.take();
        e.run({ key: "colour", code: COLOUR, textures: [cur], uniforms: slopes, target: out });
        e.release(cur);
        cur = out;
      }
      return cur;
    },
  };
}
