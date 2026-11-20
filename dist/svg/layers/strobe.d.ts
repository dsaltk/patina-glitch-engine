import { type Layer, type PlanContext } from "../context.js";
/** One frame of the flicker: the reference GIF's own 30 ms. */
export declare const SLOT_MS = 30;
/** Eight slots: black, piece, black, A, black, B, black, C — the whole loop. */
export declare const CYCLE_MS = 240;
/** The patch sets: the noise seed of each and the slot that shows it. */
export declare const PATCHES: readonly {
    readonly seed: number;
    readonly slot: number;
}[];
/** Patch noise frequency x 1000 for a frame `sw` wide: 0.1 at 360. */
export declare function patchFreq(sw: number): number;
export interface StrobePlan {
    /** Opacity of the black, 0-55. */
    readonly depth: number;
    /** How much of the picture each patch set takes, 0-12: the noise weight
     *  in tenths, and one twentieth of luma on the threshold per step. */
    readonly boil: number;
}
export declare function planStrobe(ctx: PlanContext): StrobePlan;
/** `t / dur` as a keyTime with four decimals, rounded half up on the exact
 *  integer ratio and never on a double, so Solidity's `(2t·10⁴ + dur) / 2dur`
 *  lands on the same digit. */
export declare function keyAt(t: number, dur: number): string;
declare const _default: Layer[];
export default _default;
//# sourceMappingURL=strobe.d.ts.map