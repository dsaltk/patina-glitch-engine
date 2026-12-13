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

/** What a layer's PLAN reads: the frame and the parameters, nothing about
 *  markup.
 *
 *  Every layer with geometry or derived numbers splits into a `plan*` function
 *  that decides them and an emitter that writes them as SVG. The split was
 *  made for a second renderer that has since been removed; it is kept because
 *  it is still the clearest line between what the contract must reproduce
 *  draw for draw (the plan) and what is only formatting (the emitter). Plans
 *  must stay pure and integer-safe exactly like the emitters they were cut
 *  out of — they ARE the mirrored code; only the string formatting moved. */
export interface PlanContext {
  /** Output dimensions in user units. */
  readonly sw: number;
  readonly sh: number;
  /** Source-to-display scale. Geometry params are multiplied by this so an
   *  effect tuned at one resolution reads the same at another. On-chain it is
   *  always 1, because the token renders at the artwork's own size. */
  readonly scale: number;
  readonly effects: Effects;
  /** Params of an enabled effect. Layers are only invoked when enabled, so
   *  this never returns undefined for the layer's own key. */
  params(key: string): Readonly<Record<string, ParamValue>>;
  /** Number param, with a fallback for robustness against a schema change. */
  n(key: string, param: string, fallback?: number): number;
  /** String param. */
  s(key: string, param: string, fallback?: string): string;
}

