/* CRT Static and Scan Lines.
 *
 * Both are built the way the reference shaders build a tube (Lottes,
 * crt-royale, guest-advanced), in the order light goes through one, and both
 * get there without reading a pixel:
 *
 * THE BEAM. A scan line is not a black bar laid over a picture. It is a beam
 * whose width grows with how hard it is driven: in the shadows a line is thin
 * and the gap between lines is wide and dark, in the highlights it swells
 * until the gap all but closes, and per channel, so a saturated red reads
 * fatter than its blue. Every shader that looks like a display rather than a
 * grille does this, and the flat version is what read as a cheap overlay.
 *
 * It looks like it needs the pixel's value. It does not: color-burn computes
 * it. Burning a backdrop C with a source s gives 1 - (1 - C) / s, clamped. On
 * the line's centre s = 1 and C passes untouched; towards the gap s falls,
 * and only values above 1 - s survive, so the lit width at any value is
 * proportional to that value — the beam's width law, per channel, evaluated
 * by the compositor. The profile is a repeating userSpaceOnUse gradient, not
 * a <pattern>: a pattern tile of fractional height is resampled and seams,
 * a gradient is evaluated analytically at any size.
 *
 * THE MASK does not gate to black. Its gaps pass 22%, so a dark region keeps
 * the mask's texture and a bright one, clipped by the gain, bleaches towards
 * white as a saturated phosphor does. The old mask was pure dots on black
 * under a x3 gain: a halftone screen, not a tube.
 *
 * HALATION is light scattered in the glass, so it is added after the mask,
 * in linear light where light actually adds: a tight diffusion that fills the
 * mask's gaps under highlights, and a wide halo.
 *
 * THE GLASS: a vignette as the face curves away, and the faint sheen of the
 * room on it. THE SIGNAL: a hum bar rolling slowly up the screen and the
 * refresh flicker, and snow — every one of them animated by opacity or
 * transform on a promoted element, never by a filter attribute.
 *
 * It is also the layer that owns CRT_SLOT and CRT_TOP: Staircase and Blue
 * Screen render INSIDE the phosphor pass, and the order-1/2 damage that adds
 * to the picture (the melts among it) paints over the tube at CRT_TOP, with
 * the tube's dot mask printed onto it as #crtSkin.
 */

import { fx, fxDiv, ix, clamp } from "../fmt.js";
import { CRT_SLOT, CRT_TOP, SRC, type Layer, type LayerContext, type PlanContext, type Emission } from "../context.js";

/** The tube's tone, for the skin: what the tube makes of input 0, 0.1 ... 1,
 *  per channel, over the print's 0.95, in thousandths — the new tube without
 *  its beam, and the old one. The skin interpolates them by Look. Measured
 *  with scripts/crt-tone.mjs (LOOK=0 for the old); see crtSkin below. */
export const SKIN_NEW_RB = [0, 145, 266, 400, 524, 593, 655, 709, 763, 818, 865];
export const SKIN_NEW_G = [0, 145, 266, 400, 524, 593, 655, 709, 763, 818, 865];
export const SKIN_OLD_RB = [0, 165, 301, 442, 541, 632, 702, 772, 826, 867, 875];
export const SKIN_OLD_G = [0, 128, 256, 367, 446, 512, 574, 636, 693, 739, 747];

/** The skin's tables at a Look of 0-100, as tableValues strings. Exact in
 *  hundred-thousandths on both sides. Exported for the GPU skin. */
export function skinTables(look: number): { rb: string; g: string } {
  const mix = (o: number[], n: number[]) =>
    o.map((v, i) => fx((v * (100 - look) + n[i]! * look) / 100000, 5)).join(" ");
  return { rb: mix(SKIN_OLD_RB, SKIN_NEW_RB), g: mix(SKIN_OLD_G, SKIN_NEW_G) };
}

/** The tube's numbers. Every length is in display units; `stat` and `fl` are
 *  0-1 and switch the static and the refresh flicker off at zero. */
