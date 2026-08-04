import type { Effects } from "../core/generate.js";
import { clamp } from "./fmt.js";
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
}
export declare function buildSVG(opts: BuildOptions): string;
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