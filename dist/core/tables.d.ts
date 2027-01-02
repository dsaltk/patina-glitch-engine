export type Level = 0 | 1 | 2 | 3;
export type LevelRange = readonly [number, number] | null;
/** Chance (0-100) that each effect switches on, per level. */
export declare const CHANCE: Readonly<Record<string, readonly number[]>>;
/** Value range per parameter, per level. null = keep the schema default. */
export declare const RANGES: Readonly<Record<string, Readonly<Record<string, readonly LevelRange[]>>>>;
/** Allowed dropdown values per level. Repeats are weights, not accidents. */
export declare const OPTIONS: Readonly<Record<string, Readonly<Record<string, readonly (readonly string[])[]>>>>;
/** Who survives when a blocked pair both roll on — lowest number wins. */
export declare const PRIORITY: Readonly<Record<string, number>>;
/** Pairs that must not appear together, at the levels listed. Codegen expands
 *  an authored "X" to "SMHE", so every level string here is explicit. */
export declare const CONFLICTS: readonly (readonly [string, string, string])[];
/** Levels at which an effect, once on, takes the whole preset for itself. */
export declare const SOLO: Readonly<Record<string, string>>;
/** Effects that destroy the subject's shape rather than just treating it. */
export declare const BREAKS_SHAPE: readonly string[];
/** Effects that must not be the only shape-breaker on, at the levels listed. */
export declare const WANTS_COMPANY: Readonly<Record<string, string>>;
/** Effects that must be the ONLY shape-breaker on, at the levels listed. */
export declare const ONLY_BREAKER: Readonly<Record<string, string>>;
/** When one of these is on, every effect not on its list is switched off. */
export declare const COMPANIONS: readonly {
    key: string;
    levels: string;
    allow: readonly string[];
}[];
/** Pairs allowed to share a frame provided both run gentler. */
export declare const SOFT_PAIRS: readonly {
    a: string;
    b: string;
    levels: string;
    intensity: number;
}[];
/** Hold one parameter to a window when two effects land together. */
export declare const PAIR_CAPS: readonly {
    a: string;
    b: string;
    levels: string;
    key: string;
    param: string;
    min?: number;
    max: number;
}[];
/** Most effects allowed on at once, per level. 0 = no cap. */
export declare const CAP: readonly number[];
/** How many shape-breakers may run at once, per level. 0 = no cap. */
export declare const SHAPE_CAP: readonly number[];
/** Fewest shape-breakers a level must show. 0 = none forced. */
export declare const SHAPE_MIN: readonly number[];
/** With the shape quota full, how far up their ranges breakers may go (%). */
export declare const SHAPE_DAMP: readonly number[];
/** Upper bound of each severity band by transfer count; the last band is open. */
export declare const SEVERITY_BANDS: readonly number[];
/** New effects joining at the start of each band, [fewest, most] per level. */
export declare const GROWTH_MIN: readonly number[];
export declare const GROWTH_MAX: readonly number[];
/** What an effect would paint over if it joined at Extreme: without CRT Static
 *  on, and with it. */
export declare const COVERS: Readonly<Record<string, readonly [readonly string[], readonly string[]]>>;
/** Transfers into Extreme at which every value reaches its intense end. */
export declare const EXTREME_SPAN = 50;
/** Most effects a token may hold once edited, per level. */
export declare const EDIT_CAP: readonly number[];
/** Edit rights one burned token gives. */
export declare const EDITS_PER_BURN = 3;
export declare const SOLO_ORDER: readonly string[];
export declare const ONLY_BREAKER_ORDER: readonly string[];
export declare const COMPANION_ORDER: readonly number[];
//# sourceMappingURL=tables.d.ts.map