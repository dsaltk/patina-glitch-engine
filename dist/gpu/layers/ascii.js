/* ASCII Art (dotScreen), from svg/layers/ascii.ts.
 *
 * The SVG tiles three glyph patterns, gates each by a luminance band, and
 * paints the neon-pushed picture through the union — all inside a region
 * gate that picks a colour family (or a luminance end). Here the same tiles,
 * glyph for glyph, are looked up per pixel against an atlas rasterised at
 * display size, so the letters stay crisp however large the piece is shown.
 */
import { planAscii, bandTableValues, RAMP, BACKDROP } from "../../svg/plans.js";
import { asWritten, cycle, linear } from "../smil.js";
import { hexRGB } from "./common.js";
/* feFuncR type="table" over 16 entries, the interpolating kind. Tables live
   in U from `at`, four entries per vec4. */
const TABLE = /* wgsl */ `
fn table16(v: f32, at: i32) -> f32 {
  let x = clamp(v, 0.0, 1.0) * 15.0;
  let k = min(i32(floor(x)), 14);
  let a = U[at + k / 4][k % 4];
  let b = U[at + (k + 1) / 4][(k + 1) % 4];
  return a + (b - a) * (x - f32(k));
}`;
/* Region gate R and the glyph field, from the lean gate (t0), and the neon
   picture from the full one (t1); glyph cells in s0, atlas in t2.
   U[0] = (cellW, cellH, baseY, scale), U[1] = (pad, ascent, cellAW, cellAH),
   U[2] = (veil, backdrop rgb), U[3..6] region table, U[7..18] three band
   tables, U[19..21] tiles (offset, cols, rows, 0). */
const FIELD = TABLE + /* wgsl */ `
fn glyphCov(b: i32, u: vec2f) -> f32 {
  let cw = U[0].x;
  let ch = U[0].y;
  let tile = U[19 + b];
  let cols = i32(tile.y);
  let rows = i32(tile.z);
  let cx = i32(floor(u.x / cw));
  let cy = i32(floor(u.y / ch));
  let tx = ((cx % cols) + cols) % cols;
  let ty = ((cy % rows) + rows) % rows;
  var cov = 0.0;
  /* This cell's glyph, and the descender of the one above it — a pattern
     tile clips at its own edge, so only within the tile. */
  for (var k = 0; k < 2; k++) {
    let row = ty - k;
    if (row < 0) { break; }
    let idx = i32(tile.x) + (row * cols + tx) * 2;
    let ax = s0[idx];
    if (ax < 0.0) { continue; }
    let origin = vec2f(f32(cx) * cw, f32(cy - k) * ch + U[0].z);
    let l = (u - origin) * U[0].w + vec2f(U[1].x, U[1].x + U[1].y);
    if (l.x < 0.0 || l.y < 0.0 || l.x >= U[1].z || l.y >= U[1].w) { continue; }
    let sz = vec2f(textureDimensions(t2));
    cov = max(cov, textureSampleLevel(t2, sL, (vec2f(ax, s0[idx + 1]) + l) / sz, 0.0).a);
  }
  return cov;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  if (!inside(u)) { return vec4f(0.0); }
  let g = unpremul(at(t0, u));
  let l = luma(g.rgb);
  var a = 0.0;
  for (var b = 0; b < 3; b++) {
    let gate = table16(l, 7 + b * 4);
    if (gate <= 0.0) { continue; }
    let c = glyphCov(b, u) * gate;
    a = a + c - a * c;
  }
  let f = unpremul(at(t1, u));
  let neon = sat3(0.62 * pow(sat3(saturateM(f.rgb, 2.2)), vec3f(0.38)) + 0.3);
  var o = premul(vec4f(neon, f.a)) * a;
  /* The veil knocks the region back for the luminance targets. */
  if (U[2].x > 0.5) { o = overP(vec4f(U[2].yzw, 1.0) * 0.55, o); }
  return o;
}`;
const REGION = TABLE + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let g = unpremul(at(t0, u));
  var v = 0.0;
  if (U[0].x > 0.5) {
    v = luma(g.rgb);
  } else {
    let r = sat3(hueRotateM(g.rgb, -U[0].y));
    v = sat(r.r - 0.5 * r.g - 0.5 * r.b);
  }
  let m = table16(v, 1);
  return vec4f(m, m, m, 1.0);
}`;
/* The group over the frame: field, twinklers, all through the region. */
const PLACE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  let g = overP(at(t1, u), at(t2, u));
  return overP(base, g * at(t3, u).r);
}`;
const dotScreen = (key, s0) => {
    const p = planAscii(s0.ctx);
    const luma = p.target === "dark" || p.target === "bright";
    const bands = [bandTableValues(p.hi, 1001), bandTableValues(p.lo, p.hi), bandTableValues(0, p.lo)];
    const region = bandTableValues(p.regionLo, p.regionHi);
    const glyphRuns = p.twinklers.map((tw) => ({ ...tw, dur: asWritten(tw.dur / 100), begin: -asWritten(tw.begin / 100) }));
    let field = null;
    let mask = null;
    let atlas = null;
    const build = (s) => {
        const e = s.e;
        atlas = s.glyphs.atlas(p.fontPx, true, 0.16);
        const a = atlas;
        /* Cells as atlas origins, -1 for an empty cell. */
        const cells = [];
        const tiles = [];
        for (const t of p.tiles) {
            tiles.push(cells.length, t.cols, t.rows, 0);
            for (const g of t.glyphs) {
                const c = g < 0 ? null : s.glyphs.cell(a, RAMP[g]);
                cells.push(c ? c[0] : -1, c ? c[1] : -1);
            }
        }
        const buf = e.storage(new Float32Array(cells));
        field = e.take();
        e.run({
            key: "asciiField", code: FIELD, textures: [s.gateT, s.gateFull, a.tex], storage: [buf], target: field,
            uniforms: [
                /* Atlas pixels per user unit is the last of these. */
                p.cellW, p.cellH, p.baseY, a.fontPx / p.fontPx,
                a.pad, a.ascent, a.cellW, a.cellH,
                luma ? 1 : 0, ...hexRGB(BACKDROP),
                ...region,
                ...bands[0], ...bands[1], ...bands[2],
                ...tiles,
            ],
        });
        e.later(() => buf.destroy());
        mask = e.take();
        e.run({ key: "asciiRegion", code: REGION, textures: [s.gateT], target: mask,
            uniforms: [luma ? 1 : 0, p.hue, 0, 0, ...region] });
    };
    const fill = [0xe8 / 255, 0xf4 / 255, 1];
    const halo = { rgb: hexRGB(BACKDROP), opacity: 0.4 };
    return {
        key,
        animated: glyphRuns.length > 0,
        inner: false,
        prepare(s) { if (!field)
            build(s); },
        draw(s, t, base) {
            if (!field)
                build(s);
            const e = s.e;
            const tw = e.take();
            s.glyphs.draw(atlas, glyphRuns.map((g) => ({
                x: g.x, y: g.y, size: p.fontPx, text: RAMP[g.g], fill, halo,
                opacity: linear(cycle(t, g.dur, g.begin) ?? 0, [0, 1, 0, 1, 0], [0, 0.25, 0.5, 0.75, 1]),
            })), tw, true);
            const out = e.take();
            e.run({ key: "asciiPlace", code: PLACE, textures: [base, field, tw, mask], target: out });
            e.release(tw);
            return out;
        },
        dispose() { field?.destroy(); mask?.destroy(); field = mask = null; atlas = null; },
    };
};
export const ASCII = { dotScreen };
//# sourceMappingURL=ascii.js.map