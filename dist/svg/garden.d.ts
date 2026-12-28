export interface GardenState {
    readonly seed: number;
    readonly days: number;
    readonly sleep?: number;
}
/** Virtual frame width. */
export declare const V = 8000;
/** Days the older gardens sleep after a transfer; the ivy a token wears does
 *  not (BLOOM_LOSS_DAYS in bloom.ts). */
export declare const PAUSE = 30;
export declare function sin(d: number): number;
/** Division truncating toward zero, as Solidity's `/` does. */
export declare const td: (a: number, b: number) => number;
/** The garden's own generator: Lehmer, as Melt / Drip's. */
export declare function lehmer(seed: number): (n: number) => number;
export interface Ink {
    line: string;
    hair: string;
    fill: string;
    core: string;
    dot: string;
}
export declare const ink: () => Ink;
/** A petal as a bundle of `n` curves fanning from the base to a curled tip,
 *  and a translucent body under them. `curl` in percent. Kept for the closed
 *  bud a plant opens from. */
export declare function bundle(g: (n: number) => number, out: Ink, ox: number, oy: number, ang: number, len: number, wid: number, curl: number, n: number): void;
/** A dandelion in flower: a dense head of strap-shaped florets in four rows,
 *  the outer ones long and lying out, the inner ones short and standing up
 *  into a dome, seen from a little above. Solid, each floret cut from the
 *  next by a hairline, so the head reads as many florets and not a disc. */
export declare function flowerHead(gh: (n: number) => number, out: Ink, x: number, y: number, s: number): void;
/** After flowering the head closes for a fortnight while the seeds ripen:
 *  a tight spindle of bracts pointing up, a few outer ones bent back. */
export declare function closedHead(gh: (n: number) => number, out: Ink, x: number, y: number, s: number): void;
/** A dandelion's rosette: toothed "lion's tooth" leaves lying on the ground,
 *  fanned left and right of the plant's foot and foreshortened by the
 *  ground plane, each lobe pointing back to the root. */
export declare function rosette(g2: (n: number) => number, out: Ink, x: number, y: number, s: number): void;
/** How a clock's seeds take to the air: `pct` percent of them are flyers,
 *  and they leave together in a gust once every `dur` seconds, `beg`
 *  seconds into the cycle. `wind` false (asleep) keeps them on the head. */
export interface Fly {
    pct: number;
    dur: number;
    beg: number;
    wind: boolean;
    out: string[];
    /** How far a seed flies, percent of the usual (formGarden.ts shortens it:
     *  its plants are gated per cell, and a seed flown past its cell was cut
     *  off mid-air). Absent: 100, this garden's flight, unchanged. */
    reach?: number;
}
/** A dandelion clock: a sphere of seeds on a small receptacle. Each seed is
 *  an achene at the receptacle, a hair-fine beak out to the surface and a
 *  pappus there, laid on the sphere by the golden angle with a little
 *  scatter, and foreshortened by how far it points toward or away from the
 *  viewer. Every seed takes seven draws (whether it has gone for good,
 *  whether it flies, its flight, its own hairs' seed) whatever happens to it,
 *  so a head is the same head at every age. Seeds under `blown` percent have
 *  left for good; of the rest, the flyers come and go with the gusts. */
export declare function clock(g: (n: number) => number, out: Ink, x: number, y: number, s: number, blown: number, fly: Fly | null): void;
export declare const LINE = 8;
export declare const HAIR = 3.6;
export declare const HAIR_OP = ".8";
export declare const BODY = ".26";
export declare const CORE = ".24";
export declare const LINE_TONES: number[][];
export declare const VIVID: number[];
export declare const ASH = 80;
export declare const ASH_DAYS = 400;
export declare const PALE: number[];
/** A mosaic tone of the original: one pixel per cell (at dx, dy inside it)
 *  grown over the cell and softened, then saturated, optionally turned to
 *  the opposite hue, and lifted by a gamma. Static — nothing animates it. */
export declare function tone(id: string, w: number, h: number, dx: number, dy: number, t: number[]): string;
export declare function gardenMarkup(b: GardenState, w: number, h: number, image?: string, imageAttr?: string, dusk?: boolean): string;
//# sourceMappingURL=garden.d.ts.map