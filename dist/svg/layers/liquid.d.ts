import { type Layer, type PlanContext } from "../context.js";
/** The wisps' spread-states: [spread x D, brightness] — birth, mid-flight,
 *  dissolve. Each also travels D * (0.35 + spread * 0.45) along `dir`. */
export declare const LF_SPREADS: readonly (readonly [number, number])[];
export interface LiquidFlowPlan {
    /** Wisp travel distance, and the scale of the field that steers it. */
    readonly D: number;
    readonly bfW: number;
    /** Wisp lifecycle and the pinned shimmer's tempo, seconds. */
    readonly Tb: number;
    readonly T: number;
    readonly lnSlope: number;
    readonly holoOp: number;
    readonly sat: number;
    readonly mix: number;
    readonly mistOp: number;
    readonly fseed: number;
    readonly dir: readonly [number, number];
    readonly travel: readonly number[];
}
export declare function planLiquidFlow(ctx: PlanContext): LiquidFlowPlan;
declare const _default: Layer[];
export default _default;
//# sourceMappingURL=liquid.d.ts.map