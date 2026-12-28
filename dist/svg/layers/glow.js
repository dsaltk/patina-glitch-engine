/* Glow / Bloom and Liquid Glow — the light-emitting overlays.
 *
 * Each outputs ONLY light (transparent elsewhere) and screen-blends it over
 * whatever is beneath, so effects rendering earlier in the stack stay visible
 * under them instead of being buried by an opaque re-render of the base image.
 */
import { fx, fxDiv, ix } from "../fmt.js";
import { SRC } from "../context.js";
/* Liquid Glow's tint used to come from the image's dominant hue, computed by a
 * canvas pass that snapped the circular mean to one of these three. Since the
 * result was always one of three anyway, choosing it gives the same visual
 * vocabulary, drops a whole pixel-analysis pass, and — the part that matters
 * here — is reproducible in Solidity, which cannot decode a PNG.
 *
 * It is a parameter of its own, `color`, rolled by the presets. It used to be
 * a hash of every other parameter, which kept it deterministic but tied it to
 * all of them: nudging Flow or Wiggle in the tool jumped the lines to another
 * colour, and since the presets leave most of those at their defaults, nearly
 * every Hard and Extreme piece came out the same tint. The contract also
 * hashed a different formula, so on chain the colour could disagree with the
 * tool. Order matches the option list: cyan, pink, gold. */
export const LIQUID_TINTS = {
    cyan: "rgb(0,229,255)",
    pink: "rgb(255,64,180)",
    gold: "rgb(255,214,64)",
};
export function planLiquidGlow(ctx) {
    const { sw, sh } = ctx;
    const flow = ctx.n("liquidGlow", "flow", 25);
    const wiggle = ctx.n("liquidGlow", "wiggle", 45);
    const bands = Math.max(3, Math.round(ctx.n("liquidGlow", "bands", 6)));
    const glow = ctx.n("liquidGlow", "glow", 55);
    const speed = ctx.n("liquidGlow", "speed", 50) || 50;
    const dispFlow = flow * 0.4; // static warp: how far contours sit off the edges
    const dispWig = 2 + wiggle * 0.42; // animated warp: the movement range
    const slope = 2 + (glow / 100) * 9; // contour brightness
    /* The light around the lines, twice as wide at the top of the slider as at
       the bottom: (0.3% + Glow x 0.005%) of the long side, + 0.4. */
    const blur = (Math.max(sw, sh) * (60 + glow)) / 20000 + 0.4;
    /* How solid the lines are. The slope alone cannot say it: a posterised edge
       is a jump of a third of the range or more, which clamps to full at any
       slope, so Glow 12 and Glow 100 drew the same line. */
    const solid = 220 + Math.floor((glow * 78) / 10);
    /* Brisk boil: the seed sweeps a wide range quickly so motion reads from the
       first frame, and the wide range keeps each loop's reset a small step. */
    const dDis = 240 / speed;
    return { dispFlow, dispWig, slope, blur, dDis, bands, solid, tint: LIQUID_TINTS[ctx.s("liquidGlow", "color", "cyan")] ?? LIQUID_TINTS.cyan };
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
        const { dispFlow, dispWig, slope, blur, dDis, bands, tint, solid } = planLiquidGlow(ctx);
        /* N evenly spaced posterize steps produce N brightness bands, and a contour
           appears at each boundary. */
        const table = Array.from({ length: bands }, (_, i) => fx(i / (bands - 1), 3)).join(" ");
        /* The lines are displaced twice — a static warp (Flow) and an animated
           one (Wiggle) — which keeps Flow, Wiggle and Speed independent axes.
    
           Everything up to the static warp is its own filter, lgStat, on a
           promoted element, and the animated one reads it as SourceGraphic. This
           used to be one filter on the belief that the browser caches what sits
           above the animation in a graph. It does not: an animated filter re-runs
           its whole graph every SMIL tick, and here the graph's input is #srcTF —
           the treated picture with Mirror's reflections, Block Corrupt and
           Halftone in it — so every tick repainted all of that and extracted its
           contours again. That was 54 ms a frame on its own on a retina Extreme
           token. A promoted child is rasterised once and kept, and a filter on
           its parent reads that raster: the same frame is now the cost of the
           wiggle, and the picture is identical. The child's will-change is the
           cache; without it nothing is saved. */
        const region = `x="-12%" y="-12%" width="124%" height="124%" color-interpolation-filters="sRGB"`;
        const defs = `<filter id="lgStat" ${region}>` +
            `<feComponentTransfer in="SourceGraphic" result="post">` +
            `<feFuncR type="discrete" tableValues="${table}"/>` +
            `<feFuncG type="discrete" tableValues="${table}"/>` +
            `<feFuncB type="discrete" tableValues="${table}"/></feComponentTransfer>` +
            `<feConvolveMatrix in="post" order="3" preserveAlpha="true" kernelMatrix="0 -1 0 -1 4 -1 0 -1 0" result="edgeRaw"/>` +
            `<feColorMatrix in="edgeRaw" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 1 1 0 0" result="edgeA"/>` +
            `<feComponentTransfer in="edgeA" result="edgeMask"><feFuncA type="linear" slope="${fx(slope)}" intercept="0"/></feComponentTransfer>` +
            `<feFlood flood-color="${tint}" flood-opacity="${fxDiv(solid, 1000, 3)}" result="tint"/>` +
            `<feComposite in="tint" in2="edgeMask" operator="in" result="lines"/>` +
            `<feTurbulence type="fractalNoise" baseFrequency="0.018 0.024" numOctaves="1" seed="9" result="disStat"/>` +
            `<feDisplacementMap in="lines" in2="disStat" scale="${fx(dispFlow, 1)}" xChannelSelector="R" yChannelSelector="G" result="linesBase"/></filter>` +
            `<filter id="liquidGlow" ${region}>` +
            /* baseFrequency, not seed. A turbulence seed is an integer that selects a
               whole uncorrelated noise field, so "interpolating" it does nothing
               between crossings and then swaps the field entirely: stepped through
               real frames this held perfectly still and then teleported ~40% of the
               picture, twelve times a second. That is what read as glitching.
               Frequency IS continuous, so the field churns smoothly — the same boil
               the seed sweep was reaching for, at a steady ~4% of pixels per frame.
               Three values rather than two so it eases back rather than snapping at
               the loop point.
      
               begin 0.05s, not the default 0: begun at time zero, Chromium does not
               repaint this filter for the whole first cycle. The glow sat frozen for
               4.8 s at Speed 50 (12 s at Speed 20) and only started to boil at the
               first repeat; recorded from the compositor, a twentieth of a second
               later it moves from the first frames. */
            `<feTurbulence type="fractalNoise" baseFrequency="0.014 0.02" numOctaves="1" seed="1" result="disAnim">` +
            `<animate attributeName="baseFrequency" values="0.014 0.02;0.0165 0.0235;0.014 0.02" dur="${fx(dDis, 1)}s" begin="0.05s" repeatCount="indefinite" calcMode="linear"/></feTurbulence>` +
            `<feDisplacementMap in="SourceGraphic" in2="disAnim" scale="${fx(dispWig, 1)}" xChannelSelector="R" yChannelSelector="G" result="linesWarp"/>` +
            `<feGaussianBlur in="linesWarp" stdDeviation="${fx(blur)}" result="linesBlur"/>` +
            /* The merge is cut to the frame. The region keeps its margin, because
               lgStat's static warp parks lines past the edge and the wiggle pulls
               them back; but this filter re-runs over its whole region on every
               SMIL tick, and nothing past the frame is ever shown (the root <svg>
               clips it). A subregion on the last primitive is what Chromium asks
               its inputs for, so the turbulence, the warp and the blur now cover
               the frame plus what each reaches for, not 1.54x it: the same pixels
               inside the frame (diff 0), live x4 65 -> 45 ms a frame.
      
               Do NOT do the same to lgStat's convolution: a subregion on
               feConvolveMatrix smaller than its input changed 6.7% of the frame's
               channel values (mean 5 / 255) even with a ring of transparent
               margin left round the picture. */
            `<feMerge x="0" y="0" width="${ix(ctx.sw)}" height="${ix(ctx.sh)}"><feMergeNode in="linesBlur"/><feMergeNode in="linesWarp"/></feMerge></filter>`;
        return {
            defs,
            overlay: `\n  <g data-l="liquidGlow" style="mix-blend-mode:screen" opacity="${fxDiv(ctx.additive, 1000, 3)}"><g filter="url(#liquidGlow)"><g style="will-change:transform"><use href="${ctx.srcFull}" filter="url(#lgStat)"/></g></g></g>`,
        };
    },
};
/** Glow / Bloom's blur radius, threshold and the two passes' opacities
 *  BEFORE the additive share, which the caller applies. */
