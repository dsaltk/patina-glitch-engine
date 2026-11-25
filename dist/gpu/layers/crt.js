/* CRT Static and Scan Lines, from svg/layers/crt.ts.
 *
 * The tube redraws the picture rather than filtering what is under it: the
 * treated picture and every layer re-parented into it are composited on
 * their own, misconverged and boosted, multiplied through the phosphor triad,
 * and bloomed. Static and the refresh flicker ride on top, and the whole
 * group lies over the frame at the tube's opacity.
 */
import { planCrt, planScanLines } from "../../svg/plans.js";
import { skinTables } from "../../svg/layers/crt.js";
import { HQ, bloom } from "../hq.js";
/* CRT Static, as a tube is built.

   The SVG boosts the picture, multiplies it by a triad of dots in sRGB,
   blurs a copy for bloom and screens snow over the lot. Here the tube is
   modelled in the order light actually goes through one:

   SIGNAL (static unless something inside the tube animates): the picture
   and everything re-parented into the tube, in linear light, with
   misconvergence that grows toward the corners (real guns converge in the
   centre and drift at the edges); a slight saturation boost.

   HALATION: a pyramid bloom of the signal, light scattering in the glass.
   It is added AFTER the mask, unmasked, because it lives in the glass, not
   on the phosphor.

   FACE (every frame): snow added to the signal, horizontally correlated
   (streaks a few samples long, re-rolled 30 times a second, with sparse
   bright sparkles), so it goes through beam and mask like the picture
   does; the beam, a generalised Gaussian per scan line whose width grows
   with each channel's brightness (dark lines are thin and crisp, bright
   ones swell to fill the gap, and saturated red reads fatter than blue);
   the slot mask, evaluated per device pixel, antialiased, its contrast
   faded where its stripes would fall under ~2.5 device pixels and moire,
   and weakened on highlights so they bleach toward white as phosphor
   saturates; then halation, a 1/f brightness wander and a soft hum bar
   rolling up the screen in place of the SVG's strobe.

   Dot size, glow, shift, static and flicker keep their meaning: pitch,
   halation, convergence error, snow, flicker depth. */
