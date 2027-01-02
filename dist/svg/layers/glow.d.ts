import { ix } from "../fmt.js";
import { type Layer, type PlanContext } from "../context.js";
export declare const LIQUID_TINTS: Readonly<Record<string, string>>;
export declare function planLiquidGlow(ctx: PlanContext): {
    dispFlow: number;
    dispWig: number;
    slope: number;
    blur: number;
    dDis: number;
    bands: number;
    tint: string;
    solid: number;
};
/** Glow / Bloom's blur radius, threshold and the two passes' opacities
 *  BEFORE the additive share, which the caller applies. */
export declare function planGlowBloom(ctx: PlanContext): {
    r: number;
    op: number;
    opSharp: number;
    tNorm: number;
};
export { ix };
declare const _default: Layer[];
export default _default;
//# sourceMappingURL=glow.d.ts.map