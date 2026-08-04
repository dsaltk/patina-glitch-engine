export interface ParamLabel {
    readonly label: string;
    readonly options?: Readonly<Record<string, string>>;
}
export interface EffectLabel {
    readonly label: string;
    readonly [param: string]: string | ParamLabel | undefined;
}
export declare const LABELS: Readonly<Record<string, EffectLabel>>;
//# sourceMappingURL=labels.d.ts.map