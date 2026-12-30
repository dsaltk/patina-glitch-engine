/* The effects that used to be raster passes, reimplemented as SVG filters.
 *
 * These 13 lived in the worker, mutating a Uint8ClampedArray. That cannot exist
 * on-chain, so each is expressed here as a filter graph the renderer evaluates
 * at display time instead — you ship the recipe, the browser does the pixels.
 *
 * Fidelity varies, and the comment on each says which it is:
 *
 *   exact         the filter genuinely does what the loop did
 *   approximate   same visual mechanism, different arithmetic
 *   reinterpreted no filter equivalent exists; a related look stands in
 *
 * Layers contributing `baseFilter` chain implicitly — no `in` attribute — so
 * they compose in registry order over the picture itself.
 */

import { fx, fxDiv, ix, clamp, rgb } from "../fmt.js";
import { lehmer, lehmerRaw, LEHMER_M } from "../build.js";
import {
  SRC, BACKDROP, CHAIN_IN, CHAIN_OUT, MIRROR_PIC, MIRROR_PIC_LITE,
  BLOCK_PIC, MOSH_PIC, FREQ_PIC, HALFTONE_KEEPOUT, HALFTONE_PIC, FREQ_TINT,
  type Layer, type LayerContext, type PlanContext, type Emission,
} from "../context.js";

/* ── exact ───────────────────────────────────────────────────────────────── */

/* Displacement Map — the picture is its own distortion map.
 *
 * feDisplacementMap is defined as
 *
 *     P'(x,y) <- P( x + scale * (XC - 0.5), y + scale * (YC - 0.5) )
 *
 * which is the worker's arithmetic exactly, so `scale` IS Intensity with no
 * conversion, and mid-grey displaces nothing. Red drives horizontal and green
 * vertical, so a strongly red image warps more on X — that asymmetry is the
 * effect's character, not an accident.
 *
 * The one thing needing construction is that the map is read at an OFFSET:
 * `(x + Scale, y)` for red, `(x, y + Scale)` for green. Scale is a feature
 * size, not an amplitude — small gives a tight ripple, large gives broad
 * swells. To read the map at +Scale the map image moves NEGATIVE.
 *
 * What was here used feTurbulence as the map. That is undirected noise, so the
 * warp had nothing to do with the picture: it rippled the same way whatever it
 * was given, and both sliders only changed the noise. The image never drove its
 * own distortion, which is the entire effect.
 *
 * color-interpolation-filters="sRGB" is mandatory and comes from the enclosing
 * `glitchMain`. The SVG default is linearRGB, which gamma-transforms every
 * channel before the filter runs — mid-grey stops being 0.5 and the whole warp
 * biases one way.
 */
export function planDisplacementMap(ctx: PlanContext): { off: number; amp: number } {
  const intensity = ctx.n("displacementMap", "intensity", 30);
  /* Feature size: how far away the map is sampled from. */
  const off = Math.max(1, Math.floor(ctx.n("displacementMap", "scale", 10) * ctx.scale));
  const amp = Math.max(1, Math.floor(intensity * ctx.scale));
  return { off, amp };
}

const displacementMap: Layer = {
  key: "displacementMap",
  order: 2,
  emit(ctx: LayerContext): Emission {
    const { off, amp } = planDisplacementMap(ctx);

    return {
      baseFilter:
        /* Red from the picture shifted left, green from it shifted up: one map
           carrying both, sampled Scale away on each axis. */
        `<feOffset in="${CHAIN_IN}" dx="${ix(-off)}" dy="0" result="dmX"/>` +
        `<feColorMatrix in="dmX" type="matrix" ` +
        `values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1" result="dmXR"/>` +
        `<feOffset in="${CHAIN_IN}" dx="0" dy="${ix(-off)}" result="dmY"/>` +
        `<feColorMatrix in="dmY" type="matrix" ` +
        `values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 0 1" result="dmYG"/>` +
        /* There were two neutral floods here, each channel composited over its
           own (#800000, #008000) so the strip the offset vacates would
           displace nothing. They never showed: both matrices above write
           alpha 1 over their whole subregion, the vacated strip included, so
           each channel was already opaque and `over` a flood returned it
           unchanged. Four primitives and two full-frame passes for a picture
           that is identical without them (mean |diff| 0 on every roll), and
           the canonical render keeps the border it always had — held by the
           composite back over the undistorted picture below. */
        /* Disjoint channels on two opaque images, so a screen IS the sum
           (R + 0 - R*0, alpha 1) and costs about a third less than
           `arithmetic` on the CPU raster. */
        `<feBlend in="dmXR" in2="dmYG" mode="screen" result="dmMap"/>` +
        `<feDisplacementMap in="${CHAIN_IN}" in2="dmMap" scale="${ix(amp)}" ` +
        `xChannelSelector="R" yChannelSelector="G" result="dmOut"/>` +
        /* Over the undistorted picture. Where the warp reaches past the border
           it samples outside the input, which SVG returns as transparent black
           and the worker clamped — the frame tore off into black fringes along
           whichever edges the displacement pulled from. Falling back to the
           original fills them with the picture instead of a hole. */
        `<feComposite in="dmOut" in2="${CHAIN_IN}" operator="over" result="${CHAIN_OUT}"/>`,
    };
  },
};


/* Pixel Distortion — a pure function of coordinates, no image, no seed.
 *
 * The worker summed four analytic terms into one offset:
 *
 *     waveX   = sin(y * F * 0.15) * I          per-row horizontal shift
 *     waveY   = cos(x * F * 0.12) * I * 0.6    per-column vertical shift
 *     jitterX = sin(x * 13.7 + y * 7.3) * I * 0.3
 *     jitterY = cos(y * 11.3 + x * 5.7) * I * 0.2
 *
 * Two layers doing different jobs. The waves are axis-aligned — waveX depends
 * only on y, so a whole row shifts together — and the vertical amplitude is
 * deliberately 0.6x the horizontal, so it reads as a sideways wobble rather
 * than a symmetric bulge. The jitter's coefficients are large and mutually
 * irrational-ish, so it changes completely between adjacent pixels: a
 * deterministic hash masquerading as noise, which roughens the clean sine into
 * something that looks like signal damage.
 *
 * Both halves are turbulence here. A single band varying along ONE axis is what
 * makes a wave axis-aligned, so the two waves are separate feTurbulences with a
 * zero baseFrequency on the axis they must not vary along — and each
 * contributes one channel of the map. The grain is a third at high frequency,
 * mixed in at about a fifth.
 *
 * What was here was a single turbulence with `yChannelSelector="A"`. Alpha is 1
 * across the whole map, so the vertical term was not a wave at all — it was a
 * constant downward shift of half the scale, applied to every pixel equally.
 */
export function planPixelDistortion(ctx: PlanContext): { freqX: number; freqY: number; amp: number } {
  const intensity = ctx.n("pixelDistortion", "intensity", 20);
  const frequency = ctx.n("pixelDistortion", "frequency", 10);

  /* The two axes get slightly different periods, as 0.15 and 0.12 did, so
     they never beat in sync. */
  const freqY = clamp(0.006 + (frequency / 50) * 0.09, 0.006, 0.1);
  const freqX = clamp(0.005 + (frequency / 50) * 0.072, 0.005, 0.08);
  /* Scale is doubled: each summed term contributes only part of the map's
     range, so the displacement needs the headroom to reach Intensity. */
  const amp = Math.max(1, Math.floor(intensity * 2 * ctx.scale));
  return { freqX, freqY, amp };
}

const pixelDistortion: Layer = {
  key: "pixelDistortion",
  order: 2,
  emit(ctx: LayerContext): Emission {
    const { freqX, freqY, amp } = planPixelDistortion(ctx);

    return {
      baseFilter:
        /* Varies along Y only, so every pixel in a row shifts together. */
        `<feTurbulence type="fractalNoise" baseFrequency="0 ${fx(freqY, 4)}" numOctaves="1" seed="29" result="pdWX"/>` +
        `<feColorMatrix in="pdWX" type="matrix" ` +
        `values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1" result="pdXR"/>` +
        /* Varies along X only — and at 0.6 of the amplitude, about the 0.5
           neutral, which is the sideways-wobble bias. */
        `<feTurbulence type="fractalNoise" baseFrequency="${fx(freqX, 4)} 0" numOctaves="1" seed="41" result="pdWY"/>` +
        `<feColorMatrix in="pdWY" type="matrix" ` +
        `values="0 0 0 0 0  0 0.6 0 0 0.2  0 0 0 0 0  0 0 0 0 1" result="pdYG"/>` +
        `<feComposite in="pdXR" in2="pdYG" operator="arithmetic" ` +
        `k1="0" k2="1" k3="1" k4="0" result="pdWave"/>` +
        /* The hash, standing in for sin(13.7x + 7.3y): high enough in frequency
           to change between neighbouring pixels. Alpha is pinned to 1 so the
           mix below stays opaque and nothing gets premultiplied away. */
        `<feTurbulence type="fractalNoise" baseFrequency="0.5" numOctaves="1" seed="9" ` +
        `stitchTiles="stitch" result="pdGr"/>` +
        `<feColorMatrix in="pdGr" type="matrix" ` +
        `values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1" result="pdG"/>` +
        `<feComposite in="pdWave" in2="pdG" operator="arithmetic" ` +
        `k1="0" k2="0.78" k3="0.22" k4="0" result="pdMap"/>` +
        `<feDisplacementMap in="${CHAIN_IN}" in2="pdMap" scale="${ix(amp)}" ` +
        `xChannelSelector="R" yChannelSelector="G" result="pdOut"/>` +
        /* Over the undistorted picture. The worker SKIPPED out-of-bounds
           samples, leaving the untouched original showing at the borders;
           SVG returns transparent there, which would tear the frame edges off. */
        `<feComposite in="pdOut" in2="${CHAIN_IN}" operator="over" result="${CHAIN_OUT}"/>`,
    };
  },
};


/* Byte Bend — the only effect that deliberately forgets the buffer is an image.
 *
 * The worker treated the pixels as a flat byte stream, w*h*4 long, and corrupted
 * it the way a damaged file gets corrupted: sections starting at a random BYTE
 * offset, so a section almost always begins mid-pixel, on a green or blue byte.
 * That misalignment is the whole point.
 *
 * It is also the part that looks impossible in SVG, and is not. A shift of k
 * bytes is exactly
 *
 *     k = 4q + r
 *
 * a translate of q whole pixels, plus a rotation of r channels — and the
 * channels that rotate past the pixel boundary come from a copy offset by one
 * further pixel. Nothing about it is fractional. feOffset does the translate,
 * feColorMatrix does the rotation, and adding two samples covers the overhang.
 * That is the signature look, reproduced rather than imitated.
 *
 * Alpha is in the stream too, at stride 4, so a 1-byte shift pulls A into blue
 * and the next pixel's R into A. The artwork is flattened onto the backdrop, so
 * A is 1 everywhere, and a rotated alpha lands as a blown channel — which is
 * where Byte Bend's white-hot streaks come from. Output alpha is forced back to
 * 1: letting the corrupted alpha through would punch holes to the backdrop, and
 * the worker was writing into an opaque canvas.
 *
 * What is NOT exact is the XOR. feComponentTransfer offers linear, gamma, table
 * and discrete; XOR needs a discontinuity, and `table` interpolates. A fold
 * table per section gets the inversion and the banding without the exact
 * bit-flip.
 *
 * Sections are filter SUBREGIONS, not clips, so the whole thing stays a
 * `baseFilter` and everything downstream in the chain sees the damage.
 *
 * What this replaced applied one global offset and one wrap table to the whole
 * frame: no sections, no modes, no misalignment, and `diagonal` unread.
 */

/** Sections, and so the bulk of the primitive count. */
const BB_SECTIONS_MAX = 10;

/** Staircase zones for stage 2.
 *
 *  Six, and the number is measured. Each zone composites over the previous
 *  one, so the chain deepens with the count and the cost is superlinear in it:
 *  at twelve zones the worst preset corner — every slider at its top — took
 *  between 3.5 and 27 seconds to first paint at 719x949, reproducibly. At six
 *  every configuration lands at ~430 ms. Steady state was always free; this is
 *  entirely a first-paint figure, which is what the authoring tool pays on
 *  every slider drag. */
const BB_ZONES_MAX = 6;

/** Stairs per half period. Every one is a flood, so this is the slab budget:
 *  a reflected period emits 2n-2 of them, per zone. */
const BB_STAIRS_MAX = 8;

/** Slabs per shatter ramp. A crack is a level set of the ramp, so the ramp has
 *  to be straight or the crack is not: these get blurred back into one, and the
 *  blur only removes the steps if there are enough of them to blur between. */
export const SH_SLABS = 24;

/** Thickness of the strip a shatter ramp is built on before it is tiled
 *  across the frame, in user units. */
const SH_STRIP = 8;

/** Channel rotations for a shift of r bytes, as a pair of colour matrices: what
 *  to take from the pixel at the shift, and what from the one after it. A is 1
 *  in the source, so wherever it rotates into a colour channel that channel
 *  blows out — the effect's white streaks. Output alpha is pinned to 1. */
const BB_ZERO = "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 0";
const BB_ROT: [string, string][] = [
  ["1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1", BB_ZERO],
  ["0 1 0 0 0  0 0 1 0 0  0 0 0 1 0  0 0 0 0 1", BB_ZERO],
  ["0 0 1 0 0  0 0 0 1 0  0 0 0 0 0  0 0 0 0 1",
   "0 0 0 0 0  0 0 0 0 0  1 0 0 0 0  0 0 0 0 0"],
  ["0 0 0 1 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1",
   "0 0 0 0 0  1 0 0 0 0  0 1 0 0 0  0 0 0 0 0"],
];

/** Channel operations: the two swaps, exactly. */
const BB_SWAP = [
  "0 0 1 0 0  0 1 0 0 0  1 0 0 0 0  0 0 0 0 1", // R <-> B
  "0 1 0 0 0  1 0 0 0 0  0 0 1 0 0  0 0 0 0 1", // R <-> G
];

/** Grey level of slab `k` in one staircase period: a ramp up, and with
 *  `reflect` back down again. Shared with the GPU renderer, which evaluates
 *  the same staircase per pixel instead of laying floods. */
export function bbRampLevel(k: number, stairs: number, reflect: boolean): number {
  const slabs = reflect ? stairs * 2 - 2 : stairs;
  const j = reflect && k >= stairs ? slabs - k : k;
  return Math.floor((255 * j) / (stairs - 1));
}

