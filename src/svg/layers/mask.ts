/* Noise Mask and Blue Screen — the two luminance-cut layers.
 *
 * Both pick one extreme of the picture's brightness and replace it: Noise Mask
 * dissolves it into animated film grain, Blue Screen fills it with the Windows
 * 9x stop screen. They share the same sharp-cut trick, a steep linear transfer
 * centred on the threshold, which turns a smooth luminance ramp into a
 * near-binary mask without needing per-pixel analysis.
 */

import { fx, fxDiv, ix, esc, clamp } from "../fmt.js";
import { SRC, SRC_GEO, type Layer, type LayerContext, type PlanContext, type Emission } from "../context.js";

/**
 * A steep linear transfer either side of `cut`, giving a near-binary mask.
 *
 * The dark target cuts at 0.45x the slider rather than the slider itself, so
 * only the deepest shadows mask in — cutting at the raw threshold let the whole
 * dark half of the image swallow the frame.
 */
/* `w` is the half-width in thousandths. The slope and intercept are written as
   exact fractions and rounded once, with the same fxDiv LayerTypes.lumaCut
   uses: the cut was (t * 0.45 + w) / 2w in floats, which the contract
   truncated and so emitted -7.142 where this emitted -7.143. */
function luminanceCut(threshold: number, targetDark: boolean, w: number): { slope: string; intercept: string } {
  const th = clamp(Math.round(threshold), 6, 94);
  return {
    slope: fxDiv(targetDark ? -1000 : 1000, 2 * w, 3),
    intercept: targetDark ? fxDiv(45 * th + 10 * w, 20 * w, 3) : fxDiv(w - 10 * th, 2 * w, 3),
  };
}

/* Noise Mask's colours. `ink` is what the speckles light up in, as
   thousandths per channel; `ground` is the wash under them, the same hue
   pushed nearly to black — so a coloured grain reads as one colour in its
   dark AND its bright form, never as neon specks on a grey field.

   `lift` is how the picture's luma lights the ink, slope and intercept in
   thousandths. Cyan keeps Mono's 2 / +0.13. Pink and acid green are pushed
   to 2.6 / +0.42 by request: at Mono's lift their speckles over mid-tones
   and shadows came out a dim magenta-grey and olive rather than neon —
   unlike cyan, neither colour is bright on its own, so they need the
   picture's darker tones lifted nearly to full ink to read as lit. The
   tone survives in the brightest third only, which is the trade.
   Their inks are also pure two-channel colours — no third channel, which
   is what greyed the pink (#ff2ea8 had green in it) — and the acid sits
   further toward green, where it reads electric rather than lime.
   Their grounds are deep saturated shades rather than near-black: between
   the speckles the ground is half the area, and a black one dulled the
   whole region however bright the ink. The acid's ground has no red in
   it — #1f4200 read as olive, grass under the grain.

   Mono is null on purpose: it keeps the original markup byte for byte (the
   picture's own boosted colours on #08080c). Which colour a token gets is
   options.csv's: Slight never rolls one (no draw, Mono), Medium rolls Mono
   or Cyan, Hard and Extreme Mono, Cyan or Pink (tokens are dark-target). Every value is an integer so the
   contract only has to copy the table — LayersC2 holds the same one. */
export interface NoiseColor {
  readonly ink: readonly [number, number, number];
  readonly ground: string;
  readonly lift: readonly [number, number];
}
export const NOISE_COLORS: Readonly<Record<string, NoiseColor | null>> = {
  mono: null,
  cyan: { ink: [0, 940, 1000], ground: "#001418", lift: [2000, 130] },
  pink: { ink: [1000, 0, 760], ground: "#4a0036", lift: [2600, 420] },
  acid: { ink: [600, 1000, 0], ground: "#0a3c00", lift: [2600, 420] },
};

