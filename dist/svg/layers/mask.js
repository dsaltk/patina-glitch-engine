/* Noise Mask and Blue Screen — the two luminance-cut layers.
 *
 * Both pick one extreme of the picture's brightness and replace it: Noise Mask
 * dissolves it into animated film grain, Blue Screen fills it with the Windows
 * 9x stop screen. They share the same sharp-cut trick, a steep linear transfer
 * centred on the threshold, which turns a smooth luminance ramp into a
 * near-binary mask without needing per-pixel analysis.
 */
import { fx, ix, esc, clamp } from "../fmt.js";
import { SRC } from "../context.js";
/**
 * A steep linear transfer either side of `cut`, giving a near-binary mask.
 *
 * The dark target cuts at 0.45x the slider rather than the slider itself, so
 * only the deepest shadows mask in — cutting at the raw threshold let the whole
 * dark half of the image swallow the frame.
 */
function luminanceCut(threshold, targetDark, halfWidth) {
    const t = clamp(threshold / 100, 0.06, 0.94);
    const cut = targetDark ? t * 0.45 : t;
    const w = halfWidth;
    return {
        slope: targetDark ? -1 / (2 * w) : 1 / (2 * w),
        intercept: targetDark ? (cut + w) / (2 * w) : -(cut - w) / (2 * w),
    };
}
const noiseMask = {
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
    emit(ctx) {
        const { sw, sh, src, srcFull } = ctx;
        const targetDark = ctx.s("noiseMask", "target", "bright") === "dark";
        const amount = ctx.n("noiseMask", "amount", 70) / 100;
        /* Thousandths, and floored, because this reaches the output: the float form
           (0.35 + grain/100 * 1.05) rounds to a different third decimal than an
           integer port does on odd grain values. The contract also had it as
           `grain * 105 / 100`, a factor of ten short — 0.413 on chain against 0.98
           here at grain 60 — so the two were emitting visibly different grain. */
        const freqT = 350 + Math.floor((ctx.n("noiseMask", "grain", 50) * 1050) / 100);
        const darkOp = Math.min(1, 0.6 + amount * 0.4);
        const { slope, intercept } = luminanceCut(ctx.n("noiseMask", "threshold", 45), targetDark, 0.07);
        /* Speckle coverage tracks amount: a lower centre lets more noise through.
         *
         * Hundredths, and the division is taken on the POSITIVE numerator before
         * negating. The float form emitted two decimals here while the contract
         * emitted one off a truncating negative divide — "-4.62" against "-4.6" —
         * which is exactly the negative-division trap the notes warn about. */
        const amt = ctx.n("noiseMask", "amount", 70);
        const cutM = Math.floor((8400 - 42 * amt) / 10); // magnitude, hundredths
        const aIntH = -cutM;
        /* The wink. A small shift of the CUT, not of the field: the noise stays put
           and only speckles sitting near the threshold cross it, so a margin of
           them comes and goes while the grain itself holds still.
           Proportional to the cut, not a flat 0.3: the cut moves with `amount`
           (8.40 down to 4.20), so a fixed shift was 3.6% of it at low amounts and
           barely visible — which is why it read as not flickering at all.
           That is the difference from both earlier attempts — they moved the field,
           which repositions every speckle at once. Measured trough to peak: 1.1% of
           the frame, against 3.7% popping 12.7 times a second before.
           Continuous, because a step would pop them the same way. */
        const aIntLo = -(cutM + Math.floor(cutM / 12));
        const defs = `<filter id="nmShape" color-interpolation-filters="sRGB"><feComponentTransfer>` +
            `<feFuncR type="linear" slope="${fx(slope, 3)}" intercept="${fx(intercept, 3)}"/>` +
            `<feFuncG type="linear" slope="${fx(slope, 3)}" intercept="${fx(intercept, 3)}"/>` +
            `<feFuncB type="linear" slope="${fx(slope, 3)}" intercept="${fx(intercept, 3)}"/>` +
            `</feComponentTransfer></filter>` +
            /* The lean gate, deliberately: this mask asks WHERE the picture is, and
               geometry is what #srcT carries. Moving it to #srcTF was tried and is
               wrong twice over — the two-gate split exists so masks do not re-render
               the order-2 bodies, and on a heavy frame that is four extra renders of
               Block Corrupt, Data Mosh and Halftone. test/svg.test.mjs asserts it. */
            `<mask id="nmMask" maskContentUnits="userSpaceOnUse"><use href="${src}" filter="url(#nmShape)"/></mask>` +
            `<filter id="nmGrain" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
            /* The grain does not animate, and neither way of animating it worked.
             *
             * `spk` below is a slope-14 transfer, which is a hard threshold: a speckle
             * is fully on or fully off, and it carries the picture at slope 2, so it
             * is BRIGHT. Any change to the noise field pops speckles rather than
             * fading them. Stepping eight seeds across 0.63s popped 3.7% of the frame
             * at once, 12.7 times a second. Sweeping baseFrequency instead ZOOMS the
             * field, so the speckles pop on every frame — smoother by the numbers
             * (a steady 2.9% per 30 ms against 3.7/0/0) and far worse to look at,
             * which is what comes of judging a filter by a measurement instead of
             * rendering it.
             *
             * A static field cannot pop. Film grain re-rolls every frame and gets
             * away with it because it is low contrast at 24 fps; this is neither. */
            `<feTurbulence type="fractalNoise" baseFrequency="${fx(freqT / 1000, 3)}" numOctaves="2" seed="1" stitchTiles="stitch" result="n"/>` +
            `<feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.34 0.33 0.33 0 0" result="na"/>` +
            `<feComponentTransfer in="na" result="spk"><feFuncA type="linear" slope="14" intercept="${fx(aIntH / 100, 2)}">` +
            `<animate attributeName="intercept" values="${fx(aIntH / 100, 2)};${fx(aIntLo / 100, 2)};${fx(aIntH / 100, 2)}" dur="1.7s" calcMode="linear" repeatCount="indefinite"/>` +
            `</feFuncA></feComponentTransfer>` +
            `<feComponentTransfer in="SourceGraphic" result="boosted">` +
            `<feFuncR type="linear" slope="2" intercept="0.13"/><feFuncG type="linear" slope="2" intercept="0.13"/>` +
            `<feFuncB type="linear" slope="2" intercept="0.13"/></feComponentTransfer>` +
            `<feComposite in="boosted" in2="spk" operator="in"/></filter>`;
        const overlay = `\n  <g data-l="noiseMask" mask="url(#nmMask)">` +
            `<rect x="0" y="0" width="${ix(sw)}" height="${ix(sh)}" fill="#08080c" opacity="${fx(darkOp)}"/>` +
            /* srcFull, not src: the grain is coloured FROM the picture, and this
                 paints last — over everything beneath, including Block Corrupt, Data Mosh and Halftone. Reading
                 the lean gate meant it laid a grainy copy of the plain picture over all
                 of them, which read as the image being restored rather than corrupted
                 further. */
            `<use href="${srcFull}" filter="url(#nmGrain)"/></g>`;
        return { defs, overlay };
    },
};
/* The real 640x480 stop screen, scaled to the frame. */
const BSOD = "#0000aa";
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
const blueScreen = {
    key: "blueScreen",
    order: 6,
    crtAware: true,
    samplesTreated: true,
    emit(ctx) {
        const { sw, sh, crtOn } = ctx;
        const targetDark = ctx.s("blueScreen", "target", "dark") !== "bright";
        const showText = ctx.s("blueScreen", "text", "classic") !== "off";
        /* A much tighter cut than Noise Mask: this is a hard fill, not a dissolve,
           so a soft edge would read as a gradient rather than a screen. */
        const { slope, intercept } = luminanceCut(ctx.n("blueScreen", "threshold", 40), targetDark, 0.012);
        const defs = `<filter id="bsShape" color-interpolation-filters="sRGB">` +
            `<feColorMatrix type="matrix" values="0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0 0 0 0 1"/>` +
            `<feComponentTransfer>` +
            `<feFuncR type="linear" slope="${fx(slope, 3)}" intercept="${fx(intercept, 3)}"/>` +
            `<feFuncG type="linear" slope="${fx(slope, 3)}" intercept="${fx(intercept, 3)}"/>` +
            `<feFuncB type="linear" slope="${fx(slope, 3)}" intercept="${fx(intercept, 3)}"/>` +
            `</feComponentTransfer></filter>` +
            `<mask id="bsMask" maskContentUnits="userSpaceOnUse"><use href="${ctx.src}" filter="url(#bsShape)"/></mask>`;
        let inner = `<rect x="0" y="0" width="${ix(sw)}" height="${ix(sh)}" fill="${BSOD}"/>`;
        if (showText) {
            const fs = Math.max(6, sw * 0.0245); // 12px type on a 640-wide screen
            const lh = fs * 1.95;
            const x0 = sw * 0.062;
            let y = sh * 0.315;
            const boxW = fs * 6.4, boxH = fs * 1.5;
            const boxX = sw / 2 - boxW / 2, boxY = y - fs * 2.9;
            let txt = `<g font-family="monospace" font-size="${fx(fs, 1)}" fill="#ffffff" xml:space="preserve">`;
            txt += `<rect x="${fx(boxX, 1)}" y="${fx(boxY, 1)}" width="${fx(boxW, 1)}" height="${fx(boxH, 1)}" fill="#aaaaaa"/>`;
            txt += `<text x="${fx(sw / 2, 1)}" y="${fx(boxY + boxH * 0.75, 1)}" fill="${BSOD}" text-anchor="middle">Windows</text>`;
            for (const line of BSOD_LINES) {
                if (line)
                    txt += `<text x="${fx(x0, 1)}" y="${fx(y, 1)}">${esc(line)}</text>`;
                y += line ? lh : lh * 0.55;
            }
            /* The prompt, with the cursor blinking the way it did. */
            txt += `<text x="${fx(sw / 2, 1)}" y="${fx(y + lh * 0.8, 1)}" text-anchor="middle">Press any key to continue ` +
                `<tspan>_<animate attributeName="opacity" values="1;1;0;0" keyTimes="0;0.5;0.5;1" dur="1.06s" repeatCount="indefinite"/></tspan></text>`;
            txt += `</g>`;
            inner += txt;
        }
        const markup = `\n  <g data-l="blueScreen" mask="url(#bsMask)">${inner}</g>`;
        return crtOn ? { defs, crtInner: markup } : { defs, overlay: markup };
    },
};
export default [noiseMask, blueScreen];
//# sourceMappingURL=mask.js.map