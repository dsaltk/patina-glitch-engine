/* Windows: a clip rectangle showing a moved copy of the picture.
 *
 * Half the layers in the SVG are this one construction, a <clipPath> rect
 * and a transformed <use> of the source or its look: Block Corrupt's stamps
 * and slabs, Data Mosh's trails, every melt drip, stream lane, staircase bar
 * and map tile. Here it is one instanced pipeline. Each window says where it
 * is, how round its corners are, how opaque it is, and where its content is
 * sampled from:
 *
 *   s = (sx * u.x + tx, sy * u.y + ty), then wrapped into [ox, ox + wrapX)
 *   and [oy, oy + wrapY) where a wrap is set
 *
 * which covers translation, reflection, a pattern tile, and the two-copy
 * treadmills; a copy one period behind the first is a wrap.
 */

import { type Engine, BLEND_OVER } from "./engine.js";
import { COVERAGE } from "./ops.js";

export interface Win {
  readonly x: number; readonly y: number; readonly w: number; readonly h: number;
  readonly rx?: number;
  readonly opacity?: number;
  readonly sx?: number; readonly sy?: number;
  readonly tx?: number; readonly ty?: number;
  readonly ox?: number; readonly oy?: number;
  readonly wrapX?: number; readonly wrapY?: number;
  /** Codec damage the window decodes with (see CODEC), and its hash. 0 is
   *  a plain copy, which is all the SVG can do. */
  readonly mode?: number;
  readonly hash?: number;
}

/* What a damaged stream shows inside a window, in source art units on an
   8-px DCT grid:
     1  the block decoded from too few coefficients: DC plus the first
        horizontal and vertical terms, then quantised, the soft blocky
        banding of a starved encoder;
     2  chroma failure: luma intact, Cb / Cr rotated and pushed, the green
        and magenta blocks of a lost chroma plane;
     3  a corrupted coefficient: one high basis function (a plaid or
        stripe) laid into the luma;
     4  slice concealment: the window's top row repeated down it, the
        vertical streak a decoder draws after a dropped packet;
     5  a P-frame drag (Data Mosh): the content smeared along its motion
        vector, chroma dragged further than luma, with faint macroblock
        edges. */
const CODEC = /* wgsl */ `
fn toYcc(c: vec3f) -> vec3f {
  return vec3f(dot(c, vec3f(0.299, 0.587, 0.114)), dot(c, vec3f(-0.169, -0.331, 0.5)), dot(c, vec3f(0.5, -0.419, -0.081)));
}
fn fromYcc(y: vec3f) -> vec3f {
  return vec3f(y.x + 1.402 * y.z, y.x - 0.344 * y.y - 0.714 * y.z, y.x + 1.772 * y.y);
}
fn smp(s: vec2f, src: bool) -> vec4f { if (src) { return srcAt(t0, s); } return at(t0, s); }
fn codec(mode: i32, hash: f32, u: vec2f, s: vec2f, r: vec4f, top: vec2f, src: bool) -> vec4f {
  if (mode == 1) {
    let bo = floor(s / 8.0) * 8.0;
    var dc = vec3f(0.0); var lx = vec3f(0.0); var ly = vec3f(0.0);
    var a = 0.0;
    for (var j = 0; j < 16; j++) {
      let o = vec2f(f32(j & 3), f32(j >> 2)) * 2.0 + 1.0;
      let c = smp(bo + o, src);
      let y = toYcc(unpremul(c).rgb);
      dc += y;
      lx += y * select(-1.0, 1.0, o.x > 4.0);
      ly += y * select(-1.0, 1.0, o.y > 4.0);
      a += c.a;
    }
    dc /= 16.0; lx /= 16.0; ly /= 16.0;
    let f = (s - bo) / 8.0;
    var y = dc - lx * cos(3.14159 * f.x) * 1.1 - ly * cos(3.14159 * f.y) * 1.1;
    y = vec3f(floor(y.x * 7.0 + 0.5) / 7.0, floor(y.yz * 5.0 + 0.5) / 5.0);
    return vec4f(sat3(fromYcc(y)), 1.0) * (a / 16.0);
  }
  if (mode == 4) {
    return smp(vec2f(s.x, top.y), src);
  }
  if (mode == 5) {
    let d = s - u;
    var yl = 0.0; var cc = vec2f(0.0); var ws = 0.0; var a = 0.0;
    for (var k = 0; k < 10; k++) {
      let tk = f32(k) / 9.0;
      let w = 0.35 + tk;
      let cy = smp(u + d * tk, src);
      let ck = smp(u + d * min(1.0, tk * 1.35), src);
      yl += toYcc(unpremul(cy).rgb).x * w;
      cc += toYcc(unpremul(ck).rgb).yz * w;
      a += cy.a * w;
      ws += w;
    }
    var col = sat3(fromYcc(vec3f(yl, cc) / ws));
    let lc = u - r.xy;
    let e = min(fract(lc.x / 8.0), fract(lc.y / 8.0)) * 8.0;
    col *= 1.0 - 0.1 * (1.0 - smoothstep(0.0, 0.7, e));
    return vec4f(col, 1.0) * (a / ws);
  }
  let c = smp(s, src);
  var y = toYcc(unpremul(c).rgb);
  if (mode == 2) {
    let th = 1.2 + hash * 3.0;
    let rot = vec2f(y.y * cos(th) - y.z * sin(th), y.y * sin(th) + y.z * cos(th));
    y = vec3f(y.x, rot * 1.35);
  } else if (mode == 3) {
    let bo = floor(s / 8.0) * 8.0;
    let f = s - bo;
    let fx = 1.0 + floor(hash * 7.0);
    let fy = 1.0 + floor(fract(hash * 13.7) * 7.0);
    y.x += 0.32 * cos(3.14159 * fx * (2.0 * f.x + 1.0) / 16.0) * cos(3.14159 * fy * (2.0 * f.y + 1.0) / 16.0);
  }
  return vec4f(sat3(fromYcc(y)), 1.0) * c.a;
}
`;

