/** The grid the leaves are grouped on (ivy.ts, the patterns). */
export declare const WIND_COLS = 8;
export declare const WIND_ROWS = 6;
/** The cell of a point (x, y) of a frame vw x vh. */
export declare const windCell: (x: number, y: number, vw: number, vh: number) => number;
export interface LeafMaps {
    defs: string;
    body: [string, string];
}
/** The two maps, built leaf by leaf in the order the leaves are painted. */
export declare function leafMaps(): {
    /** A leaf: its cell, drawing, transform, heading, where it stands
     *  across the frame, its tip's reach (units of V), where on its axis
     *  the blade begins and ends, and two draws. */
    add(cell: number, v: number, tf: string, a: number, x: number, reach: number, base: number, tip: number, r1: number, r2: number): void;
    done(): LeafMaps;
};
/** Frame pixels the ivy is drawn past the frame's edge: what the strongest
 *  gust can pull in. */
export declare const windMargin: (w: number) => number;
/** The sheets of the raster lie this far apart, one beneath the other: the
 *  stems, on the frame itself; the leaves; and the leaves' two maps. Leaves
 *  and stems are apart because a leaf swinging across a stem drew the stem
 *  along with it and kinked it. */
export declare const sheetDrop: (w: number, h: number) => number;
/** What finishes a map (0: the air as it is, 1: as it was), once, in its
 *  raster: the leaves' edges softened, because where one leaf's map met the
 *  next cut sharp the leaf beneath broke there in a gust; and the branches'
 *  noise laid over, so a leaf goes where its stem goes. */
export declare function mapFilter(id: string, w: number, h: number, seed: number, late: 0 | 1): string;
/** The wind. The leaves' maps are brought up over the frame, each turned up
 *  or down by the air of its moment, and added; the leaves are displaced by
 *  the sum, and the stems by the branches' noise alone, mixed the same way.
 *  Everything is displaced once: three displacements in a row did the same,
 *  and as each samples the nearest device pixel the edges came out ragged. */
export declare function windFilter(id: string, w: number, h: number, seed: number): string;
export declare function grassWindStyle(w: number): string;
//# sourceMappingURL=wind.d.ts.map