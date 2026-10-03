/// <reference types="@webgpu/types" />
/* @dsaltk/patina-glitch/gpu: the WebGPU renderer, for animation_url.
 *
 * The SVG from buildSVG is the artwork: it is what the contract emits, what
 * `image` points at, and what every other renderer is measured against. This
 * draws the SAME composition (the same effects, decided by the same solver,
 * laid out by the same plans) on the GPU, at the resolution it is displayed,
 * at the display's frame rate. Nothing here decides anything about how a
 * token looks; it only draws what core/ and svg/ already decided.
 *
 * Web only, like react/: it is never reached by src/onchain.ts.
 *
 *   const r = await createRenderer(canvas, { image, width, height, effects });
 *   r.start();
 */
import { Engine } from "./engine.js";
import { Composition } from "./scene.js";
/** Whether this browser can run the GPU renderer at all. */
export async function supported() {
    try {
        if (typeof navigator === "undefined" || !("gpu" in navigator))
            return false;
        return (await navigator.gpu.requestAdapter()) !== null;
    }
    catch {
        return false;
    }
}
/** A renderer drawing onto `canvas`, or off-screen only when it is null. */
export async function createRenderer(canvas, opts) {
    let device = opts.device;
    if (!device) {
        const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
        if (!adapter)
            throw new Error("WebGPU is not available");
        device = await adapter.requestDevice();
    }
    const ownsDevice = !opts.device;
    const ctx = canvas ? canvas.getContext("webgpu") : null;
    if (canvas && !ctx)
        throw new Error("no webgpu canvas context");
    ctx?.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: "opaque" });
    const e = new Engine(device, opts.width, opts.height);
    e.pixelated = opts.pixelated ?? true;
    const comp = new Composition(e, opts);
    const maxPx = opts.maxPixels ?? 2048 * 2048;
    const maxDim = device.limits.maxTextureDimension2D;
    const lofi = opts.lofi ?? 2;
    /* The output size, which the internal frame is blown up to. */
    let outW = 0, outH = 0;
    let raf = 0;
    let t0 = 0;
    const r = {
        device,
        resize(width) {
            let W = Math.max(1, Math.round(width));
            let H = Math.max(1, Math.round((W * opts.height) / opts.width));
            const fit = Math.min(1, Math.sqrt(maxPx / (W * H)), maxDim / W, maxDim / H);
            if (fit < 1) {
                W = Math.max(1, Math.floor(W * fit));
                H = Math.max(1, Math.round((W * opts.height) / opts.width));
            }
            if (W === outW && H === outH)
                return;
            outW = W;
            outH = H;
            if (canvas) {
                canvas.width = W;
                canvas.height = H;
            }
            const iw = lofi > 0 ? Math.min(W, Math.round(opts.width * lofi)) : W;
            const ih = Math.max(1, Math.round((iw * opts.height) / opts.width));
            if (iw === e.W && ih === e.H)
                return;
            e.resize(iw, ih);
            comp.invalidate();
        },
        render(t) {
            if (!ctx || !canvas)
                throw new Error("render() needs a canvas; use snapshot()");
            if (!e.W)
                r.resize(canvas.width);
            comp.render(t, ctx.getCurrentTexture());
        },
        async snapshot(t) {
            if (!e.W)
                r.resize(canvas?.width ?? opts.width);
            const W = outW, H = outH;
            const target = e.texture(W, H, "rgba8unorm");
            comp.render(t, target);
            const row = Math.ceil((W * 4) / 256) * 256;
            const buf = device.createBuffer({ size: row * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
            const enc = device.createCommandEncoder();
            enc.copyTextureToBuffer({ texture: target }, { buffer: buf, bytesPerRow: row }, [W, H]);
            device.queue.submit([enc.finish()]);
            await buf.mapAsync(GPUMapMode.READ);
            const src = new Uint8Array(buf.getMappedRange());
            const data = new Uint8ClampedArray(W * H * 4);
            for (let y = 0; y < H; y++)
                data.set(src.subarray(y * row, y * row + W * 4), y * W * 4);
            buf.unmap();
            buf.destroy();
            target.destroy();
            return { width: W, height: H, data };
        },
        start() {
            if (raf)
                return;
            const tick = (now) => {
                if (!t0)
                    t0 = now;
                r.render((now - t0) / 1000);
                raf = requestAnimationFrame(tick);
            };
            raf = requestAnimationFrame(tick);
        },
        stop() {
            if (raf)
                cancelAnimationFrame(raf);
            raf = 0;
        },
        destroy() {
            r.stop();
            comp.dispose();
            if (ownsDevice)
                device.destroy();
        },
    };
    return r;
}
//# sourceMappingURL=index.js.map