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
 * The construction is split in two on purpose, and the split is load-bearing.
 * This used to be ONE filter with twelve <animate>s inside it — the hue cycle,
 * the shimmer, every wisp's flight and fade — and an animation inside a filter
 * dirties the whole graph every SMIL tick: seven turbulence octave-passes,
 * a convolve, a feImage and forty composites re-ran full-frame every frame,
 * which cost ~800ms per tick and froze whole compositions (measured: the
 * all-effects worst case went from 1.1 to 4.8 fps just removing this layer).
 *
 * Now the expensive light is STATIC and cached — the film element renders its
 * filter once — and the only filter that re-evaluates per tick is the wisp
 * graph, kept to one single-octave turbulence and a handful of composites.
 * The region gate moved out of the filter entirely: it is an element <mask>
 * (a native radialGradient multiplied by one thresholded noise rect), which
 * also retires the nested-SVG feImage hack that used to smuggle the gradient
 * in. The pinned shimmer, which displaced the film through a two-octave
 * turbulence per tick, is now an opacity breath on the film group — the
 * compositor pays for that, not the filter pipeline. The wisps keep their
 * per-pixel drift, and each generation carries a fixed hue step instead of
 * sampling the animated rainbow: the iridescence now lives across the
 * generations rather than across time. */
import { fx, ix } from "../fmt.js";
import { SRC } from "../context.js";
const WISPS = 5;
/* Eight directions, picked by seed. Integer-only — no trig, so Solidity
   reaches the same two numbers. Water mostly runs down, so the table is
   weighted that way rather than being a full compass. */
const LF_DIRS = [[0, 1], [1, 1], [-1, 1], [1, 1], [0, 1], [-1, 1], [1, 0], [-1, 0]];
/** The wisps' spread-states: [spread x D, brightness] — birth, mid-flight,
 *  dissolve. Each also travels D * (0.35 + spread * 0.45) along `dir`. */
