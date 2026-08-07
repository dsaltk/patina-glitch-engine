/* Glow / Bloom, Liquid Glow and Oil Slick — the three light-emitting overlays.
 *
 * Each outputs ONLY light (transparent elsewhere) and screen-blends it over
 * whatever is beneath, so effects rendering earlier in the stack stay visible
 * under them instead of being buried by an opaque re-render of the base image.
 */
import { fx, ix } from "../fmt.js";
import { SRC } from "../context.js";
/* Liquid Glow's tint used to come from the image's dominant hue, computed by a
 * canvas pass that snapped the circular mean to one of these three. Since the
 * result was always one of three anyway, rolling it from the parameters gives
 * the same visual vocabulary, drops a whole pixel-analysis pass, and — the part
 * that matters here — is reproducible in Solidity, which cannot decode a PNG. */
const TINTS = ["rgb(0,229,255)", "rgb(255,64,180)", "rgb(255,214,64)"];
/** Small deterministic hash over the layer's own parameters. Liquid Glow has no
 *  seed param, so its identity has to come from the values generateLevel
 *  already chose. */
function tintFor(ctx, key) {
    let h = 0x811c9dc5;
    for (const [k, v] of Object.entries(ctx.params(key))) {
        for (const ch of k)
            h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
        h = Math.imul(h ^ (typeof v === "number" ? v | 0 : v.length), 0x01000193) >>> 0;
    }
    return TINTS[h % TINTS.length];
}
/* Contours of the picture as displayed. Reading SRC drew the contours of an
   image the chain has already moved — with Slit Scan on, lines boiling where
   the wave used to be. */
const liquidGlow = {
    key: "liquidGlow",
    order: 13,
    additive: true,
    samplesTreated: true,
    emit(ctx) {
        const { sw, sh } = ctx;
        const flow = ctx.n("liquidGlow", "flow", 25);
        const wiggle = ctx.n("liquidGlow", "wiggle", 45);
        const bands = Math.max(3, Math.round(ctx.n("liquidGlow", "bands", 6)));
        const glow = ctx.n("liquidGlow", "glow", 55);
        const speed = ctx.n("liquidGlow", "speed", 50) || 50;
        const dispFlow = flow * 0.4; // static warp: how far contours sit off the edges
        const dispWig = 2 + wiggle * 0.42; // animated warp: the movement range
        const slope = 2 + (glow / 100) * 9; // contour brightness
        const blur = Math.max(sw, sh) * 0.004 + 0.4;
        /* Brisk boil: the seed sweeps a wide range quickly so motion reads from the
           first frame, and the wide range keeps each loop's reset a small step. */
        const dDis = 240 / speed;
        /* N evenly spaced posterize steps produce N brightness bands, and a contour
           appears at each boundary. */
        const table = Array.from({ length: bands }, (_, i) => fx(i / (bands - 1), 3)).join(" ");
        /* The contour extraction depends only on the static source, so it sits
           ABOVE the animation in the chain and the browser caches it. The lines are
           then displaced twice — a static warp (Flow) and an animated one (Wiggle)
           — which keeps Flow, Wiggle and Speed independent axes. */
        const defs = `<filter id="liquidGlow" x="-12%" y="-12%" width="124%" height="124%" color-interpolation-filters="sRGB">` +
            `<feComponentTransfer in="SourceGraphic" result="post">` +
            `<feFuncR type="discrete" tableValues="${table}"/>` +
            `<feFuncG type="discrete" tableValues="${table}"/>` +
            `<feFuncB type="discrete" tableValues="${table}"/></feComponentTransfer>` +
            `<feConvolveMatrix in="post" order="3" preserveAlpha="true" kernelMatrix="0 -1 0 -1 4 -1 0 -1 0" result="edgeRaw"/>` +
            `<feColorMatrix in="edgeRaw" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 1 1 0 0" result="edgeA"/>` +
            `<feComponentTransfer in="edgeA" result="edgeMask"><feFuncA type="linear" slope="${fx(slope)}" intercept="0"/></feComponentTransfer>` +
            `<feFlood flood-color="${tintFor(ctx, "liquidGlow")}" result="tint"/>` +
            `<feComposite in="tint" in2="edgeMask" operator="in" result="lines"/>` +
            `<feTurbulence type="fractalNoise" baseFrequency="0.018 0.024" numOctaves="1" seed="9" result="disStat"/>` +
            `<feDisplacementMap in="lines" in2="disStat" scale="${fx(dispFlow, 1)}" xChannelSelector="R" yChannelSelector="G" result="linesBase"/>` +
            `<feTurbulence type="fractalNoise" baseFrequency="0.014 0.02" numOctaves="1" seed="1" result="disAnim">` +
            `<animate attributeName="seed" values="1;60" dur="${fx(dDis, 1)}s" repeatCount="indefinite" calcMode="linear"/></feTurbulence>` +
            `<feDisplacementMap in="linesBase" in2="disAnim" scale="${fx(dispWig, 1)}" xChannelSelector="R" yChannelSelector="G" result="linesWarp"/>` +
            `<feGaussianBlur in="linesWarp" stdDeviation="${fx(blur)}" result="linesBlur"/>` +
            `<feMerge><feMergeNode in="linesBlur"/><feMergeNode in="linesWarp"/></feMerge></filter>`;
        return {
            defs,
            overlay: `\n  <g data-l="liquidGlow" style="mix-blend-mode:screen" opacity="${fx(ctx.additive)}"><use href="${ctx.src}" filter="url(#liquidGlow)"/></g>`,
        };
    },
};
/* Oil Slick — iridescent rings expanding out of the picture's own edges.
 *
 * The worker took a Sobel edge map, ran a two-pass chamfer distance transform
 * over it, and displaced rings along the distance gradient — then baked six
 * phase frames with the rings drifted one step further out, and flipped between
 * them. A distance transform is a sequential scan and no filter primitive can
 * accumulate along a scanline, so the exact field is out of reach.
 *
 * What is reachable is the ring structure, from the one spatial operator SVG
 * has: dilate the edge mask to radius r, dilate it again to r + w, and the
 * difference is an annulus of everything between r and r + w of an edge. A
 * stack of those is a quantised distance field — coarser than the chamfer, but
 * rings all the same. Animating the radii then gives the outward drift for
 * free, continuously, where the original had six discrete frames.
 *
 * What was here traced edges and cycled their hue, which is the colour half of
 * the effect and none of the geometry: no rings, no drift, and four of the six
 * parameters — Edges, Spread, Ripple and Seed — never read at all.
 */
