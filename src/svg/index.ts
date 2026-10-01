/* SVG rendering. Mirrored in Solidity — no DOM, no canvas, no browser globals.
 *
 * Takes the effects generateLevel produced and turns them into an <svg> string.
 * Everything is declarative: filters describe what should happen to the pixels
 * and the renderer carries it out, which is what lets the same recipe run in a
 * browser and be emitted by a contract.
 */

export { buildSVG, lehmer } from "./build.js";
export type { BuildOptions } from "./build.js";

export { fx, ix, pct, esc, escAttr, rgb, vals, keyTimes, clamp } from "./fmt.js";

export { SRC, CRT_SLOT, BACKDROP } from "./context.js";
export type { Layer, LayerContext, Emission } from "./context.js";

export { LAYERS, BUILTIN, missingLayers, orphanLayers } from "./layers/index.js";

export * as plans from "./plans.js";
export { planContext } from "./build.js";
export type { PlanContext } from "./context.js";
