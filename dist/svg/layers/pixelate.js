/* Pixelate — a mosaic that lands on the subject, not on a rectangle.
 *
 * The canvas original had two halves. It gridded the image into 8px cells and
 * scored each one's luma variance; it found the background by flooding inward
 * from the borders and kept whatever the flood never reached; it banded that
 * pool to the edges; it capped it by Coverage, keeping the most textured cells.
 * Then it drew one <rect> per cell with its sampled RGB baked in, each animating
 * its own fill through brightness variants on its own phase.
 *
 * Every part of the first half reads pixels, so none of it survives literally.
 * What survives is what it was FOR:
 *
 *   flood-fill the background  -> background is the flat part, and flatness is
 *   rank cells by detail          |luma - blur(luma)|, which is a filter graph.
 *                                 One gate replaces both, continuously: the
 *                                 mosaic fades in where the picture has texture
 *                                 and stays off where it does not.
 *   cap by Coverage            -> Coverage moves that gate's cut instead of
 *                                 sorting a list.
 *   band to the edges          -> pure geometry, kept as-is.
 *   sampled RGB per block      -> the renderer samples: feTile lays one dot per
 *                                 cell, the picture is kept only at the dots,
 *                                 and dilate grows each over its own cell.
 *
 * What this replaced was worse than the original in the specific way the
 * original was designed to avoid — it clipped the mosaic to random rectangular
 * slabs, which is a pixelated crop rather than pixelated objects.
 *
 * The flicker is real but bounded. Per-block animation cannot come from sampled
 * colour, so a block paints an additive swing over whatever the mosaic put
 * underneath it, which keeps the property the original cared about: the swing
 * is additive, so a near-black block still visibly moves where a percentage
 * would have left it static. The count is capped at 64 — measured on the ascii
 * layer, animated elements cost a flat ~16 ms and then grow linearly past that,
 * so the original's 2,400 is not available at any acceptable frame rate.
 */
import { fx, ix } from "../fmt.js";
import { lehmer } from "../build.js";
import { SRC, HALFTONE_KEEPOUT, FREQ_TINT } from "../context.js";
/** Rec.601 luminance into RGB, alpha passed through. */
const LUMA = "0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0 0 0 0 1";
/* Cell size at the artwork's own resolution. The original settled on 8 after
   coming down from 13. */
const CELL = 12;
/* Edge density runs very small — averaging a contour over a couple of cells
   leaves hundredths of luminance — so the gate amplifies hard before it cuts.
   Swept against the artwork: below about 20 the flat sky starts qualifying, and
   the cut has to sit above 1 to hold it out. */
export const DETAIL_GAIN = 30;
/* Flicker blocks. Far above the ascii layer's 64, because this layer can afford
   them and that one cannot: see FLICKER_LAYER below. */
const FLICKER_MAX = 200;
/* The single most valuable attribute in this file.
 *
 * An animating element invalidates whatever it overlaps, and what it overlaps
 * here is a filter chain containing a dilate and two full-frame blurs. Chromium
 * re-ran all of it every tick: 64 blocks over a 12px mosaic cost 92 ms a frame,
 * against 18 ms with the flicker switched off. Bigger cells made it worse, since
 * dilate scales with radius — 34 ms at radius 0, 52 at 1, 88 at 3, 119 at 5 —
 * so "bigger pixels" and "more flicker" were fighting each other through the
 * morphology.
 *
 * will-change promotes the mosaic to its own compositing layer, so the blocks
 * repaint against a cached raster instead of re-running the graph. Same 64
 * blocks: 92 ms -> 24 ms. It is a hint, so a renderer that ignores it draws the
 * identical picture and merely pays what it paid before. */
const FLICKER_LAYER = 'style="will-change:transform;transform:translateZ(0)"';
/* The bands the Area dropdown always described: 30% in from the sides, 18% from
   the top and bottom. */
