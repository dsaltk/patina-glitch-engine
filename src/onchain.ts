/* Entry point for the single-file on-chain bundle.
 *
 * Whatever this module reaches is what ends up in SSTORE2 and gets inlined into
 * the token's animation_url, so the import list here is a budget, not a
 * convenience. (src/animation.ts is the same surface plus the WebGPU renderer;
 * a contract serving the GPU animation stores that bundle instead of this
 * one.) It must never pull in:
 *
 *   - labels.ts      human-facing strings, roughly a third of the schema
 *   - raster/        the pixel engine; SVG filters are the canonical render
 *   - react/         obviously
 *
 * scripts/build.mjs enforces the size ceiling and fails the build rather than
 * letting an oversized bundle reach a deploy.
 *
 * The exposed surface is deliberately tiny: a page inlining this only needs to
 * turn (seed, transfers, image) into an <svg> string.
 */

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
export function render(
  seed: number,
  transfers: number,
  image: string,
  width: number,
  height: number,
  /** The garden, for a token whose owner switched Bloom on: the contract's
   *  bloomState(id) gives the days and the days left asleep. */
  bloom?: BloomState,
): string {
  const effects = generateForToken(seed, transfers, severityFor(transfers));
  return buildSVG({ image, width, height, effects, bloom });
}

/** The effect set alone, for callers that want to inspect rather than render. */
export function effectsFor(seed: number, transfers: number): Effects {
  return generateForToken(seed, transfers, severityFor(transfers));
}
