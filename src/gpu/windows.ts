/* Windows: a clip rectangle showing a moved copy of the picture.
 *
 * Half the layers in the SVG are this one construction — a <clipPath> rect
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
 * treadmills — a copy one period behind the first is a wrap.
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
}

const WIN = COVERAGE + /* wgsl */ `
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
  var c: vec4f;
  if (U[0].x > 0.5) { c = srcAt(t0, s); } else { c = at(t0, s); }
  return c * (cov * w(id, 5u));
}`;

export function packWindows(wins: readonly Win[]): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.max(1, wins.length) * 16);
  wins.forEach((v, i) => {
    out.set([
      v.x, v.y, v.w, v.h, v.rx ?? 0, v.opacity ?? 1,
      v.sx ?? 1, v.sy ?? 1, v.tx ?? 0, v.ty ?? 0,
      v.ox ?? 0, v.oy ?? 0, v.wrapX ?? 0, v.wrapY ?? 0, 0, 0,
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
