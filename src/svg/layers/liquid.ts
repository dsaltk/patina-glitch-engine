/* Liquid Flow — holographic water living on top of a perfectly still image.
 *
 * A seeded soft region mask makes the effect partial: only organic patches shed
 * water, the rest stays clean. Inside those patches the hard edges emit
 * iridescent wisps in five staggered generations — each born lying exactly on a
 * contour (displacement 0), drifting far along a coarse flow field as its
 * displacement grows, staying bright through most of the flight, then
 * dissolving as the next generation emerges. A faint pinned film marks the wet
 * edges. Only overlay light ever moves; the base image is never displaced.
 *
 * The construction is split in two on purpose, and the split is load-bearing.
 * This used to be ONE filter with twelve <animate>s inside it — the hue cycle,
 * the shimmer, every wisp's flight and fade — and an animation inside a filter
 * dirties the whole graph every SMIL tick: seven turbulence octave-passes,
 * a convolve, a feImage and forty composites re-ran full-frame every frame,
 * which cost ~800ms per tick and froze whole compositions (measured: the
 * all-effects worst case went from 1.1 to 4.8 fps just removing this layer).
 *
 * Now the expensive light is STATIC and cached — the film element renders its
 * filter once — and the only filter that re-evaluates per tick is the wisp
 * graph, kept to one single-octave turbulence and a handful of composites.
 * The region gate moved out of the filter entirely: it is an element <mask>
 * (a native radialGradient multiplied by one thresholded noise rect), which
 * also retires the nested-SVG feImage hack that used to smuggle the gradient
 * in. The pinned shimmer, which displaced the film through a two-octave
 * turbulence per tick, is now an opacity breath on the film group — the
 * compositor pays for that, not the filter pipeline. The wisps keep their
 * per-pixel drift, and each generation carries a fixed hue step instead of
 * sampling the animated rainbow: the iridescence now lives across the
 * generations rather than across time. */

import { fx, fxDiv, ix } from "../fmt.js";
import { SRC, type Layer, type LayerContext, type PlanContext, type Emission } from "../context.js";

const WISPS = 5;

/* Eight directions, picked by seed. Integer-only — no trig, so Solidity
   reaches the same two numbers. Water mostly runs down, so the table is
   weighted that way rather than being a full compass. */
const LF_DIRS: readonly (readonly [number, number])[] =
  [[0, 1], [1, 1], [-1, 1], [1, 1], [0, 1], [-1, 1], [1, 0], [-1, 0]];

/** The wisps' spread-states: [spread x D, brightness] — birth, mid-flight,
 *  dissolve. Each also travels D * (0.35 + spread * 0.45) along `dir`. */
export const LF_SPREADS: readonly (readonly [number, number])[] = [[0.3, 0.95], [1.05, 0.85], [1.9, 0.5]];

export interface LiquidFlowPlan {
  /** Wisp travel distance, and the scale of the field that steers it. */
  readonly D: number;
  readonly bfW: number;
  /** Wisp lifecycle and the pinned shimmer's tempo, seconds. */
  readonly Tb: number;
  readonly T: number;
  readonly lnSlope: number;
  readonly holoOp: number;
  readonly sat: number;
  readonly mix: number;
  readonly mistOp: number;
  readonly fseed: number;
  readonly dir: readonly [number, number];
  readonly travel: readonly number[];
}

