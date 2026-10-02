/* Melt / Drip, Melt Streams and Staircase, from svg/layers/melt.ts: fixed
 * windows with the picture moving inside them.
 *
 * All three paint with `laneLook` (the split and colour slopes without the
 * treatment chain), as the SVG does. The SVG chose it for cost, but it is
 * also how these lanes look on every token, so it is kept.
 */
import { planMeltDrip, planMeltStreams, planStaircase } from "../../svg/plans.js";
import { asWritten, cycle, linear, spline } from "../smil.js";
import { bakeField, composite } from "../ops.js";
import { drawWindows } from "../windows.js";
const meltDrip = (key, s0) => {
    const drips = planMeltDrip(s0.ctx).map((d) => ({
        ...d, dur: asWritten(d.durN, 1), begin: asWritten(d.delay, 1),
    }));
    return {
        key,
        animated: true,
        inner: true,
        draw(s, t, base) {
            const wins = [];
            for (const d of drips) {
                /* Before its begin the drip shows its base opacity, which is 0. */
                const c = cycle(t, d.dur, d.begin);
                if (c === null)
                    continue;
                const ty = d.flow * spline(c, 0.4, 0, 0.6, 1);
                const op = linear(c, [0, 1, 1, 0], [0, 0.06, 0.92, 1]);
                if (op <= 0)
                    continue;
                wins.push({ x: d.xLeft, y: d.startY, w: d.dw, h: d.maxLen, rx: d.rx, opacity: op, ty: -ty });
            }
            const layer = s.e.take();
            drawWindows(s.e, wins, s.lane, false, layer, true);
            const out = s.e.take();
            composite(s.e, base, layer, "over", 1, out);
            s.e.release(layer);
            return out;
        },
    };
};
const meltStreams = (key, s0) => {
    const sh = s0.ctx.sh;
    const lanes = planMeltStreams(s0.ctx).map((l) => ({
        ...l, dur: asWritten(l.durN, 1), start: asWritten(l.begin, 1), r: asWritten(l.rx, 1),
    }));
    return {
        key,
        animated: true,
        inner: true,
        draw(s, t, base) {
            /* The two-copy treadmill is a wrap: the second copy sits one picture
               height behind the first. */
            const wins = lanes.map((l) => ({
                x: l.lx, y: l.top, w: l.w1, h: l.lh, rx: l.r,
                ty: -sh * (cycle(t, l.dur, l.start) ?? 0), oy: 0, wrapY: sh,
            }));
            const layer = s.e.take();
            drawWindows(s.e, wins, s.lane, false, layer, true);
            const out = s.e.take();
            composite(s.e, base, layer, "over", 1, out);
            s.e.release(layer);
            return out;
        },
    };
};
/* Staircase's wave: two anisotropic turbulence fields displacing the bars,
   their scales swinging in quadrature over 7s. The fields themselves never
   change, so they are baked (t1): the first's R and G, then the second's. */
const WAVE_FIELD = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let p = user(i.pos);
  let n1 = turbN(u32(U[0].x), p, vec2f(0.014, 0.05), 1, true, 2u);
  let n2 = turbN(u32(U[0].y), p, vec2f(0.03, 0.09), 1, true, 2u);
  return vec4f(n1.rg, n2.rg);
}`;
const WAVE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let p = user(i.pos);
  let n2 = textureLoad(t1, vec2i(i.pos.xy), 0).zw;
  let q = p + U[0].y * vec2f(n2.y - 0.5, n2.x - 0.5);
  let n1 = textureSampleLevel(t1, sL, q / F.user, 0.0).xy;
  return at(t0, q + U[0].x * (n1 - 0.5));
}`;
const staircase = (key, s0) => {
    const { flowDur, bars } = planStaircase(s0.ctx);
    const { sw, sh } = s0.ctx;
    const slots = [s0.noise.slot(11), s0.noise.slot(23)];
    const timed = bars.map((b) => ({ ...b, start: asWritten(b.begin, 2) }));
    let field = null;
    const bake = (s) => (field ?? (field = bakeField(s.e, "stairField", WAVE_FIELD, [slots[0], slots[1]])));
    return {
        key,
        animated: true,
        inner: true,
        prepare: bake,
        dispose() { field?.destroy(); field = null; },
        draw(s, t, base) {
            const wins = timed.map((b) => {
                const c = cycle(t, flowDur, b.start) ?? 0;
                const horiz = b.gdx !== 0 || (b.gdy === 0 && b.c2x !== 0);
                return {
                    x: b.x0, y: b.y0, w: b.w, h: b.h,
                    tx: -(b.pxo + b.gdx * c), ty: -(b.pyo + b.gdy * c),
                    ...(horiz ? { ox: 0, wrapX: sw } : { oy: 0, wrapY: sh }),
                };
            });
            const e = s.e;
            const layer = e.take();
            drawWindows(e, wins, s.lane, false, layer, true);
            const c7 = cycle(t, 7) ?? 0;
            const waved = e.take();
            e.run({
                key: "stairWave", code: WAVE, textures: [layer, bake(s)], target: waved,
                uniforms: [linear(c7, [0, 6, 0, -6, 0]), linear(c7, [6, 0, -6, 0, 6])],
            });
            e.release(layer);
            const out = e.take();
            composite(e, base, waved, "over", 1, out);
            e.release(waved);
            return out;
        },
    };
};
export const MELT = { meltDrip, meltStreams, staircase };
//# sourceMappingURL=melt.js.map