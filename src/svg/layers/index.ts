/* The layer registry.
 *
 * Adding an effect means writing a module that exports a Layer and listing it
 * here — nothing in build.ts changes. `order` comes from
 * presets/render-order.csv and decides compositing position; ties break on
 * position in this array.
 *
 * Two effects have no entry, by design:
 *   colorChannel  contributes the colour transfer to the base chain directly
 *   rgbShift      IS the base image stack, not something painted over it
 * Both are handled in build.ts because several layers reference their filters.
 */

import type { Layer } from "../context.js";
import { EFFECT_KEYS } from "../../core/schema.js";

import crt from "./crt.js";
import mask from "./mask.js";
import melt from "./melt.js";
import glow from "./glow.js";
import liquid from "./liquid.js";
import ascii from "./ascii.js";
import pixelate from "./pixelate.js";
import map from "./map.js";
import raster from "./raster.js";
import strobe from "./strobe.js";

export const LAYERS: readonly Layer[] = [
  ...raster, ...crt, ...mask, ...melt, ...liquid, ...glow, ...ascii, ...pixelate, ...map, ...strobe,
];

/** Effects intentionally implemented in build.ts rather than as layers. */
export const BUILTIN = ["colorChannel", "rgbShift"] as const;

/**
 * Every schema effect must be renderable, or a preset can switch on something
 * that silently paints nothing — the kind of gap that only shows up as a token
 * looking wrong months later. Checked at module load so it fails at import,
 * and covered by a test.
 */
export function missingLayers(): string[] {
  const covered = new Set<string>([...LAYERS.map((l) => l.key), ...BUILTIN]);
  return EFFECT_KEYS.filter((k) => !covered.has(k));
}

/** Layers registered for an effect that no longer exists in the schema. */
export function orphanLayers(): string[] {
  const known = new Set<string>(EFFECT_KEYS);
  return LAYERS.map((l) => l.key).filter((k) => !known.has(k));
}
