import type { Effects } from "../core/generate.js";
import { type CompositionOptions } from "./scene.js";
export interface RendererOptions extends CompositionOptions {
    /** Draw the artwork's pixels as hard squares: image-rendering:pixelated,
     *  the canonical look. Default true. */
    readonly pixelated?: boolean;
    /** Ceiling on the render target, in pixels. Default 4.2M (2048 x 2048). */
    readonly maxPixels?: number;
    /** A device to share: a gallery drawing several pieces wants one, not
     *  one per canvas. Not destroyed by `destroy()` when passed in. */
    readonly device?: GPUDevice;
    /** Internal render pixels per artwork pixel. The frame is drawn at this
     *  resolution and blown up with hard pixels: the lo-fi, GIF look is the
     *  point, not a cost saving. Default 2; 0 renders at full display size. */
    readonly lofi?: number;
}
export interface GpuRenderer {
    /** Size the render target in device pixels. The artwork's aspect ratio is
     *  kept: `width` wins and the height follows. */
    resize(width: number, height?: number): void;
    /** Draw one frame at `t` seconds onto the canvas. */
    render(t: number): void;
    /** Draw the frame at `t` seconds off-screen and read it back as RGBA8: a
     *  still, a thumbnail, or a test. Needs no canvas. */
    snapshot(t: number): Promise<{
        width: number;
        height: number;
        data: Uint8ClampedArray;
    }>;
    /** Animate on requestAnimationFrame from t = 0. */
    start(): void;
    stop(): void;
    destroy(): void;
    readonly device: GPUDevice;
}
/** Whether this browser can run the GPU renderer at all. */
export declare function supported(): Promise<boolean>;
/** A renderer drawing onto `canvas`, or off-screen only when it is null. */
export declare function createRenderer(canvas: HTMLCanvasElement | OffscreenCanvas | null, opts: RendererOptions): Promise<GpuRenderer>;
export type { Effects, CompositionOptions };
//# sourceMappingURL=index.d.ts.map