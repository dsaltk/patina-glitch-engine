/* Assembles the SVG from the enabled layers.
 *
 * Ported from patina-glitch-tool/src/lib/effects.ts:274-1330. The compositing
 * behaviour is preserved exactly — render order, the CRT re-parenting trick,
 * the single embedded source image, the two colour-look filters — but the one
 * long function is now a registry of layers with declared order.
 *
 * The base image stack (channel split and colour transfer) stays here rather
 * than becoming a layer, because it is not painted on top of anything: it IS
 * the picture, and several layers reference its filters.
 */

import type { Effects, ParamValue } from "../core/generate.js";
import { fx, ix, escAttr, clamp } from "./fmt.js";
import {
  CRT_SLOT, CRT_TOP, TUBE_INNER, CRT_FRONT, CRT_SCREEN, SRC, BACKDROP, CHAIN_IN, CHAIN_OUT, MIRROR_PIC, MIRROR_PIC_LITE, BLOCK_PIC, MOSH_PIC, FREQ_PIC, HALFTONE_PIC, SRC_FULL,
  type Layer, type LayerContext, type PlanContext, type Emission,
} from "./context.js";
import { LAYERS } from "./layers/index.js";
import { bloomMarkup, type BloomState } from "./bloom.js";

export interface BuildOptions {
  /** The artwork, as a data: URI. On-chain this is the SSTORE2 bytes,
   *  base64'd and wrapped by the contract. */
  readonly image: string;
  readonly width: number;
  readonly height: number;
  readonly effects: Effects;
  /** Source-to-display scale; 1 on-chain. */
  readonly scale?: number;
  /** Restrict to these layers. Used by the editor to preview one effect. */
  readonly only?: readonly string[];
  /** The garden, once the owner has switched Bloom on. Absent means none. */
  readonly bloom?: BloomState | undefined;
}

/** Channel-isolating colour matrices, shared by the base split and the CRT. */
const CH = {
  r: "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0",
  g: "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0",
  b: "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0",
} as const;

/** Channel offset in display units. The 0.4 factor is the original's; it keeps
 *  a slider value that reads well at source resolution from tearing the picture
 *  apart once scaled. */
const chOffset = (v: number, scale: number): number => v * scale * 0.4;

/**
 * A boost of -25 used to zero its channel outright, and anything below that
 * INVERTED it — the picture flipped to negative, which is what made a hard
 * corruption plus Edge Glow look destroyed rather than damaged. Negative boosts
 * divide instead of subtracting, so a channel can be crushed towards nothing
 * but never turns inside out.
 */
const boostSlope = (b: number): number => (b >= 0 ? 1 + b / 25 : 1 / (1 - b / 15));

