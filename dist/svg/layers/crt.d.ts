import { clamp } from "../fmt.js";
import { type Layer, type PlanContext } from "../context.js";
/** The tube's tone, for the skin: what the tube makes of input 0, 0.1 ... 1,
 *  per channel, over the print's 0.95. Measured; see crtSkin below. Exported
 *  for the GPU skin, which applies the same curve. */
export declare const SKIN_RB = "0 0.165 0.301 0.442 0.541 0.632 0.702 0.772 0.826 0.867 0.875";
export declare const SKIN_G = "0 0.128 0.256 0.367 0.446 0.512 0.574 0.636 0.693 0.739 0.747";
/** The tube's numbers. Every length is in display units; `stat` and `fl` are
 *  0-1 and switch the static and the refresh flicker off at zero. */
export interface CrtPlan {
    readonly op: number;
    /** Triad pitch, the dot radius, and the two staggered row centres. */
    readonly P: number;
    readonly r: number;
    readonly rowH: number;
    readonly cy1: number;
    readonly cy2: number;
    /** Misconvergence: red slides -sx, blue +sx and +sy. */
    readonly sx: number;
    readonly sy: number;
    readonly bloomSlope: number;
    readonly glowP: number;
    readonly stat: number;
    readonly fl: number;
}
export declare function planCrt(ctx: PlanContext): CrtPlan;
export declare function planScanLines(ctx: PlanContext): {
    sp: number;
    th: number;
    op: number;
    lo: number;
    hi: number;
    grainOp: number;
};
export { clamp };
declare const _default: Layer[];
export default _default;
//# sourceMappingURL=crt.d.ts.map