/* Melt / Drip, Melt Streams and Staircase — the three layers that paint their
 * own scrolling copies of the source inside fixed clip windows.
 *
 * All three share one idea: the window never moves, the image moves inside it.
 * That reads as flowing colour without any per-pixel work, and it is why these
 * survive the move to an SVG-only engine unchanged — they were never doing
 * pixel analysis, only geometry.
 *
 * All three also render INSIDE the CRT phosphor pass when CRT Static is on, so
 * they pick up the dot mask and misconvergence rather than sitting on the tube.
 *
 * Two rules keep this family from freezing the browser, both measured on an
 * Extreme composition that shipped 13-second frames:
 *
 * - The lanes take `laneLook`, never `layerLook`. A filter is re-evaluated per
 *   element that references it, and these layers reference their look per lane
 *   — up to 80 streams, 260 staircase bars. The full look carries the whole
 *   treatment chain (~400 primitives at Extreme); the lane look carries the
 *   split and colour slopes only, which is what is actually visible inside a
 *   strip a few pixels wide.
 *
 * - The animateTransform sits OUTSIDE the filtered group, wrapping it. An
 *   animation inside a filter's input dirties the filter every SMIL tick and
 *   forces a full re-evaluation per lane per frame; outside, the filter's
 *   input never changes and the cached result just translates. will-change
 *   promotes the moving group so renderers that can composite the cached
 *   raster do (a hint — ignoring it draws the same picture, slower). No
 *   translateZ here: a CSS transform would override the SMIL-animated
 *   transform attribute and freeze the flow outright.
 */

import { fx, fxDiv, ix } from "../fmt.js";
import { lehmer, lehmerRaw, LEHMER_M, isqrt } from "../build.js";
import { SRC, type Layer, type LayerContext, type PlanContext, type Emission } from "../context.js";

/** One drip: a rounded window the picture slides down inside. `i` is its
 *  index in the draw sequence (skipped drips leave gaps), `durN` and `delay`
 *  are seconds, and `delay` is negative to start mid-cycle. */
/* STRIPS. Every lane in this file (and Map Collage's tiles) is a window
 * with the whole picture moving behind it, and the moving group is promoted
 * (will-change) so its SMIL translate composites instead of re-rasterising.
 * Promoted, it is a layer, and its layer is the size of what it holds: the
 * whole picture, for a drip a few pixels wide. An Extreme token carried
 * 100-250 of them, 30-45 Mpx of layers for a frame of a fraction of one,
 * and a page showing several tokens ran out of tile memory: elements
 * elsewhere on the page simply stopped painting.
 *
 * So the content is clipped, inside the moving group, to the strip the
 * window can ever show: the window pulled back through the translates
 * between it and the content, swept over the animation's whole range,
 * plus a unit for antialiasing. Nothing visible is removed, by
 * construction. The layer shrinks to the strip. Measured on Extreme
 * tokens on an RTX 4090 and an Intel UHD: 45-75% less layer memory, and
 * the worst frames faster too (1.5 s to 170 ms on the heaviest), since
 * there is less to raster.
 *
 * The clip is integer, from the same rounded numbers the markup writes,
 * so the contract computes it identically. */
/** ix() as a number, for clip arithmetic on the values the markup writes. */
const iv = (v: number): number => Number(ix(v));

export function stripRect(x0: number, y0: number, w: number, h: number, ox: number, oy: number, dx: number, dy: number): string {
  const X = iv(x0) - iv(ox) - Math.max(0, iv(dx)) - 1;
  const Y = iv(y0) - iv(oy) - Math.max(0, iv(dy)) - 1;
  return `<rect x="${X}" y="${Y}" width="${iv(w) + Math.abs(iv(dx)) + 2}" height="${iv(h) + Math.abs(iv(dy)) + 2}"/>`;
}

