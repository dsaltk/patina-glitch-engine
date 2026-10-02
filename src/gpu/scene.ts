/* The composition: buildSVG's stack, drawn.
 *
 * Same order, same rules, read from the same places:
 *
 *   backdrop, then the base picture (#glitchLook, or #glitchMain without a
 *   channel split) — and, with the tube on, Mirror's reflection with it
 *
 *   every enabled layer in activeLayers() order. With CRT Static on, the
 *   order 1-2 overlays and the CRT-aware layers are not painted here: the
 *   tube paints them inside its phosphor, as the SVG re-parents them
 *
 * Two gates are built first, as the SVG builds #srcT and #srcTF: the picture
 * as displayed, and that plus the bodies that ADD to it (Block Corrupt, Data
 * Mosh, Halftone). Layers that mask or redraw read those.
 *
 * The SVG's cost tiers are reproduced, not improved on: the lane look that
 * drops the treatment chain from every drip, stream, bar and tile, and the
 * lite #srcT that drops it from the gate once two or more chain stages are
 * on. They read as performance compromises, and they are, but they are also
 * what the token looks like — at Extreme, Frequency Mod rebuilds the frame
 * from the unchained picture, and doing it from the chained one draws a
 * different artwork. The GPU's gain is resolution and frame rate, never a
 * different composition.
 */

import type { Effects } from "../core/generate.js";
import { LAYERS } from "../svg/layers/index.js";
import { activeLayers, additiveShare, planContext, BACKDROP, type PlanContext } from "../svg/plans.js";
import { type Engine, BLEND_OVER } from "./engine.js";
import { NoiseBank } from "./turbulence.js";
import { Glyphs } from "./glyphs.js";
import { lookSetup, type LookSetup } from "./look.js";
import { PAINTS } from "./layers/index.js";
import type { Paint, Scene } from "./paint.js";

export interface CompositionOptions {
  /** The decoded artwork. */
  readonly image: ImageBitmap | HTMLImageElement | HTMLCanvasElement | OffscreenCanvas;
  /** Artwork size in user units — the SVG's width and height. */
  readonly width: number;
  readonly height: number;
  readonly effects: Effects;
  /** Restrict to these effects, as BuildOptions.only does. */
  readonly only?: readonly string[];
}

const hex = (h: string): [number, number, number] =>
  [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];

