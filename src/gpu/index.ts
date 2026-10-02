/// <reference types="@webgpu/types" />
/* @dsaltk/patina-glitch/gpu — the WebGPU renderer, for animation_url.
 *
 * The SVG from buildSVG is the artwork: it is what the contract emits, what
 * `image` points at, and what every other renderer is measured against. This
 * draws the SAME composition — the same effects, decided by the same solver,
 * laid out by the same plans — on the GPU, at the resolution it is displayed,
 * at the display's frame rate. Nothing here decides anything about how a
 * token looks; it only draws what core/ and svg/ already decided.
 *
 * Web only, like react/: it is never reached by src/onchain.ts.
 *
 *   const r = await createRenderer(canvas, { image, width, height, effects });
 *   r.start();
 */

import type { Effects } from "../core/generate.js";
import { Engine } from "./engine.js";
import { Composition, type CompositionOptions } from "./scene.js";

export interface RendererOptions extends CompositionOptions {
  /** Draw the artwork's pixels as hard squares — image-rendering:pixelated,
   *  the canonical look. Default true. */
  readonly pixelated?: boolean;
  /** Ceiling on the render target, in pixels. Default 4.2M (2048 x 2048). */
  readonly maxPixels?: number;
  /** A device to share — a gallery drawing several pieces wants one, not
   *  one per canvas. Not destroyed by `destroy()` when passed in. */
  readonly device?: GPUDevice;
}

export interface GpuRenderer {
  /** Size the render target in device pixels. The artwork's aspect ratio is
   *  kept: `width` wins and the height follows. */
  resize(width: number, height?: number): void;
  /** Draw one frame at `t` seconds onto the canvas. */
  render(t: number): void;
  /** Draw the frame at `t` seconds off-screen and read it back as RGBA8 — a
   *  still, a thumbnail, or a test. Needs no canvas. */
  snapshot(t: number): Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
  /** Animate on requestAnimationFrame from t = 0. */
  start(): void;
  stop(): void;
  destroy(): void;
  readonly device: GPUDevice;
}

/** Whether this browser can run the GPU renderer at all. */
export async function supported(): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !("gpu" in navigator)) return false;
    return (await navigator.gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}

/** A renderer drawing onto `canvas`, or off-screen only when it is null. */
export async function createRenderer(canvas: HTMLCanvasElement | OffscreenCanvas | null, opts: RendererOptions): Promise<GpuRenderer> {
  let device = opts.device;
  if (!device) {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("WebGPU is not available");
    device = await adapter.requestDevice();
  }
  const ownsDevice = !opts.device;
  const ctx = canvas ? canvas.getContext("webgpu") as GPUCanvasContext | null : null;
  if (canvas && !ctx) throw new Error("no webgpu canvas context");
  ctx?.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: "opaque" });

  const e = new Engine(device, opts.width, opts.height);
  e.pixelated = opts.pixelated ?? true;
  const comp = new Composition(e, opts);
  const maxPx = opts.maxPixels ?? 2048 * 2048;
  const maxDim = device.limits.maxTextureDimension2D;

  let raf = 0;
  let t0 = 0;

  const r: GpuRenderer = {
    device,
    resize(width) {
      let W = Math.max(1, Math.round(width));
      let H = Math.max(1, Math.round((W * opts.height) / opts.width));
      const fit = Math.min(1, Math.sqrt(maxPx / (W * H)), maxDim / W, maxDim / H);
      if (fit < 1) { W = Math.max(1, Math.floor(W * fit)); H = Math.max(1, Math.round((W * opts.height) / opts.width)); }
      if (W === e.W && H === e.H) return;
      if (canvas) {
        canvas.width = W;
        canvas.height = H;
      }
      e.resize(W, H);
      comp.invalidate();
    },
    render(t) {
      if (!ctx || !canvas) throw new Error("render() needs a canvas; use snapshot()");
      if (!e.W) r.resize(canvas.width);
      comp.render(t, ctx.getCurrentTexture());
    },
    async snapshot(t) {
      if (!e.W) r.resize(canvas?.width ?? opts.width);
      const target = e.texture(e.W, e.H, "rgba8unorm");
      comp.render(t, target);
      const row = Math.ceil((e.W * 4) / 256) * 256;
      const buf = device.createBuffer({ size: row * e.H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const enc = device.createCommandEncoder();
      enc.copyTextureToBuffer({ texture: target }, { buffer: buf, bytesPerRow: row }, [e.W, e.H]);
      device.queue.submit([enc.finish()]);
      await buf.mapAsync(GPUMapMode.READ);
      const src = new Uint8Array(buf.getMappedRange());
      const data = new Uint8ClampedArray(e.W * e.H * 4);
      for (let y = 0; y < e.H; y++) data.set(src.subarray(y * row, y * row + e.W * 4), y * e.W * 4);
      buf.unmap();
      buf.destroy();
      target.destroy();
      return { width: e.W, height: e.H, data };
    },
    start() {
      if (raf) return;
      const tick = (now: number) => {
        if (!t0) t0 = now;
        r.render((now - t0) / 1000);
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    },
    stop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
    destroy() {
      r.stop();
      comp.dispose();
      if (ownsDevice) device.destroy();
    },
  };
  return r;
}

export type { Effects, CompositionOptions };
