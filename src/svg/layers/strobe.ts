/* Strobe — the frame flickers to black at film speed, and every time it comes
 * back the picture has re-formed.
 *
 * The reference is an animated GIF: eight 30 ms frames, black / picture /
 * black / picture... Taken apart frame by frame, all four pictures are the
 * whole finished artwork — the same colours, the same brightness, nothing
 * moved — and they differ only in fine detail: dark patches shift, grow and
 * shrink, small shapes re-form, about a fifth of the pixels each time. That is
 * what reads as a motion picture rather than an image blinking.
 *
 * Here one cycle is the same eight 30 ms slots:
 *
 *   0 black   1 the piece   2 black   3 the piece, patches A
 *   4 black   5 the piece, patches B   6 black   7 the piece, patches C
 *
 * The piece in every lit slot is the real composition, every effect
 * included, because nothing covers it: each patch set is black only, laid
 * over it. A set is the darks of the treated picture pushed past a threshold
 * by its own noise field — luma plus Boil-scaled noise under (1 + Boil) / 20
 * — so the patches grow out of the shadows and a different noise field makes
 * them land differently each time. Slot 1 is left clean so a still frame and
 * the gallery thumbnail show the piece itself.
 *
 * It replaced three redraws of the treated picture painted over everything.
 * Those dropped every overlay in three of four lit frames, and since the
 * flash takes the other half of the time, the glitch was on screen one slot
 * in eight: the artist saw the strobe eat the effects under it, and side by
 * side with the reference it was plainly a different thing. A filtered
 * <use> of the whole live composition would redraw it truly, and was built:
 * a 22-effect Extreme token fell from ~36 frames a second to 2. Patches cost
 * what the redraws cost — static filters, rasterised once.
 *
 * The patches are sized to the frame (frequency 36 / width), so they read the
 * same at the artwork's 719 px on chain as at the 360 px they were tuned at.
 *
 * The flicker never stops: the loop is the eight-slot cycle itself, 240 ms.
 * The bursts it used to run in, 2-6 s of flicker after 2-10 s of calm, read
 * as the effect switching off. Depth and Boil are the only settings.
 *
 * Depth tops out at 55, and the presets hold it there at every level. The
 * reference goes fully black, and Strobe did too, but at full black the
 * flash takes half the time and the effects beneath were on screen half as
 * long as everything else's: the artist capped it so the piece always shows
 * through the black frames. The slider goes lower in the tool, and the range
 * still takes its one draw. It is clamped to 55 here and in the contract, so
 * a hand-set value cannot push past it.
 *
 * A still with no SMIL shows the piece: every element starts at opacity 0.
 *
 * Sixteen flashes a second is in the band that can trigger photosensitive
 * seizures, at the artist's direction, so the layer carries its own off
 * switch: a stylesheet that hides it when the viewer's device asks for reduced
 * motion. It travels inside the SVG, so it works on chain and on marketplaces.
 *
 * NOTHING HERE MAY ANIMATE A FILTER. Chrome re-runs a filter on every frame an
 * animation is attached to it, and the first version, which stepped a
 * turbulence seed inside the base chain, took a 23-effect token from 16 frames
 * a second to one. The patches are static filters on their own promoted
 * layers; only their opacity, and the black's, ever changes.
 *
 * Every number is an integer or a ratio of integers so the contract formats
 * the same strings from the same integers.
 */

import { fx, ix } from "../fmt.js";
import { SRC_GEO, type Layer, type LayerContext, type PlanContext, type Emission } from "../context.js";

/** One frame of the flicker: the reference GIF's own 30 ms. */
export const SLOT_MS = 30;
/** Eight slots: black, piece, black, A, black, B, black, C — the whole loop. */
export const CYCLE_MS = 240;

/** The patch sets: the noise seed of each and the slot that shows it. */
export const PATCHES: readonly { readonly seed: number; readonly slot: number }[] = [
  { seed: 31, slot: 3 },
  { seed: 32, slot: 5 },
  { seed: 33, slot: 7 },
];

/** Patch noise frequency x 1000 for a frame `sw` wide: 0.1 at 360. */
export function patchFreq(sw: number): number {
  return Math.floor(36000 / sw);
}

export interface StrobePlan {
  /** Opacity of the black, 0-55. */
  readonly depth: number;
  /** How much of the picture each patch set takes, 0-12: the noise weight
   *  in tenths, and one twentieth of luma on the threshold per step. */
  readonly boil: number;
}

