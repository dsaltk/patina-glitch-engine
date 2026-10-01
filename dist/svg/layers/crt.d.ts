import { clamp } from "../fmt.js";
import { type Layer, type PlanContext } from "../context.js";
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