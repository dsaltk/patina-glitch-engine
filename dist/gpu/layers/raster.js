/* The order 1-2 overlays from svg/layers/raster.ts: Mirror, VHS Tracking,
 * Block Corrupt, Data Mosh, Halftone Regions, Edge Glow, Frequency Mod.
 *
 * Each is static — none of them animates in the SVG either — so each builds
 * its picture once and the scene composites it in order. Block Corrupt, Data
 * Mosh and Halftone also hand their bodies to #srcTF, as in the SVG.
 */
import { planMirror, planVhs, planBlockCorrupt, planDataMosh, planHalftone, planEdgeGlow, planFreqMod, BACKDROP, } from "../../svg/plans.js";
import { fx } from "../../svg/fmt.js";
import { asWritten } from "../smil.js";
import { blur, COVERAGE } from "../ops.js";
import { drawWindows } from "../windows.js";
import { staticLayer, hexRGB, rgb255 } from "./common.js";
/* Mirror: the look reflected into a slab, or the kaleidoscope's three copies
   painted in order (the last covers the others wherever it is opaque). */
const MIRROR = COVERAGE + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  if (U[0].x > 0.5) {
    let a = at(t0, vec2f(F.user.x - u.x, u.y));
    let b = at(t0, vec2f(u.x, F.user.y - u.y));
    let c = at(t0, F.user - u);
    return overP(overP(a, b), c);
  }
  let cut = U[0].z;
  if (U[0].y > 0.5) {
    let cov = rectCov(u, vec4f(cut, 0.0, F.user.x - cut, F.user.y));
    return at(t0, vec2f(2.0 * cut - u.x, u.y)) * cov;
  }
  let cov = rectCov(u, vec4f(0.0, cut, F.user.x, F.user.y - cut));
  return at(t0, vec2f(u.x, 2.0 * cut - u.y)) * cov;
}`;
const mirror = (key, s0) => {
    const p = planMirror(s0.ctx);
    const u = p.mode === "kaleidoscope" ? [1, 0, 0] : [0, p.horiz ? 1 : 0, p.cut];
    const slab = (s, look) => {
        const out = s.e.take();
        s.e.run({ key: "mirror", code: MIRROR, textures: [look], uniforms: u, target: out });
        return out;
    };
    /* #mirPicL: the same reflection in the lane look, for the lite gate. */
    let lite = null;
    const paint = staticLayer(key, { inner: true, body: true }, (s) => slab(s, s.look));
    return {
        ...paint,
        liteBody: (s) => (lite ?? (lite = slab(s, s.lane))),
        dispose() { paint.dispose?.(); lite?.destroy(); lite = null; },
    };
};
/* VHS Tracking: bands of the source slid sideways, each through the bleed
   filter — red and blue pulled apart, screened back together. Later bands
   paint over earlier ones. Band = (y, h, dx, 0). */
const VHS = COVERAGE + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let n = i32(U[0].x);
  let bo = U[0].y;
  var c = vec4f(0.0);
  for (var b = 0; b < n; b++) {
    let p = U[1 + b];
    let cov = rectCov(u, vec4f(0.0, p.x, F.user.x, p.y));
    if (cov <= 0.0) { continue; }
    let q = u - vec2f(p.z, 0.0);
    let r = srcAt(t0, q - vec2f(bo, 0.0));
    let g = srcAt(t0, q);
    let bl = srcAt(t0, q + vec2f(bo, 0.0));
    let o = vec4f(r.r, g.g, bl.b, 1.0 - (1.0 - r.a) * (1.0 - g.a) * (1.0 - bl.a));
    c = overP(c, o * cov);
  }
  return c;
}`;
const vhs = (key, s0) => {
    const p = planVhs(s0.ctx);
    return staticLayer(key, { inner: true }, (s) => {
        const out = s.e.take();
        const u = [p.bands.length, asWritten((p.bleed / 100) * 4, 1), 0, 0];
        for (const b of p.bands)
            u.push(b.y, b.h, asWritten(b.dx, 1), 0);
        s.e.run({ key: "vhs", code: VHS, textures: [s.src], uniforms: u, target: out });
        return out;
    });
};
const blockCorrupt = (key, s0) => {
    const ops = planBlockCorrupt(s0.ctx);
    const wins = ops.map((op) => {
        const r = { x: op.x, y: op.y, w: op.w, h: op.h };
        if (op.kind === "shift")
            return { ...r, tx: -op.dx, ty: -op.dy };
        if (op.kind === "column")
            return { ...r, ox: op.col, oy: op.y, wrapX: 1, wrapY: op.h };
        if (op.kind === "grid")
            return { ...r, ox: op.x, oy: op.y, wrapX: op.tw, wrapY: op.th };
        return { ...r, sx: -1, tx: 2 * op.x + op.w };
    });
    return staticLayer(key, { inner: true, body: true }, (s) => {
        const out = s.e.take();
        drawWindows(s.e, wins, s.src, true, out, true);
        return out;
    });
};
const dataMosh = (key, s0) => {
    const wins = [];
    for (const b of planDataMosh(s0.ctx)) {
        for (let k = 1; k <= 3; k++) {
            wins.push({ x: b.x, y: b.y, w: b.w, h: b.h, tx: -asWritten((b.dx * k) / 3, 1), opacity: asWritten(1 / k) });
        }
    }
    return staticLayer(key, { inner: true, body: true }, (s) => {
        const out = s.e.take();
        drawWindows(s.e, wins, s.src, true, out, true);
        return out;
    });
};
/* Halftone Regions: an amplitude-modulated screen. Each cell takes one flat
   sample of the source; its dot is where (B + S) / 2 falls under the
   threshold, B the cell's luma and S the distance from the cell centre over
   its half pitch. Rulings paint in order, each clipped to its own patches.
   Rect = (x, y, w, h), (ruling, 0, 0, 0). */
