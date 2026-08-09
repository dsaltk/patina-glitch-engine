/* The effects that used to be raster passes, reimplemented as SVG filters.
 *
 * These 13 lived in the worker, mutating a Uint8ClampedArray. That cannot exist
 * on-chain, so each is expressed here as a filter graph the renderer evaluates
 * at display time instead — you ship the recipe, the browser does the pixels.
 *
 * Fidelity varies, and the comment on each says which it is:
 *
 *   exact         the filter genuinely does what the loop did
 *   approximate   same visual mechanism, different arithmetic
 *   reinterpreted no filter equivalent exists; a related look stands in
 *
 * Layers contributing `baseFilter` chain implicitly — no `in` attribute — so
 * they compose in registry order over the picture itself.
 */
import { fx, ix, clamp, rgb } from "../fmt.js";
import { lehmer } from "../build.js";
import { SRC, BACKDROP, CHAIN_IN, CHAIN_OUT, MIRROR_PIC, MIRROR_PIC_LITE, } from "../context.js";
/* ── exact ───────────────────────────────────────────────────────────────── */
/* Displacement Map — the picture is its own distortion map.
 *
 * feDisplacementMap is defined as
 *
 *     P'(x,y) <- P( x + scale * (XC - 0.5), y + scale * (YC - 0.5) )
 *
 * which is the worker's arithmetic exactly, so `scale` IS Intensity with no
 * conversion, and mid-grey displaces nothing. Red drives horizontal and green
 * vertical, so a strongly red image warps more on X — that asymmetry is the
 * effect's character, not an accident.
 *
 * The one thing needing construction is that the map is read at an OFFSET:
 * `(x + Scale, y)` for red, `(x, y + Scale)` for green. Scale is a feature
 * size, not an amplitude — small gives a tight ripple, large gives broad
 * swells. To read the map at +Scale the map image moves NEGATIVE.
 *
 * What was here used feTurbulence as the map. That is undirected noise, so the
 * warp had nothing to do with the picture: it rippled the same way whatever it
 * was given, and both sliders only changed the noise. The image never drove its
 * own distortion, which is the entire effect.
 *
 * color-interpolation-filters="sRGB" is mandatory and comes from the enclosing
 * `glitchMain`. The SVG default is linearRGB, which gamma-transforms every
 * channel before the filter runs — mid-grey stops being 0.5 and the whole warp
 * biases one way.
 */
const displacementMap = {
    key: "displacementMap",
    order: 2,
    emit(ctx) {
        const intensity = ctx.n("displacementMap", "intensity", 30);
        /* Feature size: how far away the map is sampled from. */
        const off = Math.max(1, Math.floor(ctx.n("displacementMap", "scale", 10) * ctx.scale));
        const amp = Math.max(1, Math.floor(intensity * ctx.scale));
        return {
            baseFilter: 
            /* Red from the picture shifted left, green from it shifted up: one map
               carrying both, sampled Scale away on each axis. */
            `<feOffset in="${CHAIN_IN}" dx="${ix(-off)}" dy="0" result="dmX"/>` +
                `<feColorMatrix in="dmX" type="matrix" ` +
                `values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1" result="dmXR"/>` +
                `<feOffset in="${CHAIN_IN}" dx="0" dy="${ix(-off)}" result="dmY"/>` +
                `<feColorMatrix in="dmY" type="matrix" ` +
                `values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 0 1" result="dmYG"/>` +
                /* Each channel laid over its own NEUTRAL first. Offsetting the map
                   leaves the far edge transparent, and a transparent map pixel reads as
                   zero — half a full displacement — so the border tore off into black
                   fringes. Flooded with 128 the out-of-range region displaces nothing,
                   which is what the worker's clamp did. */
                `<feFlood flood-color="#800000" result="dmFR"/>` +
                `<feComposite in="dmXR" in2="dmFR" operator="over" result="dmXo"/>` +
                `<feFlood flood-color="#008000" result="dmFG"/>` +
                `<feComposite in="dmYG" in2="dmFG" operator="over" result="dmYo"/>` +
                /* Disjoint channels, so adding is exact; alpha sums past 1 and clamps
                   back, which keeps the map opaque. */
                `<feComposite in="dmXo" in2="dmYo" operator="arithmetic" ` +
                `k1="0" k2="1" k3="1" k4="0" result="dmMap"/>` +
                `<feDisplacementMap in="${CHAIN_IN}" in2="dmMap" scale="${ix(amp)}" ` +
                `xChannelSelector="R" yChannelSelector="G" result="dmOut"/>` +
                /* Over the undistorted picture. Where the warp reaches past the border
                   it samples outside the input, which SVG returns as transparent black
                   and the worker clamped — the frame tore off into black fringes along
                   whichever edges the displacement pulled from. Falling back to the
                   original fills them with the picture instead of a hole. */
                `<feComposite in="dmOut" in2="${CHAIN_IN}" operator="over" result="${CHAIN_OUT}"/>`,
        };
    },
};
/* Pixel Distortion — a pure function of coordinates, no image, no seed.
 *
 * The worker summed four analytic terms into one offset:
 *
 *     waveX   = sin(y * F * 0.15) * I          per-row horizontal shift
 *     waveY   = cos(x * F * 0.12) * I * 0.6    per-column vertical shift
 *     jitterX = sin(x * 13.7 + y * 7.3) * I * 0.3
 *     jitterY = cos(y * 11.3 + x * 5.7) * I * 0.2
 *
 * Two layers doing different jobs. The waves are axis-aligned — waveX depends
 * only on y, so a whole row shifts together — and the vertical amplitude is
 * deliberately 0.6x the horizontal, so it reads as a sideways wobble rather
 * than a symmetric bulge. The jitter's coefficients are large and mutually
 * irrational-ish, so it changes completely between adjacent pixels: a
 * deterministic hash masquerading as noise, which roughens the clean sine into
 * something that looks like signal damage.
 *
 * Both halves are turbulence here. A single band varying along ONE axis is what
 * makes a wave axis-aligned, so the two waves are separate feTurbulences with a
 * zero baseFrequency on the axis they must not vary along — and each
 * contributes one channel of the map. The grain is a third at high frequency,
 * mixed in at about a fifth.
 *
 * What was here was a single turbulence with `yChannelSelector="A"`. Alpha is 1
 * across the whole map, so the vertical term was not a wave at all — it was a
 * constant downward shift of half the scale, applied to every pixel equally.
 */
const pixelDistortion = {
    key: "pixelDistortion",
    order: 2,
    emit(ctx) {
        const intensity = ctx.n("pixelDistortion", "intensity", 20);
        const frequency = ctx.n("pixelDistortion", "frequency", 10);
        /* The two axes get slightly different periods, as 0.15 and 0.12 did, so
           they never beat in sync. */
        const freqY = clamp(0.006 + (frequency / 50) * 0.09, 0.006, 0.1);
        const freqX = clamp(0.005 + (frequency / 50) * 0.072, 0.005, 0.08);
        /* Scale is doubled: each summed term contributes only part of the map's
           range, so the displacement needs the headroom to reach Intensity. */
        const amp = Math.max(1, Math.floor(intensity * 2 * ctx.scale));
        return {
            baseFilter: 
            /* Varies along Y only, so every pixel in a row shifts together. */
            `<feTurbulence type="fractalNoise" baseFrequency="0 ${fx(freqY, 4)}" numOctaves="1" seed="29" result="pdWX"/>` +
                `<feColorMatrix in="pdWX" type="matrix" ` +
                `values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1" result="pdXR"/>` +
                /* Varies along X only — and at 0.6 of the amplitude, about the 0.5
                   neutral, which is the sideways-wobble bias. */
                `<feTurbulence type="fractalNoise" baseFrequency="${fx(freqX, 4)} 0" numOctaves="1" seed="41" result="pdWY"/>` +
                `<feColorMatrix in="pdWY" type="matrix" ` +
                `values="0 0 0 0 0  0 0.6 0 0 0.2  0 0 0 0 0  0 0 0 0 1" result="pdYG"/>` +
                `<feComposite in="pdXR" in2="pdYG" operator="arithmetic" ` +
                `k1="0" k2="1" k3="1" k4="0" result="pdWave"/>` +
                /* The hash, standing in for sin(13.7x + 7.3y): high enough in frequency
                   to change between neighbouring pixels. Alpha is pinned to 1 so the
                   mix below stays opaque and nothing gets premultiplied away. */
                `<feTurbulence type="fractalNoise" baseFrequency="0.5" numOctaves="1" seed="9" ` +
                `stitchTiles="stitch" result="pdGr"/>` +
                `<feColorMatrix in="pdGr" type="matrix" ` +
                `values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1" result="pdG"/>` +
                `<feComposite in="pdWave" in2="pdG" operator="arithmetic" ` +
                `k1="0" k2="0.78" k3="0.22" k4="0" result="pdMap"/>` +
                `<feDisplacementMap in="${CHAIN_IN}" in2="pdMap" scale="${ix(amp)}" ` +
                `xChannelSelector="R" yChannelSelector="G" result="pdOut"/>` +
                /* Over the undistorted picture. The worker SKIPPED out-of-bounds
                   samples, leaving the untouched original showing at the borders;
                   SVG returns transparent there, which would tear the frame edges off. */
                `<feComposite in="pdOut" in2="${CHAIN_IN}" operator="over" result="${CHAIN_OUT}"/>`,
        };
    },
};
/* Byte Bend — the only effect that deliberately forgets the buffer is an image.
 *
 * The worker treated the pixels as a flat byte stream, w*h*4 long, and corrupted
 * it the way a damaged file gets corrupted: sections starting at a random BYTE
 * offset, so a section almost always begins mid-pixel, on a green or blue byte.
 * That misalignment is the whole point.
 *
 * It is also the part that looks impossible in SVG, and is not. A shift of k
 * bytes is exactly
 *
 *     k = 4q + r
 *
 * a translate of q whole pixels, plus a rotation of r channels — and the
 * channels that rotate past the pixel boundary come from a copy offset by one
 * further pixel. Nothing about it is fractional. feOffset does the translate,
 * feColorMatrix does the rotation, and adding two samples covers the overhang.
 * That is the signature look, reproduced rather than imitated.
 *
 * Alpha is in the stream too, at stride 4, so a 1-byte shift pulls A into blue
 * and the next pixel's R into A. The artwork is flattened onto the backdrop, so
 * A is 1 everywhere, and a rotated alpha lands as a blown channel — which is
 * where Byte Bend's white-hot streaks come from. Output alpha is forced back to
 * 1: letting the corrupted alpha through would punch holes to the backdrop, and
 * the worker was writing into an opaque canvas.
 *
 * What is NOT exact is the XOR. feComponentTransfer offers linear, gamma, table
 * and discrete; XOR needs a discontinuity, and `table` interpolates. A fold
 * table per section gets the inversion and the banding without the exact
 * bit-flip.
 *
 * Sections are filter SUBREGIONS, not clips, so the whole thing stays a
 * `baseFilter` and everything downstream in the chain sees the damage.
 *
 * What this replaced applied one global offset and one wrap table to the whole
 * frame: no sections, no modes, no misalignment, and `diagonal` unread.
 */
/** Sections, and so the bulk of the primitive count. */
const BB_SECTIONS_MAX = 10;
/** Staircase zones for stage 2.
 *
 *  Six, and the number is measured. Each zone composites over the previous
 *  one, so the chain deepens with the count and the cost is superlinear in it:
 *  at twelve zones the worst preset corner — every slider at its top — took
 *  between 3.5 and 27 seconds to first paint at 719x949, reproducibly. At six
 *  every configuration lands at ~430 ms. Steady state was always free; this is
 *  entirely a first-paint figure, which is what the authoring tool pays on
 *  every slider drag. */
