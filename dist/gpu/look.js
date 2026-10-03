/* The base picture: channel split, the treatment chain, the colour transfer.
 *
 * buildSVG folds these into #glitchMain (chain + colour) and #glitchLook
 * (split + chain + colour). Here they are passes over frame-sized textures,
 * in the same order, each the per-pixel form of the filter primitives that
 * layer emits:
 *
 *   Displacement Map, Pixel Distortion, Byte Bend, Slit Scan
 *
 * then Channel Corruption's slopes. Everything reads its plan, so a section,
 * a zone or a band is where the SVG puts it.
 *
 * Where the SVG builds a smooth function out of flood slabs and a blur (Slit
 * Scan's displacement curve, Byte Bend's shatter ramps), the shader evaluates
 * the blurred staircase exactly, as a sum of error functions, instead of
 * approximating the approximation.
 */
import { planDisplacementMap, planPixelDistortion, planByteBend, planSlitScan, bbRampLevel, splitOffsets, colourSlopes, SS_SLABS, SH_SLABS, } from "../svg/plans.js";
import { fx } from "../svg/fmt.js";
import { HQ } from "./hq.js";
/** The chain stages that are on, in compositing order. */
const CHAIN = ["displacementMap", "pixelDistortion", "byteBend", "slitScan"];
/* Channel Shift as a lens disperses: not three hard ghosts but a continuous
   spectrum smeared along the polyline blue offset -> 0 -> red offset. Each
   tap is weighted by a violet-blue-green-yellow-red ramp, and every channel
   is normalised by its own weight sum, so a neutral area stays neutral and
   white stays white. The taps sit in three narrow clusters, around the
   blue, green and red positions, each a fifth of an arm wide but never
   more than about 1.2 art pixels, so each
   channel stays a crisp copy with a soft rainbow edge (the cluster's own
   spread runs through cyan, yellow and violet): an even spread along the
   whole path smears the picture into a motion blur once the offsets are
   long. Taps are spread by a per-pixel interleaved-gradient
   offset (fixed in time) so a long smear is smooth instead of stepped, and
   everything sums in linear light. The endpoints are the SVG's offsets, so
   the fringe reaches exactly as far as the split it replaces. */
