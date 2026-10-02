/* Flat shapes: axis-aligned rects, optionally dashed along one axis — every
 * hairline, crosshair, outline and registration mark Map Collage draws.
 * Antialiased over one device pixel, so a 1-unit line stays one unit wide
 * and smooth at any scale.
 */

import { type Engine, BLEND_OVER } from "./engine.js";
import { COVERAGE } from "./ops.js";

export interface Shape {
  readonly x: number; readonly y: number; readonly w: number; readonly h: number;
  /** Straight (not premultiplied) colour and opacity. */
  readonly rgb: readonly [number, number, number];
  readonly opacity: number;
  /** A dash pattern along x or y, starting at `origin`: `on` drawn, then
   *  `off` skipped. */
  readonly dash?: { readonly axis: "x" | "y"; readonly on: number; readonly off: number; readonly origin: number };
}

const SHAPES = COVERAGE + /* wgsl */ `
struct VOut { @builtin(position) pos: vec4f, @location(0) @interpolate(flat) id: u32 };
fn d(id: u32, k: u32) -> f32 { return s0[id * 12u + k]; }
@vertex fn vs(@builtin(vertex_index) v: u32, @builtin(instance_index) id: u32) -> VOut {
  var c = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0));
  let r = vec4f(d(id, 0u), d(id, 1u), d(id, 2u), d(id, 3u));
  let pad = 1.0 / F.k;
  let p = (r.xy - pad + c[v] * (r.zw + 2.0 * pad)) * F.k;
  var o: VOut;
  o.pos = vec4f(p.x / F.size.x * 2.0 - 1.0, 1.0 - p.y / F.size.y * 2.0, 0.0, 1.0);
  o.id = id;
  return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let u = user(i.pos);
  let id = i.id;
  var cov = rectCov(u, vec4f(d(id, 0u), d(id, 1u), d(id, 2u), d(id, 3u)));
  let axis = d(id, 8u);
  if (axis > 0.5) {
    let along = select(u.y, u.x, axis < 1.5) - d(id, 11u);
    cov *= barCov(along, d(id, 10u), d(id, 9u));
  }
  if (cov <= 0.0) { discard; }
  return vec4f(d(id, 4u), d(id, 5u), d(id, 6u), 1.0) * (d(id, 7u) * cov);
}`;

export function drawShapes(e: Engine, shapes: readonly Shape[], target: GPUTexture, clear: boolean): void {
  if (!shapes.length) return;
  const data = new Float32Array(shapes.length * 12);
  shapes.forEach((s, i) => {
    data.set([
      s.x, s.y, s.w, s.h, s.rgb[0], s.rgb[1], s.rgb[2], s.opacity,
      s.dash ? (s.dash.axis === "x" ? 1 : 2) : 0, s.dash?.on ?? 0, s.dash ? s.dash.on + s.dash.off : 0, s.dash?.origin ?? 0,
    ], i * 12);
  });
  const buf = e.storage(data);
  e.run({
    key: "shapes", code: SHAPES, storage: [buf], target, blend: BLEND_OVER,
    clear: clear ? [0, 0, 0, 0] : null, instances: shapes.length,
  });
  e.later(() => buf.destroy());
}