const BAND_X = 30;
const BAND_Y = 18;
/* One cell of a displacement map that sends every pixel of the cell to the
 * middle of the cell's 2 x 2 dot, tiled over the frame.
 *
 * Why it exists: "grow one sample over its cell" used to be a dilate, and a
 * dilate is the one primitive here whose cost a software rasteriser cannot
 * hide — measured at 1213 x 1600 device px it is ~480 ms at radius 5 and
 * still ~160 ms at radius 1, where every other primitive in this file is
 * 10-50 ms. One frame of this layer ran three of them. A displacement map
 * does the same job as a lookup: each pixel of the cell reads the picture at
 * the cell's sample point, one tap instead of a window.
 *
 * The map is authored, not derived (the rule Byte Bend and Slit Scan follow):
 * `block` flat feFlood slabs per axis, red carrying the x shift and green the
 * y shift, merged, and tiled with the SAME subregion the dot grid tiles with,
 * so the two grids snap to device pixels identically. Slab i covers [i, i+1)
 * and has to land on [dot + 0.5, dot + 1.5), the unit square in the middle of
 * the dot [dot, dot + 2): a shift of dot + 0.5 - i. feDisplacementMap moves a
 * pixel by scale * (v/255 - 0.5), and 127.5 is not a channel value, so the
 * half is put to work: with scale = 255 / c and c odd,
 *
 *     v = (255 + c * (2*dot + 1 - 2*i)) / 2
 *
 * is always a whole number, the shift is exact, and nothing rounds. c is the
 * largest odd divisor of 255 that keeps every slab inside 0..255, so `scale`
 * is an integer too: 17 -> 15 for the 12-unit cell the contract always has
 * (v = 221 - 17*i, i.e. 221, 204, ... 34). Integers only — Solidity reaches
 * the same string. */
