/* The order 1-2 overlays from svg/layers/raster.ts: Mirror, VHS Tracking,
 * Block Corrupt, Data Mosh, Halftone Regions, Edge Glow, Frequency Mod.
 *
 * Each is static (none of them animates in the SVG either), so each builds
 * its picture once and the scene composites it in order. Block Corrupt, Data
 * Mosh and Halftone also hand their bodies to #srcTF, as in the SVG.
 */
import { planMirror, planVhs, planBlockCorrupt, planDataMosh, planHalftone, planEdgeGlow, planFreqMod, BACKDROP, } from "../../svg/plans.js";
import { fx } from "../../svg/fmt.js";
import { asWritten } from "../smil.js";
import { blur, composite, COVERAGE } from "../ops.js";
import { HQ, bloom } from "../hq.js";
import { drawWindows } from "../windows.js";
import { staticLayer, hexRGB, rgb255 } from "./common.js";
/* Mirror as a glossy surface.

   The SVG reflects the picture into a slab across the fold, a perfect copy.
   Here the reflection is what a polished surface gives back: sharp at the
   fold and softening with distance from it (sampled from two pre-blurred
   copies, mixed by distance), a little darker and cooler than the picture
   it reflects (Fresnel: a mirror never returns all the light), with a
   one-pixel specular line along the fold and a thin contact shade just past
   it, so the fold reads as an edge in space rather than a seam.

   The kaleidoscope keeps its three copies, painted in order, and gains the
   same seams along its two axes. t0 = the look, t1 / t2 = it blurred. */