const BB_ZONES_MAX = 6;
/** Stairs per half period. Every one is a flood, so this is the slab budget:
 *  a reflected period emits 2n-2 of them, per zone. */
const BB_STAIRS_MAX = 8;
/** Slabs per shatter ramp. A crack is a level set of the ramp, so the ramp has
 *  to be straight or the crack is not: these get blurred back into one, and the
 *  blur only removes the steps if there are enough of them to blur between. */
const SH_SLABS = 24;
/** Channel rotations for a shift of r bytes, as a pair of colour matrices: what
 *  to take from the pixel at the shift, and what from the one after it. A is 1
 *  in the source, so wherever it rotates into a colour channel that channel
 *  blows out — the effect's white streaks. Output alpha is pinned to 1. */
const BB_ZERO = "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 0";
const BB_ROT = [
    ["1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1", BB_ZERO],
    ["0 1 0 0 0  0 0 1 0 0  0 0 0 1 0  0 0 0 0 1", BB_ZERO],
    ["0 0 1 0 0  0 0 0 1 0  0 0 0 0 0  0 0 0 0 1",
        "0 0 0 0 0  0 0 0 0 0  1 0 0 0 0  0 0 0 0 0"],
    ["0 0 0 1 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1",
        "0 0 0 0 0  1 0 0 0 0  0 1 0 0 0  0 0 0 0 0"],
];
/** Channel operations: the two swaps, exactly. */
const BB_SWAP = [
    "0 0 1 0 0  0 1 0 0 0  1 0 0 0 0  0 0 0 0 1", // R <-> B
    "0 1 0 0 0  1 0 0 0 0  0 0 1 0 0  0 0 0 0 1", // R <-> G
];
const byteBend = {
    key: "byteBend",
    order: 2,
    emit(ctx) {
        const { sw, sh, scale } = ctx;
        const intensity = ctx.n("byteBend", "intensity", 40);
        const chunk = ctx.n("byteBend", "chunkSize", 15);
        const diagonal = ctx.n("byteBend", "diagonal", 50);
        const dir = ctx.s("byteBend", "direction", "down");
        if (dir === "none")
            return {};
        const rand = lehmer(intensity * 131 + chunk * 29 + diagonal * 7 + 11);
        /* 3 + Intensity/100 * 12 sections, as the worker had it. */
        const n = Math.min(BB_SECTIONS_MAX, 3 + Math.floor((intensity * 12) / 100));
        /* A section is ChunkSize * 20-100 bytes; at four bytes a pixel and `sw`
           pixels a row that is a run of rows, and the leftover is what starts the
           next one mid-row. Bands here are whole rows: the mid-pixel character
           comes from the channel rotation, which is kept exactly, not from the
           ragged ends. */
        /* Every section reads the chain input and they are merged in band order,
           for the reason the staircase below is merged: a chained section asks for
           its input over its own band AND, for the composite, over the whole filter
           region, so nothing upstream is reused and ten of them re-rasterise
           everything beneath them ten times over. Byte Bend alone survived that;
           with Pixel Distortion's three turbulences underneath, a third of the
           parameter space never painted at all.
    
           The merge resolves overlaps the same way the sequential `over` did —
           later band wins — but a later section now damages the picture rather
           than an earlier section's damage. That only shows where two bands
           overlap, and it is the cost of the effect rendering at all. */
        let chain = "";
        const src = CHAIN_IN;
        let secs = "";
        for (let i = 0; i < n; i++) {
            const ry = Math.floor(rand() * 1000);
            const rh = Math.floor(rand() * 1000);
            const rm = Math.floor(rand() * 1000);
            const p1 = Math.floor(rand() * 1000);
            const p2 = Math.floor(rand() * 1000);
            const p3 = Math.floor(rand() * 1000);
            const bytes = chunk * (20 + Math.floor((p1 * 81) / 100));
            const h = Math.max(1, Math.min(Math.floor(sh / 3), Math.floor(bytes / (4 * sw)) + 1));
            const y = Math.floor((ry * (sh - h)) / 1000);
            const band = ` x="0" y="${ix(y)}" width="${ix(sw)}" height="${ix(h)}"`;
            const out = `bbS${i}`;
            if (rm < 350) {
                /* Byte shift. Up to +/-800 bytes scaled by Intensity, decomposed into
                   whole pixels and a channel rotation. */
                const total = Math.floor((p2 * 8 * intensity * scale) / 1000) - Math.floor((4 * intensity * scale));
                const q = total >= 0 ? Math.floor(total / 4) : -Math.floor((-total + 3) / 4);
                const rot = total - q * 4; // 0..3; q floors, so this never goes negative
                const [ma, mb] = BB_ROT[rot];
                /* One path for every r, with a zero second matrix where the shift does
                   not reach into the next pixel. Branching per r duplicated these
                   literals four times over and put LayersA past EIP-170 on its own. */
                chain += `<feOffset in="${src}" dx="${ix(-q)}" dy="0"${band} result="bbA${i}"/>` +
                    `<feColorMatrix in="bbA${i}" type="matrix" values="${ma}"${band} result="bbP${i}"/>` +
                    `<feOffset in="${src}" dx="${ix(-q - 1)}" dy="0"${band} result="bbB${i}"/>` +
                    `<feColorMatrix in="bbB${i}" type="matrix" values="${mb}"${band} result="bbQ${i}"/>` +
                    /* Disjoint channels, so adding is exact; alpha sums past 1 and clamps
                       back to 1, which is the opaque band we want. */
                    `<feComposite in="bbP${i}" in2="bbQ${i}" operator="arithmetic" ` +
                    `k1="0" k2="1" k3="1" k4="0"${band} result="${out}"/>`;
            }
            else if (rm < 600) {
                /* Channel operations. Two exact swaps and a stand-in for the XOR: a
                   fold table inverts the top of the range against the bottom, which is
                   what a high-bit flip looks like without the discontinuity `table`
                   cannot represent. */
                if (p2 < 666) {
                    chain += `<feColorMatrix in="${src}" type="matrix" ` +
                        `values="${BB_SWAP[p2 < 333 ? 0 : 1]}"${band} result="${out}"/>`;
                }
                else {
                    const teeth = 2 + Math.floor((p3 * 4) / 1000);
                    const t = [];
                    for (let k = 0; k <= teeth; k++)
                        t.push(k % 2 === 0 ? "0" : "1");
                    const tv = t.join(" ");
                    chain += `<feComponentTransfer in="${src}"${band} result="${out}">` +
                        `<feFuncR type="table" tableValues="${tv}"/>` +
                        `<feFuncG type="table" tableValues="${tv}"/>` +
                        `<feFuncB type="table" tableValues="${tv}"/>` +
                        `</feComponentTransfer>`;
                }
            }
            else {
                /* Smear: a short source run repeated across the section. feTile over a
                   narrow subregion is exactly that, and gives the hard repeating bars. */
                const len = Math.max(2, 4 + Math.floor((p2 * 21) / 1000)) * Math.max(1, Math.floor(scale));
                const sx = Math.floor((p3 * Math.max(1, sw - len)) / 1000);
                chain += `<feOffset in="${src}" dx="0" dy="0" x="${ix(sx)}" y="${ix(y)}" ` +
                    `width="${ix(len)}" height="${ix(h)}" result="bbT${i}"/>` +
                    `<feTile in="bbT${i}"${band} result="${out}"/>`;
            }
            /* Transparent outside its subregion, so the merge drops it into place
               without touching the rest of the picture. */
            secs += `<feMergeNode in="${out}"/>`;
        }
        /* Stage 1's result, which the staircase then shifts. Named only when there
           is something to name — `n` is at least three, but a section can still
           emit nothing if its band collapses. */
        let base = src;
        if (secs) {
            base = "bbSec";
            chain += `<feMerge result="${base}"><feMergeNode in="${src}"/>${secs}</feMerge>`;
        }
        /* Stage 2 — the directional staircase, which is what Diagonal drives and
           what makes the frame read as Byte Bend at a glance.
         *
         * The worker shifted each row sideways by a quantised amount that grew
         * LINEARLY along the flow axis, and wrapped it at the frame edge:
         *
         *   perpShift = round(floor(i / stepRows) * rate)
         *   sx        = ((x - perpShift) % w + w) % w
         *
         * The fold is the whole look. Content runs off one side, reappears on the
         * other, and the seam reads as a hard chevron. What was here gave each zone
         * ONE constant shift, which is a band jump: no ramp, no fold, no chevron.
         *
         * A repeating linear ramp IS a sawtooth and a mirrored one IS a triangle,
         * so the displacement map is authored rather than derived from noise — one
         * period of flat slabs, tiled along the axis. A <linearGradient> cannot be
         * handed to a filter (feImage takes no internal references in Blink), but
         * the slabs ARE the quantisation, so the gradient and the `discrete`
         * transfer the map would otherwise need collapse into one construction.
         *
         * Reflect — up then back down — gives the chevrons. Repeat — up, hard reset
         * — gives the sheared sawtooth. The worker's rate was signed at random, so
         * both belong, one roll per zone. */
        const zones = Math.max(2, Math.min(BB_ZONES_MAX, 4 + Math.floor((diagonal * 10) / 100)));
        const vertical = dir === "down" || dir === "up" || dir.startsWith("diagonal");
        const back = dir === "up" || dir === "left" || dir === "diagonal-up";
        /* The flow axis, and the one the shift runs along — always perpendicular. */
        const along = vertical ? sh : sw;
        const across = vertical ? sw : sh;
        /* The worker's rate cap: w * Intensity/100 * 0.14. Every zone's own rate is
           drawn inside +/- this, so it also bounds how far the wrap has to reach. */
        const amp = Math.max(1, Math.floor((across * intensity * 14) / 10000));
        /* Stair count. ChunkSize already means "how coarse", so it means it here
           too: a big chunk gives few, tall steps. This is the worker's stepRows,
           expressed as a count rather than a height because the slabs divide a
           period rather than the frame. */
        const stairs = Math.max(3, BB_STAIRS_MAX - Math.floor((chunk * 5) / 50));
        /* Every zone reads the SAME input — whatever stage 1 left — and they are
           merged at the end, rather than each one compositing onto the previous.
           The zones partition the axis, so nothing is lost: a zone only ever writes
           inside its own band and reads only inside it, which is the same picture
           either way.
           Chaining them is what made this unusable. Each zone asked for its input
           twice over two different rectangles — the band, for the offset, and the
           whole filter region, for the composite — and with the next zone reading
           that composite, no upstream result was ever reused. Cost roughly doubled
           per zone on top of a ten-section stack: 148 ms through the first, 371
           through the third, and past thirty seconds by the fourth, which is a
           black frame. Reading a single cached result instead puts every case
           under 200 ms. It only reproduces on a real Chromium build — playwright's
           bundled headless shell paints all of them in half a second, so 420
           random configurations came back clean before the channel was switched. */
        let merge = "";
        for (let z = 0; z < zones; z++) {
            /* Three draws whatever the zone does with them, so the stream never
               depends on a branch. */
            const rw = Math.floor(rand() * 1000);
            const rr = Math.floor(rand() * 1000);
            const rf = Math.floor(rand() * 1000);
            const a = Math.floor((along * z) / zones);
            const b = Math.floor((along * (z + 1)) / zones);
            /* Signed, in [-amp, amp). Written as one non-negative division and a
               subtraction: JS floors a negative quotient and Solidity truncates it. */
            const r0 = Math.floor((amp * rr) / 500) - amp;
            const rate = back ? -r0 : r0;
            if (rate === 0)
                continue;
            /* dim * (0.2 + r * 0.55) * Diagonal/100 — Diagonal is how tall a chevron
               is, and at zero it would collapse to nothing, so it has a floor. */
            let period = Math.floor((along * (200 + Math.floor((rw * 55) / 100)) * diagonal) / 100000);
            period = Math.max(8, Math.min(along, period));
            const reflect = rf < 500;
            const slabs = reflect ? stairs * 2 - 2 : stairs;
            /* One period of the map, laid at the origin of the flow axis so every
               zone's tiling is phase-locked to the frame rather than to its own
               band — a tile rect that started at `a` would be clipped out of the
               filter region for the last zone and repeat a truncated period. */
            let ramp = "";
            let rampMerge = "";
            for (let k = 0; k < slabs; k++) {
                const j = reflect && k >= stairs ? slabs - k : k;
                const g = Math.floor((255 * j) / (stairs - 1));
                const s0 = Math.floor((period * k) / slabs);
                const s1 = Math.floor((period * (k + 1)) / slabs);
                /* The channel the shift does NOT use is pinned to 128, so its selector
                   reads a flat 0.5 and contributes nothing on the other axis. */
                const colour = vertical ? rgb(g, 128, 0) : rgb(128, g, 0);
                ramp += `<feFlood flood-color="${colour}" ` +
                    (vertical
                        ? `x="0" y="${ix(s0)}" width="${ix(sw)}" height="${ix(s1 - s0)}"`
                        : `x="${ix(s0)}" y="0" width="${ix(s1 - s0)}" height="${ix(sh)}"`) +
                    ` result="bbF${z}_${k}"/>`;
                rampMerge += `<feMergeNode in="bbF${z}_${k}"/>`;
            }
            const unit = vertical
                ? ` x="0" y="0" width="${ix(sw)}" height="${ix(period)}"`
                : ` x="0" y="0" width="${ix(period)}" height="${ix(sh)}"`;
            const zone = vertical
                ? ` x="0" y="${ix(a)}" width="${ix(sw)}" height="${ix(b - a)}"`
                : ` x="${ix(a)}" y="0" width="${ix(b - a)}" height="${ix(sh)}"`;
            /* Padded by the rate cap, which is the furthest the displacement can
               reach past an edge. Tiling three frames wide to serve a fifty pixel
               reach cost 3.6s of first paint at 719x949 against 0.6 for this. */
            const wrap = vertical
                ? ` x="${ix(-amp)}" y="${ix(a)}" width="${ix(sw + amp * 2)}" height="${ix(b - a)}"`
                : ` x="${ix(a)}" y="${ix(-amp)}" width="${ix(b - a)}" height="${ix(sh + amp * 2)}"`;
            chain += ramp +
                `<feMerge${unit} result="bbR${z}">${rampMerge}</feMerge>` +
                `<feTile in="bbR${z}"${zone} result="bbM${z}"/>` +
                /* The wrap. Tiling the band is the worker's modulo: whatever the shift
                   pushes off one edge is already waiting at the other. Without it SVG
                   samples outside the input as transparent and the fold reads as a torn
                   hole instead of a seam. */
                `<feOffset in="${base}" dx="0" dy="0"${zone} result="bbZ${z}"/>` +
                `<feTile in="bbZ${z}"${wrap} result="bbW${z}"/>` +
                /* Doubled because feDisplacementMap shifts by (C - 0.5) * scale, and the
                   ramp runs the full 0..1, so half of `scale` is the reach either way. */
                `<feDisplacementMap in="bbW${z}" in2="bbM${z}" scale="${ix(rate * 2)}" ` +
                `xChannelSelector="R" yChannelSelector="G"${zone} result="bbY${z}"/>`;
            /* Painted in band order under a single merge, which is the same
               compositing the per-zone `over` did — each band is transparent outside
               its own subregion. */
            merge += `<feMergeNode in="bbY${z}"/>`;
        }
        /* `base` goes down first so the bands that rolled a zero rate, and the strip
           a shifted band vacates, still show what stage 1 left there. With no zone
           shifted at all there is nothing to merge and this is just a rename. */
        chain += merge
            ? `<feMerge result="bbStair"><feMergeNode in="${base}"/>${merge}</feMerge>`
            : `<feOffset in="${base}" dx="0" dy="0" result="bbStair"/>`;
        /* Stage 3 — the shatter, over the fold.
         *
         * A displacement map that is CONSTANT inside a cell moves that cell rigidly
         * and leaves a hard seam at its border, which is a mirror broken and put
         * back slightly wrong. The whole question is how to get cells with straight
         * edges at real angles out of a filter graph, when the only rectangle-shaped
         * tool in it is feFlood.
         *
         * Quantising a ramp is what draws the edge. Cutting `a*X + b*Y` into levels
         * puts every boundary on a line `a*x + b*y = k`, so the crack runs at the
         * angle the weights choose — where quantising X and Y separately and adding
         * them afterwards would only ever give an axis-aligned grid. Two families at
         * two angles cross into shards; one drives the horizontal displacement and
         * the other the vertical, so no two cells slide the same way.
         *
         * X and Y are built once, as slabs blurred back into a ramp — the same
         * construction Slit Scan uses, for the same reason: a filter cannot be
         * handed a <linearGradient>. The slabs are coarse and the blur does the
         * smoothing, because a ramp quantised straight off 16 steps puts a visible
         * staircase on every crack. */
        const ra = Math.floor(rand() * 1000);
        const rb = Math.floor(rand() * 1000);
        /* Cells across the frame. ChunkSize is coarseness everywhere else in this
           effect, so a big chunk gives few, large shards. Kept low deliberately:
           many small cells put the neighbours only a few pixels apart and the
           breaks stop reading as breaks. */
        const cells = Math.max(4, Math.min(10, 11 - Math.floor((chunk * 7) / 50)));
        /* How far a shard slides: a few percent of the short side at full
           Intensity. Further reads as a second displacement rather than a break. */
        const shard = Math.max(1, Math.floor((Math.min(sw, sh) * intensity * 6) / 10000));
        /* The two crack angles, kept off the axes and away from each other. */
        const wa = 250 + Math.floor((ra * 500) / 1000);
        const wb = 250 + Math.floor((rb * 500) / 1000);
        const sigX = Math.max(1, Math.floor(sw / SH_SLABS));
        const sigY = Math.max(1, Math.floor(sh / SH_SLABS));
        /* The ramp runs PAST the frame rather than flattening at it. Holding the end
           slabs constant across the blur margin is what bent every crack near the
           border: the blur pulls that flat region inward, the ramp becomes an S,
           and the level set of an S is a curve. Continuing the slope instead costs
           only the few cells the margin eats out of the 0..1 range. */
        const padX = sigX * 3;
        const padY = sigY * 3;
        const spanX = sw + padX * 2;
        const spanY = sh + padY * 2;
        let slabs = "";
        let mx = "";
        let my = "";
        for (let i = 0; i < SH_SLABS; i++) {
            const g = Math.floor((255 * i) / (SH_SLABS - 1));
            const x0 = Math.floor((spanX * i) / SH_SLABS) - padX;
            const x1 = Math.floor((spanX * (i + 1)) / SH_SLABS) - padX;
            const y0 = Math.floor((spanY * i) / SH_SLABS) - padY;
            const y1 = Math.floor((spanY * (i + 1)) / SH_SLABS) - padY;
            slabs += `<feFlood flood-color="${rgb(g, 0, 0)}" x="${ix(x0)}" y="${ix(-padY)}" ` +
                `width="${ix(x1 - x0)}" height="${ix(spanY)}" result="shX${i}"/>` +
                `<feFlood flood-color="${rgb(g, 0, 0)}" x="${ix(-padX)}" y="${ix(y0)}" ` +
                `width="${ix(spanX)}" height="${ix(y1 - y0)}" result="shY${i}"/>`;
            mx += `<feMergeNode in="shX${i}"/>`;
            my += `<feMergeNode in="shY${i}"/>`;
        }
        /* The levels are SCRAMBLED, not a ramp. feFuncR discrete with n values maps
           each 1/n of the input range to one of them, so n is the cell count — but
           a monotonic table makes neighbouring cells differ by one step, which at
           ten cells is four pixels, and the whole thing reads as soft warping with
           no seam anywhere. Rolling each level puts unrelated offsets either side
           of a crack, which is what makes it a crack. */
        const tvA = [];
        const tvB = [];
        for (let i = 0; i < cells; i++)
            tvA.push(fx(Math.floor(rand() * 1000) / 1000, 3));
        for (let i = 0; i < cells; i++)
            tvB.push(fx(Math.floor(rand() * 1000) / 1000, 3));
        chain += slabs +
            `<feMerge result="shXr">${mx}</feMerge>` +
            `<feGaussianBlur in="shXr" stdDeviation="${ix(sigX)} 0" result="shXs"/>` +
            `<feMerge result="shYr">${my}</feMerge>` +
            `<feGaussianBlur in="shYr" stdDeviation="0 ${ix(sigY)}" result="shYs"/>` +
            /* The second family runs against the first, or both sets of cracks lean
               the same way and the cells come out as stripes rather than shards. */
            `<feComponentTransfer in="shYs" result="shYv">` +
            `<feFuncR type="linear" slope="-1" intercept="1"/></feComponentTransfer>` +
            `<feComposite in="shXs" in2="shYs" operator="arithmetic" k1="0" ` +
            `k2="${fx(wa / 1000, 3)}" k3="${fx((1000 - wa) / 1000, 3)}" k4="0" result="shA"/>` +
            `<feComposite in="shXs" in2="shYv" operator="arithmetic" k1="0" ` +
            `k2="${fx(wb / 1000, 3)}" k3="${fx((1000 - wb) / 1000, 3)}" k4="0" result="shB"/>` +
            `<feComponentTransfer in="shA" result="shQA">` +
            `<feFuncR type="discrete" tableValues="${tvA.join(" ")}"/></feComponentTransfer>` +
            `<feComponentTransfer in="shB" result="shQB">` +
            `<feFuncR type="discrete" tableValues="${tvB.join(" ")}"/></feComponentTransfer>` +
            /* One family into R, the other into G, then added — disjoint channels, so
               the sum is exact, and alpha saturates back to the 1 a map needs. */
            `<feColorMatrix in="shQA" type="matrix" ` +
            `values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1" result="shR"/>` +
            `<feColorMatrix in="shQB" type="matrix" ` +
            `values="0 0 0 0 0  1 0 0 0 0  0 0 0 0 0  0 0 0 0 1" result="shG"/>` +
            `<feComposite in="shR" in2="shG" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="shMap"/>` +
            `<feDisplacementMap in="bbStair" in2="shMap" scale="${ix(shard * 2)}" ` +
            `xChannelSelector="R" yChannelSelector="G" result="shOut"/>` +
            /* Over the unshattered frame: a shard at the border samples from outside
               the picture, which SVG returns as transparent, and a transparent shard
               is a hole rather than a break. */
            `<feComposite in="shOut" in2="bbStair" operator="over" result="${CHAIN_OUT}"/>`;
        return { baseFilter: chain };
    },
};
/** Sobel edge detection plus a blur, which is what the loop computed by hand.
 *
 *  Traced off the picture as displayed, not off SRC: the edges have to be the
 *  edges that are on screen. With Slit Scan on, an SRC-traced outline glows
 *  around a wave that has slid out from under it. */
