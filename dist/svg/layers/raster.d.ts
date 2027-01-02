import { type Layer, type PlanContext } from "../context.js";
export declare function planDisplacementMap(ctx: PlanContext): {
    off: number;
    amp: number;
};
export declare function planPixelDistortion(ctx: PlanContext): {
    freqX: number;
    freqY: number;
    amp: number;
};
/** Slabs per shatter ramp. A crack is a level set of the ramp, so the ramp has
 *  to be straight or the crack is not: these get blurred back into one, and the
 *  blur only removes the steps if there are enough of them to blur between. */
export declare const SH_SLABS = 24;
/** Grey level of slab `k` in one staircase period: a ramp up, and with
 *  `reflect` back down again. Shared with the GPU renderer, which evaluates
 *  the same staircase per pixel instead of laying floods. */
export declare function bbRampLevel(k: number, stairs: number, reflect: boolean): number;
/** One stage-1 section: a band of whole rows and what is done to it. */
export type BBSection = {
    readonly kind: "shift";
    readonly y: number;
    readonly h: number;
    readonly q: number;
    readonly rot: number;
} | {
    readonly kind: "swap";
    readonly y: number;
    readonly h: number;
    readonly which: number;
} | {
    readonly kind: "fold";
    readonly y: number;
    readonly h: number;
    readonly teeth: number;
} | {
    readonly kind: "smear";
    readonly y: number;
    readonly h: number;
    readonly sx: number;
    readonly len: number;
};
/** One stage-2 staircase zone that actually shifts. `z` is its position in
 *  the zone sequence, which names its primitives. */
export interface BBZone {
    readonly z: number;
    readonly a: number;
    readonly b: number;
    readonly rate: number;
    readonly period: number;
    readonly reflect: boolean;
}
export interface ByteBendPlan {
    readonly sections: readonly BBSection[];
    readonly vertical: boolean;
    /** The rate cap, and so the furthest the wrap has to reach. */
    readonly amp: number;
    readonly stairs: number;
    readonly zones: readonly BBZone[];
    readonly shatter: {
        readonly cells: number;
        readonly shard: number;
        readonly wa: number;
        readonly wb: number;
        readonly sigX: number;
        readonly sigY: number;
        readonly padX: number;
        readonly padY: number;
        readonly spanX: number;
        readonly spanY: number;
        /** Scrambled shard levels, permille. */
        readonly tvA: readonly number[];
        readonly tvB: readonly number[];
    };
}
/** Byte Bend's whole layout, or null when its direction is "none". */
export declare function planByteBend(ctx: PlanContext): ByteBendPlan | null;
/** Sobel edge detection plus a blur, which is what the loop computed by hand.
 *
 *  Traced off the picture as displayed, not off SRC: the edges have to be the
 *  edges that are on screen. With Slit Scan on, an SRC-traced outline glows
 *  around a wave that has slid out from under it. */
export declare function planEdgeGlow(ctx: PlanContext): {
    tint: string;
    icept: number;
    floodA: number;
    grow: number;
    blur: number;
    haloH: number;
};
/** Where Mirror folds. Kaleidoscope folds both ways about the middle (see
 *  the emitter); the other modes reflect the near side across `cut`. */
export type MirrorPlan = {
    readonly mode: "kaleidoscope";
} | {
    readonly mode: "fold";
    readonly horiz: boolean;
    readonly cut: number;
};
export declare function planMirror(ctx: PlanContext): MirrorPlan;
/** Horizontal bands offset sideways with chroma bleed — the same construction
 *  the loop used, expressed as clips instead of index arithmetic. */
export interface VhsPlan {
    /** Color Bleed, 0-100: red and blue each slide (bleed / 100) * 4 apart. */
    readonly bleed: number;
    readonly bands: readonly {
        readonly y: number;
        readonly h: number;
        readonly dx: number;
    }[];
}
export declare function planVhs(ctx: PlanContext): VhsPlan;
/** One painted Block Corrupt element. Ops paint in sequence, later over
 *  earlier, each a rectangle of the untouched source:
 *
 *    shift   the source translated by (dx, dy) inside the rect — stutter
 *            stamps and displaced blocks are both this
 *    column  one source column at `col` smeared across the rect
 *    grid    the rect's own top-left tw x th patch tiled across it
 *    mirror  the source reflected about the rect's vertical centre line */
export type BlockOp = {
    readonly kind: "shift";
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly dx: number;
    readonly dy: number;
} | {
    readonly kind: "column";
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly col: number;
} | {
    readonly kind: "grid";
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly tw: number;
    readonly th: number;
} | {
    readonly kind: "mirror";
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
};
/** Block Corrupt: six modes, and a size drawn from three very uneven buckets —
 *  20% huge, 30% medium, 50% small — which is what gives the scatter of slabs
 *  and confetti rather than a field of same-sized squares. */
export declare function planBlockCorrupt(ctx: PlanContext): BlockOp[];
/** Progressive row offset. The loop ramped the shift down the image; a gradient
 *  fed through feImage gives the filter the same ramp to displace by. */
/** Slabs the displacement curve is sampled into. Fixed, so the cost does not
 *  follow the band count; the blur that follows turns the staircase back into a
 *  curve, so the only thing resolution buys is fidelity to the easing. */
export declare const SS_SLABS = 64;
export interface SlitScanPlan {
    readonly vertical: boolean;
    /** Length of the axis the bands smear along. */
    readonly axis: number;
    /** The composed displacement curve in tenths of a pixel, sampled at
     *  SS_SLABS + 1 evenly spaced points along the axis. */
    readonly d: readonly number[];
    readonly lo: number;
    readonly hi: number;
}
/** Slit Scan's displacement curve, or null when it displaces nothing. */
export declare function planSlitScan(ctx: PlanContext): SlitScanPlan | null;
export interface FreqModPlan {
    readonly mode: string;
    /** Line pitch: one line every P units down the frame. */
    readonly P: number;
    /** Dash period along a line, and the dash itself barW x barH. */
    readonly stepPx: number;
    readonly barW: number;
    readonly barH: number;
    /** How far the field moves a line (Waves), or the token ripple (Scan). */
    readonly disp: number;
    /** Ink, or null to let the picture's own colour through. */
    readonly tint: readonly [number, number, number] | null;
    /** Focus mask opacity at 70% and 100% of the radius. */
    readonly mid: number;
    readonly rim: number;
}
export declare function planFreqMod(ctx: PlanContext): FreqModPlan;
/** A screened patch, on ruling `k` (0-2) of the plan's three pitches. */
export interface HalftoneRect {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly k: number;
}
export declare function planHalftone(ctx: PlanContext): {
    pitch: number[];
    rects: HalftoneRect[];
};
/** Data Mosh blocks: each is a rect showing three decaying copies of the
 *  source, slid dx/3, 2dx/3 and dx along the tear at opacity 1, 1/2, 1/3.
 *  Integer, so the contract writes the same numbers: the tear is the
 *  fraction `dxNum / dxDen` px, its copies written to one decimal by fxDiv. */
export declare function planDataMosh(ctx: PlanContext): {
    x: number;
    y: number;
    w: number;
    h: number;
    dxNum: number;
    dxDen: number;
}[];
declare const _default: Layer[];
export default _default;
//# sourceMappingURL=raster.d.ts.map