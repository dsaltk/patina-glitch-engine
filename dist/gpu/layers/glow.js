/* Liquid Glow and Glow / Bloom, from svg/layers/glow.ts: the two layers that
 * emit only light and screen it over the frame.
 */
import { planLiquidGlow, planGlowBloom } from "../../svg/plans.js";
import { fx } from "../../svg/fmt.js";
import { HQ, bloom, toLinear } from "../hq.js";
import { blur } from "../ops.js";
import { hexRGB } from "./common.js";
/* Liquid Glow as flowing light contours.

   The SVG posterises the picture, takes a Laplacian of the bands and
   warps it with turbulence: the lines trace every pixel step, come out
   fat on gentle gradients and vanish on steep ones, and the boil restarts
   each loop. Here:

   the picture as displayed becomes a smooth luma field once (a Gaussian
   over about two art pixels), so contours follow the painted forms, not the
   pixel grid;

   every frame, the lookup into that field is pushed along a curl-noise flow
   that evolves in time (Wiggle is its reach, Flow a constant drift, Speed
   its rate), and the level value marches with time, so each line glides
   across the levels instead of sitting still;

   each isoline is drawn at a constant width in device pixels from its
   distance |fract(f) - 0.5| / fwidth(f), antialiased, with a white-hot core
   and an analytic exponential halo from the same distance: no per-frame
   blur. Flat regions, where fwidth vanishes and lines would fatten into
   blobs, are faded out;

   the tint is the seed's, nudged in hue band by band like a thermal ramp,
   and it is added in linear light through the shoulder. */
