/* Melt / Drip, Melt Streams and Staircase.
 *
 * The plans in svg/layers/melt.ts decide where every drip, lane and bar is
 * and how fast it moves; these draw them as material rather than as windows.
 * The SVG can only slide the picture inside a fixed rounded rectangle and
 * fade it in and out; here each one is a shader over a storage buffer of its
 * plan, timed on the GPU from the same durations and begins, so nothing is
 * rebuilt on the CPU per frame.
 *
 * All three paint with `laneLook`, as the SVG does: it is how these lanes
 * look on every token.
 */
import { planMeltDrip, planMeltStreams, planStaircase } from "../../svg/plans.js";
import { HQ } from "../hq.js";
/* Melt / Drip as pixels running.

   Not liquid, not glossy: the picture's own pixels sliding down. Each drip
   is the plan's column (centre, width, melt line, length, timing). Inside
   it, every column of art pixels takes the colour at the melt line and
   drags it downward, the way a pixel-sorted streak does, with a little of
   the picture beneath still bleeding through so the run carries texture.
   Each art-pixel column has its own length, hashed, so the bottom edge is
   ragged and stepped like paint off a brush, and the lengths grow in GIF
   steps over the drip's cycle, hold, then cut out: no fade, no easing
   curve, a loop.

   Storage: 8 floats a drip (cx, startY, half width, maxLen, flow, dur,
   begin, hash). Everything snaps to the art-pixel grid. */