/** One stage-1 section: a band of whole rows and what is done to it. */
export type BBSection =
  | { readonly kind: "shift"; readonly y: number; readonly h: number; readonly q: number; readonly rot: number }
  | { readonly kind: "swap"; readonly y: number; readonly h: number; readonly which: number }
  | { readonly kind: "fold"; readonly y: number; readonly h: number; readonly teeth: number }
  | { readonly kind: "smear"; readonly y: number; readonly h: number; readonly sx: number; readonly len: number };

/** One stage-2 staircase zone that actually shifts. `z` is its position in
 *  the zone sequence, which names its primitives. */
export interface BBZone {
  readonly z: number;
  readonly a: number;
  readonly b: number;
  readonly rate: number;
  readonly period: number;
  readonly reflect: boolean;
}

export interface ByteBendPlan {
  readonly sections: readonly BBSection[];
  readonly vertical: boolean;
  /** The rate cap, and so the furthest the wrap has to reach. */
  readonly amp: number;
  readonly stairs: number;
  readonly zones: readonly BBZone[];
  readonly shatter: {
    readonly cells: number;
    readonly shard: number;
    readonly wa: number;
    readonly wb: number;
    readonly sigX: number;
    readonly sigY: number;
    readonly padX: number;
    readonly padY: number;
    readonly spanX: number;
    readonly spanY: number;
    /** Scrambled shard levels, permille. */
    readonly tvA: readonly number[];
    readonly tvB: readonly number[];
  };
}

/** Byte Bend's whole layout, or null when its direction is "none". */
export function planByteBend(ctx: PlanContext): ByteBendPlan | null {
  const { sw, sh, scale } = ctx;
  const intensity = ctx.n("byteBend", "intensity", 40);
  const chunk = ctx.n("byteBend", "chunkSize", 15);
  const diagonal = ctx.n("byteBend", "diagonal", 50);
  const dir = ctx.s("byteBend", "direction", "down");
  if (dir === "none") return null;
  const rand = lehmer(intensity * 131 + chunk * 29 + diagonal * 7 + 11);

  /* 3 + Intensity/100 * 12 sections, as the worker had it. */
  const n = Math.min(BB_SECTIONS_MAX, 3 + Math.floor((intensity * 12) / 100));

  /* A section is ChunkSize * 20-100 bytes; at four bytes a pixel and `sw`
     pixels a row that is a run of rows, and the leftover is what starts the
     next one mid-row. Bands here are whole rows: the mid-pixel character
     comes from the channel rotation, which is kept exactly, not from the
     ragged ends. */
  const sections: BBSection[] = [];
  for (let i = 0; i < n; i++) {
    const ry = Math.floor(rand() * 1000);
    const rh = Math.floor(rand() * 1000);
    const rm = Math.floor(rand() * 1000);
    const p1 = Math.floor(rand() * 1000);
    const p2 = Math.floor(rand() * 1000);
    const p3 = Math.floor(rand() * 1000);

    const bytes = chunk * (20 + Math.floor((p1 * 81) / 100));
    const h = Math.max(1, Math.min(Math.floor(sh / 3), Math.floor(bytes / (4 * sw)) + 1));
    const y = Math.floor((ry * (sh - h)) / 1000);

    if (rm < 350) {
      /* Byte shift. Up to +/-800 bytes scaled by Intensity, decomposed into
         whole pixels and a channel rotation. */
      const total = Math.floor((p2 * 8 * intensity * scale) / 1000) - Math.floor((4 * intensity * scale));
      const q = total >= 0 ? Math.floor(total / 4) : -Math.floor((-total + 3) / 4);
      const rot = total - q * 4; // 0..3; q floors, so this never goes negative
      sections.push({ kind: "shift", y, h, q, rot });
    } else if (rm < 600) {
      /* Channel operations. Two exact swaps and a stand-in for the XOR: a
         fold table inverts the top of the range against the bottom, which is
         what a high-bit flip looks like without the discontinuity `table`
         cannot represent. */
      if (p2 < 666) {
        sections.push({ kind: "swap", y, h, which: p2 < 333 ? 0 : 1 });
      } else {
        sections.push({ kind: "fold", y, h, teeth: 2 + Math.floor((p3 * 4) / 1000) });
      }
    } else {
      /* Smear: a short source run repeated across the section. */
      const len = Math.max(2, 4 + Math.floor((p2 * 21) / 1000)) * Math.max(1, Math.floor(scale));
      const sx = Math.floor((p3 * Math.max(1, sw - len)) / 1000);
      sections.push({ kind: "smear", y, h, sx, len });
    }
  }

  /* Stage 2 — the directional staircase, which is what Diagonal drives and
   * what makes the frame read as Byte Bend at a glance.
   *
   * The worker shifted each row sideways by a quantised amount that grew
   * LINEARLY along the flow axis, and wrapped it at the frame edge:
   *
   *   perpShift = round(floor(i / stepRows) * rate)
   *   sx        = ((x - perpShift) % w + w) % w
   *
   * The fold is the whole look. Content runs off one side, reappears on the
   * other, and the seam reads as a hard chevron. What was here gave each zone
   * ONE constant shift, which is a band jump: no ramp, no fold, no chevron.
   *
   * A repeating linear ramp IS a sawtooth and a mirrored one IS a triangle,
   * so the displacement map is authored rather than derived from noise — one
   * period of flat slabs, tiled along the axis. Reflect — up then back down —
   * gives the chevrons. Repeat — up, hard reset — gives the sheared sawtooth.
   * The worker's rate was signed at random, so both belong, one roll per
   * zone. */
  const zoneCount = Math.max(2, Math.min(BB_ZONES_MAX, 4 + Math.floor((diagonal * 10) / 100)));
  const vertical = dir === "down" || dir === "up" || dir.startsWith("diagonal");
  const back = dir === "up" || dir === "left" || dir === "diagonal-up";
  /* The flow axis, and the one the shift runs along — always perpendicular. */
  const along = vertical ? sh : sw;
  const across = vertical ? sw : sh;

  /* The worker's rate cap: w * Intensity/100 * 0.14. Every zone's own rate is
     drawn inside +/- this, so it also bounds how far the wrap has to reach. */
  const amp = Math.max(1, Math.floor((across * intensity * 14) / 10000));

  /* Stair count. ChunkSize already means "how coarse", so it means it here
     too: a big chunk gives few, tall steps. This is the worker's stepRows,
     expressed as a count rather than a height because the slabs divide a
     period rather than the frame. */
  const stairs = Math.max(3, BB_STAIRS_MAX - Math.floor((chunk * 5) / 50));

  const zones: BBZone[] = [];
  for (let z = 0; z < zoneCount; z++) {
    /* Three draws whatever the zone does with them, so the stream never
       depends on a branch. */
    const rw = Math.floor(rand() * 1000);
    const rr = Math.floor(rand() * 1000);
    const rf = Math.floor(rand() * 1000);

    const a = Math.floor((along * z) / zoneCount);
    const b = Math.floor((along * (z + 1)) / zoneCount);

    /* Signed, in [-amp, amp). Written as one non-negative division and a
       subtraction: JS floors a negative quotient and Solidity truncates it. */
    const r0 = Math.floor((amp * rr) / 500) - amp;
    const rate = back ? -r0 : r0;
    if (rate === 0) continue;

    /* dim * (0.2 + r * 0.55) * Diagonal/100 — Diagonal is how tall a chevron
       is, and at zero it would collapse to nothing, so it has a floor. */
    let period = Math.floor((along * (200 + Math.floor((rw * 55) / 100)) * diagonal) / 100000);
    period = Math.max(8, Math.min(along, period));

    zones.push({ z, a, b, rate, period, reflect: rf < 500 });
  }

  /* Stage 3 — the shatter, over the fold.
   *
   * A displacement map that is CONSTANT inside a cell moves that cell rigidly
   * and leaves a hard seam at its border, which is a mirror broken and put
   * back slightly wrong. Quantising a ramp is what draws the edge. Cutting
   * `a*X + b*Y` into levels puts every boundary on a line `a*x + b*y = k`, so
   * the crack runs at the angle the weights choose. Two families at two
   * angles cross into shards; one drives the horizontal displacement and the
   * other the vertical, so no two cells slide the same way. */
  const ra = Math.floor(rand() * 1000);
  const rb = Math.floor(rand() * 1000);

  /* Cells across the frame. ChunkSize is coarseness everywhere else in this
     effect, so a big chunk gives few, large shards. Kept low deliberately:
     many small cells put the neighbours only a few pixels apart and the
     breaks stop reading as breaks. */
  const cells = Math.max(4, Math.min(10, 11 - Math.floor((chunk * 7) / 50)));
  /* How far a shard slides: a few percent of the short side at full
     Intensity. Further reads as a second displacement rather than a break. */
  const shard = Math.max(1, Math.floor((Math.min(sw, sh) * intensity * 6) / 10000));
  /* The two crack angles, kept off the axes and away from each other. */
  const wa = 250 + Math.floor((ra * 500) / 1000);
  const wb = 250 + Math.floor((rb * 500) / 1000);

  const sigX = Math.max(1, Math.floor(sw / SH_SLABS));
  const sigY = Math.max(1, Math.floor(sh / SH_SLABS));
  /* The ramp runs PAST the frame rather than flattening at it. Holding the end
     slabs constant across the blur margin is what bent every crack near the
     border: the blur pulls that flat region inward, the ramp becomes an S,
     and the level set of an S is a curve. Continuing the slope instead costs
     only the few cells the margin eats out of the 0..1 range. */
  const padX = sigX * 3;
  const padY = sigY * 3;

  /* The levels are SCRAMBLED, not a ramp. A monotonic table makes
     neighbouring cells differ by one step, which at ten cells is four pixels,
     and the whole thing reads as soft warping with no seam anywhere. Rolling
     each level puts unrelated offsets either side of a crack, which is what
     makes it a crack. */
  const tvA: number[] = [];
  const tvB: number[] = [];
  for (let i = 0; i < cells; i++) tvA.push(Math.floor(rand() * 1000));
  for (let i = 0; i < cells; i++) tvB.push(Math.floor(rand() * 1000));

  return {
    sections, vertical, amp, stairs, zones,
    shatter: {
      cells, shard, wa, wb, sigX, sigY, padX, padY,
      spanX: sw + padX * 2, spanY: sh + padY * 2, tvA, tvB,
    },
  };
}

/* Byte Bend, New: the echo. Databending's most recognisable artefact is an
 * audio effect run over an image's bytes: an echo adds a delayed copy of the
 * stream at a fraction of its level, and a sum past full scale does not clip,
 * it wraps — 250 + 20 is 14. So the frame is mixed with itself delayed 3% of
 * a row (later in the stream, so to the right) at gain 0.35, and the sum
 * folds round through a table: every value that would exceed white comes
 * back up from black, the solarised ghost streaks bent files are known for.
 * The mix is scaled into 0-1 first, (F + aE) / (1 + a), so the fold is a
 * plain table on it.
 *
 * Wherever bytes were moved: the shifted sections and the shearing staircase
 * zones, which together are most of the frame. Confined to the sections
 * alone, which are a pixel or two tall, it was invisible; across the zones it
 * recolours the bent picture into the wrapped palette of a corrupted file,
 * and that is the version that was chosen. */
/** The wrap: 0-1 stretched by 1.35, and what passes 1 starts again from 0. */
const BB_WRAP = Array.from({ length: 9 }, (_, k) => {
  const v = Math.floor((k * 1350) / 8);
  return fx((v > 1000 ? v - 1000 : v) / 1000, 3);
}).join(" ");

/** The palette of the echo without its ghost: on a flat colour the delayed
 *  copy equals the picture, so (F + aF) / (1 + a) is F and only the table is
 *  left. One primitive, so an Extreme token keeps the colours it had at Hard
 *  at no cost, where the ghost made it re-read the whole bend twice per band
 *  and stall for seconds. Until 28 Dec Extreme had no echo at all, and a piece
 *  that had been recoloured for fifty transfers went back to its own palette. */
const bbWrap = (from: string, to: string): string =>
  `<feComponentTransfer in="${from}" result="${to}"><feFuncR type="table" tableValues="${BB_WRAP}"/>` +
  `<feFuncG type="table" tableValues="${BB_WRAP}"/><feFuncB type="table" tableValues="${BB_WRAP}"/></feComponentTransfer>`;

function bbEcho(plan: ByteBendPlan, sw: number, sh: number): string {
  const d = Math.max(2, Math.floor((sw * 3) / 100));
  let bands = "", nodes = "";
  plan.sections.forEach((sec, i) => {
    if (sec.kind !== "shift") return;
    bands += `<feOffset in="bbW" dx="0" dy="0" x="0" y="${ix(sec.y)}" width="${ix(sw)}" height="${ix(sec.h)}" result="bbK${i}"/>`;
    nodes += `<feMergeNode in="bbK${i}"/>`;
  });
  for (const { z, a, b } of plan.zones) {
    bands += `<feOffset in="bbW" dx="0" dy="0" ` +
      (plan.vertical ? `x="0" y="${ix(a)}" width="${ix(sw)}" height="${ix(b - a)}"`
                     : `x="${ix(a)}" y="0" width="${ix(b - a)}" height="${ix(sh)}"`) +
      ` result="bbJ${z}"/>`;
    nodes += `<feMergeNode in="bbJ${z}"/>`;
  }
  if (!bands) return `<feOffset in="bbFin" dx="0" dy="0" result="${CHAIN_OUT}"/>`;
  return `<feOffset in="bbFin" dx="${ix(d)}" dy="0" result="bbX"/>` +
    `<feComposite in="bbFin" in2="bbX" operator="arithmetic" k2="0.741" k3="0.259" result="bbU"/>` +
    bbWrap("bbU", "bbW") +
    bands +
    `<feMerge result="${CHAIN_OUT}"><feMergeNode in="bbFin"/>${nodes}</feMerge>`;
}