export function planLiquidFlow(ctx: PlanContext): LiquidFlowPlan {
  const drift = ctx.n("liquidFlow", "warp", 55) / 100;
  const detail = ctx.n("liquidFlow", "detail", 45) / 100;
  const irid = ctx.n("liquidFlow", "fringe", 55) / 100;
  const holo = ctx.n("liquidFlow", "holo", 65) / 100;
  const mist = ctx.n("liquidFlow", "haze", 45) / 100;
  const speed = ctx.n("liquidFlow", "speed", 50) / 100;
  const fseed = Math.floor(ctx.n("liquidFlow", "seed", 7) * 7 + 3);

  const D = 24 + drift * 90;                 // wisp travel distance, px
  const bfW = 0.012 + detail * 0.02;         // drift-path field scale
  const Tb = 8 - speed * 5.6;                // wisp lifecycle
  const T = Tb * 0.4;                        // pinned shimmer tempo
  const lnSlope = 6 + holo * 8;
  const holoOp = 0.3 + holo * 0.45;
  const sat = 1.2 + irid * 2.2;
  const mix = irid * 0.55;                   // rainbow sheen over the image colours
  const mistOp = mist * 0.3;
  /* How far each spread-state travels over its lifecycle: further the wider
     it has already spread, so the light is visibly leaving its contour. */
  const travel = LF_SPREADS.map(([s]) => Math.round(D * (0.35 + s * 0.45)));
  return { D, bfW, Tb, T, lnSlope, holoOp, sat, mix, mistOp, fseed, dir: LF_DIRS[fseed % 8]!, travel };
}

/* Liquid Flow, New: neon liquid flowing over the picture.
 *
 * Taken apart from a reference the artist chose, frame by frame. It is two
 * things, and neither is a glow — an earlier version screened neon light
 * over the frame and read as exactly that:
 *
 * THE LIQUID: smooth, long wavy bands — a grey-lavender body with crests
 * rising through blue and cyan to a white core — pouring over the bright
 * masses of the picture and round their corners. Built as marbling: the luma
 * softened until only the masses remain, plus a near-linear ramp (noise at a
 * frequency so low one frame holds a fraction of a cycle), both dragged by a
 * long low noise field. A ramp's contours are parallel lines; dragged, they
 * are combed parallel waves, and mixed with the masses they bend round them.
 * That field is cut into bands by a gradient table, and painted opaquely
 * where the dragged luma is bright, so the liquid's edge flows too.
 *
 * THE LINES: thin iridescent outlines over everything — every level the luma
 * crosses, adjacent ones in different hues (pale lilac, pink, blue, cyan),
 * glittering into dotted loops across flat areas, as the reference's do.
 *
 * DROPLETS are shed by the light: hollow rainbow-rimmed beads around and
 * below the bright parts, large at the light's edge, smaller and smaller
 * further out until they are gone, running slowly down. See THE DROPLETS below.
 *
 * MOTION is real flow, and slow: the noise behind the displacement drifts on a
 * Lissajous path (x and y each eased back and forth on periods that never
 * line up), a finer ripple drifts faster on top, and both the bands and the
 * lines are palette-cycled — a linear transfer whose intercept runs 0 -> 0.5
 * forever, into tables that repeat exactly every 0.5, so the loop has no
 * seam.
 *
 * THIS LAYER ANIMATES A FILTER, against the rule everywhere else, and it is
 * allowed to only because of what it reads: the pristine artwork (SRC), one
 * decoded image, and nothing else. The rule exists because re-running a
 * filter re-runs everything under it — Strobe stepping a seed inside the
 * base chain took an Extreme token to one frame a second. This graph's
 * whole input is one cached raster (the still half, liqStat: SRC's luma and
 * its two blurred light fields, rasterised once on a promoted layer), it
 * sits on its own compositing layer, nothing is masked over it, and every
 * pass it still makes per tick is one that moves. The cost is the number
 * of full-frame passes, which is why anything that does not move lives in
 * liqStat. Reading #srcTF instead would put the whole base chain under the
 * animation (a mask that once read it fell to 7 fps), so the liquid follows
 * the original geometry, not Slit Scan's or Byte Bend's.
 *
 * Every parameter keeps a meaning: Warp the flow's reach, Detail its grain,
 * Fringe the lines, Holo how much of the picture the liquid covers, Haze the
 * dust, Speed every period. Integer-exact. */
/* The liquid's gradient: one period of eight samples, repeated — the
   reference's stream in cross-section: a grey-lavender body, a darker
   trough, then a crest rising through blue and cyan to a white core.
   Forty-eight periods over the phase, so a half-sweep of the cycle is
   exactly twenty-four and the loop has no seam. */
