import { type Layer, type PlanContext } from "../context.js";
export interface NoiseColor {
    readonly ink: readonly [number, number, number];
    readonly ground: string;
    readonly lift: readonly [number, number];
}
export declare const NOISE_COLORS: Readonly<Record<string, NoiseColor | null>>;
export declare function planNoiseMask(ctx: PlanContext): {
    targetDark: boolean;
    amount: number;
    freqT: number;
    darkOp: number;
    slope: string;
    intercept: string;
    aIntH: number;
    color: string;
};
export declare const BSOD = "#0000aa";
/** The prompt line, and how long one blink of its cursor takes, in seconds. */
export declare const BSOD_PROMPT = "Press any key to continue";
export declare const BSOD_BLINK = 1.06;
export interface BlueScreenPlan {
    readonly targetDark: boolean;
    readonly slope: string;
    readonly intercept: string;
    /** Monospace layout of the stop screen, or null with the text off. `F` is
     *  the font size in 1e-4 px; every position is in 1e-8 px, an exact
     *  integer, so it rounds once and the contract (PatinaCrtStaircaseBlueScreen._bsText) can write
     *  the same number. Text positions are baselines; "Windows" and the prompt
     *  centre on `mid`. */
    readonly text: {
        readonly F: number;
        readonly boxX: number;
        readonly boxY: number;
        readonly boxW: number;
        readonly boxH: number;
        readonly mid: number;
        readonly winY: number;
        readonly lines: readonly {
            readonly x: number;
            readonly y: number;
            readonly line: string;
        }[];
        readonly promptY: number;
    } | null;
}
export declare function planBlueScreen(ctx: PlanContext): BlueScreenPlan;
declare const _default: Layer[];
export default _default;
//# sourceMappingURL=mask.d.ts.map