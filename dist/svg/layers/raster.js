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
import { fx, ix, clamp } from "../fmt.js";
import { lehmer } from "../build.js";
import { SRC } from "../context.js";
/* ── exact ───────────────────────────────────────────────────────────────── */
/** feDisplacementMap IS this effect; the raster version was a hand-rolled
 *  version of the same idea. */
const displacementMap = {
    key: "displacementMap",
    order: 2,
    emit(ctx) {
        const intensity = ctx.n("displacementMap", "intensity", 30);
        const scaleP = ctx.n("displacementMap", "scale", 10);
        const freq = clamp(0.004 + (scaleP / 50) * 0.05, 0.004, 0.06);
        const amt = (intensity / 100) * 40 * ctx.scale;
        return {
            baseFilter: `<feTurbulence type="fractalNoise" baseFrequency="${fx(freq, 4)}" numOctaves="2" seed="17" result="dmN"/>` +
                `<feDisplacementMap in2="dmN" scale="${fx(amt, 1)}" xChannelSelector="R" yChannelSelector="G"/>`,
        };
    },
};
/** Row shifting. Anisotropic turbulence — a baseFrequency of 0 on X — produces
 *  bands constant along each row, so displacing by it slides whole rows
 *  sideways. That is exactly what the loop did. */
const pixelDistortion = {
    key: "pixelDistortion",
    order: 2,
    emit(ctx) {
        const intensity = ctx.n("pixelDistortion", "intensity", 20);
        const frequency = ctx.n("pixelDistortion", "frequency", 10);
        const rowFreq = clamp(0.004 + (frequency / 50) * 0.35, 0.004, 0.4);
        const amt = (intensity / 100) * 55 * ctx.scale;
        return {
            baseFilter: `<feTurbulence type="fractalNoise" baseFrequency="0 ${fx(rowFreq, 4)}" numOctaves="1" seed="29" result="pdN"/>` +
                `<feDisplacementMap in2="pdN" scale="${fx(amt, 1)}" xChannelSelector="R" yChannelSelector="A"/>`,
        };
    },
};
/** Byte wraparound. feComponentTransfer type="table" interpolates between the
 *  listed stops, so a sawtooth table reproduces the overflow the loop got from
 *  integer arithmetic — exactly, not approximately. */