export function planStrobe(ctx: PlanContext): StrobePlan {
  const depth = Math.min(55, Math.max(0, ctx.n("strobe", "depth", 55)));
  /* An amount, not a distance, so the display scale does not touch it. */
  const boil = Math.min(12, Math.max(0, Math.floor(ctx.n("strobe", "boil", 4))));
  return { depth, boil };
}

/** `t / dur` as a keyTime with four decimals, rounded half up on the exact
 *  integer ratio and never on a double, so Solidity's `(2t·10⁴ + dur) / 2dur`
 *  lands on the same digit. */
export function keyAt(t: number, dur: number): string {
  return fx(Math.floor((2 * t * 10000 + dur) / (2 * dur)) / 10000, 4);
}

/** An element shown at `on` in slots `slots` of the cycle and hidden in the
 *  rest, as a discrete opacity animation with one value per slot. */
function showIn(slots: readonly number[], on: string): string {
  const v: string[] = [];
  const k: string[] = [];
  for (let s = 0; s < CYCLE_MS / SLOT_MS; s++) {
    v.push(slots.includes(s) ? on : "0");
    k.push(keyAt(s * SLOT_MS, CYCLE_MS));
  }
  return `<animate attributeName="opacity" calcMode="discrete" values="${v.join(";")}" keyTimes="${k.join(";")}" dur="${ix(CYCLE_MS)}ms" repeatCount="indefinite"/>`;
}

const strobe: Layer = {
  key: "strobe",
  /* Order 18: over everything, Noise Mask included — the black has to black
     out the whole frame, and the patches belong to the picture as it is
     finally seen. The garden is still painted above it; bloom sits outside
     every layer by design. */
  order: 18,
  /* The patches gate on the treated picture's darks, so they read the gate,
     #srcT, like every other layer that asks where the picture is. They used
     to paint their own copy of SRC with the full look: three patch sets,
     three evaluations of the whole treatment chain on top of the base's, and
     a Mirror's reflection missing from all three. On the Extreme tokens that
     carry Strobe that was 3 of 7 chain evaluations per raster, and the frame
     stalled for seconds whenever a new SVG replaced the old one. #srcT goes
     lite with two or more chain fragments, the same compromise every mask
     already makes: at that point the frame is chaos and the patches still
     grow from its darks. */
  samplesTreated: true,
  emit(ctx: LayerContext): Emission {
    const p = planStrobe(ctx);
    /* Discrete transfer, twenty steps: the first 1 + Boil pass. */
    const table = Array.from({ length: 20 }, (_, i) => (i <= p.boil ? "1" : "0")).join(" ");
    const freq = fx(patchFreq(ctx.sw) / 1000, 3);

    let defs =
      /* The viewer's off switch, carried in the artwork itself. */
      `<style>@media (prefers-reduced-motion:reduce){[data-l=strobe]{display:none}}</style>`;
    let overlay = "";
    PATCHES.forEach((r, i) => {
      defs +=
        `<filter id="sbR${i}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
        `<feColorMatrix in="SourceGraphic" type="matrix" values="0.299 0.587 0.114 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1" result="L"/>` +
        `<feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="2" seed="${ix(r.seed)}"/>` +
        /* Opaque, so the arithmetic below works on straight values: a
           turbulence's alpha is noise too, and premultiplied it would scale
           the red it is added by. */
        `<feColorMatrix type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1" result="N"/>` +
        /* Alpha comes out 1 + k3 and clamps to 1, so the threshold reads R. */
        `<feComposite in="L" in2="N" operator="arithmetic" k2="1" k3="${fx(p.boil / 10, 1)}"/>` +
        `<feComponentTransfer><feFuncR type="discrete" tableValues="${table}"/></feComponentTransfer>` +
        `<feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 0 0 0 0" result="m"/>` +
        `<feFlood flood-color="#000"/><feComposite in2="m" operator="in"/></filter>`;
      overlay +=
        `\n  <g data-l="strobe" opacity="0" style="will-change:opacity">${showIn([r.slot], "1")}` +
        `<g filter="url(#sbR${i})"><use href="${SRC_GEO}"/></g></g>`;
    });

    overlay +=
      `\n  <rect data-l="strobe" width="${ix(ctx.sw)}" height="${ix(ctx.sh)}" fill="#000" opacity="0" style="will-change:opacity">` +
      `${showIn([0, 2, 4, 6], fx(p.depth / 100, 2))}</rect>`;

    return { defs, overlay };
  },
};

export default [strobe];