const edgeGlow = {
    key: "edgeGlow",
    order: 2,
    additive: true,
    samplesTreated: true,
    emit(ctx) {
        const strength = ctx.n("edgeGlow", "strength", 50);
        const thickness = ctx.n("edgeGlow", "thickness", 2);
        const colour = ctx.s("edgeGlow", "color", "cyan");
        const TINT = {
            cyan: "#00e5ff", magenta: "#ff2ebd", green: "#39ff88", white: "#ffffff",
        };
        const tint = TINT[colour] ?? TINT.cyan;
        const slope = 2 + (strength / 100) * 10;
        const blur = thickness * 0.45 * ctx.scale;
        return {
            defs: `<filter id="egF" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">` +
                `<feConvolveMatrix in="SourceGraphic" order="3" preserveAlpha="true" kernelMatrix="0 -1 0 -1 4 -1 0 -1 0" result="egRaw"/>` +
                `<feColorMatrix in="egRaw" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 1 1 0 0" result="egA"/>` +
                `<feComponentTransfer in="egA" result="egM"><feFuncA type="linear" slope="${fx(slope)}" intercept="0"/></feComponentTransfer>` +
                `<feFlood flood-color="${tint}" result="egC"/>` +
                `<feComposite in="egC" in2="egM" operator="in" result="egL"/>` +
                `<feGaussianBlur in="egL" stdDeviation="${fx(blur)}" result="egB"/>` +
                `<feMerge><feMergeNode in="egB"/><feMergeNode in="egL"/></feMerge></filter>`,
            overlay: `\n  <g data-l="edgeGlow" style="mix-blend-mode:screen" opacity="${fx(ctx.additive)}"><use href="${ctx.src}" filter="url(#egF)"/></g>`,
        };
    },
};
/* A reflected <use> under a clip. Structural, so it is exact.
 *
 * The reflection carries the same look the base picture does. Reflecting raw
 * SRC left a whole slab of the frame untreated — with Slit Scan on, one side of
 * the fold had the wave and the other did not — and it is also why the mask
 * layers came apart: Mirror REPLACES that slab rather than sitting over it, so
 * it has to be part of what #srcT resolves to. It is defined once as #mirPic
 * and referenced twice, here and there. */