const byteBend: Layer = {
  key: "byteBend",
  order: 2,
  emit(ctx: LayerContext): Emission {
    const { sw, sh } = ctx;
    const plan = planByteBend(ctx);
    if (!plan) return {};

    /* Every section reads the chain input and they are merged in band order,
       for the reason the staircase below is merged: a chained section asks for
       its input over its own band AND, for the composite, over the whole filter
       region, so nothing upstream is reused and ten of them re-rasterise
       everything beneath them ten times over. Byte Bend alone survived that;
       with Pixel Distortion's three turbulences underneath, a third of the
       parameter space never painted at all.

       The merge resolves overlaps the same way the sequential `over` did —
       later band wins — but a later section now damages the picture rather
       than an earlier section's damage. That only shows where two bands
       overlap, and it is the cost of the effect rendering at all. */
    let chain = "";
    const src = CHAIN_IN;
    let secs = "";
    let seams = "";
    /* The echo's ghost, the delayed copy, is only drawn up to Intensity 50,
       which is as far as Hard goes. Past it the wrapped palette stays and the
       ghost goes: see bbWrap. */
    const ghost = Math.round(ctx.n("byteBend", "intensity", 40)) <= 50;
    /* One row of the byte stream, in display units. */
    const row = Math.max(1, Math.round(ctx.scale));
    /* The rotated stream, built ONCE per channel rotation in use rather than
       once per section. A shifted section is the input moved q pixels with
       its channels rotated by r, plus — for r of 2 or 3 — the next pixel's
       bytes rotated in from one pixel further. Both matrices and the sum
       commute with a translation, so offset(ma(src) + offset(mb(src), -1), -q)
       is the section exactly, and every section of the same r can share the
       part in parentheses. That turns five primitives a section (two offsets,
       two matrices, a sum) and two a seam into one each, plus one to four per
       rotation used.

       It is the whole first-paint cost. On screen each primitive costs about
       a raster tile's work however thin its band, so halving the sections
       nearly halved the time a new Extreme state takes to appear: PTN-0013
       at 80, 2.3 s -> 1.25 s; PTN-0030, 0.92 -> 0.50. r 0 and 1 have no
       second matrix (BB_ZERO), so the rotated stream is one matrix there.
       bbGm<r> is the first matrix alone, which the seams read. */
    const rots = [...new Set(plan.sections.filter((sec) => sec.kind === "shift").map((sec) => (sec as { rot: number }).rot))].sort((a, b) => a - b);
    for (const r of rots) {
      const [ma] = BB_ROT[r]!;
      chain += `<feColorMatrix in="${src}" type="matrix" values="${ma}" result="bbGm${r}"/>`;
      /* The second matrix of a rotation by 2 or 3 (BB_ROT[r][1], the next
         pixel's bytes) is not emitted. It writes alpha 0, a filter result is
         premultiplied, and colour under alpha 0 is nothing: the matrix, the
         one-pixel offset and the sum that followed added transparent black
         to bbGm and returned it unchanged — in Chromium and in any renderer
         that keeps the spec's premultiplied results. Three primitives and a
         full-frame `arithmetic` pass per rotation, for a picture identical
         without them. The table keeps the pair, because it is what the byte
         stream says; making the overhang VISIBLE would need the second
         matrix to carry alpha, and that is a change to the artwork. */
    }
    plan.sections.forEach((sec, i) => {
      const { y, h } = sec;
      const band = ` x="0" y="${ix(y)}" width="${ix(sw)}" height="${ix(h)}"`;
      const out = `bbS${i}`;

      if (sec.kind === "shift") {
        const { q, rot } = sec;
        chain += `<feOffset in="bbGm${rot}" dx="${ix(-q)}" dy="0"${band} result="${out}"/>`;
        /* The stream wraps. Bytes run row after row, so a row shifted
           left by q pixels takes its last q from the START of the row below —
           a seam of the left edge's content one row up at the right edge, in
           the same channel rotation. Left alone the strip shows the unshifted
           picture, which no byte stream could produce. */
        if (q > 0) {
          const seam = ` x="${ix(sw - q)}" y="${ix(y)}" width="${ix(q)}" height="${ix(h)}"`;
          chain += `<feOffset in="bbGm${rot}" dx="${ix(sw - q)}" dy="${ix(-row)}"${seam} result="bbV${i}"/>`;
          seams += `<feMergeNode in="bbV${i}"/>`;
        }
      } else if (sec.kind === "swap") {
        chain += `<feColorMatrix in="${src}" type="matrix" ` +
          `values="${BB_SWAP[sec.which]}"${band} result="${out}"/>`;
      } else if (sec.kind === "fold") {
        const t: string[] = [];
        for (let k = 0; k <= sec.teeth; k++) t.push(k % 2 === 0 ? "0" : "1");
        const tv = t.join(" ");
        chain += `<feComponentTransfer in="${src}"${band} result="${out}">` +
          `<feFuncR type="table" tableValues="${tv}"/>` +
          `<feFuncG type="table" tableValues="${tv}"/>` +
          `<feFuncB type="table" tableValues="${tv}"/>` +
          `</feComponentTransfer>`;
      } else {
        /* feTile over a narrow subregion is exactly a short run repeated, and
           gives the hard repeating bars. */
        chain += `<feOffset in="${src}" dx="0" dy="0" x="${ix(sec.sx)}" y="${ix(y)}" ` +
          `width="${ix(sec.len)}" height="${ix(h)}" result="bbT${i}"/>` +
          `<feTile in="bbT${i}"${band} result="${out}"/>`;
      }

      /* Transparent outside its subregion, so the merge drops it into place
         without touching the rest of the picture. */
      secs += `<feMergeNode in="${out}"/>` + seams;
      seams = "";
    });

    /* Stage 1's result, which the staircase then shifts. Named only when there
       is something to name — `n` is at least three, but a section can still
       emit nothing if its band collapses. */
    let base = src;
    if (secs) {
      base = "bbSec";
      chain += `<feMerge result="${base}"><feMergeNode in="${src}"/>${secs}</feMerge>`;
    }

    /* A <linearGradient> cannot be handed to a filter (feImage takes no
     * internal references in Blink), but the slabs ARE the quantisation, so
     * the gradient and the `discrete` transfer the map would otherwise need
     * collapse into one construction.
     *
     * Every zone reads the SAME input — whatever stage 1 left — and they are
     * merged at the end, rather than each one compositing onto the previous.
     * The zones partition the axis, so nothing is lost: a zone only ever writes
     * inside its own band and reads only inside it, which is the same picture
     * either way.
     * Chaining them is what made this unusable. Each zone asked for its input
     * twice over two different rectangles — the band, for the offset, and the
     * whole filter region, for the composite — and with the next zone reading
     * that composite, no upstream result was ever reused. Cost roughly doubled
     * per zone on top of a ten-section stack: 148 ms through the first, 371
     * through the third, and past thirty seconds by the fourth, which is a
     * black frame. Reading a single cached result instead puts every case
     * under 200 ms. It only reproduces on a real Chromium build — playwright's
     * bundled headless shell paints all of them in half a second, so 420
     * random configurations came back clean before the channel was switched. */
    const { vertical, amp, stairs } = plan;
    let merge = "";

    for (const { z, a, b, rate, period, reflect } of plan.zones) {
      const slabs = reflect ? stairs * 2 - 2 : stairs;

      /* One period of the map, laid at the origin of the flow axis so every
         zone's tiling is phase-locked to the frame rather than to its own
         band — a tile rect that started at `a` would be clipped out of the
         filter region for the last zone and repeat a truncated period. */
      let ramp = "";
      let rampMerge = "";
      for (let k = 0; k < slabs; k++) {
        const g = bbRampLevel(k, stairs, reflect);
        const s0 = Math.floor((period * k) / slabs);
        const s1 = Math.floor((period * (k + 1)) / slabs);
        /* The channel the shift does NOT use is pinned to 128, so its selector
           reads a flat 0.5 and contributes nothing on the other axis. */
        const colour = vertical ? rgb(g, 128, 0) : rgb(128, g, 0);
        ramp += `<feFlood flood-color="${colour}" ` +
          (vertical
            ? `x="0" y="${ix(s0)}" width="${ix(sw)}" height="${ix(s1 - s0)}"`
            : `x="${ix(s0)}" y="0" width="${ix(s1 - s0)}" height="${ix(sh)}"`) +
          ` result="bbF${z}_${k}"/>`;
        rampMerge += `<feMergeNode in="bbF${z}_${k}"/>`;
      }

      const unit = vertical
        ? ` x="0" y="0" width="${ix(sw)}" height="${ix(period)}"`
        : ` x="0" y="0" width="${ix(period)}" height="${ix(sh)}"`;
      const zone = vertical
        ? ` x="0" y="${ix(a)}" width="${ix(sw)}" height="${ix(b - a)}"`
        : ` x="${ix(a)}" y="0" width="${ix(b - a)}" height="${ix(sh)}"`;
      /* Padded by the rate cap, which is the furthest the displacement can
         reach past an edge. Tiling three frames wide to serve a fifty pixel
         reach cost 3.6s of first paint at 719x949 against 0.6 for this. */
      const wrap = vertical
        ? ` x="${ix(-amp)}" y="${ix(a)}" width="${ix(sw + amp * 2)}" height="${ix(b - a)}"`
        : ` x="${ix(a)}" y="${ix(-amp)}" width="${ix(b - a)}" height="${ix(sh + amp * 2)}"`;

      chain += ramp +
        `<feMerge${unit} result="bbR${z}">${rampMerge}</feMerge>` +
        `<feTile in="bbR${z}"${zone} result="bbM${z}"/>` +
        /* The wrap. Tiling the band is the worker's modulo: whatever the shift
           pushes off one edge is already waiting at the other. Without it SVG
           samples outside the input as transparent and the fold reads as a torn
           hole instead of a seam. */
        `<feOffset in="${base}" dx="0" dy="0"${zone} result="bbZ${z}"/>` +
        `<feTile in="bbZ${z}"${wrap} result="bbW${z}"/>` +
        /* Doubled because feDisplacementMap shifts by (C - 0.5) * scale, and the
           ramp runs the full 0..1, so half of `scale` is the reach either way. */
        `<feDisplacementMap in="bbW${z}" in2="bbM${z}" scale="${ix(rate * 2)}" ` +
        `xChannelSelector="R" yChannelSelector="G"${zone} result="bbY${z}"/>`;
      /* Painted in band order under a single merge, which is the same
         compositing the per-zone `over` did — each band is transparent outside
         its own subregion. */
      merge += `<feMergeNode in="bbY${z}"/>`;
    }

    /* `base` goes down first so the bands that rolled a zero rate, and the strip
       a shifted band vacates, still show what stage 1 left there. With no zone
       shifted at all there is nothing to merge and this is just a rename. */
    chain += merge
      ? `<feMerge result="bbStair"><feMergeNode in="${base}"/>${merge}</feMerge>`
      : `<feOffset in="${base}" dx="0" dy="0" result="bbStair"/>`;

    /* The shatter's ramps. X and Y are built once, as slabs blurred back into
       a ramp — the same construction Slit Scan uses, for the same reason: a
       filter cannot be handed a <linearGradient>. The slabs are coarse and the
       blur does the smoothing, because a ramp quantised straight off 16 steps
       puts a visible staircase on every crack. */
    const { wa, wb, sigX, sigY, padX, padY, spanX, spanY, shard } = plan.shatter;

    /* Each ramp varies along ONE axis, so it is built on a strip SH_STRIP
       units thick and laid across the frame by feTile, rather than as
       full-frame slabs under a full-frame merge and a full-frame blur. The
       blur runs along the strip, so every row (or column) of the tiled ramp
       holds exactly the values the full-frame one did; what goes is two
       merges and two three-box blurs over the whole filter region, which
       were a third of Byte Bend's software frame. The strips sit at the
       frame's own origin, inside the filter region: a strip in the margin
       above the picture would be clipped away before it could be tiled. */
    let slabs = "";
    let mx = "";
    let my = "";
    for (let i = 0; i < SH_SLABS; i++) {
      const g = Math.floor((255 * i) / (SH_SLABS - 1));
      const x0 = Math.floor((spanX * i) / SH_SLABS) - padX;
      const x1 = Math.floor((spanX * (i + 1)) / SH_SLABS) - padX;
      const y0 = Math.floor((spanY * i) / SH_SLABS) - padY;
      const y1 = Math.floor((spanY * (i + 1)) / SH_SLABS) - padY;
      slabs += `<feFlood flood-color="${rgb(g, 0, 0)}" x="${ix(x0)}" y="0" ` +
        `width="${ix(x1 - x0)}" height="${ix(SH_STRIP)}" result="shX${i}"/>` +
        `<feFlood flood-color="${rgb(0, g, 0)}" x="0" y="${ix(y0)}" ` +
        `width="${ix(SH_STRIP)}" height="${ix(y1 - y0)}" result="shY${i}"/>`;
      mx += `<feMergeNode in="shX${i}"/>`;
      my += `<feMergeNode in="shY${i}"/>`;
    }
    const stripX = ` x="${ix(-padX)}" y="0" width="${ix(spanX)}" height="${ix(SH_STRIP)}"`;
    const stripY = ` x="0" y="${ix(-padY)}" width="${ix(SH_STRIP)}" height="${ix(spanY)}"`;
    const span = ` x="${ix(-padX)}" y="${ix(-padY)}" width="${ix(spanX)}" height="${ix(spanY)}"`;

    /* feFuncR discrete with n values maps each 1/n of the input range to one
       of them, so n is the cell count. */
    const tvA = plan.shatter.tvA.map((v) => fx(v / 1000, 3));
    const tvB = plan.shatter.tvB.map((v) => fx(v / 1000, 3));

    chain += slabs +
      `<feMerge${stripX} result="shXr">${mx}</feMerge>` +
      `<feGaussianBlur in="shXr" stdDeviation="${ix(sigX)} 0"${stripX} result="shXb"/>` +
      `<feTile in="shXb"${span} result="shXs"/>` +
      `<feMerge${stripY} result="shYr">${my}</feMerge>` +
      `<feGaussianBlur in="shYr" stdDeviation="0 ${ix(sigY)}"${stripY} result="shYb"/>` +
      `<feTile in="shYb"${span} result="shYs"/>` +
      /* X in red and Y in green of ONE image (disjoint channels on opaque
         ramps, so the screen is their sum exactly), and one matrix then takes
         both weighted sums off it: wa*X + (1-wa)*Y into red, and into green
         wb*X + (1-wb)*(1-Y) — the second family runs against the first, or
         both sets of cracks lean the same way and the cells come out as
         stripes rather than shards. */
      `<feBlend in="shXs" in2="shYs" mode="screen" result="shXY"/>` +
      `<feColorMatrix in="shXY" type="matrix" values="` +
      `${fx(wa / 1000, 3)} ${fx((1000 - wa) / 1000, 3)} 0 0 0  ` +
      `${fx(wb / 1000, 3)} ${fx(-(1000 - wb) / 1000, 3)} 0 0 ${fx((1000 - wb) / 1000, 3)}  ` +
      `0 0 0 0 0  0 0 0 0 1" result="shP"/>` +
      `<feComponentTransfer in="shP" result="shMap">` +
      `<feFuncR type="discrete" tableValues="${tvA.join(" ")}"/>` +
      `<feFuncG type="discrete" tableValues="${tvB.join(" ")}"/></feComponentTransfer>` +
      `<feDisplacementMap in="bbStair" in2="shMap" scale="${ix(shard * 2)}" ` +
      `xChannelSelector="R" yChannelSelector="G" result="shOut"/>` +
      /* Over the unshattered frame: a shard at the border samples from outside
         the picture, which SVG returns as transparent, and a transparent shard
         is a hole rather than a break. */
      `<feComposite in="shOut" in2="bbStair" operator="over" result="bbFin"/>` +
      (ghost ? bbEcho(plan, sw, sh) : bbWrap("bbFin", CHAIN_OUT));
    return { baseFilter: chain };
  },
};

