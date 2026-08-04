/* ASCII Art — glyphs coloured by the image beneath them.
 *
 * The original computed cells on a canvas: for every glyph position it read the
 * image, picked a character from a luminance ramp, sampled the local colour, and
 * emitted a <text> with that colour baked in — up to 800 of them. That is
 * impossible on-chain, where the artwork is a compressed PNG the contract cannot
 * decode.
 *
 * The replacement inverts it: tile glyphs as a <pattern>, use that pattern as a
 * MASK over the image, and let the picture show through the letterforms. Each
 * glyph is then coloured by the actual pixels beneath it rather than a per-cell
 * average, and the field costs a handful of elements instead of hundreds.
 *
 * The first version of this was slow and wrong in three ways, all traceable to
 * one decision — three luminance tiers, each re-rendering the whole image
 * through its own mask:
 *
 *   - Three full-frame masked image renders plus a filtered gate mask meant
 *     four expensive passes per frame, which made the canvas lag.
 *   - The ramp was ' * # — barely a ramp, and nothing like the density range
 *     the canvas version got from a 70-character scale.
 *   - Flicker animated each tier's opacity as a whole, so every glyph in a tier
 *     blinked in unison. It read as the layer strobing, not as letters
 *     twinkling.
 *
 * Now: ONE pattern carrying a spread of glyph weights, ONE masked render, and
 * flicker as a small set of individually-phased glyphs on top. That is cheap,
 * and randomly-timed twinkle is what the effect actually wanted.
 */
import { fx, ix, esc, clamp } from "../fmt.js";
import { lehmer } from "../build.js";
import { SRC, BACKDROP } from "../context.js";
/* A real density ramp, sparse to dense. Four glyphs tile into one pattern cell
   so the field carries varied weight without costing extra render passes —
   which is what the per-cell ramp bought, at a fraction of the price. */
const RAMP = [".", ":", "*", "#", "%", "@", "+", "="];
/** How many individually-flickering glyphs ride on top. Bounded: these are the
 *  only per-element cost in the layer, and the twinkle reads at surprisingly
 *  low counts. */
