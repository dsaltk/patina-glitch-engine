/* What a layer is, and what it gets to work with.
 *
 * The original buildSVG was one 1,057-line function that accumulated four
 * strings by +=. That worked, but it made the render order implicit, hid which
 * layer owned which filter id, and left no seam for the Solidity port to mirror
 * piece by piece. Splitting it into layers with a declared order gives all
 * three, and makes adding an effect a matter of writing one module and adding
 * it to the registry — the "minimal and heavily extendable" part of the brief.
 */

import type { Effects, ParamValue } from "../core/generate.js";

/** Where a layer's markup goes. The distinction is the compositing model:
 *  `defs` is referenced, `layer` sits under the overlays, `overlay` paints on
 *  top, and `crtInner` is re-parented inside the CRT phosphor render. */
export interface Emission {
  /** <filter>, <pattern>, <clipPath>, <mask> — anything referenced by id. */
  defs?: string;
  /** Filter primitives appended to the base image's own chain, for effects that
   *  treat the picture rather than paint over it — displacement, byte bending.
   *  Collected in layer order.
   *
   *  Read the incoming picture from `CHAIN_IN` and write the result to
   *  `CHAIN_OUT`; build.ts substitutes real names once it knows which layers
   *  actually contributed.
   *
   *      `<feTurbulence ... result="dmN"/>` +
   *      `<feDisplacementMap in="${CHAIN_IN}" in2="dmN" result="${CHAIN_OUT}"/>`
   *
   *  Do NOT rely on implicit chaining by omitting `in`. An omitted `in` means
   *  "the previous primitive's result", and any layer that emits a generator
   *  first — feTurbulence, feImage, feFlood — makes that generator the
   *  previous primitive. The filter then processes noise instead of the
   *  picture and the image never enters the chain at all, at every parameter
   *  value, which reads as the effect being catastrophically broken rather
   *  than mis-wired. */
  baseFilter?: string;
  /** Painted as part of the base image stack, beneath every overlay. */
  layer?: string;
  /** Painted over the base stack, in registry order. */
  overlay?: string;
  /** Painted INSIDE the CRT phosphor render when CRT Static is on, so it picks
   *  up the dot mask and misconvergence instead of sitting crisply on top.
   *  Layers that support this return `overlay` when `ctx.crtOn` is false. */
  crtInner?: string;
}

export interface LayerContext {
  /** Output dimensions in user units. */
  readonly sw: number;
  readonly sh: number;
  /** Source-to-display scale. Geometry params are multiplied by this so an
   *  effect tuned at one resolution reads the same at another. On-chain it is
   *  always 1, because the token renders at the artwork's own size. */
  readonly scale: number;
  readonly effects: Effects;
  /** True when CRT Static is on — changes where several layers render and
   *  suppresses their colour-look filter (crtBoost already offsets channels
   *  for the whole group, and the phosphor markup is painted twice). */
  readonly crtOn: boolean;
  /** Filter attribute carrying the channel split and colour slopes, for layers
   *  that paint their own copies of the source and would otherwise read as a
   *  different photograph laid over it. Empty when CRT is on. */
  readonly layerLook: string;
  /** The look WITHOUT the treatment chain — channel split and colour slopes
   *  only — for layers that instantiate their look once per lane or block.
   *
   *  `layerLook` carries the full chain, and a filter is re-evaluated per
   *  element that references it: Melt Streams alone instantiates its look up
   *  to 80 times, which at an Extreme preset meant 80 copies of a ~400
   *  primitive graph and 13-second frames — the browser presents that as a
   *  hang. Mirror keeps `layerLook` (one instance, and the fold is where a
   *  missing wave is actually visible); everything per-lane takes this one.
   *  Inside a scrolling strip a few pixels wide the chain's geometry is not
   *  distinguishable; the colour look is. */
  readonly laneLook: string;
  /** Attribute carrying the colour transfer only. */
  readonly mainFilter: string;
  /** What a layer should sample when it needs to see the picture AS DISPLAYED.
   *
   *  `SRC` is the untouched artwork. Anything in the base filter chain — Slit
   *  Scan, Displacement Map, Pixel Distortion, Byte Bend — has already moved
   *  the picture by the time an overlay paints, so a layer that gates on image
   *  content and samples `SRC` builds its mask against geometry no longer on
   *  screen. With Slit Scan on, the ASCII field stayed exactly where it sat
   *  without it while the wave slid out from under it.
   *
   *  Resolves to a group carrying the treated picture when there is a chain,
   *  and to `SRC` when there is not. A layer reading this must declare
   *  `samplesTreated`: the chain is only nameable after the first pass. */
  readonly src: string;
  /** Multiplier every screen-blended layer applies to its own opacity, 0-1.
   *
   *  Screen blending is additive, so N light layers at full strength saturate
   *  to white and the artwork disappears. That was tolerable when most effects
   *  were baked into pixels, but the SVG-only engine turned a dozen of them
   *  into overlays and Extreme presets routinely run seven at once — the piece
   *  came out a white fog rather than a damaged painting. This falls off with
   *  the count so total emitted light stays roughly constant.
   *
   *  Decay should ruin the work, not erase it. */
  readonly additive: number;
  /** Params of an enabled effect. Layers are only invoked when enabled, so
   *  this never returns undefined for the layer's own key. */
  params(key: string): Readonly<Record<string, ParamValue>>;
  /** Number param, with a fallback for robustness against a schema change. */
  n(key: string, param: string, fallback?: number): number;
  /** String param. */
  s(key: string, param: string, fallback?: string): string;
  /** Unique id within this render, prefixed per layer so two layers can never
   *  collide on a clipPath or filter id. */
  id(prefix: string, n?: number): string;
}

