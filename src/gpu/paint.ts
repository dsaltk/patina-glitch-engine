/* What a GPU layer is.
 *
 * The SVG has `Layer`, which emits markup; the GPU renderer has `Paint`,
 * which draws. One paint per effect key that has a layer in svg/layers, in
 * the same compositing order. The scene takes the order from activeLayers()
 * rather than keeping its own.
 */

import type { Effects } from "../core/generate.js";
import type { PlanContext } from "../svg/plans.js";
import type { Engine } from "./engine.js";
import type { NoiseBank } from "./turbulence.js";
import type { Glyphs } from "./glyphs.js";

/** Everything a paint may read. The textures are frame-sized and static for
 *  the life of a size: rebuilt on resize, never mutated by a paint. */
export interface Scene {
  readonly e: Engine;
  readonly effects: Effects;
  readonly ctx: PlanContext;
  on(key: string): boolean;
  readonly crtOn: boolean;
  /** The screen-blend share, as buildSVG computes it. */
  readonly additive: number;
  /** The frame's time in seconds BEFORE it is stepped to the GIF clock. Every
   *  paint draws at the stepped `t`; Strobe alone reads this, because its 30 ms
   *  flicker is the effect and 12 frames a second turned it into a slow blink. */
  readonly now: number;
  readonly noise: NoiseBank;
  readonly glyphs: Glyphs;
  /** The artwork, at its own resolution. Sample with srcAt(). */
  readonly src: GPUTexture;
  /** #glitchLook (or #glitchMain without a split): the base picture. */
  pic: GPUTexture;
  /** #glitchMain: chain and colour, no split. What the tube redraws. */
  main: GPUTexture;
  /** `layerLook`: what Mirror's reflection is painted with: main inside
   *  the tube, pic outside it. */
  look: GPUTexture;
  /** `laneLook`: the split and colour slopes WITHOUT the treatment chain
   *  (and without the split inside the tube). What the melt family, the
   *  staircase and Map Collage's tiles paint with, as in the SVG. */
  lane: GPUTexture;
  /** #srcT and #srcTF: the picture as displayed, lean and full. */
  gateT: GPUTexture;
  gateFull: GPUTexture;
  /** With the tube on, the paints it draws inside itself, in order. */
  readonly inner: readonly Paint[];
  /** Draw `paints` over `base` and return the result. */
  drawStack(paints: readonly Paint[], t: number, base: GPUTexture): GPUTexture;
}

export interface Paint {
  readonly key: string;
  /** Changes with time, so it is redrawn every frame. */
  readonly animated: boolean;
  /** Paints inside the CRT tube when CRT Static is on: order 1-2 overlays
   *  and the CRT-aware layers. */
  readonly inner: boolean;
  /** Build whatever is static, for the current size. */
  prepare?(s: Scene): void;
  /** Draw on top of `base` and return the result: a texture from the pool,
   *  or `base` itself if this paint has nothing to show. */
  draw(s: Scene, t: number, base: GPUTexture): GPUTexture;
  /** A picture that belongs to a gate (Mirror's reflection in #srcT; Block
   *  Corrupt, Data Mosh and Halftone in #srcTF): the body as painted,
   *  transparent elsewhere. */
  body?(s: Scene): GPUTexture;
  /** Mirror only: the reflection painted with the lane look, for the lite
   *  #srcT gate (#mirPicL). */
  liteBody?(s: Scene): GPUTexture;
  /** Static resources to free on resize or teardown. */
  dispose?(): void;
}

export type PaintFactory = (key: string, s: Scene) => Paint;
