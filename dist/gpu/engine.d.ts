/** Bound to every pass at binding 1. */
export interface FrameInfo {
    /** Seconds since the piece started. */
    time: number;
}
export interface PassSpec {
    /** Pipeline identity. Two passes with the same key share a pipeline, so it
     *  must change whenever `code` does. */
    readonly key: string;
    /** WGSL body. Gets the prelude, `U` (the uniforms), `F` (the frame), the two
     *  samplers and `t0..tN` / `s0..sN` declared for it. Must define `fs`, and
     *  `vs` when `instances` is set. */
    readonly code: string;
    readonly textures?: readonly GPUTexture[];
    readonly storage?: readonly GPUBuffer[];
    readonly uniforms?: ArrayLike<number>;
    readonly target: GPUTexture;
    /** Hardware blend; omitted means the pass replaces the target. */
    readonly blend?: GPUBlendState;
    /** Clear colour, or null to draw over what the target already holds. */
    readonly clear?: readonly [number, number, number, number] | null;
    /** Instanced quads: `vs` runs 6 vertices per instance. */
    readonly instances?: number;
    /** Turbulence tables, for passes that call `turb`. */
    readonly noise?: boolean;
}
/** Premultiplied source-over. */
export declare const BLEND_OVER: GPUBlendState;
export declare const WORK_FORMAT: GPUTextureFormat;
export declare class Engine {
    readonly device: GPUDevice;
    /** Artwork size in user units. */
    readonly sw: number;
    readonly sh: number;
    /** Render target in device pixels, and pixels per unit. */
    W: number;
    H: number;
    k: number;
    pixelated: boolean;
    srcW: number;
    srcH: number;
    private readonly pipes;
    private readonly frameBuf;
    private readonly arena;
    private arenaAt;
    private readonly linear;
    private readonly nearest;
    private noiseBuf;
    private readonly pool;
    private encoder;
    private readonly deferred;
    /** Empty storage for passes that declare noise before any table exists. */
    private readonly emptyNoise;
    constructor(device: GPUDevice, sw: number, sh: number);
    /** Size the render target. Textures from the pool are dropped, since they
     *  were the old size. */
    resize(W: number, H: number): void;
    setNoise(tables: Float32Array<ArrayBuffer>): void;
    /** A working texture, frame-sized unless told otherwise. Return it with
     *  `release` when done. */
    take(format?: GPUTextureFormat, w?: number, h?: number): GPUTexture;
    release(t: GPUTexture | null | undefined): void;
    /** A texture that belongs to the caller: never pooled. */
    texture(w: number, h: number, format?: GPUTextureFormat): GPUTexture;
    storage(data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>): GPUBuffer;
    begin(info: FrameInfo): void;
    end(): void;
    /** Run `f` once this frame is submitted — for freeing per-frame buffers,
     *  which WebGPU keeps alive until the work using them completes. */
    later(f: () => void): void;
    /** Copy one texture into another of the same size. */
    copy(from: GPUTexture, to: GPUTexture): void;
    run(spec: PassSpec): void;
    private build;
}
//# sourceMappingURL=engine.d.ts.map