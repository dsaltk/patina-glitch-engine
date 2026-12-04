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
 * A token now decays progressively (see progress.ts): it keeps its effects,
 * each transfer pushes them a little further, and new ones join only when the
 * count crosses into a new band. Nothing else is needed to reproduce a token:
 * no history, no off-chain state, no stored parameters.
 *
 * `level` is accepted for the callers that already pass severityFor(transfers)
 * and is otherwise unused: the band follows from the count.
 *
 * NOT YET MIRRORED. patina-contracts still renders a token the old way, one
 * generateLevel re-roll per transfer — rerollForToken below — so the chain
 * and this function disagree until the contracts are brought across.
 */
export declare function generateForToken(seed: number, transfers: number, level?: Level): Effects;
/** The previous model: every transfer re-rolls the whole composition inside
 *  its band. What the contract still does. */
export declare function rerollForToken(seed: number, transfers: number, level: Level): Effects;
//# sourceMappingURL=generate.d.ts.map