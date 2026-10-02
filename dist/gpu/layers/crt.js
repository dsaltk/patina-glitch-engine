/* CRT Static and Scan Lines, from svg/layers/crt.ts.
 *
 * The tube redraws the picture rather than filtering what is under it: the
 * treated picture and every layer re-parented into it are composited on
 * their own, misconverged and boosted, multiplied through the phosphor triad,
 * and bloomed. Static and the refresh flicker ride on top, and the whole
 * group lies over the frame at the tube's opacity.
 */
import { planCrt, planScanLines } from "../../svg/plans.js";
import { asWritten, cycle, linear } from "../smil.js";
import { blur, bakeField, COVERAGE, FIELD } from "../ops.js";
const BOOST = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let r = at(t0, u + vec2f(U[0].x, 0.0));
  let g = at(t0, u);
  let b = at(t0, u - U[0].xy);
  let c = unpremul(vec4f(r.r, g.g, b.b, 1.0 - (1.0 - r.a) * (1.0 - g.a) * (1.0 - b.a)));
  return premul(vec4f(sat3(sat3(saturateM(c.rgb, 1.4)) * 1.15), c.a));
}`;
/* The phosphor: the boosted picture multiplied by the staggered R/G/B triad.
   U[0] = (P, tile height, r, 0); U[1] = (P/6, P/2, 5P/6, 2P/3); U[2] = (P/3,
   cy1, cy2, 0). Dots are antialiased over one device pixel. */
const PHOSPHOR = /* wgsl */ `
fn spot(l: vec2f, c: vec2f, r: f32) -> f32 { return clamp(0.5 - (length(l - c) - r) * F.k, 0.0, 1.0); }
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let P = U[0].x;
  let th = U[0].y;
  let r = U[0].z;
  let l = vec2f(u.x - floor(u.x / P) * P, u.y - floor(u.y / th) * th);
  let cy1 = U[2].y;
  let cy2 = U[2].z;
  let red = max(spot(l, vec2f(U[1].x, cy1), r), spot(l, vec2f(U[1].w, cy2), r));
  let grn = max(max(spot(l, vec2f(U[1].y, cy1), r), spot(l, vec2f(0.0, cy2), r)), spot(l, vec2f(P, cy2), r));
  let blu = max(spot(l, vec2f(U[1].z, cy1), r), spot(l, vec2f(U[2].x, cy2), r));
  let triad = vec4f(red, grn, blu, 1.0);
  return sat4(multiplyP(at(t0, u), triad));
}`;
const TUBE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let p = unpremul(at(t0, u));
  let gain = premul(vec4f(sat3(p.rgb * 3.0), p.a));
  let b = unpremul(at(t1, u));
  let bloom = premul(vec4f(sat3(sat3(saturateM(b.rgb, 1.5)) * U[0].x), sat(b.a * U[0].y)));
  return sat4(screenP(gain, bloom));
}`;
/* The tube's group over the frame: black face, the tube, static screened at
   its opacity, the refresh dip, all at the tube's opacity. The static's
   field never changes, only the cut through it, so it is baked (t2). */
