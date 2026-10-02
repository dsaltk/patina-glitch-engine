/* Liquid Flow, from svg/layers/liquid.ts: edge light at rest (the film) and
 * three spread-states of it carried along a flow field (the wisps), each a
 * static picture made once, animated only by opacity and travel — exactly as
 * the SVG animates them — and all gated by a soft seeded region mask.
 */
import { planLiquidFlow, LF_SPREADS } from "../../svg/plans.js";
import { asWritten, cycle, linear } from "../smil.js";
import { blur } from "../ops.js";
/* The edge light: a Laplacian of the source, its summed response cut steep
   into a mask, the source kept where the mask is — then grown a touch. The
   SVG's iridescent sheen is computed and then multiplied by an alpha of 0
   before it is added, so it contributes nothing; it is left out here for the
   same reason it does not show there. */
const EDGE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  if (!inside(u)) { return vec4f(0.0); }
  let c = srcAt(t0, u);
  let cu = unpremul(c).rgb;
  let n = unpremul(srcAt(t0, u + vec2f(0.0, -1.0))).rgb + unpremul(srcAt(t0, u + vec2f(0.0, 1.0))).rgb
        + unpremul(srcAt(t0, u + vec2f(-1.0, 0.0))).rgb + unpremul(srcAt(t0, u + vec2f(1.0, 0.0))).rgb;
  let lap = sat3(4.0 * cu - n);
  let m = sat(U[0].x * sat(lap.r + lap.g + lap.b - 0.10));
  let e = c * m;
  return premul(vec4f(sat3(unpremul(e).rgb * 1.05), e.a));
}`;
/* feMorphology dilate, radius 0.7: the max over the pixel's neighbourhood. */
const DILATE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  var m = vec4f(0.0);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      m = max(m, at(t0, u + vec2f(f32(x), f32(y)) * 0.7));
    }
  }
  return m * U[0].x;
}`;
/* One wisp state: the grown edge light displaced along a seeded flow field,
   hue-stepped. */
const WISP = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let f = sat3(turb(u32(U[0].z), u, vec2f(U[0].y), 1, true).rgb * 2.4 - 0.7);
  let w = unpremul(at(t0, u + U[0].x * (f.rg - 0.5)));
  return premul(vec4f(sat3(hueRotateM(w.rgb, U[0].w)), w.a));
}`;
/* Sharp over its own blur, at the state's brightness. */
const WATER = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  return overP(at(t1, u), at(t0, u)) * U[0].x;
}`;
/* The region gate: a centred radial falloff times a thresholded low noise. */
const REGION = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  if (!inside(u)) { return vec4f(0.0); }
  let r = length((u / F.user - 0.5) / 0.72);
  let g = 1.0 - clamp((r - 0.3) / 0.7, 0.0, 1.0);
  let n = turb(u32(U[0].x), u, vec2f(0.006), 2, true);
  let reg = sat(9.6 * dot(n.rgb, vec3f(0.34, 0.33, 0.33)) - 1.7);
  let m = g * reg;
  return vec4f(m, m, m, 1.0);
}`;
/* A state over the frame: screened, at its opacity, translated with its mask. */
const PLACE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  let q = u - U[0].yz;
  let m = at(t2, q).r;
  return sat4(screenP(base, at(t1, q) * (m * U[0].x)));
}`;
const liquidFlow = (key, s0) => {
    const p = planLiquidFlow(s0.ctx);
    const flowSlot = s0.noise.slot(p.fseed);
    const regionSlot = s0.noise.slot(p.fseed + 57);
    let film = null;
    let mask = null;
    let wisps = [];
    const build = (s) => {
        const e = s.e;
        const edge = e.take();
        e.run({ key: "lfEdge", code: EDGE, textures: [s.src], uniforms: [asWritten(p.lnSlope)], target: edge });
        film = e.take();
        e.run({ key: "lfDilate", code: DILATE, textures: [edge], uniforms: [0.3], target: film });
        const fat = e.take();
        e.run({ key: "lfDilate", code: DILATE, textures: [edge], uniforms: [1], target: fat });
        e.release(edge);
        wisps = LF_SPREADS.map(([sp, amp], i) => {
            const w = e.take();
            e.run({
                key: "lfWisp", code: WISP, textures: [fat], target: w, noise: true,
                uniforms: [asWritten(p.D * sp, 1), asWritten(p.bfW, 4), flowSlot, (p.fseed * 47 + i * 72) % 360],
            });
            const b = blur(e, w, asWritten(0.6 + sp, 1), asWritten(0.6 + sp, 1));
            const out = e.take();
            e.run({ key: "lfWater", code: WATER, textures: [w, b], target: out, uniforms: [asWritten(p.holoOp * amp + p.mistOp * 0.3)] });
            e.release(w);
            e.release(b);
            return out;
        });
        e.release(fat);
        mask = e.take();
        e.run({ key: "lfRegion", code: REGION, uniforms: [regionSlot], target: mask, noise: true });
    };
    return {
        key,
        animated: true,
        inner: false,
        prepare(s) { if (!film)
            build(s); },
        draw(s, t, base) {
            if (!film)
                build(s);
            const e = s.e;
            const add = asWritten(s.additive);
            const Tb = asWritten(p.Tb);
            let acc = base;
            const place = (tex, op, dx, dy) => {
                const out = e.take();
                e.run({ key: "lfPlace", code: PLACE, textures: [acc, tex, mask], uniforms: [op, dx, dy, 0], target: out });
                if (acc !== base)
                    e.release(acc);
                acc = out;
            };
            /* The film breathes between full and 55% over T. */
            place(film, linear(cycle(t, asWritten(p.T)) ?? 0, [add, asWritten(add * 0.55), add]), 0, 0);
            wisps.forEach((w, i) => {
                const c = cycle(t, Tb, asWritten(-(Tb * i) / 3, 2)) ?? 0;
                const travel = p.travel[i];
                place(w, linear(c, [0, add, 0]), p.dir[0] * travel * c, p.dir[1] * travel * c);
            });
            return acc;
        },
        dispose() {
            film?.destroy();
            mask?.destroy();
            for (const w of wisps)
                w.destroy();
            film = mask = null;
            wisps = [];
        },
    };
};
export const LIQUID = { liquidFlow };
//# sourceMappingURL=liquid.js.map