export interface CrtPlan {
  readonly op: number;
  /** Triad pitch, the dot radius, and the two staggered row centres. */
  readonly P: number;
  readonly r: number;
  readonly rowH: number;
  readonly cy1: number;
  readonly cy2: number;
  /** Misconvergence: red slides -sx, blue +sx and +sy. */
  readonly sx: number;
  readonly sy: number;
  readonly bloomSlope: number;
  readonly glowP: number;
  readonly stat: number;
  readonly fl: number;
  /** Old / New, 0-100: 0 is the original tube, 100 the beam-drawn one. */
  readonly look: number;
  /** The mask's gaps, 0-255: black in the old tube, 22% in the new. */
  readonly ground: number;
  /** The beam profile, 0-255: the burn source in the gap and a quarter of a
   *  line from it. The line period is two triad cells, 4 * rowH. 255 is no
   *  beam at all. */
  readonly beamLo: number;
  readonly beamMid: number;
  /** The skin's beam, half the tube's depth. */
  readonly skinLo: number;
  readonly skinMid: number;
  /** Gain after the mask, x3 old to x2.6 new; saturation and a pre-gain in
   *  the boost, 1.4 / 1.15 old to 1.3 / 1. */
  readonly gain: number;
  readonly sat: number;
  readonly pre: number;
  /** New halation: tight and wide blur radii, and their weights (scaled by
   *  Look). */
  readonly h1: number;
  readonly h2: number;
  readonly w1: number;
  readonly w2: number;
  /** Old bloom: radius, colour slope, and its alpha slope (scaled by 1 - Look). */
  readonly ob: number;
  readonly obA: number;
}

export function planCrt(ctx: PlanContext): CrtPlan {
  const op = ctx.n("crtStatic", "opacity", 90) / 100;
  const pitch = Math.max(3, Math.round(ctx.n("crtStatic", "pitch", 6)));
  const glow = ctx.n("crtStatic", "glow", 65);
  const glowP = glow / 100;
  const shiftP = ctx.n("crtStatic", "shift", 30) / 100;
  const stat = Math.min(8, ctx.n("crtStatic", "static", 4)) / 8;
  const fl = ctx.n("crtStatic", "flicker", 30) / 100;
  const look = Math.max(0, Math.min(100, Math.round(ctx.n("crtStatic", "look", 100))));

  /* Dot geometry: 3 dots per cell width, so max radius is P/6 — bigger
     overlaps the neighbouring dot's slot and muddies the channel mask. Rows
     pack at 0.46P so dots nearly touch vertically. */
  const P = pitch;
  const r = P * 0.163;
  const rowH = P * 0.46;
  const cy1 = rowH * 0.5;
  const cy2 = rowH * 1.5;
  const sx = shiftP * 3.5;
  const sy = shiftP * 1.4;
  /* Integer-exact everywhere below, in the decimals it is emitted at, so the
     contract writes the same bytes. Old / New interpolates every number that
     differs between the two tubes, inside ONE tube: drawing both and
     crossfading would double the most expensive content in the document. */
  const bloomSlope = (1800 + 16 * glow) / 1000;
  const ground = Math.floor((56 * look) / 100);
  /* The beam's gap. At pitch 3 a line is under three units and a deep
     profile only aliases into moire, so it shallows towards the fine end. */
  const lo = pitch >= 6 ? 40 : 40 + (6 - pitch) * 50;
  const beamLo = 255 - Math.floor(((255 - lo) * look) / 100);
  const beamMid = beamLo + Math.floor(((255 - beamLo) * 5) / 8);
  /* The skin burns half as deep: there, halation fills a bright line's gap
     with light, and the skin has no halation to do it. */
  const sLoNew = (lo + 255) >> 1;
  const skinLo = 255 - Math.floor(((255 - sLoNew) * look) / 100);
  const skinMid = skinLo + Math.floor(((255 - skinLo) * 5) / 8);
  const gain = (3000 - 4 * look) / 1000;
  const sat = (1400 - look) / 1000;
  const pre = (11500 - 15 * look) / 10000;
  /* The tight pass is kept small and light on purpose: at half a pitch and
     ~0.4 weight, with the dots softened by a blur on top, it hazed the whole
     frame and lost the crisp dots and edges the old tube had. The wide halo
     is glow, not blur, and carries the light. */
  const h1 = (P * 30) / 100;
  const h2 = (P * (160 + 2 * glow)) / 100;
  const w1 = ((100 + 2 * glow) * look) / 100000;
  const w2 = ((60 + 2 * glow) * look) / 100000;
  const ob = (P * (3000 + 55 * glow)) / 10000;
  const obA = ((100 + glow) * (100 - look) * 5) / 100000;
  return {
    op, P, r, rowH, cy1, cy2, sx, sy, bloomSlope, glowP, stat, fl, look, ground,
    beamLo, beamMid, skinLo, skinMid, gain, sat, pre, h1, h2, w1, w2, ob, obA,
  };
}