const LQ_P = ["0.5 0.5 0.3 0.5 0.48 0.45 0.93 0.45 ", "0.52 0.52 0.32 0.52 0.75 0.95 1 0.95 ", "0.7 0.7 0.46 0.7 0.92 1 1 1 "];
/* The lines: four periods of eight samples (one per hue — pale lilac,
   pink, blue, cyan), alpha a one-sample needle in each (lnA, in
   liquidNew, because its height is Fringe), repeated six times:
   twenty-four lines over the phase, twelve to a half-sweep, a multiple of
   four. A needle, so a line is a pixel or two wherever the luma crosses a
   level however gentle the slope; adjacent outlines in different colours,
   the reference's iridescence. */
const LN_P = ["0.85 0.85 0.85 0.85 0.85 0.85 0.85 0.85 1 1 1 1 1 1 1 1 0.55 0.55 0.55 0.55 0.55 0.55 0.55 0.55 0.55 0.55 0.55 0.55 0.55 0.55 0.55 0.55 ", "0.85 0.85 0.85 0.85 0.85 0.85 0.85 0.85 0.62 0.62 0.62 0.62 0.62 0.62 0.62 0.62 0.68 0.68 0.68 0.68 0.68 0.68 0.68 0.68 1 1 1 1 1 1 1 1 ", "1 1 1 1 1 1 1 1 0.92 0.92 0.92 0.92 0.92 0.92 0.92 0.92 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 "];
/* THE DROPLETS, an extra layer over the liquid and the lines: one rim at
   the middle level of a bead field — sixty-five samples, the rim five of
   them, a hairline — its channels a sample apart, so each loop is outlined
   in a thin-film fringe, pink outside through violet and white to cyan and
   blue within. One rim and no palette cycle: cycling a level through a field
   with flat areas lights whole regions at once. Alpha in hundredths; its
   height is Fringe. */
const DR_P = ["0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0.78 0.95 0.4 0.45 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0", "0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.4 0.5 0.92 0.95 0.5 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0", "0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.85 1 1 1 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0"];
const DR_A = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 60, 100, 100, 100, 60, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
/* A table: `n` copies of a period, closed by the period's first value. */
const tbl = (per: string, n: number) => per.repeat(n) + per.slice(0, per.indexOf(" "));

