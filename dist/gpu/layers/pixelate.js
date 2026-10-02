/* Pixelate, from svg/layers/pixelate.ts: a mosaic of the picture as displayed,
 * shown only where the artwork is busy, with a few blocks snapping light and
 * dark on their own beats.
 *
 * The detail gate is the SVG's: |luma - blur(luma)|, smeared over two cells,
 * read once per cell and cut hard, so the mosaic ends where a block ends.
 */
import { planPixelate, DETAIL_GAIN } from "../../svg/plans.js";
import { asWritten, cycle, discrete } from "../smil.js";
import { blur, COVERAGE } from "../ops.js";
import { halftoneUniforms } from "./raster.js";
const LUMA = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  if (!inside(u)) { return vec4f(0.0); }
  let l = luma(unpremul(srcAt(t0, u)).rgb);
  return vec4f(l, l, l, 1.0);
}`;
/* feBlend mode="difference", premultiplied: the luma against its blur. */
const DIFF = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let s = at(t0, u);
  let b = at(t1, u);
  return vec4f(s.rgb + b.rgb - 2.0 * min(s.rgb * b.a, b.rgb * s.a), s.a + b.a - s.a * b.a);
}`;
/* U[0] = (block, dot, cut, gain), U[1] = (tint rgb, tinted), U[2] = (zone,
   bw, bh, cols), U[3] = (halftone on, rows, 0, 0), then Halftone's rects. */
const FINAL = COVERAGE + /* wgsl */ `
fn keep(u: vec2f) -> f32 {
  if (U[3].x < 0.5) { return 1.0; }
  let n = i32(U[4].w);
  var c = 0.0;
  for (var j = 0; j < n; j++) { c = max(c, rectCov(u, U[5 + j * 2])); }
  return 1.0 - c;
}
fn zone(u: vec2f) -> f32 {
  let z = i32(U[2].x);
  if (z == 0) { return 1.0; }
  let bw = U[2].y;
  let bh = U[2].z;
  var c = 0.0;
  if (z == 1 || z == 3) {
    c = max(c, rectCov(u, vec4f(0.0, 0.0, bw, F.user.y)));
    c = max(c, rectCov(u, vec4f(F.user.x - bw, 0.0, bw, F.user.y)));
  }
  if (z == 2 || z == 3) {
    c = max(c, rectCov(u, vec4f(0.0, 0.0, F.user.x, bh)));
    c = max(c, rectCov(u, vec4f(0.0, F.user.y - bh, F.user.x, bh)));
  }
  return c;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  if (!inside(u)) { return base; }
  let block = U[0].x;
  let dt = U[0].y;
  let cell = floor(u / block);
  let o = cell * block;
  let d = unpremul(at(t2, o + dt + 1.0));
  let g = sat(U[0].w * d.r - U[0].z) * d.a;
  var m = atN(t1, o + dt + 0.5);
  if (U[1].w > 0.5) {
    let c = unpremul(m);
    m = premul(vec4f(sat3(vec3f(luma(c.rgb)) * U[1].xyz), c.a));
  }
  var layer = m * g;
  let cols = i32(U[2].w);
  /* The flicker grid is whole cells only; the margin past it never snaps. */
  var f = 0.0;
  if (i32(cell.x) < cols && i32(cell.y) < i32(U[3].y)) { f = s0[i32(cell.y) * cols + i32(cell.x)]; }
  if (f > 0.5) {
    let col = select(vec3f(0.0), vec3f(1.0), f < 1.5);
    layer = overP(layer, vec4f(col, 1.0) * 0.3 * g * rectCov(u, vec4f(o, block, block)));
  }
  return overP(base, layer * zone(u) * keep(u));
}`;
const ZONES = { anywhere: 0, sides: 1, topBottom: 2, edges: 3 };
const pixelate = (key, s0) => {
    const p = planPixelate(s0.ctx);
    const { sw, sh } = s0.ctx;
    const cols = Math.max(1, Math.floor(sw / p.block));
    const rows = Math.max(1, Math.floor(sh / p.block));
    const flicks = p.flicker.map((f) => ({
        cell: Math.floor(f.y / p.block) * cols + Math.floor(f.x / p.block),
        dur: asWritten(f.dur / 100), begin: -asWritten(f.begin / 100),
    }));
    let detail = null;
    let uniforms = [];
    const build = (s) => {
        const e = s.e;
        const l = e.take();
        e.run({ key: "pxLuma", code: LUMA, textures: [s.src], target: l });
        const r = asWritten(p.radius / 10, 1);
        const lb = blur(e, l, r, r);
        const df = e.take();
        e.run({ key: "pxDiff", code: DIFF, textures: [l, lb], target: df });
        e.release(l);
        e.release(lb);
        detail = blur(e, df, asWritten(p.spread, 1), asWritten(p.spread, 1));
        e.release(df);
        const tint = p.tint ? [p.tint[0] / 1000, p.tint[1] / 1000, p.tint[2] / 1000, 1] : [0, 0, 0, 0];
        const ht = s.on("halftoneRegions") ? halftoneUniforms(s) : [0, 0, 0, 0];
        uniforms = [
            p.block, p.dot, asWritten(p.cut / 100), DETAIL_GAIN,
            ...tint,
            ZONES[p.zone] ?? 0, p.bw, p.bh, cols,
            s.on("halftoneRegions") ? 1 : 0, rows, 0, 0,
            ...ht,
        ];
    };
    return {
        key,
        animated: flicks.length > 0,
        inner: false,
        prepare(s) { if (!detail)
            build(s); },
        draw(s, t, base) {
            if (!detail)
                build(s);
            const e = s.e;
            const state = new Float32Array(cols * rows);
            for (const f of flicks) {
                const c = cycle(t, f.dur, f.begin);
                if (c !== null && f.cell < state.length)
                    state[f.cell] = discrete(c, [1, 2, 1, 2]);
            }
            const buf = e.storage(state);
            const out = e.take();
            e.run({ key: "pixelate", code: FINAL, textures: [base, s.gateFull, detail], storage: [buf], uniforms, target: out });
            e.later(() => buf.destroy());
            return out;
        },
        dispose() { detail?.destroy(); detail = null; },
    };
};
export const PIXELATE = { pixelate };
//# sourceMappingURL=pixelate.js.map