function cellMap(block, dot, id) {
    const reach = Math.max(2 * dot + 1, 2 * block - 2 * dot - 3);
    let c = 1;
    for (const d of [3, 5, 15, 17])
        if (d * reach <= 255)
            c = d;
    let fx_ = "", fy_ = "", mx = "", my = "";
    for (let i = 0; i < block; i++) {
        /* Clamped for cells past ~128 units, which no caller has: the far slabs
           would then stop short of the dot instead of overflowing the channel. */
        const v = Math.min(255, Math.max(0, (255 + c * (2 * dot + 1 - 2 * i)) / 2));
        fx_ += `<feFlood x="${ix(i)}" y="0" width="1" height="${ix(block)}" flood-color="rgb(${ix(v)},0,0)" result="${id}x${ix(i)}"/>`;
        fy_ += `<feFlood x="0" y="${ix(i)}" width="${ix(block)}" height="1" flood-color="rgb(0,${ix(v)},0)" result="${id}y${ix(i)}"/>`;
        mx += `<feMergeNode in="${id}x${ix(i)}"/>`;
        my += `<feMergeNode in="${id}y${ix(i)}"/>`;
    }
    return {
        scale: 255 / c,
        prims: fx_ + `<feMerge result="${id}X">${mx}</feMerge>` +
            fy_ + `<feMerge result="${id}Y">${my}</feMerge>` +
            /* lighten is a per-channel max: (v,0,0) with (0,v,0) is (v,v,0), exactly.
               The subregion is the cell, and it is what feTile repeats. */
            `<feBlend in="${id}X" in2="${id}Y" mode="lighten" x="0" y="0" ` +
            `width="${ix(block)}" height="${ix(block)}" result="${id}C"/>` +
            `<feTile in="${id}C" result="${id}"/>`,
    };
}
export function planPixelate(ctx) {
    const { sw, sh, scale } = ctx;
    const coverage = ctx.n("pixelate", "coverage", 35);
    const threshold = ctx.n("pixelate", "threshold", 28);
    const zone = ctx.s("pixelate", "zone", "anywhere");
    const seed = ctx.n("pixelate", "seed", 7) || 7;
    const rand = lehmer(seed * 733 + 11);
    /* Tinted to whatever Frequency Mod picked.
     *
     * A mosaic in the picture's own colours sitting on a frame Frequency Mod
     * has rebuilt in cyan reads as two unrelated effects stacked, which is what
     * it looked like. Luminance times the tint is a duotone: the blocks keep
     * every tonal step the picture had and land in one colour family, which is
     * "tones of cyan" exactly.
     *
     * Only when Frequency Mod is actually on AND picked a colour — its `image`
     * option keeps the picture's own colours, so there is nothing to match and
     * the mosaic stays untinted. Integer slopes out of 255, so Solidity reaches
     * the same string. */
    const fm = ctx.effects.freqMod;
    const fmTint = fm?.enabled ? FREQ_TINT[String(fm.params.color ?? "cyan")] ?? null : null;
    /* Thousandths, FLOORED — Solidity divides integers and truncates, and
       `fx` rounds. 57/255 is 0.2235, which rounds to 0.224 here and
       truncates to 0.223 there: the two implementations would tint green
       and blue differently, and nothing would catch it because the
       differential test compares parameters and draw counts, not markup. */
    const tint = fmTint
        ? fmTint.map((c) => Math.floor((c * 1000) / 255))
        : null;
    const block = Math.max(4, Math.floor((CELL * scale * 10 + 5) / 10));
    /* A 2px dot in the middle of each cell, grown until it fills it. */
    const dot = Math.floor((block - 2) / 2);
    const grow = Math.floor((block - 2) / 2);
    /* Threshold sets the RADIUS the detail is measured over, which is what
       "how tolerant the flood is" amounts to without a flood: a wide radius
       folds fine texture into the background, a tight one calls it detail.
       Carried in tenths of a pixel, so the slider has somewhere to go at the
       low end — 1.0px at 5, 4.3px at the default 28, 8.2px at 60. */
    const radius = Math.max(10, Math.floor(10 + (threshold * 12) / 10));
    /* How far the edge signal is smeared before it is cut: two cells, so the
       unit is the same grid the original scored. */
    const spread = block * 2;
    /* Coverage moves the cut rather than capping a sorted list: low coverage
       demands a lot of local variance before a region qualifies, high coverage
       lets flatter ground in. Hundredths, because the gain puts the interesting
       range above 1. */
    const cut = Math.max(0, 300 - coverage * 5);
    const bw = Math.floor((sw * BAND_X) / 100);
    const bh = Math.floor((sh * BAND_Y) / 100);
    /* Blocks that snap between lighter and darker than their neighbours, each
       on its own phase. Strided across the grid rather than rolled freely:
       random placement clumps, and the budget then spends itself on one
       corner. */
    const cols = Math.max(1, Math.floor(sw / block));
    const rows = Math.max(1, Math.floor(sh / block));
    const cells = cols * rows;
    let count = Math.floor((coverage * FLICKER_MAX) / 45);
    if (count > FLICKER_MAX)
        count = FLICKER_MAX;
    if (count > cells / 8)
        count = Math.floor(cells / 8);
    const flicker = [];
    if (count > 0) {
        const step = Math.max(1, Math.floor(cells / count));
        for (let i = 0; i < count; i++) {
            const at = (i * step + Math.floor(rand() * step)) % cells;
            const dur = 16 + Math.floor(rand() * 41); // hundredths: 0.16s - 0.56s
            const begin = Math.floor(rand() * dur);
            flicker.push({ x: (at % cols) * block, y: Math.floor(at / cols) * block, dur, begin });
        }
    }
    return { tint, block, dot, grow, radius, spread, cut, zone, bw, bh, flicker };
}
const pixelate = {
    key: "pixelate",
    /* Above Liquid Glow (13) and Glow / Bloom (15): the mosaic is a redraw of
       the frame, so anything painted after it survives a treatment meant to
       cover everything. The colour layers belong underneath. */
    order: 16,
    /* Reads ctx.srcFull, so it must be re-emitted once the gate is nameable. */
    samplesTreated: true,
    emit(ctx) {
        const { sw, sh } = ctx;
        const plan = planPixelate(ctx);
        const { tint, block, dot, grow, radius, spread, cut, zone } = plan;
        const gateMap = cellMap(block, dot, "pxG");
        const tintPrims = tint
            ? `<feColorMatrix in="pxMos" type="matrix" values="${LUMA}" result="pxLum"/>` +
                `<feComponentTransfer in="pxLum">` +
                `<feFuncR type="linear" slope="${fx(tint[0] / 1000, 3)}"/>` +
                `<feFuncG type="linear" slope="${fx(tint[1] / 1000, 3)}"/>` +
                `<feFuncB type="linear" slope="${fx(tint[2] / 1000, 3)}"/>` +
                `</feComponentTransfer>`
            : "";
        const defs = 
        /* The mosaic, as a filter.
         *
         * This used to be a <pattern> holding a nested <svg> sized smallW x
         * smallH with a full-frame viewBox, on the theory that the renderer would
         * resample to that size and image-rendering:pixelated would blow it back
         * up. It does not: a nested <svg> is not a raster, so the picture was
         * simply squeezed into a thumbnail in the corner of an otherwise empty
         * tile, and Pixelate drew a small patch at the top left of the frame
         * instead of a mosaic. Forcing a real downsample needs feImage, which
         * Blink does not support for internal references.
         *
         * So: sample one dot per cell and grow it to fill the cell. feFlood makes
         * a dot, the subregion on feComposite crops it to one cell, feTile
         * repeats that across the frame, `operator="in"` keeps the picture only
         * at the dots, and dilate spreads each surviving dot over its own cell.
         * Point sampling rather than an average — which is what a nearest
         * neighbour downscale would have given anyway. */
        `<filter id="pxM" x="0" y="0" width="100%" height="100%" ` +
            `primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">` +
            `<feFlood x="${ix(dot)}" y="${ix(dot)}" width="2" height="2" flood-color="#fff" result="d1"/>` +
            `<feComposite in="d1" in2="d1" operator="over" x="0" y="0" ` +
            `width="${ix(block)}" height="${ix(block)}" result="d2"/>` +
            `<feTile in="d2" result="grid"/>` +
            `<feComposite in="SourceGraphic" in2="grid" operator="in" result="dots"/>` +
            `<feMorphology in="dots" operator="dilate" radius="${ix(grow)}"${tintPrims ? ' result="pxMos"' : ""}/>` +
            `${tintPrims}` +
            `</filter>` +
            /* Detail. Blur the luminance and take the distance back to it: flat
               regions sit on their own average and cancel, edges and texture do not.
      
               feBlend mode="difference", NOT two arithmetic composites and a lighten.
               `k2="1" k3="-1"` subtracts the alpha channel along with the colour, so
               the difference image comes out fully transparent, and a mask built from
               it passes nothing at all — the mosaic silently disappeared. difference
               gives the same magnitude in one primitive and leaves alpha alone. */
            /* x/y/width/height pinned, so this filter's tile grid starts where the
               mosaic's does. Without it the region defaults to -10%/120% of the box
               and the two grids sit half a cell apart. */
            `<filter id="pxD" x="0" y="0" width="100%" height="100%" ` +
            `primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">` +
            `<feColorMatrix type="matrix" values="${LUMA}" result="l"/>` +
            `<feGaussianBlur in="l" stdDeviation="${fx(radius / 10, 1)}" result="lb"/>` +
            `<feBlend in="l" in2="lb" mode="difference" result="e"/>` +
            /* Spread the edges into a density. Thresholding `e` directly selects
               outlines, because the difference peaks on a contour and falls back to
               zero inside a flat-coloured object — the mosaic landed on thin lines
               rather than on things. Averaging over a couple of cells turns "has an
               edge here" into "is busy around here", which is the distinction the
               flood-fill was drawing between subject and background. */
            `<feGaussianBlur in="e" stdDeviation="${fx(spread, 1)}" result="d"/>` +
            /* Flatten the density onto the mosaic's own grid before cutting it.
             *
             * The gate was cut from `d` directly, and `d` is a Gaussian — smooth
             * everywhere — so the mosaic faded in across a soft gradient and the edge
             * of the treatment was a brush stroke rather than a boundary between
             * pixels. Sampling one point per cell and growing it over that cell makes
             * the density CONSTANT within a cell, so the cut can only fall on a cell
             * boundary and the mosaic ends where a block ends.
             *
             * Same construction as the mosaic above, for the same reason, and it is
             * the rule Halftone already follows: a per-pixel gate makes the pattern
             * chase the picture's contours instead of sitting on its own grid.
             *
             * It is still the dot, but the grow is no longer a radius-`grow` dilate.
             * That dilate was two thirds of this filter's cost, paid once per
             * reference to the mask (two: the mosaic and the flicker blocks) — in
             * software at 1213 x 1600 a dilate costs ~40 ms per device pixel of
             * radius, and radius 5 is 17 of them. Now a radius-1 dilate grows the
             * dot and the cell map above copies the dot's middle unit over the
             * cell, one tap per pixel. Radius 1 does not reach the whole dot from
             * every point of that unit (from dot+0.5 the window stops at dot+1.5),
             * so it is not exactly the dot's maximum — but the density is a smooth
             * 2-cell Gaussian, the dot's samples differ by its slope over a unit,
             * and the cut below only flips cells sitting on the threshold. Measured
             * against the old gate: mean 0.18-0.29, 0.05-0.08% of values off by more
             * than 24. Without the small dilate the map samples one point and that
             * was 0.36-0.59. The MOSAIC cannot take the same shortcut: its dot holds
             * four unrelated picture samples, radius 1 stripes there, and it needs
             * radius 2 (see visual-mosaic-displace). */
            `<feFlood x="${ix(dot)}" y="${ix(dot)}" width="2" height="2" flood-color="#fff" result="d1"/>` +
            `<feComposite in="d1" in2="d1" operator="over" x="0" y="0" ` +
            `width="${ix(block)}" height="${ix(block)}" result="d2"/>` +
            `<feTile in="d2" result="grid"/>` +
            `<feComposite in="d" in2="grid" operator="in" result="dpt"/>` +
            `<feMorphology in="dpt" operator="dilate" radius="1" result="dg"/>` +
            gateMap.prims +
            `<feDisplacementMap in="dg" in2="pxG" scale="${ix(gateMap.scale)}" ` +
            `xChannelSelector="R" yChannelSelector="G" result="dfl"/>` +
            /* Steeper than the old gain now that the input is flat per cell: within a
               cell the value is constant, so a hard slope drives each cell to fully
               on or fully off instead of leaving a field of half-lit blocks. */
            `<feComponentTransfer>` +
            `<feFuncR type="linear" slope="${ix(DETAIL_GAIN)}" intercept="-${fx(cut / 100, 2)}"/>` +
            `<feFuncG type="linear" slope="${ix(DETAIL_GAIN)}" intercept="-${fx(cut / 100, 2)}"/>` +
            `<feFuncB type="linear" slope="${ix(DETAIL_GAIN)}" intercept="-${fx(cut / 100, 2)}"/>` +
            `</feComponentTransfer></filter>` +
            `<mask id="pxDM" maskContentUnits="userSpaceOnUse">` +
            `<use href="${SRC}" filter="url(#pxD)"/></mask>`;
        /* Area. Bands intersect the detail gate rather than replacing it, so a
           zoned token is pixelated where the edges and the subject overlap — the
           pool the original banded was already the detail pool. */
        /* Sides and Top & Bottom were removed (14 Dec, by request); anything
           but Edges is Anywhere, so an old saved setting naming one of them
           draws unbanded rather than breaking. */
        let clips = "";
        let zoneAttr = "";
        if (zone === "edges") {
            const { bw, bh } = plan;
            const rects = `<rect width="${ix(bw)}" height="${ix(sh)}"/>` +
                `<rect x="${ix(sw - bw)}" width="${ix(bw)}" height="${ix(sh)}"/>` +
                `<rect width="${ix(sw)}" height="${ix(bh)}"/>` +
                `<rect y="${ix(sh - bh)}" width="${ix(sw)}" height="${ix(bh)}"/>`;
            clips = `<clipPath id="pxZ">${rects}</clipPath>`;
            zoneAttr = ` clip-path="url(#pxZ)"`;
        }
        /* Stay off Halftone's screened patches.
           Halftone inks the picture in place and leaves the gaps, which is why it
           survives being composited under later layers. Pixelate does not
           composite — it REDRAWS its region — so wherever the two met the screen
           was simply erased. Halftone publishes the union of its patches as a
           keep-out mask; honouring it costs one attribute and nothing when
           Halftone is off. */
        const keepOut = ctx.effects.halftoneRegions?.enabled
            ? ` mask="url(${HALFTONE_KEEPOUT})"` : "";
        let overlay = `\n  <g data-l="pixelate" style="image-rendering:pixelated"${zoneAttr}${keepOut}>` +
            `<g mask="url(#pxDM)" ${FLICKER_LAYER}><use href="${ctx.srcFull}" filter="url(#pxM)"/></g>`;
        /* Blocks that snap between lighter and darker than their neighbours, each
           on its own phase, inside the same gate as the mosaic so they never fire
           over untouched picture. calcMode="discrete" is what makes them snap
           instead of breathe — the original was explicit about that. */
        if (plan.flicker.length > 0) {
            /* The flicker cells get their own compositing layer too — without it
               their fill snaps invalidate the shared document layer, and everything
               on it repaints at flicker rate. Same trick as the mosaic above. */
            overlay += `<g mask="url(#pxDM)" ${FLICKER_LAYER}>`;
            for (const { x, y, dur, begin } of plan.flicker) {
                overlay +=
                    `<rect x="${ix(x)}" y="${ix(y)}" width="${ix(block)}" height="${ix(block)}" ` +
                        `fill="#fff" opacity="0.3" shape-rendering="crispEdges">` +
                        `<animate attributeName="fill" values="#fff;#000;#fff;#000" calcMode="discrete" ` +
                        `dur="${fx(dur / 100, 2)}s" begin="-${fx(begin / 100, 2)}s" repeatCount="indefinite"/>` +
                        `</rect>`;
            }
            overlay += `</g>`;
        }
        overlay += `</g>`;
        return { defs: defs + clips, overlay };
    },
};
export default [pixelate];
//# sourceMappingURL=pixelate.js.map