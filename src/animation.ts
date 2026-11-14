/// <reference types="@webgpu/types" />
/* Entry for the animation_url bundle: dist/animation.min.js.
 *
 * A superset of onchain.ts (the same `PatinaGlitch` global, the same
 * render() and effectsFor()) plus mount(), which shows a token in an element
 * with the WebGPU renderer and falls back to the SVG wherever that cannot
 * run. One file serves both, so a page that inlines this needs nothing else.
 *
 * The SVG goes in first, before WebGPU has even been asked for: the piece is
 * on screen from the first frame whatever happens next. The GPU canvas
 * replaces it only once a frame has rendered without a validation error, and
 * the SVG comes back if the device is ever lost. A viewer without WebGPU
 * (an older Safari, a wallet's in-app browser, a marketplace preview) sees
 * the canonical image, animated by SMIL, which is not a degraded experience
 * but the artwork itself.
 *
 * Like onchain.ts, whatever this reaches ends up in the bundle, so it reaches
 * core, svg and gpu and nothing else, never labels.ts.
 */

import { severityFor } from "./core/severity.js";
import { generateForToken } from "./core/generate.js";
import type { Effects } from "./core/generate.js";
import { buildSVG } from "./svg/build.js";
import { bloomSVG, bloomDusk, type BloomState } from "./svg/bloom.js";
import { createRenderer, type GpuRenderer } from "./gpu/index.js";

export { severityFor, generateForToken, buildSVG };
export type { Effects };

/** The SVG for a token, exactly as onchain.ts renders it. */
export function render(seed: number, transfers: number, image: string, width: number, height: number, bloom?: BloomState): string {
  return buildSVG({ image, width, height, effects: effectsFor(seed, transfers), bloom });
}

export function effectsFor(seed: number, transfers: number): Effects {
  return generateForToken(seed, transfers, severityFor(transfers));
}

export interface MountOptions {
  readonly seed: number;
  readonly transfers: number;
  /** The artwork as a data: URI, as the contract hands it to render(). */
  readonly image: string;
  readonly width: number;
  readonly height: number;
  /** Skip the GPU and show the SVG. */
  readonly svgOnly?: boolean;
  /** The garden, when the owner has switched Bloom on. */
  readonly bloom?: BloomState | undefined;
}

/**
 * Everything bloom lays over a GPU-drawn frame, as elements to put on top of
 * the canvas inside a positioned box the canvas fills.
 *
 * The garden itself is not drawn on the GPU: it is a few hundred small
 * vector shapes painted after everything else and outside every effect,
 * which the browser's own SVG renderer already does crisply at any size, so
 * it rides over the canvas as its own SVG.
 *
 * The dusk cannot ride inside that SVG: a saturation blend in it blends only
 * with the SVG's own content and never reaches the canvas. So it is two
 * plain boxes laid directly over the canvas, which a CSS blend DOES reach —
 * the same drain and darkness, at the same amounts, from the same
 * bloomDusk the SVG's rects come from. Nothing here decides anything.
 *
 * Exported so the authoring tool's GPU view shows exactly this, rather than
 * a second copy of it.
 */
export function bloomOverlay(b: BloomState, width: number, height: number, image: string): HTMLElement[] {
  const fill = (e: HTMLElement | SVGElement): void => {
    e.style.position = "absolute";
    e.style.inset = "0";
    e.style.width = "100%";
    e.style.height = "100%";
    e.style.pointerEvents = "none";
  };
  const out: HTMLElement[] = [];
  const { drain, dark } = bloomDusk(b.days);
  if (drain > 0 || dark > 0) {
    const sat = document.createElement("div");
    fill(sat);
    sat.style.background = "#808080";
    sat.style.mixBlendMode = "saturation";
    sat.style.opacity = String(drain / 100);
    const shade = document.createElement("div");
    fill(shade);
    shade.style.background = "#07040b";
    shade.style.opacity = String(dark / 100);
    out.push(sat, shade);
  }
  const host = document.createElement("div");
  host.innerHTML = bloomSVG(b, width, height, image);
  const garden = host.firstElementChild as SVGSVGElement;
  fill(garden);
  /* The SVG is the only child of a wrapper, so the wrapper can carry it as
     an HTMLElement like the rest. */
  fill(host);
  out.push(host);
  return out;
}