const mirror = {
    key: "mirror",
    order: 1,
    /* For layerLook: the reflection is the picture, so it needs the chain. */
    crtAware: true,
    emit(ctx) {
        const { sw, sh, layerLook, laneLook } = ctx;
        const mode = ctx.s("mirror", "mode", "horizontal");
        const pos = clamp(ctx.n("mirror", "position", 50), 5, 95) / 100;
        const clipId = ctx.id("c", 0);
        let rect;
        /* The body is built for both looks: #mirPic paints with the full look —
           the fold is where a missing wave is visible — and #mirPicL is its
           chain-less twin for the lite #srcT gate, so a mask still lands on the
           slab the reflection covers without re-evaluating the chain per gate. */
        let body;
        if (mode === "kaleidoscope") {
            /* Four-way fold: the top-left quadrant reflected into the other three. */
            rect = `x="0" y="0" width="${ix(sw)}" height="${ix(sh)}"`;
            body = (look) => `<use href="${SRC}"${look} transform="translate(${ix(sw)},0) scale(-1,1)"/>` +
                `<use href="${SRC}"${look} transform="translate(0,${ix(sh)}) scale(1,-1)"/>` +
                `<use href="${SRC}"${look} transform="translate(${ix(sw)},${ix(sh)}) scale(-1,-1)"/>`;
        }
        else {
            const horiz = mode !== "vertical";
            const cut = Math.round((horiz ? sw : sh) * pos);
            rect = horiz
                ? `x="${ix(cut)}" y="0" width="${ix(sw - cut)}" height="${ix(sh)}"`
                : `x="0" y="${ix(cut)}" width="${ix(sw)}" height="${ix(sh - cut)}"`;
            const xf = horiz
                ? `translate(${ix(2 * cut)},0) scale(-1,1)`
                : `translate(0,${ix(2 * cut)}) scale(1,-1)`;
            body = (look) => `<use href="${SRC}"${look} transform="${xf}"/>`;
        }
        return {
            defs: `<clipPath id="${clipId}"><rect ${rect}/></clipPath>` +
                `<g id="${MIRROR_PIC.slice(1)}" clip-path="url(#${clipId})">${body(layerLook)}</g>` +
                `<g id="${MIRROR_PIC_LITE.slice(1)}" clip-path="url(#${clipId})">${body(laneLook)}</g>`,
            overlay: `\n  <g data-l="mirror"><use href="${MIRROR_PIC}"/></g>`,
        };
    },
};
/** Horizontal bands offset sideways with chroma bleed — the same construction
 *  the loop used, expressed as clips instead of index arithmetic. */
const vhsTracking = {
    key: "vhsTracking",
    order: 2,
    emit(ctx) {
        const { sw, sh } = ctx;
        const intensity = ctx.n("vhsTracking", "intensity", 40);
        const bands = Math.max(1, Math.round(ctx.n("vhsTracking", "bands", 4)));
        const bleed = ctx.n("vhsTracking", "bleed", 50);
        const rand = lehmer(bands * 977 + intensity * 31 + 7);
        const shift = (intensity / 100) * 60 * ctx.scale;
        let defs = `<filter id="vhsBleed" color-interpolation-filters="sRGB">` +
            `<feColorMatrix type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="vR"/>` +
            `<feOffset in="vR" dx="${fx((bleed / 100) * 4, 1)}" dy="0" result="vRo"/>` +
            `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="vG"/>` +
            `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="vB"/>` +
            `<feOffset in="vB" dx="${fx((-bleed / 100) * 4, 1)}" dy="0" result="vBo"/>` +
            `<feBlend in="vRo" in2="vG" mode="screen" result="vRG"/>` +
            `<feBlend in="vRG" in2="vBo" mode="screen"/></filter>`;
        let overlay = `\n  <g data-l="vhs">`;
        for (let i = 0; i < bands; i++) {
            const y = Math.round(rand() * sh);
            const h = Math.max(2, Math.round(sh * (0.01 + rand() * 0.06)));
            const dx = (rand() - 0.5) * 2 * shift;
            const id = ctx.id("b", i);
            defs += `<clipPath id="${id}"><rect x="0" y="${ix(y)}" width="${ix(sw)}" height="${ix(h)}"/></clipPath>`;
            overlay += `<g clip-path="url(#${id})"><use href="${SRC}" filter="url(#vhsBleed)" transform="translate(${fx(dx, 1)},0)"/></g>`;
        }
        overlay += `</g>`;
        return { defs, overlay };
    },
};
/** N rectangular windows showing the image offset — exactly what the loop did,
 *  minus the per-pixel copy. */
/* Block Corrupt and Partial Glitch — rectangles copied to the wrong place.
 *
 * These two are the best-suited effects in the set: every operation the worker
 * performed is a rectangle sampled from one place and drawn in another, which
 * is exactly a <clipPath> and a transformed <use>. Nothing is approximated
 * here, and one worry about the port turns out not to apply — the worker read
 * each block from a pristine copy and wrote it into the output, so a later
 * block overwrote an earlier one where they overlapped. `<use href="#srcImg">`
 * also samples the untouched image, and SVG paints in document order, so
 * overlaps resolve identically.
 *
 * They shared one function before this, which emitted a displaced copy and
 * nothing else. That is one of Block Corrupt's six modes and none of what makes
 * Partial Glitch a separate effect, so the two rendered as the same thing at
 * different sizes.
 */
/** Every block takes the same number of draws whatever mode it rolls, so the
 *  stream cannot depend on a branch. */
const BC_DRAWS_NOTE = 0;
/** Emitted elements are bounded rather than the block count, because a stutter
 *  block is worth up to five of them. Checked once per block, not per stamp: a
 *  stutter run cut off half way through is worse than a slightly loose cap, and
 *  it is one more thing for the two implementations to disagree about. */
const BLK_ELEMENTS_MAX = 260;
/** Block Corrupt: six modes, and a size drawn from three very uneven buckets —
 *  20% huge, 30% medium, 50% small — which is what gives the scatter of slabs
 *  and confetti rather than a field of same-sized squares. */
function blockCorruptBlocks(ctx) {
    const { sw, sh, scale } = ctx;
    const density = ctx.n("blockCorrupt", "density", 40);
    const maxSize = ctx.n("blockCorrupt", "maxSize", 30);
    const spread = ctx.n("blockCorrupt", "spread", 60);
    const seed = ctx.n("blockCorrupt", "seed", 17) || 17;
    const rand = lehmer(seed * 911 + 17);
    const n = Math.min(140, Math.max(1, Math.floor((density * 12) / 10)));
    const cap = Math.floor(maxSize * scale);
    const huge = Math.floor((Math.min(sw, sh) * 15) / 100);
    let defs = "";
    let overlay = `\n  <g data-l="blockCorrupt">`;
    let used = 0;
    for (let i = 0; i < n; i++) {
        /* Eight draws a block, always, whatever the mode does with them. */
        const rb = Math.floor(rand() * 1000);
        const rw = Math.floor(rand() * 1000);
        const rh = Math.floor(rand() * 1000);
        const rx = Math.floor(rand() * 1000);
        const ry = Math.floor(rand() * 1000);
        const rm = Math.floor(rand() * 1000);
        const ra = Math.floor(rand() * 1000);
        const rbb = Math.floor(rand() * 1000);
        if (used >= BLK_ELEMENTS_MAX)
            continue;
        /* 20% huge, 30% medium, 50% small. maxSize stays the pivot so the slider
           still means something; the huge bucket is additionally held under 15% of
           the frame, as the worker did. */
        let w, h;
        if (rb < 200) {
            w = Math.min(huge, cap * 2 + Math.floor((rw * cap * 2) / 1000));
            h = Math.min(huge, cap + Math.floor((rh * cap * 2) / 1000));
        }
        else if (rb < 500) {
            w = Math.max(3, Math.floor((cap * (600 + Math.floor((rw * 900) / 1000))) / 1000));
            h = Math.max(3, Math.floor((cap * (600 + Math.floor((rh * 900) / 1000))) / 1000));
        }
        else {
            w = Math.max(2, Math.floor((cap * Math.floor((rw * 500) / 1000)) / 1000));
            h = Math.max(2, Math.floor((cap * Math.floor((rh * 500) / 1000)) / 1000));
        }
        if (w > sw)
            w = sw;
        if (h > sh)
            h = sh;
        const x = Math.floor((rx * (sw - w)) / 1000);
        const y = Math.floor((ry * (sh - h)) / 1000);
        const id = `bk${i}`;
        /* The six modes, at the worker's cut-offs. */
        if (rm < 350 || (rm >= 350 && rm < 550)) {
            /* Stutter: the same patch stamped 2-5 times, side by side or stacked.
               Each stamp is translated by a whole block, so it samples the same
               source rectangle rather than sliding along the picture. */
            const across = rm < 350;
            const reps = 2 + Math.floor((ra * 4) / 1000);
            for (let k = 0; k < reps; k++) {
                const ox = across ? w * k : 0;
                const oy = across ? 0 : h * k;
                if (x + ox >= sw || y + oy >= sh)
                    break;
                defs += `<clipPath id="${id}_${k}"><rect x="${ix(x + ox)}" y="${ix(y + oy)}" ` +
                    `width="${ix(w)}" height="${ix(h)}"/></clipPath>`;
                overlay += `<g clip-path="url(#${id}_${k})"><use href="${SRC}" ` +
                    `transform="translate(${ix(ox)},${ix(oy)})"/></g>`;
                used++;
            }
        }
        else if (rm < 700) {
            /* Displaced: copied from an offset position, Spread setting how far. */
            /* Centred on zero without ever dividing a negative: the subtracted term
               is exactly `sp`, so floor and Solidity's truncation agree. Writing it
               as (r - 500) * ... / 1000 does not — JS floors, Solidity truncates
               toward zero, and the two disagree by a pixel on every negative offset. */
            const sp = Math.floor(spread * scale);
            const sp3 = Math.floor((sp * 3) / 10);
            const dx = Math.floor((ra * sp * 2) / 1000) - sp;
            const dy = Math.floor((rbb * sp3 * 2) / 1000) - sp3;
            defs += `<clipPath id="${id}"><rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}"/></clipPath>`;
            overlay += `<g clip-path="url(#${id})"><use href="${SRC}" transform="translate(${ix(dx)},${ix(dy)})"/></g>`;
            used++;
        }
        else if (rm < 820) {
            /* Column stretch: one pixel column smeared across the block. A 1px-wide
               pattern tiled across the width IS that smear, and costs a pattern and a
               rect instead of a scale factor of `w` on a full-size image — which
               would have the renderer rasterise the picture a hundred times over. */
            const col = x + Math.floor((ra * w) / 1000);
            defs += `<pattern id="${id}" patternUnits="userSpaceOnUse" x="${ix(col)}" y="${ix(y)}" ` +
                `width="1" height="${ix(h)}"><use href="${SRC}" transform="translate(${ix(-col)},${ix(-y)})"/></pattern>`;
            overlay += `<rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}" fill="url(#${id})"/>`;
            used++;
        }
        else if (rm < 920) {
            /* Grid tile: a small patch repeated across the block. Same construction,
               a bigger tile — one element rather than a nested loop. */
            const tw = Math.max(2, Math.floor(w / (2 + Math.floor((ra * 3) / 1000))));
            const th = Math.max(2, Math.floor(h / (2 + Math.floor((rbb * 3) / 1000))));
            defs += `<pattern id="${id}" patternUnits="userSpaceOnUse" x="${ix(x)}" y="${ix(y)}" ` +
                `width="${ix(tw)}" height="${ix(th)}"><use href="${SRC}" transform="translate(${ix(-x)},${ix(-y)})"/></pattern>`;
            overlay += `<rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}" fill="url(#${id})"/>`;
            used++;
        }
        else {
            /* Mirror about the block's own centre. */
            defs += `<clipPath id="${id}"><rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}"/></clipPath>`;
            overlay += `<g clip-path="url(#${id})"><use href="${SRC}" ` +
                `transform="translate(${ix(2 * x + w)},0) scale(-1,1)"/></g>`;
            used++;
        }
    }
    overlay += `</g>`;
    return { defs, overlay };
}
/** The channel damage that makes Partial Glitch a different effect from Block
 *  Corrupt rather than a rescaling of it: kill a channel, boost one while
 *  suppressing its neighbour, or swap two outright. feColorMatrix does all
 *  three exactly, and six shared filters cover every block. */