const oilSlick = {
    key: "oilSlick",
    order: 9,
    additive: true,
    emit(ctx) {
        const { scale } = ctx;
        const coverage = ctx.n("oilSlick", "coverage", 55);
        const spread = ctx.n("oilSlick", "spread", 50);
        const ripple = ctx.n("oilSlick", "ripple", 55);
        const shimmer = ctx.n("oilSlick", "shimmer", 60);
        const flicker = ctx.n("oilSlick", "flicker", 55);
        const seed = ctx.n("oilSlick", "seed", 11) || 11;
        if (shimmer <= 0)
            return {};
        /* Edge-detect the source directly, with no posterize: smooth gradients stay
           dark so the lines trace only real hard steps. A filter-side posterize
           would band every gradient and halo the skies — exactly what an
           edge-following look has to avoid.
    
           Edges (coverage) sets how much qualifies: a steeper slope against a lower
           pivot lets weaker steps through, so the rings spread over more of the
           picture rather than clinging to the hardest outlines. */
        const slope = 4 + (coverage / 100) * 26;
        const pivot = 0.16 - (coverage / 100) * 0.11;
        /* Ring geometry. Spread is how far the outermost ring reaches from its
           edge; Ripple is how tightly they are packed inside that reach. */
        /* How far the field carries from an edge, and so how much of the frame the
           rings can move across. This was 1-10px, which put every ring in a thin
           collar and left the rest of the picture perfectly still — the effect
           measured as barely animated because almost nothing was animating. */
        const reach = Math.max(2, Math.floor((2 + (spread / 100) * 28) * scale));
        const fk = flicker / 100;
        /* Patch mask, pivoted so alpha >= 0.35 stays fully lit: low Flicker leaves
           nearly everything on, high Flicker cuts deep dark patches. */
        const fslope = 1.2 + fk * 6;
        const fint = 1 - fslope * 0.35;
        /* Integer percent before the additive scale. Computed as a float,
           0.35 + 0.3 * 0.65 lands a hair under 0.545 in binary and rounds to 0.54
           where exact arithmetic gives 0.55 — a difference the contract cannot
           reproduce, and the engine is the reference. */
        const opPct = Math.min(100, 55 + Math.floor((shimmer * 45) / 100));
        const s1 = Math.floor(seed % 90) + 5;
        let defs = `<filter id="oilIri" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">` +
            `<feConvolveMatrix in="SourceGraphic" order="3" preserveAlpha="true" kernelMatrix="0 -1 0 -1 4 -1 0 -1 0" result="edgeRaw"/>` +
            `<feColorMatrix in="edgeRaw" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 1 1 0 0" result="edgeA"/>` +
            `<feComponentTransfer in="edgeA" result="edgeMask">` +
            `<feFuncA type="linear" slope="${fx(slope)}" intercept="${fx(-slope * pivot)}"/></feComponentTransfer>`;
        /* The rings.
         *
         * A blur of the edge mask IS a distance field: alpha falls off with
         * distance from the nearest edge, smoothly, in one primitive. Running a
         * periodic transfer over that alpha turns the falloff into concentric
         * bands — rings, from one blur and one table, and a smoother field than the
         * chamfer's quantised stand-in would have been.
         *
         * Stacked dilations were the first attempt and are the obvious reading of
         * "annulus between two radii". They are also unusable: dilate is the
         * expensive primitive, and any animation anywhere in a filter re-runs the
         * whole graph, so animating the radii to drift the rings outward cost 1.5
         * to 2 SECONDS a frame at 360x475. The geometry is static for that reason;
         * the motion in this layer is the hue cycle and the flicker, both of which
         * are transfers and cost nothing.
         */
        /* Rings born at an edge, travelling outward, fading as they go.
         *
         * The blurred edge mask is a distance field: alpha is 1 against an edge and
         * falls to 0 at the limit of the reach. A transfer over that alpha is
         * therefore a function OF DISTANCE, and animating its phase slides every
         * band away from the edge. Animating feMorphology radius would do the same
         * thing and is unusable — dilate is the expensive primitive and any
         * animation re-runs the graph, at 1.5-2 SECONDS a frame.
         *
         * Two things make it travel rather than flash, and the first version had
         * neither:
         *
         * The profile is a smooth triangle sampled eight times per ring, shifted an
         * eighth of a period per keyframe. Interpolating between two SQUARE
         * patterns does not slide a band — it fades one down while fading its
         * neighbour up, which reads as strobing. A smooth bump moved a small
         * fraction of its own width interpolates into something very close to a
         * translation.
         *
         * And each value is scaled by its own alpha, so a ring is brightest at the
         * edge where it is born and dims to nothing as it reaches the far end of
         * the field. Without that the rings arrive at full strength and vanish at a
         * hard boundary, which is the other half of what read as flashing. */
        const rings = Math.max(2, Math.min(5, 2 + Math.floor((ripple * 3) / 100)));
        const STEPS = 8;
        const n = rings * STEPS + 1;
        const keys = [];
        for (let f = 0; f <= STEPS; f++) {
            const row = [];
            for (let i = 0; i < n; i++) {
                const u = Math.floor((i * 1000) / (n - 1)); // alpha, 1000 at the edge
                const ph = (u * rings + Math.floor((f * 1000) / STEPS)) % 1000;
                let tri = ph < 500 ? ph * 2 : (1000 - ph) * 2; // 0..1000
                /* Squared, which narrows the bright part of each band and crisps the
                   ring without making the profile a step — a step cannot be
                   interpolated between phases without strobing. */
                tri = Math.floor((tri * tri) / 1000);
                /* Rounded to hundredths as an integer. Left as v/1000 the float lands
                   a hair under a half-count and rounds the other way from the
                   contract's exact arithmetic — 0.57 against 0.58. */
                /* Decays toward the far end, but from a floor: scaling straight by
                   alpha made a ring lose most of its brightness in the first third of
                   its travel and the motion vanished with it. */
                const v = Math.floor((tri * (300 + Math.floor((u * 700) / 1000))) / 1000);
                row.push(fx(Math.round(v / 10) / 100, 2));
            }
            keys.push(row.join(" "));
        }
        /* Slow: a whole ring period takes seconds to cross the field. */
        const rdur = Math.max(120, 620 - Math.floor((ripple * 380) / 100));
        defs +=
            `<feGaussianBlur in="edgeMask" stdDeviation="${fx(reach / 2, 1)}" result="field"/>` +
                `<feComponentTransfer in="field" result="rings">` +
                `<feFuncA type="table" tableValues="${keys[0]}">` +
                `<animate attributeName="tableValues" values="${keys.join(";")}" ` +
                `dur="${fx(rdur / 100, 2)}s" calcMode="linear" repeatCount="indefinite"/>` +
                `</feFuncA></feComponentTransfer>`;
        defs +=
            `<feTurbulence type="turbulence" baseFrequency="0.013 0.017" numOctaves="2" seed="${ix(s1)}" result="iriN"/>` +
                `<feColorMatrix in="iriN" type="hueRotate" values="0" result="iriH">` +
                `<animate attributeName="values" values="0;360" dur="8s" repeatCount="indefinite" calcMode="linear"/></feColorMatrix>` +
                `<feColorMatrix in="iriH" type="saturate" values="3.4" result="iriS"/>` +
                `<feComponentTransfer in="iriS" result="iriP">` +
                `<feFuncR type="linear" slope="1.3" intercept="0.12"/><feFuncG type="linear" slope="1.3" intercept="0.14"/>` +
                `<feFuncB type="linear" slope="1.3" intercept="0.2"/><feFuncA type="linear" slope="1.4" intercept="0.15"/>` +
                `</feComponentTransfer>` +
                /* Clipped to the rings, not merely modulated by them. Letting the
                   iridescence sit at a floor across the whole frame was tried and washes
                   out: high-frequency colour everywhere averages to a flat tint and the
                   ring structure stops reading. The rings ARE the effect. */
                `<feComposite in="iriP" in2="rings" operator="in" result="lines"/>` +
                /* A STATIC patch mask. Its seed used to animate on calcMode="discrete",
                   which blinks whole patches on and off — and under hard-light a blinking
                   patch over a dark pixel reads as a neon flash. The only motion in this
                   layer is now the ring drift and the hue cycle, both continuous: the
                   effect is born at an edge and travels, and nothing strobes. */
                `<feTurbulence type="fractalNoise" baseFrequency="0.01 0.014" numOctaves="1" seed="${ix(s1 % 40)}" result="fpn"/>` +
                `<feColorMatrix in="fpn" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.34 0.33 0.33 0 0" result="fpa"/>` +
                `<feComponentTransfer in="fpa" result="fmask"><feFuncA type="linear" slope="${fx(fslope)}" intercept="${fx(fint)}"/></feComponentTransfer>` +
                `<feComposite in="lines" in2="fmask" operator="in" result="linesFl"/>` +
                `<feGaussianBlur in="linesFl" stdDeviation="0.5" result="soft"/>` +
                `<feMerge><feMergeNode in="soft"/><feMergeNode in="linesFl"/></feMerge></filter>`;
        return {
            defs,
            overlay: /* hard-light, not screen. Screen only ADDS, so over a bright saturated
                 picture it clips to white and the rings vanish — the effect measured
                 as barely animated because two thirds of the frame could not receive
                 it. hard-light darkens where the ring is dark and lights where it is
                 light, so the iridescence reads across the whole tonal range. */ `\n  <g data-l="oilSlick" style="mix-blend-mode:hard-light"><use href="${SRC}" filter="url(#oilIri)" opacity="${fx((opPct * ctx.additive) / 100, 2)}"/></g>`,
        };
    },
};
const glowBloom = {
    key: "glowBloom",
    /* Order 15: last, so the bloom screens over every overlay rather than being
       buried beneath the melt drips, streams and staircase bars. */
    order: 15,
    additive: true,
    /* The bloom is luminance-gated, so it has to gate on the luminance that is
       actually on screen. It still cannot reach the overlays painted above the
       base picture — that would need the composited frame as a filter input, and
       a filter cannot be handed a second image — but blooming the treated
       picture is the closest thing available, and blooming SRC was not even
       that: with Slit Scan on, the halo sat where the highlights were before the
       wave moved. */
    samplesTreated: true,
    emit(ctx) {
        const { scale } = ctx;
        const r = ctx.n("glowBloom", "radius", 15) * scale * 0.5;
        const intPct = ctx.n("glowBloom", "intensity", 60) / 100;
        const op = Math.min(1, intPct * 1.4) * ctx.additive;
        const opSharp = Math.min(1, intPct * 0.7) * ctx.additive;
        const tNorm = ctx.n("glowBloom", "threshold", 80) / 255;
        /* Luminance-gated bloom that keeps the ORIGINAL RGB of bright pixels, with
           only the alpha thresholded by brightness. Per-channel clipping is what
           used to shift saturated colours — pink drips came out red — so it is
           avoided here. */
        const lumaMask = `<feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.299 0.587 0.114 0 ${fx(-tNorm, 3)}" result="m"/>` +
            `<feComponentTransfer in="m" result="mask"><feFuncA type="linear" slope="8" intercept="0"/></feComponentTransfer>` +
            `<feComposite in="SourceGraphic" in2="mask" operator="in" result="bright"/>`;
        const defs = `<filter id="glowFilter" color-interpolation-filters="sRGB" x="-30%" y="-30%" width="160%" height="160%">` +
            `${lumaMask}<feGaussianBlur in="bright" stdDeviation="${fx(r)}"/></filter>` +
            `<filter id="glowFilterSharp" color-interpolation-filters="sRGB" x="-20%" y="-20%" width="140%" height="140%">` +
            `${lumaMask}<feGaussianBlur in="bright" stdDeviation="${fx(r * 0.4)}"/></filter>`;
        return {
            defs,
            overlay: 
            /* One newline for the emission, not one per element: the second <use>
               runs on so the markup matches the contract byte for byte and the
               differential harness can see this layer at all. */
            `\n  <use href="${ctx.src}" style="mix-blend-mode:screen" filter="url(#glowFilter)" opacity="${fx(op)}"/>` +
                `<use href="${ctx.src}" style="mix-blend-mode:screen" filter="url(#glowFilterSharp)" opacity="${fx(opSharp)}"/>`,
        };
    },
};
export { ix };
export default [oilSlick, liquidGlow, glowBloom];
//# sourceMappingURL=glow.js.map