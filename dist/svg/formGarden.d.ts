export interface FormGardenState {
    readonly seed: number;
    readonly days: number;
    readonly sleep?: number;
}
/** The flowers' colour is the original's own, at the flower's place: its
 *  neighbourhood colour a little saturated (x1.7) and only lightly lifted
 *  (gamma .7, floor .06), so a blue robe grows blue flowers and a dark
 *  corner dark ones. The first garden's VIVID / PALE lifts (gamma .42 /
 *  .35 with a .16 / .35 floor) bleached most pieces to near-white pastel:
 *  13 Dec, "they should get the colour of the original artwork". The
 *  florets of open flowers are the one lifted tone, so a head still has a
 *  light heart. */
export declare const TRUE_TONE: number[];
export declare const FLORET_TONE: number[];
/** The outline: the original's colour at that place taken down to a
 *  quarter of its light (amplitude .25 — a gamma alone leaves a pure
 *  magenta as bright as it was), so the edge is a deep shade of the flower
 *  rather than flat ink. It is OUT_W drawing units wider than the plant on
 *  every side by the drawing's weight in OUT_W, under a pixel round most
 *  plants on the working frame and about two on the heavy side of the
 *  largest. */
export declare const OUTLINE_TONE: number[];
/** What a cell's score must reach, in thousandths, by age. */
export declare function formThreshold(days: number): number;
export declare const PHASES = 3;
export declare function swayAnim(p: number, amp: number, fx: number, fy: number, slow: number): string;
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