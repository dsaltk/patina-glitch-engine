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
    slope: number;
    intercept: number;
    aIntH: number;
    color: string;
};
export declare const BSOD = "#0000aa";
/** The prompt line, and how long one blink of its cursor takes, in seconds. */
export declare const BSOD_PROMPT = "Press any key to continue";
export declare const BSOD_BLINK = 1.06;
export interface BlueScreenPlan {
    readonly targetDark: boolean;
    readonly slope: number;
    readonly intercept: number;
    /** Monospace layout of the stop screen, or null with the text off. Text
     *  positions are baselines; "Windows" and the prompt centre on sw / 2. */
    readonly text: {
        readonly fs: number;
        readonly boxX: number;
        readonly boxY: number;
        readonly boxW: number;
        readonly boxH: number;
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