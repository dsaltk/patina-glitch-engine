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
import { composite } from "../ops.js";
import { drawWindows } from "../windows.js";
import { drawShapes } from "../shapes.js";
import { hexRGB } from "./common.js";
import { bakeGrain8, pickGrain } from "./mask.js";
const WHITE = [1, 1, 1];
const RED = hexRGB("#e01030");
/* The grain: feTurbulence in linearRGB, greyed and lifted, overlaid. Its
   seed steps through eight fields every 0.55s; they are baked (t1, t2). */
const GRAIN = pickGrain + /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  let base = textureLoad(t0, vec2i(i.pos.xy), 0);
  if (!inside(u)) { return base; }
  let v = grainAt(t1, t2, i.pos, U[0].zw) * 0.6 + 0.2;
  return sat4(overlayP(base, vec4f(toSRGB(vec3f(v)), 1.0) * U[0].x));
}`;
const mapCollage = (key, s0) => {
    const plan = planMapCollage(s0.ctx);
    const { sw, sh } = s0.ctx;
    const grainSlots = [4, 9, 14, 19, 24, 29, 34, 39].map((sd) => s0.noise.slot(sd));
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
    let grain = null;
    const bake = (s) => (grain ?? (grain = bakeGrain8(s.e, grainSlots, 0.9, 2, true)));
    return {
        key,
        animated,
        inner: false,
        prepare(s) { if (plan.marks)
            bake(s); },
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
            let out = e.take();
            composite(e, base, layer, "over", 1, out);
            e.release(layer);
            if (plan.marks) {
                const g = e.take();
                const [ga, gb] = bake(s);
                const k = discrete(cycle(t, 0.55) ?? 0, [0, 1, 2, 3, 4, 5, 6, 7]);
                e.run({ key: "mapGrain", code: GRAIN, textures: [out, ga, gb], uniforms: [Number(fx(plan.grainOp)), 0, k >= 4 ? 1 : 0, k % 4], target: g });
                e.release(out);
                out = g;
            }
            return out;
        },
        dispose() { grain?.forEach((g) => g.destroy()); grain = null; },
    };
};
export const MAP = { mapCollage };
//# sourceMappingURL=map.js.map