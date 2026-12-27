import { type Level } from "./severity.js";
import { type Effects } from "./generate.js";
/** First transfer of a band. */
export declare function bandStart(level: Level): number;
/** What an edit leaves on a token: the level it was made at, and every effect
 *  it left on with the level that effect arrived at. An effect the edit kept
 *  keeps its arrival, and with it its look; one it brought in arrives now.
 *  That is a composition like the Slight roll is one (level 0, everything
 *  arrived at 0), so growth and strength need no second set of rules.
 *
 *  `moved` is what the holder did to the parameters: how far each was set from
 *  where the transfer count has it at that moment, a select counted in places
 *  along its options. A distance, not the value, so decay has something to go
 *  on moving: the value is exactly what was set until the next transfer, then
 *  takes the same steps it would have taken anyway, held inside the slider.
 *  A parameter left alone is 0 away and nothing is stored for it. */
export interface Edit {
    readonly level: Level;
    readonly joined: Readonly<Record<string, Level>>;
    readonly moved?: Readonly<Record<string, Readonly<Record<string, number>>>>;
}
/** Parameters as a holder sets them: any slider, anywhere on it. The category
 *  limits which effects and how many, not how far they are turned. Whole
 *  numbers: a slider that starts at a half (dotScreen.dotSize) starts at 1. */
export type EditValues = Readonly<Record<string, Readonly<Record<string, number | string>>>>;
/** Why a choice of effects is refused, or null when it stands. The category
 *  decides both limits: how many (EDIT_CAP) and which, those the workbook ever
 *  gives that level, or what the token already carries. The pair rules
 *  (CONFLICTS and the rest) are the solver's taste, not a limit on a holder. */
export declare function editRefusal(seed: number, transfers: number, keys: readonly string[], prev?: Edit, values?: EditValues): string | null;
/** The token's effects become `keys`, their parameters `values`; one that is
 *  not given stays where the transfer count has it. */
export declare function editToken(seed: number, transfers: number, keys: readonly string[], prev?: Edit, values?: EditValues): Edit;
/** An edit as the contract stores it: bit i for effect i, then two bits of
 *  arrival level per effect from bit 32, then the level at bit 96. Never 0,
 *  because an edit leaves something on; 0 is a token nobody edited. */
export declare function packEdit(e: Edit): bigint;
/** `moved` as the contract stores it beside that word: one int16 for every
 *  parameter of every effect the edit left on, in schema order, as hex; empty
 *  when nothing was moved. */
export declare function packMoved(e: Edit): string;
export declare function unpackEdit(v: bigint, packed?: string): Edit | undefined;
/**
 * The effects a token carries in each band, and the band each one joined in.
 *
 * `sets[l]` is the frame for all of band l. Computed for every level up to
 * `upTo`; a level's set always contains the one before it.
 */
export declare function composition(seed: number, upTo?: Level, edit?: Edit): {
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
export declare function generateProgressive(seed: number, transfers: number, edit?: Edit): Effects;
//# sourceMappingURL=progress.d.ts.map