export function planNoiseMask(ctx: PlanContext): { targetDark: boolean; amount: number; freqT: number; darkOp: number; slope: string; intercept: string; aIntH: number; color: string; lift: number } {
  const targetDark = ctx.s("noiseMask", "target", "bright") === "dark";
  const amount = ctx.n("noiseMask", "amount", 70) / 100;
  /* Thousandths, and floored, because this reaches the output: the float form
     (0.35 + grain/100 * 1.05) rounds to a different third decimal than an
     integer port does on odd grain values. The contract also had it as
     `grain * 105 / 100`, a factor of ten short — 0.413 on chain against 0.98
     here at grain 60 — so the two were emitting visibly different grain. */
  const freqT = 350 + Math.floor((ctx.n("noiseMask", "grain", 50) * 1050) / 100);
  /* The wash, in hundredths: 0.45 + amount * 0.35 (0.6 + 0.4 until 28 Dec, when
     it hid the shadows evenly at every level and left the grain nothing to
     read against), so the picture shows
     through it and the grain reads over it. It was briefly opaque here
     ("Noise Mask replaces the region") while the contract kept this formula;
     compared side by side (8 Dec) the translucent one was chosen, so the
     engine came back to the contract. Integer, floored like the contract's
     `45 + amount * 35 / 100`. */
  const darkOp = 45 + Math.floor((Math.round(ctx.n("noiseMask", "amount", 70)) * 35) / 100);
  const { slope, intercept } = luminanceCut(ctx.n("noiseMask", "threshold", 45), targetDark, 70);

  /* Speckle coverage tracks amount: a lower centre lets more noise through.
   * 30 a step, not the 42 it had: past Amount 70 the specks closed up into a
   * flat grey, and what has to grow is how bright they are (`lift`).
   *
   * Hundredths, and the division is taken on the POSITIVE numerator before
   * negating. The float form emitted two decimals here while the contract
   * emitted one off a truncating negative divide — "-4.62" against "-4.6" —
   * which is exactly the negative-division trap the notes warn about. */
  const amt = ctx.n("noiseMask", "amount", 70);
  const aIntH = -Math.floor((8400 - 30 * amt) / 10);
  const c = ctx.s("noiseMask", "color", "mono");
  let color = NOISE_COLORS[c] !== undefined ? c : "mono";
  /* Acid Green is a BRIGHT-target colour only (8 Dec, by request): over the
     shadows its green ground read as a stain, not grain. A dark target asking
     for it gets Mono. Tokens roll ONLY the dark target (options.csv) and
     never roll acid, so this only reaches what the tool lets you pick; the
     contract mirrors it anyway so the two can never disagree. */
  if (targetDark && color === "acid") color = "mono";
  /* How far a speck stands above the picture under it, in thousandths. It was
     a flat 130, which over a black shadow is a dark grey on near black: the
     grain was there and could not be seen. It climbs with Amount now. */
  const lift = 130 + Math.floor((Math.round(amt) * 8 * Math.max(0, Math.round(amt) - 10)) / 100);
  return { targetDark, amount, freqT, darkOp, slope, intercept, aIntH, color, lift };
}