const SPLIT = HQ + /* wgsl */ `
fn spectral(t: f32) -> vec3f {
  return sat3(vec3f(t * 1.5 + 0.1, 1.15 - abs(t) * 1.4, -t * 1.5 + 0.1));
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let n = i32(U[1].x);
  let j = ign(i.pos.xy, 0.0);
  var acc = vec3f(0.0);
  var wsum = vec3f(0.0);
  var a = 0.0;
  for (var k = 0; k < n; k++) {
    let per = n / 3;
    let cl = k / per;
    let ts = (f32(k - cl * per) + j) / f32(per) * 2.0 - 1.0;
    let t = clamp(f32(cl) - 1.0 + U[1].y * ts, -1.2, 1.2);
    let o = select(t * U[0].xy, -t * U[0].zw, t < 0.0);
    let c = srcAt(t0, u - o);
    let w = spectral(t);
    acc += lin3(unpremul(c).rgb) * c.a * w;
    wsum += w;
    a = max(a, c.a);
  }
  let rgb = acc / max(wsum, vec3f(1e-4));
  return vec4f(enc3(rgb / max(a, 1e-4)) * a, a);
}`;
const SOURCE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f { return srcAt(t0, user(i.pos)); }`;
/* Channel Corruption as cross-processing. The SVG multiplies each sRGB
   channel by a slope and clips, which flattens a pushed channel into a
   plate of primary colour. Here the same slope is an exposure in linear
   light, each channel also gets a contrast twist around 18% grey (a pushed
   channel steepens, a pulled one flattens, as crossed film curves do), a
   pulled channel keeps a faint lifted toe so the shadows carry the tint,
   and every channel rolls off through a soft shoulder instead of clipping.
   U[0] = slopes, U[1] = boosts / 100. */
const COLOUR = HQ + /* wgsl */ `
fn roll(x: f32) -> f32 {
  let s = 0.72;
  if (x <= s) { return x; }
  return s + (1.0 - s) * (1.0 - exp(-(x - s) / (1.0 - s)));
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let c = unpremul(textureLoad(t0, vec2i(i.pos.xy), 0));
  let b = U[1].xyz;
  var l = lin3(c.rgb) * pow(U[0].xyz, vec3f(2.2));
  l = 0.18 * exp2(log2(max(l, vec3f(1e-5)) / 0.18) * (1.0 + 0.3 * b));
  l = max(l, 0.012 * max(-b, vec3f(0.0)));
  let o = vec3f(roll(l.r), roll(l.g), roll(l.b));
  return premul(vec4f(enc3(o), c.a));
}`;
/* Displacement Map as liquid glass. The SVG uses the picture, read Scale
   away, as its own map, which at this resolution tears into speckle. Here
   the map is the curl of a domain-warped noise potential (Quilez's
   f(p + f(p))), so the picture is swirled rather than scattered: curl has
   no sources or sinks, nothing pinches or bunches. The potential takes a
   share of the picture's own luma, so the swirl still bends around what is
   painted. Scale sets the wavelength, intensity the reach. Each channel is
   pushed a little further than the last (dispersion), and the height's
   slope lights a faint glassy highlight on the crests. U[0] = (wavelength,
   reach, seed, 0). */
const DISPLACE = HQ + /* wgsl */ `
fn pot(p: vec2f, sd: f32) -> f32 {
  let q = vec2f(fbm3(vec3f(p, sd), 2), fbm3(vec3f(p + vec2f(5.2, 1.3), sd), 2));
  return fbm3(vec3f(p + 1.2 * q, sd + 4.0), 3);
}
fn field(u: vec2f) -> vec3f {
  let wl = U[0].x;
  let p = u / wl;
  let sd = U[0].z;
  let l = luma(unpremul(at(t0, u)).rgb);
  let e = 0.35;
  let a = pot(p + vec2f(0.0, e), sd);
  let b = pot(p - vec2f(0.0, e), sd);
  let c = pot(p + vec2f(e, 0.0), sd);
  let d = pot(p - vec2f(e, 0.0), sd);
  let curl = vec2f(a - b, -(c - d)) / (2.0 * e);
  return vec3f(curl, (a + b + c + d) * 0.25 + 0.25 * l);
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let f = field(u);
  let reach = U[0].y;
  /* The curl of this potential peaks around 3; normalise so reach is
     roughly the largest displacement in art units. */
  let d = f.xy * (reach / 3.0);
  let clampU = vec2f(0.0);
  let r = at(t0, clamp(u + d * 1.0, clampU, F.user));
  let g = at(t0, clamp(u + d * 1.035, clampU, F.user));
  let b = at(t0, clamp(u + d * 1.07, clampU, F.user));
  var c = vec4f(r.r, g.g, b.b, max(r.a, max(g.a, b.a)));
  /* The crest highlight: the potential's slope as a normal, lit from the
     upper left. Kept faint; it is a sheen, not a material. */
  let n = normalize(vec3f(-f.xy * 0.35, 1.0));
  let spec = pow(sat(dot(n, normalize(vec3f(-0.5, -0.6, 0.62)))), 24.0) * 0.18 * sat(reach / 20.0);
  c = vec4f(c.rgb + spec * c.a, c.a);
  return sat4(c);
}`;
/* Pixel Distortion as a decoder losing its place. The SVG sums two
   turbulence waves into a smooth displacement, which reads as wobble. A
   damaged stream does not wobble: it slips whole rows and whole blocks by
   whole pixels. So:

   the rows are cut into bands whose height follows the vertical frequency,
   and each band slides sideways by an integer number of art pixels, most a
   little, a few a lot (a squared distribution), wrapping at the frame edge;

   the columns get the same treatment at 0.6 the strength, the SVG's bias;

   over that, a quadtree (32, 16, 8 art px) picks blocks to displace
   rigidly, splitting deeper where the frequency is higher, and a displaced
   block's red and blue slip one pixel apart, which is what a broken
   macroblock looks like.

   Damage comes in bursts, not as an even scatter: a slow noise down the
   frame (and across it, for the columns) opens and closes damaged slices,
   and both the slips and the blocks live inside them. An even scatter at
   full intensity just reads as static.

   Every offset is a whole art pixel, so the pixel art stays crisp. Static,
   like the rest of the chain. U[0] = (row band, col band, amp, seed),
   U[1] = (block fraction, depth, 0, 0). */
const DISTORT = HQ + /* wgsl */ `
fn burst(x: f32, sd: f32) -> f32 {
  return smoothstep(-0.35, 0.3, fbm3(vec3f(x / 70.0, sd * 0.37, 2.0), 2));
}
fn slip(i: f32, sd: f32, amp: f32, z: f32) -> f32 {
  let n = h11(i * 7.0 + sd * 131.0) * 2.0 - 1.0;
  let gate = step(0.8 - 0.6 * z, h11(i * 13.0 + sd * 17.0 + 3.0));
  return round(sign(n) * n * n * amp * gate * (0.3 + 0.7 * z));
}
fn wrapX(x: f32) -> f32 { return x - floor(x / F.user.x) * F.user.x; }
fn wrapY(y: f32) -> f32 { return y - floor(y / F.user.y) * F.user.y; }
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  if (!inside(u)) { return vec4f(0.0); }
  let rb = U[0].x;
  let cb = U[0].y;
  let amp = U[0].z;
  let sd = U[0].w;
  let zy = burst(floor(u.y / rb) * rb, sd);
  let zx = burst(floor(u.x / cb) * cb, sd + 5.0);
  var q = u;
  q.x = wrapX(q.x + slip(floor(u.y / rb), sd, amp, zy));
  q.y = wrapY(q.y + slip(floor(u.x / cb), sd + 9.0, amp * 0.35, zx * zx));
  /* Quadtree blocks. */
  var bo = vec2f(0.0);
  var hit = 0.0;
  var size = 32.0;
  for (var lvl = 0; lvl < i32(U[1].y); lvl++) {
    let cell = floor(u / size);
    let h = h22(cell + vec2f(sd * 3.0 + f32(lvl) * 101.0, f32(lvl) * 37.0));
    if (h.x < U[1].x * zy * 1.6) {
      bo = round((h22(cell * 1.7 + 11.0 + f32(lvl)) * 2.0 - 1.0) * vec2f(amp * 1.2, amp * 0.4));
      hit = 1.0;
    }
    size = size * 0.5;
  }
  q = vec2f(wrapX(q.x + bo.x), wrapY(q.y + bo.y));
  if (hit < 0.5) { return at(t0, q); }
  let r = at(t0, vec2f(wrapX(q.x + 1.0), q.y));
  let g = at(t0, q);
  let b = at(t0, vec2f(wrapX(q.x - 1.0), q.y));
  return vec4f(r.r, g.g, b.b, g.a);
}`;
/* Byte Bend stage 1: sections, later band over earlier. Each section is
   (kind, y, h, a, b): shift (a = q, b = rot), swap (a = which), fold
   (a = teeth), smear (a = sx, b = len). Channel matrices act on
   unpremultiplied colour and the result is premultiplied by the alpha the
   matrix produced, so the "next pixel" half of a rotation, whose matrix
   writes alpha 0, contributes nothing, exactly as in the SVG. */
const BB1 = /* wgsl */ `
fn rotA(c: vec4f, r: i32) -> vec4f {
  if (r == 1) { return vec4f(c.g, c.b, c.a, 1.0); }
  if (r == 2) { return vec4f(c.b, c.a, 0.0, 1.0); }
  if (r == 3) { return vec4f(c.a, 0.0, 0.0, 1.0); }
  return vec4f(c.rgb, 1.0);
}
fn fold(v: f32, n: f32) -> f32 {
  let x = clamp(v, 0.0, 1.0) * n;
  let k = min(floor(x), n - 1.0);
  let a = select(1.0, 0.0, (i32(k) % 2) == 0);
  let b = 1.0 - a;
  return a + (b - a) * (x - k);
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  var c = at(t0, u);
  let n = i32(U[0].x);
  for (var s = 0; s < n; s++) {
    let p = U[1 + s * 2];
    let q = U[2 + s * 2];
    let y = p.y;
    let h = p.z;
    if (u.y < y || u.y >= y + h || u.x < 0.0 || u.x > F.user.x) { continue; }
    let kind = i32(p.x);
    var o = vec4f(0.0);
    if (kind == 0) {
      o = premul(sat4(rotA(unpremul(at(t0, u + vec2f(p.w, 0.0))), i32(q.x))));
    } else if (kind == 1) {
      let a = unpremul(at(t0, u));
      if (p.w < 0.5) { o = premul(vec4f(a.b, a.g, a.r, 1.0)); } else { o = premul(vec4f(a.g, a.r, a.b, 1.0)); }
    } else if (kind == 2) {
      let a = unpremul(at(t0, u));
      o = premul(vec4f(fold(a.r, p.w), fold(a.g, p.w), fold(a.b, p.w), a.a));
    } else {
      let sx = p.w;
      let len = q.x;
      o = at(t0, vec2f(sx + (u.x - sx) - floor((u.x - sx) / len) * len, u.y));
    }
    c = overP(c, o);
  }
  return c;
}`;
/* Byte Bend stage 2: the staircase zones, each a tiled ramp of flat slabs
   displacing its band sideways, with wrap. Six vec4s a zone: (a, b, rate,
   period), (slabs, 0, 0, 0), then the slab greys from bbRampLevel. */
const BB2 = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = at(t0, u);
  if (!inside(u)) { return base; }
  let n = i32(U[0].x);
  let vertical = U[0].y > 0.5;
  let along = select(u.x, u.y, vertical);
  let across = select(u.y, u.x, vertical);
  let span = select(F.user.y, F.user.x, vertical);
  for (var z = 0; z < n; z++) {
    let o = 1 + z * 6;
    let p = U[o];
    if (along < p.x || along >= p.y) { continue; }
    let rate = p.z;
    let period = p.w;
    let slabs = i32(U[o + 1].x);
    let c = along - floor(along / period) * period;
    var k = i32(floor(c * f32(slabs) / period));
    if (floor(period * f32(k + 1) / f32(slabs)) <= c) { k = k + 1; }
    k = clamp(k, 0, slabs - 1);
    let g = U[o + 2 + k / 4][k % 4];
    /* The unused channel is pinned to 128, which is not quite 0.5. */
    let side = rate * 2.0 * (128.0 / 255.0 - 0.5);
    var s = across + rate * 2.0 * (g - 0.5);
    s = s - floor(s / span) * span;
    let q = select(vec2f(along + side, s), vec2f(s, along + side), vertical);
    return overP(base, at(t0, q));
  }
  return base;
}`;
/* A staircase of n flat slabs, slab i = (lo_i, hi_i) with value g_i, blurred
   by a Gaussian of sigma, evaluated exactly, as the sum of each slab's
   share of the kernel. */
