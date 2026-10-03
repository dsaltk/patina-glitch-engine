/* Map Collage, from svg/layers/map.ts: scrolling tiles of the picture, the
 * map-editor UI over them (hairlines, crosshairs and labels, a terminal menu,
 * red registration marks that blink and jump), and a fine overlaid grain.
 *
 * Drawn in the plan's own order into one layer, so a tile's outline lands on
 * its tile and the UI lands on all of them, then laid over the frame.
 */
import { planMapCollage } from "../../svg/plans.js";
import { fx } from "../../svg/fmt.js";
import { asWritten, cycle, discrete } from "../smil.js";
import { drawWindows } from "../windows.js";
import { drawShapes } from "../shapes.js";
import { hexRGB } from "./common.js";
import { HQ } from "../hq.js";
const WHITE = [1, 1, 1];
const RED = hexRGB("#e01030");
/* Collage as cut paper. The SVG lays tiles flat onto the frame, which
   reads as a grid of windows. Paper cut out and pasted down sits ON the
   picture: every tile casts a soft drop shadow (Evan Wallace's analytic
   erf box shadow, offset down and right), its content is printed (a touch
   of warm paper tint, a lifted black, a little tooth), and the whole sheet
   carries fine grain that boils at 12 frames a second rather than
   strobing. Tiles, outlines, labels and marks are the plan's.

   Shadow: U[0] = (count, blur, opacity, 0); tiles as (x, y, w, h) in s0. */
const SHADOW = HQ + /* wgsl */ `
fn erf7(x: vec2f) -> vec2f {
  let s = sign(x);
  let a = abs(x);
  var r = 1.0 + (0.278393 + (0.230389 + 0.078108 * (a * a)) * a) * a;
  r *= r;
  return s - s / (r * r);
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  let n = i32(U[0].x);
  let sg = U[0].y;
  let off = vec2f(1.8, 2.8);
  var sh = 0.0;
  for (var k = 0; k < n; k++) {
    let r = vec4f(s0[k * 4], s0[k * 4 + 1], s0[k * 4 + 2], s0[k * 4 + 3]);
    let lo = r.xy + off;
    let hi = r.xy + r.zw + off;
    if (u.x < lo.x - 3.0 * sg || u.y < lo.y - 3.0 * sg || u.x > hi.x + 3.0 * sg || u.y > hi.y + 3.0 * sg) { continue; }
    let q = 0.5 + 0.5 * (erf7((hi - u) / (sg * 1.4142)) - erf7((lo - u) / (sg * 1.4142)));
    let a = (q.x - 0.5) * (q.y - 0.5) * 4.0;
    sh = max(sh, sat(a));
  }
  let lb = toLin(base);
  return toEnc(vec4f(lb.rgb * (1.0 - sh * U[0].z), lb.a));
}`;
/* Print the tile layer (t1) over the frame: paper tint and tooth on the
   tiles only, then the fine grain over everything. */
