import type { Effects } from "../core/generate.js";
import { type PlanContext } from "../svg/plans.js";
import type { Engine } from "./engine.js";
import type { NoiseBank } from "./turbulence.js";
export interface LookSetup {
    /** Run the split (if asked and on), the chain (if asked) and the colour
     *  transfer on the source. Split and chain give #glitchLook; chain alone
     *  #glitchMain; split alone #laneLook. */
    render(e: Engine, src: GPUTexture, split: boolean, chain: boolean): GPUTexture;
    /** How many chain stages contribute — buildSVG's chainParts.length, which
     *  decides whether #srcT goes lite. */
    readonly parts: number;
}
export declare function lookSetup(effects: Effects, ctx: PlanContext, on: (k: string) => boolean, noise: NoiseBank): LookSetup;
//# sourceMappingURL=look.d.ts.map