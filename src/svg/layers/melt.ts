/* Melt / Drip and Staircase — the two layers that paint their
 * own scrolling copies of the source inside fixed clip windows.
 *
 * Both share one idea: the window never moves, the image moves inside it.
 * That reads as flowing colour without any per-pixel work, and it is why these
 * survive the move to an SVG-only engine unchanged — they were never doing
 * pixel analysis, only geometry.
 *
 * With CRT Static on, Staircase renders inside the phosphor; Melt / Drip
 * paints over the tube in its own CRT skin.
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
import { lehmer } from "../build.js";
import { SRC, type Layer, type LayerContext, type PlanContext, type Emission } from "../context.js";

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

/* Melt / Drip — cut lanes.
 *
 * It used to be two effects. Melt / Drip was rounded pills easing down on a
 * spline and fading in and out — smooth, and soft enough to read as a filter
 * rather than damage. Melt Streams was the cuts: hard-edged lanes standing
 * side by side, each at its own height and its own phase, so the picture
 * broke along every lane edge. They were merged by request (8 Dec): Melt
 * Streams is gone, and its cuts are how Melt / Drip draws.
 *
 * - CLUSTERS. A drip is a run of 1-4 adjacent lanes, each born and ending at
 *   its own height and flowing at its own rate, so the run tears along its
 *   seams the way the streams did.
 * - WIDTHS ARE BIMODAL. A cluster's lanes are either slivers (0.4-1.2% of the
 *   frame) or slabs (5.5-10%), never in between: middle widths read as neither
 *   a cut nor a column, and that was the weak part of the old look.
 * - CUT EDGES, EASED FLOW. Square corners, and a lane pops on and off rather
 *   than fading (the old fade was the weak part). The flow itself stays the
 *   original eased slide: five discrete steps were tried and read as rigid.
 *
 * Integer throughout, on its own integer generator (Lehmer.next on chain),
 * so the contract writes the same markup. Eight draws per lane whatever it
 * does with them, so skipping one never shifts the next. */
function intRand(seed: number): (n: number) => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return (n: number) => {
    s = (s * 16807 + 7) % 2147483647;
    return Math.floor((s * n) / 2147483647);
  };
}

/** Lane ceiling. Each lane is a promoted layer instantiating `laneLook`;
 *  Raised from 80 for the long-sliver look: slivers are narrow strips, so
 *  layer memory grows far less than the count. */
const MELT_MAX = 120;

/** One lane: a hard window the picture steps down inside. `durC` and
 *  `delayC` are centiseconds; `delayC` is negative, to start mid-cycle. */
export interface MeltDrip {
  readonly i: number;
  readonly x: number; readonly y: number; readonly w: number; readonly h: number;
  readonly flow: number; readonly durC: number; readonly delayC: number;
}

export function planMeltDrip(ctx: PlanContext): MeltDrip[] {
  const sw = Math.round(ctx.sw), sh = Math.round(ctx.sh);
  const cols = Math.round(ctx.n("meltDrip", "columns", 15)) || 15;
  const intensity = Math.round(ctx.n("meltDrip", "intensity", 50));
  const lenPct = Math.round(ctx.n("meltDrip", "dripLength", 50));
  const sd = Math.round(ctx.n("meltDrip", "seed", 42)) || 42;
  const speedF = 35 + Math.floor(Math.round(ctx.n("meltDrip", "speed", 50)) * 130 / 100);

  const g = intRand(sd * 73 + cols * 41);
  let count = Math.floor((cols * (80 + intensity)) / 100);
  if (count > MELT_MAX) count = MELT_MAX;

  const lanes: MeltDrip[] = [];
  let made = 0;
  /* At most `count` clusters, each one lane or more, so the loop is bounded
     by the lane count whatever the draws say. */
  for (let c = 0; c < count && made < count; c++) {
    const cx = g(sw);
    const top0 = g(Math.floor((sh * 45) / 100));
    const slab = g(100) < 12;   // mostly long slivers, the odd slab (8 Dec, after a reference)
    let lw = slab ? Math.floor((sw * (55 + g(45))) / 1000) : Math.floor((sw * (4 + g(8))) / 1000);
    if (lw < 2) lw = 2;
    const n = 1 + g(4);
    let runLen = Math.floor((sh * lenPct * (60 + g(90))) / 10000);
    if (runLen > sh) runLen = sh;
    for (let j = 0; j < n; j++) {
      const dTop = g(Math.floor((sh * 6) / 100));
      const dLen = g(Math.floor((runLen * 35) / 100));
      const rate = 100 + g(200);          // px per second, x100 — slow: at 300-800 lanes were gone before they read (8 Dec)
      const delayR = g(10000);            // cycle fraction, x10000
      const flowR = 60 + g(90);           // flow, permille of the height
      const x = cx + j * lw;
      if (made >= count || x >= sw) continue;
      const w = x + lw > sw ? sw - x : lw;
      const h = runLen - dLen;
      if (h < 4) continue;
      let flow = Math.floor((sh * flowR) / 1000);
      if (flow > h) flow = h;
      /* ~2.5x the old 7-47 s a cycle at neutral speed; centiseconds, both numerators
         non-negative before the divide. */
      const durC = Math.floor((flow * 1000000) / (rate * speedF));
      if (durC < 1) continue;
      const delayC = Math.floor((delayR * durC) / 10000) - Math.floor((durC * 85) / 100);
      lanes.push({ i: made, x, y: top0 + dTop, w, h, flow, durC, delayC });
      made++;
    }
  }
  return lanes;
}