export function planGlowBloom(ctx) {
    const { scale } = ctx;
    const r = ctx.n("glowBloom", "radius", 15) * scale * 0.5;
    /* Opacities in ten-thousandths, integers: intensity (a percent) x1.4 and
       x0.7, capped at full. The additive share multiplies in later, and the
       product is rounded once, as the contract does. */
    const intensity = ctx.n("glowBloom", "intensity", 60);
    const op = Math.min(10000, intensity * 140);
    const opSharp = Math.min(10000, intensity * 70);
    const tNorm = ctx.n("glowBloom", "threshold", 80) / 255;
    return { r, op, opSharp, tNorm };
}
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
        const plan = planGlowBloom(ctx);
        const { r, tNorm } = plan;
        /* ten-thousandths x thousandths: one exact fraction over 1e7 */
        const op = fxDiv(plan.op * ctx.additive, 10000000, 2);
        const opSharp = fxDiv(plan.opSharp * ctx.additive, 10000000, 2);
        /* Luminance-gated bloom that keeps the ORIGINAL RGB of bright pixels, with
           only the alpha thresholded by brightness. Per-channel clipping is what
           used to shift saturated colours — pink drips came out red — so it is
           avoided here. */
        const lumaMask = `<feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.299 0.587 0.114 0 ${fx(-tNorm, 3)}" result="m"/>` +
            `<feComponentTransfer in="m" result="mask"><feFuncA type="linear" slope="8" intercept="0"/></feComponentTransfer>` +
            `<feComposite in="SourceGraphic" in2="mask" operator="in" result="bright"/>`;
        const defs = 
        /* Frame-sized, like the look filters: the halo past the edge is never
           shown, and what lights the inside is inside. */
        `<filter id="glowFilter" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">` +
            `${lumaMask}<feGaussianBlur in="bright" stdDeviation="${fx(r)}"/></filter>` +
            `<filter id="glowFilterSharp" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">` +
            `${lumaMask}<feGaussianBlur in="bright" stdDeviation="${fx(r * 0.4)}"/></filter>`;
        return {
            defs,
            overlay: 
            /* One newline for the emission, not one per element: the second <use>
               runs on so the markup matches the contract byte for byte and the
               differential harness can see this layer at all. */
            `\n  <use href="${ctx.src}" style="mix-blend-mode:screen" filter="url(#glowFilter)" opacity="${op}"/>` +
                `<use href="${ctx.src}" style="mix-blend-mode:screen" filter="url(#glowFilterSharp)" opacity="${opSharp}"/>`,
        };
    },
};
export { ix };
export default [liquidGlow, glowBloom];
//# sourceMappingURL=glow.js.map