export interface BloomState {
    /** The token seed (tokenSeed(id)), NOT the transfer seed: the garden
     *  belongs to the piece and must survive the transfers that move the
     *  glitch beneath it. */
    readonly seed: number;
    /** Whole days of growth the garden has, what transfers took already off it. */
    readonly days: number;
}
export declare const BLOOM_SETTLE_DAYS = 60;
/** Percent of the frame's saturation drained, and of its light, once settled. */
export declare const BLOOM_DUSK_DRAIN = 55;
export declare const BLOOM_DUSK_DARK = 32;
/** The dusk on a garden `days` old, as percentages of the frame's colour
 *  drained and light taken. */
export declare function bloomDusk(days: number): {
    drain: number;
    dark: number;
};
/** The dusk as SVG: two full-frame rects to lay over everything beneath the
 *  garden. Empty on day 0. */
export declare function duskMarkup(days: number, w: number, h: number): string;
/** Most flowers a garden ever holds. The last slot opens on day 1,253;
 *  after that the garden only thickens, through each flower's own growth. */
export declare const BLOOM_SLOTS = 600;
/** The slot where the garden stops slowing down and starts self-seeding:
 *  slot 472 opens on day 999, and from then on one opens every
 *  BLOOM_LATE_STEP days. */
export declare const BLOOM_TURN = 472;
export declare const BLOOM_TURN_DAY = 999;
export declare const BLOOM_LATE_STEP = 2;
/** Growth after opening, in two phases. First a quick spread: one more
 *  full size every BLOOM_SPREAD days, up to BLOOM_EARLY_MAX percent (reached
 *  a month after opening). Then a slow one: one percent every
 *  BLOOM_LATE_SPREAD days, up to BLOOM_MAX_PCT (after ~6 years).
 *
 *  The split is what lets the first months fill in visibly week by week —
 *  2% of the frame at day 30, 5% at 60, 7% at 90 — while the takeover still
 *  waits: 40% at day 1,000, half the frame only after it. One fast phase
 *  ran away in the first year; one capped phase levelled off around 40% and
 *  never took over. */
export declare const BLOOM_SPREAD = 50;
export declare const BLOOM_EARLY_MAX = 160;
export declare const BLOOM_LATE_SPREAD = 10;
export declare const BLOOM_MAX_PCT = 400;
/** How far back a sprout may look for its parent, in flowers. */
export declare const BLOOM_REACH = 24;
/** Days a new flower takes to open from a bud to its full size. Two weeks:
 *  at three, a garden's first month was mostly half-open buds. */
export declare const BLOOM_OPEN_DAYS = 14;
/** Days of growth a transfer takes off a garden, down to none. Counted from
 *  what stands, so a grown one falls from three years however long it has been
 *  grown. Until 28 Dec 2026 a transfer froze the garden for thirty days
 *  instead and took nothing. Applied by the contract; exported so the apps can
 *  say it without restating it. */
export declare const BLOOM_LOSS_DAYS = 30;
/** Days of growing after which the garden is as it stays: three years. */
export { GROWN_DAYS as BLOOM_GROWN_DAYS } from "./ivy.js";
/** Seed salt: the garden's stream must not be the glitch stream at any
 *  transfer count, so it is folded in before transferSeed avalanches. */
export declare const BLOOM_SALT = 2654449920;
/** Out of BLOOM_TYPES' 16 entries a quarter are leaves, which give the
 *  flowers ground to stand on; repeats are weights. */
export declare const BLOOM_TYPES: readonly number[];
/** Which tone of the original a flower's petals take, by draw; repeats are
 *  weights. 0 pale, 1 bloom, 2 vivid — see BLOOM_TONE_FILTERS. Mostly the
 *  softer two: against an Extreme frame a garden of loud colour reads as one
 *  more glitch layer rather than as something growing. */
export declare const BLOOM_TONES: readonly number[];
/** Blur radius as permille of the width: ~11 units on the 360-wide frame.
 *  Wide enough that a flower over a black shadow picks up the colour around
 *  the shadow instead of greying out (at 6 the darker pieces grew dead grey
 *  gardens), narrow enough that flowers over different parts of the picture
 *  still differ. */
export declare const BLOOM_BLUR = 30;
/** Per tone: saturate amount (x100), then a linear lift per channel as
 *  slope and intercept (x100). out = c * slope + intercept. */
export declare const BLOOM_TONE_FILTERS: readonly (readonly [number, number, number])[];
export declare const BLOOM_SHADE = 3;
export declare const BLOOM_DEFS: string;
/** Flowers start their opening up to 2.4 s apart, in BLOOM_STAGGER steps of
 *  0.8 s, so neighbours open a beat after one another instead of all at
 *  once. The delay shifts a flower's WHOLE timeline — bud, cup and flower
 *  together — and until it comes the flower holds its starting state (an
 *  empty patch where its bud will be), so the order is always kept and the
 *  finished flower never shows early. Four steps because the fanning cups
 *  are shared drawings: one copy of each per step (flof0-3, flog0-3). */