/** Sobel edge detection plus a blur, which is what the loop computed by hand.
 *
 *  Traced off the picture as displayed, not off SRC: the edges have to be the
 *  edges that are on screen. With Slit Scan on, an SRC-traced outline glows
 *  around a wave that has slid out from under it. */
export function planEdgeGlow(ctx: PlanContext): { tint: string; icept: number; floodA: number; grow: number; blur: number; haloH: number } {
  const strength = ctx.n("edgeGlow", "strength", 50);
  const thickness = ctx.n("edgeGlow", "thickness", 2);
  const colour = ctx.s("edgeGlow", "color", "cyan");
  const TINT: Record<string, string> = {
    cyan: "#00e5ff", magenta: "#ff2ebd", green: "#39ff88", white: "#ffffff",
  };
  const tint = TINT[colour] ?? TINT.cyan!;
  /* Strength moved off the alpha gain and onto a THRESHOLD, which is what
     actually decides how heavy this reads. The gain was 2 + strength/10, up
     to 12, applied to an alpha of R+G+B — so a mild edge summing to 0.1 per
     channel arrived as 0.3 and saturated at any strength over 10. On artwork
     that is line work end to end, every hatch, brick and wire cleared that
     bar, the screen blend laid near-solid cyan over the whole frame, and the
     picture underneath disappeared. Thinning the blur did nothing to it: the
     wash was full-strength coverage, not a wide halo.

     So: weight the response by luminance rather than summing it (a grey edge
     of magnitude m now arrives as m, not 3m), hold the gain at a constant 6,
     and cut everything below -intercept/slope to nothing. Strength slides
     that cut — it buys more edges rather than more saturation — and rides the
     flood's opacity for brightness.

     The cut has come down twice from the 0.11-0.03 that first answered the
     wash: that kept only the hardest contours and read as barely there, and
     0.056-0.015 was still weak. 0.028-0.0075, with the tint carrying more
     opacity behind it. Half again below this the outlines start closing back
     into a fill, so this is about as far as the threshold goes. */
  /* Thickness raises the cut as well as widening the line, and it has to.
     Dilating every contour on artwork that is line work end to end merges
     them into a fill — measured, radius 1 alone took the lit area from 38% of
     the frame to 80%, which is the wash the threshold exists to prevent. A
     thick outline therefore traces FEWER edges: the two terms trade against
     each other and the lit area stays bounded while the strokes visibly
     widen. */
  const icept = -(230 - Math.floor(strength * 5 / 4) + thickness * 12);
  /* From faint at the bottom of the slider to half solid at the top. It ran
     600 to 1000, so a Slight outline was already two thirds as bright as a
     Peak one and the decay could not be seen; then 200 to 1000 with twice this
     halo at twice its gain, which flooded a Peak piece with one colour. The
     owner asked for half of that (28 Dec): these three numbers add half the
     light at every stage, measured on four artworks. */
  const floodA = 200 + strength * 3;
  /* Thickness had no visible effect because it only ever set the glow blur,
     and the merge at the end put the SHARP line back on top at full opacity —
     so the line's width never changed and all thickness could do was add a
     faint halo. Two things fix it: grow the mask, and stop re-merging the
     sharp copy over the grown one.
     feMorphology is the obvious way to grow a mask and is wrong here. It
     widens in whole pixels, and on artwork that is line work end to end a
     radius of 1 merges neighbouring contours into a fill — measured, it took
     the lit area from 38% of the frame to 80%, which is the wash the
     threshold exists to prevent, and no amount of extra cut bought it back.
     Blurring the mask and re-thresholding grows it continuously instead, so
     the width follows the slider without the merge. */
  const grow = thickness * 0.30 * ctx.scale;
  const blur = thickness * 0.30 * ctx.scale;
  /* Hundredths of a pixel. */
  const haloH = Math.floor((thickness * strength * Math.round(100 * ctx.scale)) / 100);
  return { tint, icept, floodA, grow, blur, haloH };
}

const edgeGlow: Layer = {
  key: "edgeGlow",
  order: 2,
  additive: true,
  samplesTreated: true,
  emit(ctx: LayerContext): Emission {
    const { tint, icept, floodA, grow, blur, haloH } = planEdgeGlow(ctx), strength = ctx.n("edgeGlow", "strength", 50);

    return {
      defs:
        `<filter id="egF" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">` +
        `<feConvolveMatrix in="SourceGraphic" order="3" preserveAlpha="true" kernelMatrix="0 -1 0 -1 4 -1 0 -1 0" result="egRaw"/>` +
        `<feColorMatrix in="egRaw" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.2126 0.7152 0.0722 0 0" result="egA"/>` +
        /* thousandths, divided back only so fx can rescale it — the value is an
           exact integer either side of the round trip, so the two ports agree */
        `<feComponentTransfer in="egA" result="egM"><feFuncA type="linear" slope="6" intercept="${fx(icept / 1000, 3)}"/></feComponentTransfer>` +
        /* Grow: blur the mask, then re-cut it. The re-cut is what makes this a
           widening rather than a fade — without it the mask just gets dimmer at
           the edges and the line looks blurred instead of thicker. */
        `<feGaussianBlur in="egM" stdDeviation="${fx(grow, 2)}" result="egMB"/>` +
        `<feComponentTransfer in="egMB" result="egMW"><feFuncA type="linear" slope="3" intercept="-0.55"/></feComponentTransfer>` +
        `<feFlood flood-color="${tint}" flood-opacity="${fx(floodA / 1000, 3)}" result="egC"/>` +
        `<feComposite in="egC" in2="egMW" operator="in" result="egL"/>` +
        `<feGaussianBlur in="egL" stdDeviation="${fx(blur)}" result="egB"/>` +
        /* egB alone. Merging the sharp `egL` back over its own blur is what hid
           thickness in the first place: the crisp line always painted on top at
           full opacity, so widening anything underneath it changed nothing you
           could see. */
        /* And the light the line throws, wider and brighter as Strength
           climbs: what tells a Peak outline from a Slight one at a glance. */
        `<feGaussianBlur in="egL" stdDeviation="${fxDiv(haloH, 100, 2)}" result="egHb"/>` +
        `<feComponentTransfer in="egHb" result="egH"><feFuncA type="linear" slope="${fxDiv(100 + strength, 100, 2)}"/></feComponentTransfer>` +
        `<feMerge><feMergeNode in="egH"/><feMergeNode in="egB"/></feMerge></filter>`,
      overlay: `\n  <g data-l="edgeGlow" style="mix-blend-mode:screen" opacity="${fxDiv(ctx.additive, 1000, 3)}"><use href="${ctx.srcFull}" filter="url(#egF)"/></g>`,
    };
  },
};

/* A reflected <use> under a clip. Structural, so it is exact.
 *
 * The reflection carries the same look the base picture does. Reflecting raw
 * SRC left a whole slab of the frame untreated — with Slit Scan on, one side of
 * the fold had the wave and the other did not — and it is also why the mask
 * layers came apart: Mirror REPLACES that slab rather than sitting over it, so
 * it has to be part of what #srcT resolves to. It is defined once as #mirPic
 * and referenced twice, here and there. */
/** Where Mirror folds. Kaleidoscope folds both ways about the middle (see
 *  the emitter); the other modes reflect the near side across `cut`. */
export type MirrorPlan =
  | { readonly mode: "kaleidoscope" }
  | { readonly mode: "fold"; readonly horiz: boolean; readonly cut: number };

export function planMirror(ctx: PlanContext): MirrorPlan {
  const mode = ctx.s("mirror", "mode", "horizontal");
  if (mode === "kaleidoscope") return { mode };
  const pos = clamp(ctx.n("mirror", "position", 50), 5, 95) / 100;
  const horiz = mode !== "vertical";
  return { mode: "fold", horiz, cut: Math.round((horiz ? ctx.sw : ctx.sh) * pos) };
}

const mirror: Layer = {
  key: "mirror",
  order: 1,
  /* For layerLook: the reflection is the picture, so it needs the chain. */
  crtAware: true,
  emit(ctx: LayerContext): Emission {
    const { sw, sh, layerLook, laneLook } = ctx;
    const plan = planMirror(ctx);

    const clipId = ctx.id("c", 0);
    let rect: string;
    /* The body is built for both looks: #mirPic paints with the full look —
       the fold is where a missing wave is visible — and #mirPicL is its
       chain-less twin for the lite #srcT gate, so a mask still lands on the
       slab the reflection covers without re-evaluating the chain per gate. */
    let body: (look: string) => string;
    if (plan.mode === "kaleidoscope") {
      /* Folded both ways about the middle: the top left quarter as it is, and
         its reflection in the other three. All four are drawn, each clipped to
         its own quarter, so together they cover the frame (build.ts drops the
         picture beneath) for one frame's worth of the look. A quarter runs
         2 px under the ones painted after it, or the clips' soft edges would
         meet over nothing and leave a hairline cross. Until 28 Dec this was a
         single 180° turn of the whole picture, which is not a kaleidoscope:
         nothing in it met its own reflection. */
      const cx = Math.floor(sw / 2), cy = Math.floor(sh / 2);
      const quarters: [number, number, number, number, string][] = [
        [0, 0, cx + 2, cy + 2, ""],
        [cx, 0, sw - cx, cy + 2, `${ix(sw)},0) scale(-1,1)`],
        [0, cy, cx + 2, sh - cy, `0,${ix(sh)}) scale(1,-1)`],
        [cx, cy, sw - cx, sh - cy, `${ix(sw)},${ix(sh)}) scale(-1,-1)`],
      ];
      const turned = (look: string) => quarters.map(([, , , , xf], n) =>
        `<g clip-path="url(#${ctx.id("c", n)})"><use href="${SRC}"${look}${xf && ` transform="translate(${xf}"`}/></g>`).join("");
      return {
        defs: quarters.map(([x, y, w, h], n) =>
            `<clipPath id="${ctx.id("c", n)}"><rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}"/></clipPath>`).join("") +
          `<g id="${MIRROR_PIC.slice(1)}">${turned(layerLook)}</g>` +
          `<g id="${MIRROR_PIC_LITE.slice(1)}">${turned(laneLook)}</g>`,
        overlay: `\n  <g data-l="mirror"><use href="${MIRROR_PIC}"/></g>`,
      };
    } else {
      const { horiz, cut } = plan;
      rect = horiz
        ? `x="${ix(cut)}" y="0" width="${ix(sw - cut)}" height="${ix(sh)}"`
        : `x="0" y="${ix(cut)}" width="${ix(sw)}" height="${ix(sh - cut)}"`;
      const xf = horiz
        ? `translate(${ix(2 * cut)},0) scale(-1,1)`
        : `translate(0,${ix(2 * cut)}) scale(1,-1)`;
      body = (look) => `<use href="${SRC}"${look} transform="${xf}"/>`;
    }

    return {
      defs: `<clipPath id="${clipId}"><rect ${rect}/></clipPath>` +
        `<g id="${MIRROR_PIC.slice(1)}" clip-path="url(#${clipId})">${body(layerLook)}</g>` +
        `<g id="${MIRROR_PIC_LITE.slice(1)}" clip-path="url(#${clipId})">${body(laneLook)}</g>`,
      overlay: `\n  <g data-l="mirror"><use href="${MIRROR_PIC}"/></g>`,
    };
  },
};

/** Horizontal bands offset sideways with chroma bleed — the same construction
 *  the loop used, expressed as clips instead of index arithmetic. */
export interface VhsPlan {
  /** Color Bleed, 0-100: red and blue each slide (bleed / 100) * 4 apart. */
  readonly bleed: number;
  readonly bands: readonly { readonly y: number; readonly h: number; readonly dx: number }[];
}

export function planVhs(ctx: PlanContext): VhsPlan {
  const { sh } = ctx;
  const intensity = ctx.n("vhsTracking", "intensity", 40);
  const count = Math.max(1, Math.round(ctx.n("vhsTracking", "bands", 4)));
  const bleed = ctx.n("vhsTracking", "bleed", 50);
  const rand = lehmer(count * 977 + intensity * 31 + 7);
  const shift = (intensity / 100) * 60 * ctx.scale;
  const bands = [];
  for (let i = 0; i < count; i++) {
    const y = Math.round(rand() * sh);
    const h = Math.max(2, Math.round(sh * (0.01 + rand() * 0.06)));
    const dx = (rand() - 0.5) * 2 * shift;
    bands.push({ y, h, dx });
  }
  return { bleed, bands };
}

/* VHS Tracking, New: a tape, not a few shifted strips.
 *
 * What makes a frame read as VHS is the way the format records it, and every
 * part of it is a filter graph that never reads a pixel:
 *
 * COLOUR-UNDER. VHS records luma at ~3 MHz and colour at a sixth of that, on
 * a carrier under it. So the picture is split into luma and chroma (the
 * picture minus its luma, around 0.5): chroma is blurred six times wider than
 * luma and delayed to the right, which is the colour bleeding off every edge;
 * luma is softened, then edge-enhanced the way decks did it, (1+k)Y - kBlur(Y),
 * which rings — a light halo beside every dark edge. Added back, and nothing
 * else: no saturation cut and no black lift. A tape's milky, faded colour
 * read as a wash over the whole artwork, and the piece's palette is not
 * this effect's to change.
 *
 * TIME BASE ERROR. Each line arrives a little early or late: noise that is
 * flat along a line (turbulence with x-frequency 0) displaces whole lines
 * sideways — fine and per line, a ragged edge. A low frequency at four
 * times the amplitude swam the whole frame like a broken corrector. In the last 3% of the frame the heads switch and the lines skew
 * hard right, four flat slabs over the jitter map.
 *
 * Both go into the base chain, so the whole picture is on tape and everything
 * that samples the treated picture sees it.
 *
 * TRACKING. The bands keep their places and offsets, but are torn line by
 * line as a mistracked head reads them, and keep the old channel split —
 * their colour untouched, for the same reason. Over them and over the head switch, dropouts: sparse
 * white streaks, a static noise field jumped between eight offsets like CRT's
 * snow — it flickers without re-running a filter.
 *
 * Every number is a fraction of integers (fxDiv), scaled by the display
 * scale in thousandths, which is the identity on chain. */
