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
  severityFor, canBloom, levelName, levelCode, appliesAt,
  LEVEL_NAMES, LEVEL_CODES,
} from "./severity.js";
export type { Level, LevelName } from "./severity.js";

export { generateLevel, generateForToken, rerollForToken, initEffects } from "./generate.js";
export { generateProgressive, composition, bandStart, editToken, editRefusal, packEdit, packMoved, unpackEdit } from "./progress.js";
export type { Edit, EditValues } from "./progress.js";
export { generateChaos, chaosCoverage } from "./chaos.js";
export type { Effects, EffectState, ParamValue } from "./generate.js";

/* UI strings. Their own module, beside the schema rather than in it, so the
   part the contract mirrors carries none of them. */
export { LABELS } from "./labels.js";
export type { EffectLabel, ParamLabel } from "./labels.js";

export * as tables from "./tables.js";