export declare const BLOOM_STAGGER = 4;
/** The day slot `i` opens on. Quadratic: two or three flowers a day at the
 *  start, easing to one every 3.8 days by day 1,000, where the late linear
 *  stretch takes over. Together with `bloomPct` this is tuned to the share
 *  of the frame covered — 2% / 5% / 7% / 9% / 17% at days 30 / 60 / 90 /
 *  120 / 300 — so change both together and measure with
 *  scripts/bloom-sheet.mjs.
 *
 *  Four earlier curves were too slow, each by the owner's eye: nine barely
 *  visible buds on day 30; a garden that slowed so days 300-450 looked alike;
 *  then 1-5-10% at days 30-120-300, which still read as slow week to week.
 *  The frame must still take years to be taken over.
 *
 *  All operands are non-negative, so floor and Solidity's `/` agree. */
export declare function bloomDay(i: number): number;
/** How many slots have opened by `days`. */
export declare function bloomCount(days: number): number;
/** A flower's size as a percentage of its own full size, by age in days.
 *  A bud at 45% (30% was a speck nobody could find in the first month),
 *  open at 100% after BLOOM_OPEN_DAYS, then a slow spread of
 *  one more full size every 700 days up to three — the old flowers become
 *  shrubs, which is what lets the garden finally cover the frame. */
export declare function bloomPct(age: number): number;
/** One flower, as a plan: everything decided, nothing formatted. */
export interface Flower {
    readonly i: number;
    readonly x: number;
    readonly y: number;
    readonly type: number;
    /** Petal tone, 0-2 (BLOOM_TONES). Leaves ignore it: they are all shade. */
    readonly tone: number;
    /** Degrees, 0-359 (a tulip leans 340-380, i.e. ±20). */
    readonly rot: number;
    /** Instance scale x100 against the radius-10 drawing. */
    readonly scale: number;
    /** Days since it opened. */
    readonly age: number;
}
/**
 * Where every flower is, for a garden `days` old on a `w` x `h` artwork.
 *
 * Every slot takes exactly eleven draws whatever it ends up being, and the
 * loop only ever STOPS earlier for a younger garden — so flower 40 is the
 * same flower on day 200 and on day 2,000, and the garden grows rather than
 * re-rolling. Do not make a draw conditional.
 *
 * Placement: each flower is either a new colony (16%, and always the first)
 * or a sprout beside one of the last BLOOM_REACH flowers. Colonies favour the bottom of the
 * frame (the larger of two uniform draws), and sprouts drift upward (dy in
 * [-d, d/2]), so the garden starts along the ground and climbs.
 */
export declare function planBloom(seed: number, days: number, w: number, h: number): Flower[];
export declare const BLOOM_BUD_DAYS = 5;
export declare const BLOOM_CUP_DAYS = 10;
/** A stage, as the bloom-sheet and tests see it. */
export declare function bloomStage(f: Flower): "bud" | "cup" | "open";
/**
 * The garden's markup: a group to place after everything else in the SVG.
 * Painted last and outside every filter, so the flowers stay crisp over the
 * damage — they are not part of the corruption, they are growing on it.
 *
 * `image` is a reference to the ORIGINAL artwork (`#srcImg` inside the
 * token's own SVG). `imageAttr` is extra markup for that reference, for a
 * garden drawn inside a scaled frame.
 *
 * Each flower is written once, into one of four groups (three petal tones and
 * the leaves), and the groups are instanced: once per mask, once for the ink.
 */
/** The garden a token shows: the fourth version, ivy that creeps in from
 *  the frame's edges and covers the picture over the years, flowering now
 *  and then (ivy.ts, written out by ivyGarden.ts, mirrored by PatinaBloom.sol). The third, the dandelion meadow (formGarden.ts,
 *  `formGardenMarkup`), the second (garden.ts, `gardenMarkup`) and the first
 *  (`bloomMarkupLegacy` below) are kept for comparison. The ivy greys nothing, so `dusk` has nothing to do. */
export declare function bloomMarkup(b: BloomState, w: number, h: number, image?: string, imageAttr?: string, dusk?: boolean): string;
/** The first garden: flowers cut from the picture. Not what a token shows. */
export declare function bloomMarkupLegacy(b: BloomState & {
    readonly sleep?: number;
}, w: number, h: number, image?: string, imageAttr?: string, dusk?: boolean): string;
/** The garden alone as a standalone SVG, for looking at it on its own
 *  (scripts/bloom-sheet.mjs). It needs the original too, since that is what
 *  the petals are cut from.
 *
 *  WITHOUT the dusk: a saturation blend inside this SVG blends only with
 *  the SVG's own content, so it would darken the garden and nothing else. */
export declare function bloomSVG(b: BloomState, w: number, h: number, image: string): string;
//# sourceMappingURL=bloom.d.ts.map