const meltDrip: Layer = {
  key: "meltDrip",
  /* Order 1 — BEHIND Frequency Mod, which is order 2 and must stay there: the
     CRT re-parent rule is `order <= 2`, so moving Frequency Mod later would
     paint it over the tube instead of inside it. Melt moves down instead.

     With CRT on the lanes paint over the tube, in CRT_TOP, ahead of the
     order-2 damage there. Inside the phosphor a lane is a strip of the same
     picture shifted down, and the tube's 3x gain, bloom and dot mask washed
     it into the identical picture around it until it all but vanished. */
  order: 1,
  crtAware: true,
  emit(ctx: LayerContext): Emission {
    const { laneLook } = ctx;
    let defs = "";
    let markup = "";

    for (const { i, x, y, w, h, flow, durC, delayC } of planMeltDrip(ctx)) {
      const clipId = ctx.id("c", i);
      const stripId = ctx.id("s", i);
      defs += `<clipPath id="${clipId}"><rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}"/></clipPath>` +
        /* The strip: everything the window can ever show, in the moving
           content's own coordinates. See STRIPS above. */
        `<clipPath id="${stripId}">${stripRect(x, y, w, h, 0, 0, 0, flow)}</clipPath>`;
      const dur = fxDiv(durC, 100), begin = fxDiv(delayC, 100);
      markup +=
        `\n  <g clip-path="url(#${clipId})"><g style="will-change:transform" opacity="0">` +
        /* The flow is eased and continuous: the five-step version read as rigid
           (8 Dec). The CUT is in the appearance instead — a lane pops on and
           off, because the old linear fade was what looked wrong. */
        `<animateTransform attributeName="transform" type="translate" values="0,0;0,${ix(flow)}" dur="${dur}s" begin="${begin}s" repeatCount="indefinite" calcMode="spline" keySplines="0.4 0 0.6 1"/>` +
        `<animate attributeName="opacity" values="0;1;0" keyTimes="0;0.05;0.94" dur="${dur}s" begin="${begin}s" repeatCount="indefinite" calcMode="discrete"/>` +
        `<g clip-path="url(#${stripId})"><g${laneLook}><use href="${SRC}"/></g></g></g></g>`;
    }

    if (!markup) return {};
    return { defs, overlay: `\n  <g data-l="meltDrip">${markup}</g>` };
  },
};

/** One Staircase bar: a window at (x0, y0, w, h) whose content is the
 *  picture offset by (pxo, pyo) and scrolling from 0 to (gdx, gdy) over the
 *  plan's `flowDur` seconds, wrapped by a second copy at (c2x, c2y). */
export interface StairBar {
  readonly x0: number; readonly y0: number; readonly w: number; readonly h: number;
  readonly pxo: number; readonly pyo: number;
  readonly gdx: number; readonly gdy: number;
  readonly c2x: number; readonly c2y: number;
  readonly begin: number;
}