/** A lane's picture inside its strip: the source, and for a treadmill a
 *  second copy at (c2x, c2y). Without a lane look they are bare `<use>`s —
 *  the groups that only existed to carry the look are not emitted, which is
 *  a fifth of this family's elements and the same pixels. Under a look each
 *  copy keeps its own filtered group, exactly as before: one filter over
 *  both copies would read the channel split across the seam between them
 *  and erase the fringe the picture has at its own border (and measured no
 *  cheaper — a look costs the area of window it covers, not the count). */
function lanePic(laneLook: string, c2x?: number, c2y?: number): string {
  const second = c2x !== undefined && c2y !== undefined;
  if (laneLook === "") {
    return `<use href="${SRC}"/>` + (second ? `<use href="${SRC}" x="${ix(c2x)}" y="${ix(c2y)}"/>` : "");
  }
  return `<g${laneLook}><use href="${SRC}"/></g>` +
    (second ? `<g transform="translate(${ix(c2x)},${ix(c2y)})"><g${laneLook}><use href="${SRC}"/></g></g>` : "");
}

export interface MeltDrip {
  readonly i: number;
  readonly xLeft: number; readonly startY: number; readonly dw: number; readonly maxLen: number; readonly rx: number;
  /** The cycle and its start, as fractions over `den` seconds. */
  readonly flow: number; readonly durNum: number; readonly delayNum: number; readonly den: number;
}

export function planMeltDrip(ctx: PlanContext): MeltDrip[] {
  const { sw, sh } = ctx;
  const cols = ctx.n("meltDrip", "columns", 15) || 15;
  const intensity = ctx.n("meltDrip", "intensity", 50);
  const lenPct = ctx.n("meltDrip", "dripLength", 50);
  const sd = ctx.n("meltDrip", "seed", 42) || 42;
  /* Speed scales the flow duration: 50 is the neutral point. Integer x100,
     matching `35 + speed * 130 / 100` in PatinaMirrorMeltDistort.sol — Solidity truncates, so
     the floor here is the mirror, not a rounding preference. */
  const speedF = 35 + Math.floor(ctx.n("meltDrip", "speed", 50) * 130 / 100);

  /* The stream the float version drew as rand() = s / M, as raw states.
     Math.round(rand() x n) is (2 s n + M) / 2M, floored: exact, and never a
     tie, because M is prime. Fractions of a draw are taken in millionths.
     Every product stays under 2^53. */
  const raw = lehmerRaw(sd * 73 + cols * 41);
  const M = LEHMER_M;
  const draw = (n: number) => Math.floor((raw() * n) / M);
  /* floor(cols x (0.8 + intensity / 100)), without the float that can put
     14.999... under 15. */
  const dripCount = Math.floor((cols * (80 + intensity)) / 100);

  const drips: MeltDrip[] = [];
  for (let i = 0; i < dripCount; i++) {
    /* round(rand x sw) */
    const cx = Math.floor((2 * raw() * sw + M) / (2 * M));
    /* round(sw / cols x (0.35 + 0.85 rand)) */
    const dw = Math.max(3, Math.floor((2 * sw * (350_000 + draw(850_000)) + cols * 1_000_000) / (2 * cols * 1_000_000)));
    /* round(rand x sh x 0.45) */
    const startY = Math.floor((2 * raw() * sh * 45 + 100 * M) / (200 * M));
    /* round(sh x dripLength / 100 x (0.3 + 0.7 rand)) */
    const maxLen = Math.floor((2 * sh * lenPct * (300_000 + draw(700_000)) + 100_000_000) / 200_000_000);
    if (maxLen < 4) continue;

    /* A RATE, not a duration — the cycle length comes from it and `flow`
       below, once the distance is known.
     *
       Duration used to be a flat 90-200s whatever the distance, which made a
       drip travel its 57-142px at well under 1.5 px/s: motionless to anyone
       watching, and slower still for the short drips. Melt Streams, built the
       same week, derives its cycle from distance (sh / 14-44 px/s) and does
       visibly flow — the two siblings were 20-60x apart.

       The draw stays exactly here, and stays a single draw, so the stream
       feeding cx / dw / startY / maxLen / flow is untouched: every drip keeps
       the position, width and length it had. Only what this number MEANS
       changes, so the fix is timing-only and no drip moves on screen except
       in time. */
    const rate = 300 + draw(500);         // px per second, x100
    const delayR = draw(10000);           // cycle fraction, x10000
    const xLeft = cx - Math.floor(dw / 2);
    /* Half the width rounded DOWN, as PatinaMirrorMeltDistort.sol writes it (dw / 2). Rounded
       up, an odd width asked for more than half of itself: the renderer
       clamps rx to half the width and leaves ry alone, so the cap came out
       an ellipse, which Chromium cannot round with a shader and gives a
       mask layer and a render surface instead — one for every odd drip,
       14-30 more composited layers per Melt / Drip. Half a unit of cap. */
    const rx = Math.floor(dw / 2);

    /* How far colour flows inside the strip, kept short and local so the drip
       samples near its own position. A long flow pulls distant, differently
       coloured regions in — bright red sky bleeding into a pinker area.
       round(sh x (0.06 + 0.09 rand)). */
    const flow = Math.min(maxLen, Math.floor((2 * sh * (60_000 + draw(90_000)) + 1_000_000) / 2_000_000));

    /* Now the distance is known: ~7-47s a cycle at neutral speed, which reads
       as ooze rather than a still frame. A negative begin puts every drip
       mid-animation at load instead of all starting together. Both are
       fractions over den = rate x speed (x100 each), written to one decimal
       by fxDiv on both sides: the duration flow x 1e4 / den, the start
       (delayR / 1e4 - 0.85) of it, which is flow x (delayR - 8500) / den. */
    const den = rate * speedF;
    const durNum = flow * 10000;
    const delayNum = flow * (delayR - 8500);
    drips.push({ i, xLeft, startY, dw, maxLen, rx, flow, durNum, delayNum, den });
  }
  return drips;
}

