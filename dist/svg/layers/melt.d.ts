import { type Layer, type PlanContext } from "../context.js";
export declare function stripRect(x0: number, y0: number, w: number, h: number, ox: number, oy: number, dx: number, dy: number): string;
export interface MeltDrip {
    readonly i: number;
    readonly xLeft: number;
    readonly startY: number;
    readonly dw: number;
    readonly maxLen: number;
    readonly rx: number;
    /** The cycle and its start, as fractions over `den` seconds. */
    readonly flow: number;
    readonly durNum: number;
    readonly delayNum: number;
    readonly den: number;
}
export declare function planMeltDrip(ctx: PlanContext): MeltDrip[];
/** One Melt Streams lane: a rounded window the picture scrolls down through
 *  on a seamless two-copy treadmill, one image height per `dur` seconds.
 *  Integer, so the contract writes the same numbers: the duration and the
 *  start are fractions (`durNum / den`, `beginNum / den` seconds, written to
 *  one decimal by fxDiv), the corner radius is `min(6, w1 / 2)`, written
 *  from w1. */
export interface MeltLane {
    readonly lx: number;
    readonly top: number;
    readonly w1: number;
    readonly lh: number;
    readonly durNum: number;
    readonly beginNum: number;
    readonly den: number;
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
    /** The start offset in millionths of a second, always <= 0: written as
     *  fxDiv(begin, 1e6, 2) — integer on both sides. */
    readonly begin: number;
}
/** The angle of (x, y) as a fraction of a turn, in millionths, measured the
 *  way `(atan2(y, x) + PI) / (2 PI)` is: 0 and 1,000,000 on the negative x
 *  axis, 500,000 on the positive. Integer, so the contract reproduces it: one
 *  octant's arctangent by the rational fit `PI/4 z + 0.273 z (1 - z)` (worst
 *  error 0.0038 rad, a twentieth of a percent of a turn), folded into the
 *  other seven by symmetry. (0, 0) is 500,000, as atan2(0, 0) = 0 gives. */
export declare function turnPpm(x: number, y: number): number;
export declare function planStaircase(ctx: PlanContext): {
    flowDur: number;
    bars: StairBar[];
};
declare const _default: Layer[];
export default _default;
//# sourceMappingURL=melt.d.ts.map