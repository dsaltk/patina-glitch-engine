/* CRT Static and Scan Lines.
 *
 * CRT renders the image exactly like a macro photo of a tube: every phosphor
 * cell is a triad of round R/G/B dots on a black mask, staggered every other
 * row like a real dot mask, with the dark scanline gap built into each cell.
 * That is multiplied over a boosted copy of the image whose red and blue
 * channels are offset in opposite directions (tube misconvergence). A wide
 * re-brightened bloom pass screens the phosphor render over itself so bright
 * dots bleed into their neighbours, then a refresh flicker and a slight
 * animated shimmer ride on top.
 *
 * It is also the layer that owns CRT_SLOT: Melt / Drip, Melt Streams,
 * Staircase and Blue Screen render INSIDE the phosphor pass so they pick up the
 * same dot mask and misconvergence as the image, rather than sitting crisply on
 * top of the tube.
 */
import { fx, ix, clamp } from "../fmt.js";
import { CRT_SLOT, SRC } from "../context.js";
const crtStatic = {
    key: "crtStatic",
    order: 3,
    /* Re-emitted once #glitchMain exists, because the phosphor pass has to redraw
       the TREATED picture rather than the raw artwork. */
    crtAware: true,
    emit(ctx) {
        const { sw, sh } = ctx;
        const op = ctx.n("crtStatic", "opacity", 90) / 100;
        const pitch = Math.max(3, Math.round(ctx.n("crtStatic", "pitch", 6)));
        const glowP = ctx.n("crtStatic", "glow", 65) / 100;
        const shiftP = ctx.n("crtStatic", "shift", 30) / 100;
        const stat = Math.min(8, ctx.n("crtStatic", "static", 4)) / 8;
        const fl = ctx.n("crtStatic", "flicker", 30) / 100;
        /* Dot geometry: 3 dots per cell width, so max radius is P/6 — bigger
           overlaps the neighbouring dot's slot and muddies the channel mask. Rows
           pack at 0.46P so dots nearly touch vertically, leaving a thin scanline
           gap like the reference photo. */
        const P = pitch;
        const r = P * 0.163;
        const rowH = P * 0.46;
        const cy1 = rowH * 0.5;
        const cy2 = rowH * 1.5;
        const sx = shiftP * 3.5;
        const sy = shiftP * 1.4;
        const bloomSlope = 1.8 + glowP * 1.6;
        let defs = `<pattern id="crtTriad" patternUnits="userSpaceOnUse" width="${ix(P)}" height="${fx(rowH * 2)}">` +
            `<rect width="${ix(P)}" height="${fx(rowH * 2)}" fill="#000"/>` +
            `<circle cx="${fx(P / 6)}" cy="${fx(cy1)}" r="${fx(r)}" fill="#f00"/>` +
            `<circle cx="${fx(P / 2)}" cy="${fx(cy1)}" r="${fx(r)}" fill="#0f0"/>` +
            `<circle cx="${fx((5 * P) / 6)}" cy="${fx(cy1)}" r="${fx(r)}" fill="#00f"/>` +
            `<circle cx="${fx((2 * P) / 3)}" cy="${fx(cy2)}" r="${fx(r)}" fill="#f00"/>` +
            `<circle cx="0" cy="${fx(cy2)}" r="${fx(r)}" fill="#0f0"/>` +
            `<circle cx="${ix(P)}" cy="${fx(cy2)}" r="${fx(r)}" fill="#0f0"/>` +
            `<circle cx="${fx(P / 3)}" cy="${fx(cy2)}" r="${fx(r)}" fill="#00f"/>` +
            `</pattern>` +
            `<filter id="crtBoost" x="-4%" y="-4%" width="108%" height="108%" color-interpolation-filters="sRGB">` +
            `<feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="cR"/>` +
            `<feOffset in="cR" dx="${fx(-sx)}" dy="0" result="cRo"/>` +
            `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="cG"/>` +
            `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="cB"/>` +
            `<feOffset in="cB" dx="${fx(sx)}" dy="${fx(sy)}" result="cBo"/>` +
            `<feBlend in="cRo" in2="cG" mode="screen" result="rgMix"/>` +
            `<feBlend in="rgMix" in2="cBo" mode="screen" result="rgbMix"/>` +
            `<feColorMatrix in="rgbMix" type="saturate" values="1.4" result="satd"/>` +
            `<feComponentTransfer in="satd">` +
            `<feFuncR type="linear" slope="1.15"/><feFuncG type="linear" slope="1.15"/><feFuncB type="linear" slope="1.15"/>` +
            `</feComponentTransfer></filter>` +
            /* Gain and bloom in ONE graph, both reading SourceGraphic.
             *
             * These were two filters on two sibling groups, each wrapping its own
             * copy of the phosphor — and the phosphor is the single most expensive
             * thing in the document: it redraws the picture through the whole
             * treatment chain AND carries every layer re-parented into the tube. So
             * switching CRT on doubled the heaviest content in the frame, and the
             * bloom then blurred its copy on top of that.
             *
             * Inside one filter a `result` is computed once and read by as many
             * primitives as want it, which is the only real "render once, reuse"
             * SVG offers — a filter is otherwise re-evaluated per referencing
             * element, so <use> of a filtered group shares nothing. The two branches
             * fork off SourceGraphic and meet at feBlend.
             *
             * The bloom's group opacity folds into its own alpha slope: screen is
             * commutative, so the merge order does not matter, but the bloom must
             * carry its weight before the blend rather than after it. */
            `<filter id="crtTube" x="-6%" y="-6%" width="112%" height="112%" color-interpolation-filters="sRGB">` +
            `<feComponentTransfer in="SourceGraphic" result="ctGain">` +
            `<feFuncR type="linear" slope="3"/><feFuncG type="linear" slope="3"/><feFuncB type="linear" slope="3"/>` +
            `</feComponentTransfer>` +
            `<feGaussianBlur in="SourceGraphic" stdDeviation="${fx(P * (0.3 + glowP * 0.55))}" result="ctB1"/>` +
            `<feColorMatrix in="ctB1" type="saturate" values="1.5" result="ctB2"/>` +
            `<feComponentTransfer in="ctB2" result="ctBloom">` +
            `<feFuncR type="linear" slope="${fx(bloomSlope)}"/><feFuncG type="linear" slope="${fx(bloomSlope)}"/><feFuncB type="linear" slope="${fx(bloomSlope)}"/>` +
            `<feFuncA type="linear" slope="${fx(0.5 + glowP * 0.5)}"/>` +
            `</feComponentTransfer>` +
            `<feBlend in="ctGain" in2="ctBloom" mode="screen"/></filter>`;
        if (stat > 0) {
            defs += `<filter id="crtNoise" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">` +
                /* Static field, winking cut — the same shape as Noise Mask, and for the
                   same reason. `cnd` below is a slope-9 transfer, so a speckle is fully
                   on or fully off; stepping eight uncorrelated seeds across 0.55s threw
                   the entire snow pattern away and drew a new one 14.5 times a second.
                   Shifting the CUT instead leaves the field in place and only crosses
                   the speckles sitting near the threshold, which is snow that moves
                   rather than a frame that changes. Quicker than the grain's 1.7s,
                   because this is a tube and it should fizz. */
                `<feTurbulence type="fractalNoise" baseFrequency="0.012 0.55" numOctaves="2" seed="2" stitchTiles="stitch" result="cn"/>` +
                `<feColorMatrix in="cn" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.34 0.33 0.33 0 0" result="cna"/>` +
                `<feComponentTransfer in="cna" result="cnd"><feFuncA type="linear" slope="9" intercept="-5.22">` +
                `<animate attributeName="intercept" values="-5.22;-5.52;-5.22" dur="0.9s" calcMode="linear" repeatCount="indefinite"/>` +
                `</feFuncA></feComponentTransfer>` +
                `<feFlood flood-color="#e8ecff" result="cw"/>` +
                `<feComposite in="cw" in2="cnd" operator="in"/></filter>`;
        }
        /* The phosphor render: misconverged boosted image times the staggered dot
           mask, isolated so the multiply blends against the image rather than the
           black face beneath. CRT_SLOT is where the re-parented layers land.
         *
         * The picture carries the treatment chain — Byte Bend, Slit Scan,
         * Displacement Map, Pixel Distortion, the colour transfer. Redrawing raw
         * SRC here is what made the tube cancel all of them: it is not a filter
         * over what is beneath, it rebuilds the frame, so whatever it rebuilds from
         * is the whole picture. `mainFilter` and not the full look, because
         * crtBoost does its own channel offset and the two would compound. */
        const phosphor = `<g filter="url(#crtBoost)"><use href="${SRC}"${ctx.mainFilter}/>${CRT_SLOT}</g>` +
            `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#crtTriad)" style="mix-blend-mode:multiply"/>`;
        /* Both hints are compositing only — not one pixel moves. They exist because
           an animation that is not composited repaints everything under it, and
           what is under these two is the phosphor: the whole treatment chain. The
           refresh flicker animates opacity on this group, and the static's
           turbulence animates inside a screen-blended rect that shares it. Measured
           on Byte Bend, Slit Scan and Pixel Distortion together at 719x949: 176 ms
           a frame without them, 8 with. Chase this with a real Chromium build — the
           bundled headless shell composites differently and shows none of it. */
        let crt = `<g data-l="crtStatic" opacity="${fx(op)}">`;
        crt += `<rect width="${ix(sw)}" height="${ix(sh)}" fill="#000"/>`;
        /* One phosphor, one filter. Gain is applied AFTER the dot mask: clipping a
           pure-channel dot keeps its hue pure, where boosting first clipped bright
           channels and skewed colour. #crtTube does the bloom off the same raster
           rather than a second copy of everything above. */
        crt += `<g filter="url(#crtTube)"><g style="isolation:isolate">${phosphor}</g></g>`;
        if (stat > 0) {
            crt += `<rect width="${ix(sw)}" height="${ix(sh)}" filter="url(#crtNoise)" ` +
                `style="mix-blend-mode:screen;will-change:transform" opacity="${fx(stat * 0.22, 3)}"/>`;
        }
        if (fl > 0) {
            /* The refresh flicker dims the tube from INSIDE, instead of animating the
               opacity of the group that covers the frame.
             *
             * It used to animate this group's own opacity. The group is the whole CRT
             * render — an opaque face with the picture rebuilt through the phosphor —
             * so every dip let the un-CRT'd image beneath bleed through, and the frame
             * swung between two entirely different renderings several times a second.
             * That is what read as the whole image glitching rather than a tube
             * flickering, and it was worst at Extreme where the parameter is highest.
             *
             * A black rect painted last darkens the phosphor and reveals nothing. The
             * amplitude is also pulled back: at 0.13s this is ~8Hz across the entire
             * frame, which is both harsher than a real refresh and the band where
             * full-field luminance flicker is worth being careful about.
             *
             * The group no longer animates, so it rasterises once and the compositor
             * only re-composites this rect — cheaper than the hint it replaces. */
            /* 1.5s, not 0.13s. The note above was right about the band and did not go
               far enough: a 0.13s pattern repeats at 7.7 Hz, which is not near the
               region where full-field luminance flicker is visible, it is the PEAK of
               it — the eye is most sensitive to brightness modulation around 8-10 Hz.
               At fl=58 that is a ~7% full-frame swing sitting exactly there, and no
               aggregate metric catches it: mean luminance moves by 2 of 255, so every
               measurement said the frame was calm while the tube visibly strobed.
               Perceived flicker follows the pattern's REPEAT rate, so the fix is to
               move that rate out of the band. Below it rather than above: fusing
               instead would need ~30 Hz, which beats against a 60 Hz display and
               looks worse than the strobe. At 0.67 Hz the same dip reads as a tube
               breathing, which is what it was always meant to be. */
            /* 0.04, down from 0.12. Slowing this alone made it WORSE, and that is
               the lesson: a 7% swing at 7.7 Hz reads as shimmer, the same 7% swing at
               0.67 Hz reads as the whole picture breathing bright and dark, which is
               far more obviously wrong. Frequency decides whether you notice it;
               AMPLITUDE decides how bad it looks once you do. Both had to come down. */
            const dip = fl * 0.04;
            crt += `<rect width="${ix(sw)}" height="${ix(sh)}" fill="#000" opacity="0" style="will-change:opacity">` +
                `<animate attributeName="opacity" values="0;${fx(dip, 3)};0;${fx(dip * 0.45, 3)};0" ` +
                `dur="1.5s" repeatCount="indefinite"/></rect>`;
        }
        crt += `</g>`;
        return { defs, overlay: `\n  ${crt}` };
    },
};
const scanLines = {
    key: "scanLines",
    /* Order 8: scan lines belong ON TOP of the melt strips, streams and staircase
       bars — and of the CRT render, which swallows those three. A flat pattern
       always goes last among the parked layers. */
    order: 8,
    emit(ctx) {
        const { sw, sh, scale } = ctx;
        const sp = ctx.n("scanLines", "spacing", 4) * scale;
        const th = Math.max(1, ctx.n("scanLines", "thickness", 1) * scale * 0.4);
        const op = ctx.n("scanLines", "opacity", 40) / 100;
        /* +-0.05/0.02, down from -0.15/+0.05. This was a 0.20 swing on a
           full-frame overlay — 43% of its own value. Slowing it moved it out of the
           band the eye is most sensitive to but left the swing, which just turned a
           fast shimmer into a slow, obvious pulse. */
        const lo = Math.max(0, op - 0.05);
        const hi = Math.min(1, op + 0.02);
        const grainOp = Math.min(0.12, op * 0.18);
        const defs = `<pattern id="scanPat" patternUnits="userSpaceOnUse" width="1" height="${fx(sp)}">` +
            `<rect width="1" height="${fx(th)}" fill="#000"/></pattern>` +
            `<filter id="scanNoise" x="0" y="0" width="100%" height="100%">` +
            `<feTurbulence type="fractalNoise" baseFrequency="0.5 0.05" numOctaves="2" seed="3" result="noise"/>` +
            `<feColorMatrix type="saturate" values="0" in="noise" result="bwNoise"/>` +
            `<feComponentTransfer in="bwNoise" result="alphaNoise"><feFuncA type="linear" slope="0.4" intercept="-0.1"/></feComponentTransfer>` +
            `<feBlend in="SourceGraphic" in2="alphaNoise" mode="multiply"/></filter>` +
            `<filter id="grainNoise" x="0" y="0" width="100%" height="100%">` +
            `<feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" seed="1" stitchTiles="stitch" result="grain"/>` +
            `<feColorMatrix type="saturate" values="0" in="grain" result="bwGrain"/>` +
            `<feComponentTransfer in="bwGrain">` +
            `<feFuncR type="linear" slope="0.6" intercept="0.2"/><feFuncG type="linear" slope="0.6" intercept="0.2"/>` +
            /* linear slope 0, not type="constant" — that is not a valid feFunc
               type. Browsers fall back to identity and log an error, so the
               grain was never fully opaque the way it was meant to be. */
            `<feFuncB type="linear" slope="0.6" intercept="0.2"/><feFuncA type="linear" slope="0" intercept="1"/>` +
            `</feComponentTransfer></filter>`;
        const overlay = 
        /* Opacity flicker on its own compositing layer, so the tick composites
           a cached raster instead of invalidating the document beneath. */
        `\n  <rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#scanPat)" filter="url(#scanNoise)" style="will-change:opacity">` +
            /* 2.4s, not 0.4s. Eight values is seven transitions, so 0.4s put a
               full-frame overlay through ~17 oscillations a second at a 0.20 opacity
               swing — 43% of its own value, inside the band where the eye detects
               full-field flicker down to 1-2% modulation. Same values and the same
               shape, six times slower, so it reads as the tube's brightness wandering
               rather than as the light flashing. See the tube's dip rect above for
               the same correction and the reasoning. */
            `<animate attributeName="opacity" values="${fx(op)};${fx(lo)};${fx(hi)};${fx(lo)};${fx(op)};${fx(hi)};${fx(lo)};${fx(op)}" dur="2.4s" repeatCount="indefinite"/></rect>` +
            /* The jitter is a transform, not the y attribute: animating geometry
               forces layout and repaints the whole document every 80ms tick, where a
               transform on a will-change-promoted rect leaves everything beneath it
               cached. Same one-scanline wobble either way. */
            `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#scanPat)" opacity="0" style="will-change:transform">` +
            `<animateTransform attributeName="transform" type="translate" values="0,0;0,${fx(sp)}" dur="0.08s" repeatCount="indefinite"/>` +
            /* The TRANSFORM above stays fast — a rolling scanline is motion, and a
               wobble at 12 Hz is the artefact this is for. The opacity pulse is
               luminance, full-frame, and 0.15s put it at 6.7 Hz, peak flicker
               sensitivity again. Slowed; the wobble is untouched. */
            `<animate attributeName="opacity" values="0.03;0.042;0.03" dur="1.9s" repeatCount="indefinite"/></rect>` +
            `<rect width="${ix(sw)}" height="${ix(sh)}" filter="url(#grainNoise)" style="mix-blend-mode:overlay" opacity="${fx(grainOp)}"/>`;
        return { defs, overlay };
    },
};
export { clamp };
export default [crtStatic, scanLines];
//# sourceMappingURL=crt.js.map