/* Pixelate — redesigned to need no pixel analysis.
 *
 * The original ranked image regions by detail variance on a canvas, then
 * emitted one <rect> per block with its sampled RGB baked in and an animated
 * fill cycling brightness variants. Both halves are impossible on-chain: the
 * contract cannot read the PNG to sample colours, and thousands of animated
 * rects would blow the tokenURI size budget.
 *
 * The replacement uses the renderer instead of arithmetic. A second copy of the
 * image is drawn into a small viewport and scaled back up with
 * `image-rendering: pixelated`, so the browser does the downsampling and the
 * blocks are exactly the image's own colours — no sampling, no baked values.
 * Clip bands restrict it to the chosen zone.
 */
import { fx, ix } from "../fmt.js";
import { lehmer } from "../build.js";
import { SRC } from "../context.js";
const pixelate = {
    key: "pixelate",
    order: 12,
    emit(ctx) {
        const { sw, sh, scale } = ctx;
        const coverage = ctx.n("pixelate", "coverage", 35);
        const threshold = ctx.n("pixelate", "threshold", 28);
        const zone = ctx.s("pixelate", "zone", "anywhere");
        const seed = ctx.n("pixelate", "seed", 7) || 7;
        const rand = lehmer(seed * 733 + 11);
        /* Block size. Threshold used to select which regions were "detailed
           enough" to pixelate; with no analysis available it maps to block
           coarseness instead, which is the visible consequence it had anyway. */
        const block = Math.max(3, Math.round((4 + threshold * 0.55) * scale));
        const smallW = Math.max(1, Math.round(sw / block));
        const smallH = Math.max(1, Math.round(sh / block));
        /* The downscaled copy. preserveAspectRatio="none" plus a viewBox covering
           the full frame means the nested <svg> resamples to smallW x smallH, and
           image-rendering:pixelated blows it back up with hard block edges. */
        const defs = `<pattern id="pxSrc" patternUnits="userSpaceOnUse" width="${ix(sw)}" height="${ix(sh)}">` +
            `<svg width="${ix(smallW)}" height="${ix(smallH)}" viewBox="0 0 ${ix(sw)} ${ix(sh)}" preserveAspectRatio="none">` +
            `<use href="${SRC}"/></svg>` +
            `</pattern>`;
        /* Bands, not scattered blocks: the zone dropdown always described edges,
           sides or top-and-bottom, so bands reproduce it directly and cost three
           rects instead of a few thousand. */
        const bands = [];
        const frac = 0.1 + (coverage / 100) * 0.5;
        const bw = Math.round(sw * frac);
        const bh = Math.round(sh * frac);
        if (zone === "sides" || zone === "edges") {
            bands.push([0, 0, bw, sh]);
            bands.push([sw - bw, 0, bw, sh]);
        }
        if (zone === "topBottom" || zone === "edges") {
            bands.push([0, 0, sw, bh]);
            bands.push([0, sh - bh, sw, bh]);
        }
        if (zone === "anywhere" || bands.length === 0) {
            /* Seeded slabs, so "anywhere" still varies per token rather than always
               landing in the same place. */
            const n = Math.max(1, Math.round(1 + (coverage / 100) * 3));
            for (let i = 0; i < n; i++) {
                const horiz = rand() < 0.6;
                const t = Math.round((0.08 + rand() * 0.3) * (horiz ? sh : sw));
                const p = Math.round(rand() * ((horiz ? sh : sw) - t));
                bands.push(horiz ? [0, p, sw, t] : [p, 0, t, sh]);
            }
        }
        let clips = "";
        let overlay = `\n  <g data-l="pixelate" style="image-rendering:pixelated">`;
        bands.forEach(([x, y, w, h], i) => {
            const id = ctx.id("z", i);
            clips += `<clipPath id="${id}"><rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}"/></clipPath>`;
            overlay += `<g clip-path="url(#${id})"><rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#pxSrc)"/></g>`;
        });
        overlay += `</g>`;
        return { defs: defs + clips, overlay };
    },
};
export default [pixelate];
//# sourceMappingURL=pixelate.js.map