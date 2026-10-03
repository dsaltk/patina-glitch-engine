/* ASCII Art (dotScreen), from svg/layers/ascii.ts.
 *
 * The SVG tiles three glyph patterns, gates each by a luminance band, and
 * paints the neon-pushed picture through the union, all inside a region
 * gate that picks a colour family (or a luminance end). Here the same tiles,
 * glyph for glyph, are looked up per pixel against an atlas rasterised at
 * display size, so the letters stay crisp however large the piece is shown.
 */
import { planAscii, bandTableValues, RAMP, BACKDROP } from "../../svg/plans.js";
import { asWritten, cycle, linear } from "../smil.js";
import { hexRGB } from "./common.js";
import { HQ } from "../hq.js";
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
  /* This cell's glyph, and the descender of the one above it; a pattern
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
/* The group over the frame: a terminal breaking.

   Glyphs laid politely over a painting are a tech demo. Here the region is
   cut hard, cell by cell (in or out, nothing soft), and inside it the
   picture is all but blacked out, as if the screen dropped to text mode.
   The glyphs carry the picture's colour crushed and pushed, with no glow.
   And the terminal is unstable: on glitch frames (held for two, rate set by
   Flicker) some rows of characters jump sideways by whole cells, and now
   and then a row flashes inverted, colour ground under black letters.
   U[0] = (backdrop rgb, flicker), U[1] = (cell w, cell h, 0, 0). */
const PLACE = HQ + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  let cw = U[1].x;
  let ch = U[1].y;
  let fl = U[0].w;
  let fh = floor(F.time * 6.0);
  let row = floor(u.y / ch);
  /* Row slips, on glitch frames only. */
  var q = u;
  let glitch = h11(fh * 4.1 + 2.0) < 0.15 + 0.5 * fl;
  if (glitch && h11(row * 1.37 + fh * 7.7) < 0.08 + 0.25 * fl) {
    q.x = q.x + floor((h11(row * 3.3 + fh) - 0.5) * 12.0) * cw;
    q.x = q.x - floor(q.x / F.user.x) * F.user.x;
  }
  /* The region, decided per cell. */
  let cc = (floor(q / vec2f(cw, ch)) + 0.5) * vec2f(cw, ch);
  /* Averaged over the neighbouring cells first, so the terminal arrives
     in solid blocks rather than a checkerboard of single cells. */
  var rs = 0.0;
  for (var j = 0; j < 9; j++) {
    let o = vec2f(f32(j % 3) - 1.0, f32(j / 3) - 1.0) * vec2f(cw * 2.0, ch);
    rs += at(t3, cc + o).r;
  }
  let r = step(0.5, rs / 9.0);
  if (r <= 0.0) { return base; }
  let g = overP(at(t1, q), at(t2, q));
  let gu = unpremul(g);
  var ink = sat3(saturateM(gu.rgb, 1.8) * 1.25 + 0.06);
  let ground = mix(U[0].xyz * 0.6, unpremul(base).rgb, 0.12);
  var col = mix(ground, ink, g.a);
  let inv = glitch && h11(row * 5.9 + fh * 3.1) < 0.03 + 0.06 * fl;
  if (inv) { col = mix(ink * 0.9 + 0.1, vec3f(0.02), g.a); }
  return vec4f(col, 1.0);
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
        animated: true,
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
            const flicker = (s.effects.dotScreen?.params.flicker ?? 50) / 100;
            e.run({ key: "asciiPlace3", code: PLACE, textures: [base, field, tw, mask], target: out,
                uniforms: [...hexRGB(BACKDROP), flicker, p.cellW, p.cellH, 0, 0] });
            e.release(tw);
            return out;
        },
        dispose() { field?.destroy(); mask?.destroy(); field = mask = null; atlas = null; },
    };
};
export const ASCII = { dotScreen };
//# sourceMappingURL=ascii.js.map