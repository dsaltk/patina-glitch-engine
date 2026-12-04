import { type Level } from "./severity.js";
import { type Effects } from "./generate.js";
/** First transfer of a band. */
export declare function bandStart(level: Level): number;
/**
 * The effects a token carries in each band, and the band each one joined in.
 *
 * `sets[l]` is the frame for all of band l. Computed for every level up to
 * `upTo`; a level's set always contains the one before it.
 */
export declare function composition(seed: number, upTo?: Level): {
    sets: string[][];
    joined: Record<string, Level>;
};
/**
 * The token's effects after `transfers` transfers.
 *
 * Per ranged parameter, an anchor is placed in each level's range from the
 * effect's character, and the dampers generateLevel applies (soft pairs, the
 * Hard shape damp, pair caps) are applied to the anchor of the level whose
 * frame triggers them. A transfer inside band l then sits between anchor l
 * and anchor l+1 by how far through the band it is. Because the dampers act
 * on anchors rather than on the live value, a newcomer that brings a damper
 * bends the curve of what was already on from the start of the band before,
 * and nothing ever jumps at a boundary.
 */
export declare function generateProgressive(seed: number, transfers: number): Effects;
//# sourceMappingURL=progress.d.ts.map