const DRIP = HQ + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  var c = textureLoad(t0, vec2i(i.pos.xy), 0);
  let n = i32(U[0].x);
  let t = F.time;
  let ax = floor(u.x);
  let ay = floor(u.y);
  for (var k = 0; k < n; k++) {
    let o = k * 8;
    let cx = s0[o]; let y0 = floor(s0[o + 1]); let hw = s0[o + 2]; let ml = s0[o + 3];
    if (ax < floor(cx - hw) || ax >= floor(cx + hw) || ay < y0) { continue; }
    let dur = s0[o + 5]; let bg = s0[o + 6]; let hs = s0[o + 7];
    let cy = fract((t - bg) / dur);
    /* Grow for most of the cycle, hold, then cut. */
    let grow = min(1.0, cy / 0.8);
    let col = ax - floor(cx - hw);
    let r = h11(col * 7.13 + hs * 101.0 + f32(k) * 3.0);
    let r2 = h11(col * 3.71 + f32(k) * 11.0 + 9.0);
    let len = floor(ml * grow * (0.35 + 0.65 * r * r));
    if (ay >= y0 + len) { continue; }
    let d = ay - y0;
    /* What runs: the melt line's pixel, dragged; partway down the colour
       re-samples a little lower, so the streak has bands, not one flat
       bar. */
    let step = floor(d / max(3.0, ml * 0.18)) ;
    let src = vec2f(ax + 0.5, y0 + 0.5 + step * (1.0 + floor(r2 * 3.0)));
    var run = at(t1, clamp(src, vec2f(0.0), F.user - 0.5));
    let under = at(t1, vec2f(ax + 0.5, ay + 0.5));
    run = mix(run, under, 0.18);
    /* The tip: the last pixel catches light. */
    if (ay >= y0 + len - 1.0) { run = vec4f(min(run.rgb * 1.35 + 0.08, vec3f(run.a)), run.a); }
    c = overP(c, run);
  }
  return c;
}`;
const meltDrip = (key, s0) => {
    const drips = planMeltDrip(s0.ctx);
    const data = new Float32Array(Math.max(1, drips.length) * 8);
    drips.forEach((d, i) => {
        data.set([d.xLeft + d.dw / 2, d.startY, d.dw / 2, d.maxLen, d.flow, Math.max(0.5, d.durN), d.delay, (i * 0.618) % 1], i * 8);
    });
    let buf = null;
    return {
        key,
        animated: true,
        inner: true,
        draw(s, _t, base) {
            buf ?? (buf = s.e.storage(data));
            const out = s.e.take();
            s.e.run({ key: "drip3", code: DRIP, textures: [base, s.lane], storage: [buf], uniforms: [drips.length], target: out });
            return out;
        },
        dispose() { buf?.destroy(); buf = null; },
    };
};
/* Melt Streams as wet paint running.

   Each lane is still the plan's rounded window with the picture travelling
   down through it on the treadmill. What the window shows changes: every
   pixel integrates what passed through it a moment ago, with exponentially
   falling weights (Streak sets the tail's length), so colour arrives with a
   sharp head and a long fading tail, the smear of paint moving, not a
   picture sliding. The lane's walls breathe a little (slow noise on each
   edge), it carries a vertical wet highlight a third of the way across and
   darkens toward its walls, so it reads as a run of liquid with depth.

   Storage: 8 floats a lane (x, top, w, h, rx, dur, begin, 0). */
const STREAM = HQ + /* wgsl */ `
fn rrect(p: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p) - half + r;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  var c = textureLoad(t0, vec2i(i.pos.xy), 0);
  let n = i32(U[0].x);
  let tail = U[0].y;
  let sh = F.user.y;
  for (var k = 0; k < n; k++) {
    let o = k * 8;
    let x = s0[o]; let top = s0[o + 1]; let w = s0[o + 2]; let h = s0[o + 3];
    if (u.x < x - 2.0 || u.x > x + w + 2.0 || u.y < top - 2.0 || u.y > top + h + 2.0) { continue; }
    let r = s0[o + 4]; let dur = s0[o + 5]; let bg = s0[o + 6];
    let wob = 0.35 * min(1.0, w * 0.2);
    let l = snoise(vec3f(u.y * 0.06, F.time * 0.3, f32(k) * 3.1)) * wob;
    let rr = snoise(vec3f(u.y * 0.06 + 9.0, F.time * 0.3, f32(k) * 3.1)) * wob;
    let ctr = vec2f(x + w * 0.5 + (l + rr) * 0.5, top + h * 0.5);
    let d = rrect(u - ctr, vec2f(w * 0.5 + (rr - l) * 0.5, h * 0.5), r);
    let cov = sat(0.5 - d * F.k);
    if (cov <= 0.0) { continue; }
    let scroll = sh * fract((F.time - bg) / dur);
    var acc = vec3f(0.0);
    var ws = 0.0;
    for (var j = 0; j < 10; j++) {
      let wj = exp(-f32(j) / 2.6);
      var sy = u.y - scroll + f32(j) * tail;
      sy = sy - floor(sy / sh) * sh;
      acc += toLin(at(t1, vec2f(u.x, sy))).rgb * wj;
      ws += wj;
    }
    var col = acc / ws;
    let fxl = sat((u.x - x) / max(w, 1.0));
    let wall = 1.0 - 0.22 * pow(abs(fxl - 0.5) * 2.0, 3.0);
    let hl = exp(-pow((fxl - 0.32) / 0.09, 2.0)) * 0.16;
    col = col * wall + vec3f(hl);
    c = overP(c, vec4f(enc3(min(col, vec3f(1.0))), 1.0) * cov);
  }
  return c;
}`;
const meltStreams = (key, s0) => {
    const lanes = planMeltStreams(s0.ctx);
    const streak = (s0.effects.meltStreams?.params.streak ?? 55) / 100;
    const data = new Float32Array(Math.max(1, lanes.length) * 8);
    lanes.forEach((l, i) => data.set([l.lx, l.top, l.w1, l.lh, l.rx, Math.max(0.5, l.durN), l.begin, 0], i * 8));
    let buf = null;
    return {
        key,
        animated: true,
        inner: true,
        draw(s, _t, base) {
            buf ?? (buf = s.e.storage(data));
            const out = s.e.take();
            /* streak 5..100 -> a tail step of 0.3..3 art px a tap. */
            s.e.run({ key: "stream2", code: STREAM, textures: [base, s.lane], storage: [buf], uniforms: [lanes.length, 0.3 + 2.7 * streak], target: out });
            return out;
        },
        dispose() { buf?.destroy(); buf = null; },
    };
};
/* Staircase as a mechanism.

   The plan's bars slide their picture along a spiral (gdx, gdy per cycle);
   the SVG slides them smoothly and wobbles the whole layer with turbulence,
   which reads as soft. Here each bar moves in held steps (eight a cycle,
   each a quick ease into a hold), like an indexing mechanism or a stepped
   scan. A hashed fifth of the bars carries its picture turned a quarter, and
   every bar has a crisp seam: a dark inner edge and a light top lip, so the
   stacked bars read as cut strata.

   Storage: 12 floats a bar (x, y, w, h, pxo, pyo, gdx, gdy, begin, horiz,
   rot, 0). */
const STAIR = HQ + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  var c = textureLoad(t0, vec2i(i.pos.xy), 0);
  let n = i32(U[0].x);
  let dur = U[0].y;
  for (var k = 0; k < n; k++) {
    let o = k * 12;
    let x = s0[o]; let y = s0[o + 1]; let w = s0[o + 2]; let h = s0[o + 3];
    let cov = sat(0.5 + min(min(u.x - x, x + w - u.x), min(u.y - y, y + h - u.y)) * F.k);
    if (cov <= 0.0) { continue; }
    let ph = fract((F.time - s0[o + 8]) / dur) * 8.0;
    let cs = (floor(ph) + smoothstep(0.78, 1.0, fract(ph))) / 8.0;
    var q = u;
    if (s0[o + 10] > 0.5) {
      let m = vec2f(x + w * 0.5, y + h * 0.5);
      q = m + vec2f(u.y - m.y, -(u.x - m.x));
    }
    q = q + vec2f(s0[o + 4] + s0[o + 6] * cs, s0[o + 5] + s0[o + 7] * cs);
    if (s0[o + 9] > 0.5) { q.x = q.x - floor(q.x / F.user.x) * F.user.x; }
    else { q.y = q.y - floor(q.y / F.user.y) * F.user.y; }
    /* A sample off the picture is transparent and lets the frame show, as
       the SVG's clipped window does. */
    let smp = at(t1, q);
    if (smp.a <= 0.0) { continue; }
    var col = toLin(smp).rgb / smp.a;
    let e = min(min(u.x - x, x + w - u.x), min(u.y - y, y + h - u.y));
    col *= 1.0 - 0.4 * (1.0 - smoothstep(0.0, 0.9, e));
    col += vec3f(0.1) * (1.0 - smoothstep(0.0, 0.6, u.y - y)) * smoothstep(0.0, 0.3, e + 0.3);
    c = overP(c, vec4f(enc3(min(col, vec3f(1.0))), 1.0) * (cov * smp.a));
  }
  return c;
}`;
const staircase = (key, s0) => {
    const { flowDur, bars } = planStaircase(s0.ctx);
    const data = new Float32Array(Math.max(1, bars.length) * 12);
    bars.forEach((b, i) => {
        const horiz = b.gdx !== 0 || (b.gdy === 0 && b.c2x !== 0);
        /* A quarter of the bars, picked by golden-ratio hash, turn their picture. */
        const rot = ((i * 0.6180339) % 1) < 0.2 ? 1 : 0;
        data.set([b.x0, b.y0, b.w, b.h, b.pxo, b.pyo, b.gdx, b.gdy, b.begin, horiz ? 1 : 0, rot, 0], i * 12);
    });
    let buf = null;
    return {
        key,
        animated: true,
        inner: true,
        draw(s, _t, base) {
            buf ?? (buf = s.e.storage(data));
            const out = s.e.take();
            s.e.run({ key: "stair2", code: STAIR, textures: [base, s.lane], storage: [buf], uniforms: [bars.length, flowDur], target: out });
            return out;
        },
        dispose() { buf?.destroy(); buf = null; },
    };
};
export const MELT = { meltDrip, meltStreams, staircase };
//# sourceMappingURL=melt.js.map