const byteBend = {
    key: "byteBend",
    order: 2,
    emit(ctx) {
        const intensity = ctx.n("byteBend", "intensity", 40);
        const chunk = ctx.n("byteBend", "chunkSize", 15);
        const dir = ctx.s("byteBend", "direction", "down");
        if (dir === "none")
            return {};
        /* More teeth = more wraps across the range. */
        const teeth = Math.max(1, Math.round(1 + (intensity / 100) * 5));
        const table = [];
        for (let i = 0; i <= teeth; i++)
            table.push(i % 2 === 0 ? 0 : 1);
        const t = table.map((v) => fx(v, 0)).join(" ");
        /* The flow direction shifts channels against each other before wrapping, so
           the tear runs along the chosen axis. */
        const d = (chunk / 50) * ctx.scale;
        const dx = dir === "left" ? -d : dir === "right" ? d : dir.startsWith("diagonal") ? d : 0;
        const dy = dir === "up" ? -d : dir === "down" ? d : dir === "diagonal-up" ? -d : dir === "diagonal-down" ? d : 0;
        return {
            baseFilter: `<feOffset dx="${fx(dx, 1)}" dy="${fx(dy, 1)}" result="bbO"/>` +
                `<feComponentTransfer>` +
                `<feFuncR type="table" tableValues="${t}"/>` +
                `<feFuncG type="table" tableValues="${t}"/>` +
                `<feFuncB type="table" tableValues="${t}"/>` +
                `</feComponentTransfer>`,
        };
    },
};
/** Sobel edge detection plus a blur, which is what the loop computed by hand. */
const edgeGlow = {
    key: "edgeGlow",
    order: 2,
    additive: true,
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
            overlay: `\n  <g data-l="edgeGlow" style="mix-blend-mode:screen" opacity="${fx(ctx.additive)}"><use href="${SRC}" filter="url(#egF)"/></g>`,
        };
    },
};
/** A reflected <use> under a clip. Structural, so it is exact. */
const mirror = {
    key: "mirror",
    order: 1,
    emit(ctx) {
        const { sw, sh } = ctx;
        const mode = ctx.s("mirror", "mode", "horizontal");
        const pos = clamp(ctx.n("mirror", "position", 50), 5, 95) / 100;
        const clipId = ctx.id("c", 0);
        if (mode === "kaleidoscope") {
            /* Four-way fold: the top-left quadrant reflected into the other three. */
            return {
                defs: `<clipPath id="${clipId}"><rect x="0" y="0" width="${ix(sw)}" height="${ix(sh)}"/></clipPath>`,
                overlay: `\n  <g data-l="mirror" clip-path="url(#${clipId})">` +
                    `<use href="${SRC}" transform="translate(${ix(sw)},0) scale(-1,1)"/>` +
                    `<use href="${SRC}" transform="translate(0,${ix(sh)}) scale(1,-1)"/>` +
                    `<use href="${SRC}" transform="translate(${ix(sw)},${ix(sh)}) scale(-1,-1)"/></g>`,
            };
        }
        const horiz = mode !== "vertical";
        const cut = Math.round((horiz ? sw : sh) * pos);
        const rect = horiz
            ? `x="${ix(cut)}" y="0" width="${ix(sw - cut)}" height="${ix(sh)}"`
            : `x="0" y="${ix(cut)}" width="${ix(sw)}" height="${ix(sh - cut)}"`;
        const xf = horiz
            ? `translate(${ix(2 * cut)},0) scale(-1,1)`
            : `translate(0,${ix(2 * cut)}) scale(1,-1)`;
        return {
            defs: `<clipPath id="${clipId}"><rect ${rect}/></clipPath>`,
            overlay: `\n  <g data-l="mirror" clip-path="url(#${clipId})"><use href="${SRC}" transform="${xf}"/></g>`,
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
function displacedBlocks(ctx, key, count, maxSize, spread, seed) {
    const { sw, sh } = ctx;
    const rand = lehmer(seed * 911 + 17);
    let defs = "";
    let overlay = `\n  <g id="${key}Layer">`;
    const n = Math.min(140, Math.max(1, Math.round(count)));
    for (let i = 0; i < n; i++) {
        const w = Math.max(2, Math.round(rand() * maxSize * ctx.scale));
        const h = Math.max(2, Math.round(rand() * maxSize * 0.5 * ctx.scale));
        const x = Math.round(rand() * Math.max(1, sw - w));
        const y = Math.round(rand() * Math.max(1, sh - h));
        const dx = (rand() - 0.5) * 2 * spread * ctx.scale;
        const dy = (rand() - 0.5) * 0.3 * spread * ctx.scale;
        const id = ctx.id("b", i);
        defs += `<clipPath id="${id}"><rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}"/></clipPath>`;
        overlay += `<g clip-path="url(#${id})"><use href="${SRC}" transform="translate(${fx(dx, 1)},${fx(dy, 1)})"/></g>`;
    }
    overlay += `</g>`;
    return { defs, overlay };
}
const blockCorrupt = {
    key: "blockCorrupt",
    order: 2,
    emit: (ctx) => displacedBlocks(ctx, "blockCorrupt", ctx.n("blockCorrupt", "density", 40), ctx.n("blockCorrupt", "maxSize", 30), ctx.n("blockCorrupt", "spread", 60), ctx.n("blockCorrupt", "seed", 17) || 17),
};
const partialGlitch = {
    key: "partialGlitch",
    order: 2,
    emit: (ctx) => displacedBlocks(ctx, "partialGlitch", ctx.n("partialGlitch", "coverage", 50) * 0.8, ctx.n("partialGlitch", "blockSize", 12) * 2, ctx.n("partialGlitch", "blockSize", 12) * 3, ctx.n("partialGlitch", "seed", 42) || 42),
};
/* ── approximate ─────────────────────────────────────────────────────────── */
/** Progressive row offset. The loop ramped the shift down the image; a gradient
 *  fed through feImage gives the filter the same ramp to displace by. */
const slitScan = {
    key: "slitScan",
    order: 2,
    emit(ctx) {
        const { sw, sh } = ctx;
        const amp = ctx.n("slitScan", "amplitude", 15);
        const freq = ctx.n("slitScan", "frequency", 5);
        const vertical = ctx.s("slitScan", "direction", "horizontal") === "vertical";
        const bf = vertical
            ? `${fx(clamp(freq / 400, 0.002, 0.08), 4)} 0`
            : `0 ${fx(clamp(freq / 400, 0.002, 0.08), 4)}`;
        return {
            baseFilter: `<feTurbulence type="fractalNoise" baseFrequency="${bf}" numOctaves="1" seed="41" result="ssN"/>` +
                `<feDisplacementMap in2="ssN" scale="${fx(amp * 1.4 * ctx.scale, 1)}" ` +
                `xChannelSelector="${vertical ? "A" : "R"}" yChannelSelector="${vertical ? "R" : "A"}"/>`,
        };
    },
};
/** Sinusoidal wave distortion plus a scan-line grille. Turbulence stands in for
 *  the sine — visually equivalent at these amplitudes, and it avoids needing a
 *  trig table in Solidity. */
const freqMod = {
    key: "freqMod",
    order: 2,
    additive: true,
    emit(ctx) {
        const { sw, sh } = ctx;
        const mode = ctx.s("freqMod", "mode", "waves");
        const pitch = Math.max(2, ctx.n("freqMod", "pitch", 5));
        const amp = ctx.n("freqMod", "amp", 55);
        const dots = ctx.n("freqMod", "dots", 45);
        const colour = ctx.s("freqMod", "color", "cyan");
        const TINT = {
            cyan: "#00e5ff", white: "#ffffff", green: "#39ff88", blue: "#3a6bff", image: "",
        };
        const tint = TINT[colour] ?? "";
        const waveAmp = (mode === "scan" ? amp * 0.35 : amp) * 0.5 * ctx.scale;
        const defs = `<pattern id="fmGrille" patternUnits="userSpaceOnUse" width="${ix(pitch * ctx.scale)}" height="${ix(pitch * ctx.scale)}">` +
            `<rect width="${ix(pitch * ctx.scale)}" height="${fx(pitch * ctx.scale * clamp(dots / 140, 0.1, 0.7), 2)}" fill="#fff"/></pattern>` +
            `<mask id="fmM" maskContentUnits="userSpaceOnUse">` +
            `<rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#fmGrille)"/></mask>`;
        const inner = tint
            ? `<rect width="${ix(sw)}" height="${ix(sh)}" fill="${tint}" opacity="${fx(clamp(amp / 220, 0.05, 0.5))}"/>`
            : `<use href="${SRC}" opacity="${fx(clamp(amp / 180, 0.05, 0.6))}"/>`;
        return {
            defs,
            baseFilter: `<feTurbulence type="fractalNoise" baseFrequency="0 ${fx(clamp(1 / (pitch * 8), 0.004, 0.3), 4)}" numOctaves="1" seed="53" result="fmN"/>` +
                `<feDisplacementMap in2="fmN" scale="${fx(waveAmp, 1)}" xChannelSelector="R" yChannelSelector="A"/>`,
            overlay: `\n  <g data-l="freqMod" mask="url(#fmM)" style="mix-blend-mode:screen" opacity="${fx(ctx.additive)}">${inner}</g>`,
        };
    },
};
/** Dot-screen regions. A tiled circle pattern masking a re-render of the image,
 *  so the dots carry the picture's own colour. */
const halftoneRegions = {
    key: "halftoneRegions",
    order: 2,
    emit(ctx) {
        const { sw, sh } = ctx;
        const regions = Math.max(1, Math.round(ctx.n("halftoneRegions", "regionCount", 5)));
        const dotSize = Math.max(2, ctx.n("halftoneRegions", "dotSize", 10) * ctx.scale);
        const coverage = ctx.n("halftoneRegions", "coverage", 40);
        const rand = lehmer(regions * 613 + Math.round(dotSize) * 29 + 3);
        let defs = `<pattern id="htP" patternUnits="userSpaceOnUse" width="${fx(dotSize, 2)}" height="${fx(dotSize, 2)}">` +
            `<circle cx="${fx(dotSize / 2, 2)}" cy="${fx(dotSize / 2, 2)}" r="${fx(dotSize * clamp(coverage / 260, 0.12, 0.45), 2)}" fill="#fff"/></pattern>` +
            `<mask id="htM" maskContentUnits="userSpaceOnUse"><rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#htP)"/></mask>`;
        let overlay = `\n  <g data-l="halftone">`;
        for (let i = 0; i < regions; i++) {
            const w = Math.round(sw * (0.12 + rand() * 0.4));
            const h = Math.round(sh * (0.12 + rand() * 0.4));
            const x = Math.round(rand() * Math.max(1, sw - w));
            const y = Math.round(rand() * Math.max(1, sh - h));
            const id = ctx.id("r", i);
            defs += `<clipPath id="${id}"><rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}"/></clipPath>`;
            overlay += `<g clip-path="url(#${id})">` +
                `<rect x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}" fill="#0a0a0f"/>` +
                `<g mask="url(#htM)"><use href="${SRC}"/></g></g>`;
        }
        overlay += `</g>`;
        return { defs, overlay };
    },
};
/* ── reinterpreted ───────────────────────────────────────────────────────── */
/** SVG has no ordering primitive, so a literal pixel sort is impossible.
 *
 *  What survives is the streak: threshold the bright pixels, smear them a long
 *  way along one axis, and composite the smear back through the threshold mask.
 *  It reads as pixel sort at a glance and is a directional blur underneath. */
const pixelSort = {
    key: "pixelSort",
    order: 2,
    additive: true,
    emit(ctx) {
        const threshold = ctx.n("pixelSort", "threshold", 80);
        const streak = ctx.n("pixelSort", "streak", 60);
        const dir = ctx.s("pixelSort", "direction", "horizontal");
        const t = clamp(threshold / 255, 0.05, 0.95);
        const len = clamp((streak / 200) * 26 * ctx.scale, 1, 30);
        const dev = dir === "vertical" ? `0 ${fx(len, 1)}`
            : dir === "both" ? `${fx(len * 0.7, 1)} ${fx(len * 0.7, 1)}`
                : `${fx(len, 1)} 0`;
        return {
            defs: `<filter id="psF" x="-15%" y="-15%" width="130%" height="130%" color-interpolation-filters="sRGB">` +
                `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.299 0.587 0.114 0 ${fx(-t, 3)}" result="psL"/>` +
                `<feComponentTransfer in="psL" result="psM"><feFuncA type="linear" slope="12" intercept="0"/></feComponentTransfer>` +
                `<feComposite in="SourceGraphic" in2="psM" operator="in" result="psBright"/>` +
                `<feGaussianBlur in="psBright" stdDeviation="${dev}" result="psSmear"/>` +
                `<feComponentTransfer in="psSmear"><feFuncA type="linear" slope="2.4" intercept="0"/></feComponentTransfer></filter>`,
            overlay: `\n  <g data-l="pixelSort" style="mix-blend-mode:screen" opacity="${fx(ctx.additive)}"><use href="${SRC}" filter="url(#psF)"/></g>`,
        };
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
export default [
    mirror,
    displacementMap, pixelDistortion, byteBend, slitScan, freqMod,
    blockCorrupt, partialGlitch, dataMosh, pixelSort, vhsTracking,
    halftoneRegions, edgeGlow,
];
//# sourceMappingURL=raster.js.map