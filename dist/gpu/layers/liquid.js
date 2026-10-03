/* Liquid Flow as acid.

   The region the plan gates (its seeded radial falloff times low noise) is
   where the picture dissolves. Not chrome, not oil: the lo-fi version.

   The picture is pulled along a slow warp field, but every offset snaps to
   whole art pixels, so the flow moves in blocky shears, like a stream
   being mis-decoded, not a smooth lens. Its luminance is cut into a few
   hard bands, and the bands are coloured by cycling the picture's own hue
   around the wheel, band by band, on the GIF beat: palette cycling, the
   oldest animation trick there is. Warp is how far it shears, Detail the
   field's scale, Fringe a hard red / blue offset at the band edges, Holo
   how far the colours cycle away from the picture's own, Haze how many
   bands (fewer is harsher), Speed the cycle rate.
*/
import { planLiquidFlow } from "../../svg/plans.js";
import { HQ } from "../hq.js";
/* The region gate: a centred radial falloff times a thresholded low noise,
   the SVG's construction, on smooth noise. */
const REGION = HQ + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  if (!inside(u)) { return vec4f(0.0); }
  let r = length((u / F.user - 0.5) / 0.72);
  let g = 1.0 - clamp((r - 0.3) / 0.7, 0.0, 1.0);
  let n = 0.5 + 0.5 * fbm3(vec3f(u * 0.006, U[0].x), 3);
  let reg = smoothstep(0.32, 0.62, n);
  let m = g * reg;
  return vec4f(m, m, m, 1.0);
}`;
const ACID = HQ + /* wgsl */ `
fn bandCol(c: vec3f, band: f32, shift: f32, holo: f32) -> vec3f {
  let rot = hueRotateM(c, band * 67.0 + shift);
  let pushed = sat3(saturateM(sat3(rot), 1.0 + 1.6 * holo) * 1.15);
  return mix(c, pushed, holo);
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  let m = at(t2, u).r;
  if (m <= 0.02) { return base; }
  let warp = U[0].x;
  let sc = U[0].y;
  let rate = U[0].z;
  let sd = U[0].w;
  let fringe = U[1].x;
  let holo = U[1].y;
  let bands = U[1].z;
  let t = F.time;
  /* Blocky shear: the warp is evaluated per 4-px block and snapped. */
  let blk = floor(u / 4.0) * 4.0 + 2.0;
  let w = vec2f(fbm3(vec3f(blk * sc, sd + t * 0.15 * rate), 2), fbm3(vec3f(blk * sc + 7.3, sd + t * 0.15 * rate), 2));
  let off = floor(w * warp + 0.5);
  let q = clamp(u + off, vec2f(0.0), F.user);
  let pc = unpremul(at(t1, q));
  let l = luma(pc.rgb);
  let band = floor(l * bands);
  let shift = floor(t * rate * 4.0) * 360.0 / 7.0;
  var col = bandCol(pc.rgb, band, shift, holo);
  /* Fringe: at band edges red and blue jump apart by whole pixels. */
  let lr = luma(unpremul(at(t1, q + vec2f(1.0, 0.0))).rgb);
  if (floor(lr * bands) != band) {
    let a = unpremul(at(t1, q + vec2f(-2.0 * fringe - 1.0, 0.0)));
    let b = unpremul(at(t1, q + vec2f(2.0 * fringe + 1.0, 0.0)));
    col = vec3f(bandCol(a.rgb, band, shift, holo).r, col.g, bandCol(b.rgb, band, shift, holo).b);
  }
  /* Hard edge on the region: in, or out, on a dither. */
  let bx = u32(i.pos.x) & 3u;
  let by = u32(i.pos.y) & 3u;
  var bm = array<f32, 16>(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  let keep = step((bm[by * 4u + bx] + 0.5) / 16.0, smoothstep(0.1, 0.6, m));
  return mix(base, vec4f(col * pc.a, pc.a), keep);
}`;
const liquidFlow = (key, s0) => {
    const p = planLiquidFlow(s0.ctx);
    const prm = s0.effects.liquidFlow.params;
    const n = (k, d) => (prm[k] ?? d) / 100;
    const warp = n("warp", 55), detail = n("detail", 45), fringe = n("fringe", 55);
    const holo = n("holo", 65), haze = n("haze", 45), speed = n("speed", 50);
    const seed = (p.fseed % 97) * 0.37;
    let mask = null;
    return {
        key,
        animated: true,
        inner: false,
        prepare(s) {
            mask ?? (mask = s.e.texture(s.e.W, s.e.H));
            s.e.run({ key: "lfRegion2", code: REGION, uniforms: [seed], target: mask });
        },
        draw(s, _t, base) {
            const e = s.e;
            if (!mask) {
                mask = e.texture(e.W, e.H);
                e.run({ key: "lfRegion2", code: REGION, uniforms: [seed], target: mask });
            }
            const out = e.take();
            /* warp -> up to ~26 art px of shear; detail -> a field of ~120..35
               units; haze -> 7..3 bands. */
            e.run({ key: "lfAcid", code: ACID, textures: [base, s.gateT, mask], target: out,
                uniforms: [3 + 23 * warp, 1 / (120 - 85 * detail), 0.4 + 1.6 * speed, seed,
                    fringe, 0.35 + 0.65 * holo, Math.round(7 - 4 * haze), 0] });
            return out;
        },
        dispose() { mask?.destroy(); mask = null; },
    };
};
export const LIQUID = { liquidFlow };
//# sourceMappingURL=liquid.js.map