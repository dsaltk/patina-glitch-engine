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
}
export declare function buildSVG(opts: BuildOptions): string;
/** The enabled layers in compositing order: `order` first, registry position
 *  breaking ties. Exported because the WebGPU renderer composites the same
 *  stack and must not re-derive the order. */
export declare function activeLayers(on: (key: string) => boolean): Layer[];
/** The context a layer's plan reads, without any of the markup state. This is
 *  what the WebGPU renderer builds to ask a layer where its geometry falls. */
export declare function planContext(effects: Effects, sw: number, sh: number, scale?: number): PlanContext;
/** Screen-blend falloff: 1 / sqrt(n) of the additive layers that are on.
 *  Shared with the WebGPU renderer, which has to split the same light budget. */
export declare function additiveShare(count: number): number;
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
export { clamp };
//# sourceMappingURL=build.d.ts.map