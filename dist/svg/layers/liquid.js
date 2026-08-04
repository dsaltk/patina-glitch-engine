/* Liquid Flow — holographic water living on top of a perfectly still image.
 *
 * A seeded soft region mask makes the effect partial: only organic patches shed
 * water, the rest stays clean. Inside those patches the hard edges emit
 * iridescent wisps in five staggered generations — each born lying exactly on a
 * contour (displacement 0), drifting far along a coarse flow field as its
 * displacement grows, staying bright through most of the flight, then
 * dissolving as the next generation emerges. A faint pinned film marks the wet
 * edges. Only overlay light ever moves; the base image is never displaced.
 *
 * Entirely filter-side already in the original, so nothing here needed
 * redesigning for the SVG-only engine.
 */
import { fx, ix } from "../fmt.js";
import { SRC } from "../context.js";
const WISPS = 5;
const liquidFlow = {
    key: "liquidFlow",
    order: 10,
    additive: true,
    emit(ctx) {
        const { sw, sh } = ctx;
        const drift = ctx.n("liquidFlow", "warp", 55) / 100;
        const detail = ctx.n("liquidFlow", "detail", 45) / 100;
        const irid = ctx.n("liquidFlow", "fringe", 55) / 100;
        const holo = ctx.n("liquidFlow", "holo", 65) / 100;
        const mist = ctx.n("liquidFlow", "haze", 45) / 100;
        const speed = ctx.n("liquidFlow", "speed", 50) / 100;
        const fseed = Math.floor(ctx.n("liquidFlow", "seed", 7) * 7 + 3);
        const D = 24 + drift * 90; // wisp travel distance, px
        const bfW = 0.012 + detail * 0.02; // drift-path field scale
        const Tb = 8 - speed * 5.6; // wisp lifecycle
        const T = Tb * 0.4; // pinned shimmer tempo
        const lnSlope = 6 + holo * 8;
        const holoOp = 0.3 + holo * 0.45;
        const sat = 1.2 + irid * 2.2;
        const mix = irid * 0.55; // rainbow sheen over the image colours
        const mistOp = mist * 0.3;
        /* Centre weight for the region mask — water concentrates mid-frame. A
           nested SVG data URI is the only way to get a gradient into feImage. */
        const ctrURI = "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${ix(sw)}" height="${ix(sh)}">` +
            `<defs><radialGradient id="g" cx="50%" cy="50%" r="72%">` +
            `<stop offset="0.3" stop-color="#fff"/><stop offset="1" stop-color="#000"/>` +
            `</radialGradient></defs><rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#g)"/></svg>`);
        let chain = `<feConvolveMatrix in="SourceGraphic" order="3" preserveAlpha="true" kernelMatrix="0 -1 0 -1 4 -1 0 -1 0" result="edgRaw"/>` +
            `<feColorMatrix in="edgRaw" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 1 1 0 -0.10" result="hA"/>` +
            `<feComponentTransfer in="hA" result="hMask"><feFuncA type="linear" slope="${fx(lnSlope)}" intercept="0"/></feComponentTransfer>` +
            `<feComposite in="SourceGraphic" in2="hMask" operator="in" result="edgC0"/>` +
            `<feComponentTransfer in="edgC0" result="edgC">` +
            `<feFuncR type="linear" slope="1.05"/><feFuncG type="linear" slope="1.05"/><feFuncB type="linear" slope="1.05"/>` +
            `</feComponentTransfer>` +
            `<feTurbulence type="turbulence" baseFrequency="0.014 0.018" numOctaves="2" seed="${ix(fseed + 41)}" result="irN"/>` +
            `<feColorMatrix in="irN" type="hueRotate" values="0" result="irH">` +
            `<animate attributeName="values" values="0;360" dur="7s" repeatCount="indefinite" calcMode="linear"/></feColorMatrix>` +
            `<feColorMatrix in="irH" type="saturate" values="${fx(sat)}" result="irS"/>` +
            `<feComponentTransfer in="irS" result="irP">` +
            `<feFuncR type="linear" slope="0.95" intercept="0.25"/><feFuncG type="linear" slope="0.95" intercept="0.27"/>` +
            `<feFuncB type="linear" slope="0.95" intercept="0.32"/><feFuncA type="linear" slope="0" intercept="1"/>` +
            `</feComponentTransfer>` +
            `<feComposite in="irP" in2="hMask" operator="in" result="iriL"/>` +
            `<feComponentTransfer in="iriL" result="sheen">` +
            `<feFuncR type="linear" slope="${fx(mix)}"/><feFuncG type="linear" slope="${fx(mix)}"/>` +
            `<feFuncB type="linear" slope="${fx(mix)}"/><feFuncA type="linear" slope="0" intercept="0"/>` +
            `</feComponentTransfer>` +
            `<feComposite in="edgC" in2="sheen" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="holoL"/>` +
            `<feTurbulence type="fractalNoise" baseFrequency="0.006" numOctaves="2" seed="${ix(fseed + 57)}" result="rgn0"/>` +
            `<feColorMatrix in="rgn0" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.34 0.33 0.33 0 0" result="rgnA"/>` +
            `<feImage href="${ctrURI}" x="0" y="0" width="${ix(sw)}" height="${ix(sh)}" result="ctr0"/>` +
            `<feColorMatrix in="ctr0" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.34 0.33 0.33 0 0" result="ctrA"/>` +
            `<feComposite in="rgnA" in2="ctrA" operator="arithmetic" k1="1.6" k2="0" k3="0" k4="0" result="rgnC"/>` +
            `<feComponentTransfer in="rgnC" result="rgnM"><feFuncA type="linear" slope="6" intercept="-1.7"/></feComponentTransfer>` +
            `<feComposite in="holoL" in2="rgnM" operator="in" result="holoLg"/>` +
            `<feMorphology in="holoLg" operator="dilate" radius="0.7" result="holoFat"/>` +
            `<feTurbulence type="fractalNoise" baseFrequency="${fx(bfW, 4)}" numOctaves="1" seed="${ix(fseed)}" result="fw0"/>` +
            `<feComponentTransfer in="fw0" result="fw">` +
            `<feFuncR type="linear" slope="2.4" intercept="-0.7"/><feFuncG type="linear" slope="2.4" intercept="-0.7"/>` +
            `<feFuncB type="linear" slope="2.4" intercept="-0.7"/><feFuncA type="linear" slope="0" intercept="1"/>` +
            `</feComponentTransfer>` +
            `<feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="2" seed="${ix(fseed + 13)}" result="fj"/>` +
            `<feDisplacementMap in="holoLg" in2="fj" scale="0" xChannelSelector="R" yChannelSelector="G" result="pin0">` +
            `<animate attributeName="scale" values="0;3.5;0;-3.5;0" dur="${fx(T)}s" repeatCount="indefinite"/></feDisplacementMap>` +
            `<feComponentTransfer in="pin0" result="pin"><feFuncA type="linear" slope="0.3"/></feComponentTransfer>`;
        /* Five staggered generations: born ON the edge at scale 0, drifting far
           while staying bright, dissolving only at the end of the flight. */
        const mergeNodes = ['<feMergeNode in="pin"/>'];
        for (let i = 0; i < WISPS; i++) {
            const begin = -(i * Tb) / WISPS;
            const sc = [0, D * 0.3, D * 0.65, D * 1.05, D * 1.5, D * 1.9].map((v) => fx(v, 1)).join(";");
            chain +=
                `<feDisplacementMap in="holoFat" in2="fw" scale="0" xChannelSelector="R" yChannelSelector="G" result="wsp${i}0">` +
                    `<animate attributeName="scale" values="${sc}" dur="${fx(Tb)}s" begin="${fx(begin)}s" repeatCount="indefinite"/></feDisplacementMap>` +
                    `<feComponentTransfer in="wsp${i}0" result="wsp${i}"><feFuncA type="linear" slope="0" intercept="0">` +
                    `<animate attributeName="slope" values="0;0.95;0.95;0.85;0.5;0" dur="${fx(Tb)}s" begin="${fx(begin)}s" repeatCount="indefinite"/>` +
                    `</feFuncA></feComponentTransfer>`;
            mergeNodes.push(`<feMergeNode in="wsp${i}"/>`);
        }
        chain +=
            `<feMerge result="water">${mergeNodes.join("")}</feMerge>` +
                `<feGaussianBlur in="water" stdDeviation="2.2" result="mist0"/>` +
                `<feComponentTransfer in="mist0" result="mistL"><feFuncA type="linear" slope="${fx(mistOp)}"/></feComponentTransfer>` +
                `<feGaussianBlur in="water" stdDeviation="0.6" result="glow"/>` +
                `<feMerge result="waterFull"><feMergeNode in="glow"/><feMergeNode in="water"/></feMerge>` +
                `<feComponentTransfer in="waterFull" result="waterO"><feFuncA type="linear" slope="${fx(holoOp)}"/></feComponentTransfer>` +
                `<feMerge><feMergeNode in="mistL"/><feMergeNode in="waterO"/></feMerge>`;
        return {
            defs: `<filter id="liqFlow" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">${chain}</filter>`,
            /* The filter outputs only the water light, transparent elsewhere, and the
               layer screen-blends it — so staircase bars, noise grain and drips stay
               visible underneath instead of being buried by an opaque re-render. */
            overlay: `\n  <g data-l="liquidFlow" style="mix-blend-mode:screen" opacity="${fx(ctx.additive)}"><use href="${SRC}" filter="url(#liqFlow)"/></g>`,
        };
    },
};
export default [liquidFlow];
//# sourceMappingURL=liquid.js.map