const HALFTONE = COVERAGE + /* wgsl */ `
fn inkAt(u: vec2f, ds: f32) -> vec4f {
  let half = floor(ds / 2.0);
  let cell = floor(u / ds) * ds;
  let col = srcAt(t0, cell + vec2f(half - 0.5));
  let B = luma(unpremul(col).rgb);
  let S = min(1.0, length(u - (cell + half)) / half);
  let v = 0.5 * B + 0.5 * S;
  let m = clamp(20.0 - 40.0 * v, 0.0, 1.0);
  return col * m;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let n = i32(U[0].w);
  var c = vec4f(0.0);
  for (var k = 0; k < 3; k++) {
    var cov = 0.0;
    for (var j = 0; j < n; j++) {
      if (i32(U[2 + j * 2].x) != k) { continue; }
      cov = max(cov, rectCov(u, U[1 + j * 2]));
    }
    if (cov <= 0.0) { continue; }
    c = overP(c, inkAt(u, U[0][k]) * cov);
  }
  return c;
}`;
/** Halftone's rects as uniforms, shared with Pixelate's keep-out. */
export function halftoneUniforms(s) {
    const p = planHalftone(s.ctx);
    const u = [p.pitch[0], p.pitch[1], p.pitch[2], p.rects.length];
    for (const r of p.rects)
        u.push(r.x, r.y, r.w, r.h, r.k, 0, 0, 0);
    return u;
}
const halftone = (key) => staticLayer(key, { inner: true, body: true }, (s) => {
    const out = s.e.take();
    s.e.run({ key: "halftone", code: HALFTONE, textures: [s.src], uniforms: halftoneUniforms(s), target: out });
    return out;
});
/* Edge Glow: a Laplacian of the picture as displayed, weighted to luminance,
   cut at a threshold, grown, tinted and blurred. One user unit is the
   kernel's step, which is the pixel it was tuned at. */