/** A grey as rgb(), for a gradient stop. Blend modes need a real colour. */
const grey = (v: number): string => `rgb(${v},${v},${v})`;

/** Snow's eight frames: offsets into a field twice the frame's height, in
 *  eighths, ordered so consecutive frames land far apart. */
const SNOW = [0, 5, 2, 7, 4, 1, 6, 3];

const crtStatic: Layer = {
  key: "crtStatic",
  order: 3,
  /* Re-emitted once #glitchMain exists, because the phosphor pass has to redraw
     the TREATED picture rather than the raw artwork. */
  crtAware: true,
  emit(ctx: LayerContext): Emission {
    const { sw, sh } = ctx;
    const p = planCrt(ctx);
    const { op, P, rowH, stat, fl, look } = p;
    /* Every coordinate a fraction of integers, rounded exactly, so the
       contract writes the same bytes: P*0.163, P*0.23, P*0.69, shift*0.035
       and shift*0.014 as doubles round a hundredth off on some inputs. */
    const shift = ctx.n("crtStatic", "shift", 30);
    const R = fxDiv(P * 163, 1000), Y1 = fxDiv(P * 23, 100), Y2 = fxDiv(P * 69, 100);
    const X = [fxDiv(P, 6), fxDiv(P, 2), fxDiv(5 * P, 6), fxDiv(2 * P, 3), fxDiv(P, 3)];
    const g = ix(p.ground);
    const cell = fx(rowH * 2);
    const gain = fx(p.gain, 3);
    const pre = fx(p.pre, 4);

    let defs =
      /* The mask: a dot passes its own channel whole and the other two at
         the gap's level — black in the old tube, 22% in the new, where a
         dark region keeps the mask's texture and a bright one bleaches. */
      `<pattern id="crtTriad" patternUnits="userSpaceOnUse" width="${ix(P)}" height="${cell}">` +
      `<rect width="${ix(P)}" height="${cell}" fill="${grey(p.ground)}"/>` +
      `<circle cx="${X[0]}" cy="${Y1}" r="${R}" fill="rgb(255,${g},${g})"/>` +
      `<circle cx="${X[1]}" cy="${Y1}" r="${R}" fill="rgb(${g},255,${g})"/>` +
      `<circle cx="${X[2]}" cy="${Y1}" r="${R}" fill="rgb(${g},${g},255)"/>` +
      `<circle cx="${X[3]}" cy="${Y2}" r="${R}" fill="rgb(255,${g},${g})"/>` +
      `<circle cx="0" cy="${Y2}" r="${R}" fill="rgb(${g},255,${g})"/>` +
      `<circle cx="${ix(P)}" cy="${Y2}" r="${R}" fill="rgb(${g},255,${g})"/>` +
      `<circle cx="${X[4]}" cy="${Y2}" r="${R}" fill="rgb(${g},${g},255)"/>` +
      `</pattern>`;
    if (look > 0) {
      defs +=
        /* The beam: one line per two triad cells. A line as fine as the mask
           merges into it and the frame reads as a dot screen; a real set's
           lines cross several rows of dots, and that is the texture that
           says "television". */
        `<linearGradient id="crtBeam" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${fx(rowH * 4)}" spreadMethod="repeat">` +
        `<stop offset="0" stop-color="${grey(p.beamLo)}"/><stop offset=".25" stop-color="${grey(p.beamMid)}"/>` +
        `<stop offset=".5" stop-color="#fff"/><stop offset=".75" stop-color="${grey(p.beamMid)}"/>` +
        `<stop offset="1" stop-color="${grey(p.beamLo)}"/></linearGradient>` +
        /* The face curves away from the gun: corners fall off. */
        `<radialGradient id="crtVig" r=".75"><stop offset=".45" stop-color="#fff"/>` +
        `<stop offset=".8" stop-color="#c4c4c4"/><stop offset="1" stop-color="#5a5a5a"/></radialGradient>` +
        /* The room on the glass: a broad soft sheen high on the left. */
        `<radialGradient id="crtGlare" cx=".22" cy=".12" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".1"/>` +
        `<stop offset=".5" stop-color="#fff" stop-opacity=".03"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>`;
    }
    defs +=
      `<filter id="crtBoost" x="-4%" y="-4%" width="108%" height="108%" color-interpolation-filters="sRGB">` +
      `<feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="cR"/>` +
      `<feOffset in="cR" dx="${fxDiv(-shift * 35, 1000)}" dy="0" result="cRo"/>` +
      `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="cG"/>` +
      `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="cB"/>` +
      `<feOffset in="cB" dx="${fxDiv(shift * 35, 1000)}" dy="${fxDiv(shift * 14, 1000)}" result="cBo"/>` +
      `<feBlend in="cRo" in2="cG" mode="screen" result="cM"/>` +
      `<feBlend in="cM" in2="cBo" mode="screen" result="cM2"/>` +
      `<feColorMatrix in="cM2" type="saturate" values="${fx(p.sat, 3)}"/>` +
      `<feComponentTransfer><feFuncR type="linear" slope="${pre}"/><feFuncG type="linear" slope="${pre}"/>` +
      `<feFuncB type="linear" slope="${pre}"/></feComponentTransfer></filter>` +
      /* Gain and glow in ONE graph, all reading SourceGraphic.
       *
       * The phosphor is the single most expensive thing in the document: it
       * redraws the picture through the whole treatment chain AND carries
       * every layer re-parented into the tube. Inside one filter a `result`
       * is computed once and read by as many primitives as want it, which is
       * the only real "render once, reuse" SVG offers; a second filtered copy
       * would pay for all of it again.
       *
       * The gain is in sRGB, after the mask, so a clipped dot keeps a pure
       * hue and a bright region bleaches by clipping rather than greying.
       * The new tube's halation is in linear light, because that is where
       * light adds: arithmetic adds on premultiplied values, which for an
       * opaque picture is the plain sum, and its alpha (1 + w) clamps to 1.
       * The old tube's bloom is the original: a saturated sRGB blur of the
       * unboosted phosphor, screened on. Look fades one out and the other in,
       * and a side at zero is not emitted at all. */
      `<filter id="crtTube" x="-6%" y="-6%" width="112%" height="112%" color-interpolation-filters="linearRGB">` +
      `<feComponentTransfer in="SourceGraphic" color-interpolation-filters="sRGB" result="ctGain">` +
      `<feFuncR type="linear" slope="${gain}"/><feFuncG type="linear" slope="${gain}"/><feFuncB type="linear" slope="${gain}"/>` +
      `</feComponentTransfer>`;
    if (look > 0) {
      defs +=
        `<feGaussianBlur in="ctGain" stdDeviation="${fx(p.h1)}" result="ctH1"/>` +
        `<feGaussianBlur in="ctGain" stdDeviation="${fx(p.h2)}" result="ctH2"/>` +
        `<feComposite in="ctGain" in2="ctH1" operator="arithmetic" k2="1" k3="${fx(p.w1, 5)}" result="ctD"/>` +
        `<feComposite in="ctD" in2="ctH2" operator="arithmetic" k2="1" k3="${fx(p.w2, 5)}" result="ctGain"/>`;
    }
    if (look < 100) {
      defs +=
        `<feGaussianBlur in="SourceGraphic" stdDeviation="${fx(p.ob, 4)}" color-interpolation-filters="sRGB" result="ctB1"/>` +
        `<feColorMatrix in="ctB1" type="saturate" values="1.5" color-interpolation-filters="sRGB" result="ctB2"/>` +
        `<feComponentTransfer in="ctB2" color-interpolation-filters="sRGB" result="ctBloom">` +
        `<feFuncR type="linear" slope="${fx(p.bloomSlope, 3)}"/><feFuncG type="linear" slope="${fx(p.bloomSlope, 3)}"/>` +
        `<feFuncB type="linear" slope="${fx(p.bloomSlope, 3)}"/><feFuncA type="linear" slope="${fx(p.obA, 5)}"/>` +
        `</feComponentTransfer>` +
        `<feBlend in="ctGain" in2="ctBloom" mode="screen" color-interpolation-filters="sRGB" result="ctGain"/>`;
    }
    defs += `</filter>`;

    if (stat > 0) {
      /* Snow: a static field, rendered ONCE, twice the frame's height, and
         moved. Stepping a turbulence seed or a transfer's cut re-runs the
         filter on every frame; jumping a promoted layer between eight
         offsets shows eight unrelated fields for the price of a composite.
         The frequency is a fifth across what it is down, so a speckle is a
         short horizontal streak, the way the beam draws noise. */
      defs += `<filter id="crtNoise" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
        `<feTurbulence type="fractalNoise" baseFrequency="0.16 0.8" numOctaves="2" seed="2" result="cn"/>` +
        `<feColorMatrix in="cn" type="matrix" values="0 0 0 0 0.91  0 0 0 0 0.93  0 0 0 0 1  1.2 0 0 0 -0.5"/></filter>`;
    }

    /* The phosphor render: the misconverged picture, swept by the beam, then
       through the mask, isolated so both blends work against the picture
       rather than the black face beneath. CRT_SLOT is where the re-parented
       layers land.
     *
     * The picture carries the treatment chain — Byte Bend, Slit Scan,
     * Displacement Map, Pixel Distortion, the colour transfer. Redrawing raw
     * SRC here is what made the tube cancel all of them: it is not a filter
     * over what is beneath, it rebuilds the frame, so whatever it rebuilds from
     * is the whole picture. `mainFilter` and not the full look, because
     * crtBoost does its own channel offset and the two would compound. */
    const phosphor =
      `<g filter="url(#crtBoost)"><use href="${SRC}"${ctx.mainFilter}/>${CRT_SLOT}</g>` +
      (look > 0 ? `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#crtBeam)" style="mix-blend-mode:color-burn"/>` : "") +
      `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#crtTriad)" style="mix-blend-mode:multiply"/>`;

    let crt = `<g data-l="crtStatic" opacity="${fx(op)}">`;
    crt += `<rect width="${ix(sw)}" height="${ix(sh)}" fill="#000"/>`;
    /* Frequency Mod lays an opaque frame first over the tube (CRT_SCREEN), so
       with it on the phosphor is covered: its whole treatment chain, the
       boost, the halation and whatever CRT_SLOT holds were rasterised for
       nothing (1-2 s of a 6-10 s software frame). Only the phosphor goes. The
       rest of the group — face, vignette, snow, hum, flicker — stays although
       it is covered too: it is cheap (rasterised once, animated on the
       compositor), and its promoted layers decide how everything painted over
       them is rasterised inline; dropping them moved the skin's dots and the
       scan lines by a device pixel inline (mean 4-10 / 255), where dropping
       the phosphor alone leaves one device-pixel row (mean 0.012) inline and
       nothing as an image. See LayerContext.crtCovered. */
    if (ctx.crtCovered !== true) crt += `<g filter="url(#crtTube)"><g style="isolation:isolate">${phosphor}</g></g>`;
    /* The glass. Static, so the tube beneath is never re-blended. */
    if (look > 0) {
      crt += `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#crtVig)" style="mix-blend-mode:multiply" opacity="${fx(look / 100)}"/>`;
    }
    if (stat > 0) {
      /* Every animated element here moves by transform or opacity alone, on
         its own compositing layer. What is under them is the phosphor — the
         whole treatment chain — and an animation that is not composited
         repaints everything under it: 176 ms a frame against 8, measured on
         Byte Bend, Slit Scan and Pixel Distortion at 719x949. */
      const vals = SNOW.map((k) => `0,-${ix(Math.floor((sh * k) / 8))}`).join(";");
      crt += `<g style="mix-blend-mode:screen" opacity="${fx(stat * 0.5, 4)}"><g style="will-change:transform">` +
        `<rect width="${ix(sw)}" height="${ix(sh * 2)}" filter="url(#crtNoise)"/>` +
        `<animateTransform attributeName="transform" type="translate" values="${vals}" dur="0.4s" calcMode="discrete" repeatCount="indefinite"/>` +
        `</g></g>`;
    }
    if (fl > 0) {
      /* The hum bar: the beat between the mains and the field rate, a soft
         dark band drifting up the screen once every nine seconds. */
      const band = Math.floor((sh * 35) / 100);
      defs += `<linearGradient id="crtHumG" x2="0" y2="1"><stop offset="0" stop-opacity="0"/>` +
        `<stop offset=".5" stop-opacity="${fx(fl * 0.2, 3)}"/><stop offset="1" stop-opacity="0"/></linearGradient>`;
      crt += `<rect width="${ix(sw)}" height="${ix(band)}" fill="url(#crtHumG)" style="will-change:transform">` +
        `<animateTransform attributeName="transform" type="translate" values="0,${ix(sh)};0,-${ix(band)}" dur="9s" repeatCount="indefinite"/></rect>`;
      /* The refresh flicker dims the tube from INSIDE, instead of animating the
         opacity of the group that covers the frame: every dip of that let the
         un-CRT'd image beneath bleed through, and the frame swung between two
         renderings several times a second. A black rect painted last darkens
         the phosphor and reveals nothing, kept shallow: at 0.13s this is ~8Hz
         across the entire frame, the band where full-field flicker is worth
         being careful about. */
      const dip = fl * 0.12;
      crt += `<rect width="${ix(sw)}" height="${ix(sh)}" fill="#000" opacity="0" style="will-change:opacity">` +
        `<animate attributeName="opacity" values="0;${fx(dip, 4)};0;${fx(dip / 2, 4)};0" ` +
        `dur="0.13s" repeatCount="indefinite"/></rect>`;
    }
    crt += `</g>`;

    /* The skin, for the damage painted over the tube (CRT_TOP), and for
       nothing else: build.ts wraps each such layer in it. It prints the
       tube's dot mask ONTO the damage and gives it the tube's tone, and
       leaves the damage's own picture alone.

       The mask: each cell is the tube's triad, the same round dots in the
       same positions, tiled from the same origin so they land on the tube's.
       In a dot the damage keeps its colour tinted 60% towards that phosphor;
       between the dots it drops to 40%; a x1.9 gain holds the mean.

       The tone: without its beam the tube lifts the darks (a 10% grey comes
       out at 14%), holds the whites to 82%, and saturates. A print that kept
       the damage's own values was measured at 0.95 of the input, flat, so
       damage read as a pasted-on photograph against the tube — on a light
       piece every melt lane was a pale bar. So the damage is saturated x1.6
       and run through per-channel tables taken from the tube itself:
       scripts/crt-tone.mjs puts eleven flat greys through the whole tube,
       beam removed, at its default settings in full Chromium, reads a
       central patch back and divides by the print's 0.95. The beam is then
       burned in exactly as the tube burns it. The tube's response moves a
       little with Glow and Opacity; these follow the defaults. Re-run it
       whenever the tube's look changes.

       What it deliberately does NOT do is the tube's own treatment. Inside
       the tube (where the damage first was) and through a copy of the tube's
       gain and bloom, the bloom spread the damage into the picture around it
       and the gain clipped the midtones it differs by: on a light piece every
       block went to a flat lavender or a white checkerboard, "eaten". A
       per-pixel tone table changes no shape, so the damage keeps its detail.
       It used to add a red/blue misconvergence fringe at the damage's edges;
       on the melt lanes that drew a coloured rim round every strip, so it went.

       A pattern cannot be handed to a filter (feImage takes no internal
       reference in Blink), so the cell goes in as a tiny external SVG. Judge
       any change in the tool itself, at its working size, on a light piece. */
    const H2 = fx(rowH * 2);
    const cellSvg =
      `%3Csvg xmlns='http://www.w3.org/2000/svg' width='${ix(P)}' height='${H2}' viewBox='0 0 ${ix(P)} ${H2}'%3E` +
      `%3Crect width='${ix(P)}' height='${H2}' fill='%23666'/%3E` +
      `%3Ccircle cx='${X[0]}' cy='${Y1}' r='${R}' fill='%23f66'/%3E` +
      `%3Ccircle cx='${X[1]}' cy='${Y1}' r='${R}' fill='%236f6'/%3E` +
      `%3Ccircle cx='${X[2]}' cy='${Y1}' r='${R}' fill='%2366f'/%3E` +
      `%3Ccircle cx='${X[3]}' cy='${Y2}' r='${R}' fill='%23f66'/%3E` +
      `%3Ccircle cx='0' cy='${Y2}' r='${R}' fill='%236f6'/%3E` +
      `%3Ccircle cx='${ix(P)}' cy='${Y2}' r='${R}' fill='%236f6'/%3E` +
      `%3Ccircle cx='${X[4]}' cy='${Y2}' r='${R}' fill='%2366f'/%3E%3C/svg%3E`;
    const L4 = fx(rowH * 4);
    /* Half as deep as the tube's: there, halation fills a bright line's gap
       with light, and the skin has no halation to do it. At the tube's full
       depth every light block's lines stood out darker than the tube's own
       lines around it. */
    const sLo = p.skinLo;
    const sMid = p.skinMid;
    const tables = skinTables(look);
    const beamSvg =
      `%3Csvg xmlns='http://www.w3.org/2000/svg' width='${ix(P)}' height='${L4}' viewBox='0 0 ${ix(P)} ${L4}'%3E` +
      `%3ClinearGradient id='b' x2='0' y2='1'%3E%3Cstop offset='0' stop-color='${grey(sLo)}'/%3E` +
      `%3Cstop offset='.25' stop-color='${grey(sMid)}'/%3E%3Cstop offset='.5' stop-color='%23fff'/%3E` +
      `%3Cstop offset='.75' stop-color='${grey(sMid)}'/%3E%3Cstop offset='1' stop-color='${grey(sLo)}'/%3E` +
      `%3C/linearGradient%3E%3Crect width='${ix(P)}' height='${L4}' fill='url(%23b)'/%3E%3C/svg%3E`;
    defs += `<filter id="crtSkin" filterUnits="userSpaceOnUse" x="0" y="0" width="${ix(sw)}" height="${ix(sh)}" color-interpolation-filters="sRGB">` +
      `<feColorMatrix in="SourceGraphic" type="saturate" values="1.6"/>` +
      `<feComponentTransfer result="${look > 0 ? "tone" : "toneB"}"><feFuncR type="table" tableValues="${tables.rb}"/>` +
      `<feFuncG type="table" tableValues="${tables.g}"/><feFuncB type="table" tableValues="${tables.rb}"/></feComponentTransfer>` +
      /* Then the beam, the tube's own profile burned in the same way and on
         the same lines, so the damage is drawn by the scan as the tube is.
         Without it every block and lane carried the dots but not the lines,
         and read as a sticker on the glass. The tables are measured on the
         tube WITHOUT its beam, so the darks are crushed once, here. */
      /* The old tube had no beam, so at Look 0 the skin has none either. */
      (look > 0
        ? `<feImage href="data:image/svg+xml,${beamSvg}" x="0" y="0" width="${ix(P)}" height="${L4}" preserveAspectRatio="none" result="beamC"/>` +
          `<feTile in="beamC" result="beam"/>` +
      /* Over a transparent pixel feBlend returns its source, so the beam
         alone would paint the whole frame around the damage: the blend is
         (1 - a) * beam + a * burn. Taking away the beam OUT the damage —
         (1 - a) * beam, alpha 1 - a — leaves a * burn at alpha a, which is
         the burn of the damage alone, and a fading drip keeps its colour.
         The one place arithmetic's alpha subtraction is what is wanted. */
          `<feBlend in="beam" in2="tone" mode="color-burn" result="toneX"/>` +
          `<feComposite in="beam" in2="tone" operator="out" result="toneY"/>` +
          `<feComposite in="toneX" in2="toneY" operator="arithmetic" k2="1" k3="-1" result="toneB"/>`
        : "") +
      `<feImage href="data:image/svg+xml,${cellSvg}" x="0" y="0" width="${ix(P)}" height="${H2}" preserveAspectRatio="none" result="cell"/>` +
      `<feTile in="cell" result="mask"/>` +
      /* Multiply by the mask at k1 = 1, THEN gain the colour. Arithmetic
         works on premultiplied values and scales alpha by k1 too: a gain
         folded into k1 made a half-transparent pixel 1.9x as opaque and left
         its colour unlifted, so every Melt / Drip drip went dark grey while
         it faded in and out. feComponentTransfer works on straight colour
         and leaves alpha alone. */
      `<feComposite in="toneB" in2="mask" operator="arithmetic" k1="1"/>` +
      `<feComponentTransfer><feFuncR type="linear" slope="1.9"/><feFuncG type="linear" slope="1.9"/>` +
      `<feFuncB type="linear" slope="1.9"/></feComponentTransfer></filter>`;

    /* CRT_TOP after the group: the damage layers paint over the tube rather
       than through it. Outside the group, so the flicker does not dim them.
       The sheen last of all: it is on the glass, over the damage too. */
    const glare = look > 0
      ? `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#crtGlare)" opacity="${fx((op * look) / 100, 4)}"/>`
      : "";
    return { defs, overlay: `\n  ${crt}${CRT_TOP}${glare}` };
  },
};

export interface ScanPlan {
  /** Line period, display units. */
  readonly sp: number;
  readonly th: number;
  readonly op: number;
  /** Kept for the GPU paint's grain. */
  readonly grainOp: number;
  /** The beam profile: gap level and quarter level (0-255), and where the
   *  line's flat top begins, as a 0-1 offset into the period. */
  readonly lo: number;
  readonly mid: number;
  readonly top: number;
  /** The gain that brings the frame's mean back, as a dodge grey 0-255. */
  readonly lift: number;
  /** The rolling band: its height and its peak opacity. */
  readonly roll: number;
  readonly rollOp: number;
}

export function planScanLines(ctx: PlanContext): ScanPlan {
  const { scale, sh } = ctx;
  const spacing = ctx.n("scanLines", "spacing", 4);
  const thick = ctx.n("scanLines", "thickness", 1);
  const opacity = ctx.n("scanLines", "opacity", 40);
  const sp = spacing * scale;
  const th = Math.max(1, thick * scale * 0.4);
  const op = opacity / 100;
  const grainOp = Math.min(0.12, op * 0.18);
  /* Opacity is how deep the gap goes: 70% passes at the default 40, a
     quarter at 100. Thickness is how wide the line's flat top is, 3% of the
     period at 1 to a quarter of it each side at 10 — a fat, nearly closed
     line. Integer-exact for the contract. */
  const lo = 255 - Math.floor((opacity * 3 * 255) / 400);
  const mid = lo + Math.floor(((255 - lo) * 5) / 8);
  const top = (470 - 25 * (thick - 1)) / 1000;
  const lift = Math.floor((opacity * 40) / 100);
  const roll = Math.floor((sh * 25) / 100);
  const rollOp = (opacity * 6) / 10000;
  return { sp, th, op, grainOp, lo, mid, top, lift, roll, rollOp };
}

const scanLines: Layer = {
  key: "scanLines",
  /* Order 8: scan lines belong ON TOP of the melt strips, streams and staircase
     bars — and of the CRT render, which swallows those three. A flat pattern
     always goes last among the parked layers. */
  order: 8,
  emit(ctx: LayerContext): Emission {
    const { sw, sh } = ctx;
    const p = planScanLines(ctx);

    /* The beam's profile, one line per period. color-burn turns it into a
       line whose width follows the brightness beneath (see the top of this
       file) — over the WHOLE frame, every overlay included, which a filter
       could not reach: an overlay cannot be a filter's input, a blend mode
       works on whatever is already painted. */
    const defs =
      `<linearGradient id="scanG" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${fx(p.sp)}" spreadMethod="repeat">` +
      `<stop offset="0" stop-color="${grey(p.lo)}"/><stop offset="${fx(p.top / 2, 4)}" stop-color="${grey(p.mid)}"/>` +
      `<stop offset="${fx(p.top, 3)}" stop-color="#fff"/><stop offset="${fx(1 - p.top, 3)}" stop-color="#fff"/>` +
      `<stop offset="${fx(1 - p.top / 2, 4)}" stop-color="${grey(p.mid)}"/><stop offset="1" stop-color="${grey(p.lo)}"/>` +
      `</linearGradient>` +
      `<linearGradient id="scanRoll" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/>` +
      `<stop offset=".5" stop-color="#fff" stop-opacity="${fx(p.rollOp, 4)}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>` +
      `</linearGradient>`;

    const overlay =
      `\n  <g data-l="scanLines"><rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#scanG)" style="mix-blend-mode:color-burn"/>` +
      /* The beam is brighter than the flat picture where it is lit; dodging
         by a flat grey gives the frame its mean back and lets the brightest
         lines clip and bloom slightly, as a driven beam does. */
      `<rect width="${ix(sw)}" height="${ix(sh)}" fill="${grey(p.lift)}" style="mix-blend-mode:color-dodge"/>` +
      /* A faint bright band rolling down the frame, by transform on its own
         layer: the old 0.4 s opacity strobe and the 80 ms line jitter read
         as a broken overlay rather than a display. */
      `<rect width="${ix(sw)}" height="${ix(p.roll)}" fill="url(#scanRoll)" style="will-change:transform">` +
      `<animateTransform attributeName="transform" type="translate" values="0,-${ix(p.roll)};0,${ix(sh)}" dur="7s" repeatCount="indefinite"/></rect></g>`;

    return { defs, overlay };
  },
};

export { clamp };
export default [crtStatic, scanLines];