const PG_MATRIX = [
    "0.1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0", // kill R
    "1 0 0 0 0  0 0.1 0 0 0  0 0 1 0 0  0 0 0 1 0", // kill G
    "1 0 0 0 0  0 1 0 0 0  0 0 0.1 0 0  0 0 0 1 0", // kill B
    "0 0 1 0 0  0 1 0 0 0  1 0 0 0 0  0 0 0 1 0", // swap R and B
    "1 0 0 0 0  0 0 1 0 0  0 1 0 0 0  0 0 0 1 0", // swap G and B
    "1.6 0 0 0 0  0 0.3 0 0 0  0 0 1.4 0 0  0 0 0 1 0", // boost R and B, drop G
];
/** Partial Glitch: fewer, bigger chunks than Block Corrupt, stamped from
 *  elsewhere and then damaged in colour. */
function partialGlitchBlocks(ctx) {
    const { sw, sh, scale } = ctx;
    const coverage = ctx.n("partialGlitch", "coverage", 50);
    const blockSize = ctx.n("partialGlitch", "blockSize", 12);
    const seed = ctx.n("partialGlitch", "seed", 42) || 42;
    const rand = lehmer(seed * 911 + 17);
    /* Coverage / 2 + 5 chunks, as the worker had it. */
    const n = Math.min(60, Math.max(1, Math.floor(coverage / 2) + 5));
    const unit = Math.max(1, Math.floor(blockSize * scale));
    /* Capped at 60% of the frame — a chunk larger than that stops reading as a
       displaced block and starts reading as the picture being replaced. */
    const capW = Math.floor((sw * 60) / 100);
    const capH = Math.floor((sh * 60) / 100);
    let defs = "";
    for (let m = 0; m < PG_MATRIX.length; m++) {
        defs += `<filter id="pg${m}" color-interpolation-filters="sRGB">` +
            `<feColorMatrix type="matrix" values="${PG_MATRIX[m]}"/></filter>`;
    }
    let overlay = `\n  <g data-l="partialGlitch">`;
    for (let i = 0; i < n; i++) {
        const rw = Math.floor(rand() * 1000);
        const rh = Math.floor(rand() * 1000);
        const rx = Math.floor(rand() * 1000);
        const ry = Math.floor(rand() * 1000);
        const rdx = Math.floor(rand() * 1000);
        const rdy = Math.floor(rand() * 1000);
        const rc = Math.floor(rand() * 1000);
        const rm = Math.floor(rand() * 1000);
        /* BlockSize x 2-14, with the two axes rolled apart so chunks are not
           square. */
        const w = Math.min(capW, unit * (2 + Math.floor((rw * 13) / 1000)));
        const h = Math.min(capH, unit * (2 + Math.floor((rh * 13) / 1000)));
        const x = Math.floor((rx * (sw - w)) / 1000);
        const y = Math.floor((ry * (sh - h)) / 1000);
        /* Same shape as Block Corrupt's: the subtracted term is 4 * unit exactly,
           so neither side ever floors a negative. */
        const dx = Math.floor((rdx * unit * 8) / 1000) - unit * 4;
        const dy = Math.floor((rdy * unit * 8) / 1000) - unit * 4;
        /* Corruption strength is Coverage / 70, so at low coverage most chunks are
           merely displaced and only some take colour damage. */
        const damaged = rc < Math.floor((coverage * 1000) / 70);
        const f = damaged ? ` filter="url(#pg${Math.floor((rm * PG_MATRIX.length) / 1000)})"` : "";
        const id = `pgc${i}`;
        defs += `<clipPath id="${id}"><rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}"/></clipPath>`;
        overlay += `<g clip-path="url(#${id})"><use href="${SRC}" ` +
            `transform="translate(${ix(dx)},${ix(dy)})"${f}/></g>`;
    }
    overlay += `</g>`;
    return { defs, overlay };
}
const blockCorrupt = {
    key: "blockCorrupt",
    order: 2,
    emit: blockCorruptBlocks,
};
const partialGlitch = {
    key: "partialGlitch",
    order: 2,
    emit: partialGlitchBlocks,
};
/* ── approximate ─────────────────────────────────────────────────────────── */
/** Progressive row offset. The loop ramped the shift down the image; a gradient
 *  fed through feImage gives the filter the same ramp to displace by. */
/* Slit Scan — a coordinate remap along one axis, not a per-pixel filter.
 *
 * A slit-scan camera dwells its shutter on one slice while the film keeps
 * moving: that slice smears out, and everything after it is displaced by
 * exactly the amount the smear stole. The worker did this literally — build a
 * mapping table for the band, then for every output row copy from
 *
 *     above the band   srcY = y                     (untouched)
 *     inside           srcY = rStart + S(t) * bandSize
 *     below            srcY = y - stretch           (shifted by what it took)
 *
 * with S the smoothstep t*t*(3 - 2t), whose zero derivative at both ends is
 * what blends the smear into the untouched picture instead of leaving a seam.
 *
 * What was here before was none of that. It was feTurbulence driving a
 * displacement map — undirected noise, so no bands, no stretch, nothing
 * displaced below the band, and `phase` was never read at all. It read as a
 * wobble, which is a different effect.
 *
 * The remap is a displacement map, and stays one, because that keeps Slit Scan
 * a `baseFilter`: it treats the picture inside `glitchMain`, so everything
 * downstream in the chain sees the remapped image and the rgbShift channel
 * copies pick it up. Painting clipped strips instead — the obvious way to slice
 * an image in SVG — would leave the chain, and with rgbShift on it would cover
 * the three screen-blended channel copies with opaque rectangles.
 *
 * The map itself is where the work went. feDisplacementMap needs a positional
 * ramp as its second input, and there is no way to hand a <linearGradient> to a
 * filter — feImage does not take internal references in Blink. So the ramp is
 * built from the primitives that ARE available: a run of feFlood slabs whose
 * grey levels trace the composed displacement curve, merged and then blurred
 * smooth. Flood rects are rect fills, not image renders, so the whole map costs
 * nothing next to one <use>.
 *
 * Sampling the curve into slabs is the same piecewise trick as sub-slicing the
 * band into strips, moved from the image to the map, where a slice is free.
 */
/** Slabs the displacement curve is sampled into. Fixed, so the cost does not
 *  follow the band count; the blur that follows turns the staircase back into a
 *  curve, so the only thing resolution buys is fidelity to the easing. */
const SS_SLABS = 64;
/** Bands: `Frequency * 0.3 + 1` of them, as the worker had it. Capped so a
 *  slider at 30 cannot run the band loop away. */
