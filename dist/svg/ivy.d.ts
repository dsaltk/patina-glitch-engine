import { type IvyProto } from "./ivyProto.js";
/** `proto` switches on the Moments prototypes (ivyProto.ts); absent, the
 *  ivy is exactly what it was. */
export interface IvyState {
    readonly seed: number;
    readonly days: number;
    readonly sleep?: number;
    readonly proto?: IvyProto;
}
export declare const cos: (d: number) => number;
export declare const PRIMARY = 9;
export declare const BRANCHES = 3;
export declare const TWIGS = 2;
export declare const SEG = 110;
export declare const MAX_SEG: number[];
/** The garden is grown: three years, and it stays as it stands (28 Dec, the
 *  owner's number). Left alone it filled in until about day 1,400, slower and
 *  slower, for a plant that looked the same and took longer to draw. */
export declare const GROWN_DAYS = 1095;
/** A leaf this large full grown, units of V per 100 of the drawings', carries
 *  a second colour of the picture; a smaller one is flat. That is the largest
 *  quarter. Each colour is a copy of the whole picture to the browser, and its
 *  time to open them grows faster than their number: two for every leaf was
 *  1.8 s of a grown garden's opening, this is 1.0, and at any size a leaf is
 *  looked at the two are hard to tell apart (28 Dec). */
export declare const TWO_TONE = 400;
/** Segments per hundred days, at the slowest and the spread above it. */
export declare const RATE = 22;
export declare const RATE_SPREAD = 16;
/** Curvature: change per segment and bound, degrees. */
export declare const CURV_STEP = 2;
export declare const CURV_MAX = 7;
/** Within EDGE units of the frame's edge a vine turns back, up to TURN
 *  degrees a segment; in the lower CLIMB_ZONE% of the frame it turns toward
 *  straight up by 1/CLIMB of the difference, so the ivy rises off the
 *  ground and then wanders: pulled up everywhere, every vine ended piled
 *  along the top edge (13 Dec). */
export declare const EDGE = 380;
export declare const TURN = 22;
export declare const CLIMB = 16;
export declare const CLIMB_ZONE = 55;
/** A primary is born in its first PRIMARY_DAYS, so the first sprigs show
 *  within a month; a branch BRANCH_DELAY..+BRANCH_SPREAD days after its
 *  parent's tip passes its node, so the cover keeps thickening for years
 *  (first tuning reached its full cover by day 800 and then stood still). */
export declare const PRIMARY_DAYS = 20;
export declare const BRANCH_DELAY = 40;
export declare const BRANCH_SPREAD = 420;
/** The vine's width in units (~6 px on the working frame for a primary;
 *  it was ~3.2 until 14 Dec, thickened on request until 7 was too thick),
 *  narrowing by VINE_TAPER a level; its end curls through CURL segments
 *  starting CURL_LEN% of a segment long and CURL_SHRINK% shorter each,
 *  turning CURL_TURN degrees and CURL_TIGHTEN more each. */
export declare const VINE_W = 66;
/** How far outside the frame a primary starts, units of V (~25 px). */
export declare const ROOT_OUT = 280;
export declare const VINE_TAPER = 12;
/** Curly leafless shoots off the stems, between the leaves (14 Dec: "add
 *  more curly stems without leafs in between"): at an odd node — the
 *  leaves sit on even ones — TENDRIL_CHANCE% of the time. Each is
 *  TENDRIL_MIN + up to TENDRIL_SPREAD short segments, the first long and
 *  each shorter, bending gently and then curling harder and harder into a
 *  spiral; it uncoils to full length over TENDRIL_DAYS after the vine's
 *  tip passes. Width and ink in units of V. */
export declare const TENDRIL_CHANCE = 30;
export declare const TENDRIL_MIN = 10;
export declare const TENDRIL_SPREAD = 4;
export declare const TENDRIL_DAYS = 30;
export declare const TENDRIL_W = 20;
export declare const TENDRIL_INK = 6;
/** Light and depth: the shadow's room round a cell, in units of V
 *  (~10 px), and how far the deepest leaves sank, in percent, toward
 *  DEPTH_TONE — only under `IvyProto.leaf` 0 now. Both the cast shadow and
 *  the depth are a deep green, never black (14 Dec: "dont use black as
 *  shadow use dark green"): the ink is already near-black and a black
 *  shade turned the mass to soot.
 *
 *  15 Dec, "the leaves look muddy and dirty": the green depth wash turned
 *  pink, blue and grey leaves brown, and a wide 70% shadow smudged the
 *  gaps. The clean leaves have no wash and a short, crisp shadow at 50%.
 *  Two versions that also lifted dark leaves into a deep green (a green
 *  screened inside each leaf; then that with depth as darker, richer
 *  colour) were set aside: "others lose the blacks and that's why they
 *  look flat". The near-black leaves are what give the mass its depth. */