const VHS_SNOW = [0, 5, 2, 7, 4, 1, 6, 3];
/** Width, in user units, of the turbulence column the tear's line noise is
 *  tiled from. Any width gives the same pixels (checked at 1 and 4); 4 keeps
 *  the tile several device pixels wide at every display scale. The tape's
 *  jitter turbulence (vJ0) has x-frequency 0 too, but tiling it measured
 *  neutral to slower: it is one octave, and the tile adds a primitive inside
 *  the base chain, which every chain reference pays again. */
const VHS_COL = 4;

/** A picture's chroma around 0.5: the picture minus its Rec.601 luma. */
const LUMA_TO_CHROMA =
  "0.701 -0.587 -0.114 0 0.5  -0.299 0.413 -0.114 0 0.5  -0.299 -0.587 0.886 0 0.5  0 0 0 1 0";

function vhsTape(ctx: LayerContext, I: number, B: number): string {
  const { sh } = ctx;
  const k = Math.round(ctx.scale * 1000);
  const u = (num: number, den: number, d = 2) => fxDiv(k * num, den * 1000, d);
  const hb = Math.max(4, Math.floor((sh * 3) / 100));
  const q = fxDiv(10 * (20 + I), 48 * (60 + I), 3);
  const qi = fxDiv(48 * (60 + I) - 10 * (20 + I), 96 * (60 + I), 3);
  let slabs = "", merge = `<feMergeNode in="vJm"/>`;
  for (let j = 0; j < 4; j++) {
    const y0 = sh - hb + Math.floor((hb * j) / 4);
    const y1 = j === 3 ? sh + hb : sh - hb + Math.floor((hb * (j + 1)) / 4);
    const g = Math.floor((255 * (5 + j)) / 8);
    slabs += `<feFlood flood-color="${rgb(g, 128, 0)}" x="-50%" y="${ix(y0)}" width="200%" height="${ix(y1 - y0)}" result="vH${j}"/>`;
    merge += `<feMergeNode in="vH${j}"/>`;
  }
  return (
    `<feColorMatrix in="${CHAIN_IN}" type="matrix" values="${LUMA_ROWS}" result="vY"/>` +
    `<feGaussianBlur in="vY" stdDeviation="${u(6, 10)} 0" result="vYs"/>` +
    `<feGaussianBlur in="vYs" stdDeviation="${u(16, 10)} 0" result="vYb"/>` +
    `<feComposite in="vYs" in2="vYb" operator="arithmetic" k2="${fxDiv(1900, 1000, 3)}" k3="${fxDiv(-900, 1000, 3)}" result="vYr"/>` +
    `<feColorMatrix in="${CHAIN_IN}" type="matrix" values="${LUMA_TO_CHROMA}" result="vC"/>` +
    `<feGaussianBlur in="vC" stdDeviation="${u(10000 + 500 * B, 10000)} 0" result="vCb"/>` +
    `<feOffset in="vCb" dx="${u(2500 * B, 100000)}" dy="0" result="vCo"/>` +
    `<feComposite in="vYr" in2="vCo" operator="arithmetic" k2="1" k3="1" k4="-0.5" result="vT"/>` +
    `<feTurbulence type="fractalNoise" baseFrequency="0 0.45" numOctaves="1" seed="4" result="vJ0"/>` +
    `<feColorMatrix in="vJ0" type="matrix" values="1 0 0 0 0  0 0 0 0 0.5  0 0 0 0 0  0 0 0 0 1" result="vJ1"/>` +
    `<feComponentTransfer in="vJ1" result="vJm"><feFuncR type="linear" slope="${q}" intercept="${qi}"/></feComponentTransfer>` +
    slabs + `<feMerge result="vJ">${merge}</feMerge>` +
    `<feDisplacementMap in="vT" in2="vJ" scale="${u(200 * (60 + I), 1000)}" xChannelSelector="R" yChannelSelector="G" result="${CHAIN_OUT}"/>`
  );
}

const vhsTracking: Layer = {
  key: "vhsTracking",
  order: 2,
  /* The bands paint copies of the picture, so they take the lane look. */
  readsLook: true,
  emit(ctx: LayerContext): Emission {
    const { sw, sh } = ctx;
    const { bleed, bands } = planVhs(ctx);
    const I = Math.round(ctx.n("vhsTracking", "intensity", 40));

    let defs = "";
    const k = Math.round(ctx.scale * 1000);
    const u = (num: number, den: number, d = 2) => fxDiv(k * num, den * 1000, d);
    /* The tear: lines thrown sideways and the bleed split. */
    defs +=
      `<filter id="vhsT" color-interpolation-filters="sRGB">` +
      /* x-frequency 0: the noise is constant along every line, so one narrow
         column of it tiled across the region IS the field, pixel for pixel,
         and the turbulence (two octaves, the costliest primitive per pixel in
         software) is evaluated on a column instead of the frame. */
      `<feTurbulence type="fractalNoise" baseFrequency="0 0.35" numOctaves="2" seed="5" x="0" width="${VHS_COL}" result="tNc"/>` +
      `<feTile in="tNc" result="tN"/>` +
      `<feColorMatrix in="tN" type="matrix" values="1 0 0 0 0  0 0 0 0 0.5  0 0 0 0 0  0 0 0 0 1" result="tM"/>` +
      `<feDisplacementMap in="SourceGraphic" in2="tM" scale="${u(400 * (400 + 16 * I), 30000)}" xChannelSelector="R" yChannelSelector="G" result="tD"/>` +
      `<feColorMatrix in="tD" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="tR"/>` +
      `<feOffset in="tR" dx="${fxDiv(4 * bleed, 100, 1)}" dy="0" result="tRo"/>` +
      `<feColorMatrix in="tD" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="tG"/>` +
      `<feColorMatrix in="tD" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="tB"/>` +
      `<feOffset in="tB" dx="${fxDiv(-4 * bleed, 100, 1)}" dy="0" result="tBo"/>` +
      `<feBlend in="tRo" in2="tG" mode="screen" result="tRG"/>` +
      `<feBlend in="tRG" in2="tBo" mode="screen"/></filter>` +
      /* Dropouts: long thin white streaks, sparse. */
      `<filter id="vhsN" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
      `<feTurbulence type="fractalNoise" baseFrequency="0.025 0.9" numOctaves="2" seed="9" result="nN"/>` +
      `<feColorMatrix in="nN" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  10 0 0 0 -6.2"/></filter>`;

    const hb = Math.max(4, Math.floor((sh * 3) / 100));
    let all = `<rect x="0" y="${ix(sh - hb)}" width="${ix(sw)}" height="${ix(hb)}"/>`;
    /* One filtered group for every band. A filter per band is 30-40% faster
       (each is culled to its clip) but Chromium then computes the tear's noise
       at another phase, so its lines land elsewhere: a visual change, not
       taken. A clip around the group over the bands' rows is exact but
       measured no faster, CPU or live. */
    let overlay = `\n  <g data-l="vhs"><g filter="url(#vhsT)">`;
    for (let i = 0; i < bands.length; i++) {
      const { y, h, dx } = bands[i]!;
      const id = ctx.id("b", i);
      defs += `<clipPath id="${id}"><rect x="0" y="${ix(y)}" width="${ix(sw)}" height="${ix(h)}"/></clipPath>`;
      all += `<rect x="0" y="${ix(y)}" width="${ix(sw)}" height="${ix(h)}"/>`;
      overlay += `<g clip-path="url(#${id})"><g${ctx.laneLook}><use href="${SRC}" transform="translate(${fx(dx, 1)},0)"/></g></g>`;
    }
    const allId = ctx.id("a");
    defs += `<clipPath id="${allId}">${all}</clipPath>`;
    const vals = VHS_SNOW.map((n) => `0,-${ix(Math.floor((sh * n) / 8))}`).join(";");
    overlay += `</g><g clip-path="url(#${allId})" style="mix-blend-mode:screen" opacity="${fxDiv(8500, 10000)}">` +
      `<g style="will-change:transform"><rect width="${ix(sw)}" height="${ix(sh * 2)}" filter="url(#vhsN)"/>` +
      `<animateTransform attributeName="transform" type="translate" values="${vals}" dur="0.5s" calcMode="discrete" repeatCount="indefinite"/>` +
      `</g></g></g>`;
    return { defs, overlay, baseFilter: vhsTape(ctx, I, bleed) };
  },
};

/** N rectangular windows showing the image offset — exactly what the loop did,
 *  minus the per-pixel copy. */
/* Block Corrupt and Partial Glitch — rectangles copied to the wrong place.
 *
 * These two are the best-suited effects in the set: every operation the worker
 * performed is a rectangle sampled from one place and drawn in another, which
 * is exactly a <clipPath> and a transformed <use>. Nothing is approximated
 * here, and one worry about the port turns out not to apply — the worker read
 * each block from a pristine copy and wrote it into the output, so a later
 * block overwrote an earlier one where they overlapped. `<use href="#srcImg">`
 * also samples the untouched image, and SVG paints in document order, so
 * overlaps resolve identically.
 *
 * They shared one function before this, which emitted a displaced copy and
 * nothing else. That is one of Block Corrupt's six modes and none of what makes
 * Partial Glitch a separate effect, so the two rendered as the same thing at
 * different sizes.
 */

/** Every block takes the same number of draws whatever mode it rolls, so the
 *  stream cannot depend on a branch. */
const BC_DRAWS_NOTE = 0;

/** Emitted elements are bounded rather than the block count, because a stutter
 *  block is worth up to five of them. Checked once per block, not per stamp: a
 *  stutter run cut off half way through is worse than a slightly loose cap, and
 *  it is one more thing for the two implementations to disagree about. */
const BLK_ELEMENTS_MAX = 260;

/** One painted Block Corrupt element. Ops paint in sequence, later over
 *  earlier, each a rectangle of the untouched source:
 *
 *    shift   the source translated by (dx, dy) inside the rect — stutter
 *            stamps and displaced blocks are both this
 *    column  one source column at `col` smeared across the rect
 *    grid    the rect's own top-left tw x th patch tiled across it
 *    mirror  the source reflected about the rect's vertical centre line */
