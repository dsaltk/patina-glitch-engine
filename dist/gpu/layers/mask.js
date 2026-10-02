/* Noise Mask and Blue Screen, from svg/layers/mask.ts: a luminance cut on the
 * picture as displayed, and what fills it.
 */
import { planNoiseMask, planBlueScreen, BSOD, BSOD_PROMPT, BSOD_BLINK } from "../../svg/plans.js";
import { fx } from "../../svg/fmt.js";
import { asWritten, cycle, discrete } from "../smil.js";
import { hexRGB } from "./common.js";
/* Noise Mask: where the cut passes, an opaque dark wash with the picture's
   own colours boosted into film grain on top. The grain's seed steps through
   eight fields every 0.63s, which is the effect, not a flaw. */
const NOISE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  if (!inside(u)) { return base; }
  let gt = unpremul(at(t1, u));
  let cut = sat3(gt.rgb * U[0].x + U[0].y);
  let m = dot(cut, vec3f(0.2125, 0.7154, 0.0721)) * gt.a;
  if (m <= 0.0) { return base; }
  let n = turb(u32(U[1].x), u, vec2f(U[0].z), 2, true);
  let spk = sat(14.0 * dot(n.rgb, vec3f(0.34, 0.33, 0.33)) + U[0].w);
  let gf = unpremul(at(t2, u));
  let boosted = premul(vec4f(sat3(gf.rgb * 2.0 + 0.13), gf.a)) * spk;
  let layer = overP(vec4f(8.0 / 255.0, 8.0 / 255.0, 12.0 / 255.0, 1.0), boosted);
  return overP(base, layer * m);
}`;
const SEEDS = [1, 3, 5, 7, 9, 11, 13, 15];
const noiseMask = (key, s0) => {
    const p = planNoiseMask(s0.ctx);
    const slots = SEEDS.map((sd) => s0.noise.slot(sd));
    return {
        key,
        animated: true,
        inner: false,
        draw(s, t, base) {
            const slot = discrete(cycle(t, 0.63) ?? 0, slots);
            const out = s.e.take();
            s.e.run({
                key: "noiseMask", code: NOISE, textures: [base, s.gateT, s.gateFull], target: out, noise: true,
                uniforms: [Number(fx(p.slope, 3)), Number(fx(p.intercept, 3)), asWritten(p.freqT / 1000, 3), asWritten(p.aIntH / 100), slot, 0, 0, 0],
            });
            return out;
        },
    };
};
/* Blue Screen: the stop screen, shown where the picture's luma falls past a
   hard cut. The screen itself is drawn per frame — its cursor blinks. */
const BLUE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  if (!inside(u)) { return base; }
  let l = luma(unpremul(at(t1, u)).rgb);
  let m = dot(vec3f(sat(l * U[0].x + U[0].y)), vec3f(0.2125, 0.7154, 0.0721));
  return overP(base, at(t2, u) * m);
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
            e.run({ key: "blueScreen", code: BLUE, textures: [base, s.gateT, screen], target: out,
                uniforms: [Number(fx(p.slope, 3)), Number(fx(p.intercept, 3))] });
            e.release(screen);
            return out;
        },
    };
};
export const MASK = { noiseMask, blueScreen };
//# sourceMappingURL=mask.js.map