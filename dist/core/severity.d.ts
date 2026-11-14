export type Level = 0 | 1 | 2 | 3;
export declare const LEVEL_NAMES: readonly ["slight", "medium", "hard", "extreme"];
export type LevelName = (typeof LEVEL_NAMES)[number];
/** Level codes used by the conflict, companion and pair tables. */
export declare const LEVEL_CODES = "SMHE";
/** Severity band for a transfer count. Zero transfers is still Slight — a
 *  freshly minted token has not decayed, and generateLevel at Slight can
 *  legitimately produce very little. */
export declare function severityFor(transfers: number): Level;
export declare const levelName: (l: Level) => LevelName;
/** The S/M/H/E code for a level, as used in `levels` strings. */
export declare const levelCode: (l: Level) => string;
/** Does a `levels` string apply at this level?
 *
 *  Plain substring test: codegen already expanded any authored "X" to "SMHE",
 *  so there is no wildcard to handle here or in the Solidity port. */
export declare function appliesAt(levels: string, level: Level): boolean;
/** May this token's owner switch Bloom on? Only once it has run out of
 *  categories: Extreme, i.e. past the last band (51+ transfers). The
 *  contract asks the same question of the same table. */
export declare function canBloom(transfers: number): boolean;
//# sourceMappingURL=severity.d.ts.map