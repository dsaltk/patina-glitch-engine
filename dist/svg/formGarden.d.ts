export interface FormGardenState {
    readonly seed: number;
    readonly days: number;
    readonly sleep?: number;
}
/** What a cell's score must reach, in thousandths, by age. */
export declare function formThreshold(days: number): number;
/** The dusk's opacity, as the saturation rect carries it ("" when none).
 *  For a viewer that draws the garden apart from the glitch and lays the
 *  dusk between them itself. */
export declare function formDusk(days: number): string;
export declare function formGardenMarkup(b: FormGardenState, w: number, h: number, image?: string, imageAttr?: string, dusk?: boolean): string;
/** The meadow's score field alone, held per cell, as grey: for tuning. Not
 *  part of any token. Also returns the cells, to sample. */
export declare function meadowField(w: number, h: number, seed: number): {
    filter: string;
    cb: number;
    fw: number;
    FH: number;
    rows: number;
};
//# sourceMappingURL=formGarden.d.ts.map