/** The grid the leaves are grouped on. */
export declare const WIND_COLS = 8;
export declare const WIND_ROWS = 6;
/** The cell of a point (x, y) of a frame vw x vh. */
export declare const windCell: (x: number, y: number, vw: number, vh: number) => number;
/** The classes of a leaf group: its cell's delay and its side's motion. */
export declare const leafWindClass: (cell: number, side: number) => string;
/** Every keyframe starts and ends at rest and every delay is positive, so
 *  until the gust reaches it a group is exactly the still picture: the wind
 *  arrives rather than cutting in. */
export declare function leafWindStyle(w: number): string;
export declare function grassWindStyle(w: number): string;
//# sourceMappingURL=wind.d.ts.map