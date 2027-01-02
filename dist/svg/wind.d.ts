/** The grid the leaves are grouped on (ivy.ts, the patterns). */
export declare const WIND_COLS = 8;
export declare const WIND_ROWS = 6;
/** The cell of a point (x, y) of a frame vw x vh. */
export declare const windCell: (x: number, y: number, vw: number, vh: number) => number;
export declare const CYCLE = 4000;
export declare const STEP = 25;
/** The stir that never stops: [turns a cycle, thousandths, start degree].
 *  Whole turns, so the loop closes; numbers that share nothing, so it does
 *  not beat like a clock. */
export declare const STIR: number[][];
/** The breezes: [starts, peaks, dies] in hundredths of a second, and how
 *  strong in percent. Quick to rise and slow to let go. */
export declare const BREEZES: number[][];
/** What a full breeze does, in thousandths: pushes everything downwind,
 *  and shakes it as it does, [turns a cycle, thousandths]. */
export declare const PUSH = 520;
export declare const SHAKE: number[][];
/** How long the air takes to cross the frame, hundredths of a second: the
 *  right hand side answers this much later. */
export declare const LAG = 110;
export declare const JITTER = 32;
/** The leaf's own strength, percent: least, and the spread above it. */
export declare const GIVE = 65;
export declare const GIVE_SPREAD = 71;
/** Colours in the map: LEVELS steps of strength, BEATS of p, each BEAT
 *  degrees, in directions DIR degrees apart; and the tip's reach, units of V,
 *  at the last step of strength. */
export declare const LEVELS = 5;
export declare const BEATS = 5;
export declare const BEAT = 27;
export declare const DIR = 15;
export declare const FULL = 700;
/** How far the last step moves a tip when the air stands at 1000, in
 *  thousandths of the frame's width; and how far a map's full black or
 *  white would, which leaves room for the branches. */
export declare const LEAF_GO = 32;
export declare const RANGE = 42;
/** Which way a leaf goes is downwind, whichever way it points; one that
 *  points along the wind has little to catch it and goes this much, %. */
export declare const EDGE_ON = 45;
/** How a leaf goes: the direction, the step of strength and the beat, from
 *  its heading, where it stands across the frame, its tip's reach (units of
 *  V) and two draws. */
export declare function leafSway(a: number, x: number, reach: number, r1: number, r2: number): {
    dir: number;
    lv: number;
    beat: number;
};
/** The colour of its tip. The filter samples from where the map says, so what
 *  is meant to go right is painted as left. */
export declare function swayColour(dir: number, lv: number, beat: number): string;
export interface LeafMaps {
    defs: string;
    body: string;
}
/** The map, built leaf by leaf in the order the leaves are painted (ivy.ts;
 *  a token's is in ivyGarden.ts). */
export declare function leafMaps(): {
    /** A leaf: its cell, drawing, transform, and what `leafSway` takes; base
     *  and tip are where on its axis the blade begins and ends. */
    add(cell: number, v: number, tf: string, a: number, x: number, reach: number, base: number, tip: number, r1: number, r2: number): void;
    done(): LeafMaps;
};
/** Waves of the noise across the frame's width: each some six leaves long,
 *  so a leaf leans as one passes and keeps its shape. A second octave, two
 *  leaves long, stretched and squeezed them (26 Dec: "dont stretch the
 *  leafs"). */
export declare const WAVES = 3;
/** The noise's strength in the maps, percent; it spans about half its range
 *  to begin with. Up and down moves LIFT percent of across. */
export declare const BOUGH = 34;
export declare const LIFT = 60;
/** The last blur, tenths of a pixel at 719 wide, in tenths. */
export declare const SOFT = 28;
/** And all of it sways together, this far, thousandths of the width: with
 *  the noise alone two branches were as often against each other as not (27
 *  Dec: "dont make them move identically but make them move similar"). */
export declare const DRAG = 3;
/** Frame pixels the ivy is drawn past the frame's edge: what the strongest
 *  gust can pull in. */
export declare const windMargin: (w: number) => number;
/** The sheets of the raster lie this far apart, one beneath the other: the
 *  stems, on the frame itself; the leaves; and the leaves' map. Leaves
 *  and stems are apart because a leaf swinging across a stem drew the stem
 *  along with it and kinked it. */
export declare const sheetDrop: (w: number, h: number) => number;
/** What finishes the map, once, in its raster: the leaves' edges softened,
 *  because where one leaf's map met the next cut sharp the leaf beneath broke
 *  there in a gust; and the branches' noise laid over, so a leaf goes where
 *  its stem goes. */
export declare function mapFilter(id: string, w: number, h: number, seed: number): string;
/** The wind. The leaves' map is brought up over the frame, its channels turned
 *  up or down by the air of their moment and added; the leaves are displaced
 *  by the sum, and the stems by the branches' noise alone, mixed the same way.
 *  Everything is displaced once: three displacements in a row did the same,
 *  and as each samples the nearest device pixel the edges came out ragged. */
export declare function windFilter(id: string, w: number, h: number, seed: number): string;
export declare function grassWindStyle(w: number): string;
//# sourceMappingURL=wind.d.ts.map