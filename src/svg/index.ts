/* SVG rendering. Mirrored in Solidity — no DOM, no canvas, no browser globals.
 *
 * Takes the effects generateLevel produced and turns them into an <svg> string.
 * Everything is declarative: filters describe what should happen to the pixels
 * and the renderer carries it out, which is what lets the same recipe run in a
 * browser and be emitted by a contract.
 */

export { buildSVG, bloomLayer, lookBakes, lehmer } from "./build.js";
export type { BuildOptions, LookBake } from "./build.js";

export { fx, ix, pct, esc, escAttr, rgb, vals, keyTimes, clamp } from "./fmt.js";

export { SRC, CRT_SLOT, BACKDROP } from "./context.js";
export type { Layer, LayerContext, Emission } from "./context.js";

export { LAYERS, BUILTIN, missingLayers, orphanLayers } from "./layers/index.js";

export { planContext } from "./build.js";
export type { PlanContext } from "./context.js";

export {
  bloomMarkup, bloomMarkupLegacy, bloomSVG, planBloom, bloomDay, bloomCount, bloomPct,
  BLOOM_SLOTS, BLOOM_OPEN_DAYS, BLOOM_PAUSE_DAYS, BLOOM_GROWN_DAYS, BLOOM_SALT, BLOOM_TYPES, BLOOM_TONES, BLOOM_DEFS, BLOOM_BLUR, BLOOM_TONE_FILTERS, BLOOM_SHADE, BLOOM_REACH, BLOOM_SETTLE_DAYS, BLOOM_DUSK_DRAIN, BLOOM_DUSK_DARK, bloomDusk, duskMarkup, bloomStage, BLOOM_BUD_DAYS, BLOOM_CUP_DAYS, BLOOM_STAGGER,
  BLOOM_TURN, BLOOM_TURN_DAY, BLOOM_LATE_STEP, BLOOM_SPREAD, BLOOM_EARLY_MAX, BLOOM_LATE_SPREAD, BLOOM_MAX_PCT,
} from "./bloom.js";
export type { BloomState, Flower } from "./bloom.js";
export { formGardenMarkup, formThreshold, formDusk, meadowField } from "./formGarden.js";
export { ivyMarkup } from "./ivy.js";
export { ivyGarden } from "./ivyGarden.js";
export { gardenMarkup } from "./garden.js";
