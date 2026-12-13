import { type Layer, type PlanContext } from "../context.js";
/** A motion tile: a window at (x0, y0, cw, ch) onto the picture offset by
 *  (pxo, pyo), scrolling from 0 to (gdx, gdy) every durNum / den seconds,
 *  starting beginNum / den in, and wrapped by a copy at (c2x, c2y).
 *  `outline` adds the faint white frame. All integers. */
export interface MapTile {
    readonly x0: number;
    readonly y0: number;
    readonly cw: number;
    readonly ch: number;
    readonly pxo: number;
    readonly pyo: number;
    readonly gdx: number;
    readonly gdy: number;
    readonly c2x: number;
    readonly c2y: number;
    readonly durNum: number;
    readonly beginNum: number;
    readonly den: number;
    readonly outline: boolean;
}
/** One map-UI mark, in paint order, its numbers already written as the
 *  markup carries them. Lines and the crosshair are white; registration
 *  marks are red and dashed, and may jump or blink on a discrete cycle. */
/** A registration mark's motion: the first jumps back along itself, some
 *  of the rest blink. */
export type MapRegAnim = null | {
    readonly kind: "jump";
    readonly dur: string;
    readonly to: string;
} | {
    readonly kind: "blink";
    readonly dur: string;
};
export type MapMark = {
    readonly k: "line";
    readonly x1: string;
    readonly y1: string;
    readonly x2: string;
    readonly y2: string;
    readonly w: number;
    readonly op: string;
} | {
    readonly k: "cross";
    readonly d: string;
} | {
    readonly k: "text";
    readonly x: string;
    readonly y: string;
    readonly size: string;
    readonly fill: string;
    readonly op: string;
    readonly text: string;
} | {
    readonly k: "rect";
    readonly x: string;
    readonly y: string;
    readonly w: string;
    readonly h: string;
} | {
    readonly k: "reg";
    readonly d: string;
    readonly wdt: string;
    readonly dash: string;
    readonly anim: MapRegAnim;
};
export interface MapPlan {
    readonly tiles: readonly MapTile[];
    /** Null when Marks is zero: no UI and no grain. */
    readonly marks: readonly MapMark[] | null;
    readonly grainOp: string;
}
/** The tile size at the artwork's own resolution, shared by the motion
 *  tiles and New's grid so the two land on the same cells. Integer, the
 *  artwork's long edge over 600 — the contract computes the same from the
 *  frame it renders at. */
export declare function mapCell(ctx: PlanContext): number;
/** Integer throughout, so the contract writes the same numbers. Every
 *  rand() of the float layout this replaced is one draw still, in the same
 *  order: a choice from n as draw(n), and a continuous fraction as `u`, a
 *  draw in millionths. A position is then an exact fraction (mostly over
 *  1e8), written to one decimal by fxDiv; every product stays far below
 *  2^53, fxDiv's own x10 included, at a 4096 px frame. */
export declare function planMapCollage(ctx: PlanContext): MapPlan;
declare const _default: Layer[];
export default _default;
//# sourceMappingURL=map.d.ts.map