export function planStaircase(ctx: PlanContext): { flowDur: number; bars: StairBar[] } {
  const { sw, sh, scale } = ctx;
  const bs = Math.max(6, Math.round(ctx.n("staircase", "blockSize", 28) * scale));
  const density = ctx.n("staircase", "density", 45) / 100;
  const spin = ctx.s("staircase", "direction", "ccw") === "cw" ? -1 : 1;
  const flowDur = Math.max(14, Math.round(Math.max(sw, sh) / 45));
  const cX = sw / 2, cY = sh / 2;
  const maxR = Math.hypot(cX, cY);

  /* Fixed pattern — Staircase has no Seed param, by design. */
  const rand = lehmer(20240607);
  const clusterCount = Math.min(50, Math.round(3 + density * 25));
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
    const ccx = rand() * sw, ccy = rand() * sh;
    const rvx = ccx - cX, rvy = ccy - cY;
    const rlen = Math.hypot(rvx, rvy) || 1;
    /* Bars are oriented ALONG the circular flow: the tangent at this point. */
    const tx = spin * (-rvy / rlen), ty = spin * (rvx / rlen);
    const horiz = Math.abs(tx) >= Math.abs(ty);
    const nearC = 1 - Math.min(1, rlen / maxR);
    /* Scroll phase staggered by angle, so the swirl ripples around the circle
       instead of every cluster starting together. */
    const ang = Math.atan2(rvy, rvx);
    const begin = -(((ang + Math.PI) / (2 * Math.PI)) * flowDur);
    const nBars = 3 + Math.floor(rand() * 5);
    const thin = Math.max(5, Math.round(bs * (0.5 + rand() * 0.4)));

    for (let b = 0; b < nBars && made < MAX; b++) {
      const long = Math.round(bs * (3 + rand() * 3) * (1 + nearC * 1.3));
      const w = horiz ? long : thin;
      const h = horiz ? thin : long;
      /* Bars stack flush, zero spacing, so a cluster reads as one solid block
         of touching ribbons rather than scattered strips. */
      const off = (b - (nBars - 1) / 2) * thin;
      const bx = ccx + (horiz ? (rand() - 0.5) * bs : off);
      const by = ccy + (horiz ? off : (rand() - 0.5) * bs);
      const x0 = Math.max(0, Math.min(sw - w, Math.round(bx - w / 2)));
      const y0 = Math.max(0, Math.min(sh - h, Math.round(by - h / 2)));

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
         frame one. */
      let pxo = 0, pyo = 0;
      const perpMag = Math.round(thin * (1.5 + rand() * 2.5));
      if (horiz) {
        const inward = y0 + h / 2 > sh / 2 ? 1 : -1;
        const room = inward > 0 ? y0 : sh - y0 - h;
        pyo = inward * Math.min(perpMag, Math.max(0, room));
      } else {
        const inward = x0 + w / 2 > sw / 2 ? 1 : -1;
        const room = inward > 0 ? x0 : sw - x0 - w;
        pxo = inward * Math.min(perpMag, Math.max(0, room));
      }

      bars.push({ x0, y0, w, h, pxo, pyo, gdx, gdy, c2x, c2y, begin });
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
        `<animateTransform attributeName="transform" type="translate" values="0,0;${ix(gdx)},${ix(gdy)}" dur="${ix(flowDur)}s" begin="${fx(begin, 2)}s" repeatCount="indefinite"/>` +
        `<g clip-path="url(#${stripId})"><g${laneLook}><use href="${SRC}"/></g>` +
        `<g transform="translate(${ix(c2x)},${ix(c2y)})"><g${laneLook}><use href="${SRC}"/></g></g></g>` +
        `</g></g></g>`;
    });

    if (!blocks) return {};

    /* Fluid wave over the whole layer: two anisotropic fields whose
       displacement scales oscillate in quadrature, so the ribbons and the
       content scrolling inside them undulate rather than sliding rigidly. */
    defs += `<filter id="stairWave" x="-4%" y="-4%" width="108%" height="108%" color-interpolation-filters="sRGB">` +
      `<feTurbulence type="fractalNoise" baseFrequency="0.014 0.05" numOctaves="1" seed="11" result="sw1"/>` +
      `<feDisplacementMap in="SourceGraphic" in2="sw1" scale="0" xChannelSelector="R" yChannelSelector="G" result="sd1">` +
      `<animate attributeName="scale" values="0;6;0;-6;0" dur="7s" repeatCount="indefinite"/></feDisplacementMap>` +
      `<feTurbulence type="fractalNoise" baseFrequency="0.03 0.09" numOctaves="1" seed="23" result="sw2"/>` +
      `<feDisplacementMap in="sd1" in2="sw2" scale="6" xChannelSelector="G" yChannelSelector="R">` +
      `<animate attributeName="scale" values="6;0;-6;0;6" dur="7s" repeatCount="indefinite"/></feDisplacementMap></filter>`;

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
