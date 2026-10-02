import { type Engine } from "./engine.js";
export interface Shape {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    /** Straight (not premultiplied) colour and opacity. */
    readonly rgb: readonly [number, number, number];
    readonly opacity: number;
    /** A dash pattern along x or y, starting at `origin`: `on` drawn, then
     *  `off` skipped. */
    readonly dash?: {
        readonly axis: "x" | "y";
        readonly on: number;
        readonly off: number;
        readonly origin: number;
    };
}
export declare function drawShapes(e: Engine, shapes: readonly Shape[], target: GPUTexture, clear: boolean): void;
//# sourceMappingURL=shapes.d.ts.map