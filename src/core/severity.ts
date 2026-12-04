/* Transfer count is the only thing that decides how damaged a token is.
 *
 * Bands come from presets/tuning.mjs (SEVERITY_BANDS = [4, 20, 50]):
 *   0-4 slight, 5-20 medium, 21-50 hard, 51+ extreme.
 *
 * A band no longer means a re-roll. A token keeps its effects for life; each
 * transfer pushes them a little further, and crossing into a new band is when
 * 1-2 new effects join (see progress.ts). Past the last threshold the token
 * stays at Extreme and keeps creeping towards the far end of its ranges.
 */

import { SEVERITY_BANDS } from "./tables.js";

export type Level = 0 | 1 | 2 | 3;

export const LEVEL_NAMES = ["slight", "medium", "hard", "extreme"] as const;
export type LevelName = (typeof LEVEL_NAMES)[number];

/** Level codes used by the conflict, companion and pair tables. */
export const LEVEL_CODES = "SMHE";

/** Severity band for a transfer count. Zero transfers is still Slight — a
 *  freshly minted token has not decayed, and generateLevel at Slight can
 *  legitimately produce very little. */
export function severityFor(transfers: number): Level {
  const t = Math.max(0, Math.floor(transfers));
  for (let i = 0; i < SEVERITY_BANDS.length; i++) {
    if (t <= SEVERITY_BANDS[i]!) return i as Level;
  }
  return SEVERITY_BANDS.length as Level;
}

export const levelName = (l: Level): LevelName => LEVEL_NAMES[l];

/** The S/M/H/E code for a level, as used in `levels` strings. */
export const levelCode = (l: Level): string => LEVEL_CODES[l]!;

/** Does a `levels` string apply at this level?
 *
 *  Plain substring test: codegen already expanded any authored "X" to "SMHE",
 *  so there is no wildcard to handle here or in the Solidity port. */
export function appliesAt(levels: string, level: Level): boolean {
  return levels.includes(levelCode(level));
}

/** May this token's owner switch Bloom on? Only once it has run out of
 *  categories: Extreme, i.e. past the last band (51+ transfers). The
 *  contract asks the same question of the same table. */
export function canBloom(transfers: number): boolean {
  return severityFor(transfers) === SEVERITY_BANDS.length;
}
