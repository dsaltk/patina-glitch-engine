import { type Engine } from "./engine.js";
export interface Atlas {
    readonly tex: GPUTexture;
    /** Device pixels per em, and the cell and metrics in those pixels. */
    readonly fontPx: number;
    readonly cellW: number;
    readonly cellH: number;
    readonly pad: number;
    readonly ascent: number;
    readonly advance: number;
    /** Y offset of the halo half of the atlas, in pixels. */
    readonly haloY: number;
}
/** One line of text to draw, in user units. `y` is the baseline. */
export interface TextRun {
    readonly x: number;
    readonly y: number;
    /** Font size in user units. */
    readonly size: number;
    readonly text: string;
    readonly anchor?: "start" | "middle";
    /** Fill, 0-1 RGB, and the element's opacity. */
    readonly fill: readonly [number, number, number];
    readonly opacity: number;
    /** A paint-order:stroke halo behind the fill: colour and opacity. */
    readonly halo?: {
        readonly rgb: readonly [number, number, number];
        readonly opacity: number;
    };
}
export declare class Glyphs {
    private readonly e;
    private readonly atlases;
    constructor(e: Engine);
    /** Forget every atlas — they were rasterised for the old size. */
    reset(): void;
    /** An atlas for `size` user units of `bold`/regular monospace with a halo
     *  `halo` em wide, rasterised at the current resolution. */
    atlas(size: number, bold: boolean, halo?: number): Atlas;
    /** Atlas-pixel origin of a character's cell, or null for one it lacks. */
    cell(a: Atlas, ch: string): [number, number] | null;
    /** Instance data for `runs`, all in one atlas. */
    instances(a: Atlas, runs: readonly TextRun[]): Float32Array<ArrayBuffer>;
    /** Draw `runs` over whatever `target` holds. */
    draw(a: Atlas, runs: readonly TextRun[], target: GPUTexture, clear?: boolean): void;
}
//# sourceMappingURL=glyphs.d.ts.map