const MIRROR = COVERAGE + HQ + /* wgsl */ `
fn gloss(q: vec2f, g: f32) -> vec4f {
  let a = at(t0, q);
  let b = at(t1, q);
  let c = at(t2, q);
  return mix(mix(a, b, sat(g * 2.0)), c, sat(g * 2.0 - 1.0));
}
fn dim(c: vec4f) -> vec4f {
  let l = toLin(c);
  return toEnc(vec4f(l.rgb * vec3f(0.86, 0.88, 0.93), l.a));
}
fn seam(d: f32) -> f32 {
  let px = d * F.k;
  return exp(-0.5 * px * px / 0.6) * 0.2;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  if (U[0].x > 0.5) {
    let a = at(t0, vec2f(F.user.x - u.x, u.y));
    let b = at(t0, vec2f(u.x, F.user.y - u.y));
    let c = at(t0, F.user - u);
    var o = overP(overP(a, b), c);
    let s = max(seam(u.x - F.user.x * 0.5), seam(u.y - F.user.y * 0.5));
    return vec4f(min(o.rgb + s * o.a, vec3f(o.a)), o.a);
  }
  let cut = U[0].z;
  if (U[0].y > 0.5) {
    let cov = rectCov(u, vec4f(cut, 0.0, F.user.x - cut, F.user.y));
    let d = u.x - cut;
    let g = 0.75 * pow(sat(d / max(F.user.x - cut, 1.0)), 1.4);
    var o = dim(gloss(vec2f(2.0 * cut - u.x, u.y), g));
    let shade = 1.0 - 0.25 * exp(-d * 0.9);
    o = vec4f(o.rgb * shade + seam(d) * o.a, o.a);
    return sat4(o) * cov;
  }
  let cov = rectCov(u, vec4f(0.0, cut, F.user.x, F.user.y - cut));
  let d = u.y - cut;
  let g = 0.75 * pow(sat(d / max(F.user.y - cut, 1.0)), 1.4);
  var o = dim(gloss(vec2f(u.x, 2.0 * cut - u.y), g));
  let shade = 1.0 - 0.25 * exp(-d * 0.9);
  o = vec4f(o.rgb * shade + seam(d) * o.a, o.a);
  return sat4(o) * cov;
}`;
const mirror = (key, s0) => {
    const p = planMirror(s0.ctx);
    const u = p.mode === "kaleidoscope" ? [1, 0, 0] : [0, p.horiz ? 1 : 0, p.cut];
    const slab = (s, look) => {
        const e = s.e;
        const b1 = blur(e, look, 1.2, 1.2);
        const b2 = blur(e, look, 2.2, 2.2);
        const out = e.take();
        e.run({ key: "mirror2", code: MIRROR, textures: [look, b1, b2], uniforms: u, target: out });
        e.release(b1);
        e.release(b2);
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
/* VHS Tracking as tape.

   The SVG slides bands of the picture sideways and pulls red and blue
   apart: an RGB split reads as a filter, not as video. Tape is a signal
   path, so each band is decoded as one:

   the picture goes to YIQ; luma is bandwidth-limited (a short Gaussian
   along the line) and sharpened back with the overshoot ringing of a VCR's
   edge enhancer; chroma is carried at a fraction of the bandwidth, delayed,
   and smeared to the right by a one-sided (causal) kernel, so colour lags
   and trails behind the luma (Bleed sets how far);

   displacement is per TAPE LINE (240 of them down the frame), constant
   along each line: the band's planned slide, a skew strongest at the top of
   the band where the head loses lock, and a tear that re-rolls thirty times
   a second; inside the band colour fades, horizontal comet streaks run off
   bright spots, and white dropouts flick across the highlights;

   the bottom few lines carry head-switching noise, as every VHS frame does.

   Bands are the plan's: (y, h, dx). Static outside them, as in the SVG. */
const VHS = HQ + /* wgsl */ `
fn yiq(c: vec3f) -> vec3f {
  return vec3f(dot(c, vec3f(0.299, 0.587, 0.114)), dot(c, vec3f(0.596, -0.274, -0.322)), dot(c, vec3f(0.211, -0.523, 0.312)));
}
fn rgbOf(y: vec3f) -> vec3f {
  return vec3f(y.x + 0.956 * y.y + 0.621 * y.z, y.x - 0.272 * y.y - 0.647 * y.z, y.x - 1.106 * y.y + 1.703 * y.z);
}
fn sig(u: vec2f) -> vec4f {
  let c = srcAt(t0, vec2f(u.x - floor(u.x / F.user.x) * F.user.x, u.y));
  return vec4f(yiq(unpremul(c).rgb), c.a);
}
fn decode(u: vec2f, bleed: f32, loss: f32) -> vec4f {
  /* Luma: short blur along the line, then ring. */
  var yb = 0.0;
  var wsum = 0.0;
  for (var k = -2; k <= 2; k++) {
    let w = exp(-0.5 * f32(k * k) / 1.2);
    yb += sig(u + vec2f(f32(k) * 0.55, 0.0)).x * w;
    wsum += w;
  }
  yb /= wsum;
  let y0 = sig(u).x;
  let yy = yb + 0.65 * (y0 - (sig(u - vec2f(1.6, 0.0)).x + sig(u + vec2f(1.6, 0.0)).x) * 0.5);
  /* Chroma: delayed, causal smear to the right. */
  var iq = vec2f(0.0);
  var ws = 0.0;
  let delay = 1.0 + bleed * 4.0;
  for (var k = 0; k < 8; k++) {
    let w = exp(-f32(k) / (1.5 + bleed * 4.0));
    iq += sig(u - vec2f(delay + f32(k) * (0.8 + bleed * 1.6), 0.0)).yz * w;
    ws += w;
  }
  iq = iq / ws * (1.0 - loss);
  return vec4f(sat3(rgbOf(vec3f(yy, iq))), sig(u).w);
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let n = i32(U[0].x);
  let bleed = U[0].y;
  let inten = U[0].z;
  let t = F.time;
  let fr = floor(t * 30.0);
  let lines = 240.0;
  let lh = F.user.y / lines;
  let line = floor(u.y / lh);
  var c = vec4f(0.0);
  for (var b = 0; b < n; b++) {
    let p = U[1 + b];
    /* The band wanders a line or two, slowly. */
    let y0 = p.x + snoise(vec3f(f32(b) * 3.7, t * 0.35, 1.0)) * 2.0 * lh;
    if (u.y < y0 || u.y > y0 + p.y) { continue; }
    let v = (u.y - y0) / max(p.y, 1e-3);
    let skew = (1.0 - v) * (1.0 - v) * (0.25 + 0.75 * inten) * 14.0;
    let tear = (h21(vec2f(line, fr)) - 0.5) * 3.0 * inten;
    let dx = p.z + skew * sign(p.z + 1e-3) + tear;
    let q = vec2f(u.x - dx, u.y);
    var o = decode(q, bleed, 0.12 + 0.3 * inten);
    /* Comet streaks off bright spots, and white dropouts. */
    let sx = floor(u.x / 18.0);
    let st = h21(vec2f(sx + fr * 7.0, line));
    if (st > 0.985 - 0.02 * inten) {
      let tail = fract(u.x / 18.0);
      o = vec4f(mix(o.rgb, vec3f(1.0), (1.0 - tail) * 0.75), 1.0);
    }
    let dropout = step(0.997, h21(vec2f(floor(u.x / 4.0) + fr * 13.0, line * 1.3))) * step(0.55, o.r + o.g + o.b);
    o = vec4f(mix(o.rgb, vec3f(0.95), dropout), o.a);
    let cov = smoothstep(0.0, 1.0 / F.k, u.y - y0) * smoothstep(0.0, 1.0 / F.k, y0 + p.y - u.y);
    c = overP(c, premul(o) * cov);
  }
  /* Head switching: the last few lines. */
  let hs = F.user.y - 5.0 * lh;
  if (u.y > hs) {
    let w = (u.y - hs) / (5.0 * lh);
    let dx = (12.0 + 18.0 * h21(vec2f(line, fr))) * w * w;
    var o = decode(vec2f(u.x - dx, u.y), bleed, 0.6);
    let nz = (h21(vec2f(floor(u.x / 1.5), line + fr * 3.0)) - 0.5) * 0.35 * w;
    o = vec4f(sat3(o.rgb + nz), o.a);
    c = overP(c, premul(o));
  }
  return c;
}`;
const vhs = (key, s0) => {
    const p = planVhs(s0.ctx);
    const inten = (s0.effects.vhsTracking?.params.intensity ?? 40) / 100;
    return {
        key,
        animated: true,
        inner: true,
        draw(s, _t, base) {
            const e = s.e;
            const layer = e.take();
            const u = [p.bands.length, p.bleed / 100, inten, 0];
            for (const b of p.bands)
                u.push(b.y, b.h, asWritten(b.dx, 1), 0);
            e.run({ key: "vhs2", code: VHS, textures: [s.src], uniforms: u, target: layer });
            const out = e.take();
            composite(e, base, layer, "over", 1, out);
            e.release(layer);
            return out;
        },
    };
};
/* Block Corrupt: the plan's stamps and slabs, each decoded through a codec
   failure picked by golden-ratio hash (see CODEC in windows.ts): about a
   quarter stay plain copies, the rest show starved DCT blocks, lost chroma,
   a corrupted basis function or a concealment streak. */
const blockCorrupt = (key, s0) => {
    const ops = planBlockCorrupt(s0.ctx);
    const wins = ops.map((op, i) => {
        const hash = (i * 0.6180339 + 0.31) % 1;
        const mode = [0, 1, 2, 3, 1, 4, 2, 0][Math.floor(hash * 8)];
        const r = { x: op.x, y: op.y, w: op.w, h: op.h, mode, hash };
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
/* Data Mosh: each planned block is a P-frame gone wrong: its content
   dragged along its motion vector (the plan's dx) with chroma dragged
   further than luma, so colour ghosts magenta and green off the luma edges,
   inside faint macroblock edges. The SVG's three fading copies were the
   same idea drawn as a stack of stamps. */
const dataMosh = (key, s0) => {
    const wins = [];
    for (const b of planDataMosh(s0.ctx)) {
        wins.push({ x: b.x, y: b.y, w: b.w, h: b.h, tx: -asWritten(b.dx, 1), mode: 5 });
    }
    return staticLayer(key, { inner: true, body: true }, (s) => {
        const out = s.e.take();
        drawWindows(s.e, wins, s.src, true, out, true);
        return out;
    });
};
/* Halftone Regions as print.

   The SVG drops flat dots of each cell's colour onto the picture. Here a
   region is printed: four process inks, cyan, magenta, yellow and black,
   each on its own screen at the classic angles (15, 75, 0 and 45 degrees,
   which is what makes the rosette instead of a moire), on warm paper.

   Each dot's tone is the picture at the dot's centre, prefiltered over the
   cell (so the screen never aliases against the pixel art), separated into
   CMYK with grey replacement. Its radius is area-correct, sqrt(a / pi), and
   every pixel takes the union over its 2 x 2 neighbouring dots with each
   neighbour's own radius, so in the darks the dots grow into one another
   and chain, as real ink does, instead of being clipped square by the cell.
   The ink's edge is roughened very slightly (dot gain), coverage is
   antialiased analytically, the screen fades to flat tone where a cell
   would fall under ~2.5 device pixels, and the inks multiply onto the paper
   subtractively. The paper is not white stock: it is the picture itself,
   faded halfway to newsprint, so a printed region stays part of the piece
   instead of bleaching a white hole into it.

   Rulings and regions are the plan's: ruling k is pitch[k], painted in
   order, each clipped to its own patches. */
const HALFTONE = COVERAGE + HQ + /* wgsl */ `
fn rot(a: f32) -> mat2x2f { let c = cos(a); let s = sin(a); return mat2x2f(c, s, -s, c); }
fn cmyk(c: vec3f) -> vec4f {
  let k = 1.0 - max(c.r, max(c.g, c.b));
  let d = max(1.0 - k, 1e-4);
  let cmy = (1.0 - c - k) / d;
  /* Dot gain compensation: midtones print heavy otherwise. */
  return pow(sat4(vec4f(cmy, k * 0.9)), vec4f(1.15));
}
fn inkCov(u: vec2f, ds: f32, ang: f32, ch: i32) -> f32 {
  let R = rot(ang);
  let Ri = transpose(R);
  let q = (Ri * u) / ds;
  let base = floor(q - 0.5);
  var d = 1e9;
  var flat = 0.0;
  for (var j = 0; j < 4; j++) {
    let c = base + vec2f(f32(j & 1), f32(j >> 1)) + 0.5;
    let cu = R * (c * ds);
    let col = unpremul(at(t1, clamp(cu, vec2f(0.0), F.user))).rgb;
    let a = cmyk(col)[ch];
    let r = sqrt(a / 3.14159265) * 1.25;
    d = min(d, length(q - c) - r);
    flat += a * 0.25;
  }
  let rag = (snoise(vec3f(u * 1.7 / ds, f32(ch))) * 0.035);
  let cov = sat(0.5 - (d + rag) * ds * F.k);
  return mix(cov, flat, 1.0 - smoothstep(2.0, 3.5, ds * F.k));
}
fn printAt(u: vec2f, ds: f32) -> vec4f {
  let under = lin3(unpremul(at(t1, u)).rgb);
  let ink = array<vec3f, 4>(vec3f(0.0, 0.68, 0.94), vec3f(0.93, 0.0, 0.55), vec3f(1.0, 0.95, 0.0), vec3f(0.14, 0.12, 0.13));
  let ang = array<f32, 4>(0.2618, 1.309, 0.0, 0.7854);
  var lin = mix(under, lin3(vec3f(0.92, 0.9, 0.86)), 0.5);
  for (var ch = 0; ch < 4; ch++) {
    let cv = inkCov(u, ds, ang[ch], ch);
    lin *= vec3f(1.0) - cv * (vec3f(1.0) - lin3(ink[ch]));
  }
  /* Paper tooth. */
  lin *= 0.97 + 0.03 * snoise(vec3f(u * 0.9, 7.0));
  return vec4f(enc3(lin), 1.0);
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
    c = overP(c, printAt(u, U[0][k]) * cov);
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
    const e = s.e;
    /* The tone each dot prints: the source, prefiltered over about a third
       of the finest ruling, so dots sample the cell, not a single pixel. */
    const p = halftoneUniforms(s);
    const pre = blur(e, s.lane, Math.max(1, p[0] * 0.3), Math.max(1, p[0] * 0.3));
    const out = e.take();
    e.run({ key: "halftone2", code: HALFTONE, textures: [s.src, pre], uniforms: p, target: out });
    e.release(pre);
    return out;
});
/* Edge Glow as neon tubing.

   The SVG takes a Laplacian of the picture, thresholds it, grows it and
   screens a blurred flat tint over the frame: on line art that is a cyan
   wash. Here:

   the picture as displayed is reduced to a luma field smoothed over about
   a third of an art pixel per thickness step (so edges are found on the
   painted shapes, not on the staircase of every pixel), and its Sobel
   gradient is the edge, normalised so strength slides a threshold exactly
   as the SVG's does: more strength, more contours, not a brighter wash;

   each edge is a tube of light: a white-hot core along the strongest
   contours and the tint everywhere else, in linear HDR, and the halo is a
   pyramid bloom of that emission, so it falls off like light through glass;

   it buzzes: a slow travelling noise varies the emission a few percent,
   the way gas in a tube is never quite even. */
const EG_LUMA = HQ + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let r = U[0].x;
  var acc = 0.0;
  var w = 0.0;
  for (var y = -2; y <= 2; y++) {
    for (var x = -2; x <= 2; x++) {
      let o = vec2f(f32(x), f32(y)) * r * 0.5;
      let k = exp(-0.5 * dot(vec2f(f32(x), f32(y)), vec2f(f32(x), f32(y))) / 1.4);
      let c = at(t0, u + o);
      acc += lumL(lin3(unpremul(c).rgb)) * k;
      w += k;
    }
  }
  /* Perceptual (cube-root) luma, so an edge in the shadows counts. */
  let l = pow(acc / w, 1.0 / 2.2);
  return vec4f(l, l, l, 1.0);
}`;
const EG_EDGE = HQ + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let h = U[0].x;
  let a = at(t0, u + vec2f(-h, -h)).r; let b = at(t0, u + vec2f(0.0, -h)).r; let c = at(t0, u + vec2f(h, -h)).r;
  let d = at(t0, u + vec2f(-h, 0.0)).r;                                         let f = at(t0, u + vec2f(h, 0.0)).r;
  let g = at(t0, u + vec2f(-h, h)).r; let hh = at(t0, u + vec2f(0.0, h)).r; let k = at(t0, u + vec2f(h, h)).r;
  let gx = (c + 2.0 * f + k) - (a + 2.0 * d + g);
  let gy = (g + 2.0 * hh + k) - (a + 2.0 * b + c);
  /* Per art unit, so a thicker (wider) kernel finds the same edges, not
     more of them. */
  let m = length(vec2f(gx, gy)) / (8.0 * h);
  /* The threshold strength slides. */
  let e = smoothstep(U[0].y, U[0].y * 2.6, m);
  let core = smoothstep(U[0].y * 2.6, U[0].y * 6.0, m);
  let tint = U[1].xyz;
  let lit = tint * e * U[0].z + vec3f(1.0) * core * U[0].z * 0.35;
  return vec4f(lit, sat(e));
}`;
const EG_MERGE = HQ + /* wgsl */ `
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
  let line = at(t1, u);
  let halo = atC(t2, u);
  let buzz = 0.86 + 0.14 * snoise(vec3f(u * 0.035, F.time * 0.45));
  let lb = toLin(base);
  let a = max(lb.a, 1e-4);
  let add = (line.rgb * U[0].x + halo.rgb * U[0].y) * buzz;
  let out = shoulder(lb.rgb / a + add);
  return vec4f(enc3(out) * lb.a, lb.a);
}`;
const edgeGlow = (key, s0) => {
    const p = planEdgeGlow(s0.ctx);
    const prm = s0.effects.edgeGlow.params;
    const strength = (prm.strength ?? 50) / 100;
    const thickness = prm.thickness ?? 2;
    /* strength 1..100 -> a gradient threshold of 0.12 .. 0.03 luma per art
       unit (a hard painted edge, smoothed, peaks near 0.1-0.2): only the
       main contours at low strength, the hatching too at high. */
    const th = 0.12 - 0.09 * strength;
    const tint = hexRGB(p.tint).map((c) => Math.pow(c, 2.2));
    let line = null;
    let halo = null;
    const build = (s) => {
        const e = s.e;
        const l = e.take();
        e.run({ key: "egLuma", code: EG_LUMA, textures: [s.gateFull], uniforms: [0.5 + thickness * 0.3], target: l });
        line = e.texture(e.W, e.H);
        e.run({ key: "egEdge", code: EG_EDGE, textures: [l], uniforms: [0.45 + thickness * 0.3, th, 0.7 + 1.1 * strength, 0, ...tint, 0], target: line });
        e.release(l);
        halo = bloom(e, line, { threshold: 0, knee: 0.01, levels: 5 + Math.min(2, Math.floor(thickness / 3)), spread: 0.8 });
    };
    return {
        key,
        animated: true,
        inner: true,
        prepare(s) { if (!line)
            build(s); },
        draw(s, _t, base) {
            if (!line)
                build(s);
            const out = s.e.take();
            const k = Math.sqrt(s.additive);
            s.e.run({ key: "egMerge", code: EG_MERGE, textures: [base, line, halo], uniforms: [0.42 * k, 0.24 * k], target: out });
            return out;
        },
        dispose() { line?.destroy(); halo?.destroy(); line = halo = null; },
    };
};
/* Frequency Mod as an oscilloscope draws it.

   The SVG rebuilds the frame from a grid of dashes pushed about by a
   blurred field, then blurs a copy of that for glow: the lines come out
   soft, uneven in width and muddy where they crowd. Here each line is a
   beam evaluated analytically per device pixel:

   the field is the picture's luma, blurred anisotropically as before (wide
   along the line, narrow across it), and line k is the curve
   y = y_k - disp * F(x, y_k);

   a pixel takes its perpendicular distance to each curve that can reach it
   (the vertical distance divided by sqrt(1 + slope^2)), so a line keeps one
   width on its steep flanks instead of thinning, and draws a Gaussian core
   with a faint wide halo: a beam's spot;

   brightness falls on steep slopes by the same factor, because a beam that
   sweeps faster deposits less light: the dwell that makes a scope trace
   look like a scope trace;

   in Waves mode the lines are drawn front to back and each ridge hides
   what lies behind it (the area under a nearer line is opaque), which is
   the hidden-line look of Unknown Pleasures; Scan mode is additive, a
   Rutt-Etra raster;

   Dots samples the beam along x into a dotted raster; Focus widens the
   beam toward the rim, as the old mask darkened it; the beam is toned
   1 - exp(-I), so crowded cores burn toward white instead of clipping, and
   the trace shimmers very slightly, as live signal does. */
const FM_FIELD = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  if (!inside(u)) { return vec4f(0.0); }
  let l = luma(unpremul(at(t0, u)).rgb);
  return vec4f(l, l, l, 1.0);
}`;
const FM_BEAM = HQ + /* wgsl */ `
fn fld(x: f32, y: f32) -> f32 {
  return textureSampleLevel(t1, sL, clamp(vec2f(x, y), vec2f(0.0), F.user) / F.user, 0.0).r;
}
fn curve(k: f32, x: f32) -> f32 {
  let P = U[0].x;
  let yk = (k + 0.5) * P;
  let jit = 0.25 * snoise(vec3f(x * 0.04, k * 0.71, F.time * 0.6));
  if (U[0].w > 0.5) { return yk + jit; }
  return yk - U[0].y * fld(x, yk) + jit;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let P = U[0].x;
  let disp = U[0].y;
  let scan = U[0].w > 0.5;
  /* Focus: the beam widens toward the rim. */
  let rr = length((u / F.user - 0.5) / 0.5);
  let defocus = mix(1.0, 1.0 + 2.2 * (1.0 - U[2].y), smoothstep(0.25, 1.0, rr));
  let sigma = max(U[0].z * defocus, 0.55 / F.k);
  let reach = disp + 4.0 * sigma + P;
  let kTop = floor((u.y - 4.0 * sigma) / P - 0.5);
  let kBot = floor((u.y + reach) / P);
  var I = vec3f(0.0);
  var occ = 0.0;
  let e = 0.6;
  var k = kBot;
  for (var n = 0; n < 40; n++) {
    if (k < kTop || k < 0.0) { break; }
    let yk = (k + 0.5) * P;
    if (yk <= F.user.y + P) {
      let g = curve(k, u.x);
      let sl = (curve(k, u.x + e) - curve(k, u.x - e)) / (2.0 * e);
      let norm = sqrt(1.0 + sl * sl);
      let d = (u.y - g) / norm;
      let core = exp(-0.5 * d * d / (sigma * sigma));
      let halo = 0.045 * exp(-0.5 * d * d / (9.0 * sigma * sigma));
      var beam = (core + halo) / norm;
      /* Dots: the beam sampled along x. */
      let dp = U[1].w;
      let fxp = fract(u.x / dp) - 0.5;
      beam *= mix(1.0, exp(-fxp * fxp / 0.035), U[2].x);
      var col = U[1].xyz;
      if (U[2].z > 0.5) { col = sat3(saturateM(unpremul(at(t2, vec2f(u.x, yk))).rgb, 1.6) * 1.2); }
      if (!scan) { beam *= 1.0 - occ; }
      /* Scan: the raster's brightness is the picture's, as the SVG's
         multiply makes it. */
      if (scan) { beam *= 0.08 + 1.3 * fld(u.x, yk); }
      I += lin3(col) * beam;
      if (!scan) {
        /* Everything under this ridge is hidden from the lines behind. */
        occ = max(occ, smoothstep(-sigma, sigma, u.y - g) * step(u.y, yk + 0.5 * P + disp));
      }
    }
    k -= 1.0;
  }
  let gain = U[2].w;
  let lit = vec3f(1.0) - exp(-I * gain);
  let bg = U[3].xyz;
  return vec4f(enc3(lin3(bg) + lit), 1.0);
}`;
const freqMod = (key, s0) => {
    const p = planFreqMod(s0.ctx);
    const prm = s0.effects.freqMod.params;
    const dots = (prm.dots ?? 45) / 100;
    const focus = Math.min(1, (prm.focus ?? 55) / 100);
    let field = null;
    const build = (s) => {
        const e = s.e;
        const lum = e.take();
        e.run({ key: "fmField", code: FM_FIELD, textures: [s.gateFull], target: lum });
        field = blur(e, lum, asWritten((p.P * 7) / 10, 1), asWritten((p.P * 35) / 100, 1));
        e.release(lum);
    };
    return {
        key,
        animated: true,
        inner: true,
        prepare(s) { if (!field)
            build(s); },
        draw(s, _t, base) {
            if (!field)
                build(s);
            const e = s.e;
            const out = e.take();
            const tint = p.tint ? rgb255(p.tint) : [1, 1, 1];
            /* Beam sigma: a fourteenth of the pitch, at least 0.3 units. */
            const sigma = Math.max(0.3, p.P * 0.07);
            e.run({
                key: "fmBeam", code: FM_BEAM, textures: [base, field, s.gateFull], target: out,
                uniforms: [
                    p.P, p.mode === "scan" ? 0 : p.disp, sigma, p.mode === "scan" ? 1 : 0,
                    ...tint, p.stepPx * 1.6,
                    dots, focus, p.tint ? 0 : 1, 1.25,
                    ...hexRGB(BACKDROP), 0,
                ],
            });
            return out;
        },
        dispose() { field?.destroy(); field = null; },
    };
};
export const RASTER = {
    mirror, vhsTracking: vhs, blockCorrupt, dataMosh, halftoneRegions: halftone, edgeGlow, freqMod,
};
//# sourceMappingURL=raster.js.map