const SS_BANDS_MAX = 12;
/** Ceiling on the total displacement, as a percentage of the axis. */
const SS_MAX_SHIFT = 55;
const slitScan = {
    key: "slitScan",
    order: 2,
    emit(ctx) {
        const { sw, sh } = ctx;
        const amp = ctx.n("slitScan", "amplitude", 15);
        const freq = ctx.n("slitScan", "frequency", 5);
        const phase = ctx.n("slitScan", "phase", 0);
        const vertical = ctx.s("slitScan", "direction", "horizontal") === "vertical";
        /* Horizontal bands smear along Y; vertical bands along X. */
        const axis = vertical ? sw : sh;
        /* Phase is the seed — "pure randomiser, level-independent", and the one
           parameter the previous version ignored completely. */
        const rand = lehmer(phase * 271 + freq * 17 + 3);
        const bands = Math.min(SS_BANDS_MAX, 1 + Math.floor((freq * 3) / 10));
        /* Band geometry: centre in the middle 60%, size 15-45% of the axis, and a
           stretch of amp/50 * size * (1 - 2.5). Three draws each. */
        const start = [], size = [], stretch = [];
        for (let i = 0; i < bands; i++) {
            const centre = Math.floor((axis * (200 + Math.floor(rand() * 601))) / 1000);
            const bs = Math.max(2, Math.floor((axis * (150 + Math.floor(rand() * 301))) / 1000));
            const st = Math.floor((amp * bs * (1000 + Math.floor(rand() * 1501))) / 50000);
            let s0 = centre - Math.floor(bs / 2);
            if (s0 > axis - bs)
                s0 = axis - bs;
            if (s0 < 0)
                s0 = 0;
            start.push(s0);
            size.push(bs);
            stretch.push(st);
        }
        /* Everything below a band slides by exactly what the band consumed, so the
           stretches accumulate down the frame — and the worker's formula lets one
           band alone eat more than the whole axis: Amplitude 50 against a 45% band
           is 2.5 * 0.45, and there are up to twelve of them. Left alone the picture
           is pushed off the bottom entirely and the token renders black.
    
           Held to SS_MAX_SHIFT of the axis, scaled proportionally so the bands keep
           their relative weights. Decay should ruin the work, not erase it. */
        let total = 0;
        for (const v of stretch)
            total += v;
        const cap = Math.floor((axis * SS_MAX_SHIFT) / 100);
        if (total > cap) {
            for (let i = 0; i < bands; i++)
                stretch[i] = Math.floor((stretch[i] * cap) / total);
        }
        /* The composed curve, in tenths of a pixel. Bands are summed rather than
           applied one after another: the worker fed each band the previous band's
           output, and summing the displacements is what that composition comes to.
           Overlapping bands therefore add, which is what compounding did.
    
           Every division here has a non-negative numerator so integer truncation
           and floor agree — Solidity truncates toward zero, and the (S - t) term
           goes negative for the first half of every band. */
        const d = [];
        for (let i = 0; i <= SS_SLABS; i++) {
            const at = Math.floor((axis * i) / SS_SLABS);
            let acc = 0;
            for (let k = 0; k < bands; k++) {
                const total = size[k] + stretch[k];
                let t = Math.floor(((at - start[k]) * 1000) / total);
                if (t < 0)
                    t = 0;
                if (t > 1000)
                    t = 1000;
                const sm = Math.floor((t * t * (3000 - 2 * t)) / 1000000); // smoothstep, permille
                acc += Math.floor((size[k] * sm) / 100)
                    - Math.floor((size[k] * t) / 100)
                    - Math.floor((t * stretch[k]) / 100);
            }
            d.push(acc);
        }
        let lo = d[0], hi = d[0];
        for (const v of d) {
            if (v < lo)
                lo = v;
            if (v > hi)
                hi = v;
        }
        /* Nothing to displace — emit nothing rather than a filter that is a no-op
           but still costs a full-frame pass. */
        if (hi === lo)
            return {};
        /* Encoded symmetrically about 0.5, which is where feDisplacementMap puts
           "no displacement". Normalising to the curve's own min and max instead
           gains a bit of precision but needs an feOffset to move zero back, and
           that correction only works if the intermediate result survives being
           shifted by half the total stretch — which it does not: `glitchMain`'s
           region is 120% tall, and at Amplitude 50 a single band's stretch can
           exceed the whole frame. The offset version clipped the picture and left a
           black band along the bottom.
           Quantisation is 1/128 of the peak displacement either way, so it stays
           proportional to the effect and never becomes visible on its own. */
        let amplitudeT = -lo > hi ? -lo : hi;
        if (amplitudeT < 1)
            amplitudeT = 1;
        const bleed = Math.floor(axis / 5);
        const px = (tenths) => tenths / 10;
        let map = "";
        let merge = "";
        for (let i = 0; i < SS_SLABS; i++) {
            const a = Math.floor((axis * i) / SS_SLABS);
            const b = Math.floor((axis * (i + 1)) / SS_SLABS);
            /* Grey for the slab, from the mean of its two endpoints.
               The halving is folded into the one division so the numerator can never
               go negative: `(d[i] + d[i+1]) / 2` is negative here, and JS floors it
               while Solidity truncates toward zero — a one-count difference in the
               grey, which is a real difference in the displacement. */
            const sum = d[i] + d[i + 1];
            const g = Math.floor((255 * sum + 512 * amplitudeT) / (4 * amplitudeT));
            /* The unused channel is pinned to 128 so its selector reads a flat 0.5 and
               contributes no displacement on the other axis. Blur leaves a constant
               constant, which is why the map can carry both in one image. */
            const colour = vertical ? rgb(g, 128, 0) : rgb(128, g, 0);
            /* First and last slab reach past the frame, so the blur has material at
               the edges instead of pulling the map toward transparent — which would
               read as the picture tearing along the border. */
            const s0 = i === 0 ? -bleed : a;
            const s1 = i === SS_SLABS - 1 ? axis + bleed : b;
            map += `<feFlood flood-color="${colour}" ` +
                (vertical
                    ? `x="${ix(s0)}" y="${ix(-bleed)}" width="${ix(s1 - s0)}" height="${ix(sh + bleed * 2)}"`
                    : `x="${ix(-bleed)}" y="${ix(s0)}" width="${ix(sw + bleed * 2)}" height="${ix(s1 - s0)}"`) +
                ` result="ssF${i}"/>`;
            merge += `<feMergeNode in="ssF${i}"/>`;
        }
        /* One slab wide, so the staircase becomes the curve it was sampled from. */
        const sigma = Math.max(1, Math.floor(axis / SS_SLABS));
        return {
            baseFilter: map +
                `<feMerge result="ssMap">${merge}</feMerge>` +
                `<feGaussianBlur in="ssMap" stdDeviation="${vertical ? `${ix(sigma)} 0` : `0 ${ix(sigma)}`}" result="ssBlur"/>` +
                `<feDisplacementMap in="${CHAIN_IN}" in2="ssBlur" scale="${fx(px(amplitudeT * 2), 1)}" ` +
                `xChannelSelector="R" yChannelSelector="G" result="${CHAIN_OUT}"/>`,
        };
    },
};
/* Frequency Mod — a line grid modulated by the picture.
 *
 * The worker built the whole frame in JS: luma, a separable box blur, float
 * line buffers, per-channel halos, neon normalisation, a radial focus fade.
 * Filters do it more naturally, because the operation IS a filter — a carrier
 * signal modulated by the image.
 *
 *   modulation field   feColorMatrix luma, then an ANISOTROPIC blur. Per-pixel
 *                      luma makes lines jitter; the smoothness comes from the
 *                      driving signal being low-frequency, and stdDeviation
 *                      takes two values for exactly this.
 *   the line grid      feFlood one bar, cropped to a tile by its subregion,
 *                      repeated by feTile.
 *   Waves (FM)         feDisplacementMap — the field displaces the lines. This
 *                      is literally frequency modulation.
 *   Scan (AM)          feComposite arithmetic k1 — the field multiplies the
 *                      lines, so thickness and brightness carry tone.
 *   glow               blur, screened back over the crisp cores.
 *   neon               saturate, then a lift.
 *
 * Two things the obvious reading gets wrong.
 *
 * feImage cannot take `href="#fmLines"`: Blink does not support internal
 * references, so a <pattern> cannot be handed to a filter. The grid is
 * generated inside the graph instead, from feFlood and feTile — the same
 * construction Pixelate's mosaic and Byte Bend's smear use. The focus fade,
 * which the spec also wants as an feImage, moves out to a <mask>, where a
 * radialGradient is allowed.
 *
 * feDisplacementMap shifts by (channel - 0.5) * scale, so a raw luma field
 * pushes every line one way and the result reads as a smear rather than as
 * modulation. The field is mapped through slope -0.5, intercept 0.5 first, so
 * black sits at 0.5 (no shift) and white displaces a full -A: the line moves
 * OFF its row by brightness, which is what the worker's `y0 - L * A` did.
 *
 * What was here drove the displacement from feTurbulence — undirected noise —
 * so the lines never responded to the picture at all, and Focus was unread.
 */
const freqMod = {
    key: "freqMod",
    order: 2,
    /* NOT additive. This replaces the picture rather than screening light over
       it, so it takes no share of the additive budget — and the layers that do
       screen get their share back. */
    emit(ctx) {
        const { sw, sh, scale } = ctx;
        const mode = ctx.s("freqMod", "mode", "waves");
        const pitch = Math.max(2, ctx.n("freqMod", "pitch", 5));
        const amp = ctx.n("freqMod", "amp", 55);
        const dots = ctx.n("freqMod", "dots", 45);
        const focus = ctx.n("freqMod", "focus", 55);
        const colour = ctx.s("freqMod", "color", "cyan");
        const TINT = {
            cyan: "#00e5ff", white: "#ffffff", green: "#39ff88", blue: "#3a6bff", image: "",
        };
        const tint = TINT[colour] ?? "";
        /* The worker's resolution scale, so a line is the same weight at any size. */
        const rs = Math.max(1, Math.floor((Math.max(sw, sh) + 450) / 900) * Math.max(1, Math.floor(scale)));
        const P = Math.max(2, pitch * rs);
        /* Dotting IS the pattern's horizontal step — dashes, not punched holes. */
        const stepPx = Math.max(1, Math.floor((100 + dots * 4) * rs / 100));
        const tRows = Math.max(0, Math.floor((rs * 4) / 10));
        const barW = 2 * rs + 1;
        const barH = 2 * tRows + 1;
        /* Waves displaces a full A; Scan keeps its token ripple. */
        const A = Math.max(1, Math.floor((amp * P * 4) / 100));
        const disp = mode === "scan" ? Math.max(1, Math.floor((A * 15) / 100)) : A;
        const grid = 
        /* The bar sits at the TOP of the tile, not at y = P - tRows: with a
           thin core that lands at y = P, which is outside a tile of height P,
           and feTile repeats an empty cell — the effect renders nothing at all. */
        `<feFlood flood-color="#fff" x="0" y="0" width="${ix(barW)}" height="${ix(barH)}" result="fmBar"/>` +
            `<feComposite in="fmBar" in2="fmBar" operator="over" x="0" y="0" ` +
            `width="${ix(stepPx)}" height="${ix(P)}" result="fmTile"/>` +
            `<feTile in="fmTile" result="fmGrid"/>` +
            /* A tint floods the grid; "image" lets the picture through it instead. */
            (tint
                ? `<feFlood flood-color="${tint}" result="fmInk"/>` +
                    `<feComposite in="fmInk" in2="fmGrid" operator="in" result="fmLines"/>`
                : `<feComposite in="SourceGraphic" in2="fmGrid" operator="in" result="fmLines"/>`);
        const field = `<feColorMatrix in="SourceGraphic" type="matrix" values="${LUMA_ROWS}" result="fmL"/>` +
            /* Anisotropic on purpose: smooth across the line, responsive along it. */
            `<feGaussianBlur in="fmL" stdDeviation="${fx((P * 7) / 10, 1)} ${fx((P * 35) / 100, 1)}" result="fmF"/>`;
        const modulate = mode === "scan"
            /* AM: the field multiplies the lines, so tone carries in brightness. */
            ? `<feComposite in="fmLines" in2="fmF" operator="arithmetic" k1="1" k2="0" k3="0" k4="0" result="fmMod"/>`
            /* FM: black maps to 0.5 so it does not move, white to 0 so it displaces a
               full -A. Without this every line shifts one way and it reads as a
               smeared picture rather than a modulated grid. */
            : `<feComponentTransfer in="fmF" result="fmC">` +
                `<feFuncR type="linear" slope="-0.5" intercept="0.5"/>` +
                `<feFuncG type="linear" slope="-0.5" intercept="0.5"/>` +
                `<feFuncB type="linear" slope="-0.5" intercept="0.5"/>` +
                `</feComponentTransfer>` +
                `<feDisplacementMap in="fmLines" in2="fmC" scale="${ix(disp * 2)}" ` +
                `xChannelSelector="A" yChannelSelector="R" result="fmDsp"/>` +
                /* Brightness carries tone as well as position, with a floor so the
                   lines thin out in shadow instead of vanishing — the worker's faint
                   baseline below the threshold and `0.45 + 0.55 * L` above it. Without
                   it every line is equally lit and the silhouette disappears. */
                `<feComposite in="fmDsp" in2="fmF" operator="arithmetic" ` +
                `k1="0.8" k2="0.2" k3="0" k4="0" result="fmMod"/>`;
        /* Focus, 0-300, so it reaches 3.0 and can extinguish the rim entirely.
           A mask rather than an feImage: a filter cannot be handed a gradient. */
        const rim = Math.max(0, 100 - focus) / 100;
        const mid = Math.max(0, 100 - Math.floor(focus / 2)) / 100;
        const defs = `<radialGradient id="fmFoc"><stop offset="0.25" stop-color="#fff"/>` +
            `<stop offset="0.7" stop-color="#fff" stop-opacity="${fx(mid, 2)}"/>` +
            `<stop offset="1" stop-color="#fff" stop-opacity="${fx(rim, 2)}"/></radialGradient>` +
            `<mask id="fmFocM" maskContentUnits="userSpaceOnUse">` +
            `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#fmFoc)"/></mask>` +
            `<filter id="fmF" x="0" y="0" width="100%" height="100%" ` +
            `primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">` +
            grid + field + modulate +
            /* Glow screened back over the crisp cores — the worker's second and third
               blur passes, which is what tinted the halo with the line colour. */
            `<feGaussianBlur in="fmMod" stdDeviation="${fx((P * 3) / 10, 1)}" result="fmG"/>` +
            `<feBlend in="fmMod" in2="fmG" mode="screen" result="fmLit"/>` +
            `<feColorMatrix in="fmLit" type="saturate" values="2.4" result="fmS"/>` +
            `<feComponentTransfer in="fmS">` +
            `<feFuncR type="linear" slope="1.6" intercept="0"/>` +
            `<feFuncG type="linear" slope="1.6" intercept="0"/>` +
            `<feFuncB type="linear" slope="1.6" intercept="0"/>` +
            `</feComponentTransfer></filter>`;
        return {
            defs,
            /* The picture is REBUILT from the lines, not overlaid on. An opaque
               backdrop goes down first and hides everything beneath, so the frame is
               black except where a line falls — which is what the effect is: the
               image made of waves.
               The backdrop sits OUTSIDE the focus mask on purpose. Masked with the
               lines it would fade at the rim and let the photograph back in exactly
               where Focus is meant to be darkest. */
            overlay: `\n  <g data-l="freqMod">` +
                `<rect width="${ix(sw)}" height="${ix(sh)}" fill="${BACKDROP}"/>` +
                `<g mask="url(#fmFocM)"><use href="${SRC}" filter="url(#fmF)"/></g></g>`,
        };
    },
};
/** Dot-screen regions — an amplitude-modulated screen, driven by the picture.
 *
 *  The worker original gridded each patch, averaged every cell, and set the dot
 *  radius from the inverse of the cell's brightness: `r = ds/2 * (1 - B)`. Dark
 *  cells got a fat dot, bright cells a speck, white cells nothing. It then
 *  overwrote the pixels inside the dot with the cell's flat average colour and
 *  left everything outside it untouched, so the gaps still show the photograph.
 *
 *  Doing that literally in SVG means one <circle> per cell — tens of thousands
 *  of them across fifteen patches, each with its own radius and fill, which is
 *  exactly why it stayed a pixel effect. But the radius does not have to be
 *  computed: it can be thresholded into existence.
 *
 *  Let S be a radial ramp running 0 at a cell's centre to 1 at its edge, tiled
 *  by <pattern>, and B the image's brightness. Ink where
 *
 *      B + S < 1   <=>   2d/ds < 1 - B   <=>   d < ds/2 * (1 - B)
 *
 *  which is the original's radius formula exactly, evaluated by the renderer at
 *  every pixel. Draw the ramp over the luminance at half opacity to get
 *  (B + S)/2, threshold at 0.5, and the whole screen is one pattern and one
 *  transfer — no per-dot markup, and the dots still respond to the picture.
 *
 *  What the previous SVG version did instead was tile a circle of ONE fixed
 *  radius taken from Coverage, so the screen carried no image response at all:
 *  the defining behaviour of a halftone was the one thing missing. It also
 *  knocked the gaps back toward the backdrop, which the original pointedly does
 *  not do — leaving the gaps untouched is why this effect survives being
 *  composited under later layers instead of fighting them.
 *
 *  Dot colour comes from the same feTile-and-dilate mosaic Pixelate uses, at the
 *  patch's own ruling, which is the "flat average colour" the original wrote.
 */
