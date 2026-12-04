import { type Layer, type PlanContext } from "../context.js";
export declare const RAMP = "$@B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,\"^`'.";
/** A 16-entry transfer table that is 1 between `lo` and `hi` permille and 0
 *  outside. `type="table"` interpolates between entries, which gives the band a
 *  soft shoulder one sixteenth of the range wide — enough that glyph density
 *  fades across a boundary instead of stepping. */
export declare function bandTableValues(lo: number, hi: number): number[];
/** The ASCII field's geometry. Glyphs are RAMP indices; positions are text
 *  baselines in display units; twinkle timings are hundredths of a second. */
export interface AsciiPlan {
    readonly cellW: number;
    readonly cellH: number;
    readonly fontPx: number;
    readonly baseY: number;
    /** Luminance band edges, permille: bright >= hi, mid in [lo, hi), dark below. */
    readonly lo: number;
    readonly hi: number;
    readonly target: string;
    /** Region gate, as a bandTable window over luminance (dark, bright) or over
     *  redness once `hue` is rotated onto red (colour). */
    readonly regionLo: number;
    readonly regionHi: number;
    readonly hue: number;
    /** One tile per band, cols x rows cells, each a RAMP index or -1 for none. */
    readonly tiles: readonly {
        readonly cols: number;
        readonly rows: number;
        readonly glyphs: readonly number[];
    }[];
    readonly twinklers: readonly {
        readonly x: number;
        readonly y: number;
        readonly g: number;
        readonly dur: number;
        readonly begin: number;
    }[];
}
export declare function planAscii(ctx: PlanContext): AsciiPlan;
declare const _default: Layer[];
export default _default;
//# sourceMappingURL=ascii.d.ts.map