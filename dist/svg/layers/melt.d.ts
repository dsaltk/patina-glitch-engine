import { type Layer, type PlanContext } from "../context.js";
/** One drip: a rounded window the picture slides down inside. `i` is its
 *  index in the draw sequence (skipped drips leave gaps), `durN` and `delay`
 *  are seconds, and `delay` is negative to start mid-cycle. */
export interface MeltDrip {
    readonly i: number;
    readonly xLeft: number;
    readonly startY: number;
    readonly dw: number;
    readonly maxLen: number;
    readonly rx: number;
    readonly flow: number;
    readonly durN: number;
    readonly delay: number;
}
export declare function planMeltDrip(ctx: PlanContext): MeltDrip[];
/** One Melt Streams lane: a rounded window the picture scrolls down through
 *  on a seamless two-copy treadmill, one image height per `durN` seconds. */
export interface MeltLane {
    readonly lx: number;
    readonly top: number;
    readonly w1: number;
    readonly lh: number;
    readonly rx: number;
    readonly durN: number;
    readonly begin: number;
}
export declare function planMeltStreams(ctx: PlanContext): MeltLane[];
/** One Staircase bar: a window at (x0, y0, w, h) whose content is the
 *  picture offset by (pxo, pyo) and scrolling from 0 to (gdx, gdy) over the
 *  plan's `flowDur` seconds, wrapped by a second copy at (c2x, c2y). */
export interface StairBar {
    readonly x0: number;
    readonly y0: number;
    readonly w: number;
    readonly h: number;
    readonly pxo: number;
    readonly pyo: number;
    readonly gdx: number;
    readonly gdy: number;
    readonly c2x: number;
    readonly c2y: number;
    readonly begin: number;
}
export declare function planStaircase(ctx: PlanContext): {
    flowDur: number;
    bars: StairBar[];
};
declare const _default: Layer[];
export default _default;
//# sourceMappingURL=melt.d.ts.map