const meltDrip: Layer = {
  key: "meltDrip",
  /* Order 1 — BEHIND Frequency Mod, which is order 2 and must stay there: the
     CRT re-parent rule is `order <= 2`, so moving Frequency Mod later would
     paint it over the tube instead of inside it. Melt moves down instead.

     This also puts the drips under the rest of order 2 — Block Corrupt, Data
     Mosh, VHS, Halftone, Edge Glow — which is the wider consequence of the
     move. With CRT on both melts paint over the tube, in CRT_TOP, ahead of
     the order-2 damage there; see meltStreams for why not inside it. */
  order: 1,
  crtAware: true,
  emit(ctx: LayerContext): Emission {
    const { crtOn, laneLook } = ctx;
    let defs = "";
    let markup = "";

    for (const { i, xLeft, startY, dw, maxLen, rx, flow, durNum, delayNum, den } of planMeltDrip(ctx)) {
      const clipId = ctx.id("c", i);
      const stripId = ctx.id("s", i);
      defs += `<clipPath id="${clipId}"><rect x="${ix(xLeft)}" y="${ix(startY)}" width="${ix(dw)}" height="${ix(maxLen)}" rx="${ix(rx)}"/></clipPath>` +
        /* The strip: everything the window can ever show, in the moving
           content's own coordinates (the window, swept back over the whole
           translate). See STRIPS below. */
        `<clipPath id="${stripId}">${stripRect(xLeft, startY, dw, maxLen, 0, 0, 0, flow)}</clipPath>`;
      markup +=
        `\n  <g clip-path="url(#${clipId})"><g style="will-change:transform" opacity="0">` +
        `<animateTransform attributeName="transform" type="translate" values="0,0;0,${ix(flow)}" dur="${fxDiv(durNum, den, 1)}s" begin="${fxDiv(delayNum, den, 1)}s" repeatCount="indefinite" calcMode="spline" keySplines="0.4 0 0.6 1"/>` +
        `<animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.06;0.92;1" dur="${fxDiv(durNum, den, 1)}s" begin="${fxDiv(delayNum, den, 1)}s" repeatCount="indefinite"/>` +
        `<g clip-path="url(#${stripId})">${lanePic(laneLook)}</g></g></g>`;
    }

    /* And the streams, painted after the drips as they were when they were
       two effects (Melt Streams came next in the registry). Over the tube,
       not inside it — see streamsEmit. */
    const st = streamsEmit(ctx);
    return { defs: defs + st.defs, overlay: markup + st.overlay };
  },
};