export type BlockOp =
  | { readonly kind: "shift"; readonly id: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly dx: number; readonly dy: number }
  | { readonly kind: "column"; readonly id: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly col: number }
  | { readonly kind: "grid"; readonly id: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly tw: number; readonly th: number }
  | { readonly kind: "mirror"; readonly id: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/** Block Corrupt: six modes, and a size drawn from three very uneven buckets —
 *  20% huge, 30% medium, 50% small — which is what gives the scatter of slabs
 *  and confetti rather than a field of same-sized squares. */
export function planBlockCorrupt(ctx: PlanContext): BlockOp[] {
  const { sw, sh, scale } = ctx;
  const density = ctx.n("blockCorrupt", "density", 40);
  const maxSize = ctx.n("blockCorrupt", "maxSize", 30);
  const spread = ctx.n("blockCorrupt", "spread", 60);
  const seed = ctx.n("blockCorrupt", "seed", 17) || 17;
  const rand = lehmer(seed * 911 + 17);

  const n = Math.min(140, Math.max(1, Math.floor((density * 12) / 10)));
  const cap = Math.floor(maxSize * scale);
  const huge = Math.floor((Math.min(sw, sh) * 15) / 100);

  const ops: BlockOp[] = [];
  let used = 0;

  for (let i = 0; i < n; i++) {
    /* Eight draws a block, always, whatever the mode does with them. */
    const rb = Math.floor(rand() * 1000);
    const rw = Math.floor(rand() * 1000);
    const rh = Math.floor(rand() * 1000);
    const rx = Math.floor(rand() * 1000);
    const ry = Math.floor(rand() * 1000);
    const rm = Math.floor(rand() * 1000);
    const ra = Math.floor(rand() * 1000);
    const rbb = Math.floor(rand() * 1000);
    if (used >= BLK_ELEMENTS_MAX) continue;

    /* 20% huge, 30% medium, 50% small. maxSize stays the pivot so the slider
       still means something; the huge bucket is additionally held under 15% of
       the frame, as the worker did. */
    let w: number, h: number;
    if (rb < 200) {
      w = Math.min(huge, cap * 2 + Math.floor((rw * cap * 2) / 1000));
      h = Math.min(huge, cap + Math.floor((rh * cap * 2) / 1000));
    } else if (rb < 500) {
      w = Math.max(3, Math.floor((cap * (600 + Math.floor((rw * 900) / 1000))) / 1000));
      h = Math.max(3, Math.floor((cap * (600 + Math.floor((rh * 900) / 1000))) / 1000));
    } else {
      w = Math.max(2, Math.floor((cap * Math.floor((rw * 500) / 1000)) / 1000));
      h = Math.max(2, Math.floor((cap * Math.floor((rh * 500) / 1000)) / 1000));
    }
    if (w > sw) w = sw;
    if (h > sh) h = sh;

    const x = Math.floor((rx * (sw - w)) / 1000);
    const y = Math.floor((ry * (sh - h)) / 1000);
    const id = `bk${i}`;

    /* The six modes, at the worker's cut-offs. */
    if (rm < 350 || (rm >= 350 && rm < 550)) {
      /* Stutter: the same patch stamped 2-5 times, side by side or stacked.
         Each stamp is translated by a whole block, so it samples the same
         source rectangle rather than sliding along the picture. */
      const across = rm < 350;
      const reps = 2 + Math.floor((ra * 4) / 1000);
      for (let k = 0; k < reps; k++) {
        const ox = across ? w * k : 0;
        const oy = across ? 0 : h * k;
        if (x + ox >= sw || y + oy >= sh) break;
        ops.push({ kind: "shift", id: `${id}_${k}`, x: x + ox, y: y + oy, w, h, dx: ox, dy: oy });
        used++;
      }
    } else if (rm < 700) {
      /* Displaced: copied from an offset position, Spread setting how far. */
      /* Centred on zero without ever dividing a negative: the subtracted term
         is exactly `sp`, so floor and Solidity's truncation agree. Writing it
         as (r - 500) * ... / 1000 does not — JS floors, Solidity truncates
         toward zero, and the two disagree by a pixel on every negative offset. */
      const sp = Math.floor(spread * scale);
      const sp3 = Math.floor((sp * 3) / 10);
      const dx = Math.floor((ra * sp * 2) / 1000) - sp;
      const dy = Math.floor((rbb * sp3 * 2) / 1000) - sp3;
      ops.push({ kind: "shift", id, x, y, w, h, dx, dy });
      used++;
    } else if (rm < 820) {
      /* Column stretch: one pixel column smeared across the block. */
      ops.push({ kind: "column", id, x, y, w, h, col: x + Math.floor((ra * w) / 1000) });
      used++;
    } else if (rm < 920) {
      /* Grid tile: a small patch repeated across the block. */
      const tw = Math.max(2, Math.floor(w / (2 + Math.floor((ra * 3) / 1000))));
      const th = Math.max(2, Math.floor(h / (2 + Math.floor((rbb * 3) / 1000))));
      ops.push({ kind: "grid", id, x, y, w, h, tw, th });
      used++;
    } else {
      /* Mirror about the block's own centre. */
      ops.push({ kind: "mirror", id, x, y, w, h });
      used++;
    }
  }
  return ops;
}

function blockCorruptBlocks(ctx: LayerContext): Emission {
  let defs = "";
  /* Body defined once, referenced where it paints AND inside the redraw
     gate. It ADDS to the picture, so a layer that redraws the frame must
     reproduce it rather than paint over it. */
  let body = `<g id="${BLOCK_PIC.slice(1)}">`;

  for (const op of planBlockCorrupt(ctx)) {
    const { id, x, y, w, h } = op;
    if (op.kind === "shift") {
      defs += `<clipPath id="${id}"><rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}"/></clipPath>`;
      body += `<g clip-path="url(#${id})"><use href="${SRC}" transform="translate(${ix(op.dx)},${ix(op.dy)})"/></g>`;
    } else if (op.kind === "column") {
      /* A 1px-wide pattern tiled across the width IS the smear, and costs a
         pattern and a rect instead of a scale factor of `w` on a full-size
         image — which would have the renderer rasterise the picture a hundred
         times over. */
      const { col } = op;
      defs += `<pattern id="${id}" patternUnits="userSpaceOnUse" x="${ix(col)}" y="${ix(y)}" ` +
        `width="1" height="${ix(h)}"><use href="${SRC}" transform="translate(${ix(-col)},${ix(-y)})"/></pattern>`;
      body += `<rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}" fill="url(#${id})"/>`;
    } else if (op.kind === "grid") {
      /* Same construction, a bigger tile — one element rather than a nested
         loop. */
      defs += `<pattern id="${id}" patternUnits="userSpaceOnUse" x="${ix(x)}" y="${ix(y)}" ` +
        `width="${ix(op.tw)}" height="${ix(op.th)}"><use href="${SRC}" transform="translate(${ix(-x)},${ix(-y)})"/></pattern>`;
      body += `<rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}" fill="url(#${id})"/>`;
    } else {
      defs += `<clipPath id="${id}"><rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}"/></clipPath>`;
      body += `<g clip-path="url(#${id})"><use href="${SRC}" ` +
        `transform="translate(${ix(2 * x + w)},0) scale(-1,1)"/></g>`;
    }
  }
  body += `</g>`;
  return { defs: defs + body,
           overlay: `\n  <g data-l="blockCorrupt"><use href="${BLOCK_PIC}"/></g>` };
}

const blockCorrupt: Layer = {
  key: "blockCorrupt",
  order: 2,
  emit: blockCorruptBlocks,
};

/* ── approximate ─────────────────────────────────────────────────────────── */

/** Progressive row offset. The loop ramped the shift down the image; a gradient
 *  fed through feImage gives the filter the same ramp to displace by. */
/* Slit Scan — a coordinate remap along one axis, not a per-pixel filter.
 *
 * A slit-scan camera dwells its shutter on one slice while the film keeps
 * moving: that slice smears out, and everything after it is displaced by
 * exactly the amount the smear stole. The worker did this literally — build a
 * mapping table for the band, then for every output row copy from
 *
 *     above the band   srcY = y                     (untouched)
 *     inside           srcY = rStart + S(t) * bandSize
 *     below            srcY = y - stretch           (shifted by what it took)
 *
 * with S the smoothstep t*t*(3 - 2t), whose zero derivative at both ends is
 * what blends the smear into the untouched picture instead of leaving a seam.
 *
 * What was here before was none of that. It was feTurbulence driving a
 * displacement map — undirected noise, so no bands, no stretch, nothing
 * displaced below the band, and `phase` was never read at all. It read as a
 * wobble, which is a different effect.
 *
 * The remap is a displacement map, and stays one, because that keeps Slit Scan
 * a `baseFilter`: it treats the picture inside `glitchMain`, so everything
 * downstream in the chain sees the remapped image and the rgbShift channel
 * copies pick it up. Painting clipped strips instead — the obvious way to slice
 * an image in SVG — would leave the chain, and with rgbShift on it would cover
 * the three screen-blended channel copies with opaque rectangles.
 *
 * The map itself is where the work went. feDisplacementMap needs a positional
 * ramp as its second input, and there is no way to hand a <linearGradient> to a
 * filter — feImage does not take internal references in Blink. So the ramp is
 * built from the primitives that ARE available: a run of feFlood slabs whose
 * grey levels trace the composed displacement curve, merged and then blurred
 * smooth. Flood rects are rect fills, not image renders, so the whole map costs
 * nothing next to one <use>.
 *
 * Sampling the curve into slabs is the same piecewise trick as sub-slicing the
 * band into strips, moved from the image to the map, where a slice is free.
 */

/** Slabs the displacement curve is sampled into. Fixed, so the cost does not
 *  follow the band count; the blur that follows turns the staircase back into a
 *  curve, so the only thing resolution buys is fidelity to the easing. */
export const SS_SLABS = 64;

/** Bands: `Frequency * 0.3 + 1` of them, as the worker had it. Capped so a
 *  slider at 30 cannot run the band loop away. */
const SS_BANDS_MAX = 12;

/** Ceiling on the total displacement, as a percentage of the axis. */
const SS_MAX_SHIFT = 55;

export interface SlitScanPlan {
  readonly vertical: boolean;
  /** Length of the axis the bands smear along. */
  readonly axis: number;
  /** The composed displacement curve in tenths of a pixel, sampled at
   *  SS_SLABS + 1 evenly spaced points along the axis. */
  readonly d: readonly number[];
  readonly lo: number;
  readonly hi: number;
}

/** Slit Scan's displacement curve, or null when it displaces nothing. */
export function planSlitScan(ctx: PlanContext): SlitScanPlan | null {
  const { sw, sh } = ctx;
  const amp = ctx.n("slitScan", "amplitude", 15);
  const freq = ctx.n("slitScan", "frequency", 5);
  const phase = ctx.n("slitScan", "phase", 0);
  const vertical = ctx.s("slitScan", "direction", "horizontal") === "vertical";
  /* Horizontal bands smear along Y; vertical bands along X. */
  const axis = vertical ? sw : sh;
  /* Phase is the seed — "pure randomiser, level-independent", and the one
     parameter the previous version ignored completely. */
  const rand = lehmer(phase * 271 + freq * 17 + 3);
  const bands = Math.min(SS_BANDS_MAX, 1 + Math.floor((freq * 3) / 10));

  /* Band geometry: centre in the middle 60%, size 15-45% of the axis, and a
     stretch of amp/50 * size * (1 - 2.5). Three draws each. */
  const start: number[] = [], size: number[] = [], stretch: number[] = [];
  for (let i = 0; i < bands; i++) {
    const centre = Math.floor((axis * (200 + Math.floor(rand() * 601))) / 1000);
    const bs = Math.max(2, Math.floor((axis * (150 + Math.floor(rand() * 301))) / 1000));
    const st = Math.floor((amp * bs * (1000 + Math.floor(rand() * 1501))) / 50000);
    let s0 = centre - Math.floor(bs / 2);
    if (s0 > axis - bs) s0 = axis - bs;
    if (s0 < 0) s0 = 0;
    start.push(s0); size.push(bs); stretch.push(st);
  }

  /* Everything below a band slides by exactly what the band consumed, so the
     stretches accumulate down the frame — and the worker's formula lets one
     band alone eat more than the whole axis: Amplitude 50 against a 45% band
     is 2.5 * 0.45, and there are up to twelve of them. Left alone the picture
     is pushed off the bottom entirely and the token renders black.

     Held to SS_MAX_SHIFT of the axis, scaled proportionally so the bands keep
     their relative weights. Decay should ruin the work, not erase it. */
  let total = 0;
  for (const v of stretch) total += v;
  const cap = Math.floor((axis * SS_MAX_SHIFT) / 100);
  if (total > cap) {
    for (let i = 0; i < bands; i++) stretch[i] = Math.floor((stretch[i]! * cap) / total);
  }

  /* The composed curve, in tenths of a pixel. Bands are summed rather than
     applied one after another: the worker fed each band the previous band's
     output, and summing the displacements is what that composition comes to.
     Overlapping bands therefore add, which is what compounding did.

     Every division here has a non-negative numerator so integer truncation
     and floor agree — Solidity truncates toward zero, and the (S - t) term
     goes negative for the first half of every band. */
  const d: number[] = [];
  for (let i = 0; i <= SS_SLABS; i++) {
    const at = Math.floor((axis * i) / SS_SLABS);
    let acc = 0;
    for (let k = 0; k < bands; k++) {
      const total = size[k]! + stretch[k]!;
      let t = Math.floor(((at - start[k]!) * 1000) / total);
      if (t < 0) t = 0;
      if (t > 1000) t = 1000;
      const sm = Math.floor((t * t * (3000 - 2 * t)) / 1000000); // smoothstep, permille
      acc += Math.floor((size[k]! * sm) / 100)
        - Math.floor((size[k]! * t) / 100)
        - Math.floor((t * stretch[k]!) / 100);
    }
    d.push(acc);
  }

  let lo = d[0]!, hi = d[0]!;
  for (const v of d) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (hi === lo) return null;
  return { vertical, axis, d, lo, hi };
}

const slitScan: Layer = {
  key: "slitScan",
  order: 2,
  emit(ctx: LayerContext): Emission {
    const { sw, sh } = ctx;
    const plan = planSlitScan(ctx);
    /* Nothing to displace — emit nothing rather than a filter that is a no-op
       but still costs a full-frame pass. */
    if (!plan) return {};
    const { vertical, axis, d, lo, hi } = plan;

    /* Encoded symmetrically about 0.5, which is where feDisplacementMap puts
       "no displacement". Normalising to the curve's own min and max instead
       gains a bit of precision but needs an feOffset to move zero back, and
       that correction only works if the intermediate result survives being
       shifted by half the total stretch — which it does not: `glitchMain`'s
       region is 120% tall, and at Amplitude 50 a single band's stretch can
       exceed the whole frame. The offset version clipped the picture and left a
       black band along the bottom.
       Quantisation is 1/128 of the peak displacement either way, so it stays
       proportional to the effect and never becomes visible on its own. */
    let amplitudeT = -lo > hi ? -lo : hi;
    if (amplitudeT < 1) amplitudeT = 1;
    const bleed = Math.floor(axis / 5);
    const px = (tenths: number) => tenths / 10;

    let map = "";
    let merge = "";
    for (let i = 0; i < SS_SLABS; i++) {
      const a = Math.floor((axis * i) / SS_SLABS);
      const b = Math.floor((axis * (i + 1)) / SS_SLABS);
      /* Grey for the slab, from the mean of its two endpoints.
         The halving is folded into the one division so the numerator can never
         go negative: `(d[i] + d[i+1]) / 2` is negative here, and JS floors it
         while Solidity truncates toward zero — a one-count difference in the
         grey, which is a real difference in the displacement. */
      const sum = d[i]! + d[i + 1]!;
      const g = Math.floor((255 * sum + 512 * amplitudeT) / (4 * amplitudeT));
      /* The unused channel is pinned to 128 so its selector reads a flat 0.5 and
         contributes no displacement on the other axis. Blur leaves a constant
         constant, which is why the map can carry both in one image. */
      const colour = vertical ? rgb(g, 128, 0) : rgb(128, g, 0);
      /* First and last slab reach past the frame, so the blur has material at
         the edges instead of pulling the map toward transparent — which would
         read as the picture tearing along the border. */
      const s0 = i === 0 ? -bleed : a;
      const s1 = i === SS_SLABS - 1 ? axis + bleed : b;
      map += `<feFlood flood-color="${colour}" ` +
        (vertical
          ? `x="${ix(s0)}" y="0" width="${ix(s1 - s0)}" height="${ix(SH_STRIP)}"`
          : `x="0" y="${ix(s0)}" width="${ix(SH_STRIP)}" height="${ix(s1 - s0)}"`) +
        ` result="ssF${i}"/>`;
      merge += `<feMergeNode in="ssF${i}"/>`;
    }

    /* One slab wide, so the staircase becomes the curve it was sampled from. */
    const sigma = Math.max(1, Math.floor(axis / SS_SLABS));

    /* The curve varies along the flow axis only, so it is built on a strip
       SH_STRIP units thick at the frame's origin and laid across the frame by
       feTile — Byte Bend's shatter ramps do the same. The slabs, their merge
       and the blur (which runs along the strip, the axis it was always zero
       across) then cover a strip instead of the whole filter region; along the
       axis the strip reaches as far as the slabs always did, past the region,
       so the blur sees the same material and the same edge. Two full-frame
       passes become one copy. */
    const strip = vertical
      ? ` x="${ix(-bleed)}" y="0" width="${ix(sw + bleed * 2)}" height="${ix(SH_STRIP)}"`
      : ` x="0" y="${ix(-bleed)}" width="${ix(SH_STRIP)}" height="${ix(sh + bleed * 2)}"`;

    return {
      baseFilter:
        map +
        `<feMerge${strip} result="ssMap">${merge}</feMerge>` +
        `<feGaussianBlur in="ssMap" stdDeviation="${vertical ? `${ix(sigma)} 0` : `0 ${ix(sigma)}`}"${strip} result="ssStrip"/>` +
        `<feTile in="ssStrip" result="ssBlur"/>` +
        `<feDisplacementMap in="${CHAIN_IN}" in2="ssBlur" scale="${fx(px(amplitudeT * 2), 1)}" ` +
        `xChannelSelector="R" yChannelSelector="G" result="${CHAIN_OUT}"/>`,
    };
  },
};

/* Frequency Mod — a line grid modulated by the picture.
 *
 * The worker built the whole frame in JS: luma, a separable box blur, float
 * line buffers, per-channel halos, neon normalisation, a radial focus fade.
 * Filters do it more naturally, because the operation IS a filter — a carrier
 * signal modulated by the image.
 *
 *   modulation field   feColorMatrix luma, then an ANISOTROPIC blur. Per-pixel
 *                      luma makes lines jitter; the smoothness comes from the
 *                      driving signal being low-frequency, and stdDeviation
 *                      takes two values for exactly this.
 *   the line grid      feFlood one bar, cropped to a tile by its subregion,
 *                      repeated by feTile.
 *   Waves (FM)         feDisplacementMap — the field displaces the lines. This
 *                      is literally frequency modulation.
 *   Scan (AM)          feComposite arithmetic k1 — the field multiplies the
 *                      lines, so thickness and brightness carry tone.
 *   glow               blur, screened back over the crisp cores.
 *   neon               saturate, then a lift.
 *
 * Two things the obvious reading gets wrong.
 *
 * feImage cannot take `href="#fmLines"`: Blink does not support internal
 * references, so a <pattern> cannot be handed to a filter. The grid is
 * generated inside the graph instead, from feFlood and feTile — the same
 * construction Pixelate's mosaic and Byte Bend's smear use. The focus fade,
 * which the spec also wants as an feImage, moves out to a <mask>, where a
 * radialGradient is allowed.
 *
 * feDisplacementMap shifts by (channel - 0.5) * scale, so a raw luma field
 * pushes every line one way and the result reads as a smear rather than as
 * modulation. The field is mapped through slope -0.5, intercept 0.5 first, so
 * black sits at 0.5 (no shift) and white displaces a full -A: the line moves
 * OFF its row by brightness, which is what the worker's `y0 - L * A` did.
 *
 * What was here drove the displacement from feTurbulence — undirected noise —
 * so the lines never responded to the picture at all, and Focus was unread.
 */
export interface FreqModPlan {
  readonly mode: string;
  /** Line pitch: one line every P units down the frame. */
  readonly P: number;
  /** Dash period along a line, and the dash itself barW x barH. */
  readonly stepPx: number;
  readonly barW: number;
  readonly barH: number;
  /** How far the field moves a line (Waves), or the token ripple (Scan). */
  readonly disp: number;
  /** Ink, or null to let the picture's own colour through. */
  readonly tint: readonly [number, number, number] | null;
  /** Focus mask opacity at 70% and 100% of the radius. */
  readonly mid: number;
  readonly rim: number;
}

export function planFreqMod(ctx: PlanContext): FreqModPlan {
  const { sw, sh, scale } = ctx;
  const mode = ctx.s("freqMod", "mode", "waves");
  const pitch = Math.max(2, ctx.n("freqMod", "pitch", 5));
  const amp = ctx.n("freqMod", "amp", 55);
  const dots = ctx.n("freqMod", "dots", 45);
  const focus = ctx.n("freqMod", "focus", 55);
  const colour = ctx.s("freqMod", "color", "cyan");
  /* From the shared palette — Pixelate tints itself to the same pick, and two
     copies of a palette is how they drift. */
  const tint = FREQ_TINT[colour] ?? null;

  /* The worker's resolution scale, so a line is the same weight at any size. */
  const rs = Math.max(1, Math.floor((Math.max(sw, sh) + 450) / 900) * Math.max(1, Math.floor(scale)));
  const P = Math.max(2, pitch * rs);
  /* Dotting IS the pattern's horizontal step — dashes, not punched holes. */
  const stepPx = Math.max(1, Math.floor((100 + dots * 4) * rs / 100));
  const tRows = Math.max(0, Math.floor((rs * 4) / 10));
  const barW = 2 * rs + 1;
  const barH = 2 * tRows + 1;
  /* Waves displaces a full A; Scan keeps its token ripple. */
  const A = Math.max(1, Math.floor((amp * P * 4) / 100));
  const disp = mode === "scan" ? Math.max(1, Math.floor((A * 15) / 100)) : A;
  /* Focus, 0-300, so it reaches 3.0 and can extinguish the rim entirely. */
  const rim = Math.max(0, 100 - focus) / 100;
  const mid = Math.max(0, 100 - Math.floor(focus / 2)) / 100;
  return { mode, P, stepPx, barW, barH, disp, tint, mid, rim };
}

const freqMod: Layer = {
  key: "freqMod",
  order: 2,
  /* NOT additive. This replaces the picture rather than screening light over
     it, so it takes no share of the additive budget — and the layers that do
     screen get their share back. */
  /* It rebuilds the frame, so it has to rebuild from the FULLER gate — see the
     `use` below. */
  samplesTreated: true,
  emit(ctx: LayerContext): Emission {
    const { sw, sh } = ctx;
    const { mode, P, stepPx, barW, barH, disp, tint: tintRGB, mid, rim } = planFreqMod(ctx);
    const tint = tintRGB ? rgb(tintRGB[0], tintRGB[1], tintRGB[2]) : "";

    const grid =
      /* The bar sits at the TOP of the tile, not at y = P - tRows: with a
         thin core that lands at y = P, which is outside a tile of height P,
         and feTile repeats an empty cell — the effect renders nothing at all. */
      `<feFlood flood-color="#fff" x="0" y="0" width="${ix(barW)}" height="${ix(barH)}" result="fmBar"/>` +
      `<feComposite in="fmBar" in2="fmBar" operator="over" x="0" y="0" ` +
      `width="${ix(stepPx)}" height="${ix(P)}" result="fmTile"/>` +
      `<feTile in="fmTile" result="fmGrid"/>` +
      /* A tint floods the grid; "image" lets the picture through it instead. */
      (tint
        ? `<feFlood flood-color="${tint}" result="fmInk"/>` +
          `<feComposite in="fmInk" in2="fmGrid" operator="in" result="fmLines"/>`
        : `<feComposite in="SourceGraphic" in2="fmGrid" operator="in" result="fmLines"/>`);

    const field =
      `<feColorMatrix in="SourceGraphic" type="matrix" values="${LUMA_ROWS}" result="fmL"/>` +
      /* Anisotropic on purpose: smooth across the line, responsive along it. */
      `<feGaussianBlur in="fmL" stdDeviation="${fx((P * 7) / 10, 1)} ${fx((P * 35) / 100, 1)}" result="fmF"/>`;

    const modulate = mode === "scan"
      /* AM: the field multiplies the lines, so tone carries in brightness. */
      ? `<feComposite in="fmLines" in2="fmF" operator="arithmetic" k1="1" k2="0" k3="0" k4="0" result="fmMod"/>`
      /* FM: black maps to 0.5 so it does not move, white to 0 so it displaces a
         full -A. Without this every line shifts one way and it reads as a
         smeared picture rather than a modulated grid. */
      : `<feComponentTransfer in="fmF" result="fmC">` +
        `<feFuncR type="linear" slope="-0.5" intercept="0.5"/>` +
        `<feFuncG type="linear" slope="-0.5" intercept="0.5"/>` +
        `<feFuncB type="linear" slope="-0.5" intercept="0.5"/>` +
        `</feComponentTransfer>` +
        `<feDisplacementMap in="fmLines" in2="fmC" scale="${ix(disp * 2)}" ` +
        `xChannelSelector="A" yChannelSelector="R" result="fmDsp"/>` +
        /* Brightness carries tone as well as position, with a floor so the
           lines thin out in shadow instead of vanishing — the worker's faint
           baseline below the threshold and `0.45 + 0.55 * L` above it. Without
           it every line is equally lit and the silhouette disappears. */
        `<feComposite in="fmDsp" in2="fmF" operator="arithmetic" ` +
        `k1="0.8" k2="0.2" k3="0" k4="0" result="fmMod"/>`;

    /* A mask rather than an feImage for Focus: a filter cannot be handed a
       gradient. */

    const defs =
      `<radialGradient id="fmFoc"><stop offset="0.25" stop-color="#fff"/>` +
      `<stop offset="0.7" stop-color="#fff" stop-opacity="${fx(mid, 2)}"/>` +
      `<stop offset="1" stop-color="#fff" stop-opacity="${fx(rim, 2)}"/></radialGradient>` +
      `<mask id="fmFocM" maskContentUnits="userSpaceOnUse">` +
      `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#fmFoc)"/></mask>` +
      `<filter id="fmF" x="0" y="0" width="100%" height="100%" ` +
      `primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">` +
      grid + field + modulate +
      /* Glow screened back over the crisp cores — the worker's second and third
         blur passes, which is what tinted the halo with the line colour. */
      `<feGaussianBlur in="fmMod" stdDeviation="${fx((P * 3) / 10, 1)}" result="fmG"/>` +
      `<feBlend in="fmMod" in2="fmG" mode="screen" result="fmLit"/>` +
      `<feColorMatrix in="fmLit" type="saturate" values="2.4" result="fmS"/>` +
      `<feComponentTransfer in="fmS">` +
      `<feFuncR type="linear" slope="1.6" intercept="0"/>` +
      `<feFuncG type="linear" slope="1.6" intercept="0"/>` +
      `<feFuncB type="linear" slope="1.6" intercept="0"/>` +
      `</feComponentTransfer></filter>`;

    return {
      defs: defs + `<g id="${FREQ_PIC.slice(1)}">` +
        `<rect width="${ix(sw)}" height="${ix(sh)}" fill="${BACKDROP}"/>` +
        /* ctx.srcFull, not the raw SRC. The backdrop above hides everything
           beneath it, so whatever this rebuilds FROM is the only picture that
           survives — and rebuilding from the untouched artwork erased Block
           Corrupt and Data Mosh (order-2 bodies painted before this one) along
           with the entire base chain, Byte Bend included. Switching Frequency
           Mod on wiped three other effects off the frame.
           #srcTF is the gate that carries exactly those: the treatment chain
           plus the order-2 bodies. */
        `<g mask="url(#fmFocM)"><use href="${ctx.srcFull}" filter="url(#fmF)"/></g></g>`,
      /* The picture is REBUILT from the lines, not overlaid on. An opaque
         backdrop goes down first and hides everything beneath, so the frame is
         black except where a line falls — which is what the effect is: the
         image made of waves.
         The backdrop sits OUTSIDE the focus mask on purpose. Masked with the
         lines it would fade at the rim and let the photograph back in exactly
         where Focus is meant to be darkest. */
      overlay: `\n  <g data-l="freqMod"><use href="${FREQ_PIC}"/></g>`,
    };
  },
};



/** Dot-screen regions — an amplitude-modulated screen, driven by the picture.
 *
 *  The worker original gridded each patch, averaged every cell, and set the dot
 *  radius from the inverse of the cell's brightness: `r = ds/2 * (1 - B)`. Dark
 *  cells got a fat dot, bright cells a speck, white cells nothing. It then
 *  overwrote the pixels inside the dot with the cell's flat average colour and
 *  left everything outside it untouched, so the gaps still show the photograph.
 *
 *  Doing that literally in SVG means one <circle> per cell — tens of thousands
 *  of them across fifteen patches, each with its own radius and fill, which is
 *  exactly why it stayed a pixel effect. But the radius does not have to be
 *  computed: it can be thresholded into existence.
 *
 *  Let S be a radial ramp running 0 at a cell's centre to 1 at its edge, tiled
 *  by <pattern>, and B the image's brightness. Ink where
 *
 *      B + S < 1   <=>   2d/ds < 1 - B   <=>   d < ds/2 * (1 - B)
 *
 *  which is the original's radius formula exactly, evaluated by the renderer at
 *  every pixel. Draw the ramp over the luminance at half opacity to get
 *  (B + S)/2, threshold at 0.5, and the whole screen is one pattern and one
 *  transfer — no per-dot markup, and the dots still respond to the picture.
 *
 *  What the previous SVG version did instead was tile a circle of ONE fixed
 *  radius taken from Coverage, so the screen carried no image response at all:
 *  the defining behaviour of a halftone was the one thing missing. It also
 *  knocked the gaps back toward the backdrop, which the original pointedly does
 *  not do — leaving the gaps untouched is why this effect survives being
 *  composited under later layers instead of fighting them.
 *
 *  Dot colour comes from a sample-and-dilate mosaic at the patch's own ruling.
 */

/** Shared attributes for the two mosaic filters. */
const MOSAIC_ATTRS =
  'x="0" y="0" width="100%" height="100%" primitiveUnits="userSpaceOnUse" ' +
  'color-interpolation-filters="sRGB"';

/** One flat sample per cell: the picture kept only at each cell's centre, and
 *  that grown to fill the cell.
 *
 *  The source arrives with the spot ramp in its alpha (see the mask below), so
 *  the centre is where alpha is highest: a cut at 1 - 1/ds, which the ramp
 *  passes one unit from the middle, keeps two units square and makes them
 *  opaque. feComponentTransfer works on unpremultiplied colour, so the sample
 *  keeps its own to within one level.
 *
 *  The centres used to come from an feFlood tiled by feTile. Chromium lays a
 *  tile on whole device pixels, so at any size but a multiple of the frame the
 *  samples drifted out of step with the ramp, cell by cell: a live token
 *  showed holes and grid lines where its still showed squares (28 Dec). Taken
 *  from the ramp there is one grid, and nothing to drift.
 *
 *  A dot is the picture's own pixels, a colour that is really there behind it.
 *  For two weeks in December it was the cell's average, off a blur, as the
 *  original raster had it: closer by the numbers, but an average of an ink
 *  line and a flat is a muddy grey no part of the picture has, and on a flat
 *  it vanished. Darkening it to bring it back read as dirt over the picture.
 *  The owner asked for the colour behind. */
const mosaic = (ds: number, half: number): string =>
  /* 40 * (alpha - 1 + 1/ds) + 0.5; negated last, so the division is positive. */
  `<feComponentTransfer in="SourceGraphic" result="h4o"><feFuncA type="linear" slope="40" intercept="-${fxDiv(79 * ds - 80, 2 * ds, 3)}"/></feComponentTransfer>` +
  `<feMorphology in="h4o" operator="dilate" radius="${ix(half)}" result="h5"/>`;

/** Rec.601 luminance into RGB, alpha passed through. */
const LUMA_ROWS =
  "0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0 0 0 0 1";

/** The threshold, inside the same filter as the mosaic it reads.
 *
 *  Ink where B + S < 1. The cell's brightness B goes into alpha (Rec.601 —
 *  the same weights htT used), the spot ramp S is already there as
 *  SourceAlpha = 1 - S/2, and
 *
 *      40 * (1 - S/2) - 20 * B - 20  =  20 - 20 * (B + S)
 *
 *  is the old mask's 20 - 40 * (B + S)/2 term for term, clamped the same way.
 *  feComposite arithmetic would subtract alpha too (the trap in CLAUDE.md),
 *  which is exactly what it is for here: only alpha carries the gate, the RGB
 *  terms come out at k4 = -20 and clamp to nothing. `in` then keeps the mosaic
 *  where the gate is open. */
const HT_INK =
  `<feColorMatrix in="h5" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.299 0.587 0.114 0 0" result="hB"/>` +
  `<feComposite in="SourceAlpha" in2="hB" operator="arithmetic" k1="0" k2="40" k3="-20" k4="-20" result="hM"/>` +
  `<feComposite in="h5" in2="hM" operator="in"/>`;

/** Distinct rulings. The original gave every patch its own pitch, which is what
 *  stops the screen reading as one uniform texture; each pitch needs its own
 *  pattern, mosaic and mask, so patches are bucketed into three rather than
 *  given twenty. Three is enough to break the uniformity and bounds the cost. */
const HT_RULINGS = 3;

/** A screened patch, on ruling `k` (0-2) of the plan's three pitches. */
export interface HalftoneRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly k: number }