export function buildSVG(opts: BuildOptions): string {
  const { image, width: sw, height: sh, effects, scale = 1 } = opts;

  const on = (key: string): boolean => {
    if (!effects[key]?.enabled) return false;
    return !opts.only || opts.only.includes(key);
  };

  /* ── the colour look ─────────────────────────────────────────────────── */

  let defs = `<image id="srcImg" href="${escAttr(image)}" x="0" y="0" width="${ix(sw)}" height="${ix(sh)}" style="image-rendering:pixelated" preserveAspectRatio="none"/>`;

  /* Layers run first, because several of them contribute primitives to the base
     image's own filter chain and that chain has to exist before the base stack
     is emitted. Their markup is assembled afterwards, in the same order. */
  const active = activeLayers(on);

  const crtOnEarly = on("crtStatic");

  /* Screen blending is additive. Falling off as 1/sqrt(n) keeps the total
     emitted light roughly constant as more light layers switch on, so an
     Extreme preset reads as heavily damaged rather than as white fog. */
  const additiveCount = LAYERS.filter((l) => l.additive && on(l.key)).length;
  const additive = additiveShare(additiveCount);
  const emissions: { layer: Layer; out: Emission }[] = [];
  const chainParts: string[] = [];

  let colourTransfer = "";
  if (on("colorChannel")) {
    const [sr, sg, sb] = colourSlopes(effects);
    colourTransfer =
      `<feComponentTransfer>` +
      `<feFuncR type="linear" slope="${fx(sr)}" intercept="0"/>` +
      `<feFuncG type="linear" slope="${fx(sg)}" intercept="0"/>` +
      `<feFuncB type="linear" slope="${fx(sb)}" intercept="0"/>` +
      `</feComponentTransfer>`;
  }

  for (const layer of active) {
    const ctx = makeContext(layer.key, {
      sw, sh, scale, effects, crtOn: crtOnEarly, additive,
      /* Provisional: the look attributes and the treated source are resolved
         below, once the base chain is complete. Layers that need them declare
         `crtAware` or `samplesTreated` and read the second pass. */
      layerLook: "", laneLook: "", mainFilter: "", src: SRC, srcFull: SRC,
    });
    let out: Emission;
    try {
      out = layer.emit(ctx);
    } catch (e) {
      /* One malformed layer must not cost the whole artwork — a token whose
         renderer throws has no image at all, which is worse than a token
         missing one effect. */
      throw new Error(`layer "${layer.key}" failed to render: ${(e as Error).message}`);
    }
    emissions.push({ layer, out });
    if (out.baseFilter) chainParts.push(out.baseFilter);
  }

  /* Thread the treatment primitives explicitly. Each fragment reads the picture
     from the previous fragment's output and names its own, so a layer that
     opens with a generator cannot accidentally become the input to the one
     after it. The fragments are only nameable now, after emitting, because a
     layer may contribute nothing depending on its parameters.

     Treatment runs before the colour transfer, so displacement happens on the
     picture and the grade lands on the result. */
  const renderChain = (startIn: string): string => {
    let prev = startIn;
    let out = "";
    chainParts.forEach((frag, i) => {
      const name = `bf${i}`;
      out += frag.split(CHAIN_IN).join(prev).split(CHAIN_OUT).join(name);
      prev = name;
    });
    if (colourTransfer) out += colourTransfer.replace("<feComponentTransfer>", `<feComponentTransfer in="${prev}">`);
    return out;
  };

  const hasChain = chainParts.length > 0 || colourTransfer !== "";
  /* The look filters' region: 124% x 120% of the frame. It was 160% x 120%.
     The margin is not waste, which is what it looks like: Byte Bend and
     Slit Scan slide the picture out past the edge, and a later stage pulls
     it back, so without a margin those pixels come back black (measured:
     slivers down the sides and bands where a section slid). But the slides
     reach about 45 units, an eighth of the width, and 30% each side was
     double that, evaluated per instance for output nothing reads. At 12%
     the frame is pixel-identical within resampling noise (mean |diff|
     under 2/255 across Extreme tokens) on 22% fewer pixels a pass. */
  if (hasChain) {
    defs += `<filter id="glitchMain" color-interpolation-filters="sRGB" x="-12%" y="-10%" width="124%" height="120%">${renderChain("SourceGraphic")}</filter>`;
  }
  const mainFilter = hasChain ? ' filter="url(#glitchMain)"' : "";

  /* Melt / Drip, Melt Streams and Staircase paint their own copies of the
     source, so without this they miss the channel split and colour slopes the
     base image gets and read as a different photograph laid over it. Baking
     both into one shared filter is cheaper than instancing three channel layers
     per drip lane. */
  const hasRgb = on("rgbShift");
  let lookAttr = mainFilter;
  /* The channel split is built once and shared by #glitchLook and #laneLook,
     so the two looks cannot drift apart on the part they have in common. */
  let splitPrims = "";
  if (hasRgb) {
    const { rx: lrx, ry: lry, bx: lbx, by: lby } = splitOffsets(effects, scale);
    splitPrims =
      `<feColorMatrix in="SourceGraphic" type="matrix" values="${CH.r}" result="lkR"/>` +
      `<feOffset in="lkR" dx="${fx(lrx, 1)}" dy="${fx(lry, 1)}" result="lkRo"/>` +
      `<feColorMatrix in="SourceGraphic" type="matrix" values="${CH.g}" result="lkG"/>` +
      `<feColorMatrix in="SourceGraphic" type="matrix" values="${CH.b}" result="lkB"/>` +
      `<feOffset in="lkB" dx="${fx(lbx, 1)}" dy="${fx(lby, 1)}" result="lkBo"/>` +
      `<feBlend in="lkRo" in2="lkG" mode="screen" result="lkRG"/>` +
      `<feBlend in="lkRG" in2="lkBo" mode="screen" result="lkRGB"/>`;
    defs += `<filter id="glitchLook" x="-12%" y="-10%" width="124%" height="120%" color-interpolation-filters="sRGB">` +
      splitPrims +
      /* The same treatment chain, but starting from the channel-split result
         rather than SourceGraphic — otherwise it would reach past the split. */
      renderChain("lkRGB") +
      `</filter>`;
    lookAttr = ' filter="url(#glitchLook)"';
  }

  const crtOn = on("crtStatic");
  /* Inside the tube a layer keeps the treatment chain and loses only the
     channel split, because crtBoost does its own misconvergence and the two
     would compound. Dropping the whole look was over-broad — with the phosphor
     now redrawing the treated picture, a melt strip painting an untreated copy
     of the source reads as a different photograph laid over it. */
  const layerLook = crtOn ? mainFilter : lookAttr;

  /* The per-lane look: split and colour slopes WITHOUT the treatment chain.
     A filter is re-evaluated per element that references it, and the melt
     family references its look once per lane or block — up to 80 for Melt
     Streams, 260 for Staircase. With the full chain in the look an Extreme
     preset put ~80 copies of a ~400-primitive graph in one document and the
     first browsers hit 13-second frames, which presents as a crash. Mirror is
     NOT in this set: it instantiates once, and the fold is where a missing
     wave is actually visible. Inside the tube the split is suppressed for the
     same reason layerLook drops it. */
  const lanePrims = (crtOn ? "" : splitPrims) +
    (colourTransfer === "" ? "" :
      (crtOn || !splitPrims)
        ? colourTransfer
        : colourTransfer.replace("<feComponentTransfer>", `<feComponentTransfer in="lkRGB">`));
  let laneLook = "";
  /* Emitted for the melt family, and also when the treated-picture gate below
     goes lite — the gate then carries this look, and without the def it would
     silently drop the channel split from every mask. */
  const laneNeeded = ["meltDrip", "meltStreams", "staircase", "mapCollage"].some(on) ||
    (chainParts.length >= 2 && LAYERS.some((l) => l.samplesTreated === true && on(l.key)));
  if (lanePrims !== "" && laneNeeded) {
    defs += `<filter id="laneLook" x="-12%" y="-10%" width="124%" height="120%" color-interpolation-filters="sRGB">${lanePrims}</filter>`;
    laneLook = ' filter="url(#laneLook)"';
  }

  /* The picture as displayed, for layers that gate on image content.
     Defined from `lookAttr` rather than `layerLook`: a CRT render suppresses
     the colour look for layers that paint their own copies of the source, but
     a MASK still has to line up with wherever the chain moved the picture.

     Emitted only when something reads it, and the reference is a fixed string
     either way. That is what lets the contract thread this without a second
     pass: `#srcT` needs no prediction, and whether to define it follows from
     the enabled set, which both sides know before any layer runs.

     The condition comes off the `samplesTreated` flag rather than a list of
     keys, so declaring the flag on a layer is the whole change. `Renderer.sol`
     has to spell the same set out as a bitmask, and a test compares the two. */
  const src = "#srcT";
  /* Layers that REDRAW the frame rather than masking through it. Kept as a
     list because both sides must agree on whether #srcTF exists from the
     enabled set alone, exactly as for #srcT. */
  /* Layers that read the fuller gate: the two that REDRAW the frame, and the
     two that DERIVE light from it. A glow painting after Halftone still traced
     the plain picture and screened that over the dots — landing on top is not
     the same as responding to what is there. */
  /* freqMod is here because it lays an OPAQUE backdrop and rebuilds the frame:
     what it rebuilds from is the only picture left, so it needs the bodies. */
  /* liquidFlow and mapCollage: their New looks redraw the picture as
     displayed — marbled, and flattened to map tiles. */
  const REDRAWS = ["dotScreen", "pixelate", "edgeGlow", "liquidGlow", "noiseMask", "freqMod", "liquidFlow", "mapCollage"] as const;
  /* Safe unconditionally: every REDRAWS layer declares samplesTreated, so the
     gate below is emitted whenever one of them is on. */
  const srcFull = SRC_FULL;

  /* Tier rule: one treatment fragment keeps the full look in the gate; two or
     more drop the chain from it. Every reference to #srcT re-evaluates the
     look it carries, and the samplesTreated overlays reference it up to three
     times — with a stacked chain that alone was ~2 seconds per frame. The
     compromise is the one CLAUDE.md already accepts for Glow / Bloom: a mask
     built without the chain misses where the chain moved the picture. With
     one fragment the misalignment is visible and affordable to avoid; with
     two or more the frame is chaos and the gate's alignment is not readable.
     Deterministic from the enabled set, so the contract computes the same
     tier without a second pass. */
  const srcTLite = chainParts.length >= 2;
  if (LAYERS.some((l) => l.samplesTreated === true && on(l.key))) {
    /* Mirror belongs to the picture, not on top of it: it replaces a whole
       slab of the frame with a reflection, and a mask cut from a source that
       does not know about it lands on the geometry the reflection covered. It
       is the one order-1 layer that does this, so it is the one exception —
       and both sides know it from the enabled set, which is what keeps this a
       fixed string rather than a second pass. The lite tier keeps the slab
       (its geometry is the point) but swaps in the reflection's chain-less
       twin, #mirPicL. */
    defs += `<g id="srcT"><use href="${SRC}"${srcTLite ? laneLook : lookAttr}/>` +
      (on("mirror") ? `<use href="${srcTLite ? MIRROR_PIC_LITE : MIRROR_PIC}"/>` : "") + `</g>`;

    /* The fuller gate, for layers that REDRAW the frame instead of masking
       through it. Block Corrupt, Data Mosh and Frequency Mod paint at order 2,
       beneath everything that consumes a gate, and a redraw sourced from `#srcT`
       repaints over them — ASCII's glyphs erased the corrupted blocks, and
       Pixelate's mosaic put the pristine photograph back over a Frequency Mod
       replacement that was meant to be total.

       It is defined separately rather than folded into `#srcT` because the two
       are consumed at very different rates: `#srcT` six times in a heavy
       composition, this twice. Folding these three into `#srcT` was measured at
       2.3x on a full Extreme frame — the same picture, rendered four more times
       than anything looks at. Emitted only when a layer that redraws is on, and
       the reference is a fixed string either way, so the contract threads it
       from the enabled set without a second pass. */
    if (REDRAWS.some(on)) {
      /* Block Corrupt and Data Mosh only — the layers that ADD to the picture.
         Frequency Mod is deliberately NOT here even though it also paints at
         order 2, because it REPLACES the frame: it lays an opaque backdrop and
         rebuilds the picture out of lines. A redraw that samples that is not
         reproducing the picture, it is reproducing the replacement — Pixelate
         mosaiced the line field into flat cyan blocks, carrying none of the
         channel split or colour slopes, and the artwork underneath was gone.

         So the distinction is add versus replace, not order. A layer that adds
         belongs in a redraw's source; a layer that replaces belongs on top of
         it, which is where the order already puts it. */
      defs += `<g id="${SRC_FULL.slice(1)}"><use href="#srcT"/>` +
        (on("blockCorrupt") ? `<use href="${BLOCK_PIC}"/>` : "") +
        (on("dataMosh") ? `<use href="${MOSH_PIC}"/>` : "") +
        (on("halftoneRegions") ? `<use href="${HALFTONE_PIC}"/>` : "") + `</g>`;
    }
  }

  /* ── the base image stack ────────────────────────────────────────────── */

  /* One instance of #glitchLook IS the split base stack. This used to be three
     groups — R, G, B isolated by their own filters, each running the whole
     treatment chain, offset and screen-blended by the renderer — which read
     the same but evaluated the chain three times. The fold changes the order
     of operations (the chain now runs once on the merged split rather than
     per channel), and it also makes the base picture, #srcT's gate and every
     layerLook copy literally the same filter, which is what the melt family
     and Mirror were approximating all along. */
  /* The base picture, and — with the tube on — the reflection with it.
   *
   * CRT re-parents every order-1/2 overlay into the phosphor, and its group
   * carries the Opacity slider. So at anything below 100 the frame is a blend
   * of the tube and whatever is BENEATH it, and beneath it is this: the picture
   * without any of the re-parented layers. For layers that ADD to the picture
   * that only means they fade with the tube, which is what the slider should
   * do. Mirror does not add, it REPLACES a slab — so the base underneath went
   * on showing the unmirrored original in exactly the region the reflection
   * covers, and the two cancelled. At Opacity 56 with a vertical fold the
   * original read straight through and the effect looked switched off; at 100
   * the tube covered it and the fold appeared.
   *
   * The reflection belongs to the picture, which is the same reason #srcT
   * carries it. Painting it here costs nothing at Opacity 100 — the tube covers
   * it — and at lower settings the frame fades toward a MIRRORED picture rather
   * than an unmirrored one. Only under the tube: without CRT, Mirror paints
   * itself in its own order. */
  let layers: string = (hasRgb
    ? `\n  <use href="${SRC}"${lookAttr}/>`
    : `\n  <use href="${SRC}"${mainFilter}/>`)
    + (crtOn && on("mirror") ? `<use href="${MIRROR_PIC}"/>` : "");

  /* ── layers ──────────────────────────────────────────────────────────── */

  let overlays = "";
  let crtInner = "";
  /* Order-1/2 damage painted over the tube rather than inside it; see CRT_TOP. */
  let crtTop = "";
  /* What becomes the screen with the tube on; painted before crtTop. */
  let crtScreen = "";

  /* Second pass. Layers whose markup depends on the resolved look attributes —
     the ones that paint their own copies of the source — are re-emitted now
     that #glitchLook exists. The rest reuse what the first pass produced. */
  for (const { layer, out: first } of emissions) {
    const reEmit = layer.crtAware === true || layer.samplesTreated === true
      || layer.readsLook === true;
    const out = reEmit
      ? layer.emit(makeContext(layer.key, { sw, sh, scale, effects, crtOn, layerLook, laneLook, mainFilter, additive, src, srcFull }))
      : first;
    if (out.defs) defs += out.defs;
    if (out.layer) layers += out.layer;
    if (out.crtInner) crtInner += out.crtInner;
    /* Orders 1 and 2 paint INSIDE the tube when the tube is on. CRT does not
       filter what is beneath it — it lays an opaque face and rebuilds the
       picture through the phosphor mask — so anything painted before it is
       simply covered. In the worker that was harmless: those two rows were
       baked into the pixels and the image CRT redrew was already the corrupted
       one. Here they are overlays, so redrawing "the image" threw them away and
       switching the tube on cancelled VHS, Block Corrupt, Halftone, Mirror,
       Data Mosh, Pixel Sort, Edge Glow and Frequency Mod outright.
       Re-parenting is the same trick Melt / Drip already used, and it also
       means they pick up the dots rather than sitting crisply under them. */
    if (out.overlay) {
      if (crtOn && layer.order <= 2) {
        if (TUBE_INNER.includes(layer.key)) crtInner += out.overlay;
        /* Over the tube, each in its own skin, except what must stay bare:
           see CRT_TOP and CRT_FRONT. */
        else if (CRT_SCREEN.includes(layer.key)) crtScreen += `<g filter="url(#crtSkin)">${out.overlay}</g>`;
        else if (layer.additive === true || CRT_FRONT.includes(layer.key)) crtTop += out.overlay;
        else crtTop += `<g filter="url(#crtSkin)">${out.overlay}</g>`;
      } else overlays += out.overlay;
    }
  }

  /* Drop the collected layers into the CRT phosphor render — it appears twice
     in the markup (main pass and bloom pass), so every occurrence is filled. */
  if (overlays.includes(CRT_SLOT)) overlays = overlays.split(CRT_SLOT).join(crtInner);
  if (overlays.includes(CRT_TOP)) overlays = overlays.split(CRT_TOP).join(crtScreen + crtTop);

  /* isolation:isolate — the layers blend with mix-blend-mode, and a blend
     composites against the nearest ISOLATED ancestor, not the nearest element.
     Standalone that is this root either way; injected inline into a page it is
     the PAGE, so every screen/overlay/multiply layer blended with whatever the
     host rendered behind the artwork and each SMIL tick re-composited page
     content. Isolating the root pins every blend to the artwork's own
     backdrop in both contexts. */
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${ix(sw)} ${ix(sh)}" width="${ix(sw)}" height="${ix(sh)}" style="image-rendering:pixelated;isolation:isolate">` +
    `<defs>${defs}</defs>` +
    `<rect width="${ix(sw)}" height="${ix(sh)}" fill="${BACKDROP}"/>${layers}${overlays}` +
    /* Last, and outside every filter and the tube: the flowers grow on the
       damage rather than being part of it. Laid out on the artwork's NATIVE
       frame, because that is the frame the contract plans it on — an editor
       working at 2x must show the same flowers in the same places, not a
       garden re-rolled for a larger canvas. On chain scale is 1 and there is
       no wrapper. */
    bloomAt(opts.bloom, sw, sh, scale) + `</svg>`;
}