/** One Melt Streams lane: a rounded window the picture scrolls down through
 *  on a seamless two-copy treadmill, one image height per `dur` seconds.
 *  Integer, so the contract writes the same numbers: the duration and the
 *  start are fractions (`durNum / den`, `beginNum / den` seconds, written to
 *  one decimal by fxDiv), the corner radius is `min(6, w1 / 2)`, written
 *  from w1. */
export interface MeltLane {
  readonly lx: number; readonly top: number; readonly w1: number; readonly lh: number;
  readonly durNum: number; readonly beginNum: number; readonly den: number;
}

export function planMeltStreams(ctx: PlanContext): MeltLane[] {
  const { sw, sh } = ctx;
  /* Melt Streams is part of Melt / Drip (9 Dec): one toggle paints both.
     Its Bands and Coverage are Melt / Drip's last two parameters; Speed and
     Seed are shared. Its own seed formula is kept, so the streams do not
     follow the drips' layout. (Its Streak slider was never read; it went.) */
  const bandsP = Math.max(6, Math.round(ctx.n("meltDrip", "bands", 24)));
  const coverage = ctx.n("meltDrip", "coverage", 45);
  /* 0.1 + speed / 100 x 1.75, in 400ths: 40 + 7 speed. */
  const speed4 = 40 + 7 * ctx.n("meltDrip", "speed", 50);
  /* The stream the float version drew as rand() = s / M, taken as raw
     states and scaled by floor division: every product under 2^53. */
  const raw = lehmerRaw((ctx.n("meltDrip", "seed", 42) || 42) * 137 + 41);
  const M = LEHMER_M;
  const draw = (n: number) => Math.floor((raw() * n) / M);

  /* Region layout. The draw order here is load-bearing: it was written to
     match the worker's applyMeltStreams bake exactly, and although the raster
     pass is gone, changing the sequence would move every stream in every
     composition already tuned against it. A region is a centre, a width,
     a top and a height as fractions of the frame, in millionths:
     rand, 0.05 + 0.16 rand, 0.45 rand, 0.35 + 0.6 rand. */
  /* round(1 + coverage / 25), half up. */
  const nReg = 1 + Math.floor((2 * coverage + 25) / 50);
  const regs: [number, number, number, number][] = [];
  for (let k = 0; k < nReg; k++) {
    regs.push([draw(1_000_000), 50_000 + draw(160_000), draw(450_000), 350_000 + draw(600_000)]);
  }

  /* round(sw / bands), half up. */
  const laneW = Math.max(2, Math.floor((2 * sw + bandsP) / (2 * bandsP)));
  const lanes: MeltLane[] = [];
  let made = 0;

  for (const [c6, w6, y6, h6] of regs) {
    /* round((cx -/+ w / 2) x sw), the left edge clamped at 0 before it is
       divided so nothing negative is ever divided. */
    const left = 2 * c6 - w6;
    const x0 = left <= 0 ? 0 : Math.floor((left * sw + 1_000_000) / 2_000_000);
    const x1 = Math.min(sw, Math.floor(((2 * c6 + w6) * sw + 1_000_000) / 2_000_000));
    const ry0 = Math.floor((y6 * sh + 500_000) / 1_000_000);
    const rh = Math.min(sh, Math.floor(((y6 + h6) * sh + 500_000) / 1_000_000)) - ry0;
    if (rh <= 4) continue;

    let lx = x0;
    while (lx < x1 && made < 80) {
      const w1 = Math.min(x1 - lx, laneW);
      if (w1 <= 0) break;
      /* Gaps, so a region reads as a handful of streams rather than a wall:
         rand() < 0.32, compared exactly. */
      if (raw() * 25 < 8 * M) { lx += w1; continue; }
      /* Each lane is born and dies at its own height. Without this every lane
         in a region started and stopped on the same two lines, which read as
         one flat batch rather than independent streams. round(rand x rh x
         0.2), round(rand x rh x 0.25). */
      const top = ry0 + Math.floor((2 * raw() * rh + 5 * M) / (10 * M));
      const lh = rh - (top - ry0) - Math.floor((2 * raw() * rh + 4 * M) / (8 * M));
      if (lh <= 6) { lx += w1; continue; }

      /* sh / (14 + 30 rand) / speed: one image height per that many seconds,
         as a fraction over den = (14 + 30 rand) x 1e5 x speed4. The start is
         -rand of it; the 1e5 of its own draw cancels against den's. */
      const den = (1_400_000 + 30 * draw(100_000)) * speed4;
      const durNum = sh * 400 * 100_000;
      const beginNum = -(draw(100_000) * sh * 400);
      lanes.push({ lx, top, w1, lh, durNum, beginNum, den });
      lx += w1;
      made++;
    }
  }
  return lanes;
}