/** Shared attributes for the two mosaic filters. */
const MOSAIC_ATTRS = 'x="0" y="0" width="100%" height="100%" primitiveUnits="userSpaceOnUse" ' +
    'color-interpolation-filters="sRGB"';
/** One flat sample per cell: a dot per tile, the picture kept only at the dots,
 *  each grown to fill its cell. The same construction Pixelate uses. */
const mosaic = (ds, half) => `<feFlood x="${ix(half - 1)}" y="${ix(half - 1)}" width="2" height="2" flood-color="#fff" result="h1"/>` +
    `<feComposite in="h1" in2="h1" operator="over" x="0" y="0" ` +
    `width="${ix(ds)}" height="${ix(ds)}" result="h2"/>` +
    `<feTile in="h2" result="h3"/>` +
    `<feComposite in="SourceGraphic" in2="h3" operator="in" result="h4"/>` +
    `<feMorphology in="h4" operator="dilate" radius="${ix(half)}" result="h5"/>`;
/** Rec.601 luminance into RGB, alpha passed through. */
const LUMA_ROWS = "0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0 0 0 0 1";
/** Distinct rulings. The original gave every patch its own pitch, which is what
 *  stops the screen reading as one uniform texture; each pitch needs its own
 *  pattern, mosaic and mask, so patches are bucketed into three rather than
 *  given twenty. Three is enough to break the uniformity and bounds the cost. */
const HT_RULINGS = 3;
const halftoneRegions = {
    key: "halftoneRegions",
    order: 2,
    emit(ctx) {
        const { sw, sh, scale } = ctx;
        const regions = Math.max(1, Math.round(ctx.n("halftoneRegions", "regionCount", 5)));
        const dotSize = Math.round(ctx.n("halftoneRegions", "dotSize", 10));
        const coverage = ctx.n("halftoneRegions", "coverage", 40);
        const rand = lehmer(regions * 97 + dotSize * 43 + coverage * 17);
        /* Pitch per bucket: the original's ds * (0.6 + rand * 0.8), quantised to
           0.6x, 1.0x and 1.4x. Floored at 3px, as it was. */
        const pitch = [];
        for (let k = 0; k < HT_RULINGS; k++) {
            pitch.push(Math.max(3, Math.floor((dotSize * (60 + k * 40) * scale + 50) / 100)));
        }
        /* Coverage sets how LARGE a patch is, not how many there are — 5% gives
           small islands, 100% patches over half the frame. */
        const span = 15 + Math.floor((coverage * 60) / 100);
        /* Bounds snapped to the bucket's own cell grid, so no dot is sliced by a
           patch edge and fringed with arcs. */
        const rects = [[], [], []];
        for (let i = 0; i < regions; i++) {
            const fw = 40 + Math.floor(rand() * 61);
            const fh = 40 + Math.floor(rand() * 61);
            const px = Math.floor(rand() * 1001);
            const py = Math.floor(rand() * 1001);
            const k = Math.floor(rand() * HT_RULINGS);
            const ds = pitch[k];
            const snap = (v) => Math.max(ds * 2, Math.floor(v / ds) * ds);
            const w = snap(Math.floor((sw * span * fw) / 10000));
            const h = snap(Math.floor((sh * span * fh) / 10000));
            const x = Math.floor((px * Math.max(0, sw - w)) / 1000 / ds) * ds;
            const y = Math.floor((py * Math.max(0, sh - h)) / 1000 / ds) * ds;
            rects[k].push(`x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}"`);
        }
        /* Shared: luminance, and the threshold that turns (B + S)/2 into ink.
           The slope is negative because ink belongs where the sum is LOW — a dark
           cell floods most of its cell, a bright one keeps only the centre. */
        let defs = `<filter id="htT" color-interpolation-filters="sRGB"><feComponentTransfer>` +
            `<feFuncR type="linear" slope="-40" intercept="20"/>` +
            `<feFuncG type="linear" slope="-40" intercept="20"/>` +
            `<feFuncB type="linear" slope="-40" intercept="20"/>` +
            `</feComponentTransfer></filter>` +
            `<radialGradient id="htG"><stop offset="0" stop-color="#000"/>` +
            `<stop offset="1" stop-color="#fff"/></radialGradient>`;
        let overlay = `\n  <g data-l="halftone">`;
        for (let k = 0; k < HT_RULINGS; k++) {
            if (!rects[k].length)
                continue;
            const ds = pitch[k];
            const half = Math.floor(ds / 2);
            defs +=
                /* The spot field: 0 at each cell's centre, 1 at its edge, white in the
                   corners the inscribed circle never reaches so they never take ink. */
                `<pattern id="htS${k}" patternUnits="userSpaceOnUse" width="${ix(ds)}" height="${ix(ds)}">` +
                    `<rect width="${ix(ds)}" height="${ix(ds)}" fill="#fff"/>` +
                    `<circle cx="${ix(half)}" cy="${ix(half)}" r="${ix(half)}" fill="url(#htG)"/></pattern>` +
                    /* (B + S)/2 by drawing the ramp over the luminance at half opacity,
                       then thresholded — one pass, whatever the dot count. */
                    `<mask id="htM${k}" maskContentUnits="userSpaceOnUse"><g filter="url(#htT)">` +
                    `<use href="${SRC}" filter="url(#htQ${k})"/>` +
                    `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#htS${k})" opacity="0.5"/>` +
                    `</g></mask>` +
                    /* Flat colour per cell, at this bucket's ruling — and the same chain
                       again with a luminance tail, because the threshold needs the CELL's
                       brightness, not the pixel's.
            
                       Thresholding raw luminance was the first attempt and it is wrong in a
                       way that only shows under magnification: B varies inside a cell, so
                       the inked region follows the picture's own contours and the screen
                       comes out as irregular blobs rather than dots. Feeding the flat
                       mosaic in makes B constant across the cell, which is what the
                       original's per-cell average did, and the ink region collapses back to
                       a circle of radius ds/2 * (1 - B). */
                    `<filter id="htF${k}" ${MOSAIC_ATTRS}>${mosaic(ds, half)}</filter>` +
                    `<filter id="htQ${k}" ${MOSAIC_ATTRS}>${mosaic(ds, half)}` +
                    `<feColorMatrix type="matrix" values="${LUMA_ROWS}"/></filter>` +
                    `<clipPath id="htC${k}">` +
                    rects[k].map((a) => `<rect ${a}/>`).join("") +
                    `</clipPath>`;
            overlay +=
                `<g clip-path="url(#htC${k})"><g mask="url(#htM${k})">` +
                    `<use href="${SRC}" filter="url(#htF${k})"/></g></g>`;
        }
        overlay += `</g>`;
        return { defs, overlay };
    },
};
/* ── reinterpreted ───────────────────────────────────────────────────────── */
/* Pixel Sort — the streak a sorted run leaves, from the one order statistic
 * SVG actually has.
 *
 * A literal sort is not expressible and never will be. Filters are pointwise
 * and convolutional: every output pixel is a function of inputs at fixed
 * offsets. Sorting is a data-dependent permutation — where a pixel lands
 * depends on how many of its neighbours are darker — and there is no scan, no
 * rank, no comparison-driven scatter in the spec.
 *
 * But "no sort" is not the same as "no ordering". feMorphology IS an order
 * statistic: dilate takes the per-channel MAX over its kernel, erode the min.
 * And the max over a run is exactly the far end of that run once it has been
 * sorted — a sorted segment ends at its brightest pixel, which is precisely
 * what a directional max filter puts there. That is much closer to the real
 * operation than what this was:
 *
 *   feGaussianBlur, screen-blended. A blur AVERAGES, so it invented colours
 *   the region never held, where a sort is a permutation and cannot. Screening
 *   it on top then added light, so the effect brightened the picture instead of
 *   rearranging it. It read as a directional bloom.
 *
 * Dilate is symmetric, so each streak is pushed back by its own radius with an
 * feOffset — max over [x-2r, x] rather than [x-r, x+r]. Sorted runs smear one
 * way, and a two-sided smear reads as glow.
 *
 * The rest is the worker's structure, which is where its character came from.
 * Rows are grouped, and one draw per group sets the group's whole personality:
 * thickness from four very uneven buckets, and a streak length correlated with
 * it, so hairlines barely sort and thick slabs smear most of the way across.
 * That spread is what stops it looking mechanical, and it is reproduced here
 * exactly — one draw, both properties derived from it.
 *
 * What is NOT reproduced: runs ending on the subject's outline, and the
 * dark-region bias that fragmented shadows. Both are per-run decisions taken
 * while walking a row, and a filter has no run to walk.
 */
