/* Noise Mask and Blue Screen, from svg/layers/mask.ts: a luminance cut on the
 * picture as displayed, and what fills it.
 */
import { planNoiseMask, planBlueScreen, BSOD, BSOD_PROMPT, BSOD_BLINK, NOISE_COLORS } from "../../svg/plans.js";
import { fx } from "../../svg/fmt.js";
import { asWritten, cycle, discrete } from "../smil.js";
import { bakeField } from "../ops.js";
import { hexRGB } from "./common.js";
import { HQ } from "../hq.js";
/* Noise Mask: where the cut passes, an opaque dark wash with the picture's
   own colours boosted into film grain on top. The grain's seed steps through
   eight fields every 0.63s, which is the effect, not a flaw, and since there
   are only eight, they are baked, four to a texture (t3, t4), and the frame
   picks one: U[1] = (texture, channel). */
const GRAIN8 = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  var o = vec4f(0.0);
  for (var k = 0; k < 4; k++) {
    let n = turbN(u32(U[1][k]), u, vec2f(U[0].x), i32(U[0].y), true, 3u);
    o[k] = dot(n.rgb, U[0].z * vec3f(0.34, 0.33, 0.33) + U[0].w * vec3f(0.213, 0.715, 0.072));
  }
  return o;
}`;
/** Eight seeds' grain baked into two textures: the 0.34/0.33/0.33 alpha
 *  weights (Noise Mask) or the saturate-0 grey (Map Collage). */
export function bakeGrain8(e, slots, freq, octaves, grey) {
    const w = grey ? [0, 1] : [1, 0];
    return [0, 4].map((at) => bakeField(e, "grain8", GRAIN8, [freq, octaves, w[0], w[1], ...slots.slice(at, at + 4)]));
}
/* Which baked grain is showing at time t. */
export const pickGrain = /* wgsl */ `
fn grainAt(a: texture_2d<f32>, b: texture_2d<f32>, pos: vec4f, which: vec2f) -> f32 {
  let p = vec2i(pos.xy);
  let v = select(textureLoad(a, p, 0), textureLoad(b, p, 0), which.x > 0.5);
  return v[i32(which.y)];
}`;
/* Noise Mask as a mezzotint.

   The SVG fills the cut with a dark wash and lays the picture's boosted
   colours over it through a turbulence speckle that steps through eight
   fields. The idea is right (the region is rebuilt out of grain) but the
   grain is lattice noise and the cut follows every pixel. Here the region is
   rebuilt as a stipple: smooth value-noise grain, sized in art pixels (Grain
   is its size, never under 1.5 device pixels so it never fizzes), inked
   where the grain clears a level. As in the SVG the region is REPLACED by
   a near-black ground and the picture survives only in the specks, so the
   density is Amount's (sparse at low amounts, as the SVG's speckle cut
   is), nudged by the picture's brightness so the specks still hold some
   tone. The dots carry the picture's colour, boosted. The gate is the SVG's
   luminance cut, softened over a few art pixels so the region has an edge
   rather than a pixel staircase, and the grain re-rolls 12 times a second,
   film's boil rather than a strobe. */
const NOISE = HQ + /* wgsl */ `
fn vnoise(p: vec2f, s: f32) -> f32 {
  let i = floor(p);
  let f = p - i;
  let w = f * f * (3.0 - 2.0 * f);
  let a = h21(i + s);
  let b = h21(i + vec2f(1.0, 0.0) + s);
  let c = h21(i + vec2f(0.0, 1.0) + s);
  let d = h21(i + vec2f(1.0, 1.0) + s);
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}
fn cutAt(u: vec2f) -> f32 {
  let gt = unpremul(at(t1, u));
  let cut = sat3(gt.rgb * U[0].x + U[0].y);
  return dot(cut, vec3f(0.2125, 0.7154, 0.0721)) * gt.a;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  let gs = max(U[0].z, 1.5 / F.k);
  let fr = floor(F.time * 12.0);
  let q = u / gs + h22(vec2f(fr, 3.0)) * 97.0;
  let n = 0.6 * vnoise(q, fr * 1.7) + 0.4 * vnoise(q * 2.03 + 11.0, fr * 2.9);
  /* fwidth before any branch: derivatives need uniform control flow. */
  let aa = fwidth(n) * 0.9 + 1e-4;
  if (!inside(u)) { return base; }
  /* The cut, averaged over a small disc and re-sharpened: an edge, not a
     staircase. */
  var m = cutAt(u) * 0.4;
  let r = 1.2;
  m += (cutAt(u + vec2f(r, 0.0)) + cutAt(u - vec2f(r, 0.0)) + cutAt(u + vec2f(0.0, r)) + cutAt(u - vec2f(0.0, r))) * 0.15;
  m = smoothstep(0.25, 0.75, m);
  if (m <= 0.0) { return base; }
  let gf = unpremul(at(t2, u));
  let L = luma(gf.rgb);
  let level = 1.0 - sat(U[0].w + 0.25 * (L - 0.5));
  let dt = smoothstep(level - aa, level + aa, n);
  /* U[1].w = 1 for a coloured grain: the picture's luma, boosted and
     clamped first so the hue never drifts, carried in the plan's ink
     (U[1].xyz), on the same hue pushed nearly black (U[2]). U[3].xy is
     the plan's lift, scaled as this paint scales Mono's (2 / 0.13 here
     is 1.5 / 0.08). */
  let mono = sat3(gf.rgb * 1.5 + 0.08);
  let tinted = U[1].xyz * sat(L * U[3].x + U[3].y);
  let ink = select(mono, tinted, U[1].w > 0.5);
  let ground = select(vec3f(8.0, 8.0, 12.0) / 255.0, U[2].xyz, U[1].w > 0.5);
  let col = mix(ground, ink, dt);
  return overP(base, vec4f(col, 1.0) * m);
}`;
const noiseMask = (key, s0) => {
    const p = planNoiseMask(s0.ctx);
    const tint = NOISE_COLORS[p.color];
    return {
        key,
        animated: true,
        inner: false,
        draw(s, _t, base) {
            const out = s.e.take();
            /* freqT 350..1400 thousandths of a cycle per unit -> grain of
               2.9..0.7 art px. Amount biases the stipple's density. */
            const gs = 1000 / p.freqT;
            s.e.run({
                key: "noiseMask2", code: NOISE, textures: [base, s.gateT, s.gateFull], target: out,
                /* amount 0..1 -> a speck density of about 8..55%. */
                uniforms: [Number(fx(p.slope, 3)), Number(fx(p.intercept, 3)), gs, 0.08 + 0.47 * p.amount,
                    ...(tint ? [...tint.ink.map((k) => k / 1000), 1] : [0, 0, 0, 0]),
                    ...(tint ? [...hexRGB(tint.ground), 0] : [0, 0, 0, 0]),
                    ...(tint ? [(tint.lift[0] / 1000) * 0.75, (tint.lift[1] / 1000) * (0.08 / 0.13), 0, 0] : [0, 0, 0, 0])],
            });
            return out;
        },
    };
};
/* Blue Screen: the stop screen, shown where the picture's luma falls past a
   hard cut. The screen itself is drawn per frame: its cursor blinks. */
/* The screen breaks through in text mode. A stop screen is an 80 x 25
   character display, so the cut is taken per character cell (the cell's
   average luma, from five taps), not per pixel: the crash arrives in
   blocks of text cells, as a framebuffer fails. Cells near the threshold
   are dithered by a 4x4 Bayer matrix on the cell grid, so the boundary is
   ragged and digital instead of a contour. The fill bleeds a little to the
   right and its edge picks up a faint chroma delay, so the blue sits IN
   the video signal rather than pasted over it. U[0] = (slope, icept,
   cell w, cell h). */
const BLUE = HQ + /* wgsl */ `
fn cellCut(c: vec2f) -> f32 {
  let cw = U[0].zw;
  let o = c * cw;
  var l = 0.0;
  l += luma(unpremul(at(t1, o + cw * vec2f(0.5, 0.5))).rgb) * 0.4;
  l += luma(unpremul(at(t1, o + cw * vec2f(0.2, 0.25))).rgb) * 0.15;
  l += luma(unpremul(at(t1, o + cw * vec2f(0.8, 0.25))).rgb) * 0.15;
  l += luma(unpremul(at(t1, o + cw * vec2f(0.2, 0.75))).rgb) * 0.15;
  l += luma(unpremul(at(t1, o + cw * vec2f(0.8, 0.75))).rgb) * 0.15;
  return sat(l * U[0].x + U[0].y);
}
fn bayer(c: vec2f) -> f32 {
  let x = u32(c.x) & 3u;
  let y = u32(c.y) & 3u;
  var m = array<f32, 16>(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (m[y * 4u + x] + 0.5) / 16.0;
}
fn cellOn(c: vec2f) -> f32 {
  let v = cellCut(c);
  return step(bayer(c), smoothstep(0.2, 0.8, v));
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  if (!inside(u)) { return base; }
  let cw = U[0].zw;
  let c = floor(u / cw);
  let f = u / cw - c;
  let m0 = cellOn(c);
  /* Bleed: the cell to the left spills a short way into this one. */
  let left = cellOn(c - vec2f(1.0, 0.0));
  let bleed = left * (1.0 - smoothstep(0.0, 0.35, f.x)) * 0.55;
  let m = max(m0, bleed);
  if (m <= 0.0) { return base; }
  var scr = at(t2, u);
  /* The edge's chroma delay: red lags behind the blue. */
  let edge = abs(m0 - left) * (1.0 - smoothstep(0.0, 0.25, f.x));
  scr = vec4f(scr.r * (1.0 - edge * 0.6), scr.g, min(1.0, scr.b + edge * 0.15), scr.a);
  return overP(base, scr * m);
}`;
const SCREEN = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f { return vec4f(U[0].xyz, 1.0); }`;
const BOX = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let r = U[1];
  if (u.x < r.x || u.y < r.y || u.x > r.x + r.z || u.y > r.y + r.w) { return textureLoad(t0, vec2i(i.pos.xy), 0); }
  return vec4f(U[0].xyz, 1.0);
}`;
const blueScreen = (key, s0) => {
    const p = planBlueScreen(s0.ctx);
    const blue = hexRGB(BSOD);
    const white = [1, 1, 1];
    return {
        key,
        animated: p.text !== null,
        inner: true,
        draw(s, t, base) {
            const e = s.e;
            const sw = s.ctx.sw;
            let screen = e.take();
            e.run({ key: "bsod", code: SCREEN, uniforms: blue, target: screen });
            const tx = p.text;
            if (tx) {
                const fs = asWritten(tx.fs, 1);
                const boxed = e.take();
                e.run({ key: "bsodBox", code: BOX, textures: [screen], target: boxed,
                    uniforms: [...hexRGB("#aaaaaa"), 0, asWritten(tx.boxX, 1), asWritten(tx.boxY, 1), asWritten(tx.boxW, 1), asWritten(tx.boxH, 1)] });
                e.release(screen);
                screen = boxed;
                const a = s.glyphs.atlas(fs, false);
                const adv = a.advance * fs / (a.fontPx / e.k);
                const prompt = `${BSOD_PROMPT} _`;
                const px = asWritten(sw / 2, 1) - (adv * prompt.length) / 2;
                const py = asWritten(tx.promptY, 1);
                /* The cursor: 1 for the first half of each blink, 0 for the second. */
                const on = discrete(cycle(t, BSOD_BLINK) ?? 0, [1, 1, 0, 0], [0, 0.5, 0.5, 1]);
                s.glyphs.draw(a, [
                    { x: asWritten(sw / 2, 1), y: asWritten(tx.boxY + tx.boxH * 0.75, 1), size: fs, text: "Windows", anchor: "middle", fill: blue, opacity: 1 },
                    ...tx.lines.map((l) => ({ x: asWritten(l.x, 1), y: asWritten(l.y, 1), size: fs, text: l.line, fill: white, opacity: 1 })),
                    { x: px, y: py, size: fs, text: `${BSOD_PROMPT} `, fill: white, opacity: 1 },
                    { x: px + adv * (prompt.length - 1), y: py, size: fs, text: "_", fill: white, opacity: on },
                ], screen);
            }
            const out = e.take();
            /* Text cells: the stop screen's own character size. */
            const fs = p.text ? p.text.fs : Math.max(6, s.ctx.sw * 0.0245);
            e.run({ key: "blueScreen2", code: BLUE, textures: [base, s.gateT, screen], target: out,
                uniforms: [Number(fx(p.slope, 3)), Number(fx(p.intercept, 3)), fs * 0.6, fs * 1.1] });
            e.release(screen);
            return out;
        },
    };
};
export const MASK = { noiseMask, blueScreen };
//# sourceMappingURL=mask.js.map