const EDGE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let c = unpremul(at(t0, u)).rgb;
  let n = unpremul(at(t0, u + vec2f(0.0, -1.0))).rgb + unpremul(at(t0, u + vec2f(0.0, 1.0))).rgb
        + unpremul(at(t0, u + vec2f(-1.0, 0.0))).rgb + unpremul(at(t0, u + vec2f(1.0, 0.0))).rgb;
  let lap = sat3(4.0 * c - n);
  let a = sat(dot(lap, vec3f(0.2126, 0.7152, 0.0722)));
  return vec4f(0.0, 0.0, 0.0, sat(6.0 * a + U[0].x));
}`;
const EDGE_TINT = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let a = sat(3.0 * at(t0, user(i.pos)).a - 0.55);
  return vec4f(U[0].xyz, 1.0) * (U[0].w * a);
}`;
const TINTS = { cyan: "#00e5ff", magenta: "#ff2ebd", green: "#39ff88", white: "#ffffff" };
const edgeGlow = (key, s0) => {
    const p = planEdgeGlow(s0.ctx);
    void TINTS;
    return staticLayer(key, { inner: true, mode: "screen", opacity: (s) => asWritten(s.additive) }, (s) => {
        const e = s.e;
        const m = e.take();
        e.run({ key: "edge", code: EDGE, textures: [s.gateFull], uniforms: [asWritten(p.icept / 1000, 3)], target: m });
        const g = blur(e, m, asWritten(p.grow), asWritten(p.grow));
        e.release(m);
        const lit = e.take();
        e.run({ key: "edgeTint", code: EDGE_TINT, textures: [g], uniforms: [...hexRGB(p.tint), asWritten(p.floodA / 1000, 3)], target: lit });
        e.release(g);
        const out = blur(e, lit, asWritten(p.blur), asWritten(p.blur));
        e.release(lit);
        return out;
    });
};
/* Frequency Mod. The field is the picture's luma, blurred anisotropically. */
const FM_FIELD = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  if (!inside(u)) { return vec4f(0.0); }
  let l = luma(unpremul(at(t0, u)).rgb);
  return vec4f(l, l, l, 1.0);
}`;
/* The line grid, moved by the field (Waves) or multiplied by it (Scan), and
   lit by it. Grid: a barW x barH dash every stepPx along, a line every P. */
const FM_LINES = COVERAGE + /* wgsl */ `
fn lines(q: vec2f) -> vec4f {
  /* The grid is tiled over the frame and no further: a line pulled in from
     past the edge is a gap, as in the SVG. */
  if (!inside(q)) { return vec4f(0.0); }
  let g = barCov(q.x, U[0].y, U[0].z) * barCov(q.y, U[0].x, U[0].w);
  if (U[1].w > 0.5) { return vec4f(U[1].xyz, 1.0) * g; }
  return at(t1, q) * g;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  if (!inside(u)) { return vec4f(0.0); }
  let f = at(t0, u);
  let disp = U[2].x;
  if (U[2].y > 0.5) {
    return lines(u) * f;
  }
  let fr = unpremul(f).r;
  let d = lines(u + vec2f(disp * (2.0 * f.a - 1.0), -disp * fr));
  return sat4(d * (0.8 * f + 0.2));
}`;
const FM_FINAL = /* wgsl */ `
fn focus(u: vec2f) -> f32 {
  let t = length((u / F.user - 0.5) / 0.5);
  if (t <= 0.25) { return 1.0; }
  if (t <= 0.7) { return mix(1.0, U[1].x, (t - 0.25) / 0.45); }
  if (t <= 1.0) { return mix(U[1].x, U[1].y, (t - 0.7) / 0.3); }
  return U[1].y;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  if (!inside(u)) { return vec4f(0.0); }
  let m = at(t0, u);
  let g = at(t1, u);
  let lit = unpremul(sat4(screenP(m, g)));
  let c = premul(vec4f(sat3(saturateM(lit.rgb, 2.4) * 1.6), lit.a));
  return overP(vec4f(U[0].xyz, 1.0), c * focus(u));
}`;
const freqMod = (key, s0) => {
    const p = planFreqMod(s0.ctx);
    return staticLayer(key, { inner: true }, (s) => {
        const e = s.e;
        const lum = e.take();
        e.run({ key: "fmField", code: FM_FIELD, textures: [s.gateFull], target: lum });
        const field = blur(e, lum, asWritten((p.P * 7) / 10, 1), asWritten((p.P * 35) / 100, 1));
        e.release(lum);
        const mod = e.take();
        const tint = p.tint ? [...rgb255(p.tint), 1] : [0, 0, 0, 0];
        e.run({
            key: "fmLines", code: FM_LINES, textures: [field, s.gateFull], target: mod,
            uniforms: [p.P, p.stepPx, p.barW, p.barH, ...tint, p.disp, p.mode === "scan" ? 1 : 0, 0, 0],
        });
        e.release(field);
        const glow = blur(e, mod, asWritten((p.P * 3) / 10, 1), asWritten((p.P * 3) / 10, 1));
        const out = e.take();
        e.run({
            key: "fmFinal", code: FM_FINAL, textures: [mod, glow], target: out,
            uniforms: [...hexRGB(BACKDROP), 1, Number(fx(p.mid, 2)), Number(fx(p.rim, 2)), 0, 0],
        });
        e.release(mod);
        e.release(glow);
        return out;
    });
};
export const RASTER = {
    mirror, vhsTracking: vhs, blockCorrupt, dataMosh, halftoneRegions: halftone, edgeGlow, freqMod,
};
//# sourceMappingURL=raster.js.map