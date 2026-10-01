import { type Layer, type PlanContext } from "../context.js";
export declare const DETAIL_GAIN = 30;
/** Pixelate's mosaic and gate. `tint` is thousandths per channel (or null
 *  for the picture's own colours), `radius` tenths of a unit, `cut`
 *  hundredths; flicker timings are hundredths of a second. */
export interface PixelatePlan {
    readonly tint: readonly [number, number, number] | null;
    readonly block: number;
    readonly dot: number;
    readonly grow: number;
    readonly radius: number;
    readonly spread: number;
    readonly cut: number;
    readonly zone: string;
    /** Zone band widths: in from the sides, and in from top and bottom. */
    readonly bw: number;
    readonly bh: number;
    readonly flicker: readonly {
        readonly x: number;
        readonly y: number;
        readonly dur: number;
        readonly begin: number;
    }[];
}
export declare function planPixelate(ctx: PlanContext): PixelatePlan;
declare const _default: Layer[];
export default _default;
//# sourceMappingURL=pixelate.d.ts.map