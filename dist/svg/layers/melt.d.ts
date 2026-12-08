import { type Layer, type PlanContext } from "../context.js";
export declare function stripRect(x0: number, y0: number, w: number, h: number, ox: number, oy: number, dx: number, dy: number): string;
/** One lane: a hard window the picture steps down inside. `durC` and
 *  `delayC` are centiseconds; `delayC` is negative, to start mid-cycle. */
export interface MeltDrip {
    readonly i: number;
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly flow: number;
    readonly durC: number;
    readonly delayC: number;
}
export declare function planMeltDrip(ctx: PlanContext): MeltDrip[];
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