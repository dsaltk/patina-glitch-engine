/* Liquid Glow and Glow / Bloom, from svg/layers/glow.ts: the two layers that
 * emit only light and screen it over the frame.
 */
import { planLiquidGlow, planGlowBloom } from "../../svg/plans.js";
import { fx } from "../../svg/fmt.js";
import { asWritten, cycle, linear } from "../smil.js";
import { blur, composite } from "../ops.js";
import { hexRGB } from "./common.js";
/* Contours: posterise the picture into N bands, take the Laplacian, tint
   where it fires, and warp the lines once by a fixed field (Flow). */
const LG_LINES = /* wgsl */ `
fn post(c: vec4f, n: f32) -> vec3f {
  let u = unpremul(c).rgb;
  return min(floor(u * n), vec3f(n - 1.0)) / (n - 1.0);
}
fn lines(u: vec2f) -> vec4f {
  let n = U[0].x;
  let c = post(at(t0, u), n);
  let nb = post(at(t0, u + vec2f(0.0, -1.0)), n) + post(at(t0, u + vec2f(0.0, 1.0)), n)
         + post(at(t0, u + vec2f(-1.0, 0.0)), n) + post(at(t0, u + vec2f(1.0, 0.0)), n);
  let lap = sat3(4.0 * c - nb);
  let a = sat(sat(lap.r + lap.g + lap.b) * U[0].y);
  return vec4f(U[1].xyz, 1.0) * a;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let d = turb(u32(U[0].w), u, vec2f(0.018, 0.024), 1, true);
  return lines(u + U[0].z * (d.rg - 0.5));
}`;
/* The boil: the lines warped again by a field whose frequency drifts, so it
   cannot be baked. It is fifty units a cycle, though, so it is evaluated once
   per user unit into a small texture and sampled smooth: the same field, at
   a ninth of the cost on a 3x display. */
const LG_FIELD = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = i.pos.xy * F.user / U[1].xy;
  return vec4f(turbN(u32(U[0].w), u, U[0].xy, 1, true, 2u).rg, 0.0, 1.0);
}`;
const LG_WARP = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let d = textureSampleLevel(t1, sL, u / F.user, 0.0).rg;
  return at(t0, u + U[0].z * (d - 0.5));
}`;
const LG_MERGE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  return sat4(screenP(base, overP(at(t1, u), at(t2, u)) * U[0].x));
}`;
const liquidGlow = (key, s0) => {
    const p = planLiquidGlow(s0.ctx);
    const statSlot = s0.noise.slot(9);
    const animSlot = s0.noise.slot(1);
    let linesBase = null;
    const build = (s) => {
        linesBase = s.e.take();
        s.e.run({
            key: "lgLines", code: LG_LINES, textures: [s.gateFull], target: linesBase, noise: true,
            uniforms: [p.bands, asWritten(p.slope), asWritten(p.dispFlow, 1), statSlot, ...hexRGB(rgbHex(p.tint)), 0],
        });
    };
    return {
        key,
        animated: true,
        inner: false,
        prepare(s) { if (!linesBase)
            build(s); },
        draw(s, t, base) {
            if (!linesBase)
                build(s);
            const e = s.e;
            const c = cycle(t, asWritten(p.dDis, 1)) ?? 0;
            const fx0 = linear(c, [0.014, 0.0165, 0.014]);
            const fy0 = linear(c, [0.02, 0.0235, 0.02]);
            const fw = Math.ceil(s.ctx.sw), fh = Math.ceil(s.ctx.sh);
            const field = e.take("rgba16float", fw, fh);
            e.run({ key: "lgField", code: LG_FIELD, target: field, noise: true, uniforms: [fx0, fy0, 0, animSlot, fw, fh] });
            const warp = e.take();
            e.run({ key: "lgWarp", code: LG_WARP, textures: [linesBase, field], target: warp,
                uniforms: [0, 0, asWritten(p.dispWig, 1), 0] });
            e.release(field);
            const b = blur(e, warp, asWritten(p.blur), asWritten(p.blur));
            const out = e.take();
            e.run({ key: "lgMerge", code: LG_MERGE, textures: [base, b, warp], target: out, uniforms: [asWritten(s.additive)] });
            e.release(warp);
            e.release(b);
            return out;
        },
        dispose() { linesBase?.destroy(); linesBase = null; },
    };
};
/** "rgb(r,g,b)" to "#rrggbb". */
function rgbHex(c) {
    const m = /rgb\((\d+),(\d+),(\d+)\)/.exec(c);
    if (!m)
        return c;
    return "#" + [m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, "0")).join("");
}
/* Glow / Bloom: the bright parts of the picture as displayed (their own
   colours, gated by luma), blurred twice and screened at two strengths. */
const BRIGHT = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let c = at(t0, user(i.pos));
  let m = sat(sat(luma(unpremul(c).rgb) - U[0].x) * 8.0);
  return c * m;
}`;
const glowBloom = (key, s0) => {
    const p = planGlowBloom(s0.ctx);
    let wide = null;
    let sharp = null;
    const build = (s) => {
        const e = s.e;
        const br = e.take();
        e.run({ key: "bright", code: BRIGHT, textures: [s.gateT], uniforms: [Number(fx(p.tNorm, 3))], target: br });
        wide = blur(e, br, asWritten(p.r), asWritten(p.r));
        sharp = blur(e, br, asWritten(p.r * 0.4), asWritten(p.r * 0.4));
        e.release(br);
    };
    return {
        key,
        animated: false,
        inner: false,
        prepare(s) { if (!wide)
            build(s); },
        draw(s, _t, base) {
            if (!wide)
                build(s);
            const e = s.e;
            const mid = e.take();
            composite(e, base, wide, "screen", asWritten(p.op * s.additive), mid);
            const out = e.take();
            composite(e, mid, sharp, "screen", asWritten(p.opSharp * s.additive), out);
            e.release(mid);
            return out;
        },
        dispose() { wide?.destroy(); sharp?.destroy(); wide = sharp = null; },
    };
};
export const GLOW = { liquidGlow, glowBloom };
//# sourceMappingURL=glow.js.map