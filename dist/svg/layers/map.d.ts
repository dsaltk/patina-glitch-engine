import { type Layer, type PlanContext } from "../context.js";
/** A motion tile: a window at (x0, y0, cw, ch) onto the picture offset by
 *  (pxo, pyo), scrolling from 0 to (gdx, gdy) every `durN` seconds and wrapped
 *  by a copy at (c2x, c2y). `outline` adds the faint white frame. */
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
    readonly durN: number;
    readonly begin: number;
    readonly outline: boolean;
}
/** One map-UI mark, in paint order. Lines and the crosshair are white;
 *  registration marks are red and dashed, and may jump or blink on a
 *  discrete cycle of `dur` seconds. */
export type MapMark = {
    readonly k: "line";
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
    readonly w: number;
    readonly op: number;
} | {
    readonly k: "cross";
    readonly x: number;
    readonly y: number;
} | {
    readonly k: "text";
    readonly x: number;
    readonly y: number;
    readonly size: number;
    readonly fill: string;
    readonly op: number;
    readonly text: string;
} | {
    readonly k: "rect";
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
} | {
    readonly k: "reg";
    readonly vert: boolean;
    readonly x: number;
    readonly y: number;
    readonly len: number;
    readonly wdt: number;
    readonly anim: null | {
        readonly kind: "jump" | "blink";
        readonly dur: number;
    };
};
export interface MapPlan {
    readonly tiles: readonly MapTile[];
    /** Null when Marks is zero: no UI and no grain. */
    readonly marks: readonly MapMark[] | null;
    readonly grainOp: number;
}
/** The tile size at the artwork's own resolution, shared by the motion
 *  tiles and New's grid so the two land on the same cells. Integer, the
 *  artwork's long edge over 600 — the contract computes the same from the
 *  frame it renders at. */
export declare function mapCell(ctx: PlanContext): number;
export declare function planMapCollage(ctx: PlanContext): MapPlan;
declare const _default: Layer[];
export default _default;
//# sourceMappingURL=map.d.ts.map