const BASE = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  return overP(vec4f(U[0].xyz, 1.0), at(t0, u));
}`;

const OVER = /* wgsl */ `
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let u = user(i.pos);
  return overP(at(t0, u), at(t1, u));
}`;

/* To the canvas, with a whisper of dither so 16-bit gradients — bloom tails,
   glow halos — do not band on the way down to 8 bits. */
const PRESENT = /* wgsl */ `
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453); }
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let c = textureLoad(t0, vec2i(i.pos.xy), 0);
  let d = (hash(i.pos.xy + F.time) - 0.5) / 255.0;
  return vec4f(sat3(c.rgb + d), 1.0);
}`;

export class Composition implements Scene {
  readonly e: Engine;
  readonly effects: Effects;
  readonly ctx: PlanContext;
  readonly crtOn: boolean;
  readonly additive: number;
  readonly noise = new NoiseBank();
  readonly glyphs: Glyphs;
  readonly src: GPUTexture;
  pic!: GPUTexture;
  main!: GPUTexture;
  look!: GPUTexture;
  lane!: GPUTexture;
  gateT!: GPUTexture;
  gateFull!: GPUTexture;
  /** Paints the tube draws inside itself, in order. */
  readonly inner: Paint[] = [];

  private readonly only: readonly string[] | undefined;
  private readonly paints: Paint[];
  private readonly lookFx: LookSetup;
  private prepared = false;
  /** The frame up to the first animated paint, and where to resume. */
  private prefix: GPUTexture | null = null;
  private resume = 0;
  private owned: GPUTexture[] = [];

  constructor(e: Engine, opts: CompositionOptions) {
    this.e = e;
    this.effects = opts.effects;
    this.only = opts.only;
    this.ctx = planContext(opts.effects, opts.width, opts.height, 1);
    this.glyphs = new Glyphs(e);
    this.crtOn = this.on("crtStatic");
    const active = activeLayers((k) => this.on(k));
    this.additive = additiveShare(LAYERS.filter((l) => l.additive && this.on(l.key)).length);

    const img = opts.image;
    e.srcW = img.width;
    e.srcH = img.height;
    this.src = e.texture(img.width, img.height, "rgba8unorm");
    e.device.queue.copyExternalImageToTexture({ source: img }, { texture: this.src, premultipliedAlpha: true }, [img.width, img.height]);

    this.lookFx = lookSetup(this.effects, this.ctx, (k) => this.on(k), this.noise);
    this.paints = active.map((l) => {
      const make = PAINTS[l.key];
      if (!make) throw new Error(`no GPU paint for "${l.key}"`);
      return make(l.key, this);
    });
    if (this.crtOn) this.inner.push(...this.paints.filter((p) => p.inner));
    e.setNoise(this.noise.tables());
  }

  on(key: string): boolean {
    if (!this.effects[key]?.enabled) return false;
    return !this.only || this.only.includes(key);
  }

  /** Drop everything sized to the old frame. */
  invalidate(): void {
    this.prepared = false;
    for (const t of this.owned) t.destroy();
    this.owned = [];
    for (const p of this.paints) p.dispose?.();
    this.glyphs.reset();
    this.prefix = null;
  }

  private keep(t: GPUTexture): GPUTexture {
    this.owned.push(t);
    return t;
  }

  private prepare(): void {
    const e = this.e;
    const split = this.on("rgbShift");
    this.pic = this.keep(this.lookFx.render(e, this.src, split, true));
    this.main = split ? this.keep(this.lookFx.render(e, this.src, false, true)) : this.pic;
    this.look = this.crtOn ? this.main : this.pic;
    /* Inside the tube the lane look drops the split as well. With no chain
       to drop it is the base picture again, so it is not built twice. */
    const laneSplit = split && !this.crtOn;
    this.lane = this.lookFx.parts === 0 && laneSplit === split
      ? this.pic
      : this.keep(this.lookFx.render(e, this.src, laneSplit, false));

    /* #srcT: the picture, and Mirror's reflection, which replaces a slab of
       it rather than sitting on top. With two or more chain stages the gate
       goes lite — the lane look and the lane-look reflection — exactly as
       buildSVG's tier rule has it. */
    const mirror = this.paints.find((p) => p.key === "mirror");
    const lite = this.lookFx.parts >= 2;
    const gateBase = lite ? this.lane : this.pic;
    this.gateT = mirror ? this.keep(this.over(gateBase, lite ? mirror.liteBody!(this) : mirror.body!(this))) : gateBase;

    /* #srcTF: plus the bodies that ADD to the picture. */
    let full = this.gateT;
    for (const key of ["blockCorrupt", "dataMosh", "halftoneRegions"]) {
      const p = this.paints.find((q) => q.key === key);
      if (p) full = this.keep(this.over(full, p.body!(this)));
    }
    this.gateFull = full;

    /* Now everything a paint may read exists. */
    for (const p of this.paints) p.prepare?.(this);

    /* The base stack. With the tube on, the reflection belongs to the
       picture beneath it too — see the note in build.ts. */
    let acc = e.take();
    e.run({ key: "base", code: BASE, textures: [this.pic], uniforms: hex(BACKDROP), target: acc });
    if (this.crtOn && mirror) {
      const b2 = this.over(acc, mirror.body!(this));
      e.release(acc);
      acc = b2;
    }

    /* Everything up to the first animated paint is drawn once, and the frame
       resumes from there. */
    let i = 0;
    for (; i < this.paints.length; i++) {
      const p = this.paints[i]!;
      if (this.crtOn && p.inner) continue;
      if (p.animated) break;
      const out = p.draw(this, 0, acc);
      if (out !== acc) e.release(acc);
      acc = out;
    }
    this.prefix = this.keep(acc);
    this.resume = i;
    this.prepared = true;
  }

  private over(a: GPUTexture, b: GPUTexture): GPUTexture {
    const out = this.e.take();
    this.e.run({ key: "over2", code: OVER, textures: [a, b], target: out });
    return out;
  }

  /** Render the frame at time `t` seconds into `target`. */
  render(t: number, target: GPUTexture): void {
    const e = this.e;
    e.begin({ time: t });
    if (!this.prepared) this.prepare();
    let acc = this.prefix!;
    for (let i = this.resume; i < this.paints.length; i++) {
      const p = this.paints[i]!;
      if (this.crtOn && p.inner) continue;
      const out = p.draw(this, t, acc);
      if (out !== acc && acc !== this.prefix) e.release(acc);
      acc = out;
    }
    e.run({ key: "present", code: PRESENT, textures: [acc], target });
    if (acc !== this.prefix) e.release(acc);
    e.end();
  }

  /** Draw `paints` over `base`, for a tube that composites its own stack. */
  drawStack(paints: readonly Paint[], t: number, base: GPUTexture): GPUTexture {
    let acc = base;
    for (const p of paints) {
      const out = p.draw(this, t, acc);
      if (out !== acc && acc !== base) this.e.release(acc);
      acc = out;
    }
    return acc;
  }

  dispose(): void {
    this.invalidate();
    this.src.destroy();
  }
}

export { BLEND_OVER };