function bloomAt(b: BloomState | undefined, sw: number, sh: number, scale: number): string {
  if (!b) return "";
  if (scale === 1) return bloomMarkup(b, sw, sh);
  /* #srcImg is laid out at the working size, so inside the native-frame
     wrapper it is scaled back down to meet the flowers it colours. */
  return `<g transform="scale(${fx(scale, 4)})">` +
    bloomMarkup(b, Math.round(sw / scale), Math.round(sh / scale), "#srcImg", ` transform="scale(${fx(1 / scale, 4)})"`) + `</g>`;
}

function makeContext(
  key: string,
  base: {
    sw: number; sh: number; scale: number; effects: Effects;
    crtOn: boolean; layerLook: string; laneLook: string; mainFilter: string;
    srcFull: string;
    additive: number; src: string;
  },
): LayerContext {
  return {
    ...base,
    ...planContext(base.effects, base.sw, base.sh, base.scale),
    id: (prefix, n) => (n === undefined ? `${key}_${prefix}` : `${key}_${prefix}${n}`),
  };
}

/** The enabled layers in compositing order: `order` first, registry position
 *  breaking ties. Exported because the WebGPU renderer composites the same
 *  stack and must not re-derive the order. */
export function activeLayers(on: (key: string) => boolean): Layer[] {
  return LAYERS
    .filter((l) => on(l.key))
    .map((l, i) => ({ l, i }))
    .sort((a, b) => a.l.order - b.l.order || a.i - b.i)
    .map((x) => x.l);
}

