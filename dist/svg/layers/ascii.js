/* ASCII Art — glyphs coloured by the image beneath them.
 *
 * The canvas original read the picture: it averaged each cell, picked a
 * character from a 70-step luminance ramp, sampled the cell's colour and baked
 * it into a <text>. None of that can exist on-chain, where the artwork is a
 * compressed PNG the contract cannot decode.
 *
 * Every step of it has a filter-graph equivalent, and this is the mapping:
 *
 *   average a cell        -> tile glyphs as a <pattern> and mask the IMAGE
 *                            through them, so each glyph carries the real
 *                            pixels beneath it instead of one averaged colour
 *   luminance -> glyph    -> three luminance bands, each tiling its own
 *                            pattern drawn from its own window of the ramp
 *   dominant-colour match -> roll a hue from the seed, swing it to red with
 *                            hueRotate, and threshold the redness
 *   neon colour push      -> feColorMatrix saturate + a gamma transfer
 *
 * Two decisions in here look like regressions and are not:
 *
 * ONE PATTERN PER BAND, NOT ONE RENDER PER BAND. An earlier version had three
 * luminance tiers, each re-rendering the whole image through its own mask —
 * four full-frame image passes, which made the authoring tool lag. The bands
 * are back because brightness has to bias the glyph, but they now live inside
 * a single mask, and inside ONE gate: the three band gates are the three
 * colour channels of a single filtered copy of the picture, and each band's
 * glyph tile is multiplied into its own channel (see asG below). The picture
 * is composited once, and gated twice — region and bands — where it used to
 * be gated four times.
 *
 * BIG TILES, NOT FOUR GLYPHS. The previous pattern was a 2x2 arrangement of
 * four glyphs repeating every cell, which read as wallpaper rather than text —
 * the single most visible thing wrong with it. Independently rolled glyphs over
 * a large prime-sized tile cost nothing at render time, because the renderer
 * rasterises the tile once however often it is repeated.
 */
import { fx, fxDiv, ix, escAttr } from "../fmt.js";
import { lehmer } from "../build.js";
import { SRC, BACKDROP } from "../context.js";
/* The density ramp, densest to sparsest. Index 0 ($) lays down the most ink,
   index 68 (.) the least — so a BRIGHT cell takes a low index. The glyphs are
   light on a dark field, so more ink means more light; reading it the other way
   round inverts the picture.

   The canonical form of this ramp is 70 characters ending in a space. The space
   is dropped here: an empty cell is already what Density's thinning produces,
   and carrying a glyph that emits nothing would make two unrelated controls
   fight over the same visual outcome. */
export const RAMP = "$@B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,\"^`'.";
const LAST = RAMP.length - 1; // 68
/* escAttr, not esc, even though a glyph is element content: the ramp carries a
   literal double quote, and the whole output is checked by counting quote
   characters on the premise that every one of them delimits an attribute. One
   raw " in a <text> body is valid XML and still breaks that check, so it is
   escaped along with & < >. */
const glyph = (i) => escAttr(RAMP[i]);
/* Tile size in cells, per band.
 *
 * A tile repeats, and at a small enough period you can read the same string
 * twice across one picture — which is what a 12x7 tile did, and what the 2x2
 * tile before it did every 8 pixels. The period has to be pushed past the point
 * where the eye pairs two copies up.
 *
 * Three defences, because no single one is enough at a 719px artwork width:
 * every dimension is prime, so no two periods share a factor; the three bands
 * carry DIFFERENT tiles, so the field only repeats where lcm(29,31,37) cells
 * apart; and the bands interleave by luminance, so a copy of a string is
 * almost never gated the same way as the copy beside it. What survives is a
 * repeat inside a large flat region of one brightness, which is the one case
 * a tiled pattern cannot escape.
 *
 * Sized against the byte cost: ~1300 cells thinned to ~960 glyphs is ~28 KB of
 * markup, which the on-chain SVG can carry beside a ~400 KB base64 PNG. */
const TILE = [
    [29, 17],
    [31, 13],
    [37, 11],
];
/** The width the letters are measured on: the artwork's own, which is what the
 *  website draws at. The contract draws the same picture on a frame half as
 *  wide, and a cell counted in that frame's units came out twice as large
 *  against the picture (28 Dec: "the characters are too big"). So the layer is
 *  laid out on this width whatever the frame, and scaled onto it. */