export const LF_SPREADS = [[0.3, 0.95], [1.05, 0.85], [1.9, 0.5]];
export function planLiquidFlow(ctx) {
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
    /* How far each spread-state travels over its lifecycle: further the wider
       it has already spread, so the light is visibly leaving its contour. */
    const travel = LF_SPREADS.map(([s]) => Math.round(D * (0.35 + s * 0.45)));
    return { D, bfW, Tb, T, lnSlope, holoOp, sat, mix, mistOp, fseed, dir: LF_DIRS[fseed % 8], travel };
}
const liquidFlow = {
    key: "liquidFlow",
    order: 10,
    additive: true,
    emit(ctx) {
        const { sw, sh } = ctx;
        const { D, bfW, Tb, T, lnSlope, holoOp, sat, mix, mistOp, fseed, dir, travel } = planLiquidFlow(ctx);
        /* The shared edge extraction, verbatim in all four filters: the film shows
           the light at rest, the wisps displace the same light in flight.
    
           Every primitive is pinned to the PICTURE's bounds rather than the filter
           region. These filters run at 120% x 120% so the wisps have room to drift
           into, but the edge extraction has nothing to say out there: SourceGraphic
           is transparent beyond the artwork, so a convolution over that margin
           computes zeros at 44% of the total fill. Clipping it is exact, not a
           trade — the displacement downstream keeps the full region and can still
           carry light out into it.
    
           This is the layer's hot spot by a wide margin. Ablated on the built
           markup, neutering the four feConvolveMatrix calls took liquidFlow from
           10.1s to 1.8s; morphology was 15%, blur 49%, and all five turbulences
           together measured nothing at all. An earlier reading blamed morphology,
           but replacing it with a flood orphaned the edge chain feeding it, so
           Blink culled the convolve and the saving was booked to the wrong
           primitive. Ablate by clipping cost, not by cutting the graph. */
        const EDGE_BOX = ` x="0" y="0" width="${ix(sw)}" height="${ix(sh)}"`;
        const edge = `<feConvolveMatrix in="SourceGraphic" order="3" preserveAlpha="true" kernelMatrix="0 -1 0 -1 4 -1 0 -1 0"${EDGE_BOX} result="edgRaw"/>` +
            `<feColorMatrix in="edgRaw" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 1 1 0 -0.10"${EDGE_BOX} result="hA"/>` +
            `<feComponentTransfer in="hA"${EDGE_BOX} result="hMask"><feFuncA type="linear" slope="${fx(lnSlope)}" intercept="0"/></feComponentTransfer>` +
            `<feComposite in="SourceGraphic" in2="hMask" operator="in"${EDGE_BOX} result="edgC0"/>` +
            `<feComponentTransfer in="edgC0"${EDGE_BOX} result="edgC">` +
            `<feFuncR type="linear" slope="1.05"/><feFuncG type="linear" slope="1.05"/><feFuncB type="linear" slope="1.05"/>` +
            `</feComponentTransfer>`;
        /* The film: edge light plus the iridescent sheen, at a hue fixed from the
           seed. Everything here is static — this filter evaluates once and the
           renderer serves the cached result from then on. */
        const filmChain = edge +
            `<feTurbulence type="turbulence" baseFrequency="0.014 0.018" numOctaves="2" seed="${ix(fseed + 41)}" result="irN"/>` +
            `<feColorMatrix in="irN" type="hueRotate" values="${ix((fseed * 47) % 360)}" result="irH"/>` +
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
            `<feMorphology in="holoL" operator="dilate" radius="0.7" result="holoFat"/>` +
            `<feComponentTransfer in="holoFat"><feFuncA type="linear" slope="0.3"/></feComponentTransfer>`;
        /* The wisps, as STATIC spread-states rather than an animated filter.
           Even reduced to one turbulence, a filter with the flight animated inside
           it re-evaluated ~25 full-frame passes per tick and held the worst case
           at 1.5 fps (5.6 without the layer; measured, and discrete stepping does
           not help — the renderer re-evaluates per tick whether or not the sampled
           value changed). So no filter animates at all: each spread-state bakes
           the same edge light displaced along the same flow field at one fixed
           distance, evaluates once, and the FLIGHT is an opacity crossfade between
           the cached states — born tight on the contour, dissolving outward. Under
           the mist blur and screen blending, dissolve-advance reads as drift. The
           rainbow that used to rotate in time steps across the states instead. */
        /* [spread × D, brightness] — birth, mid-flight, dissolve; the amplitudes
           are the old fade curve sampled at those three points. */
        const SPREADS = LF_SPREADS;
        const wispDefs = SPREADS.map(([s, amp], i) => `<filter id="liqW${i}" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">` +
            edge +
            `<feMorphology in="edgC" operator="dilate" radius="0.7" result="holoFat"/>` +
            `<feTurbulence type="fractalNoise" baseFrequency="${fx(bfW, 4)}" numOctaves="1" seed="${ix(fseed)}" result="fw0"/>` +
            `<feComponentTransfer in="fw0" result="fw">` +
            `<feFuncR type="linear" slope="2.4" intercept="-0.7"/><feFuncG type="linear" slope="2.4" intercept="-0.7"/>` +
            `<feFuncB type="linear" slope="2.4" intercept="-0.7"/><feFuncA type="linear" slope="0" intercept="1"/>` +
            `</feComponentTransfer>` +
            `<feDisplacementMap in="holoFat" in2="fw" scale="${fx(D * s, 1)}" xChannelSelector="R" yChannelSelector="G" result="wsp"/>` +
            `<feColorMatrix in="wsp" type="hueRotate" values="${ix((fseed * 47 + i * 72) % 360)}" result="wspH"/>` +
            `<feGaussianBlur in="wspH" stdDeviation="${fx(0.6 + s, 1)}" result="wspB"/>` +
            `<feMerge result="water"><feMergeNode in="wspB"/><feMergeNode in="wspH"/></feMerge>` +
            `<feComponentTransfer in="water"><feFuncA type="linear" slope="${fx(holoOp * amp + mistOp * 0.3)}"/></feComponentTransfer>` +
            `</filter>`).join("");
        /* Rolling triangular pulses, one per state, staggered a third of the
           lifecycle apart: at any moment one state fades in as the previous fades
           out, which is the crossfade that stands in for the five staggered
           generations. Opacity on a promoted group is compositor work — the
           cached state rasters are never re-evaluated. */
        const wispPulse = (i) => 
        /* Born at zero, dies at zero, and staggered by `begin` — the same offset
         * the travel below uses.
         *
         * This used to hold its opacity through the loop point: the values were a
         * rotation of (1, 0.15, 0.55) with no `begin`, so state 0 sat at FULL
         * opacity at t=0 and t=Tb, which is exactly when its travel snaps from
         * the far end back to the contour. The drift therefore ran, stopped dead
         * and restarted from where it began, once per cycle — measured as a 50%
         * frame change against a 28% mean, one spike every 5.2s.
         *
         * A state that is invisible at its own boundary cannot show the reset.
         * The stagger then has to come from `begin` rather than from rotating the
         * values, so that the fade and the travel share a phase; rotating the
         * values moved the pulse but not the transform, which is how the two came
         * apart. Three triangles a third of a cycle apart still sum to roughly
         * constant light, which is the crossfade this layer is built on. */
        `<animate attributeName="opacity" values="0;${fx(ctx.additive)};0" ` +
            `dur="${fx(Tb)}s" begin="${fx(-(Tb * i) / 3, 2)}s" repeatCount="indefinite"/>`;
        /* The region gate, as elements in a mask rather than primitives in the
           filters: a native radialGradient (which feImage could only reach through
           a nested-SVG data URI) times one thresholded noise rect. Static, so it
           rasterizes once — and it gates BOTH overlay groups, so the two halves of
           the water always agree on where the frame is wet. */
        const maskDefs = `<radialGradient id="liqCtr" cx="50%" cy="50%" r="72%">` +
            `<stop offset="0.3" stop-color="#fff"/><stop offset="1" stop-color="#000"/>` +
            `</radialGradient>` +
            `<filter id="liqRegF" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
            `<feTurbulence type="fractalNoise" baseFrequency="0.006" numOctaves="2" seed="${ix(fseed + 57)}" result="rgn0"/>` +
            `<feColorMatrix in="rgn0" type="matrix" values="0.34 0.33 0.33 0 0  0.34 0.33 0.33 0 0  0.34 0.33 0.33 0 0  0 0 0 0 1" result="rgnL"/>` +
            /* The old in-filter gate was threshold(6 · 1.6·noise·centre − 1.7) on
               alpha; here the multiply blend supplies noise·centre as luminance, so
               the 1.6 folds into the slope: 9.6 = 6 × 1.6, same cut. */
            `<feComponentTransfer in="rgnL">` +
            `<feFuncR type="linear" slope="9.6" intercept="-1.7"/><feFuncG type="linear" slope="9.6" intercept="-1.7"/>` +
            `<feFuncB type="linear" slope="9.6" intercept="-1.7"/>` +
            `</feComponentTransfer></filter>` +
            `<mask id="liqM" maskUnits="userSpaceOnUse" x="0" y="0" width="${ix(sw)}" height="${ix(sh)}">` +
            `<g><rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#liqCtr)"/>` +
            `<rect width="${ix(sw)}" height="${ix(sh)}" filter="url(#liqRegF)" style="mix-blend-mode:multiply"/></g>` +
            `</mask>`;
        return {
            defs: maskDefs + wispDefs +
                `<filter id="liqFilm" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">${filmChain}</filter>`,
            /* Every filter here outputs only water light, transparent elsewhere, and
               the layer screen-blends it — so staircase bars, noise grain and drips
               stay visible underneath instead of being buried by an opaque
               re-render. The film's shimmer is an opacity breath on the group: what
               used to be a two-octave displacement per tick is now a compositor
               fade over a cached raster. will-change keeps every animated group off
               the shared document layer. */
            overlay: `\n  <g data-l="liquidFlow" mask="url(#liqM)" style="mix-blend-mode:screen;will-change:opacity" opacity="${fx(ctx.additive)}">` +
                `<animate attributeName="opacity" values="${fx(ctx.additive)};${fx(ctx.additive * 0.55)};${fx(ctx.additive)}" dur="${fx(T)}s" repeatCount="indefinite"/>` +
                `<use href="${SRC}" filter="url(#liqFilm)"/></g>` +
                SPREADS.map((_, i) => {
                    /* The wisps TRAVEL, they do not only crossfade.
                     *
                     * The flight was three static spread-states dissolving into one
                     * another, on the theory that dissolve-advance would read as drift
                     * under the blur. It does not — it reads as a pulse, and the water
                     * looked frozen. Each state now also translates along a seeded flow
                     * direction over its own lifecycle, further the wider it has already
                     * spread, so the light is visibly leaving the contour it was born on.
                     *
                     * The transform is on the GROUP, outside the filter: the state's
                     * raster is cached and the compositor moves it, which is the same
                     * trick the melt family uses. Animating inside the filter would
                     * re-evaluate the whole graph every tick — the exact cost this
                     * layer was restructured to escape. */
                    return `\n  <g data-l="liquidFlow" mask="url(#liqM)" style="mix-blend-mode:screen;will-change:opacity,transform" opacity="${fx(ctx.additive)}">` +
                        wispPulse(i) +
                        `<animateTransform attributeName="transform" type="translate" ` +
                        `values="0,0;${ix(dir[0] * travel[i])},${ix(dir[1] * travel[i])}" ` +
                        `dur="${fx(Tb)}s" begin="${fx(-(Tb * i) / 3, 2)}s" repeatCount="indefinite"/>` +
                        `<use href="${SRC}" filter="url(#liqW${i})"/></g>`;
                }).join(""),
        };
    },
};
export default [liquidFlow];
//# sourceMappingURL=liquid.js.map