export interface LayerContext extends PlanContext {
  /** True when CRT Static is on — changes where several layers render and
   *  suppresses their colour-look filter (crtBoost already offsets channels
   *  for the whole group, and the phosphor markup is painted twice). */
  readonly crtOn: boolean;
  /** True when the tube is on AND Frequency Mod is: Frequency Mod is
   *  CRT_SCREEN, an opaque full frame painted first over the tube (its
   *  #fmPic opens with an opaque rect, and the skin keeps it opaque), so the
   *  tube's own group and the base picture beneath it are never seen. Both
   *  were still rasterised — the phosphor and the base each a whole
   *  evaluation of the treatment chain. From the enabled set alone, so the
   *  contract decides the same without a second pass. Optional so a context
   *  built without it means "not covered". */
  readonly crtCovered?: boolean;
  /** Filter attribute carrying the channel split and colour slopes, for layers
   *  that paint their own copies of the source and would otherwise read as a
   *  different photograph laid over it. Empty when CRT is on. */
  readonly layerLook: string;
  /** The look WITHOUT the treatment chain — channel split and colour slopes
   *  only — for layers that instantiate their look once per lane or block.
   *
   *  `layerLook` carries the full chain, and a filter is re-evaluated per
   *  element that references it: Melt / Drip alone instantiates its look up
   *  to 80 times, which at an Extreme preset meant 80 copies of a ~400
   *  primitive graph and 13-second frames — the browser presents that as a
   *  hang. Mirror keeps `layerLook` (one instance, and the fold is where a
   *  missing wave is actually visible); everything per-lane takes this one.
   *  Inside a scrolling strip a few pixels wide the chain's geometry is not
   *  distinguishable; the colour look is. */
  readonly laneLook: string;
  /** The primitives inside #laneLook, or "" when there is no lane look. For a
   *  layer that needs the same look under a region of its own: #laneLook's
   *  region is a margin round the referencing element's bounding box, and a
   *  bounding box ignores clipping — see Map Collage's band. */
  readonly lanePrims: string;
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
  /** What a layer should sample when it REDRAWS the frame rather than masking
   *  through it — see SRC_FULL. Carries the order-2 overlays as well as the
   *  chain, so a redraw reproduces what is on screen instead of erasing it.
   *
   *  A layer reading this must declare `samplesTreated`, exactly as for `src`:
   *  the gate is only nameable after the first pass. Use `src` for masks and
   *  `srcFull` only where the layer actually paints, because the two gates
   *  differ in cost by the bodies they carry. */
  readonly srcFull: string;
  /** Multiplier every screen-blended layer applies to its own opacity, in
   *  THOUSANDTHS (an integer, 1000 = full), the unit Patina's Renderer holds:
   *  a float 1/sqrt(n) broke Rule 2, and the three opacities it scales came
   *  out a hundredth apart on the two sides. Emit it with fxDiv.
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

  /** Paints its own copy of the picture and therefore needs `layerLook` or
   *  `laneLook` resolved — so it must be emitted a second time, once the look
   *  filters exist.
   *
   *  Distinct from `crtAware`, which means "can be re-parented into the tube".
   *  The two were conflated: the re-emit condition tested crtAware, so the melt
   *  family got the resolved look only because it happens to be CRT-aware, and
   *  Map Collage — which paints 17 scrolling copies of the source and is not
   *  CRT-aware — silently kept the first pass's empty look and laid the
   *  UNTREATED photograph over the treated frame. */
  readonly readsLook?: boolean;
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

/** Block Corrupt's and Data Mosh's painted bodies, defined once and referenced
 *  twice — where they paint, and inside `#srcT`.
 *
 *  They ADD to the picture rather than replacing a slab of it, which is why
 *  they were originally kept out of the gate. But a layer that redraws the
 *  frame from the gate — ASCII masks the image through its glyphs — then paints
 *  over them from a source that never had them, and they vanish exactly where
 *  the glyphs land. Being in the gate is what makes them read as part of the
 *  picture instead of something ASCII eats.
 *
 *  The cost is real and is why this is a decision rather than an obvious fix:
 *  `#srcT` is referenced once per image-gated overlay — six times in a heavy
 *  Extreme composition — so anything added here is rendered that many times. */
export const BLOCK_PIC = "#bcPic";
export const MOSH_PIC = "#dmPic";
/** Halftone's screened patches as painted, so a layer that DERIVES light from
 *  the picture — Edge Glow, Liquid Glow — can see the dots instead of the
 *  plain image underneath them. Painting after Halftone only decides where a
 *  glow LANDS; what it traces comes from whatever it samples, and sampling
 *  `#srcT` meant both glows outlined the picture and screened that over the
 *  dots rather than responding to them. */
export const HALFTONE_PIC = "#htPic";
/** Frequency Mod's body. It REPLACES the frame rather than adding to it, so a
 *  layer that redraws the picture has to see it or it paints the original back
 *  over a replacement that was meant to be total. */
export const FREQ_PIC = "#fmPic";

/** The picture as displayed, INCLUDING the order-2 overlays that paint on it.
 *
 *  Two gates exist because two different questions are being asked, and only
 *  one of them is expensive:
 *
 *    `#srcT`  — geometry. What shape is the picture, so a mask lands on it?
 *               Noise Mask, Blue Screen, Edge Glow and Glow / Bloom all want
 *               this and nothing more. Six references in a heavy composition.
 *    `#srcTF` — substance. What is actually on screen, so a layer that
 *               REDRAWS the frame reproduces it rather than erasing it? Only
 *               ASCII's painted field and Pixelate's mosaic want this.
 *
 *  Keeping them separate is the whole cost argument. Folding Block Corrupt,
 *  Data Mosh and Frequency Mod into `#srcT` gave the right picture and made an
 *  Extreme frame 2.3x dearer, because every one of those six references then
 *  rendered all three bodies. Here they are rendered twice, where they are
 *  actually looked at. */
export const SRC_FULL = "#srcTF";

/** The picture with the WHOLE treatment chain, for a mask that covers enough
 *  of the frame to draw the subject's silhouette by itself. `#srcT` drops the
 *  chain once two or more fragments run (the lite tier), which is right for a
 *  mask that only asks where the picture is — but Noise Mask paints last, over
 *  everything, a dark wash and grain cut by the picture's luminance. Cut from
 *  the lite gate, that wash IS the untouched subject: PTN-0034 at 60 had nine
 *  shape-breakers on and showed the figure clean through it. Defined only when
 *  Noise Mask is on; with one fragment it is `#srcT` itself. */
export const SRC_GEO = "#srcTG";

/** Halftone's screened patches, as a mask that is white everywhere EXCEPT
 *  over them. A layer that redraws its region honours this so the screen is
 *  not erased where the two overlap — Halftone inks in place and leaves the
 *  gaps, so it composites happily under most things, but a redraw replaces
 *  the pixels outright. Defined only when Halftone is on. */
export const HALFTONE_KEEPOUT = "#htKeep";

/** Frequency Mod's palette, as 0-255 components.
 *
 *  Shared rather than duplicated because Pixelate tints itself to whatever
 *  Frequency Mod picked — a mosaic in the picture's own colours sitting on a
 *  frame Frequency Mod has rebuilt in cyan reads as two unrelated effects. The
 *  hex strings used to live inside the layer; two copies of a palette is how
 *  they drift.
 *
 *  `image` is the no-tint case: Frequency Mod keeps the picture's own colours,
 *  so a redraw over it has nothing to match and stays untinted. */
export const FREQ_TINT: Readonly<Record<string, readonly [number, number, number] | null>> = {
  cyan: [0, 229, 255],
  white: [255, 255, 255],
  green: [57, 255, 136],
  blue: [58, 107, 255],
  image: null,
};

/** Token the CRT layer leaves behind, substituted once every layer has run.
 *  CRT re-renders the image through the phosphor mask rather than filtering
 *  what is beneath it, so anything painted after it stays crisp and anything
 *  painted before is covered — being part of that render is the only way in. */
export const CRT_SLOT = "<!--crtSlot-->";

/** Token the CRT layer leaves just AFTER its group, where every order-1/2
 *  layer but Mirror is painted when the tube is on: Frequency Mod first (see
 *  CRT_SCREEN), then in registry order Melt / Drip, Block
 *  Corrupt, Data Mosh, VHS, Halftone, Edge Glow.
 *
 *  They used to go into CRT_SLOT, which saved them from being erased (the
 *  tube rebuilds the frame, so anything painted beneath it is covered) but
 *  put them through the phosphor: boost, dot mask, a 3x gain and the bloom.
 *  That washed copied blocks and bands into the same glow as the picture
 *  around them, and with the tube on Block Corrupt was all but invisible.
 *  Over the tube they read as damage done to the screen. Each paints in its
 *  own group through #crtSkin (crt.ts), which prints the tube's dot mask onto
 *  it and keeps its own picture — one group per layer, so the registry order
 *  holds across the ones that are not skinned (CRT_FRONT and the additive
 *  Edge Glow, whose screen blend would blend with nothing inside a filtered,
 *  and therefore isolated, group).
 *
 *  Frequency Mod was kept inside because it lays an opaque frame and on top
 *  it hides the tube outright. It does — but inside, the tube's gain and
 *  bloom washed its lines to a teal haze, and the artist wanted to see it.
 *  So it paints over the tube, FIRST (CRT_SCREEN), and the skin puts the
 *  screen back on its lines: with it on, it is the screen. Mirror stays inside: it swaps a slab of the
 *  picture rather than adding to it. So do the CRT-aware layers that route
 *  themselves there (Staircase, Blue Screen). The melts were among those
 *  until their lanes, strips of the same picture, washed out inside just as
 *  Block Corrupt had. */
export const CRT_TOP = "<!--crtTop-->";

/** Order-1/2 layers that stay INSIDE the tube when it is on; see CRT_TOP. */
export const TUBE_INNER: readonly string[] = ["mirror"];

/** Order-1/2 layers painted over the tube WITHOUT the skin, in front of the
 *  screen, as they look with the tube off. Halftone: the skin's dot mask lands
 *  on its own dots and the two screens muddle into one texture.
 *
 *  Its gaps show whatever is beneath, and that is what makes it visible: each
 *  dot is the colour of the picture cell it sits on, so it only reads against
 *  something that differs from the picture — the melts, the other damage,
 *  the tube. A copy of the picture laid under its regions was tried, to keep
 *  the tube's dots out of the gaps; the dots matched it and vanished, and it
 *  covered the melt lanes beneath. */
export const CRT_FRONT: readonly string[] = ["halftoneRegions"];

/** Order-1/2 layers that, with the tube on, BECOME the screen: painted first
 *  over the tube, before every other layer there, so the damage paints over
 *  them as it paints over the tube. Frequency Mod lays an opaque frame; as the
 *  last of its order (where it stays with the tube off) it covered the melts,
 *  Halftone and the rest, and with the tube on they had always painted over
 *  it, because it used to rebuild inside the tube. */
export const CRT_SCREEN: readonly string[] = ["freqMod"];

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