const SIGNAL = HQ + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let c = F.user * 0.5;
  let rr = length((u - c) / c);
  let k = 0.2 + 0.8 * rr * rr;
  let d = vec2f(U[0].x, U[0].y) * k;
  let r = toLin(at(t0, u + d));
  let g = toLin(at(t0, u));
  let b = toLin(at(t0, u - d));
  var col = vec3f(r.r, g.g, b.b);
  let l = lumL(col);
  col = max(vec3f(0.0), mix(vec3f(l), col, 1.25)) * 1.1;
  return vec4f(col, 1.0);
}`;
const FACE = HQ + /* wgsl */ `
fn snow(u: vec2f, line: f32, fr: f32) -> f32 {
  let sx = u.x / 1.6;
  let x0 = floor(sx);
  let a = h21(vec2f(x0 + fr * 613.0, line));
  let b = h21(vec2f(x0 + 1.0 + fr * 613.0, line));
  let n = mix(a, b, smoothstep(0.0, 1.0, fract(sx))) - 0.5;
  let sparkle = step(0.9985, h21(vec2f(x0 * 3.1 + fr * 97.0, line * 1.7)));
  return n * 1.6 + sparkle * 2.5;
}
fn beam(c: f32, d: f32) -> f32 {
  let sg = mix(0.2, 0.46, sqrt(sat(c)));
  let w = exp(-pow(abs(d) / sg, 2.4));
  /* Partly compensate the darkening, as a real tube's brighter beam does. */
  return w * mix(1.0, 1.0 / (sg * 1.7), 0.65);
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  let P = U[0].x;
  let row = U[0].y;
  let op = U[0].z;
  let stat = U[0].w;
  let t = F.time;
  var c = at(t1, u).rgb;

  /* Snow, in the signal. */
  let line = floor(u.y / (row * 0.5));
  if (stat > 0.0) {
    let fr = floor(t * 30.0);
    let jit = (h21(vec2f(line, fr)) - 0.5) * step(0.6, stat) * stat * 2.0;
    let n = snow(u + vec2f(jit, 0.0), line, fr);
    c = max(vec3f(0.0), c + vec3f(n) * stat * 0.11);
  }

  /* Beam: one scan line per two triad cells, as the SVG draws it — a line
     as fine as the mask merges into it and reads as a dot screen. */
  let lp = row * 2.0;
  let d = fract(u.y / lp) - 0.5;
  var lit = vec3f(c.r * beam(c.r, d), c.g * beam(c.g, d), c.b * beam(c.b, d));
  let lpx = lp * F.k;
  lit = mix(c, lit, smoothstep(1.6, 3.0, lpx));

  /* Slot mask: three stripes per P, rows staggered by half a cell. */
  let col = floor(u.x / P);
  let yy = u.y + select(0.0, row * 0.5, (i32(col) & 1) == 1);
  let ly = fract(yy / row) * row;
  let lx = u.x - col * P;
  let sw = P / 3.0;
  let px = 1.0 / F.k;
  let vy = smoothstep(0.0, px, ly - row * 0.06) * smoothstep(0.0, px, row * 0.94 - ly);
  var m = vec3f(0.0);
  for (var j = 0; j < 3; j++) {
    let x0 = f32(j) * sw + sw * 0.1;
    let x1 = f32(j + 1) * sw - sw * 0.1;
    let h = smoothstep(-px * 0.5, px * 0.5, lx - x0) * smoothstep(-px * 0.5, px * 0.5, x1 - lx);
    m[j] = h * vy;
  }
  let L = lumL(lit);
  let strength = 0.9 * (1.0 - 0.6 * smoothstep(0.45, 1.0, L)) * smoothstep(2.0, 3.5, sw * F.k);
  lit = lit * mix(vec3f(1.0), m * 2.5, strength);

  /* Halation, unmasked, in the glass. */
  lit += atC(t2, u).rgb * U[1].x;

  /* 1/f wander and a soft hum bar rolling up the screen. */
  let fl = U[1].y;
  let wander = 1.0 + fl * 0.07 * (0.6 * snoise(vec3f(t * 1.3, 0.0, 3.0)) + 0.4 * snoise(vec3f(t * 4.7, 1.0, 5.0)));
  let v = u.y / F.user.y;
  let hb = fract(v + t * 0.23) - 0.5;
  let hum = 1.0 - fl * 0.14 * exp(-hb * hb / 0.012);
  lit *= wander * hum;

  /* Corners fall off, as the glass curves away. */
  let q = (u / F.user - 0.5) * 2.0;
  lit *= 1.0 - 0.18 * pow(dot(q * q, vec2f(0.5)), 1.5);

  /* Per-channel roll-off: a fully driven red phosphor is red, not white,
     so unlike the bloom's shoulder this one never desaturates. */
  let o = select(lit, 0.8 + 0.2 * (1.0 - exp(-(lit - 0.8) / 0.2)), lit > vec3f(0.8));
  let tubeC = vec4f(enc3(o), 1.0);
  return tubeC * op + base * (1.0 - op);
}`;
const crtStatic = (key, s0) => {
    const p = planCrt(s0.ctx);
    let signal = null;
    let halo = null;
    const build = (s, t) => {
        const e = s.e;
        const content = s.drawStack(s.inner, t, s.main);
        const sig = e.take();
        e.run({ key: "crtSignal", code: SIGNAL, textures: [content], uniforms: [p.sx * 0.6, p.sy * 0.3], target: sig });
        if (content !== s.main)
            e.release(content);
        const h = bloom(e, sig, { threshold: 0.35, knee: 0.3, levels: 6, spread: 0.75 });
        return { sig, h };
    };
    let still = false;
    return {
        key,
        animated: true,
        inner: false,
        prepare(s) {
            still = !s.inner.some((q) => q.animated);
            if (still)
                ({ sig: signal, h: halo } = build(s, 0));
        },
        draw(s, t, base) {
            const e = s.e;
            const cur = still && signal ? { sig: signal, h: halo } : build(s, t);
            const out = e.take();
            e.run({
                key: "crtFace2", code: FACE, textures: [base, cur.sig, cur.h], target: out,
                uniforms: [p.P, p.rowH * 2, p.op, p.stat, 0.02 + 0.16 * p.glowP, p.fl, 0, 0],
            });
            if (!still) {
                e.release(cur.sig);
                e.release(cur.h);
            }
            return out;
        },
        dispose() { signal?.destroy(); halo?.destroy(); signal = halo = null; },
    };
};
/* Scan Lines as a beam draws them.

   The SVG lays flat black bars over the frame and strobes their opacity.
   A real raster line is a beam: a soft generalised Gaussian whose width
   grows with brightness, per channel, so shadows show thin crisp lines
   with dark gaps and highlights swell until the gap all but closes, and a
   saturated red reads fatter than its blue. That is what makes scan lines
   read as a display instead of a grille laid over a picture.

   Spacing is the line period and thickness the beam's width at full
   brightness, as before; opacity mixes the beamed picture over the flat
   one. The beam is partly mean-compensated, so the frame does not simply
   go darker, and the pattern fades to its mean where a line would span
   under three device pixels, which is what keeps it free of moire at any
   display size. In place of the strobe: a slow 1/f wander of the beam
   current and a fine grain held for two refreshes, at 30 Hz. */
const SCAN = HQ + /* wgsl */ `
fn beam(c: f32, d: f32, smin: f32, smax: f32) -> f32 {
  let sg = mix(smin, smax, sqrt(sat(c)));
  let w = exp(-pow(abs(d) / sg, 2.2));
  return w * mix(1.0, 1.0 / (sg * 1.75), 0.55);
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  if (!inside(u)) { return base; }
  let sp = U[0].x;
  let smax = U[0].y;
  let smin = smax * 0.45;
  let op = U[0].z;
  let lb = toLin(base);
  let a = max(lb.a, 1e-4);
  let c = lb.rgb / a;
  let d = fract(u.y / sp) - 0.5;
  var lit = vec3f(beam(c.r, d, smin, smax), beam(c.g, d, smin, smax), beam(c.b, d, smin, smax)) * c;
  /* A little light always fills the gap: halation in the glass. */
  lit = lit + c * 0.06;
  lit = mix(c, lit, smoothstep(2.0, 3.5, sp * F.k));
  let t = F.time;
  let wander = 1.0 + 0.035 * (0.6 * snoise(vec3f(t * 0.9, 2.0, 0.0)) + 0.4 * snoise(vec3f(t * 3.1, 4.0, 1.0)));
  let fr = floor(t * 30.0);
  let g = (h21(floor(i.pos.xy / max(1.0, F.k * 0.6)) + fr * 17.0) - 0.5) * U[0].w;
  var o = mix(c, lit * wander, op);
  o = max(vec3f(0.0), o * (1.0 + g));
  o = select(o, 0.85 + 0.15 * (1.0 - exp(-(o - 0.85) / 0.15)), o > vec3f(0.85));
  return vec4f(enc3(o) * lb.a, lb.a);
}`;
const scanLines = (key, s0) => {
    const p = planScanLines(s0.ctx);
    const prm = s0.effects.scanLines.params;
    const thick = (prm.thickness ?? 1);
    return {
        key,
        animated: true,
        inner: false,
        draw(s, _t, base) {
            /* thickness 1..10 -> beam sigma 0.22..0.48 of a period at full
               brightness. */
            const smax = 0.22 + 0.029 * (thick - 1);
            const out = s.e.take();
            s.e.run({ key: "scan2", code: SCAN, textures: [base], target: out,
                uniforms: [p.sp, smax, Math.min(1, p.op * 1.15), p.grainOp * 0.6] });
            return out;
        },
    };
};
/* The skin, from the SVG's #crtSkin: the tube's dot mask printed onto the
   damage painted over the tube, keeping the damage's own picture.

   The same round triad as the tube, on the same cell from the same origin,
   antialiased per device pixel: in a dot the damage keeps its colour tinted
   60% towards that phosphor, between dots it drops to 40%, and a x1.9 gain
   brings the mean back. Before that it takes the SVG tube's tone — x1.6
   saturation and the per-channel tables skinTables(look), interpolated
   exactly as feFuncR type="table" does — so a light piece's melt lanes are
   not pale bars on a purple screen. Applied wherever the damage changed the frame — the
   one thing this paint reads the image for, and it decides nothing by it:
   the layers, their order and their geometry are the plans'. The first paint
   keeps a copy of the frame as the tube left it, the second compares. */
const COPY = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f { return textureLoad(t0, vec2i(i.pos.xy), 0); }`;
/* The tables depend on Old / New, so the shader is built per Look and keyed
   by it. */