const WIN = COVERAGE + CODEC + /* wgsl */ `
struct VOut { @builtin(position) pos: vec4f, @location(0) @interpolate(flat) id: u32 };
fn w(id: u32, k: u32) -> f32 { return s0[id * 16u + k]; }
@vertex fn vs(@builtin(vertex_index) v: u32, @builtin(instance_index) id: u32) -> VOut {
  var c = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0));
  let r = vec4f(w(id, 0u), w(id, 1u), w(id, 2u), w(id, 3u));
  let pad = 1.0 / F.k;
  let p = (r.xy - pad + c[v] * (r.zw + 2.0 * pad)) * F.k;
  var o: VOut;
  o.pos = vec4f(p.x / F.size.x * 2.0 - 1.0, 1.0 - p.y / F.size.y * 2.0, 0.0, 1.0);
  o.id = id;
  return o;
}
fn wrapTo(v: f32, o: f32, p: f32) -> f32 {
  if (p <= 0.0) { return v; }
  return o + (v - o) - floor((v - o) / p) * p;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let u = user(i.pos);
  let id = i.id;
  let r = vec4f(w(id, 0u), w(id, 1u), w(id, 2u), w(id, 3u));
  let cov = select(rectCov(u, r), rrectCov(u, r, w(id, 4u)), w(id, 4u) > 0.0);
  if (cov <= 0.0) { discard; }
  var s = vec2f(w(id, 6u) * u.x + w(id, 8u), w(id, 7u) * u.y + w(id, 9u));
  s = vec2f(wrapTo(s.x, w(id, 10u), w(id, 12u)), wrapTo(s.y, w(id, 11u), w(id, 13u)));
  let mode = i32(w(id, 14u));
  var c: vec4f;
  if (mode == 0) {
    if (U[0].x > 0.5) { c = srcAt(t0, s); } else { c = at(t0, s); }
  } else {
    var top = vec2f(w(id, 6u) * u.x + w(id, 8u), w(id, 7u) * (r.y + 0.5) + w(id, 9u));
    top = vec2f(wrapTo(top.x, w(id, 10u), w(id, 12u)), wrapTo(top.y, w(id, 11u), w(id, 13u)));
    c = codec(mode, w(id, 15u), u, s, r, top, U[0].x > 0.5);
  }
  return c * (cov * w(id, 5u));
}`;

export function packWindows(wins: readonly Win[]): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.max(1, wins.length) * 16);
  wins.forEach((v, i) => {
    out.set([
      v.x, v.y, v.w, v.h, v.rx ?? 0, v.opacity ?? 1,
      v.sx ?? 1, v.sy ?? 1, v.tx ?? 0, v.ty ?? 0,
      v.ox ?? 0, v.oy ?? 0, v.wrapX ?? 0, v.wrapY ?? 0, v.mode ?? 0, v.hash ?? 0,
    ], i * 16);
  });
  return out;
}

/** Paint `wins` in order over `target`. `fromSource` samples the artwork
 *  itself (with its pixel look); otherwise `tex` is a frame texture. */
export function drawWindows(
  e: Engine, wins: readonly Win[], tex: GPUTexture, fromSource: boolean, target: GPUTexture, clear: boolean,
): void {
  if (!wins.length) {
    if (clear) e.run({ key: "clear", code: "@fragment fn fs(i: VO) -> @location(0) vec4f { return vec4f(0.0); }", target });
    return;
  }
  const buf = e.storage(packWindows(wins));
  e.run({
    key: "windows", code: WIN, textures: [tex], storage: [buf], uniforms: [fromSource ? 1 : 0],
    target, blend: BLEND_OVER, clear: clear ? [0, 0, 0, 0] : null, instances: wins.length,
  });
  e.later(() => buf.destroy());
}
