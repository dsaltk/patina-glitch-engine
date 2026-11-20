/* The paint registry: one factory per effect key that has a layer in
 * svg/layers. A test checks the two sets match, the way missingLayers()
 * checks the schema against the SVG layers.
 */

import type { Paint, PaintFactory } from "../paint.js";
import { RASTER } from "./raster.js";
import { CRT } from "./crt.js";
import { MASK } from "./mask.js";
import { MELT } from "./melt.js";
import { LIQUID } from "./liquid.js";
import { GLOW } from "./glow.js";
import { ASCII } from "./ascii.js";
import { PIXELATE } from "./pixelate.js";
import { MAP } from "./map.js";
import { STROBE_PAINTS } from "./strobe.js";

/** The four treatment layers live in the base chain (look.ts) and paint
 *  nothing of their own, exactly as their SVG layers emit only baseFilter. */
const chain: PaintFactory = (key) => ({ key, animated: false, inner: false, draw: (_s, _t, base) => base });

export const PAINTS: Readonly<Record<string, PaintFactory>> = {
  displacementMap: chain,
  pixelDistortion: chain,
  byteBend: chain,
  slitScan: chain,
  ...RASTER,
  ...CRT,
  ...MASK,
  ...MELT,
  ...LIQUID,
  ...GLOW,
  ...ASCII,
  ...PIXELATE,
  ...MAP,
  ...STROBE_PAINTS,
};

export type { Paint };