const TWINKLE_MAX = 64;
const dotScreen = {
    key: "dotScreen",
    order: 11,
    emit(ctx) {
        const { sw, sh, scale } = ctx;
        const density = ctx.n("dotScreen", "density", 60);
        const dotSize = ctx.n("dotScreen", "dotSize", 2);
        const contrast = ctx.n("dotScreen", "contrast", 40);
        const coverage = ctx.n("dotScreen", "coverage", 20);
        const flicker = ctx.n("dotScreen", "flicker", 50);
        const target = ctx.s("dotScreen", "target", "color");
        const seed = ctx.n("dotScreen", "seed", 7) || 7;
        const rand = lehmer(seed * 911 + 17);
        /* Cell size: denser slider means smaller cells. Floored at 4px because
           below that a glyph is smaller than its own stroke and reads as noise. */
        const cell = Math.max(4, Math.round((110 - density) * 0.14 * dotSize * scale));
        const fontPx = cell * 1.25;
        /* Luminance gate — a BAND, not a ramp.
         *
         * A linear transfer was saturating to 1 across nearly the whole luminance
         * range, so glyphs covered every pixel of the frame and the layer read as
         * a full-screen replacement rather than an effect applied to part of the
         * picture. The canvas original only placed glyphs where pixels matched a
         * dominant colour, so partial, image-following coverage is the behaviour to
         * reproduce.
         *
         * A discrete table gives that directly: 1 inside the band, 0 outside, with
         * a soft shoulder. `target` places the band, `coverage` sets its width and
         * `contrast` how hard its edges are. */
        const dark = target === "dark";
        const centre = dark ? 0.24 : target === "bright" ? 0.78 : 0.5;
        const width = clamp(0.14 + (coverage / 100) * 0.5, 0.14, 0.64);
        const edge = clamp(1 - contrast / 100, 0.05, 0.9);
        const STEPS = 16;
        const band = [];
        for (let i = 0; i < STEPS; i++) {
            const l = i / (STEPS - 1);
            const d = Math.abs(l - centre);
            const inner = width / 2;
            const outer = inner + edge * 0.35;
            band.push(d <= inner ? 1 : d >= outer ? 0 : 1 - (d - inner) / (outer - inner));
        }
        const bandTable = band.map((v) => fx(v, 2)).join(" ");
        /* A 2x2 arrangement inside one cell, so the tile carries four glyph weights
           and the field varies the way a ramp would. */
        const quad = cell / 2;
        const pick = () => RAMP[Math.floor(rand() * RAMP.length)];
        let glyphs = "";
        for (let gy = 0; gy < 2; gy++) {
            for (let gx = 0; gx < 2; gx++) {
                glyphs += `<text x="${fx(gx * quad, 2)}" y="${fx(gy * quad + quad * 0.82, 2)}" ` +
                    `font-family="monospace" font-weight="bold" font-size="${fx(fontPx * 0.5, 1)}" ` +
                    `fill="#fff">${esc(pick())}</text>`;
            }
        }
        const defs = `<filter id="asGate" color-interpolation-filters="sRGB">` +
            `<feColorMatrix type="matrix" values="0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0 0 0 0 1"/>` +
            `<feComponentTransfer>` +
            `<feFuncR type="table" tableValues="${bandTable}"/>` +
            `<feFuncG type="table" tableValues="${bandTable}"/>` +
            `<feFuncB type="table" tableValues="${bandTable}"/>` +
            `</feComponentTransfer></filter>` +
            `<mask id="asGateM" maskContentUnits="userSpaceOnUse"><use href="${SRC}" filter="url(#asGate)"/></mask>` +
            `<pattern id="asP" patternUnits="userSpaceOnUse" width="${ix(cell)}" height="${ix(cell)}">${glyphs}</pattern>` +
            `<mask id="asM" maskContentUnits="userSpaceOnUse">` +
            `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#asP)"/></mask>`;
        /* The gated region is knocked back so the letters read as marks on a dark
           field, then the image shows through the glyph mask — one masked render,
           where three were costing four passes a frame. */
        let overlay = `\n  <g data-l="ascii" mask="url(#asGateM)">` +
            `<rect width="${ix(sw)}" height="${ix(sh)}" fill="${BACKDROP}" opacity="0.66"/>` +
            `<g mask="url(#asM)"><use href="${SRC}"/></g>`;
        /* Twinkle. Individual glyphs, each with its own duration and a negative
           begin, so they are already mid-cycle at load and never blink together.
           Pattern glyphs cannot animate independently — they are one element — so
           the flickerers are separate, and deliberately few. */
        const fk = flicker / 100;
        if (fk > 0) {
            const cols = Math.max(1, Math.floor(sw / cell));
            const rows = Math.max(1, Math.floor(sh / cell));
            const count = Math.min(TWINKLE_MAX, Math.round(cols * rows * fk * 0.05));
            let tw = `<g font-family="monospace" font-weight="bold" font-size="${fx(fontPx * 0.5, 1)}" fill="#e8f4ff">`;
            for (let i = 0; i < count; i++) {
                const x = Math.floor(rand() * cols) * cell;
                const y = Math.floor(rand() * rows) * cell;
                const dur = 0.45 + rand() * 2.2;
                const begin = -rand() * dur;
                tw += `<text x="${ix(x)}" y="${fx(y + cell * 0.82, 2)}" opacity="0">${esc(RAMP[Math.floor(rand() * RAMP.length)])}` +
                    `<animate attributeName="opacity" values="0;1;0;1;0" keyTimes="0;0.18;0.4;0.62;1" ` +
                    `dur="${fx(dur, 2)}s" begin="${fx(begin, 2)}s" repeatCount="indefinite"/></text>`;
            }
            tw += `</g>`;
            overlay += tw;
        }
        overlay += `</g>`;
        return { defs, overlay };
    },
};
export default [dotScreen];
//# sourceMappingURL=ascii.js.map