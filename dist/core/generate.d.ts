import { type Level } from "./severity.js";
import { type Rng } from "./rng.js";
export type ParamValue = number | string;
export interface EffectState {
    enabled: boolean;
    params: Record<string, ParamValue>;
}
export type Effects = Record<string, EffectState>;
/** All effects off, every parameter at its schema default. */
export declare function initEffects(): Effects;
/**
 * Build a preset for one severity level from a seeded generator.
 *
 * Passing the Rng in rather than a seed lets callers verify draw counts and
 * lets the differential harness feed a recorded stream.
 */
export declare function generateLevel(level: Level, rng: Rng): Effects;
/**
 * The token's appearance, derived entirely from what the contract stores.
 *
 * This is the function the Solidity port mirrors. Nothing else is needed to
 * reproduce a token: no history, no off-chain state, no stored parameters.
 */
export declare function generateForToken(seed: number, transfers: number, level: Level): Effects;
//# sourceMappingURL=generate.d.ts.map