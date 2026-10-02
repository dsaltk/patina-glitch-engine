/** Floats per seed block, padded to a multiple of 4. */
export declare const TURB_FLOATS = 4628;
export declare function turbulenceTable(seed: number): Float32Array;
/** Collects the seeds a composition uses and hands out their table slots. */
export declare class NoiseBank {
    private readonly seeds;
    slot(seed: number): number;
    tables(): Float32Array<ArrayBuffer>;
}
//# sourceMappingURL=turbulence.d.ts.map