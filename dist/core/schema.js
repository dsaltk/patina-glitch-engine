/* GENERATED ONCE by scripts/extract-schema.mjs from patina-glitch-tool/src/app/page.tsx.
 * Now hand-maintained. scripts/codegen.mjs validates it against presets/*.csv
 * on every run and fails if the two drift.
 *
 * ORDER IS THE SPEC. generateLevel walks EFFECTS in order and each effect's
 * params in order, consuming one PRNG draw per decision. Reordering anything
 * here changes every preset every token would ever render, and breaks
 * equivalence with the Solidity port. Append, never reorder.
 *
 * UI labels live in labels.ts so the on-chain bundle can drop them.
 */
export const EFFECTS = [
    { key: "rgbShift", params: [
            { key: "redX", type: "range", min: -50, max: 50, value: 12 },
            { key: "redY", type: "range", min: -30, max: 30, value: 3 },
            { key: "blueX", type: "range", min: -50, max: 50, value: -10 },
            { key: "blueY", type: "range", min: -30, max: 30, value: -2 },
        ] },
    { key: "slitScan", params: [
            { key: "amplitude", type: "range", min: 1, max: 50, value: 15 },
            { key: "frequency", type: "range", min: 1, max: 30, value: 5 },
            { key: "phase", type: "range", min: 0, max: 100, value: 0 },
            { key: "direction", type: "select", value: "horizontal", options: ["horizontal", "vertical"] },
        ] },
    { key: "pixelSort", params: [
            { key: "threshold", type: "range", min: 0, max: 255, value: 80 },
            { key: "streak", type: "range", min: 5, max: 200, value: 60 },
            { key: "passes", type: "range", min: 1, max: 8, value: 4 },
            { key: "direction", type: "select", value: "horizontal", options: ["horizontal", "vertical", "both"] },
        ] },
    { key: "scanLines", params: [
            { key: "spacing", type: "range", min: 2, max: 20, value: 4 },
            { key: "opacity", type: "range", min: 10, max: 100, value: 40 },
            { key: "thickness", type: "range", min: 1, max: 10, value: 1 },
        ] },
    { key: "crtStatic", params: [
            { key: "opacity", type: "range", min: 5, max: 100, value: 90 },
            { key: "pitch", type: "range", min: 3, max: 14, value: 6 },
            { key: "glow", type: "range", min: 0, max: 100, value: 65 },
            { key: "shift", type: "range", min: 0, max: 100, value: 30 },
            { key: "static", type: "range", min: 0, max: 8, value: 4 },
            { key: "flicker", type: "range", min: 0, max: 100, value: 30 },
        ] },
    { key: "dataMosh", params: [
            { key: "blockSize", type: "range", min: 2, max: 60, value: 16 },
            { key: "shift", type: "range", min: 5, max: 120, value: 40 },
            { key: "corruption", type: "range", min: 10, max: 100, value: 50 },
        ] },
    { key: "pixelDistortion", params: [
            { key: "intensity", type: "range", min: 1, max: 100, value: 20 },
            { key: "frequency", type: "range", min: 1, max: 50, value: 10 },
        ] },
    { key: "colorChannel", params: [
            { key: "redBoost", type: "range", min: -100, max: 100, value: 0 },
            { key: "greenBoost", type: "range", min: -100, max: 100, value: 0 },
            { key: "blueBoost", type: "range", min: -100, max: 100, value: 0 },
        ] },
    { key: "blockCorrupt", params: [
            { key: "density", type: "range", min: 5, max: 150, value: 40 },
            { key: "maxSize", type: "range", min: 4, max: 80, value: 30 },
            { key: "spread", type: "range", min: 5, max: 200, value: 60 },
            { key: "seed", type: "range", min: 1, max: 99, value: 17 },
        ] },
    { key: "partialGlitch", params: [
            { key: "coverage", type: "range", min: 10, max: 90, value: 50 },
            { key: "blockSize", type: "range", min: 2, max: 40, value: 12 },
            { key: "seed", type: "range", min: 1, max: 99, value: 42 },
        ] },
    { key: "mirror", params: [
            { key: "mode", type: "select", value: "horizontal", options: ["horizontal", "vertical", "kaleidoscope"] },
            { key: "position", type: "range", min: 10, max: 90, value: 50 },
        ] },
    { key: "vhsTracking", params: [
            { key: "intensity", type: "range", min: 1, max: 100, value: 40 },
            { key: "bands", type: "range", min: 1, max: 15, value: 4 },
            { key: "bleed", type: "range", min: 0, max: 100, value: 50 },
        ] },
    { key: "halftoneRegions", params: [
            { key: "regionCount", type: "range", min: 1, max: 20, value: 5 },
            { key: "dotSize", type: "range", min: 3, max: 80, value: 10 },
            { key: "coverage", type: "range", min: 5, max: 100, value: 40 },
        ] },
    { key: "byteBend", params: [
            { key: "intensity", type: "range", min: 1, max: 100, value: 40 },
            { key: "chunkSize", type: "range", min: 1, max: 50, value: 15 },
            { key: "diagonal", type: "range", min: 0, max: 100, value: 50 },
            { key: "direction", type: "select", value: "down", options: ["none", "down", "up", "left", "right", "diagonal-down", "diagonal-up"] },
        ] },
    { key: "meltDrip", params: [
            { key: "intensity", type: "range", min: 1, max: 100, value: 50 },
            { key: "columns", type: "range", min: 3, max: 60, value: 15 },
            { key: "dripLength", type: "range", min: 5, max: 100, value: 50 },
            { key: "speed", type: "range", min: 1, max: 100, value: 50 },
            { key: "seed", type: "range", min: 1, max: 99, value: 42 },
        ] },
    { key: "freqMod", params: [
            { key: "mode", type: "select", value: "waves", options: ["waves", "scan"] },
            { key: "pitch", type: "range", min: 2, max: 16, value: 5 },
            { key: "amp", type: "range", min: 5, max: 100, value: 55 },
            { key: "dots", type: "range", min: 0, max: 100, value: 45 },
            { key: "focus", type: "range", min: 0, max: 300, value: 55 },
            { key: "color", type: "select", value: "cyan", options: ["cyan", "white", "green", "blue", "image"] },
        ] },
    { key: "meltStreams", params: [
            { key: "streak", type: "range", min: 5, max: 100, value: 55 },
            { key: "bands", type: "range", min: 6, max: 60, value: 24 },
            { key: "coverage", type: "range", min: 10, max: 100, value: 45 },
            { key: "speed", type: "range", min: 1, max: 100, value: 50 },
            { key: "seed", type: "range", min: 1, max: 99, value: 42 },
        ] },
    { key: "oilSlick", params: [
            { key: "coverage", type: "range", min: 5, max: 100, value: 55 },
            { key: "spread", type: "range", min: 5, max: 100, value: 50 },
            { key: "ripple", type: "range", min: 1, max: 100, value: 55 },
            { key: "shimmer", type: "range", min: 0, max: 100, value: 60 },
            { key: "flicker", type: "range", min: 0, max: 100, value: 55 },
            { key: "seed", type: "range", min: 1, max: 99, value: 11 },
        ] },
    { key: "mapCollage", params: [
            { key: "blockSize", type: "range", min: 10, max: 80, value: 40 },
            { key: "shuffle", type: "range", min: 5, max: 100, value: 55 },
            { key: "stretch", type: "range", min: 0, max: 100, value: 40 },
            { key: "motion", type: "range", min: 0, max: 100, value: 35 },
            { key: "marks", type: "range", min: 0, max: 100, value: 60 },
            { key: "seed", type: "range", min: 1, max: 99, value: 23 },
        ] },
    { key: "liquidFlow", params: [
            { key: "warp", type: "range", min: 0, max: 100, value: 55 },
            { key: "detail", type: "range", min: 1, max: 100, value: 45 },
            { key: "fringe", type: "range", min: 0, max: 100, value: 55 },
            { key: "holo", type: "range", min: 0, max: 100, value: 65 },
            { key: "haze", type: "range", min: 0, max: 100, value: 45 },
            { key: "speed", type: "range", min: 1, max: 100, value: 50 },
            { key: "seed", type: "range", min: 1, max: 99, value: 7 },
        ] },
    { key: "staircase", params: [
            { key: "blockSize", type: "range", min: 8, max: 50, value: 28 },
            { key: "density", type: "range", min: 1, max: 100, value: 45 },
            { key: "direction", type: "select", value: "ccw", options: ["ccw", "cw"] },
        ] },
    { key: "pixelate", params: [
            { key: "coverage", type: "range", min: 10, max: 45, value: 35 },
            { key: "threshold", type: "range", min: 5, max: 60, value: 28 },
            { key: "zone", type: "select", value: "anywhere", options: ["anywhere", "sides", "topBottom", "edges"] },
            { key: "seed", type: "range", min: 1, max: 99, value: 7 },
        ] },
    { key: "displacementMap", params: [
            { key: "intensity", type: "range", min: 1, max: 100, value: 30 },
            { key: "scale", type: "range", min: 1, max: 50, value: 10 },
        ] },
    { key: "edgeGlow", params: [
            { key: "strength", type: "range", min: 1, max: 100, value: 50 },
            { key: "thickness", type: "range", min: 1, max: 8, value: 2 },
            { key: "color", type: "select", value: "cyan", options: ["cyan", "magenta", "green", "white"] },
        ] },
    { key: "liquidGlow", params: [
            { key: "flow", type: "range", min: 0, max: 100, value: 25 },
            { key: "wiggle", type: "range", min: 0, max: 100, value: 45 },
            { key: "bands", type: "range", min: 3, max: 12, value: 6 },
            { key: "glow", type: "range", min: 1, max: 100, value: 55 },
            { key: "speed", type: "range", min: 10, max: 100, value: 50 },
        ] },
    { key: "dotScreen", params: [
            { key: "density", type: "range", min: 1, max: 100, value: 60 },
            { key: "dotSize", type: "range", min: 0.5, max: 2, step: 0.5, value: 2 },
            { key: "contrast", type: "range", min: 1, max: 100, value: 40 },
            { key: "target", type: "select", value: "color", options: ["color", "dark", "bright"] },
            { key: "coverage", type: "range", min: 1, max: 40, value: 20 },
            { key: "flicker", type: "range", min: 0, max: 100, value: 50 },
            { key: "seed", type: "range", min: 1, max: 99, value: 7 },
        ] },
    { key: "blueScreen", params: [
            { key: "target", type: "select", value: "dark", options: ["dark", "bright"] },
            { key: "threshold", type: "range", min: 5, max: 95, value: 40 },
            { key: "text", type: "select", value: "classic", options: ["classic", "off"] },
        ] },
    { key: "noiseMask", params: [
            { key: "target", type: "select", value: "bright", options: ["bright", "dark"] },
            { key: "threshold", type: "range", min: 5, max: 95, value: 45 },
            { key: "amount", type: "range", min: 1, max: 100, value: 70 },
            { key: "grain", type: "range", min: 1, max: 100, value: 50 },
        ] },
    { key: "glowBloom", params: [
            { key: "intensity", type: "range", min: 1, max: 100, value: 60 },
            { key: "radius", type: "range", min: 1, max: 50, value: 15 },
            { key: "threshold", type: "range", min: 0, max: 255, value: 80 },
        ] },
];
/** Canonical iteration order. Solidity indexes effects by position in this array. */
export const EFFECT_KEYS = EFFECTS.map((e) => e.key);
export const EFFECT_INDEX = Object.fromEntries(EFFECT_KEYS.map((k, i) => [k, i]));
export function effect(key) {
    const e = EFFECTS[EFFECT_INDEX[key] ?? -1];
    if (!e)
        throw new Error(`unknown effect: ${key}`);
    return e;
}
export function param(effectKey, paramKey) {
    const p = effect(effectKey).params.find((x) => x.key === paramKey);
    if (!p)
        throw new Error(`unknown param: ${effectKey}.${paramKey}`);
    return p;
}
//# sourceMappingURL=schema.js.map