/** Groups, and so filtered renders. Each is a distinct streak length. */
const PS_GROUPS = 4;
/** Thickness buckets, as permille cut-offs on the group's single draw, with the
 *  pixel range each covers — the worker's 1-3 / 3-11 / 8-28 / 20-60. */
const PS_CUT = [300, 600, 850, 1000];
const PS_LO = [1, 3, 8, 20];
const PS_HI = [3, 11, 28, 60];
/** Streak multiplier per bucket, x100. The worker spanned two orders of
 *  magnitude and the ratio is what matters, not the absolute: a group that
 *  rolled low barely sorts, one that rolled high crosses most of the frame. */
const PS_MULT = [10, 40, 100, 240];
/** Bands walked down the frame. Bounded, because a frame of hairlines would
 *  otherwise emit one rect per three pixels. */
const PS_BANDS_MAX = 96;
const pixelSort = {
    key: "pixelSort",
    order: 2,
    emit(ctx) {
        const { sw, sh, scale } = ctx;
        const threshold = ctx.n("pixelSort", "threshold", 80);
        const streak = ctx.n("pixelSort", "streak", 60);
        const passes = ctx.n("pixelSort", "passes", 4);
        const dir = ctx.s("pixelSort", "direction", "horizontal");
        const horiz = dir !== "vertical";
        const vert = dir !== "horizontal";
        /* Bands run across the smear, so a horizontal sort stacks rows. */
        const down = horiz ? sh : sw;
        const rand = lehmer(threshold * 31 + streak * 7 + passes * 101 + 5);
        /* Pixels BELOW the threshold seed a run — the canonical gate, and the only
           reading that agrees with the workbook. Presets raise Threshold with
           severity (Extreme rolls 140-255), so "brighter than" would have Extreme
           sorting the least. It also bounds the result: dilate takes a max, and a
           max over pixels that are all darker than the cut cannot blow out to
           white, which is exactly what the brighter-than version did. */
        const t = clamp(threshold / 255, 0.08, 0.95);
        /* Base streak length, before the group multiplier. The slider's top reaches
           18% of the axis and the loudest bucket's 2.4x takes that to about 43%.
           Reach is capped deliberately: feMorphology costs time linear in its
           radius, and letting a streak cross the whole frame put first paint at
           nearly three seconds on a 719px render — every slider drag in the
           authoring tool. Steady-state cost is nil either way; this is the one-off. */
        const axis = horiz ? sw : sh;
        const base = Math.floor((streak * axis * 18) / (200 * 100));
        /* Rows grouped, one draw each deciding thickness AND streak together — the
           worker took a single `r` per group and derived both, which is why thin
           bands are also the quiet ones. */
        const rects = [[], [], [], []];
        let at = 0;
        for (let i = 0; i < PS_BANDS_MAX && at < down; i++) {
            const r = Math.floor(rand() * 1000);
            let g = 0;
            while (g < PS_GROUPS - 1 && r >= PS_CUT[g])
                g++;
            const from = g === 0 ? 0 : PS_CUT[g - 1];
            const width = PS_CUT[g] - from;
            /* Interpolated inside the bucket, integer-only: the draw that picked the
               bucket also picks where in its range the thickness lands, so one roll
               still decides the whole group. */
            const step = PS_LO[g] + Math.floor(((r - from) * (PS_HI[g] - PS_LO[g])) / width);
            const thick = Math.max(1, Math.floor((step * scale * 10 + 5) / 10));
            const h = Math.min(thick, down - at);
            rects[g].push(horiz
                ? `<rect y="${ix(at)}" width="${ix(sw)}" height="${ix(h)}"/>`
                : `<rect x="${ix(at)}" width="${ix(h)}" height="${ix(sh)}"/>`);
            at += h;
        }
        /* Passes stack shorter, tighter stages over the broad one, the way a second
           sort works over pixels the first already moved. Capped: the slider goes
           to 8 and each stage is another dilate over the whole frame. */
        const stages = Math.max(1, Math.min(3, Math.round(passes / 2)));
        let defs = "";
        let overlay = `\n  <g data-l="pixelSort">`;
        for (let g = 0; g < PS_GROUPS; g++) {
            if (!rects[g].length)
                continue;
            /* "Both" chains a horizontal and a vertical dilate per stage, so its
               reach is pulled back: the cost doubles, and a smear that already runs
               in two axes does not need each to run as far. Extreme is the level that
               rolls Both, and it was the only setting that put first paint over three
               seconds. */
            const reach = horiz && vert ? 60 : 100;
            const len = Math.max(2, Math.floor((base * PS_MULT[g] * reach) / 10000));
            let chain = 
            /* Luminance less the threshold, into alpha, then hardened into a mask:
               the pixels bright enough to start a run. */
            `<feColorMatrix in="SourceGraphic" type="matrix" ` +
                `values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -0.299 -0.587 -0.114 0 ${fx(t, 3)}" result="psL"/>` +
                `<feComponentTransfer in="psL" result="psM">` +
                `<feFuncA type="linear" slope="12" intercept="0"/></feComponentTransfer>` +
                `<feComposite in="SourceGraphic" in2="psM" operator="in" result="psK"/>`;
            let merge = "";
            for (let p = 0; p < stages; p++) {
                /* Each stage shorter than the last, so the long smears carry the
                   region and the short ones put detail back on top of them. */
                const rad = Math.max(1, Math.floor(len / (2 * (p + 1))));
                let prev = "psK";
                if (horiz) {
                    chain += `<feMorphology in="${prev}" operator="dilate" radius="${ix(rad)} 0" result="psDx${p}"/>` +
                        `<feOffset in="psDx${p}" dx="${ix(rad)}" dy="0" result="psSx${p}"/>`;
                    prev = `psSx${p}`;
                }
                if (vert) {
                    chain += `<feMorphology in="${prev}" operator="dilate" radius="0 ${ix(rad)}" result="psDy${p}"/>` +
                        `<feOffset in="psDy${p}" dx="0" dy="${ix(rad)}" result="psSy${p}"/>`;
                    prev = `psSy${p}`;
                }
                /* Clipped back to the mask. A sort is a permutation: the sorted run
                   occupies exactly the pixels the unsorted one did, so the smear must
                   not leave the region that qualified. Without this the dilate carries
                   colour straight across the subject and over the whole frame, which is
                   both wrong and unreadable — it is also, in one composite, most of
                   what "runs stop at an edge" bought the worker. */
                chain += `<feComposite in="${prev}" in2="psM" operator="in" result="psI${p}"/>`;
                merge = `<feMergeNode in="psI${p}"/>` + merge;
            }
            defs +=
                `<filter id="psF${g}" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">` +
                    chain + `<feMerge>${merge}</feMerge></filter>` +
                    `<clipPath id="psC${g}">${rects[g].join("")}</clipPath>`;
            /* Composited over, not screened. A sort moves pixels; it does not emit
               light, and screening the streaks washed the picture out. */
            overlay += `<g clip-path="url(#psC${g})"><use href="${SRC}" filter="url(#psF${g})"/></g>`;
        }
        overlay += `</g>`;
        return { defs, overlay };
    },
};
/** Block motion smearing needs a memory of the previous frame's blocks, which a
 *  filter graph has no way to hold. Offset trails through clipped windows give
 *  the same torn-block reading without the temporal component. */
const dataMosh = {
    key: "dataMosh",
    order: 2,
    emit(ctx) {
        const { sw, sh } = ctx;
        const blockSize = Math.max(2, ctx.n("dataMosh", "blockSize", 16) * ctx.scale);
        const shift = ctx.n("dataMosh", "shift", 40);
        const corruption = ctx.n("dataMosh", "corruption", 50);
        const rand = lehmer(Math.round(blockSize) * 401 + Math.round(shift) * 13 + 5);
        const n = Math.min(90, Math.max(2, Math.round((corruption / 100) * 60)));
        let defs = "";
        let overlay = `\n  <g data-l="dataMosh">`;
        for (let i = 0; i < n; i++) {
            const w = Math.round(blockSize * (1 + rand() * 3));
            const h = Math.round(blockSize * (1 + rand() * 1.5));
            const x = Math.round(rand() * Math.max(1, sw - w));
            const y = Math.round(rand() * Math.max(1, sh - h));
            const dx = (rand() - 0.5) * 2 * shift * ctx.scale;
            const id = ctx.id("b", i);
            defs += `<clipPath id="${id}"><rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}"/></clipPath>`;
            /* Three decaying copies, each further along the tear, so the block reads
               as smeared rather than merely displaced. */
            overlay += `<g clip-path="url(#${id})">`;
            for (let k = 1; k <= 3; k++) {
                overlay += `<use href="${SRC}" transform="translate(${fx((dx * k) / 3, 1)},0)" opacity="${fx(1 / k, 2)}"/>`;
            }
            overlay += `</g>`;
        }
        overlay += `</g>`;
        return { defs, overlay };
    },
};
/* Order 2 ties break on position here, and this array IS the compositing stack
   for them. Two positions are load-bearing:
 *
 * Frequency Mod is LAST. It does not overlay the picture, it replaces it — an
 * opaque backdrop goes down and the frame is black except where a line falls.
 * Anything at this order painted after it therefore survives a replacement that
 * is meant to be total, and every layer between here and the chain paints a
 * copy of the picture: VHS' bleed bands, Block Corrupt's displaced rectangles,
 * Data Mosh's trails, Pixel Sort's smears, Halftone's dots. With VHS on, its
 * raw bands sat on top of the wave field looking like an unglitched photograph
 * pasted over it.
 *
 * Edge Glow is FIRST, next to the chain layers, because it is one of them in
 * spirit — presets/render-order.csv lists it with Channel Shift and
 * Displacement Map as "SVG filters on the image itself". It emits light off the
 * picture, so the geometry layers that follow occlude it the way they occlude
 * the picture.
 *
 * patina-contracts mirrors this sequence across LayersA / A2 / A3, which is why
 * those three appear in that order in Deploy.sol. */
export default [
    mirror,
    displacementMap, pixelDistortion, byteBend, slitScan,
    edgeGlow, blockCorrupt, partialGlitch, dataMosh, vhsTracking, halftoneRegions,
    pixelSort, freqMod,
];
//# sourceMappingURL=raster.js.map