export interface Layer {
  /** Effect key from the schema. The layer runs only when that effect is on. */
  readonly key: string;
  /** Emits screen-blended light, so it counts toward the additive budget and
   *  must scale its opacity by ctx.additive. */
  readonly additive?: boolean;
  /** Position in the compositing stack, from presets/render-order.csv. Lower
   *  paints first. Ties break on registry order. */
  readonly order: number;
  /** Whether this layer can be re-parented into the CRT phosphor render. */
  readonly crtAware?: boolean;
  /** Reads `ctx.src` rather than `SRC`, so it must be emitted a second time —
   *  the treated source cannot be named until every layer has contributed its
   *  filter chain, which is what the first pass is for. */
  readonly samplesTreated?: boolean;
  emit(ctx: LayerContext): Emission;
}

/** The `<use>` reference every layer paints with.
 *
 *  The source image is embedded ONCE in <defs> and referenced from there.
 *  Embedding it per instance grew the SVG to tens of megabytes with several
 *  effects enabled, which froze GIF baking because the string was re-parsed
 *  per frame. */
export const SRC = "#srcImg";

/** Mirror's reflected slab, defined once and referenced twice: it paints, and
 *  it is also part of `#srcT`, because it replaces a piece of the picture
 *  rather than sitting over it. */
export const MIRROR_PIC = "#mirPic";
/** The reflection without the treatment chain, for the lite #srcT gate. Same
 *  clip, same transforms, laneLook instead of layerLook — emitted alongside
 *  #mirPic so the gate keeps Mirror's geometry when the full look is too
 *  expensive to instantiate per reference. */
export const MIRROR_PIC_LITE = "#mirPicL";

/** Token the CRT layer leaves behind, substituted once every layer has run.
 *  CRT re-renders the image through the phosphor mask rather than filtering
 *  what is beneath it, so anything painted after it stays crisp and anything
 *  painted before is covered — being part of that render is the only way in. */
export const CRT_SLOT = "<!--crtSlot-->";

/** Backdrop the artwork is composited over. The on-chain PNGs are flattened
 *  onto this same colour, so alpha never has to survive the round trip. */
export const BACKDROP = "#0a0a0f";

/* Placeholders a `baseFilter` fragment uses to name the picture coming in and
 * going out. Substituted by build.ts, which can only assign real names after
 * it knows which layers contributed — byteBend, for one, emits nothing when its
 * direction is "none", and reserving it a slot would leave a dangling
 * reference. */
export const CHAIN_IN = "__chainIn__";
export const CHAIN_OUT = "__chainOut__";