const FRAME = 719;
/* How many individually-flickering glyphs ride on top.
 *
 * Measured, and re-measured whenever the layer changes. At 719x949, with the
 * rest of the layer cached:
 *
 *     cap   glyphs   frame     SVG
 *      64      60     78 ms
 *     128     121     85 ms
 *     192     182    121 ms
 *     512     512    212 ms    330 KB worst markup
 *
 * TWO ceilings, and the second is the binding one. Frame time is mild — 512
 * costs 62 ms more than 192 for nearly three times the flicker. But each
 * twinkler is 174 bytes of markup, this goes on chain inside
 * base64(json ⊃ base64(svg ⊃ base64(png))), and the size test asserts the worst
 * render stays under 400 KB. At 512 the worst is 330; 800 would leave ~20 KB of
 * headroom, which is not headroom.
 *
 * The count is ALSO capped at cells/8 below, so a small canvas is not carpeted:
 * at this size that is 745, so the slider binds first and scales the whole way
 * rather than saturating partway up.
 *
 * Why these are separate elements at all: the field itself is a tiled
 * <pattern>, and a tile is one element, so pattern glyphs cannot animate
 * independently. The twinklers are additive letters laid over it — which is
 * also why they fade to 0 rather than to a 0.05 floor. */
const TWINKLE_MAX = 512;
/** Luminance row of a colour matrix, repeated into RGB with alpha passed
 *  through. Rec.601 because the ramp was tuned against it. */
const LUMA = "0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0 0 0 0 1";
/** Redness after a hue rotation: R - (G+B)/2, the standard projection onto one
 *  hue axis. Cheaper than R - max(G,B) by four primitives and visually the
 *  same; negatives clamp to zero on their own, so an opposing hue reads as no
 *  match without a guard. */
const REDNESS = "1 -0.5 -0.5 0 0  1 -0.5 -0.5 0 0  1 -0.5 -0.5 0 0  0 0 0 0 1";
/** The spec's clamp on `t`, in permille. */
const clampT = (v) => (v < 0 ? 0 : v > 1000 ? 1000 : v);
/** A 16-entry transfer table that is 1 between `lo` and `hi` permille and 0
 *  outside. `type="table"` interpolates between entries, which gives the band a
 *  soft shoulder one sixteenth of the range wide — enough that glyph density
 *  fades across a boundary instead of stepping. */
