import type { Effects } from "../core/generate.js";
import { type PlanContext } from "../svg/plans.js";
import { type Engine, BLEND_OVER } from "./engine.js";
import { NoiseBank } from "./turbulence.js";
import { Glyphs } from "./glyphs.js";
import type { Paint, Scene } from "./paint.js";
export interface CompositionOptions {
    /** The decoded artwork. */
    readonly image: ImageBitmap | HTMLImageElement | HTMLCanvasElement | OffscreenCanvas;
    /** Artwork size in user units: the SVG's width and height. */
    readonly width: number;
    readonly height: number;
    readonly effects: Effects;
    /** Restrict to these effects, as BuildOptions.only does. */
    readonly only?: readonly string[];
}
/** The GIF clock: frames a second. */
export declare const GIF_FPS = 12;
export declare class Composition implements Scene {
    readonly e: Engine;
    readonly effects: Effects;
    readonly ctx: PlanContext;
    readonly crtOn: boolean;
    readonly additive: number;
    now: number;
    readonly noise: NoiseBank;
    readonly glyphs: Glyphs;
    readonly src: GPUTexture;
    pic: GPUTexture;
    main: GPUTexture;
    look: GPUTexture;
    lane: GPUTexture;
    gateT: GPUTexture;
    gateFull: GPUTexture;
    /** Paints the tube draws inside itself, in order. */
    readonly inner: Paint[];
    private readonly only;
    private readonly paints;
    private readonly lookFx;
    private prepared;
    /** The frame up to the first animated paint, and where to resume. */
    private prefix;
    private resume;
    private owned;
    constructor(e: Engine, opts: CompositionOptions);
    on(key: string): boolean;
    /** Drop everything sized to the old frame. */
    invalidate(): void;
    private keep;
    private prepare;
    private over;
    /** Render the frame at time `t` seconds into `target`. */
    render(t: number, target: GPUTexture): void;
    /** Draw `paints` over `base`, for a tube that composites its own stack. */
    drawStack(paints: readonly Paint[], t: number, base: GPUTexture): GPUTexture;
    dispose(): void;
}
export { BLEND_OVER };
//# sourceMappingURL=scene.d.ts.map