export function planHalftone(ctx: PlanContext): { pitch: number[]; rects: HalftoneRect[] } {
  const { sw, sh, scale } = ctx;
  const regions = Math.max(1, Math.round(ctx.n("halftoneRegions", "regionCount", 5)));
  const dotSize = Math.round(ctx.n("halftoneRegions", "dotSize", 10));
  const coverage = ctx.n("halftoneRegions", "coverage", 40);
  const rand = lehmer(regions * 97 + dotSize * 43 + coverage * 17);

  /* Pitch per bucket: the original's ds * (0.6 + rand * 0.8), quantised to
     0.6x, 1.0x and 1.4x. Floored at 3px, as it was. */
  const pitch: number[] = [];
  for (let k = 0; k < HT_RULINGS; k++) {
    pitch.push(Math.max(3, Math.floor((dotSize * (60 + k * 40) * scale + 50) / 100)));
  }

  /* Coverage sets how LARGE a patch is, not how many there are — 5% gives
     small islands, 100% patches over half the frame. */
  const span = 15 + Math.floor((coverage * 60) / 100);

  /* Bounds snapped to the bucket's own cell grid, so no dot is sliced by a
     patch edge and fringed with arcs. */
  const rects: HalftoneRect[] = [];
  for (let i = 0; i < regions; i++) {
    const fw = 40 + Math.floor(rand() * 61);
    const fh = 40 + Math.floor(rand() * 61);
    const px = Math.floor(rand() * 1001);
    const py = Math.floor(rand() * 1001);
    const k = Math.floor(rand() * HT_RULINGS);
    const ds = pitch[k]!;
    const snap = (v: number) => Math.max(ds * 2, Math.floor(v / ds) * ds);
    const w = snap(Math.floor((sw * span * fw) / 10000));
    const h = snap(Math.floor((sh * span * fh) / 10000));
    const x = Math.floor((px * Math.max(0, sw - w)) / 1000 / ds) * ds;
    const y = Math.floor((py * Math.max(0, sh - h)) / 1000 / ds) * ds;
    rects.push({ x, y, w, h, k });
  }
  return { pitch, rects };
}

