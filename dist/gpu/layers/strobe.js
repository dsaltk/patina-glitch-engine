/* Strobe, from svg/layers/strobe.ts: film-speed flicker, black between four
 * showings of the piece, three of them with their own black patches.
 *
 * planStrobe decides the depth and the boil; PATCHES decides each patch
 * set's noise seed and slot, patchFreq its size. The paint draws the same
 * eight 30 ms slots: black on the even ones, the piece as composited on slot
 * 1, and on 3, 5 and 7 the piece as composited with black wherever the
 * treated picture's luma (`look`, what the SVG's patch filters read) plus
 * the Boil-weighted noise falls under the threshold. The composition is
 * never replaced, so every effect stays on screen, as it does in the SVG.
 * The cycle repeats with no pause, as the SVG's does.
 *
 * Every other paint draws on the GIF clock, 12 frames a second. At that rate
 * the 30 ms flicker became a slow blink, so this paint reads the scene's
 * unstepped `now` and runs the slots in real time, as fast as the SVG.
 */
import { planStrobe, patchFreq, PATCHES, SLOT_MS, CYCLE_MS } from "../../svg/plans.js";
import { cycle } from "../smil.js";
/* t0 = the composited frame, t1 = look. U[0] = (mode, depth, boil, freq):
   mode 0 dims the frame by depth, mode 1 lays patches. U[1].x = noise slot.
   The SVG's patch: luma (Rec. 601, as its colour matrix) plus boil/10 x the
   red of a two-octave fractal turbulence, through a twenty-step discrete
   transfer whose first 1 + boil steps pass. */
const STROBE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  if (U[0].x < 0.5) { return base * (1.0 - U[0].y); }
  if (!inside(u)) { return base; }
  let l = dot(at(t1, u).rgb, vec3f(0.299, 0.587, 0.114));
  let n = turbN(u32(U[1].x), u, vec2f(U[0].w), 2, true, 1u).x;
  let v = l + U[0].z / 10.0 * n;
  if (floor(sat(v) * 20.0) <= U[0].z) { return vec4f(0.0, 0.0, 0.0, base.a); }
  return base;
}`;
const strobe = (key, s0) => {
    const p = planStrobe(s0.ctx);
    const freq = patchFreq(s0.ctx.sw) / 1000;
    const slots = PATCHES.map((r) => s0.noise.slot(r.seed));
    return {
        key,
        animated: true,
        inner: false,
        draw(s, _t, base) {
            const at = cycle(s.now, CYCLE_MS / 1000);
            if (at === null)
                return base;
            const slot = Math.min(7, Math.floor((at * CYCLE_MS) / SLOT_MS));
            if (slot === 1)
                return base;
            const r = PATCHES.findIndex((x) => x.slot === slot);
            const out = s.e.take();
            s.e.run({
                key: "strobe", code: STROBE, textures: [base, s.look], target: out, noise: true,
                uniforms: r < 0
                    ? [0, p.depth / 100, 0, 0, 0, 0, 0, 0]
                    : [1, 0, p.boil, freq, slots[r], 0, 0, 0],
            });
            return out;
        },
    };
};
export const STROBE_PAINTS = { strobe };
//# sourceMappingURL=strobe.js.map