/** Which renderer ended up drawing. */
export type Mounted = { readonly via: "gpu" | "svg"; destroy(): void };

/**
 * Show a token in `el`, filling it at the artwork's aspect ratio.
 *
 * Resolves once the final renderer is in place. Never rejects: anything that
 * goes wrong on the GPU path leaves the SVG showing.
 */
export async function mount(el: HTMLElement, o: MountOptions): Promise<Mounted> {
  const effects = effectsFor(o.seed, o.transfers);
  el.style.display = "flex";
  el.style.alignItems = "center";
  el.style.justifyContent = "center";
  el.style.overflow = "hidden";

  /* Fit the artwork into the element, in CSS pixels. */
  const fit = (): [number, number] => {
    const w = el.clientWidth || o.width;
    const h = el.clientHeight || o.height;
    const s = Math.min(w / o.width, h / o.height);
    return [Math.max(1, Math.floor(o.width * s)), Math.max(1, Math.floor(o.height * s))];
  };

  const svgHost = document.createElement("div");
  svgHost.innerHTML = buildSVG({ image: o.image, width: o.width, height: o.height, effects, bloom: o.bloom });
  const svg = svgHost.firstElementChild as SVGSVGElement;
  const sizeSvg = () => {
    const [w, h] = fit();
    svg.setAttribute("width", String(w));
    svg.setAttribute("height", String(h));
  };
  sizeSvg();
  el.replaceChildren(svg);
  const svgMounted: Mounted = { via: "svg", destroy: () => { ro.disconnect(); svg.remove(); } };
  const ro = new ResizeObserver(sizeSvg);
  ro.observe(el);

  if (o.svgOnly || typeof navigator === "undefined" || !navigator.gpu) return svgMounted;

  let r: GpuRenderer | null = null;
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) return svgMounted;
    const device = await adapter.requestDevice();

    const img = new Image();
    img.src = o.image;
    await img.decode();
    const bitmap = await createImageBitmap(img);

    const canvas = document.createElement("canvas");
    r = await createRenderer(canvas, { image: bitmap, width: o.width, height: o.height, effects, device });
    const gpu = r;
    const sizeCanvas = () => {
      const [w, h] = fit();
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      gpu.resize(w * (window.devicePixelRatio || 1));
    };
    sizeCanvas();

    /* One frame under an error scope: a shader this driver rejects, or a
       limit it does not meet, surfaces here, before anything is swapped. */
    device.pushErrorScope("validation");
    device.pushErrorScope("out-of-memory");
    gpu.render(0);
    const oom = await device.popErrorScope();
    const invalid = await device.popErrorScope();
    if (oom || invalid) {
      gpu.destroy();
      device.destroy();
      return svgMounted;
    }

    /* Bloom rides over the canvas: the dusk, then the garden. See
       bloomOverlay. */
    let stage: HTMLElement = canvas;
    if (o.bloom) {
      const wrap = document.createElement("div");
      wrap.style.position = "relative";
      wrap.style.lineHeight = "0";
      wrap.append(canvas, ...bloomOverlay(o.bloom, o.width, o.height, o.image));
      stage = wrap;
    }

    ro.disconnect();
    el.replaceChildren(stage);
    const ro2 = new ResizeObserver(sizeCanvas);
    ro2.observe(el);
    gpu.start();

    let gone = false;
    const back = () => {
      if (gone) return;
      gone = true;
      gpu.stop();
      ro2.disconnect();
      el.replaceChildren(svg);
      ro.observe(el);
    };
    void device.lost.then(back);
    return {
      via: "gpu",
      destroy() {
        back();
        gpu.destroy();
        device.destroy();
        svgMounted.destroy();
      },
    };
  } catch {
    r?.destroy();
    return svgMounted;
  }
}
