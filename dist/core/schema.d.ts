export type ParamType = "range" | "select";
export interface ParamDef {
    readonly key: string;
    readonly type: ParamType;
    /** Slider bounds. Rolled values are clamped into these. */
    readonly min?: number;
    readonly max?: number;
    readonly step?: number;
    readonly value: number | string;
    /** Allowed values for a select. Presets narrow this further per level. */
    readonly options?: readonly string[];
}
export interface EffectDef {
    readonly key: string;
    readonly params: readonly ParamDef[];
}
export declare const EFFECTS: readonly EffectDef[];
/** Canonical iteration order. Solidity indexes effects by position in this array. */
export declare const EFFECT_KEYS: readonly string[];
export declare const EFFECT_INDEX: Readonly<Record<string, number>>;
export declare function effect(key: string): EffectDef;
export declare function param(effectKey: string, paramKey: string): ParamDef;
//# sourceMappingURL=schema.d.ts.map