/** The streams half of Melt / Drip. Their clip ids are `b` and `t`: the
 *  drips already use `c` and `s` under the same layer key. */
function streamsEmit(ctx: LayerContext): { defs: string; overlay: string } {
    const { sh, laneLook } = ctx;
    let defs = "";
    let bandStr = "";

    planMeltStreams(ctx).forEach(({ lx, top, w1, lh, durNum, beginNum, den }, made) => {
      const cid = ctx.id("b", made);
      const sid = ctx.id("t", made);
      defs += `<clipPath id="${cid}"><rect x="${ix(lx)}" y="${ix(top)}" width="${ix(w1)}" height="${ix(lh)}" rx="${fxDiv(Math.min(12, w1), 2, 1)}"/></clipPath>` +
        /* The strip: the window swept back over one picture height. */
        `<clipPath id="${sid}">${stripRect(lx, top, w1, lh, 0, 0, 0, sh)}</clipPath>`;
      /* Two-copy treadmill: the second copy sits exactly one image-height
         ahead, so as the first scrolls out the second is already in place —
         a seamless loop with no reset and no blank frame. */
      bandStr +=
        `<g clip-path="url(#${cid})"><g style="will-change:transform">` +
        `<animateTransform attributeName="transform" type="translate" values="0,0;0,${ix(sh)}" dur="${fxDiv(durNum, den, 1)}s" begin="${fxDiv(beginNum, den, 1)}s" repeatCount="indefinite"/>` +
        `<g clip-path="url(#${sid})">${lanePic(laneLook, 0, -sh)}</g>` +
        `</g></g>`;
    });

    if (!bandStr) return { defs: "", overlay: "" };
    const markup = `\n  <g data-l="meltDrip">${bandStr}</g>`;
    /* With the tube on this lands in CRT_TOP, straight after the tube's
       group, like the rest of the order-1/2 damage that ADDS to the picture.
       It used to go inside the phosphor (crtInner), where a lane is a strip of
       the same picture shifted down, and the phosphor's 3x gain, bloom and dot
       mask washed it into the identical picture around it: with CRT on both
       melts all but vanished. Over the tube the lanes read undotted, as
       Block Corrupt's copies do. */
    return { defs, overlay: markup };
}

/** One Staircase bar: a window at (x0, y0, w, h) whose content is the
 *  picture offset by (pxo, pyo) and scrolling from 0 to (gdx, gdy) over the
 *  plan's `flowDur` seconds, wrapped by a second copy at (c2x, c2y). */
export interface StairBar {
  readonly x0: number; readonly y0: number; readonly w: number; readonly h: number;
  readonly pxo: number; readonly pyo: number;
  readonly gdx: number; readonly gdy: number;
  readonly c2x: number; readonly c2y: number;
  /** The start offset in millionths of a second, always <= 0: written as
   *  fxDiv(begin, 1e6, 2) — integer on both sides. */
  readonly begin: number;
}

