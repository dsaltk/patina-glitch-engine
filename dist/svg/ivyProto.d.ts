export interface IvyProto {
    readonly undergrowth?: boolean;
    readonly plots?: boolean;
    readonly umbels?: boolean;
    /** For judging the prototypes alone: the vines and leaves are not drawn. */
    readonly hideIvy?: boolean;
    /** Three refinements of the drawing, to compare (14 Dec, "too cartoony"):
     *  1 fine line, 2 light and depth, 3 tinted line. 0 or absent: as is. */
    readonly look?: number;
    /** Light and depth's leaves: absent (or 1), clean — no green depth
     *  wash and a short crisp shadow, chosen 15 Dec over leaves that "look
     *  muddy and dirty"; 0, as they were before, to compare. */
    readonly leaf?: number;
}
export interface VineLike {
    readonly pts: number[];
    readonly hd: number[];
    readonly born: number;
    readonly rate: number;
    readonly level: number;
}
type Reach = (vn: VineLike, k: number) => number;
type Mask = (id: string, body: string) => string;
/** The original through a mask, toned by a filter (or untreated), on its
 *  own promoted layer: the same shape every ivy layer is painted in. */
export declare function through(maskId: string, filterId: string, image: string, imageAttr: string, opacity?: string): string;
export declare function undergrowth(seed: number, days: number, W: number, H: number, image: string, imageAttr: string, live?: boolean): {
    defs: string;
    paint: string;
};
export declare function plots(seed: number, vines: readonly VineLike[], maxSeg: readonly number[], reach: Reach, days: number, VH: number, W: number, H: number, image: string, imageAttr: string, mask: Mask): {
    defs: string;
    paint: string;
};
/** One leaf node in UMBEL_CHANCE of 13 carries an umbel, on a primary or a
 *  branch, in the upper UMBEL_ZONE% of the frame, once the node is MATURE
 *  days old: ivy flowers only as adult wood, where it has climbed to the
 *  light. */
export declare const UMBEL_CHANCE = 2;
export declare const UMBEL_ZONE = 62;
export declare const MATURE = 300;
export interface Umbel {
    x: number;
    y: number;
    hd: number;
    side: number;
    spin: number;
    kind: number;
    key: number;
}
/** An umbel's rays (vine-toned, under the leaves) and its florets or
 *  berries (over them), on its own generator so no draw elsewhere moves.
 *  The year turns per umbel: bud, flower, berry, spent. */
export declare function umbelMarkup(seed: number, us: readonly Umbel[], days: number, W: number, H: number, image: string, imageAttr: string, mask: Mask, paleTone: string): {
    rays: string;
    defs: string;
    paint: string;
};
export {};
//# sourceMappingURL=ivyProto.d.ts.map