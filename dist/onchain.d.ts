import { severityFor } from "./core/severity.js";
import { generateForToken } from "./core/generate.js";
import type { Effects } from "./core/generate.js";
import { buildSVG } from "./svg/build.js";
import type { BloomState } from "./svg/bloom.js";
export { severityFor, generateForToken, buildSVG };
export type { Effects, BloomState };
/**
 * The whole on-chain contract in one call: what does token `seed` look like
 * after `transfers` changes of hands?
 *
 * `image` is the artwork as a data: URI — on-chain, the SSTORE2 bytes stitched
 * and base64'd by the contract. Width and height are the artwork's own, since
 * the token renders at native size and `scale` is therefore 1.
 */
export declare function render(seed: number, transfers: number, image: string, width: number, height: number, 
/** The garden, for a token whose owner switched Bloom on: the contract's
 *  bloomState(id) gives the days and the days left asleep. */
bloom?: BloomState): string;
/** The effect set alone, for callers that want to inspect rather than render. */
export declare function effectsFor(seed: number, transfers: number): Effects;
//# sourceMappingURL=onchain.d.ts.map