const ERF = /* wgsl */ `
fn erf(x: f32) -> f32 {
  let s = sign(x);
  let a = abs(x);
  let t = 1.0 / (1.0 + 0.3275911 * a);
  let y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * exp(-a * a);
  return s * y;
}
fn cdf(x: f32, sigma: f32) -> f32 { return 0.5 * (1.0 + erf(x / (sigma * 1.41421356))); }
`;
/* Byte Bend stage 3: the shatter: two quantised ramps at two angles, each
   cell slid rigidly by a scrambled offset. */
const BB3 = ERF + /* wgsl */ `
fn ramp(x: f32, span: f32, pad: f32, sigma: f32) -> f32 {
  var v = 0.0;
  for (var i = 0; i < ${SH_SLABS}; i++) {
    let lo = floor(span * f32(i) / ${SH_SLABS}.0) - pad;
    let hi = floor(span * f32(i + 1) / ${SH_SLABS}.0) - pad;
    let g = floor(255.0 * f32(i) / ${SH_SLABS - 1}.0) / 255.0;
    v += g * (cdf(hi - x, sigma) - cdf(lo - x, sigma));
  }
  return v;
}
fn table(v: f32, n: i32, base: i32) -> f32 {
  let k = clamp(i32(floor(v * f32(n))), 0, n - 1);
  let e = U[base + k / 4];
  return e[k % 4];
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let stair = at(t0, u);
  let cells = i32(U[0].x);
  let shard = U[0].y;
  let wa = U[0].z;
  let wb = U[0].w;
  let X = ramp(u.x, U[1].x, U[1].z, U[1].w);
  let Y = ramp(u.y, U[1].y, U[2].x, U[2].y);
  let A = clamp(wa * X + (1.0 - wa) * Y, 0.0, 1.0);
  let B = clamp(wb * X + (1.0 - wb) * (1.0 - Y), 0.0, 1.0);
  let r = table(A, cells, 3);
  let g = table(B, cells, 6);
  let d = at(t0, u + shard * 2.0 * (vec2f(r, g) - 0.5));
  return overP(stair, d);
}`;
/* Slit Scan: the composed band curve, as the SVG's 64 slabs blurred one slab
   wide, evaluated exactly (slab i holds the 8-bit grey the markup writes),
   and then drawn as a slit-scan camera would draw it:

   the curve is read once per slit one art pixel tall, so the stretch comes
   out as fine striations, the record of a scanning slit, instead of a
   smooth rubber warp;

   red and blue read the curve a slit and a half ahead and behind. Where
   the curve is flat nothing changes; where it tears (a band boundary, a
   steep stretch) the channels part, so the colour lives exactly in the
   tears, which is where a real scan delay shows it. */