const halftoneRegions: Layer = {
  key: "halftoneRegions",
  order: 2,
  /* Paints its patches from its own copy of the picture under laneLook. */
  readsLook: true,
  emit(ctx: LayerContext): Emission {
    const { sw, sh } = ctx;
    const plan = planHalftone(ctx);
    const { pitch } = plan;
    const rects: string[][] = [[], [], []];
    for (const { x, y, w, h, k } of plan.rects) {
      rects[k]!.push(`x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}"`);
    }

    /* The spot ramp, carried as the source's ALPHA: 1 at a cell's centre,
       falling to 0.5 at its edge. That is 1 - S/2 for the ramp S that runs 0
       at the centre and 1 at the edge.

       S is the distance to the nearest edge, so a dot is a SQUARE whose side
       is 1 - B of the cell. It was round until 28 Dec: drawn small, round
       dots fell between device pixels and turned to squares by themselves, so
       the piece had one screen in a gallery and another at full size. The
       owner chose the squares, and they hold at every size.

       It used to be a second copy of the mosaic, drawn in a mask with the ramp
       over it at half opacity and thresholded by a filter of its own (htT).
       Each mosaic ends in feMorphology — the most expensive primitive in the
       spec, and on a frame-sized patch most of this layer's cost — so that
       copy doubled the layer: two dilates per ruling, six in all. Carrying S
       in alpha puts the picture and the ramp in ONE source, and one filter
       flattens the cell, takes its brightness and thresholds it. Same
       pattern, same raster grid, so the dots sit exactly where they did; the
       ink differs only by 8-bit rounding at the dots' rims. */
    let defs =
      `<linearGradient id="htG"><stop offset="0" stop-color="#808080"/><stop offset=".5" stop-color="#fff"/>` +
      `<stop offset="1" stop-color="#808080"/></linearGradient>` +
      `<linearGradient id="htH" x2="0" y2="1" href="#htG"/>`;

    let body = `<g id="${HALFTONE_PIC.slice(1)}">`;
    /* The union of the screened patches, published as a keep-out mask.
       Halftone inks the picture in place and leaves the gaps, which is why it
       survives being composited under later layers — but a layer that REDRAWS
       its region erases it outright. Pixelate honours this; Frequency Mod
       deliberately does not, because Halftone paints UNDER it and is meant to
       be covered. */
    let keepOut = "";
    for (let k = 0; k < HT_RULINGS; k++) {
      if (!rects[k]!.length) continue;
      const ds = pitch[k]!;
      const half = Math.floor(ds / 2);
      defs +=
        `<pattern id="htS${k}" patternUnits="userSpaceOnUse" width="${ix(ds)}" height="${ix(ds)}">` +
        /* A pyramid: the distance to the nearest cell edge. The rect ramps
           top to bottom, and the bow tie over it ramps side to side; the two
           agree along the diagonals, where they meet. */
        `<rect width="${ix(ds)}" height="${ix(ds)}" fill="url(#htH)"/>` +
        `<path d="M0 0L${ix(ds)} ${ix(ds)}V0L0 ${ix(ds)}z" fill="url(#htG)"/></pattern>` +
        `<mask id="htM${k}" maskContentUnits="userSpaceOnUse">` +
        `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#htS${k})"/></mask>` +
        /* Flat colour per cell, at this bucket's ruling, and the threshold
           read off that same flat mosaic — because the threshold needs the
           CELL's brightness, not the pixel's.

           Thresholding raw luminance was the first attempt and it is wrong in a
           way that only shows under magnification: B varies inside a cell, so
           the inked region follows the picture's own contours and the screen
           comes out as irregular blobs rather than dots. Feeding the flat
           mosaic in makes B constant across the cell, which is what the
           original's per-cell average did, and the ink region collapses back to
           a circle of radius ds/2 * (1 - B). */
        `<filter id="htF${k}" ${MOSAIC_ATTRS}>${mosaic(ds, half)}${HT_INK}</filter>` +

        `<clipPath id="htC${k}">` +
        rects[k]!.map((a) => `<rect ${a}/>`).join("") +
        `</clipPath>`;

      /* The picture IN THE FRAME'S COLOURS, not bare SRC. Halftone redraws
         its patches, ink and gaps alike, so whatever it samples is what those
         patches show: from the untouched artwork every dot kept the
         original's colours over a frame Channel Corruption had turned pink
         and orange, and read as black and grey blots pasted on top.

         The colour look (laneLook: channel split and colour slopes, four
         primitives), not the treated picture #srcT. #srcT carries the
         treatment chain, and Halftone reads its source once per ruling: on
         0043 with Byte Bend, three more evaluations of Byte Bend took the
         first paint from 1.7 s to 5.7 s. The patches keep the picture's
         geometry, as they always did; the colours were what read as wrong.
         The same trade the melt lanes make, for the same reason. */
      body +=
        `<g clip-path="url(#htC${k})"><g filter="url(#htF${k})"><g mask="url(#htM${k})">` +
        `<use href="${SRC}"${ctx.laneLook}/></g></g></g>`;
      keepOut += rects[k]!.map((a) => `<rect ${a} fill="#000"/>`).join("");
    }
    body += `</g>`;
    if (keepOut) {
      defs += `<mask id="${HALFTONE_KEEPOUT.slice(1)}" maskContentUnits="userSpaceOnUse">` +
        `<rect width="${ix(sw)}" height="${ix(sh)}" fill="#fff"/>${keepOut}</mask>`;
    }

    return { defs: defs + body,
             overlay: `\n  <g data-l="halftone"><use href="${HALFTONE_PIC}"/></g>` };
  },
};

/* ── reinterpreted ───────────────────────────────────────────────────────── */

/** Data Mosh blocks: each is a rect showing three decaying copies of the
 *  source, slid dx/3, 2dx/3 and dx along the tear at opacity 1, 1/2, 1/3.
 *  Integer, so the contract writes the same numbers: the tear is the
 *  fraction `dxNum / dxDen` px, its copies written to one decimal by fxDiv. */
export function planDataMosh(ctx: PlanContext): { x: number; y: number; w: number; h: number; dxNum: number; dxDen: number }[] {
  const { sw, sh } = ctx;
  /* Whole pixels: the scale is 1 everywhere but the tool's preview. */
  const blockSize = Math.max(2, Math.round(ctx.n("dataMosh", "blockSize", 16) * ctx.scale));
  const shift = Math.round(ctx.n("dataMosh", "shift", 40) * ctx.scale);
  const corruption = ctx.n("dataMosh", "corruption", 50);
  /* The stream the float version drew as rand() = s / M, as raw states;
     round(rand x n) is (2 s n + M) / 2M, floored, and every product stays
     under 2^53. */
  const raw = lehmerRaw(blockSize * 401 + ctx.n("dataMosh", "shift", 40) * 13 + 5);
  const M = LEHMER_M;
  const draw = (n: number) => Math.floor((raw() * n) / M);
  /* round(corruption x 0.6), half up. */
  const n = Math.min(90, Math.max(2, Math.floor((6 * corruption + 5) / 10)));
  const blocks = [];
  for (let i = 0; i < n; i++) {
    /* round(bs x (1 + 3 rand)), round(bs x (1 + 1.5 rand)), the draws in
       millionths. */
    const w = Math.floor((2 * blockSize * (1_000_000 + draw(3_000_000)) + 1_000_000) / 2_000_000);
    const h = Math.floor((2 * blockSize * (1_000_000 + draw(1_500_000)) + 1_000_000) / 2_000_000);
    const x = Math.floor((2 * raw() * Math.max(1, sw - w) + M) / (2 * M));
    const y = Math.floor((2 * raw() * Math.max(1, sh - h) + M) / (2 * M));
    /* (rand - 0.5) x 2 x shift = (2 s - M) x shift / M. */
    const dxNum = (2 * raw() - M) * shift, dxDen = M;
    blocks.push({ x, y, w, h, dxNum, dxDen });
  }
  return blocks;
}

const dataMosh: Layer = {
  key: "dataMosh",
  order: 2,
  emit(ctx: LayerContext): Emission {
    const blocks = planDataMosh(ctx);

    let defs = "";
    /* Defined once and referenced twice, like Block Corrupt. */
    let body = `<g id="${MOSH_PIC.slice(1)}">`;
    for (let i = 0; i < blocks.length; i++) {
      const { x, y, w, h, dxNum, dxDen } = blocks[i]!;
      const id = ctx.id("b", i);
      defs += `<clipPath id="${id}"><rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}"/></clipPath>`;
      /* Three decaying copies, each further along the tear, so the block reads
         as smeared rather than merely displaced. */
      body += `<g clip-path="url(#${id})">`;
      for (let k = 1; k <= 3; k++) {
        body += `<use href="${SRC}" transform="translate(${fxDiv(dxNum * k, 3 * dxDen, 1)},0)" opacity="${fx(1 / k, 2)}"/>`;
      }
      body += `</g>`;
    }
    body += `</g>`;
    return { defs: defs + body,
             overlay: `\n  <g data-l="dataMosh"><use href="${MOSH_PIC}"/></g>` };
  },
};

/* Order 2 ties break on position here, and this array IS the compositing stack
   for them. Two positions are load-bearing:
 *
 * Frequency Mod is LAST. It does not overlay the picture, it replaces it — an
 * opaque backdrop goes down and the frame is black except where a line falls.
 * Anything at this order painted after it therefore survives a replacement that
 * is meant to be total, and every layer between here and the chain paints a
 * copy of the picture: VHS' bleed bands, Block Corrupt's displaced rectangles,
 * Data Mosh's trails, Pixel Sort's smears, Halftone's dots. With VHS on, its
 * raw bands sat on top of the wave field looking like an unglitched photograph
 * pasted over it.
 *
 * Edge Glow is FIRST, next to the chain layers, because it is one of them in
 * spirit — presets/render-order.csv lists it with Channel Shift and
 * Displacement Map as "SVG filters on the image itself". It emits light off the
 * picture, so the geometry layers that follow occlude it the way they occlude
 * the picture.
 *
 * patina-contracts mirrors this sequence across the first five groups in
 * Deploy.sol's list, PatinaMirrorMeltDistort to PatinaFrequencyMod, in that order. */
export default [
  mirror,
  displacementMap, pixelDistortion, byteBend, slitScan,
  blockCorrupt, dataMosh, vhsTracking, halftoneRegions,
  /* Edge Glow AFTER Halftone, so its light lands on the screened dots rather
     than under them. It is screen-blended light over the picture, and Halftone
     inks the picture — glowing first meant the dots were laid on top of the
     glow and the two never met. Still BEFORE Frequency Mod, which has to stay
     last of its order: it lays an opaque backdrop and rebuilds the frame, so
     anything painted after it survives a replacement meant to be total.
     This ordering lives in three places — here, each group's call order, and the
     group list in Deploy.sol — and it has drifted for this exact layer before;
     the differential test compares parameters and draw counts, not sequence. */
  edgeGlow,
  freqMod,
];