/** The context a layer's plan reads, without any of the markup state. This is
 *  what the WebGPU renderer builds to ask a layer where its geometry falls. */
export function planContext(effects: Effects, sw: number, sh: number, scale = 1): PlanContext {
  const params = (k: string): Readonly<Record<string, ParamValue>> =>
    effects[k]?.params ?? {};
  return {
    sw, sh, scale, effects,
    params,
    n(k, param, fallback = 0) {
      const v = params(k)[param];
      return typeof v === "number" ? v : fallback;
    },
    s(k, param, fallback = "") {
      const v = params(k)[param];
      return typeof v === "string" ? v : fallback;
    },
  };
}

/** Screen-blend falloff: 1 / sqrt(n) of the additive layers that are on.
 *  Shared with the WebGPU renderer, which has to split the same light budget. */
export function additiveShare(count: number): number {
  return count <= 1 ? 1 : 1 / Math.sqrt(count);
}

/** Channel offsets for the base split, in display units. */
export function splitOffsets(effects: Effects, scale = 1): { rx: number; ry: number; bx: number; by: number } {
  const p = effects.rgbShift!.params;
  return {
    rx: chOffset(p.redX as number, scale),
    ry: chOffset(p.redY as number, scale),
    bx: chOffset(p.blueX as number, scale),
    by: chOffset(p.blueY as number, scale),
  };
}

/** Colour slopes for Channel Corruption, R G B. */
export function colourSlopes(effects: Effects): [number, number, number] {
  const p = effects.colorChannel!.params;
  return [boostSlope(p.redBoost as number), boostSlope(p.greenBoost as number), boostSlope(p.blueBoost as number)];
}

/** Lehmer / Park-Miller, the generator the layers use for their own geometry.
 *
 *  Distinct from core/rng: that one decides WHICH effects run and with what
 *  parameters, and is part of the token's identity. This one lays out drips and
 *  bars once those parameters are fixed. Kept as the original wrote it, because
 *  changing it would move every strip in every existing composition. The
 *  products stay under 2^53 so doubles hold them exactly, and Solidity mirrors
 *  it with uint64. */
export function lehmer(seed: number): () => number {
  let s = Math.floor(seed) % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807 + 7) % 2147483647;
    return (s & 0x7fffffff) / 0x7fffffff;
  };
}

export { clamp };