const PRINT = HQ + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  var t = at(t1, u);
  if (t.a > 0.0) {
    let c = unpremul(t);
    var l = lin3(c.rgb);
    l = l * vec3f(0.97, 0.95, 0.9) + vec3f(0.012, 0.011, 0.01);
    l *= 0.96 + 0.04 * snoise(vec3f(u * 1.3, 2.0));
    t = vec4f(enc3(l) * t.a, t.a);
  }
  var o = overP(base, t);
  if (U[0].x > 0.0) {
    let fr = floor(F.time * 12.0);
    let gp = floor(i.pos.xy / max(1.0, F.k * 0.45));
    let g = h21(gp + fr * 31.0) + h21(gp * 1.7 + fr * 17.0 + 3.0) - 1.0;
    let lo = toLin(o);
    let L = lumL(lo.rgb);
    let amp = U[0].x * 2.2 * sqrt(sat(L * (1.0 - L)) + 0.02);
    o = toEnc(vec4f(max(vec3f(0.0), lo.rgb * (1.0 + g * amp)), lo.a));
  }
  return o;
}`;
const mapCollage = (key, s0) => {
    const plan = planMapCollage(s0.ctx);
    const { sw, sh } = s0.ctx;
    const tiles = plan.tiles.map((t) => ({ ...t, dur: asWritten(t.durN, 1), start: asWritten(t.begin, 1) }));
    /** The layer's contents at time t, as ordered batches. */
    const batches = (t) => {
        const out = [];
        const push = (b) => {
            const last = out[out.length - 1];
            if (last && last.kind === "win" && b.kind === "win")
                last.wins.push(...b.wins);
            else if (last && last.kind === "shape" && b.kind === "shape")
                last.shapes.push(...b.shapes);
            else if (last && last.kind === "text" && b.kind === "text" && last.size === b.size)
                last.runs.push(...b.runs);
            else
                out.push(b);
        };
        for (const tl of tiles) {
            const c = cycle(t, tl.dur, tl.start) ?? 0;
            const horiz = tl.gdx !== 0;
            push({ kind: "win", wins: [{
                        x: tl.x0, y: tl.y0, w: tl.cw, h: tl.ch,
                        tx: -(tl.pxo + tl.gdx * c), ty: -(tl.pyo + tl.gdy * c),
                        ...(horiz ? { ox: 0, wrapX: sw } : { oy: 0, wrapY: sh }),
                    }] });
            if (tl.outline) {
                /* stroke-width 1, centred on the edge. */
                const { x0: x, y0: y, cw: w, ch: h } = tl;
                const o = { rgb: WHITE, opacity: 0.3 };
                push({ kind: "shape", shapes: [
                        { x: x - 0.5, y: y - 0.5, w: w + 1, h: 1, ...o },
                        { x: x - 0.5, y: y + h - 0.5, w: w + 1, h: 1, ...o },
                        { x: x - 0.5, y: y + 0.5, w: 1, h: h - 1, ...o },
                        { x: x + w - 0.5, y: y + 0.5, w: 1, h: h - 1, ...o },
                    ] });
            }
        }
        for (const m of plan.marks ?? [])
            push(mark(m, t));
        return out;
    };
    const mark = (m, t) => {
        const r1 = (v) => asWritten(v, 1);
        if (m.k === "line") {
            const op = asWritten(m.op);
            if (m.y1 === m.y2) {
                return { kind: "shape", shapes: [{ x: r1(m.x1), y: r1(m.y1) - m.w / 2, w: r1(m.x2) - r1(m.x1), h: m.w, rgb: WHITE, opacity: op }] };
            }
            return { kind: "shape", shapes: [{ x: r1(m.x1) - m.w / 2, y: r1(m.y1), w: m.w, h: r1(m.y2) - r1(m.y1), rgb: WHITE, opacity: op }] };
        }
        if (m.k === "cross") {
            const x = r1(m.x), y = r1(m.y);
            return { kind: "shape", shapes: [
                    { x: r1(m.x - 5), y: y - 0.5, w: 10, h: 1, rgb: WHITE, opacity: 0.8 },
                    { x: x - 0.5, y: r1(m.y - 5), w: 1, h: 10, rgb: WHITE, opacity: 0.8 },
                ] };
        }
        if (m.k === "rect") {
            return { kind: "shape", shapes: [{ x: r1(m.x), y: r1(m.y), w: r1(m.w), h: r1(m.h), rgb: WHITE, opacity: 0.9 }] };
        }
        if (m.k === "text") {
            return { kind: "text", size: r1(m.size), runs: [{ x: r1(m.x), y: r1(m.y), size: r1(m.size), text: m.text, fill: hexRGB(m.fill), opacity: asWritten(m.op) }] };
        }
        /* A registration mark: a dashed red stroke, the first one jumping back
           along itself for the second half of its cycle, others blinking out
           for a tenth of theirs. */
        const wdt = r1(m.wdt);
        const dash = { on: r1(m.wdt * 1.6), off: r1(m.wdt * 2) };
        let dx = 0, dy = 0, op = 1;
        if (m.anim?.kind === "jump") {
            const j = asWritten(-m.len * 0.8, 1);
            const on = discrete(cycle(t, r1(m.anim.dur)) ?? 0, [0, 0, 1, 0], [0, 0.45, 0.5, 1]);
            if (m.vert)
                dy = j * on;
            else
                dx = j * on;
        }
        else if (m.anim) {
            op = discrete(cycle(t, r1(m.anim.dur)) ?? 0, [1, 1, 0, 1, 1], [0, 0.4, 0.5, 0.6, 1]);
        }
        const x = r1(m.x) + dx, y = r1(m.y) + dy, len = r1(m.len);
        return { kind: "shape", shapes: [m.vert
                    ? { x: x - wdt / 2, y, w: wdt, h: len, rgb: RED, opacity: op, dash: { axis: "y", ...dash, origin: y } }
                    : { x, y: y - wdt / 2, w: len, h: wdt, rgb: RED, opacity: op, dash: { axis: "x", ...dash, origin: x } }] };
    };
    const animated = tiles.length > 0 || plan.marks !== null;
    const rects = new Float32Array(Math.max(1, tiles.length) * 4);
    tiles.forEach((tl, i) => rects.set([tl.x0, tl.y0, tl.cw, tl.ch], i * 4));
    let rectBuf = null;
    return {
        key,
        animated,
        inner: false,
        prepare(s) { rectBuf ?? (rectBuf = s.e.storage(rects)); },
        draw(s, t, base) {
            const e = s.e;
            const layer = e.take();
            let first = true;
            for (const b of batches(t)) {
                if (b.kind === "win")
                    drawWindows(e, b.wins, s.lane, false, layer, first);
                else if (b.kind === "shape")
                    drawShapes(e, b.shapes, layer, first);
                else
                    s.glyphs.draw(s.glyphs.atlas(b.size, false), b.runs, layer, first);
                first = false;
            }
            if (first)
                e.run({ key: "clear", code: "@fragment fn fs(i: VO) -> @location(0) vec4f { return vec4f(0.0); }", target: layer });
            rectBuf ?? (rectBuf = e.storage(rects));
            const shaded = e.take();
            e.run({ key: "mapShadow", code: SHADOW, textures: [base], storage: [rectBuf], target: shaded,
                uniforms: [tiles.length, 2.2, 0.42, 0] });
            const out = e.take();
            e.run({ key: "mapPrint", code: PRINT, textures: [shaded, layer], target: out,
                uniforms: [plan.marks ? Number(fx(plan.grainOp)) : 0, 0, 0, 0] });
            e.release(shaded);
            e.release(layer);
            return out;
        },
        dispose() { rectBuf?.destroy(); rectBuf = null; },
    };
};
export const MAP = { mapCollage };
//# sourceMappingURL=map.js.map