const noiseMask: Layer = {
  key: "noiseMask",
  /* Its mask is a luminance cut on the picture, so it must cut the picture as
     displayed — see ctx.src. */
  samplesTreated: true,
  /* Order 7: above the CRT layer, on request. Its grain is a copy of the image,
     so over the tube it reads undotted — deliberate. To put it back inside the
     phosphor render, return `crtInner` instead of `overlay` when ctx.crtOn. */
  /* Order 17 — LAST of everything. It sat at order 7, which painted it
     BEFORE Scan Lines, Liquid Flow, ASCII, Liquid Glow, Map Collage,
     Glow / Bloom and Pixelate — so the wash and the grain covered a
     seven-layer-old version of the frame rather than the one on screen. */
  order: 17,
  emit(ctx: LayerContext): Emission {
    const { sw, sh, srcFull } = ctx;
    const { freqT, darkOp, slope, intercept, aIntH, color, lift } = planNoiseMask(ctx);
    const tint = NOISE_COLORS[color];
    /* Mono boosts the picture's own colours. A colour boosts the picture's
       LUMA by the same slope 2 / +0.13 and then multiplies it by the ink, so
       the grain keeps the picture's tone and only its hue is set. Two
       primitives, not one matrix, because every primitive's result is
       clamped: boosting inside the ink matrix clipped each channel on its
       own, and a bright region of pink came out lavender, of acid green
       yellow. Clamping the grey first and tinting after keeps the hue exact
       at every brightness. */
    const boost = tint
      ? `<feColorMatrix in="SourceGraphic" type="matrix" values="` +
        [0, 1, 2].map(() => [2126, 7152, 722].map((w) => fx((w * tint.lift[0]) / 1e7, 4)).join(" ") +
          ` 0 ${fxDiv(tint.lift[1] + lift - 130, 1000, 3)}`).join("  ") +
        `  0 0 0 1 0"/>` +
        `<feColorMatrix type="matrix" values="` +
        tint.ink.map((k, i) => [0, 1, 2].map((j) => (j === i ? fx(k / 1000, 3) : "0")).join(" ") + " 0 0").join("  ") +
        `  0 0 0 1 0" result="boosted"/>`
      : `<feComponentTransfer in="SourceGraphic" result="boosted">` +
        ["R", "G", "B"].map((ch) => `<feFunc${ch} type="linear" slope="2" intercept="${fxDiv(lift, 1000, 3)}"/>`).join("") +
        `</feComponentTransfer>`;

    const defs =
      `<filter id="nmShape" color-interpolation-filters="sRGB"><feComponentTransfer>` +
      `<feFuncR type="linear" slope="${slope}" intercept="${intercept}"/>` +
      `<feFuncG type="linear" slope="${slope}" intercept="${intercept}"/>` +
      `<feFuncB type="linear" slope="${slope}" intercept="${intercept}"/>` +
      `</feComponentTransfer></filter>` +
      /* Not #srcTF: the two-gate split exists so masks do not re-render the
         order-2 bodies, four extra renders of Block Corrupt, Data Mosh and
         Halftone on a heavy frame. And not the lean #srcT either: on the lite
         tier that has no chain, and this wash covers enough of the frame that
         a cut from it draws the untouched subject back over the wreck. #srcTG
         is the chain without the bodies (context.ts, SRC_GEO).
         test/svg.test.mjs asserts it. */
      `<mask id="nmMask" maskContentUnits="userSpaceOnUse"><use href="${SRC_GEO}" filter="url(#nmShape)"/></mask>` +
      `<filter id="nmGrain" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
      /* The seed steps, and that IS the effect — not a bug.
       *
       * I read this as a strobe and took it out twice: once for a static field,
       * once for a baseFrequency sweep. Both killed the grain. Re-rolling the
       * noise field every frame is exactly what film grain and TV snow do; a
       * field that holds still is a texture, not noise. The "3.7% of the frame
       * changing 12.7 times a second" I measured against it was the effect
       * working.
       *
       * Restored as it was. If it ever needs calming, the lever is the
       * amplitude of what the speckles carry, not the re-roll. */
      `<feTurbulence type="fractalNoise" baseFrequency="${fx(freqT / 1000, 3)}" numOctaves="2" seed="1" stitchTiles="stitch" result="n">` +
      `<animate attributeName="seed" values="1;3;5;7;9;11;13;15" dur="0.63s" calcMode="discrete" repeatCount="indefinite"/>` +
      `</feTurbulence>` +
      `<feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.34 0.33 0.33 0 0" result="na"/>` +
      `<feComponentTransfer in="na" result="spk"><feFuncA type="linear" slope="14" intercept="${fx(aIntH / 100, 2)}"/></feComponentTransfer>` +
      boost +
      `<feComposite in="boosted" in2="spk" operator="in"/></filter>`;

    const overlay =
      `\n  <g data-l="noiseMask" mask="url(#nmMask)">` +
      `<rect x="0" y="0" width="${ix(sw)}" height="${ix(sh)}" fill="${tint ? tint.ground : "#08080c"}" opacity="${fxDiv(darkOp, 100)}"/>` +
      /* srcFull, not src: the grain is coloured FROM the picture, and this
           paints last — over everything beneath, including Block Corrupt, Data Mosh and Halftone. Reading
           the lean gate meant it laid a grainy copy of the plain picture over all
           of them, which read as the image being restored rather than corrupted
           further. */
        /* The grain's seed steps 12.7 times a second, so its filter re-runs on
           every step, and nothing inside an animated filter is kept between
           ticks: reading the picture straight, it re-rendered #srcTF — the
           whole treatment chain whenever the gate keeps it (one chain
           fragment) — twelve times a second. PTN-0007 at 80 on the Old looks
           held 166 ms a frame. The picture now sits on a promoted child, so
           it is rasterised once and the grain reads that raster: 11 ms.
           The grain is a hard threshold on the picture's luma, and the cached
           raster moves a few values across it, so 2-4% of pixels — the
           specks — land differently; nothing else changes. */
        `<g filter="url(#nmGrain)"><g style="will-change:transform"><use href="${srcFull}"/></g></g></g>`;

    return { defs, overlay };
  },
};

/* The real 640x480 stop screen, scaled to the frame. */
export const BSOD = "#0000aa";
const BSOD_LINES = [
  "An error has occurred. To continue:", "",
  "Press Enter to return to Windows, or", "",
  "Press CTRL+ALT+DEL to restart your computer. If you do this,",
  "you will lose any unsaved information in all open applications.",
];

/* The fill is cut from the picture's dark regions, so it has to read the
   picture as displayed — an SRC-cut mask holds the shape the image had before
   the chain moved it, and with Slit Scan on the crash screen sits where the
   shadows used to be. */
/** The prompt line, and how long one blink of its cursor takes, in seconds. */
export const BSOD_PROMPT = "Press any key to continue";
export const BSOD_BLINK = 1.06;

