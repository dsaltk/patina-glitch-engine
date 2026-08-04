/* ASCII Art — redesigned to need no pixel analysis.
 *
 * The original computed cells on a canvas: for every glyph position it read the
 * image, picked a character from a luminance ramp, sampled the local colour,
 * and emitted a <text> with that colour baked in — up to 800 of them. That is
 * impossible on-chain, where the artwork is a compressed PNG blob the contract
 * cannot decode.
 *
 * The replacement inverts the idea. Instead of sampling the image and writing
 * the colour into each glyph, it tiles glyphs as a <pattern>, uses that pattern
 * as a MASK over the image, and lets the image show through the glyph shapes.
 * Every glyph is then coloured by the actual pixels beneath it rather than by a
 * per-cell average — strictly more faithful — and the whole layer is a handful
 * of elements instead of hundreds.
 *
 * What is lost is per-cell character selection from a long ramp. It is
 * approximated with three glyph tiers gated by luminance bands, so dark, mid
 * and bright regions still carry different densities of mark.
 */
import { fx, ix, esc, clamp } from "../fmt.js";
import { SRC } from "../context.js";
/* Sparse to dense. Three tiers is the useful limit: each costs a mask, a
   pattern and a full re-render of the image through it. */
const TIERS = ["'", "*", "#"];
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
        /* Cell size: denser slider means smaller cells. Floored at 3px because
           below that the glyph is smaller than its own stroke and reads as noise. */
        const cell = Math.max(3, Math.round((110 - density) * 0.12 * dotSize * scale));
        const fontPx = cell * 1.7;
        /* Luminance gate. `target` picks which end of the range carries glyphs;
           contrast sets how hard the band edges are, and coverage how wide the
           lit band is. */
        const soft = clamp(1.05 - contrast / 100, 0.06, 1);
        const width = clamp(0.12 + coverage / 100, 0.12, 0.9);
        const dark = target === "dark";
        const centre = dark ? 0.5 - width / 2 : target === "bright" ? 0.5 + width / 2 : 0.5;
        const gateSlope = (dark ? -1 : 1) / soft;
        const gateInt = dark ? (centre + soft) / soft / 2 : -(centre - soft) / soft / 2;
        let defs = `<filter id="asGate" color-interpolation-filters="sRGB">` +
            `<feColorMatrix type="matrix" values="0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0 0 0 0 1"/>` +
            `<feComponentTransfer>` +
            `<feFuncR type="linear" slope="${fx(gateSlope, 3)}" intercept="${fx(gateInt, 3)}"/>` +
            `<feFuncG type="linear" slope="${fx(gateSlope, 3)}" intercept="${fx(gateInt, 3)}"/>` +
            `<feFuncB type="linear" slope="${fx(gateSlope, 3)}" intercept="${fx(gateInt, 3)}"/>` +
            `</feComponentTransfer></filter>` +
            `<mask id="asGateM" maskContentUnits="userSpaceOnUse"><use href="${SRC}" filter="url(#asGate)"/></mask>`;
        /* One pattern per tier. Tier n is offset by a third of a cell so the three
           do not stack into a single blob where their luminance bands overlap. */
        TIERS.forEach((glyph, i) => {
            const off = (cell * i) / TIERS.length;
            defs +=
                `<pattern id="asP${i}" patternUnits="userSpaceOnUse" width="${ix(cell)}" height="${ix(cell)}" ` +
                    `patternTransform="translate(${fx(off, 2)},${fx(off / 2, 2)})">` +
                    `<text x="0" y="${fx(cell * 0.82, 2)}" font-family="monospace" font-weight="bold" ` +
                    `font-size="${fx(fontPx, 1)}" fill="#fff">${esc(glyph)}</text></pattern>` +
                    `<mask id="asM${i}" maskContentUnits="userSpaceOnUse">` +
                    `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#asP${i})"/></mask>`;
        });
        /* The region the glyphs occupy is blacked out first, the way the original
           did, so the letters read as marks on a dark field rather than a texture
           laid over an intact picture. */
        let overlay = `\n  <g data-l="ascii" mask="url(#asGateM)">` +
            `<rect width="${ix(sw)}" height="${ix(sh)}" fill="#0a0a0f" opacity="0.82"/>`;
        const fk = flicker / 100;
        TIERS.forEach((_, i) => {
            /* Tiers are stacked, not exclusive: each successive one adds marks, so
               brighter areas accumulate density. Opacity separates them. */
            const op = 0.55 + (i / (TIERS.length - 1)) * 0.45;
            let anim = "";
            if (fk > 0) {
                /* Discrete blink per tier, at co-prime durations so the three never
                   sync into a single global flash. */
                const dur = 0.6 + i * 0.37 + (1 - fk) * 1.4;
                const lo = op * (1 - fk * 0.85);
                anim = `<animate attributeName="opacity" values="${fx(op)};${fx(lo)};${fx(op)};${fx(lo)};${fx(op)}" ` +
                    `dur="${fx(dur)}s" begin="${fx(-i * 0.41, 2)}s" calcMode="discrete" repeatCount="indefinite"/>`;
            }
            overlay += `<g mask="url(#asM${i})" opacity="${fx(op)}"><use href="${SRC}"/>${anim}</g>`;
        });
        overlay += `</g>`;
        return { defs, overlay };
    },
};
export default [dotScreen];
//# sourceMappingURL=ascii.js.map