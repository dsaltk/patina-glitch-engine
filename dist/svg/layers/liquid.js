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
import { SRC } from "../context.js";
const WISPS = 5;
/* Eight directions, picked by seed. Integer-only — no trig, so Solidity
   reaches the same two numbers. Water mostly runs down, so the table is
   weighted that way rather than being a full compass. */
const LF_DIRS = [[0, 1], [1, 1], [-1, 1], [1, 1], [0, 1], [-1, 1], [1, 0], [-1, 0]];
/** The wisps' spread-states: [spread x D, brightness] — birth, mid-flight,
 *  dissolve. Each also travels D * (0.35 + spread * 0.45) along `dir`. */
export const LF_SPREADS = [[0.3, 0.95], [1.05, 0.85], [1.9, 0.5]];
export function planLiquidFlow(ctx) {
    const drift = ctx.n("liquidFlow", "warp", 55) / 100;
    const detail = ctx.n("liquidFlow", "detail", 45) / 100;
    const irid = ctx.n("liquidFlow", "fringe", 55) / 100;
    const holo = ctx.n("liquidFlow", "holo", 65) / 100;
    const mist = ctx.n("liquidFlow", "haze", 45) / 100;
    const speed = ctx.n("liquidFlow", "speed", 50) / 100;
    const fseed = Math.floor(ctx.n("liquidFlow", "seed", 7) * 7 + 3);
    const D = 24 + drift * 90; // wisp travel distance, px
    const bfW = 0.012 + detail * 0.02; // drift-path field scale
    const Tb = 8 - speed * 5.6; // wisp lifecycle
    const T = Tb * 0.4; // pinned shimmer tempo
    const lnSlope = 6 + holo * 8;
    const holoOp = 0.3 + holo * 0.45;
    const sat = 1.2 + irid * 2.2;
    const mix = irid * 0.55; // rainbow sheen over the image colours
    const mistOp = mist * 0.3;
    /* How far each spread-state travels over its lifecycle: further the wider
       it has already spread, so the light is visibly leaving its contour. */
    const travel = LF_SPREADS.map(([s]) => Math.round(D * (0.35 + s * 0.45)));
    return { D, bfW, Tb, T, lnSlope, holoOp, sat, mix, mistOp, fseed, dir: LF_DIRS[fseed % 8], travel };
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
 * whole input is one cached image, it sits on its own compositing layer,
 * nothing is masked over it, and it is measured: ~35 fps at the tool's size
 * at 2x device pixels on an M1 Pro, droplets included. The cost is the number of full-frame passes.
 * Reading #srcTF instead would put the whole base chain under the animation
 * (a mask that once read it fell to 7 fps), so the liquid follows the
 * original geometry, not Slit Scan's or Byte Bend's.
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
const tbl = (per, n) => per.repeat(n) + per.slice(0, per.indexOf(" "));
function liquidNew(ctx, fseed, look) {
    const { sw, sh } = ctx;
    const warp = Math.round(ctx.n("liquidFlow", "warp", 55));
    const detail = Math.round(ctx.n("liquidFlow", "detail", 45));
    const fringe = Math.round(ctx.n("liquidFlow", "fringe", 55));
    const holo = Math.round(ctx.n("liquidFlow", "holo", 65));
    const haze = Math.round(ctx.n("liquidFlow", "haze", 45));
    const speed = Math.round(ctx.n("liquidFlow", "speed", 50));
    const k = Math.round(ctx.scale * 1000);
    /* scale * n / d, in display units, two decimals. */
    const u = (n, d) => fxDiv(k * n, d * 1000);
    const tb = 800 - Math.floor((speed * 560) / 100);
    const up = Math.round(24 * ctx.scale);
    /* The noise drifts up to 45 units; the region carries a margin of 60 so
       the picture's edge never sees the noise's edge. */
    const M = Math.floor((60 * k) / 1000);
    const T = (n) => fxDiv(n * tb, 1000);
    const EASE = `calcMode="spline" keyTimes="0;0.5;1" keySplines="0.45 0 0.55 1;0.45 0 0.55 1" repeatCount="indefinite"/>`;
    /* Eased there-and-back between -v and +v. */
    const sway = (attr, v, dur) => `<animate attributeName="${attr}" values="${u(-v, 1)};${u(v, 1)};${u(-v, 1)}" dur="${dur}s" ${EASE}`;
    /* The lines' alpha period: a one-sample needle per hue, its height
       Fringe — built here so the strength costs no pass of its own. */
    const pk = fxDiv((40 + fringe) * look, 10000);
    const lnA = `0 0 0 0 ${pk} 0 0 0 `.repeat(4);
    /* The droplets: alpha period scaled by Fringe, and the bead field's tile
       (160 units — a stitched noise tile repeats exactly, so sliding it one
       tile is a seamless loop). */
    const dA = DR_A.map((v) => (v ? fxDiv(v * (40 + fringe) * look, 1000000) : "0")).join(" ");
    const dt = 160;
    /* The palette cycle: phase x 0.5, plus an intercept running 0 -> 0.5. */
    const cyc = (chs) => chs.split("").map((c) => `<feFunc${c} type="linear" slope="0.5" intercept="0"><animate attributeName="intercept" values="0;0.5" dur="${T(30)}s" repeatCount="indefinite"/></feFunc${c}>`).join("");
    const defs = `<filter id="liqNeon" filterUnits="userSpaceOnUse" x="-${ix(M)}" y="-${ix(M)}" width="${ix(sw + 2 * M)}" height="${ix(sh + 2 * M)}" color-interpolation-filters="sRGB">` +
        /* The flow: long low noise stretched along x, drifting on a Lissajous
           path; and a finer ripple drifting faster, the glassy wobble. */
        `<feTurbulence type="fractalNoise" baseFrequency="${fxDiv(15 + Math.floor(detail / 8), 10000, 4)} ${fxDiv(70 + Math.floor(detail / 3), 10000, 4)}" numOctaves="1" seed="${ix(fseed + 13)}" result="fn"/>` +
        `<feOffset in="fn" result="fo">${sway("dx", 45, T(42))}${sway("dy", 35, T(58))}</feOffset>` +
        `<feTurbulence type="fractalNoise" baseFrequency="${fxDiv(150 + detail, 10000, 4)}" numOctaves="1" seed="${ix(fseed + 31)}" result="rn"/>` +
        `<feOffset in="rn" result="ro">${sway("dx", 14, T(16))}${sway("dy", 12, T(22))}</feOffset>` +
        `<feColorMatrix in="SourceGraphic" type="matrix" values="0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0" result="L"/>` +
        /* THE LIQUID. The luma softened until the drawing's detail is gone and
           only its masses remain, dragged by the flow and rippled: a smooth field
           of long wavy swells — the stream. Mixed with the dragged ramp below,
           palette-cycled into the gradient, and painted where the softened luma
           is bright: the liquid pours over the picture's light masses and round
           their corners, and its edge flows. */
        `<feGaussianBlur in="L" stdDeviation="${u(6, 1)}" result="Lb"/>` +
        `<feDisplacementMap in="Lb" in2="fo" scale="${u((40 + warp) * look, 100)}" xChannelSelector="R" yChannelSelector="G" result="Ld"/>` +
        `<feDisplacementMap in="Ld" in2="ro" scale="${u(8 * look, 100)}" xChannelSelector="G" yChannelSelector="B" result="Ld2"/>` +
        /* The stream's bands: a near-linear ramp dragged by the same flow. A
           ramp's contours are parallel lines; dragged, they are long parallel
           waves — marbling's combed bands — and mixed with the softened luma
           they bend round the picture's masses. */
        `<feTurbulence type="fractalNoise" baseFrequency="0.0006" numOctaves="1" seed="${ix(fseed + 5)}" result="rp0"/>` +
        `<feColorMatrix in="rp0" type="matrix" values="3 3 0 0 -2.5  3 3 0 0 -2.5  3 3 0 0 -2.5  0 0 0 0 1" result="rp1"/>` +
        `<feDisplacementMap in="rp1" in2="fo" scale="${u((100 + 3 * warp) * look, 100)}" xChannelSelector="R" yChannelSelector="G" result="rp"/>` +
        `<feComposite in="Ld2" in2="rp" operator="arithmetic" k2="0.4" k3="0.6" result="mix"/>` +
        `<feComponentTransfer in="mix" result="ph">${cyc("RGB")}</feComponentTransfer>` +
        `<feComponentTransfer in="ph" result="lq"><feFuncR type="table" tableValues="${tbl(LQ_P[0], 48)}"/><feFuncG type="table" tableValues="${tbl(LQ_P[1], 48)}"/><feFuncB type="table" tableValues="${tbl(LQ_P[2], 48)}"/></feComponentTransfer>` +
        `<feColorMatrix in="Ld" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${fxDiv((50 + holo) * 3 * look, 10000)} 0 0 0 -${fxDiv(13 * look, 1000)}" result="gA"/>` +
        `<feComposite in="lq" in2="gA" operator="in" result="liq"/>` +
        /* THE LINES, over everything: iso-lines of the luma, wobbled by the
           ripple so they shimmer, crawling as the levels cycle. */
        `<feDisplacementMap in="L" in2="ro" scale="${u(3 * look, 100)}" xChannelSelector="R" yChannelSelector="G" result="Lw"/>` +
        /* Plus a little pixel-fine noise. A flat area of the drawing sits at
           one luma, so when the cycling level reached it the whole area lit as
           one "line" and flashed; with noise in the phase it only glitters as a
           level passes — the reference's dotted texture. The luma is squeezed
           to 0.85 first so luma plus noise barely clamps. Then the phase is
           copied into alpha, where the needle table reads it. */
        `<feTurbulence type="fractalNoise" baseFrequency="0.6" numOctaves="1" seed="${ix(fseed + 7)}" result="gn"/>` +
        `<feComposite in="Lw" in2="gn" operator="arithmetic" k2="0.85" k3="0.2" k4="-0.04" result="Lm"/>` +
        `<feColorMatrix in="Lm" type="matrix" values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  1 0 0 0 0" result="Lw2"/>` +
        `<feComponentTransfer in="Lw2" result="lph">${cyc("RGBA")}</feComponentTransfer>` +
        `<feComponentTransfer in="lph" result="ln0"><feFuncR type="table" tableValues="${tbl(LN_P[0], 6)}"/><feFuncG type="table" tableValues="${tbl(LN_P[1], 6)}"/><feFuncB type="table" tableValues="${tbl(LN_P[2], 6)}"/><feFuncA type="table" tableValues="${tbl(lnA, 6)}"/></feComponentTransfer>` +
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
        `<feTurbulence type="fractalNoise" baseFrequency="${fxDiv(800 + 3 * detail, 10000, 4)}" numOctaves="1" seed="${ix(fseed + 9)}" stitchTiles="stitch" x="0" y="0" width="${ix(dt)}" height="${ix(dt)}" result="dn0"/>` +
        `<feColorMatrix in="dn0" x="0" y="0" width="${ix(dt)}" height="${ix(dt)}" type="matrix" values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 0 1" result="dn0o"/>` +
        `<feTile in="dn0o" x="-${ix(dt)}" y="-${ix(dt)}" width="${ix(sw + 2 * dt)}" height="${ix(sh + 2 * dt)}" result="dn1"/>` +
        `<feOffset in="dn1" result="do"><animate attributeName="dy" values="0;${ix(dt)}" dur="${T(90)}s" repeatCount="indefinite"/></feOffset>` +
        `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.75 1.47 0.29 0 -0.6" result="rb"/>` +
        `<feGaussianBlur in="rb" stdDeviation="${u(20 + Math.floor(haze / 2), 1)}"/>` +
        `<feOffset dy="${u(18, 1)}" result="Pb"/>` +
        `<feColorMatrix in="Pb" type="matrix" values="0 0 0 3 0  0 0 0 3 0  0 0 0 3 0  0 0 0 0 1" result="P"/>` +
        `<feComposite in="do" in2="P" operator="arithmetic" k2="3" k3="0.5" k4="-1.65" result="dv"/>` +
        `<feColorMatrix in="dv" type="matrix" values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  1 0 0 0 0" result="dp"/>` +
        `<feComponentTransfer in="dp" result="dr0"><feFuncR type="table" tableValues="${DR_P[0]}"/><feFuncG type="table" tableValues="${DR_P[1]}"/><feFuncB type="table" tableValues="${DR_P[2]}"/><feFuncA type="table" tableValues="${dA}"/></feComponentTransfer>` +
        `<feComponentTransfer in="Pb" result="Pa"><feFuncA type="linear" slope="5"/></feComponentTransfer>` +
        `<feComposite in="dr0" in2="Pa" operator="in" result="dr1"/>` +
        `<feGaussianBlur in="rb" stdDeviation="${u(3, 1)}" result="rc0"/>` +
        `<feComponentTransfer in="rc0" result="rc"><feFuncA type="linear" slope="6"/></feComponentTransfer>` +
        `<feComposite in="dr1" in2="rc" operator="out" result="drop"/>` +
        `<feMerge><feMergeNode in="liq"/><feMergeNode in="ln"/><feMergeNode in="drop"/></feMerge></filter>` +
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
        `<feColorMatrix in="dM" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 ${fxDiv(haze * look, 1200, 3)} 0" result="dMa"/>` +
        `<feGaussianBlur in="SourceGraphic" stdDeviation="${u(6, 1)}" result="dC"/>` +
        `<feComponentTransfer in="dC" result="dC2"><feFuncR type="linear" slope="2" intercept="0.2"/>` +
        `<feFuncG type="linear" slope="2" intercept="0.2"/><feFuncB type="linear" slope="2" intercept="0.3"/></feComponentTransfer>` +
        `<feComposite in="dC2" in2="dMa" operator="in"/></filter>`;
    const tw = T(3);
    const overlay = 
    /* The clip keeps the margin's water off the frame's edge; the promoted
       group gives the animated filter a compositing layer of its own, so
       its repaint never reaches what is beneath. */
    `\n  <g data-l="liquidFlow" clip-path="url(#liqNc)"><g style="will-change:transform">` +
        `<use href="${SRC}" filter="url(#liqNeon)"/></g>` +
        `</g>` +
        (haze > 0
            ? `\n  <g data-l="liquidFlow" style="mix-blend-mode:screen"><g style="will-change:transform">` +
                `<animateTransform attributeName="transform" type="translate" values="0,0;0,-${ix(up)};0,0" dur="${fxDiv(4 * tb, 100)}s" ${EASE}` +
                `<g style="will-change:opacity"><animate attributeName="opacity" values="1;0.15;1" dur="${tw}s" begin="0s" ${EASE}<use href="${ctx.srcFull}" filter="url(#liqDust)"/></g>` +
                `<g style="will-change:opacity" transform="translate(${ix(Math.floor(up / 2))},${ix(up)})" opacity="0.15"><animate attributeName="opacity" values="0.15;1;0.15" dur="${tw}s" begin="0s" ${EASE}<use href="${ctx.srcFull}" filter="url(#liqDust)"/></g></g></g>`
            : "");
    return { defs, overlay };
}
const liquidFlow = {
    key: "liquidFlow",
    order: 10,
    additive: true,
    /* New redraws the picture as displayed under the water. */
    samplesTreated: true,
    emit(ctx) {
        const { sw, sh } = ctx;
        const { D, bfW, Tb, T, lnSlope, holoOp, sat, mix, mistOp, fseed, dir, travel } = planLiquidFlow(ctx);
        /* The shared edge extraction, verbatim in all four filters: the film shows
           the light at rest, the wisps displace the same light in flight.
    
           Every primitive is pinned to the PICTURE's bounds rather than the filter
           region. These filters run at 120% x 120% so the wisps have room to drift
           into, but the edge extraction has nothing to say out there: SourceGraphic
           is transparent beyond the artwork, so a convolution over that margin
           computes zeros at 44% of the total fill. Clipping it is exact, not a
           trade — the displacement downstream keeps the full region and can still
           carry light out into it.
    
           This is the layer's hot spot by a wide margin. Ablated on the built
           markup, neutering the four feConvolveMatrix calls took liquidFlow from
           10.1s to 1.8s; morphology was 15%, blur 49%, and all five turbulences
           together measured nothing at all. An earlier reading blamed morphology,
           but replacing it with a flood orphaned the edge chain feeding it, so
           Blink culled the convolve and the saving was booked to the wrong
           primitive. Ablate by clipping cost, not by cutting the graph. */
        const EDGE_BOX = ` x="0" y="0" width="${ix(sw)}" height="${ix(sh)}"`;
        const edge = `<feConvolveMatrix in="SourceGraphic" order="3" preserveAlpha="true" kernelMatrix="0 -1 0 -1 4 -1 0 -1 0"${EDGE_BOX} result="edgRaw"/>` +
            `<feColorMatrix in="edgRaw" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 1 1 0 -0.10"${EDGE_BOX} result="hA"/>` +
            `<feComponentTransfer in="hA"${EDGE_BOX} result="hMask"><feFuncA type="linear" slope="${fx(lnSlope)}" intercept="0"/></feComponentTransfer>` +
            `<feComposite in="SourceGraphic" in2="hMask" operator="in"${EDGE_BOX} result="edgC0"/>` +
            `<feComponentTransfer in="edgC0"${EDGE_BOX} result="edgC">` +
            `<feFuncR type="linear" slope="1.05"/><feFuncG type="linear" slope="1.05"/><feFuncB type="linear" slope="1.05"/>` +
            `</feComponentTransfer>`;
        /* The film: edge light plus the iridescent sheen, at a hue fixed from the
           seed. Everything here is static — this filter evaluates once and the
           renderer serves the cached result from then on. */
        const filmChain = edge +
            `<feTurbulence type="turbulence" baseFrequency="0.014 0.018" numOctaves="2" seed="${ix(fseed + 41)}" result="irN"/>` +
            `<feColorMatrix in="irN" type="hueRotate" values="${ix((fseed * 47) % 360)}" result="irH"/>` +
            `<feColorMatrix in="irH" type="saturate" values="${fx(sat)}" result="irS"/>` +
            `<feComponentTransfer in="irS" result="irP">` +
            `<feFuncR type="linear" slope="0.95" intercept="0.25"/><feFuncG type="linear" slope="0.95" intercept="0.27"/>` +
            `<feFuncB type="linear" slope="0.95" intercept="0.32"/><feFuncA type="linear" slope="0" intercept="1"/>` +
            `</feComponentTransfer>` +
            `<feComposite in="irP" in2="hMask" operator="in" result="iriL"/>` +
            `<feComponentTransfer in="iriL" result="sheen">` +
            `<feFuncR type="linear" slope="${fx(mix)}"/><feFuncG type="linear" slope="${fx(mix)}"/>` +
            `<feFuncB type="linear" slope="${fx(mix)}"/><feFuncA type="linear" slope="0" intercept="0"/>` +
            `</feComponentTransfer>` +
            `<feComposite in="edgC" in2="sheen" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="holoL"/>` +
            `<feMorphology in="holoL" operator="dilate" radius="0.7" result="holoFat"/>` +
            `<feComponentTransfer in="holoFat"><feFuncA type="linear" slope="0.3"/></feComponentTransfer>`;
        /* The wisps, as STATIC spread-states rather than an animated filter.
           Even reduced to one turbulence, a filter with the flight animated inside
           it re-evaluated ~25 full-frame passes per tick and held the worst case
           at 1.5 fps (5.6 without the layer; measured, and discrete stepping does
           not help — the renderer re-evaluates per tick whether or not the sampled
           value changed). So no filter animates at all: each spread-state bakes
           the same edge light displaced along the same flow field at one fixed
           distance, evaluates once, and the FLIGHT is an opacity crossfade between
           the cached states — born tight on the contour, dissolving outward. Under
           the mist blur and screen blending, dissolve-advance reads as drift. The
           rainbow that used to rotate in time steps across the states instead. */
        /* [spread × D, brightness] — birth, mid-flight, dissolve; the amplitudes
           are the old fade curve sampled at those three points. */
        const SPREADS = LF_SPREADS;
        const wispDefs = SPREADS.map(([s, amp], i) => `<filter id="liqW${i}" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">` +
            edge +
            `<feMorphology in="edgC" operator="dilate" radius="0.7" result="holoFat"/>` +
            `<feTurbulence type="fractalNoise" baseFrequency="${fx(bfW, 4)}" numOctaves="1" seed="${ix(fseed)}" result="fw0"/>` +
            `<feComponentTransfer in="fw0" result="fw">` +
            `<feFuncR type="linear" slope="2.4" intercept="-0.7"/><feFuncG type="linear" slope="2.4" intercept="-0.7"/>` +
            `<feFuncB type="linear" slope="2.4" intercept="-0.7"/><feFuncA type="linear" slope="0" intercept="1"/>` +
            `</feComponentTransfer>` +
            `<feDisplacementMap in="holoFat" in2="fw" scale="${fx(D * s, 1)}" xChannelSelector="R" yChannelSelector="G" result="wsp"/>` +
            `<feColorMatrix in="wsp" type="hueRotate" values="${ix((fseed * 47 + i * 72) % 360)}" result="wspH"/>` +
            `<feGaussianBlur in="wspH" stdDeviation="${fx(0.6 + s, 1)}" result="wspB"/>` +
            `<feMerge result="water"><feMergeNode in="wspB"/><feMergeNode in="wspH"/></feMerge>` +
            `<feComponentTransfer in="water"><feFuncA type="linear" slope="${fx(holoOp * amp + mistOp * 0.3)}"/></feComponentTransfer>` +
            `</filter>`).join("");
        /* Rolling triangular pulses, one per state, staggered a third of the
           lifecycle apart: at any moment one state fades in as the previous fades
           out, which is the crossfade that stands in for the five staggered
           generations. Opacity on a promoted group is compositor work — the
           cached state rasters are never re-evaluated. */
        const wispPulse = (i) => 
        /* Born at zero, dies at zero, and staggered by `begin` — the same offset
         * the travel below uses.
         *
         * This used to hold its opacity through the loop point: the values were a
         * rotation of (1, 0.15, 0.55) with no `begin`, so state 0 sat at FULL
         * opacity at t=0 and t=Tb, which is exactly when its travel snaps from
         * the far end back to the contour. The drift therefore ran, stopped dead
         * and restarted from where it began, once per cycle — measured as a 50%
         * frame change against a 28% mean, one spike every 5.2s.
         *
         * A state that is invisible at its own boundary cannot show the reset.
         * The stagger then has to come from `begin` rather than from rotating the
         * values, so that the fade and the travel share a phase; rotating the
         * values moved the pulse but not the transform, which is how the two came
         * apart. Three triangles a third of a cycle apart still sum to roughly
         * constant light, which is the crossfade this layer is built on. */
        `<animate attributeName="opacity" values="0;${fx(ctx.additive)};0" ` +
            `dur="${fx(Tb)}s" begin="${fx(-(Tb * i) / 3, 2)}s" repeatCount="indefinite"/>`;
        /* The region gate, as elements in a mask rather than primitives in the
           filters: a native radialGradient (which feImage could only reach through
           a nested-SVG data URI) times one thresholded noise rect. Static, so it
           rasterizes once — and it gates BOTH overlay groups, so the two halves of
           the water always agree on where the frame is wet. */
        const maskDefs = `<radialGradient id="liqCtr" cx="50%" cy="50%" r="72%">` +
            `<stop offset="0.3" stop-color="#fff"/><stop offset="1" stop-color="#000"/>` +
            `</radialGradient>` +
            `<filter id="liqRegF" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
            `<feTurbulence type="fractalNoise" baseFrequency="0.006" numOctaves="2" seed="${ix(fseed + 57)}" result="rgn0"/>` +
            `<feColorMatrix in="rgn0" type="matrix" values="0.34 0.33 0.33 0 0  0.34 0.33 0.33 0 0  0.34 0.33 0.33 0 0  0 0 0 0 1" result="rgnL"/>` +
            /* The old in-filter gate was threshold(6 · 1.6·noise·centre − 1.7) on
               alpha; here the multiply blend supplies noise·centre as luminance, so
               the 1.6 folds into the slope: 9.6 = 6 × 1.6, same cut. */
            `<feComponentTransfer in="rgnL">` +
            `<feFuncR type="linear" slope="9.6" intercept="-1.7"/><feFuncG type="linear" slope="9.6" intercept="-1.7"/>` +
            `<feFuncB type="linear" slope="9.6" intercept="-1.7"/>` +
            `</feComponentTransfer></filter>` +
            `<mask id="liqM" maskUnits="userSpaceOnUse" x="0" y="0" width="${ix(sw)}" height="${ix(sh)}">` +
            `<g><rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#liqCtr)"/>` +
            `<rect width="${ix(sw)}" height="${ix(sh)}" filter="url(#liqRegF)" style="mix-blend-mode:multiply"/></g>` +
            `</mask>`;
        const look = Math.max(0, Math.min(100, Math.round(ctx.n("liquidFlow", "look", 100))));
        const nw = look > 0 ? liquidNew(ctx, fseed, look) : { defs: "", overlay: "" };
        return {
            defs: maskDefs + nw.defs + (look >= 100 ? "" : wispDefs +
                `<filter id="liqFilm" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">${filmChain}</filter>`),
            /* Every filter here outputs only water light, transparent elsewhere, and
               the layer screen-blends it — so staircase bars, noise grain and drips
               stay visible underneath instead of being buried by an opaque
               re-render. The film's shimmer is an opacity breath on the group: what
               used to be a two-octave displacement per tick is now a compositor
               fade over a cached raster. will-change keeps every animated group off
               the shared document layer. */
            /* The old light — film and wisps — fades out as Look rises and is gone
               at New: screened over the marbling it turned the picture milky, and
               the reference is crisp lines over a dark, saturated pour. In between
               it sits in ONE group carrying the blend and the fade, because an
               opacity group is isolated and a screen inside it would have nothing
               to blend with. At Old it is emitted exactly as it always was. */
            overlay: nw.overlay + (look >= 100 ? "" : (look > 0
                ? `\n  <g style="mix-blend-mode:screen" opacity="${fxDiv(100 - look, 100)}">` : "") +
                `\n  <g data-l="liquidFlow" mask="url(#liqM)" style="mix-blend-mode:screen;will-change:opacity" opacity="${fx(ctx.additive)}">` +
                `<animate attributeName="opacity" values="${fx(ctx.additive)};${fx(ctx.additive * 0.55)};${fx(ctx.additive)}" dur="${fx(T)}s" repeatCount="indefinite"/>` +
                `<use href="${SRC}" filter="url(#liqFilm)"/></g>` +
                SPREADS.map((_, i) => {
                    /* The wisps TRAVEL, they do not only crossfade.
                     *
                     * The flight was three static spread-states dissolving into one
                     * another, on the theory that dissolve-advance would read as drift
                     * under the blur. It does not — it reads as a pulse, and the water
                     * looked frozen. Each state now also translates along a seeded flow
                     * direction over its own lifecycle, further the wider it has already
                     * spread, so the light is visibly leaving the contour it was born on.
                     *
                     * The transform is on the GROUP, outside the filter: the state's
                     * raster is cached and the compositor moves it, which is the same
                     * trick the melt family uses. Animating inside the filter would
                     * re-evaluate the whole graph every tick — the exact cost this
                     * layer was restructured to escape. */
                    return `\n  <g data-l="liquidFlow" mask="url(#liqM)" style="mix-blend-mode:screen;will-change:opacity,transform" opacity="${fx(ctx.additive)}">` +
                        wispPulse(i) +
                        `<animateTransform attributeName="transform" type="translate" ` +
                        `values="0,0;${ix(dir[0] * travel[i])},${ix(dir[1] * travel[i])}" ` +
                        `dur="${fx(Tb)}s" begin="${fx(-(Tb * i) / 3, 2)}s" repeatCount="indefinite"/>` +
                        `<use href="${SRC}" filter="url(#liqW${i})"/></g>`;
                }).join("") + (look > 0 ? "</g>" : "")),
        };
    },
};
export default [liquidFlow];
//# sourceMappingURL=liquid.js.map