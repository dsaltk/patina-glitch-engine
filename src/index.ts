/* @dsaltk/patina-glitch
 *
 * A deterministic SVG glitch engine. Given a token's seed and how many times it
 * has changed hands, it produces the artwork — and produces the same artwork in
 * TypeScript here and in Solidity on-chain.
 *
 * Subpath entries:
 *   ./core   preset solver and PRNG   — mirrored in Solidity, no DOM
 *   ./svg    filter graph to SVG      — mirrored in Solidity, no DOM
 */

export * from "./core/index.js";
export { buildSVG, bloomLayer, lookBakes, LAYERS, missingLayers, orphanLayers } from "./svg/index.js";
export type { BuildOptions, LookBake, Layer, LayerContext, Emission } from "./svg/index.js";
export {
  bloomMarkup, bloomMarkupLegacy, bloomSVG, planBloom, bloomDay, bloomCount, bloomPct,
  BLOOM_SLOTS, BLOOM_OPEN_DAYS, BLOOM_PAUSE_DAYS, BLOOM_GROWN_DAYS, formGardenMarkup, formThreshold, gardenMarkup,
} from "./svg/index.js";
export type { BloomState, Flower } from "./svg/index.js";
/* Strobe's frame, for anything that samples the SVG over time (the tool's GIF
   export): a sampler slower than one frame per slot lands mostly on black. */
export { SLOT_MS as STROBE_SLOT_MS } from "./svg/layers/strobe.js";
