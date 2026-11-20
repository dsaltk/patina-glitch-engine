/* Every layer's plan, in one place.
 *
 * A plan is the part of a layer that decides things (where a drip falls,
 * which block is copied where, every Lehmer draw behind them, every number a
 * parameter is turned into), with the SVG string formatting left behind in
 * the emitter. The SVG renderer and the WebGPU renderer (src/gpu) both call
 * these, so the two draw one composition rather than two that agree today.
 *
 * Plans are mirrored code like the rest of svg/: integer-safe, bounded, no
 * DOM. Changing one changes the on-chain image.
 */

export { planContext, activeLayers, additiveShare, splitOffsets, colourSlopes, lehmer } from "./build.js";

export {
  planDisplacementMap, planPixelDistortion, planByteBend, bbRampLevel, planEdgeGlow,
  planMirror, planVhs, planBlockCorrupt, planSlitScan, planFreqMod, planHalftone,
  planDataMosh, SS_SLABS, SH_SLABS,
} from "./layers/raster.js";
export type {
  BBSection, BBZone, ByteBendPlan, MirrorPlan, VhsPlan, BlockOp, SlitScanPlan,
  FreqModPlan, HalftoneRect,
} from "./layers/raster.js";

export { planCrt, planScanLines } from "./layers/crt.js";
export type { CrtPlan } from "./layers/crt.js";

export { planNoiseMask, planBlueScreen, BSOD, BSOD_PROMPT, BSOD_BLINK, NOISE_COLORS } from "./layers/mask.js";
export type { BlueScreenPlan } from "./layers/mask.js";

export { planMeltDrip, planMeltStreams, planStaircase } from "./layers/melt.js";
export type { MeltDrip, MeltLane, StairBar } from "./layers/melt.js";

export { planLiquidFlow, LF_SPREADS } from "./layers/liquid.js";
export type { LiquidFlowPlan } from "./layers/liquid.js";

export { planLiquidGlow, planGlowBloom } from "./layers/glow.js";

export { planAscii, RAMP, bandTableValues } from "./layers/ascii.js";
export type { AsciiPlan } from "./layers/ascii.js";

export { planPixelate, DETAIL_GAIN } from "./layers/pixelate.js";
export type { PixelatePlan } from "./layers/pixelate.js";

export { planMapCollage } from "./layers/map.js";
export type { MapTile, MapMark, MapPlan } from "./layers/map.js";

export { planStrobe, patchFreq, SLOT_MS, CYCLE_MS, PATCHES } from "./layers/strobe.js";
export type { StrobePlan } from "./layers/strobe.js";

export { FREQ_TINT, BACKDROP } from "./context.js";
export type { PlanContext } from "./context.js";
