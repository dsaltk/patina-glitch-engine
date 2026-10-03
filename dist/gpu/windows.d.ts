import { type Engine } from "./engine.js";
export interface Win {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly rx?: number;
    readonly opacity?: number;
    readonly sx?: number;
    readonly sy?: number;
    readonly tx?: number;
    readonly ty?: number;
    readonly ox?: number;
    readonly oy?: number;
    readonly wrapX?: number;
    readonly wrapY?: number;
    /** Codec damage the window decodes with (see CODEC), and its hash. 0 is
     *  a plain copy, which is all the SVG can do. */
    readonly mode?: number;
    readonly hash?: number;
}
export declare function packWindows(wins: readonly Win[]): Float32Array<ArrayBuffer>;
/** Paint `wins` in order over `target`. `fromSource` samples the artwork
 *  itself (with its pixel look); otherwise `tex` is a frame texture. */
export declare function drawWindows(e: Engine, wins: readonly Win[], tex: GPUTexture, fromSource: boolean, target: GPUTexture, clear: boolean): void;
//# sourceMappingURL=windows.d.ts.map