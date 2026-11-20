/* @dsaltk/patina-glitch
 *
 * A deterministic SVG glitch engine. Given a token's seed and how many times it
 * has changed hands, it produces the artwork — and produces the same artwork in
 * TypeScript here and in Solidity on-chain.
 *
 * Subpath entries keep the on-chain bundle honest:
 *   ./core   preset solver and PRNG   — mirrored in Solidity, no DOM
 *   ./svg    filter graph to SVG      — mirrored in Solidity, no DOM
 *   ./raster the pixel engine         — build-time and web only
 *   ./react  hooks and components     — web only
 *   ./gpu    WebGPU renderer of the same composition, for animation_url (web only)
 *   ./animation mount(): GPU when available, the SVG otherwise (web only)
 */

export * from "./core/index.js";
export { buildSVG, LAYERS, missingLayers, orphanLayers } from "./svg/index.js";
export type { BuildOptions, Layer, LayerContext, Emission } from "./svg/index.js";
export {
  bloomMarkup, bloomSVG, planBloom, bloomDay, bloomCount, bloomPct,
  BLOOM_SLOTS, BLOOM_OPEN_DAYS, BLOOM_PAUSE_DAYS,
} from "./svg/index.js";
export type { BloomState, Flower } from "./svg/index.js";
/* Strobe's frame, for anything that samples the SVG over time (the tool's GIF
   export): a sampler slower than one frame per slot lands mostly on black. */
export { SLOT_MS as STROBE_SLOT_MS } from "./svg/layers/strobe.js";