export declare const SHADE_PAD = 140;
export declare const SHADOW_TONE = "#0f4424";
export declare const CURL = 12;
export declare const CURL_LEN = 120;
export declare const CURL_SHRINK = 9;
export declare const CURL_TURN = 16;
export declare const CURL_TIGHTEN = 6;
/** Leaf drawings, and the size of a full leaf in units of V (~24 px across
 *  the working frame's 719). Leaves are drawn at REF and scaled. */
export declare const LEAF_VARS = 6;
export declare const REF = 100;
export declare const LEAF = 430;
/** A leaf's size in percent of LEAF, from its size draw (70-129). The
 *  lowest 18 draws give the small leaves, 38-72%; the rest run from 72 to
 *  130%. They were 70-129% evenly, and every leaf read as one size (15
 *  Dec: "more variety ... make some smaller ones"). Reshaped, not redrawn,
 *  so no leaf moves and none changes kind. */
export declare const leafSize: (sz: number) => number;
/** Days a leaf takes to open after the tip passes its node. */
export declare const LEAF_DAYS = 24;
/** The ink of the whole drawing — the leaves' outline, rim and veins and
 *  the stems' outline: a very dark green. Near-black read as too heavy
 *  beside the greens (14 Dec: "very dark green instead of black"). */
export declare const INK = "#0f2618";
/** The stems' ink, units of V: a line `STEM_INK` wide each side, and a
 *  second copy dropped by STEM_DROP, so the stems carry the leaves'
 *  thick-and-thin line. Until 14 Dec the stems' outline was a toned copy
 *  of the picture and on most pieces did not show: stems without a line
 *  next to leaves with one read as two different drawings. */
export declare const STEM_INK = 9;
export declare const STEM_DROP: number[];
/** The same line round a leaf's stalk, in the leaf's units at REF. */
export declare const STALK_INK = 160;
/** The rim drawn round every leaf, hundredths of a unit at REF. Both it
 *  and the outline are 55% of what they were (14 Dec: thinned three times,
 *  each time asked for a little less). */
export declare const RIM = 275;
/** The room round a leaf in the wind's maps, in the leaf's units at REF
 *  (both sides together): what its tip swings through. */
export declare const WIND_PAD = 56;
/** Outline weights by drawing, hundredths of a unit at REF: the drop
 *  that makes the line thick on one side and thin on the other. */
export declare const OUT_W: number[];
interface Leaf {
    blade: string;
    veins: string;
    stalk: string;
    base: number;
    half: number;
    tip: number;
}
export interface Vine {
    pts: number[];
    hd: number[];
    born: number;
    rate: number;
    level: number;
    curl: number;
}
/** Segments a vine has put on by `days`, and the same in hundredths. */
export declare const grown100: (vn: Vine, days: number) => number;
export declare const grown: (vn: Vine, days: number) => number;
/** The point `t` hundredths of the way from a to b. */
export declare const mix: (a: number, b: number, t: number) => number;
/** The day a vine's tip reaches segment `k`. */
export declare const reach: (vn: Pick<Vine, "born" | "rate">, k: number) => number;
/** The vines' colour: yellowish green (13 Dec), not the picture's — but
 *  lit by it. The original's neighbourhood luminance, blurred, runs the
 *  green from a dark olive in its shadows to a bright yellow-green in its
 *  highlights, so the stems still darken and brighten with what they climb
 *  over. */
export declare function vineTone(id: string, w: number, h: number, lift?: number, kind?: number): string;
/** Which stems are greener: thousandths of a chance by level. The old
 *  wood (primaries) keeps the yellow-green; branches and twigs more often
 *  take one of the greens, as young ivy stems do (14 Dec: "keep this
 *  color but some of them can be more green"). Chosen from the vine's
 *  index, not a draw, so nothing else moves. */
export declare const GREENER: number[];
/** The drawings, for the leaf sheet script. */
export declare const IVY_LEAVES: readonly Leaf[];
/** Every vine of a garden, walked to its full length whatever its age. */
export declare function plantVines(seed: number, VH: number): Vine[];
export declare function ivyMarkup(b: IvyState, w: number, h: number, image?: string, imageAttr?: string): string;
export {};
//# sourceMappingURL=ivy.d.ts.map