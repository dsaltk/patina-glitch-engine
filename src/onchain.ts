/* Entry point for the single-file on-chain bundle.
 *
 * Whatever this module reaches is what ends up in SSTORE2 and gets inlined into
 * the token's animation_url, so the import list here is a budget, not a
 * convenience. It must never pull in:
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

export { severityFor, generateForToken };
export type { Effects };

/**
 * The whole on-chain contract in one call: what does token `seed` look like
 * after `transfers` changes of hands?
 */
export function render(seed: number, transfers: number): Effects {
  return generateForToken(seed, transfers, severityFor(transfers));
}