const SLIT = ERF + /* wgsl */ `
fn curve(a: f32) -> f32 {
  let axis = U[0].y;
  let sigma = U[0].z;
  let bleed = U[1].x;
  var g = 0.0;
  for (var k = 0; k < ${SS_SLABS}; k++) {
    var lo = floor(axis * f32(k) / ${SS_SLABS}.0);
    var hi = floor(axis * f32(k + 1) / ${SS_SLABS}.0);
    if (k == 0) { lo = -bleed; }
    if (k == ${SS_SLABS - 1}) { hi = axis + bleed; }
    let e = U[2 + k / 4];
    g += e[k % 4] * (cdf(hi - a, sigma) - cdf(lo - a, sigma));
  }
  return U[0].w * (g - 0.5);
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let vertical = U[0].x > 0.5;
  let scale = U[0].w;
  let a = select(u.y, u.x, vertical);
  let slit = floor(a) + 0.5;
  let mid = scale * (128.0 / 255.0 - 0.5);
  let dg = curve(slit);
  let dr = curve(slit - 1.5);
  let db = curve(slit + 1.5);
  let side = select(vec2f(mid, 0.0), vec2f(0.0, mid), vertical);
  let ax = select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), vertical);
  let g = at(t0, u + side + ax * dg);
  let r = at(t0, u + side + ax * dr);
  let b = at(t0, u + side + ax * db);
  return vec4f(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
}`;
export function lookSetup(effects, ctx, on, noise) {
    const stages = [];
    for (const key of CHAIN) {
        if (!on(key))
            continue;
        if (key === "displacementMap") {
            const { off, amp } = planDisplacementMap(ctx);
            /* scale 1..50 -> wavelength 43..190 art units; intensity 1..100 ->
               reach up to ~23, on a power curve so the low end stays subtle. */
            const wl = 40 + off * 3;
            const reach = 1 + 22 * Math.pow(amp / 100, 1.3);
            stages.push([{ key: "dm", code: DISPLACE, uniforms: [wl, reach, (off * 7 + amp) % 23, 0] }]);
        }
        else if (key === "pixelDistortion") {
            const p = planPixelDistortion(ctx);
            /* freq 0.006..0.1 -> bands of 40..3 art px; amp (2 x intensity) ->
               a largest slip of up to ~60 px; the block share and depth grow
               with intensity and frequency. */
            const rb = Math.max(3, Math.round(0.25 / p.freqY));
            const cb = Math.max(3, Math.round(0.3 / p.freqX));
            const amp = 1 + p.amp * 0.3;
            const frac = Math.min(0.35, 0.04 + p.amp / 500);
            const depth = 1 + Math.min(2, Math.floor(p.freqY * 30));
            stages.push([{ key: "pd", code: DISTORT,
                    uniforms: [rb, cb, amp, (p.amp * 3 + rb) % 97, frac, depth, 0, 0] }]);
        }
        else if (key === "byteBend") {
            const p = planByteBend(ctx);
            if (!p)
                continue;
            const s1 = [p.sections.length, 0, 0, 0];
            for (const sec of p.sections) {
                if (sec.kind === "shift")
                    s1.push(0, sec.y, sec.h, sec.q, sec.rot, 0, 0, 0);
                else if (sec.kind === "swap")
                    s1.push(1, sec.y, sec.h, sec.which, 0, 0, 0, 0);
                else if (sec.kind === "fold")
                    s1.push(2, sec.y, sec.h, sec.teeth, 0, 0, 0, 0);
                else
                    s1.push(3, sec.y, sec.h, sec.sx, sec.len, 0, 0, 0);
            }
            const s2 = [p.zones.length, p.vertical ? 1 : 0, 0, 0];
            for (const z of p.zones) {
                const slabs = z.reflect ? p.stairs * 2 - 2 : p.stairs;
                const greys = Array.from({ length: 16 }, (_, k) => (k < slabs ? bbRampLevel(k, p.stairs, z.reflect) / 255 : 0));
                s2.push(z.a, z.b, z.rate, z.period, slabs, 0, 0, 0, ...greys);
            }
            const sh = p.shatter;
            const tv = (v) => {
                const out = v.map((x) => Number(fx(x / 1000, 3)));
                while (out.length < 12)
                    out.push(0);
                return out;
            };
            const s3 = [
                sh.cells, sh.shard, Number(fx(sh.wa / 1000, 3)), Number(fx(sh.wb / 1000, 3)),
                sh.spanX, sh.spanY, sh.padX, sh.sigX,
                sh.padY, sh.sigY, 0, 0,
                ...tv(sh.tvA), ...tv(sh.tvB),
            ];
            stages.push([
                { key: "bb1", code: BB1, uniforms: s1 },
                { key: "bb2", code: BB2, uniforms: s2 },
                { key: "bb3", code: BB3, uniforms: s3 },
            ]);
        }
        else if (key === "slitScan") {
            const p = planSlitScan(ctx);
            if (!p)
                continue;
            let ampT = -p.lo > p.hi ? -p.lo : p.hi;
            if (ampT < 1)
                ampT = 1;
            const greys = [];
            for (let i = 0; i < SS_SLABS; i++) {
                const sum = p.d[i] + p.d[i + 1];
                greys.push(Math.floor((255 * sum + 512 * ampT) / (4 * ampT)) / 255);
            }
            const sigma = Math.max(1, Math.floor(p.axis / SS_SLABS));
            const scale = Number(fx((ampT * 2) / 10, 1));
            stages.push([{ key: "ss", code: SLIT,
                    uniforms: [p.vertical ? 1 : 0, p.axis, sigma, scale, Math.floor(p.axis / 5), 0, 0, 0, ...greys] }]);
        }
    }
    const cc = effects.colorChannel?.params;
    const slopes = on("colorChannel") && cc
        ? [...colourSlopes(effects).map((v) => Number(fx(v))), 0,
            cc.redBoost / 100, cc.greenBoost / 100, cc.blueBoost / 100, 0]
        : null;
    const split = on("rgbShift") ? splitOffsets(effects) : null;
    return {
        parts: stages.length,
        render(e, src, withSplit, withChain) {
            let cur = e.take();
            if (withSplit && split) {
                /* The markup writes the offsets to one decimal. */
                const o = [split.rx, split.ry, split.bx, split.by].map((v) => Number(fx(v, 1)));
                /* About one tap per 1.5 device pixels of the longer arm. */
                const reach = Math.max(Math.hypot(o[0], o[1]), Math.hypot(o[2], o[3])) * e.k;
                const taps = 3 * Math.max(2, Math.min(10, Math.ceil(reach / 12)));
                const arm = Math.max(0.5, Math.hypot(o[0], o[1]), Math.hypot(o[2], o[3]));
                e.run({ key: "split", code: SPLIT, textures: [src], uniforms: [...o, taps, Math.min(0.2, 1.2 / arm), 0, 0], target: cur });
            }
            else {
                e.run({ key: "source", code: SOURCE, textures: [src], target: cur });
            }
            for (const group of withChain ? stages : []) {
                for (const st of group) {
                    const out = e.take();
                    e.run({ key: st.key, code: st.code, textures: [cur], uniforms: st.uniforms, target: out, noise: st.noise ?? false });
                    e.release(cur);
                    cur = out;
                }
            }
            if (slopes) {
                const out = e.take();
                e.run({ key: "colour", code: COLOUR, textures: [cur], uniforms: slopes, target: out });
                e.release(cur);
                cur = out;
            }
            return cur;
        },
    };
}
//# sourceMappingURL=look.js.map