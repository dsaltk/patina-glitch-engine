import { clamp } from "../fmt.js";
import { type Layer, type PlanContext } from "../context.js";
/** The tube's tone, for the skin: what the tube makes of input 0, 0.1 ... 1,
 *  per channel, over the print's 0.95, in thousandths — the new tube without
 *  its beam, and the old one. The skin interpolates them by Look. Measured
 *  with scripts/crt-tone.mjs (LOOK=0 for the old); see crtSkin below. */
export declare const SKIN_NEW_RB: number[];
export declare const SKIN_NEW_G: number[];
export declare const SKIN_OLD_RB: number[];
export declare const SKIN_OLD_G: number[];
/** The skin's tables at a Look of 0-100, as tableValues strings. Exact in
 *  hundred-thousandths on both sides. Exported for the GPU skin. */
export declare function skinTables(look: number): {
    rb: string;
    g: string;
};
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
    /** Old / New, 0-100: 0 is the original tube, 100 the beam-drawn one. */
    readonly look: number;
    /** The mask's gaps, 0-255: black in the old tube, 22% in the new. */
    readonly ground: number;
    /** The beam profile, 0-255: the burn source in the gap and a quarter of a
     *  line from it. The line period is two triad cells, 4 * rowH. 255 is no
     *  beam at all. */
    readonly beamLo: number;
    readonly beamMid: number;
    /** The skin's beam, half the tube's depth. */
    readonly skinLo: number;
    readonly skinMid: number;
    /** Gain after the mask, x3 old to x2.6 new; saturation and a pre-gain in
     *  the boost, 1.4 / 1.15 old to 1.3 / 1. */
    readonly gain: number;
    readonly sat: number;
    readonly pre: number;
    /** New halation: tight and wide blur radii, and their weights (scaled by
     *  Look). */
    readonly h1: number;
    readonly h2: number;
    readonly w1: number;
    readonly w2: number;
    /** Old bloom: radius, colour slope, and its alpha slope (scaled by 1 - Look). */
    readonly ob: number;
    readonly obA: number;
}
export declare function planCrt(ctx: PlanContext): CrtPlan;
export interface ScanPlan {
    /** Line period, display units. */
    readonly sp: number;
    readonly th: number;
    readonly op: number;
    /** Kept for the GPU paint's grain. */
    readonly grainOp: number;
    /** The beam profile: gap level and quarter level (0-255), and where the
     *  line's flat top begins, as a 0-1 offset into the period. */
    readonly lo: number;
    readonly mid: number;
    readonly top: number;
    /** The gain that brings the frame's mean back, as a dodge grey 0-255. */
    readonly lift: number;
    /** The rolling band: its height and its peak opacity. */
    readonly roll: number;
    readonly rollOp: number;
}
export declare function planScanLines(ctx: PlanContext): ScanPlan;
export { clamp };
declare const _default: Layer[];
export default _default;
//# sourceMappingURL=crt.d.ts.map