const FACE = FIELD + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  var g = overP(vec4f(0.0, 0.0, 0.0, 1.0), at(t1, u));
  if (U[0].y > 0.0) {
    let a = sat(9.0 * fieldAt(t2, i.pos).r + U[0].z);
    g = sat4(screenP(g, vec4f(vec3f(232.0, 236.0, 255.0) / 255.0, 1.0) * a * U[0].y));
  }
  g = overP(g, vec4f(0.0, 0.0, 0.0, 1.0) * U[0].w);
  return overP(base, g * U[0].x);
}`;
const STATIC_FIELD = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let n = turbN(u32(U[0].x), user(i.pos), vec2f(0.012, 0.55), 2, true, 3u);
  return vec4f(dot(n.rgb, vec3f(0.34, 0.33, 0.33)), 0.0, 0.0, 1.0);
}`;
const crtStatic = (key, s0) => {
    const p = planCrt(s0.ctx);
    const slot = s0.noise.slot(2);
    const statOp = asWritten(p.stat * 0.22, 3);
    const dip = asWritten(p.fl * 0.12, 3);
    let tube = null;
    let field = null;
    const buildTube = (s, t) => {
        const e = s.e;
        const content = s.drawStack(s.inner, t, s.main);
        const boost = e.take();
        e.run({ key: "crtBoost", code: BOOST, textures: [content], uniforms: [asWritten(p.sx), asWritten(p.sy)], target: boost });
        if (content !== s.main)
            e.release(content);
        const ph = e.take();
        e.run({
            key: "crtPhosphor", code: PHOSPHOR, textures: [boost], target: ph,
            uniforms: [p.P, asWritten(p.rowH * 2), asWritten(p.r), 0,
                asWritten(p.P / 6), asWritten(p.P / 2), asWritten((5 * p.P) / 6), asWritten((2 * p.P) / 3),
                asWritten(p.P / 3), asWritten(p.cy1), asWritten(p.cy2), 0],
        });
        e.release(boost);
        const sigma = asWritten(p.P * (0.3 + p.glowP * 0.55));
        const bl = blur(e, ph, sigma, sigma);
        const out = e.take();
        e.run({ key: "crtTube", code: TUBE, textures: [ph, bl], target: out,
            uniforms: [asWritten(p.bloomSlope), asWritten(0.5 + p.glowP * 0.5)] });
        e.release(ph);
        e.release(bl);
        return out;
    };
    return {
        key,
        animated: true,
        inner: false,
        prepare(s) {
            if (!s.inner.some((q) => q.animated))
                tube = buildTube(s, 0);
            if (p.stat > 0) {
                field = bakeField(s.e, "crtStatic", STATIC_FIELD, [slot]);
            }
        },
        draw(s, t, base) {
            const e = s.e;
            const tb = tube ?? buildTube(s, t);
            /* Static's cut slides -5.22 -> -5.52 -> -5.22 every 0.9s; the dip is
               0, d, 0, 0.45d, 0 every 0.13s. */
            const icept = linear(cycle(t, 0.9) ?? 0, [-5.22, -5.52, -5.22]);
            const flick = p.fl > 0 ? linear(cycle(t, 0.13) ?? 0, [0, dip, 0, asWritten(dip * 0.45, 3), 0]) : 0;
            const out = e.take();
            e.run({
                key: "crtFace", code: FACE, textures: [base, tb, field ?? tb], target: out,
                uniforms: [asWritten(p.op), p.stat > 0 ? statOp : 0, icept, flick],
            });
            if (!tube)
                e.release(tb);
            return out;
        },
        dispose() { tube?.destroy(); field?.destroy(); tube = field = null; },
    };
};
/* Scan Lines: black lines every `sp`, `th` thick, with the faint noise the
   multiply leaves between them (all in linearRGB, as that filter runs),
   flickering in opacity; a second set jittering by one line; film grain
   overlaid. Three blends, one pass.

   Both turbulences are fixed, so they are baked once (t1): the line noise's
   grey and alpha, and the grain's lifted grey, still in linearRGB. */
const SCAN_FIELD = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let n = turb(u32(U[0].x), u, vec2f(0.5, 0.05), 2, true);
  let gr = turbN(u32(U[0].y), u, vec2f(0.9), 3, true, 3u);
  return vec4f(dot(n.rgb, vec3f(0.213, 0.715, 0.072)), n.a, dot(gr.rgb, vec3f(0.213, 0.715, 0.072)) * 0.6 + 0.2, 1.0);
}`;
const SCAN = COVERAGE + FIELD + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  var c = textureLoad(t0, vec2i(i.pos.xy), 0);
  if (!inside(u)) { return c; }
  let f = fieldAt(t1, i.pos);
  let sp = U[0].x;
  let th = U[0].y;
  let lc = barCov(u.y, sp, th);
  let qb = sat(0.4 * f.g - 0.1);
  let a = lc + qb - lc * qb;
  var lin = vec4f(0.0);
  if (a > 0.0) { lin = vec4f(toSRGB(vec3f(f.r * qb * (1.0 - lc) / a)) * a, a); }
  c = overP(c, lin * U[0].z);
  let jc = barCov(u.y - U[0].w, sp, th);
  c = overP(c, vec4f(0.0, 0.0, 0.0, 1.0) * jc * U[1].x);
  return sat4(overlayP(c, vec4f(toSRGB(vec3f(f.b)), 1.0) * U[1].y));
}`;
const scanLines = (key, s0) => {
    const p = planScanLines(s0.ctx);
    const sl = [s0.noise.slot(3), s0.noise.slot(1)];
    const op = asWritten(p.op), lo = asWritten(p.lo), hi = asWritten(p.hi);
    const sp = asWritten(p.sp);
    let field = null;
    return {
        key,
        animated: true,
        inner: false,
        prepare(s) { field ?? (field = bakeField(s.e, "scanField", SCAN_FIELD, [sl[0], sl[1]])); },
        draw(s, t, base) {
            field ?? (field = bakeField(s.e, "scanField", SCAN_FIELD, [sl[0], sl[1]]));
            const flick = linear(cycle(t, 0.4) ?? 0, [op, lo, hi, lo, op, hi, lo, op]);
            const jitter = linear(cycle(t, 0.08) ?? 0, [0, sp]);
            const jop = linear(cycle(t, 0.15) ?? 0, [0.03, 0.06, 0.03]);
            const out = s.e.take();
            s.e.run({
                key: "scan", code: SCAN, textures: [base, field], target: out,
                uniforms: [sp, asWritten(p.th), flick, jitter, jop, asWritten(p.grainOp), 0, 0],
            });
            return out;
        },
        dispose() { field?.destroy(); field = null; },
    };
};
export const CRT = { crtStatic, scanLines };
//# sourceMappingURL=crt.js.map