/** The angle of (x, y) as a fraction of a turn, in millionths, measured the
 *  way `(atan2(y, x) + PI) / (2 PI)` is: 0 and 1,000,000 on the negative x
 *  axis, 500,000 on the positive. Integer, so the contract reproduces it: one
 *  octant's arctangent by the rational fit `PI/4 z + 0.273 z (1 - z)` (worst
 *  error 0.0038 rad, a twentieth of a percent of a turn), folded into the
 *  other seven by symmetry. (0, 0) is 500,000, as atan2(0, 0) = 0 gives. */
export function turnPpm(x: number, y: number): number {
  const ax = Math.abs(x), ay = Math.abs(y);
  if (ax === 0 && ay === 0) return 500_000;
  /* z in thousandths of the octant's tangent; the fit in millionths of a
     turn: z/8 of a turn, plus 0.273 / (2 PI) = 0.04345 of z (1 - z). */
  const oct = (z: number) => z * 125 + Math.floor((z * (1000 - z) * 4345) / 100_000);
  const t = ay <= ax ? oct(Math.floor((ay * 1000) / ax)) : 250_000 - oct(Math.floor((ax * 1000) / ay));
  if (x >= 0) return y >= 0 ? 500_000 + t : 500_000 - t;
  return y >= 0 ? 1_000_000 - t : t;
}

/** Math.round(n / 2) for any integer n, without dividing a negative (JS
 *  floors, Solidity truncates — see ../CLAUDE.md). Only ever clamped to >= 0
 *  afterwards, so a negative n may come back as 0. */
const halfRound = (n: number): number => (n <= 0 ? 0 : Math.floor((n + 1) / 2));

