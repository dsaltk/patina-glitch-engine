/* The deterministic core. Everything here has a Solidity twin.
 *
 * Nothing in this directory touches the DOM, canvas, React, or any browser
 * global — it is pure integer arithmetic over the preset tables, so it runs
 * identically in a browser, in Node, and (mirrored) on-chain.
 */

export { EFFECTS, EFFECT_KEYS, EFFECT_INDEX, effect, param } from "./schema.js";
export type { EffectDef, ParamDef, ParamType } from "./schema.js";

export {
  mulberry32, tokenSeed, transferSeed,
  rr, index, pick, roll, floorDiv, roundHalfUp,
} from "./rng.js";
export type { Rng } from "./rng.js";

export {
  severityFor, levelName, levelCode, appliesAt,
  LEVEL_NAMES, LEVEL_CODES,
} from "./severity.js";
export type { Level, LevelName } from "./severity.js";

export { generateLevel, generateForToken, initEffects } from "./generate.js";
export type { Effects, EffectState, ParamValue } from "./generate.js";

export * as tables from "./tables.js";