export interface BlueScreenPlan {
  readonly targetDark: boolean;
  readonly slope: string;
  readonly intercept: string;
  /** Monospace layout of the stop screen, or null with the text off. `F` is
   *  the font size in 1e-4 px; every position is in 1e-8 px, an exact
   *  integer, so it rounds once and the contract (LayersB._bsText) can write
   *  the same number. Text positions are baselines; "Windows" and the prompt
   *  centre on `mid`. */
  readonly text: {
    readonly F: number;
    readonly boxX: number; readonly boxY: number; readonly boxW: number; readonly boxH: number;
    readonly mid: number; readonly winY: number;
    readonly lines: readonly { readonly x: number; readonly y: number; readonly line: string }[];
    readonly promptY: number;
  } | null;
}

export function planBlueScreen(ctx: PlanContext): BlueScreenPlan {
  const { sw, sh } = ctx;
  const targetDark = ctx.s("blueScreen", "target", "dark") !== "bright";
  const showText = ctx.s("blueScreen", "text", "classic") !== "off";
  /* A much tighter cut than Noise Mask: this is a hard fill, not a dissolve,
     so a soft edge would read as a gradient rather than a screen. */
  const { slope, intercept } = luminanceCut(ctx.n("blueScreen", "threshold", 40), targetDark, 12);
  if (!showText) return { targetDark, slope, intercept, text: null };

  /* 12px type on a 640-wide screen: fs = max(6, 0.0245 sw), here as F, in
     1e-4 px. A line is 1.95 fs, a blank line 0.55 of that; the box is
     6.4 x 1.5 fs, centred, its top 2.9 fs above the first baseline at
     0.315 sh, with "Windows" at three quarters of its height; the prompt
     sits 0.8 of a line below the last. */
  const F = Math.max(60000, Math.round(sw) * 245);
  const lh = 19500 * F;
  let y = Math.round(sh) * 31500000;
  const x0 = Math.round(sw) * 6200000;
  const boxY = y - 29000 * F;
  const lines: { x: number; y: number; line: string }[] = [];
  for (const line of BSOD_LINES) {
    if (line) lines.push({ x: x0, y, line });
    y += line ? lh : 10725 * F;
  }
  return {
    targetDark, slope, intercept,
    text: {
      F, boxX: Math.round(sw) * 50000000 - 32000 * F, boxY, boxW: 64000 * F, boxH: 15000 * F,
      mid: Math.round(sw) * 50000000, winY: boxY + 11250 * F, lines, promptY: y + 15600 * F,
    },
  };
}

const blueScreen: Layer = {
  key: "blueScreen",
  order: 6,
  crtAware: true,
  samplesTreated: true,
  emit(ctx: LayerContext): Emission {
    const { sw, sh, crtOn } = ctx;
    const { slope, intercept, text } = planBlueScreen(ctx);

    const defs =
      `<filter id="bsShape" color-interpolation-filters="sRGB">` +
      `<feColorMatrix type="matrix" values="0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0 0 0 0 1"/>` +
      `<feComponentTransfer>` +
      `<feFuncR type="linear" slope="${slope}" intercept="${intercept}"/>` +
      `<feFuncG type="linear" slope="${slope}" intercept="${intercept}"/>` +
      `<feFuncB type="linear" slope="${slope}" intercept="${intercept}"/>` +
      `</feComponentTransfer></filter>` +
      `<mask id="bsMask" maskContentUnits="userSpaceOnUse"><use href="${ctx.src}" filter="url(#bsShape)"/></mask>`;

    let inner = `<rect x="0" y="0" width="${ix(sw)}" height="${ix(sh)}" fill="${BSOD}"/>`;

    if (text) {
      const { F, boxX, boxY, boxW, boxH, mid, winY, lines, promptY } = text;
      const px = (v: number) => fxDiv(v, 100000000, 1);
      let txt = `<g font-family="monospace" font-size="${fxDiv(F, 10000, 1)}" fill="#ffffff" xml:space="preserve">`;
      txt += `<rect x="${px(boxX)}" y="${px(boxY)}" width="${px(boxW)}" height="${px(boxH)}" fill="#aaaaaa"/>`;
      txt += `<text x="${px(mid)}" y="${px(winY)}" fill="${BSOD}" text-anchor="middle">Windows</text>`;
      for (const { x, y, line } of lines) txt += `<text x="${px(x)}" y="${px(y)}">${esc(line)}</text>`;
      /* The prompt, with the cursor blinking the way it did. */
      txt += `<text x="${px(mid)}" y="${px(promptY)}" text-anchor="middle">${BSOD_PROMPT} ` +
        `<tspan>_<animate attributeName="opacity" values="1;1;0;0" keyTimes="0;0.5;0.5;1" dur="${BSOD_BLINK}s" repeatCount="indefinite"/></tspan></text>`;
      txt += `</g>`;
      inner += txt;
    }

    const markup = `\n  <g data-l="blueScreen" mask="url(#bsMask)">${inner}</g>`;
    return crtOn ? { defs, crtInner: markup } : { defs, overlay: markup };
  },
};

export default [noiseMask, blueScreen];