export function planStaircase(ctx: PlanContext): { flowDur: number; bars: StairBar[] } {
  const { sw, sh, scale } = ctx;
  const bs = Math.max(6, Math.round(ctx.n("staircase", "blockSize", 28) * scale));
  const density = ctx.n("staircase", "density", 45);
  const spin = ctx.s("staircase", "direction", "ccw") === "cw" ? -1 : 1;
  /* round(max(sw, sh) / 45), half up. */
  const flowDur = Math.max(14, Math.floor((2 * Math.max(sw, sh) + 45) / 90));
  /* Everything about the centre is DOUBLED, so cX = sw / 2 stays an integer:
     a cluster's offset from the centre, the radius out to a corner. */
  const maxR2 = isqrt(sw * sw + sh * sh);

  /* Fixed pattern — Staircase has no Seed param, by design. The same
     Lehmer stream the float version drew, as raw states s; s * n / M is
     rand() * n, floored, and every product stays under 2^53. */
  const raw = lehmerRaw(20240607);
  const M = LEHMER_M;
  const draw = (n: number) => Math.floor((raw() * n) / M);
  /* round(3 + density * 25 / 100), density being 0-100. */
  const clusterCount = Math.min(50, 3 + Math.floor((density + 2) / 4));
  /* Block ceiling, and the layer's whole cost story.
   *
   * Each block paints TWO copies of the source for its treadmill, and each
   * copy instantiates `laneLook` — so the ceiling is really a ceiling on
   * filter evaluations, at roughly 80ms apiece. At Extreme this layer was
   * making 112 blocks and therefore 224 of the document's 281 laneLook
   * instantiations: 80% of them, from one effect. Stripping laneLook took a
   * full Extreme composition from 25.6s to 2.1s, which is how much of the
   * frame this ceiling governs.
   *
   * 260 was never reached — clusterCount x nBars tops out near 112 — so it
   * capped nothing. 48 does, and measured on the same composition it takes
   * the frame from ~20s to ~14.7s while leaving ~10 full clusters, enough
   * for the swirl to still read as touching ribbons rather than scattered
   * strips. Lower keeps paying (32 -> 11.7s, 20 -> 9.4s) if the density is
   * ever worth trading away.
   *
   * Not the filter region: laneLook covers 1.92x the frame, and tightening
   * it to 100% moved nothing (26.2s -> 24.8s). The cost is per-evaluation
   * overhead, so only the COUNT is worth cutting. */
  const MAX = 48;

  const bars: StairBar[] = [];
  let made = 0;

  for (let c = 0; c < clusterCount && made < MAX; c++) {
    const ccx = draw(sw), ccy = draw(sh);
    const rvx2 = 2 * ccx - sw, rvy2 = 2 * ccy - sh;
    const rlen2 = isqrt(rvx2 * rvx2 + rvy2 * rvy2);
    /* Bars are oriented ALONG the circular flow, the tangent at this point:
       (-rvy, rvx), turned by `spin`. Only its signs and which component is
       larger are ever used, so it is never normalised. */
    const tx = spin * -rvy2, ty = spin * rvx2;
    const horiz = Math.abs(tx) >= Math.abs(ty);
    /* 1 - min(1, r / maxR), in thousandths: 1000 at the centre, 0 at a corner. */
    const nearK = 1000 - Math.min(1000, Math.floor((rlen2 * 1000) / maxR2));
    /* Scroll phase staggered by angle, so the swirl ripples around the circle
       instead of every cluster starting together: -(angle in turns) x flowDur,
       in millionths of a second. */
    const beginNum = -(turnPpm(rvx2, rvy2) * flowDur);
    const nBars = 3 + draw(5);
    /* round(bs x (0.5 + 0.4 rand)), with the draw in millionths. */
    const thin = Math.max(5, Math.floor((bs * (500_000 + draw(400_000)) + 500_000) / 1_000_000));

    for (let b = 0; b < nBars && made < MAX; b++) {
      /* round(bs x (3 + 3 rand) x (1 + 1.3 near)): the draw in millionths,
         the nearness factor in ten-thousandths. */
      const long = Math.floor((bs * (3_000_000 + draw(3_000_000)) * (10_000 + nearK * 13) + 5_000_000_000) / 10_000_000_000);
      const w = horiz ? long : thin;
      const h = horiz ? thin : long;
      /* Bars stack flush, zero spacing, so a cluster reads as one solid block
         of touching ribbons rather than scattered strips: bar b sits
         (b - (nBars - 1) / 2) bars from the cluster's centre across the flow,
         and jitters by (rand - 0.5) x bs along it. Both doubled. */
      const off2 = (2 * b - nBars + 1) * thin;
      const bx2 = 2 * ccx + (horiz ? draw(2 * bs) - bs : off2);
      const by2 = 2 * ccy + (horiz ? off2 : draw(2 * bs) - bs);
      const x0 = Math.max(0, Math.min(sw - w, halfRound(bx2 - w)));
      const y0 = Math.max(0, Math.min(sh - h, halfRound(by2 - h)));

      const period = horiz ? sw : sh;
      const s = horiz ? (tx >= 0 ? 1 : -1) : (ty >= 0 ? 1 : -1);
      const gdx = horiz ? -s * period : 0, gdy = horiz ? 0 : -s * period;
      const c2x = horiz ? s * period : 0, c2y = horiz ? 0 : s * period;

      /* Content is offset PERPENDICULAR to the flow, toward the canvas
         interior so the window never samples off-image. Without it, a bar
         whose scroll offset lands near a multiple of the period shows pixels
         identical to the base image beneath — invisible. On a fresh load the
         SMIL clock starts near 0 and the angle-staggered begins put a whole
         angular region into exactly that state, which read as the effect
         "starting late". Displaced content makes every bar visible from
         frame one. round(thin x (1.5 + 2.5 rand)). */
      let pxo = 0, pyo = 0;
      const perpMag = Math.floor((thin * (1_500_000 + draw(2_500_000)) + 500_000) / 1_000_000);
      if (horiz) {
        const inward = 2 * y0 + h > sh ? 1 : -1;
        const room = inward > 0 ? y0 : sh - y0 - h;
        pyo = inward * Math.min(perpMag, Math.max(0, room));
      } else {
        const inward = 2 * x0 + w > sw ? 1 : -1;
        const room = inward > 0 ? x0 : sw - x0 - w;
        pxo = inward * Math.min(perpMag, Math.max(0, room));
      }

      bars.push({ x0, y0, w, h, pxo, pyo, gdx, gdy, c2x, c2y, begin: beginNum });
      made++;
    }
  }
  return { flowDur, bars };
}