const LG_LUMA = HQ + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let l = luma(unpremul(at(t0, user(i.pos))).rgb);
  return vec4f(l, l, l, 1.0);
}`;
const LG_DRAW = HQ + /* wgsl */ `
fn shoulder(c: vec3f) -> vec3f {
  let s = 0.78;
  let m = max(c.r, max(c.g, c.b));
  if (m <= s) { return c; }
  let fm = s + (1.0 - s) * (1.0 - exp(-(m - s) / (1.0 - s)));
  return mix(c * (fm / m), vec3f(fm), sat((m - 1.0) * 0.6));
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  let tm = F.time * U[0].w;
  /* The flow: curl noise, two scales, plus Flow's constant drift. */
  let c1 = curl2(u * 0.010, tm * 0.25);
  let c2 = curl2(u * 0.026 + 7.0, tm * 0.4);
  let q = u + (c1 * 0.7 + c2 * 0.3) * (U[0].y / 3.0) + vec2f(0.6, -0.8) * U[0].z * sin(tm * 0.15);
  let f = atC(t1, clamp(q, vec2f(0.0), F.user)).r * U[0].x + tm * 0.12;
  let fw = max(fwidth(f), 1e-5);
  let dpx = abs(fract(f + 0.5) - 0.5) / fw;
  let w = U[1].w;
  let line = 1.0 - smoothstep(w - 0.75, w + 0.75, dpx);
  let core = 1.0 - smoothstep(w * 0.35 - 0.5, w * 0.35 + 0.5, dpx);
  let halo = exp(-dpx / U[2].x) * 0.25;
  /* No lines where the field is flat (they would fatten into blobs), and
     none where they crowd closer than a few pixels (they would alias into
     a grey). fw * k is the level change per art unit. */
  let gate = smoothstep(0.004, 0.03, fw * F.k) * (1.0 - smoothstep(0.12, 0.3, fw));
  let band = floor(f);
  let tint = hueRotateM(U[1].xyz, (fract(band * 0.618) - 0.5) * 40.0);
  let light = (tint * (line + halo) + vec3f(1.0) * core * 0.35) * U[2].y * gate;
  let lb = toLin(base);
  let a = max(lb.a, 1e-4);
  let out = shoulder(lb.rgb / a + light);
  return vec4f(enc3(out) * lb.a, lb.a);
}`;
const liquidGlow = (key, s0) => {
    const p = planLiquidGlow(s0.ctx);
    const prm = s0.effects.liquidGlow.params;
    const glow = (prm.glow ?? 55) / 100;
    const speed = (prm.speed ?? 50) / 50;
    const tint = hexRGB(rgbHex(p.tint)).map((c) => Math.pow(c, 2.2));
    let field = null;
    const build = (s) => {
        /* A smooth field: luma, blurred over a few art pixels, so contours
           follow the painted forms instead of every pixel step. */
        const l = s.e.take();
        s.e.run({ key: "lgLuma", code: LG_LUMA, textures: [s.gateFull], target: l });
        field = blur(s.e, l, 5, 5);
        s.e.release(l);
    };
    return {
        key,
        animated: true,
        inner: false,
        prepare(s) { if (!field)
            build(s); },
        draw(s, _t, base) {
            if (!field)
                build(s);
            const e = s.e;
            const out = e.take();
            /* Line width and halo in device pixels, so the lines are hairlines
               at any display size; the halo widens with Glow. */
            const lw = Math.max(0.9, 0.55 * e.k);
            const k = Math.sqrt(s.additive);
            e.run({ key: "lgDraw", code: LG_DRAW, textures: [base, field], target: out, uniforms: [
                    p.bands, p.dispWig * 0.6, p.dispFlow, speed,
                    ...tint, lw,
                    lw * (2 + 6 * glow), (0.35 + 1.2 * glow) * k, 0, 0,
                ] });
            return out;
        },
        dispose() { field?.destroy(); field = null; },
    };
};
/** "rgb(r,g,b)" to "#rrggbb". */
function rgbHex(c) {
    const m = /rgb\((\d+),(\d+),(\d+)\)/.exec(c);
    if (!m)
        return c;
    return "#" + [m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, "0")).join("");
}
/* Glow / Bloom, as a lens blooms.

   The SVG thresholds the picture, blurs it with one Gaussian and screens it
   in sRGB, which washes the frame toward grey. Here the treated picture goes
   to linear light, through a soft-knee threshold, and down a mip pyramid
   (Jimenez's 13-tap down, tent up), so the halo has the long tail of real
   glass: tight and hot at the core, faint and wide at the edge. It is ADDED
   in linear light, and the sum goes through a hue-preserving shoulder that
   lets the brightest cores burn toward white instead of clipping to a flat
   channel-coloured plate.

   Radius picks the pyramid's depth and how much the coarse levels carry;
   threshold is the knee; intensity the gain. The light breathes slowly
   (about 3% over seven seconds) so a still frame and a moving one read as
   the same piece. */
const BLOOM_MERGE = HQ + /* wgsl */ `
fn shoulder(c: vec3f) -> vec3f {
  let s = 0.78;
  let m = max(c.r, max(c.g, c.b));
  if (m <= s) { return c; }
  let fm = s + (1.0 - s) * (1.0 - exp(-(m - s) / (1.0 - s)));
  let scaled = c * (fm / m);
  /* Energy past white desaturates the core, as film and sensors do. */
  let over = sat((m - 1.0) * 0.6);
  return mix(scaled, vec3f(fm), over);
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  let b = atC(t1, u);
  let breath = 1.0 + 0.03 * sin(F.time * 0.9) + 0.015 * sin(F.time * 2.3 + 1.0);
  let lb = toLin(base);
  let lin = lb.rgb + b.rgb * U[0].x * breath;
  let a = max(lb.a, sat(b.a * U[0].x));
  let out = shoulder(lin / max(a, 1e-4));
  return vec4f(enc3(out) * a, a);
}`;
const glowBloom = (key, s0) => {
    const p = planGlowBloom(s0.ctx);
    /* radius 1..50 (r = radius / 2 in user units) -> 4..7 levels. */
    const radius = s0.effects.glowBloom?.params.radius ?? 15;
    const levels = 4 + Math.min(3, Math.floor(radius / 14));
    const spread = 0.6 + Math.min(0.3, radius / 160);
    /* Each level adds the one beneath at `spread`, so the pyramid's total gain
       is a geometric sum: divide it out, or radius would brighten as well as
       widen. */
    let energy = 0;
    for (let l = 0; l < levels; l++)
        energy += Math.pow(spread, l);
    /* The threshold is an sRGB luma 0..1. The pyramid works on the HDR
       expansion, where white is 6: 0 blooms the whole frame faintly, the
       default 80 catches only near-whites and lit colour, 255 only white. */
    const th = 0.25 + 4.5 * p.tNorm * p.tNorm + 1.2 * p.tNorm;
    /* intensity 1..100 -> gain. The additive share keeps a stack of light
       layers from summing to white, as in the SVG. */
    const intensity = (s0.effects.glowBloom?.params.intensity ?? 60) / 100;
    let halo = null;
    const build = (s) => {
        const lin = toLinear(s.e, s.gateT, 1, 6);
        halo = bloom(s.e, lin, { threshold: th, knee: Math.max(0.05, th * 0.6), levels, spread });
        s.e.release(lin);
    };
    return {
        key,
        animated: true,
        inner: false,
        prepare(s) { if (!halo)
            build(s); },
        draw(s, _t, base) {
            if (!halo)
                build(s);
            const out = s.e.take();
            const gain = (0.1 + 0.9 * intensity) * Math.sqrt(s.additive) / energy;
            s.e.run({ key: "bloomMerge", code: BLOOM_MERGE, textures: [base, halo], uniforms: [gain], target: out });
            return out;
        },
        dispose() { halo?.destroy(); halo = null; },
    };
};
export const GLOW = { liquidGlow, glowBloom };
//# sourceMappingURL=glow.js.map