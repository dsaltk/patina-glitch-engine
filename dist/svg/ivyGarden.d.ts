import { type IvyState } from "./ivy.js";
/** The light-and-depth look's ink weight, percent. */
export declare const INK_K = 65;
/** Image pixels are magnified this much inside a leaf's space, so the whole
 *  leaf lies well inside one of them: one flat colour. */
export declare const ZOOM = 20;
/** Where in the original's 0.1 px speck a blade's middle fell, 8000ths of a
 *  pixel: which of two pixels a leaf on their border takes. */
export declare const SPECK_X = 304;
export declare const SPECK_Y = 400;
/** Stalk widths step by this many units of V. */
export declare const STALK_STEP = 2;
/** More of them than the largest leaf's stalk takes. */
export declare const STALK_CLASSES = 20;
/** The leaf drawings, ready to emit; codegen-sol.mjs writes these into
 *  patina-contracts, so there is one source for both. */
export declare const LEAF_ART: {
    blade: string;
    veins: string;
    base: number;
    half: number;
    tip: number;
    stalk: readonly [number, number, number];
}[];
/** Everything about a leaf that no token changes: outline, rim, clip and the
 *  fade of its second colour, per drawing. A leaf's space is 100 units of the
 *  drawings; the paths are in hundredths of one, hence the .0001. */
export declare const LEAF_DEFS: string;
/** What the wind's map needs of each drawing: the axis a leaf's colour runs
 *  along, and the blade with room to swing. */
export declare const MAP_DEFS: string;
/** The garden a token wears: ivy, `days` old. PatinaBloom.sol, which joins the
 *  parts and writes what is here. */
export declare function ivyGarden(b: IvyState, w: number, h: number, image?: string, imageAttr?: string): string;
//# sourceMappingURL=ivyGarden.d.ts.map