const staircase: Layer = {
  key: "staircase",
  order: 6,
  crtAware: true,
  emit(ctx: LayerContext): Emission {
    const { crtOn, laneLook } = ctx;
    const { flowDur, bars } = planStaircase(ctx);

    let defs = "";
    let blocks = "";
    bars.forEach(({ x0, y0, w, h, pxo, pyo, gdx, gdy, c2x, c2y, begin }, made) => {
      const clipId = ctx.id("c", made);
      const stripId = ctx.id("s", made);
      defs += `<clipPath id="${clipId}"><rect x="${ix(x0)}" y="${ix(y0)}" width="${ix(w)}" height="${ix(h)}"/></clipPath>` +
        `<clipPath id="${stripId}">${stripRect(x0, y0, w, h, pxo, pyo, gdx, gdy)}</clipPath>`;
      blocks +=
        `<g clip-path="url(#${clipId})"><g transform="translate(${ix(pxo)},${ix(pyo)})"><g style="will-change:transform">` +
        `<animateTransform attributeName="transform" type="translate" values="0,0;${ix(gdx)},${ix(gdy)}" dur="${ix(flowDur)}s" begin="${fxDiv(begin, 1_000_000, 2)}s" repeatCount="indefinite"/>` +
        `<g clip-path="url(#${stripId})">${lanePic(laneLook, c2x, c2y)}</g>` +
        `</g></g></g>`;
    });

    if (!blocks) return {};

    /* Fluid wave over the whole layer: two anisotropic fields whose
       displacement scales oscillate in quadrature, so the ribbons and the
       content scrolling inside them undulate rather than sliding rigidly.
       Both begin at 0.05s: begun at time zero, Chromium does not repaint the
       filter for its whole first cycle, and the wave held still for ~2.3 s
       before it started (see Liquid Glow, which froze the same way). */
    defs += `<filter id="stairWave" x="-4%" y="-4%" width="108%" height="108%" color-interpolation-filters="sRGB">` +
      `<feTurbulence type="fractalNoise" baseFrequency="0.014 0.05" numOctaves="1" seed="11" result="sw1"/>` +
      `<feDisplacementMap in="SourceGraphic" in2="sw1" scale="0" xChannelSelector="R" yChannelSelector="G" result="sd1">` +
      `<animate attributeName="scale" values="0;6;0;-6;0" dur="7s" begin="0.05s" repeatCount="indefinite"/></feDisplacementMap>` +
      `<feTurbulence type="fractalNoise" baseFrequency="0.03 0.09" numOctaves="1" seed="23" result="sw2"/>` +
      `<feDisplacementMap in="sd1" in2="sw2" scale="6" xChannelSelector="G" yChannelSelector="R">` +
      `<animate attributeName="scale" values="6;0;-6;0;6" dur="7s" begin="0.05s" repeatCount="indefinite"/></feDisplacementMap></filter>`;

    const markup = `<g data-l="staircase"><g filter="url(#stairWave)">${blocks}</g></g>`;
    /* Inside the tube with the CRT on, where it rides as a passenger.
       Painting it over the tube through the skin (25 Nov) kept the bars
       crisp, but they are opaque copies of the picture and on top of the
       tube they covered the damage the tube shows beneath them: Halftone's
       dots vanished from every token carrying CRT and Staircase, and Extreme
       read tamer than Hard. Inside, the tube's gain and bloom fade the bars
       to ghosts and the damage around them survives — what the live site
       shows, and what the artist wants back. */
    return crtOn ? { defs, crtInner: markup } : { defs, overlay: `\n  ${markup}` };
  },
};

export default [meltDrip, staircase];