const skinCode = (look) => {
    const t = skinTables(look);
    return HQ + /* wgsl */ `
fn tbl(v: f32, t: array<f32, 11>) -> f32 {
  let x = sat(v) * 10.0;
  let i = min(u32(floor(x)), 9u);
  return mix(t[i], t[i + 1u], x - f32(i));
}
fn beamS(c: f32, d: f32) -> f32 {
  let sg = mix(0.3, 0.5, sqrt(sat(c)));
  return mix(1.0, exp(-pow(abs(d) / sg, 2.4)), 0.5);
}
fn dotAt(l: vec2f, c: vec2f, r: f32, px: f32) -> f32 {
  return smoothstep(r + px * 0.5, r - px * 0.5, length(l - c));
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let post = textureLoad(t0, vec2i(i.pos.xy), 0);
  if (!inside(u)) { return post; }
  let pre = textureLoad(t1, vec2i(i.pos.xy), 0);
  let dd = abs(post - pre);
  let w = smoothstep(0.015, 0.06, max(max(dd.r, dd.g), dd.b));
  if (w <= 0.0) { return post; }
  let P = U[0].x;
  let ch = U[0].y;
  let r = U[0].z;
  let y1 = U[0].w;
  let y2 = U[1].x;
  let l = vec2f(u.x - floor(u.x / P) * P, u.y - floor(u.y / ch) * ch);
  let px = 1.0 / F.k;
  let red = max(dotAt(l, vec2f(P / 6.0, y1), r, px), dotAt(l, vec2f(P * 2.0 / 3.0, y2), r, px));
  let grn = max(max(dotAt(l, vec2f(P / 2.0, y1), r, px), dotAt(l, vec2f(0.0, y2), r, px)), dotAt(l, vec2f(P, y2), r, px));
  let blu = max(dotAt(l, vec2f(P * 5.0 / 6.0, y1), r, px), dotAt(l, vec2f(P / 3.0, y2), r, px));
  /* The tube's tone: saturate as feColorMatrix does, then the tables. */
  let RB = array<f32, 11>(${t.rb.split(" ").map(Number).map((v) => v.toFixed(5)).join(", ")});
  let G = array<f32, 11>(${t.g.split(" ").map(Number).map((v) => v.toFixed(5)).join(", ")});
  let L = dot(post.rgb, vec3f(0.2126, 0.7152, 0.0722));
  let s = sat3(vec3f(L) + 1.6 * (post.rgb - vec3f(L)));
  let toned = vec3f(tbl(s.r, RB), tbl(s.g, G), tbl(s.b, RB));
  /* Gap 0.4; a dot is 1 in its own channel and 0.4 in the others. */
  let m = vec3f(0.4) + 0.6 * vec3f(red, grn, blu);
  /* The beam, on the tube's lines and half as deep, as the SVG skin burns
     it: the tables were measured on the tube without its beam. */
  let d = fract(u.y / (ch * 2.0)) - 0.5;
  let bw = mix(vec3f(1.0), vec3f(beamS(toned.r, d), beamS(toned.g, d), beamS(toned.b, d)), U[1].y);
  let printed = vec4f(min(toned * bw * m * 1.9, vec3f(1.0)) * post.a, post.a);
  return mix(post, printed, w);
}`;
};
/** The skin's two paints, to go either side of the damage over the tube. */
export function crtSkin(s0) {
    const p = planCrt(s0.ctx);
    let kept = null;
    return [
        {
            key: "crtSkinKeep",
            animated: true,
            inner: false,
            draw(s, _t, base) {
                if (kept)
                    s.e.release(kept);
                kept = s.e.take();
                s.e.run({ key: "crtSkinCopy", code: COPY, textures: [base], target: kept });
                return base;
            },
        },
        {
            key: "crtSkin",
            animated: true,
            inner: false,
            draw(s, _t, base) {
                if (!kept)
                    return base;
                const out = s.e.take();
                s.e.run({
                    key: `crtSkin${p.look}`, code: skinCode(p.look), textures: [base, kept], target: out,
                    uniforms: [p.P, p.rowH * 2, p.r, p.cy1, p.cy2, p.look / 100, 0, 0],
                });
                s.e.release(kept);
                kept = null;
                return out;
            },
        },
    ];
}
export const CRT = { crtStatic, scanLines };
//# sourceMappingURL=crt.js.map