function liquidNew(ctx: LayerContext, fseed: number): { defs: string; overlay: string } {
  const { sw, sh } = ctx;
  const warp = Math.round(ctx.n("liquidFlow", "warp", 55));
  const detail = Math.round(ctx.n("liquidFlow", "detail", 45));
  const fringe = Math.round(ctx.n("liquidFlow", "fringe", 55));
  const holo = Math.round(ctx.n("liquidFlow", "holo", 65));
  const haze = Math.round(ctx.n("liquidFlow", "haze", 45));
  const speed = Math.round(ctx.n("liquidFlow", "speed", 50));
  const k = Math.round(ctx.scale * 1000);
  /* scale * n / d, in display units, two decimals. */
  const u = (n: number, d: number) => fxDiv(k * n, d * 1000);
  /* Base period, hundredths of a second: 16 s at Speed 0, 5.2 at 50 (where
     it always was), 2 at 100. It used to run 8 -> 2.4 s, a 3x range that
     read as Speed doing nothing. Two linear pieces, integer-exact. */
  const tb = speed <= 50 ? 1600 - Math.floor((speed * 1080) / 50) : 520 - Math.floor(((speed - 50) * 320) / 50);
  const up = Math.round(24 * ctx.scale);
  /* The noise drifts up to 45 units; the region carries a margin of 60 so
     the picture's edge never sees the noise's edge. */
  const M = Math.floor((60 * k) / 1000);
  const T = (n: number) => fxDiv(n * tb, 1000);
  const EASE = `calcMode="spline" keyTimes="0;0.5;1" keySplines="0.45 0 0.55 1;0.45 0 0.55 1" repeatCount="indefinite"/>`;
  /* Eased there-and-back between -v and +v. */
  const sway = (attr: string, v: number, dur: string) =>
    `<animate attributeName="${attr}" values="${u(-v, 1)};${u(v, 1)};${u(-v, 1)}" dur="${dur}s" ${EASE}`;
  /* The lines' alpha period: a one-sample needle per hue, its height
     Fringe — built here so the strength costs no pass of its own. */
  const pk = fxDiv(40 + fringe, 100);
  const lnA = `0 0 0 0 ${pk} 0 0 0 `.repeat(4);
  /* The droplets: alpha period scaled by Fringe, and the bead field's tile
     (160 units — a stitched noise tile repeats exactly, so sliding it one
     tile is a seamless loop). */
  const dA = DR_A.map((v) => (v ? fxDiv(v * (40 + fringe), 10000) : "0")).join(" ");
  const dt = 160;
  /* The palette cycle: phase x 0.5, plus an intercept running 0 -> 0.5. */
  const cyc = (chs: string) => chs.split("").map((c) =>
    `<feFunc${c} type="linear" slope="0.5" intercept="0"><animate attributeName="intercept" values="0;0.5" dur="${T(30)}s" repeatCount="indefinite"/></feFunc${c}>`).join("");
  const region = `filterUnits="userSpaceOnUse" x="-${ix(M)}" y="-${ix(M)}" width="${ix(sw + 2 * M)}" height="${ix(sh + 2 * M)}" color-interpolation-filters="sRGB"`;
  /* Three deviations of the liquid's blur (6 units), rounded up: past that
     the spec's three-box blur of a field that is zero outside the picture is
     exactly zero. */
  const Mb = Math.floor((18 * k + 999) / 1000);
  /* THE STILL HALF. Everything here is derived from the picture alone and
     never moves, so it is computed once, in its own filter, on an element
     with its own compositing layer, and liqNeon, the animated half, reads
     it as its SourceGraphic instead of the artwork.

     This split is the whole of Liquid Flow's frame rate. Chromium re-runs
     an animated filter's entire graph on every SMIL tick (whether or not
     the sampled value changed: discrete stepping was measured and does
     nothing), and nothing inside a filter survives from one tick to the
     next. But a promoted child is rasterised once and kept, and a filter on
     its parent reads that raster. With the light field's two blurs inside
     the animated graph, an Extreme token's frame was 45 ms at 900 px tall
     against 11 with the liquid frozen; with them here it is 13. Take away
     the will-change on the child and it is 41 again: the promotion is what
     makes the cache.

     One opaque image, three fields: R is P, nearness to the light (the
     blurred bright parts, pushed down: 3 x alpha of Pb); G the zone the
     light sheds into — near it (5 x Pb) but not on it (6 x the near-light
     cut-out rc0) — which gates the droplets and the lines; B the luma.
     Opaque, because a field carried in alpha would premultiply the others
     away; disjoint channels, so adding them is exact. The luma passing
     through eight bits here moves the odd iso-line or band edge by a pixel
     against computing it in the animated graph, which the bands' 48-period
     table makes visible only side by side.

     R and G used to be the raw Pb and rc0, and liqNeon scaled Pb twice,
     scaled rc0 and gated through both, every tick: nine passes for a
     product of two still fields. Three more passes here, once, leave three
     there (one to lift G into alpha, one "in" each for the drops and the
     lines). P is the same clamped 3 x Pb; the zone is rounded once instead
     of twice. Measured with the merge cut below: live x4 273-367 -> 148-182
     ms a frame, diff mean 0.01 / 255. */
  const still =
    `<filter id="liqStat" ${region}>` +
    `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.75 1.47 0.29 0 -0.6" result="rb"/>` +
    `<feGaussianBlur in="rb" stdDeviation="${u(20 + Math.floor(haze / 2), 1)}"/>` +
    `<feOffset dy="${u(18, 1)}" result="Pb"/>` +
    `<feGaussianBlur in="rb" stdDeviation="${u(3, 1)}" result="rc0"/>` +
    `<feColorMatrix in="Pb" type="matrix" values="0 0 0 3 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1" result="sR"/>` +
    `<feColorMatrix in="Pb" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 5 0" result="Pa"/>` +
    `<feColorMatrix in="rc0" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 6 0" result="rc"/>` +
    `<feComposite in="Pa" in2="rc" operator="out" result="zn"/>` +
    `<feColorMatrix in="zn" type="matrix" values="0 0 0 0 0  0 0 0 1 0  0 0 0 0 0  0 0 0 0 1" result="sG"/>` +
    `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0.299 0.587 0.114 0 0  0 0 0 0 1" result="sB"/>` +
    `<feComposite in="sR" in2="sG" operator="arithmetic" k2="1" k3="1" result="sRG"/>` +
    `<feComposite in="sRG" in2="sB" operator="arithmetic" k2="1" k3="1"/></filter>`;
  const defs =
    `<filter id="liqNeon" ${region}>` +
    /* The flow: long low noise stretched along x, drifting on a Lissajous
       path; and a finer ripple drifting faster, the glassy wobble. */
    `<feTurbulence type="fractalNoise" baseFrequency="${fxDiv(15 + Math.floor(detail / 8), 10000, 4)} ${fxDiv(70 + Math.floor(detail / 3), 10000, 4)}" numOctaves="1" seed="${ix(fseed + 13)}" result="fn"/>` +
    `<feOffset in="fn" result="fo">${sway("dx", 45, T(42))}${sway("dy", 35, T(58))}</feOffset>` +
    `<feTurbulence type="fractalNoise" baseFrequency="${fxDiv(150 + detail, 10000, 4)}" numOctaves="1" seed="${ix(fseed + 31)}" result="rn"/>` +
    `<feOffset in="rn" result="ro">${sway("dx", 14, T(16))}${sway("dy", 12, T(22))}</feOffset>` +
    /* The luma, from the still half's blue, back in every channel as the
       artwork's luma always was here. */
    `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 1 0 0  0 0 1 0 0  0 0 1 0 0  0 0 1 0 0" result="L"/>` +
    /* THE LIQUID. The luma softened until the drawing's detail is gone and
       only its masses remain, dragged by the flow and rippled: a smooth field
       of long wavy swells — the stream. It used to be mixed 60/40 with a
       near-linear ramp dragged by the same flow (the stream's "bands"), but
       the flow noise bent those dense parallel stripes at every kink of its
       Perlin lattice, and over a flat sky the water read as triangles; a
       caustic web tried in their place (11 Dec) drifted too slowly with the
       flow to read as anything but a still white net. So the luma alone,
       palette-cycled into the gradient, and painted where the softened luma
       is bright: the liquid pours over the picture's light masses and round
       their corners, and its edge flows. */
    /* The blur carries a subregion because the flow drags luma in from up
       to (40 + Warp) / 2 units away, about the region's whole margin, so
       without one it is computed over the region on every tick. There is no
       luma outside the picture (the still half's blue is zero there), so the
       frame plus three deviations holds everything that is not zero: the
       same pixels, over 1.2x the frame instead of 1.67x. */
    `<feGaussianBlur in="L" x="-${ix(Mb)}" y="-${ix(Mb)}" width="${ix(sw + 2 * Mb)}" height="${ix(sh + 2 * Mb)}" stdDeviation="${u(6, 1)}" result="Lb"/>` +
    `<feDisplacementMap in="Lb" in2="fo" scale="${u(40 + warp, 1)}" xChannelSelector="R" yChannelSelector="G" result="Ld"/>` +
    `<feDisplacementMap in="Ld" in2="ro" scale="${u(8, 1)}" xChannelSelector="G" yChannelSelector="B" result="Ld2"/>` +
    `<feComponentTransfer in="Ld2" result="ph">${cyc("RGB")}</feComponentTransfer>` +
    `<feComponentTransfer in="ph" result="lq"><feFuncR type="table" tableValues="${tbl(LQ_P[0]!, 48)}"/><feFuncG type="table" tableValues="${tbl(LQ_P[1]!, 48)}"/><feFuncB type="table" tableValues="${tbl(LQ_P[2]!, 48)}"/></feComponentTransfer>` +
    `<feColorMatrix in="Ld" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${fxDiv((50 + holo) * 3, 100)} 0 0 0 -${fxDiv(13, 10)}" result="gA"/>` +
    `<feComposite in="lq" in2="gA" operator="in" result="liq"/>` +
    /* THE LINES, over everything: iso-lines of the luma, wobbled by the
       ripple so they shimmer, crawling as the levels cycle. */
    `<feDisplacementMap in="L" in2="ro" scale="${u(3, 1)}" xChannelSelector="R" yChannelSelector="G" result="Lw"/>` +
    /* Plus a little pixel-fine noise. A flat area of the drawing sits at
       one luma, so when the cycling level reached it the whole area lit as
       one "line" and flashed; with noise in the phase it only glitters as a
       level passes — the reference's dotted texture. The luma is squeezed
       to 0.85 first so luma plus noise barely clamps. Then the phase is
       copied into alpha, where the needle table reads it. The noise weighs
       0.1, half what it did, with k4 raised to keep the mean (11 Dec).  */
    `<feTurbulence type="fractalNoise" baseFrequency="0.6" numOctaves="1" seed="${ix(fseed + 7)}" result="gn"/>` +
    `<feComposite in="Lw" in2="gn" operator="arithmetic" k2="0.85" k3="0.1" k4="0.01" result="Lm"/>` +
    `<feColorMatrix in="Lm" type="matrix" values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  1 0 0 0 0" result="Lw2"/>` +
    `<feComponentTransfer in="Lw2" result="lph">${cyc("RGBA")}</feComponentTransfer>` +
    `<feComponentTransfer in="lph" result="ln0"><feFuncR type="table" tableValues="${tbl(LN_P[0]!, 6)}"/><feFuncG type="table" tableValues="${tbl(LN_P[1]!, 6)}"/><feFuncB type="table" tableValues="${tbl(LN_P[2]!, 6)}"/><feFuncA type="table" tableValues="${tbl(lnA, 6)}"/></feComponentTransfer>` +
    /* No lines in the near-black: there they are only glitter, and across a
       dark background it read as television snow. */
    `<feColorMatrix in="L" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 5 -0.6" result="lg"/>` +
    `<feComposite in="ln0" in2="lg" operator="in" result="ln"/>` +
    /* THE DROPLETS, shed by the light. Every pixel knows how near the light
       it is — P: the artwork's bright parts (2.5 x luma - 0.6) blurred
       out and pushed a little down, the way water runs off — and the bead
       cut depends on it: v = 3 x noise + 0.5 P - 1.65, rim at v = 0.5. At
       the light's edge (P = 1) the cut sits low on the noise and the beads
       are large; further out it climbs, so they get smaller and smaller,
       and past the reach (P near 0) it is above every peak and no bead
       survives. Their opacity fades with P as well, and the light itself is
       cut out, since light-rimmed beads vanish against it. The bead field is
       a stitched 160-unit tile, opaque (turbulence carries noise in alpha,
       so its colour would arrive premultiplied), sliding down one tile and
       looping, so the drops run off the light while P stays put. */
    /* Two bead fields, two thirds of the old bead size, running down off the light
       at different speeds, the second also swaying across. Their AVERAGE is
       cut, so a bead is where the two fields' bumps coincide: as one field
       overtakes the other, neighbouring beads run into each other and fuse,
       then pinch apart and go on — water on glass. One field sliding alone
       (10 Dec and before) only translated a fixed pattern of beads. */
    `<feTurbulence type="fractalNoise" baseFrequency="${fxDiv(1150 + 4 * detail, 10000, 4)}" numOctaves="1" seed="${ix(fseed + 9)}" stitchTiles="stitch" x="0" y="0" width="${ix(dt)}" height="${ix(dt)}" result="dn0"/>` +
    `<feColorMatrix in="dn0" x="0" y="0" width="${ix(dt)}" height="${ix(dt)}" type="matrix" values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 0 1" result="dn0o"/>` +
    `<feTile in="dn0o" x="-${ix(dt)}" y="-${ix(dt)}" width="${ix(sw + 2 * dt)}" height="${ix(sh + 2 * dt)}" result="dn1"/>` +
    `<feOffset in="dn1" result="doA"><animate attributeName="dy" values="0;${ix(dt)}" dur="${T(60)}s" repeatCount="indefinite"/></feOffset>` +
    `<feTurbulence type="fractalNoise" baseFrequency="${fxDiv(1150 + 4 * detail, 10000, 4)}" numOctaves="1" seed="${ix(fseed + 19)}" stitchTiles="stitch" x="0" y="0" width="${ix(dt)}" height="${ix(dt)}" result="dm0"/>` +
    `<feColorMatrix in="dm0" x="0" y="0" width="${ix(dt)}" height="${ix(dt)}" type="matrix" values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 0 1" result="dm0o"/>` +
    `<feTile in="dm0o" x="-${ix(dt)}" y="-${ix(dt)}" width="${ix(sw + 2 * dt)}" height="${ix(sh + 2 * dt)}" result="dm1"/>` +
    `<feOffset in="dm1" result="doB"><animate attributeName="dy" values="0;${ix(dt)}" dur="${T(38)}s" repeatCount="indefinite"/>${sway("dx", 24, T(27))}</feOffset>` +
    `<feComposite in="doA" in2="doB" operator="arithmetic" k2="0.5" k3="0.5" result="do"/>` +
    /* P is the still half's red, read where it lies: only the red of dv is
       ever looked at (dp copies it everywhere), so the still half itself is
       the second operand and P costs no pass. x4.2 rather than x3: the
       average of two fields has 1/sqrt(2) of one field's spread, so the gain
       keeps the old statistics (and therefore the old clustering round the
       light), and k4 shifts down by the extra 1.2 x 0.5 to keep the old
       mean. */
    `<feComposite in="do" in2="SourceGraphic" operator="arithmetic" k2="4.2" k3="0.5" k4="-2.25" result="dv"/>` +
    `<feColorMatrix in="dv" type="matrix" values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  1 0 0 0 0" result="dp"/>` +
    `<feComponentTransfer in="dp" result="dr0"><feFuncR type="table" tableValues="${DR_P[0]}"/><feFuncG type="table" tableValues="${DR_P[1]}"/><feFuncB type="table" tableValues="${DR_P[2]}"/><feFuncA type="table" tableValues="${dA}"/></feComponentTransfer>` +
    /* The zone the light sheds into, from the still half's green (see
       liqStat): near the light but not on it, since light-rimmed beads
       vanish against it. */
    `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 1 0 0 0" result="zn"/>` +
    `<feComposite in="dr0" in2="zn" operator="in" result="drop"/>` +
    /* The lines and their glitter only where the drops are: the same zone
       the beads are shed into. Over the whole picture the glitter read as
       noise across every bright flat area — a sky was a field of white
       specks (11 Dec). Gating in alpha with "in" is nearly free in this
       animated graph. */
    `<feComposite in="ln" in2="zn" operator="in" result="lnP"/>` +
    /* The merge is cut to the frame. The region's margin exists for the
       noise, which slides in from outside, and for the luma the flow drags
       in; but #liqNc throws the margin of the OUTPUT away, and the promoted
       layer this filter sits on is the size of its region, re-run every
       tick. A subregion on the last primitive is what Chromium asks every
       input for, so each pass now covers the frame plus what it reaches
       for, not 1.67x the frame: live x4 323 -> 205 ms a frame (patin33,
       liquidFlow#1), the same pixels. A one-shot raster gains nothing; the
       clip already bounded it there. */
    `<feMerge x="0" y="0" width="${ix(sw)}" height="${ix(sh)}"><feMergeNode in="liq"/><feMergeNode in="lnP"/><feMergeNode in="drop"/></feMerge></filter>` +
    still +
    `<clipPath id="liqNc"><rect width="${ix(sw)}" height="${ix(sh)}"/></clipPath>` +
    `<filter id="liqDust" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
    /* Luma in ALPHA, colour zero: arithmetic subtracts alpha too, so the
       gate (blur - luma) is only representable there — with luma in the
       colour channels the two opaque alphas cancelled and no speck showed. */
    `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.299 0.587 0.114 0 0" result="dL"/>` +
    `<feGaussianBlur in="dL" stdDeviation="${u(10, 1)}" result="dB"/>` +
    `<feComposite in="dB" in2="dL" operator="arithmetic" k2="4" k3="-4" result="dG"/>` +
    `<feTurbulence type="fractalNoise" baseFrequency="0.7" numOctaves="1" seed="${ix(fseed + 61)}" result="dN"/>` +
    `<feColorMatrix in="dN" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  14 0 0 0 -8.7" result="dS"/>` +
    `<feComposite in="dS" in2="dG" operator="in" result="dM"/>` +
    `<feColorMatrix in="dM" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 ${fxDiv(haze, 12, 3)} 0" result="dMa"/>` +
    `<feGaussianBlur in="SourceGraphic" stdDeviation="${u(6, 1)}" result="dC"/>` +
    `<feComponentTransfer in="dC" result="dC2"><feFuncR type="linear" slope="2" intercept="0.2"/>` +
    `<feFuncG type="linear" slope="2" intercept="0.2"/><feFuncB type="linear" slope="2" intercept="0.3"/></feComponentTransfer>` +
    `<feComposite in="dC2" in2="dMa" operator="in"/></filter>`;
  const tw = T(3);
  const overlay =
    /* The clip keeps the margin's water off the frame's edge; the promoted
       group gives the animated filter a compositing layer of its own, so
       its repaint never reaches what is beneath.

       mix-blend-mode luminosity: the water keeps only its LIGHT — body,
       lines, bead rims — and takes hue and saturation from the picture
       beneath, so it is the picture's own colour flowing rather than a
       lavender-and-cyan foil (11 Dec, by request: "less blue"). The palette
       tables above therefore decide brightness only. It was tried once
       before (10 Dec) and dropped for the rectangles it showed, but those
       were the stream's ramp bands, since removed. On the outer group,
       because a clip-path isolates a group and a blend inside it would have
       nothing to blend with. */
    `\n  <g data-l="liquidFlow" clip-path="url(#liqNc)" style="mix-blend-mode:luminosity"><g style="will-change:transform">` +
    /* The animated half over the still half's promoted layer; see liqStat. */
    `<g filter="url(#liqNeon)"><g style="will-change:transform"><use href="${SRC}" filter="url(#liqStat)"/></g></g></g>` +
    `</g>` +
    /* Mist: two screen-blended copies of a bright, blurred picture,
       crossfading over each other, one offset — a dust of light over the
       water that also breaks up the bands' straight edges. */
    (haze > 0
      ? `\n  <g data-l="liquidFlow" style="mix-blend-mode:screen"><g style="will-change:transform">` +
        `<animateTransform attributeName="transform" type="translate" values="0,0;0,-${ix(up)};0,0" dur="${fxDiv(4 * tb, 100)}s" ${EASE}` +
        `<g style="will-change:opacity"><animate attributeName="opacity" values="1;0.15;1" dur="${tw}s" begin="0s" ${EASE}<use href="${ctx.srcFull}" filter="url(#liqDust)"/></g>` +
        `<g style="will-change:opacity" transform="translate(${ix(Math.floor(up / 2))},${ix(up)})" opacity="0.15"><animate attributeName="opacity" values="0.15;1;0.15" dur="${tw}s" begin="0s" ${EASE}<use href="${ctx.srcFull}" filter="url(#liqDust)"/></g></g></g>`
      : "");
  return { defs, overlay };
}

const liquidFlow: Layer = {
  key: "liquidFlow",
  order: 10,
  additive: true,
  /* It redraws the picture as displayed under the water. */
  samplesTreated: true,
  emit(ctx: LayerContext): Emission {
    /* The seed is all the water needs from the plan. The plan's other
       numbers (spread, wisps, film) drew the Old look — edge light and
       drifting wisps — deleted 27 Nov; the GPU paint still reads them. */
    const { fseed } = planLiquidFlow(ctx);
    return liquidNew(ctx, fseed);
  },
};

export default [liquidFlow];