export function bandTableValues(lo, hi) {
    const out = [];
    for (let i = 0; i < 16; i++) {
        const l = Math.floor((i * 1000) / 15);
        out.push(l >= lo && l < hi ? 1 : 0);
    }
    return out;
}
const bandTable = (lo, hi) => bandTableValues(lo, hi).join(" ");
export function planAscii(ctx) {
    const sw = Math.round(ctx.sw), sh = Math.round(ctx.sh);
    const density = ctx.n("dotScreen", "density", 60);
    const dotSize = ctx.n("dotScreen", "dotSize", 2);
    const contrast = ctx.n("dotScreen", "contrast", 40);
    const coverage = ctx.n("dotScreen", "coverage", 20);
    const flicker = ctx.n("dotScreen", "flicker", 50);
    const target = ctx.s("dotScreen", "target", "color");
    const seed = ctx.n("dotScreen", "seed", 7) || 7;
    const rand = lehmer(seed * 911 + 17);
    /* Geometry, from Letter Size alone. Density used to set the cell size here,
       which left the workbook's two controls doing one job and no control doing
       the other; Density thins the field, as presets/ranges.csv says it does.
  
       Cells are four units per Letter Size wide and 1.8x that tall, because a
       monospace glyph is taller than it is wide and square cells stretch the
       picture vertically. Floored at 3px: below that a bold glyph is narrower
       than its own stems and the field reads as noise. */
    const cellW = Math.max(3, Math.floor((dotSize * 40 + 5) / 10));
    const cellH = Math.max(5, Math.floor((cellW * 18 + 5) / 10));
    /* Monospace advance is ~0.6em, so this fills the cell width. */
    const fontPx = Math.max(4, Math.floor((cellW * 16 + 5) / 10));
    const baseY = Math.floor((cellH * 78 + 50) / 100);
    /* Thinning: 0.35 + density x 0.65 of cells survive. */
    const keep = 350 + Math.floor((density * 65) / 10);
    /* Band boundaries in permille of luminance. Contrast narrows the middle
       band, which pushes cells out to the extremes where the glyph windows are
       furthest apart — that IS what contrast means here. */
    const half = 340 - contrast * 2;
    const lo = 500 - half;
    const hi = 500 + half;
    /* Glyph window per band, as the spec's own formula:
     *
     *     t = lum^gamma * 0.5 + rand * 0.6,  index = (1 - t) * 68
     *
     * The pow is not expressible in integers, so the three bands stand in for
     * the brightness term: base is where lum^gamma * 500 lands for a bright,
     * mid and dark cell, and Contrast sets how far apart those are. The rand
     * term is rolled per cell below and is deliberately the larger of the two —
     * without it a flat region repeats one letter over and over. */
    const spread = Math.floor((contrast * 350) / 100);
    const base = [250 + spread, 250, 250 - spread];
    /* Region gate. Everything the layer paints sits inside this mask, so the
       band gates only have to carry luminance — the target term is applied
       once instead of three times. */
    let regionLo, regionHi, hue = 0;
    if (target === "dark" || target === "bright") {
        /* A luminance cut, moved by Color Range: 0.06 + range * 0.5. */
        const cut = 60 + Math.floor((coverage * 500) / 40);
        [regionLo, regionHi] = target === "dark" ? [0, cut] : [1000 - cut, 1001];
    }
    else {
        /* Colour match. The original quantised the image into a 4x4x4 cube,
           ranked the buckets by population and let Color Pick choose one — it had
           to read the picture to do that. Rolling the hue from the seed instead
           reaches the same behaviour from the other side: the glyphs still land
           on one colour family, still a different one per token, and still
           wherever that family happens to be in this particular image.
    
           hueRotate swings the picked hue onto red so a single matrix can measure
           it. Color Range is the match radius: at its top the threshold reaches
           zero and near-greys pass too, which is the greyscale fallback the
           original needed a separate code path for. */
        hue = (seed * 149) % 360;
        /* Floored, so the gate can never pass the entire frame.
         *
         * This was max(0, ...), and coverage tops out at 40: 280 - 40*7 is
         * exactly 0, which lets every redness through and turns a regional
         * treatment into a full-frame one. 5 of 192 Extreme tokens with ASCII on
         * landed there outright and another 54 sat under 60, which is
         * indistinguishable from total on most images. ASCII is meant to pick a
         * colour family out of the picture — if it selects everything it is no
         * longer selecting, and it costs the most of any layer while doing it.
         *
         * 90 keeps the greyscale-fallback behaviour the wide end is for (near-
         * greys still pass) while leaving the picture something to sit against. */
        const tau = Math.max(90, 280 - coverage * 7);
        [regionLo, regionHi] = [tau, 1001];
    }
    /* One pattern per band. Two draws per cell either way — the keep roll is
       taken even when the cell is dropped, so the stream does not depend on a
       branch. Getting that wrong is how the two implementations desynchronised
       last time. */
    const tiles = [];
    for (let b = 0; b < 3; b++) {
        const cols = TILE[b][0];
        const rows = TILE[b][1];
        const glyphs = [];
        for (let i = 0; i < cols * rows; i++) {
            const alive = Math.floor(rand() * 1000) < keep;
            const u = Math.floor(rand() * 1000);
            if (!alive) {
                glyphs.push(-1);
                continue;
            }
            /* Clamped at both ends, as the spec's clamp() is: at high Contrast the
               dark band's base goes negative, and an unclamped t indexes past the
               end of the ramp. */
            const t = clampT(base[b] + Math.floor((u * 600) / 1000));
            glyphs.push(Math.floor(((1000 - t) * LAST) / 1000));
        }
        tiles.push({ cols, rows, glyphs });
    }
    /* Twinkle. Individual glyphs, each with its own duration and a negative
       begin, so they are already mid-cycle at load and never blink together.
       Pattern glyphs cannot animate independently — the tile is one element —
       so the flickerers are separate, and deliberately few.
  
       Placed at a stride across the whole grid rather than rolled freely:
       random placement clumps, and the cap then spends its budget on a third of
       the picture. */
    const cols = Math.max(1, Math.floor(FRAME / cellW));
    const rows = Math.max(1, Math.floor((sh * FRAME) / (sw * cellH)));
    const cells = cols * rows;
    /* Off the slider, not off the cell count. Scaling by area saturated the cap
       at every flicker value above about 7, which left the whole 60-100 range
       the presets roll inside doing nothing at all. The cell count only comes
       back as a ceiling, so a small canvas is not carpeted. */
    let count = Math.floor((flicker * TWINKLE_MAX) / 100);
    if (count > cells / 8)
        count = Math.floor(cells / 8);
    const twinklers = [];
    if (count > 0) {
        const step = Math.max(1, Math.floor(cells / count));
        for (let i = 0; i < count; i++) {
            const at = (i * step + Math.floor(rand() * step)) % cells;
            const u = Math.floor(rand() * 1000);
            /* Hundredths: 0.60s - 2.20s. A spread, not a fixed value — a fixed
               duration makes the whole field pulse in unison like a heartbeat, and
               the spread is what makes it read as independent points of light. */
            const dur = 60 + Math.floor(rand() * 161);
            const begin = Math.floor(rand() * dur);
            const t = clampT(250 + Math.floor((u * 600) / 1000));
            twinklers.push({
                x: (at % cols) * cellW,
                y: Math.floor(at / cols) * cellH + baseY,
                g: Math.floor(((1000 - t) * LAST) / 1000),
                dur, begin,
            });
        }
    }
    return { cellW, cellH, fontPx, baseY, lo, hi, target, regionLo, regionHi, hue, tiles, twinklers };
}
const dotScreen = {
    key: "dotScreen",
    order: 11,
    /* Every gate here is computed from the picture, so it has to be the picture
       as displayed — see ctx.src. */
    samplesTreated: true,
    emit(ctx) {
        const { sw, sh, src, srcFull } = ctx;
        const plan = planAscii(ctx);
        const { cellW, cellH, fontPx, baseY, lo, hi, target } = plan;
        const onto = `scale(${fxDiv(Math.round(sw), FRAME, 4)})`;
        const bands = [bandTable(hi, 1001), bandTable(lo, hi), bandTable(0, lo)];
        /* Region gate. Everything the layer paints sits inside this mask, so the
           band gates below only have to carry luminance — the target term is
           applied once instead of three times. */
        let region;
        if (target === "dark" || target === "bright") {
            const t = bandTable(plan.regionLo, plan.regionHi);
            region =
                `<feColorMatrix type="matrix" values="${LUMA}"/>` +
                    `<feComponentTransfer>` +
                    `<feFuncR type="table" tableValues="${t}"/>` +
                    `<feFuncG type="table" tableValues="${t}"/>` +
                    `<feFuncB type="table" tableValues="${t}"/>` +
                    `</feComponentTransfer>`;
        }
        else {
            const hue = plan.hue;
            const t = bandTable(plan.regionLo, plan.regionHi);
            region =
                `<feColorMatrix type="hueRotate" values="${ix(-hue)}"/>` +
                    `<feColorMatrix type="matrix" values="${REDNESS}"/>` +
                    `<feComponentTransfer>` +
                    `<feFuncR type="table" tableValues="${t}"/>` +
                    `<feFuncG type="table" tableValues="${t}"/>` +
                    `<feFuncB type="table" tableValues="${t}"/>` +
                    `</feComponentTransfer>`;
        }
        /* Each band's tile is OPAQUE: white glyphs on a ground that is white in
           the other two channels and black in its own — cyan, magenta, yellow.
           Multiplied over the gate below, a tile therefore touches one channel
           and leaves the other two exactly as they were. */
        const GROUND = ["#0ff", "#f0f", "#ff0"];
        let defs = "";
        for (let b = 0; b < 3; b++) {
            const { cols, rows, glyphs: cells } = plan.tiles[b];
            /* One <text> per ROW, with an x per glyph, not one <text> per glyph.
               The glyphs land on the same pixels — an absolute x starts a new text
               chunk, so nothing is shaped across a neighbour — but a tile is 11-17
               elements instead of ~350: 30 bytes of markup a glyph became 4, the
               three tiles went from ~30 KB to ~5, and the browser lays out 41 text
               blocks where it laid out a thousand. On chain it is also the
               difference between a thousand string.concats onto a growing buffer
               and forty-one. */
            let glyphs = "";
            for (let r = 0; r < rows; r++) {
                let xs = "", row = "";
                for (let c = 0; c < cols; c++) {
                    const gi = cells[r * cols + c];
                    if (gi < 0)
                        continue;
                    xs += (row === "" ? "" : " ") + ix(c * cellW);
                    row += glyph(gi);
                }
                if (row !== "")
                    glyphs += `<text y="${ix(r * cellH + baseY)}" x="${xs}">${row}</text>`;
            }
            defs +=
                `<pattern id="asP${b}" patternUnits="userSpaceOnUse" patternTransform="${onto}" ` +
                    `width="${ix(cols * cellW)}" height="${ix(rows * cellH)}">` +
                    `<rect width="${ix(cols * cellW)}" height="${ix(rows * cellH)}" fill="${GROUND[b]}"/>` +
                    /* font-variant-ligatures: a row is now one run of text, and a visitor
                       whose monospace is a coding font would otherwise get "->" and "!="
                       drawn as single glyphs. */
                    `<g font-family="monospace" font-weight="bold" font-size="${ix(fontPx)}" fill="#fff" ` +
                    `style="font-variant-ligatures:none">` +
                    glyphs +
                    `</g></pattern>`;
        }
        defs +=
            `<filter id="asR" color-interpolation-filters="sRGB">${region}</filter>` +
                `<mask id="asRM" maskContentUnits="userSpaceOnUse">` +
                `<use href="${src}" filter="url(#asR)"/></mask>` +
                /* The three band gates, in one pass over the picture: luminance goes to
                   all three channels, then each channel takes its own band's table. Red
                   is the bright band's gate, green the middle's, blue the dark's.
          
                   This was three filters in three masks, each rendering the picture
                   again — and `src` is the TREATED picture, so each one re-ran the base
                   chain. One render now carries all three. */
                `<filter id="asG" color-interpolation-filters="sRGB">` +
                `<feColorMatrix type="matrix" values="${LUMA}"/>` +
                `<feComponentTransfer>` +
                `<feFuncR type="table" tableValues="${bands[0]}"/>` +
                `<feFuncG type="table" tableValues="${bands[1]}"/>` +
                `<feFuncB type="table" tableValues="${bands[2]}"/>` +
                `</feComponentTransfer></filter>` +
                /* R + G + B into every channel. After the multiplies each channel holds
                   gate x glyph for its own band, and a mask reads luminance — which
                   would weigh the bands 21 / 72 / 7. Summed into a grey, luminance is
                   the sum itself. The bands partition the range, so the sum never
                   passes 1 except where two shoulders overlap, and there it clamps. */
                `<filter id="asS" color-interpolation-filters="sRGB">` +
                `<feColorMatrix type="matrix" values="1 1 1 0 0  1 1 1 0 0  1 1 1 0 0  0 0 0 0 1"/></filter>` +
                /* The glyph field: gate x glyph, summed over the bands.
                 *
                 * A filter cannot be handed a second image, and a mask is one number a
                 * pixel, so three gates used to mean three masks. A BLEND is where two
                 * rendered things can meet per channel: each tile is multiplied over the
                 * gate picture, and because its ground is white outside its own channel
                 * it gates that channel alone. The filtered group is isolated, so the
                 * multiplies see the gate and nothing else. */
                `<mask id="asM" maskContentUnits="userSpaceOnUse"><g filter="url(#asS)">` +
                `<use href="${src}" filter="url(#asG)"/>` +
                `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#asP0)" style="mix-blend-mode:multiply"/>` +
                `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#asP1)" style="mix-blend-mode:multiply"/>` +
                `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#asP2)" style="mix-blend-mode:multiply"/>` +
                `</g></mask>` +
                /* The neon push, step 5 of the original: away from grey, then brighter,
                   with a floor under the dark end.
                 *
                 * The original scaled a cell's colour until its brightest channel cleared
                 * 150, so every glyph came out bright and only the hue varied — that IS
                 * the neon look. A per-pixel divide by max(R,G,B) has no filter
                 * primitive, but the same place is reachable from a gamma transfer: the
                 * offset is the floor, the exponent does the lifting, and the amplitude
                 * is held below 1 so highlights land near 230 instead of clipping to
                 * white and losing their hue.
                 *
                 * Saturate runs FIRST and overshoots at 2.2, because the gamma lift
                 * compresses channel ratios and washes colour back out. Dropping the
                 * floor was tried and is wrong: `target=dark` selects exactly the region
                 * where unlifted glyphs are invisible. */
                `<filter id="asN" color-interpolation-filters="sRGB">` +
                `<feColorMatrix type="saturate" values="2.2"/>` +
                `<feComponentTransfer>` +
                `<feFuncR type="gamma" amplitude="0.62" exponent="0.38" offset="0.3"/>` +
                `<feFuncG type="gamma" amplitude="0.62" exponent="0.38" offset="0.3"/>` +
                `<feFuncB type="gamma" amplitude="0.62" exponent="0.38" offset="0.3"/>` +
                `</feComponentTransfer></filter>`;
        /* Knocked back rather than blacked out. The original drew glyphs straight
           over the picture and relied on a dark stroke behind each letter for
           legibility; a stroke would need a second full pass over the glyph field,
           and a light veil buys the same contrast for one flat rect. */
        let overlay = `\n  <g data-l="ascii" mask="url(#asRM)">` +
            /* The veil is for the LUMINANCE targets only.
             *
             * It knocks the region back so glyphs read against it, and for
             * `target=dark` it is load-bearing — that mode selects exactly the region
             * where unlifted glyphs are invisible. But colour mode selects by HUE, so
             * the region follows a colour family wherever it falls, bright areas
             * included, and a 55% wash across all of it darkened the picture in every
             * gap between glyphs. That reads as ASCII dimming the artwork rather than
             * writing on it. In colour mode the glyphs already contrast, because the
             * family they sit on is the one the gate picked out. */
            (target === "dark" || target === "bright"
                ? `<rect width="${ix(sw)}" height="${ix(sh)}" fill="${BACKDROP}" opacity="0.55"/>`
                : "") +
            /* Promoted to its own compositing layer, so the twinkle repaints against
               a cached raster instead of re-running the gates. It matters far more
               here than it looks: with a base chain in play, `src` is the treated
               picture, so every one of those gates re-runs Slit Scan's whole filter
               graph. Measured at 719x949 with Slit Scan on, this is 181 ms a frame
               without the hint and 34 ms with it. */
            `<g mask="url(#asM)" style="will-change:transform;transform:translateZ(0)">` +
            `<use href="${srcFull}" filter="url(#asN)"/></g>`;
        if (plan.twinklers.length > 0) {
            overlay +=
                /* A halo, set ONCE on the parent and inherited by all 512 — four stroke
                 * attributes repeated per glyph would be ~35 KB of markup, and this
                 * nests inside base64 on chain.
                 *
                 * paint-order:stroke is the whole trick. SVG centres a stroke on the
                 * path by default, so half of a 16% width would eat INTO the letter and
                 * the glyphs would read fat and muddy. Drawing the stroke first and the
                 * fill over it leaves only the outer half showing. It is set twice, as
                 * an attribute and in style, because renderers differ on which they
                 * honour.
                 *
                 * The colour is the backdrop, not black: the halo reads as the letter
                 * being cut out of the background rather than as an outline drawn round
                 * it. Against a bright region it separates the glyph from the picture;
                 * against a dark one it disappears.
                 *
                 * Only the twinklers get this. The FIELD glyphs are a <pattern> used as
                 * a mask — the picture paints through them — so a stroke there would not
                 * lay down ink, it would block the mask and erode the letterform. A halo
                 * on the field would need a dilated copy of the glyph mask filled dark,
                 * which is a full-frame feMorphology on a layer already at 212 ms. */
                `<g transform="${onto}" font-family="monospace" font-weight="bold" font-size="${ix(fontPx)}" fill="#e8f4ff"` +
                    ` stroke="${BACKDROP}" stroke-opacity="0.4" stroke-width="${fx((fontPx * 16) / 100, 2)}"` +
                    ` paint-order="stroke" style="paint-order:stroke">`;
            for (const { x, y, g: gi, dur, begin } of plan.twinklers) {
                const g = glyph(gi);
                overlay +=
                    /* TWO full pulses a cycle at the quarter points, interpolated.
                     *
                     * One pulse reads as a slow fade; two makes it a twinkle. And the
                     * interpolation is the point — this is the one animation in the piece
                     * that is deliberately NOT calcMode="discrete". Pixelate and CRT
                     * Static step because they want a hard electrical snap; ASCII wants a
                     * soft breath, and stepping it turns the twinkle into a strobe.
                     *
                     * These glyphs are ADDITIVE — extra letters laid over the tiled
                     * field, not the field's own glyphs modulated — so they have to reach
                     * 0 at the ends of the cycle. A floor of 0.05, which is what you want
                     * when every glyph is its own element, would leave every twinkler
                     * permanently double-printed over the pattern glyph beneath it. */
                    `<text x="${ix(x)}" y="${ix(y)}" opacity="0">${g}` +
                        `<animate attributeName="opacity" values="0;1;0;1;0" ` +
                        `keyTimes="0;0.25;0.5;0.75;1" ` +
                        `dur="${fx(dur / 100, 2)}s" begin="-${fx(begin / 100, 2)}s" repeatCount="indefinite"/></text>`;
            }
            overlay += `</g>`;
        }
        overlay += `</g>`;
        return { defs, overlay };
    },
};
export default [dotScreen];
//# sourceMappingURL=ascii.js.map