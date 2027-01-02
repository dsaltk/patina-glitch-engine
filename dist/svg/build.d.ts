import type { Effects } from "../core/generate.js";
import { clamp } from "./fmt.js";
import { type Layer, type PlanContext } from "./context.js";
import { type BloomState } from "./bloom.js";
export interface BuildOptions {
    /** The artwork, as a data: URI. On-chain this is the SSTORE2 bytes,
     *  base64'd and wrapped by the contract. */
    readonly image: string;
    readonly width: number;
    readonly height: number;
    readonly effects: Effects;
    /** Source-to-display scale; 1 on-chain. */
    readonly scale?: number;
    /** Restrict to these layers. Used by the editor to preview one effect. */
    readonly only?: readonly string[];
    /** The garden, once the owner has switched Bloom on. Absent means none. */
    readonly bloom?: BloomState | undefined;
    /** Put an identity feTile between chain links (see renderChain). Pixel-
     *  identical either way; it only moves the cost. True for a one-shot CPU
     *  raster of the whole frame — the website's PNG / GIF save — where it is
     *  ~1.5-2x faster. Leave it off for anything displayed live, which is also
     *  what the contract emits: there it doubles the first raster. */
    readonly barriers?: boolean;
    /** Save path only: looks already rasterised by `lookBakes`, by filter id.
     *  Every `<use>` of the source under that look then shows the picture
     *  instead of re-running the filter. Never set on chain or live. */
    readonly baked?: {
        readonly [look: string]: string;
    };
}
/** One still look to rasterise once for a multi-frame save. */
export interface LookBake {
    /** The look filter's id, the key `baked` takes. */
    readonly look: string;
    /** A standalone SVG showing only the source under that look. */
    readonly svg: string;
    /** Its size in pixels at the build's working size. */
    readonly width: number;
    readonly height: number;
}
/** The still looks a multi-frame save can rasterise once: pass each `svg`
 *  through the browser at `width` x `height`, then hand the results back to
 *  `buildSVG` as `baked`. Empty when nothing is worth baking. */
export declare function lookBakes(opts: BuildOptions): LookBake[];
export declare function buildSVG(opts: BuildOptions): string;
/** The garden alone, for an editor that stacks it over `buildSVG`'s output
 *  (built without `bloom`) instead of rebuilding both together. The two then
 *  repaint apart: re-rolling the glitch leaves the garden's raster alone, and
 *  growing the garden a day leaves the glitch's — on an Extreme frame that
 *  is the difference between ~0.15 s and a second or more per step.
 *
 *  Same size, same native-frame layout as the garden inside `buildSVG`, so
 *  the two line up exactly. The dusk (a saturation blend over the glitch)
 *  cannot live in this SVG — its root is isolated, so the blend would see
 *  only the flowers — and is returned as an opacity for the viewer to lay
 *  between the two: a #808080 rect, `mix-blend-mode: saturation`, "" none.
 *  Exports should still use `buildSVG({ bloom })`, which bakes it in. */
export declare function bloomLayer(opts: {
    image: string;
    width: number;
    height: number;
    scale?: number;
    bloom: BloomState;
}): {
    svg: string;
    dusk: string;
};
/** The enabled layers in compositing order: `order` first, registry position
 *  breaking ties. */
export declare function activeLayers(on: (key: string) => boolean): Layer[];
/** The context a layer's plan reads, without any of the markup state. */
export declare function planContext(effects: Effects, sw: number, sh: number, scale?: number): PlanContext;
/** Screen-blend falloff: 1 / sqrt(n) of the additive layers that are on, in
 *  thousandths, as floor(1e6 / isqrt(n * 1e6)): the integer PatinaRenderer._additive
 *  computes, so both sides scale light by exactly the same amount. */
export declare function additiveShare(count: number): number;
/** Floor of the square root, by Newton's method on integers as Solidity does
 *  it; never Math.sqrt, whose rounding the contract cannot reproduce. */
declare function isqrt(x: number): number;
/** Channel offsets for the base split, in display units. */
export declare function splitOffsets(effects: Effects, scale?: number): {
    rx: number;
    ry: number;
    bx: number;
    by: number;
};
/** Colour slopes for Channel Corruption, R G B. */
export declare function colourSlopes(effects: Effects): [number, number, number];
/** Lehmer / Park-Miller, the generator the layers use for their own geometry.
 *
 *  Distinct from core/rng: that one decides WHICH effects run and with what
 *  parameters, and is part of the token's identity. This one lays out drips and
 *  bars once those parameters are fixed. Kept as the original wrote it, because
 *  changing it would move every strip in every existing composition. The
 *  products stay under 2^53 so doubles hold them exactly, and Solidity mirrors
 *  it with uint64. */
export declare function lehmer(seed: number): () => number;
/** The same generator, returning its raw state s (1..M-1, M = 2^31 - 1)
 *  instead of s / M — the sequence is identical, step for step. A layer that
 *  must stay integer scales it itself (`s * n / M`, floored), which is
 *  exactly Solidity's `PatinaLehmer.raw` and never touches a float. */
export declare const LEHMER_M = 2147483647;
export declare function lehmerRaw(seed: number): () => number;
/** Floor of the square root on integers — Solidity's Math.sqrt. */
export { isqrt };
export { clamp };
//# sourceMappingURL=build.d.ts.map