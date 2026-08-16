/* Map Collage — the map-editor UI floating over the reshuffled tiles.
 *
 * Hairline grid with brighter measurement segments, crosshairs with coordinate
 * labels, a tiny terminal menu with one row inverted, red dashed registration
 * marks (some blink, one jumps), brief white "loading tile" flashes, and a
 * constant fine grain shimmer. Everything is seeded, so Marks and Seed
 * regenerate a coherent new layout.
 *
 * The tile shuffle itself was baked by the raster pass. What survives here is
 * the motion-tile treadmill, which was always filter-free geometry, plus the
 * whole UI overlay — the part that actually reads as "map collage".
 */
import { fx, ix, esc } from "../fmt.js";
import { lehmer } from "../build.js";
import { SRC } from "../context.js";
const CS = "abcdefghikmnoprstuvw0123456789";
const mapCollage = {
    key: "mapCollage",
    order: 14,
    /* Its motion tiles paint their own copies of the source. */
    readsLook: true,
    emit(ctx) {
        const { sw, sh, scale, laneLook } = ctx;
        const mf = ctx.n("mapCollage", "marks", 60) / 100;
        const motion = ctx.n("mapCollage", "motion", 35) / 100;
        const seed = ctx.n("mapCollage", "seed", 23) || 23;
        let defs = "";
        let parts = "";
        /* Motion tiles — an endless seamless flow inside a few grid-aligned tiles,
           like pixel-sort streaks left running. Own random stream so changing
           Motion never reshuffles the marks layout. */
        if (motion > 0) {
            const mrand = lehmer(seed * 379 + 101);
            const srcDim = Math.max(sw, sh) / scale;
            const cell = Math.max(6, Math.round(ctx.n("mapCollage", "blockSize", 40) * srcDim / 600)) * scale;
            const cols = Math.max(1, Math.floor(sw / cell));
            const rows = Math.max(1, Math.floor(sh / cell));
            /* 12, down from 26. Each tile scrolls its own copy of the picture, and a
               copy evaluates its filter over the whole frame, so the count is a
               direct multiplier on this layer's cost. Halving it also halves how many
               untreated rectangles show through against Slit Scan — see the look
               below for why they stay untreated. */
            const count = Math.min(12, Math.max(2, Math.round(cols * rows * motion * 0.15)));
            for (let i = 0; i < count; i++) {
                const horiz = mrand() < 0.75; // mostly row streaks
                const span = 1 + Math.floor(mrand() * 3);
                const cw = Math.min(sw, Math.round(horiz ? cell * span : cell));
                const ch = Math.min(sh, Math.round(horiz ? cell : cell * span));
                const x0 = Math.max(0, Math.round(Math.min(sw - cw, Math.floor(mrand() * cols) * cell)));
                const y0 = Math.max(0, Math.round(Math.min(sh - ch, Math.floor(mrand() * rows) * cell)));
                const period = horiz ? sw : sh;
                const sgn = mrand() < 0.5 ? 1 : -1;
                const durN = period / (24 + mrand() * 32); // ~24-56 px/s drift
                const begin = -mrand() * durN;
                const gdx = horiz ? -sgn * period : 0, gdy = horiz ? 0 : -sgn * period;
                const c2x = horiz ? sgn * period : 0, c2y = horiz ? 0 : sgn * period;
                /* Half the tiles sample from a shifted row or column, giving an
                   always-visible displaced stream; the rest flow in place and realign
                   with the base once per loop. */
                let pxo = 0, pyo = 0;
                if (mrand() < 0.5) {
                    const off = Math.round(cell * (0.6 + mrand() * 1.6));
                    if (horiz) {
                        const inw = y0 + ch / 2 > sh / 2 ? 1 : -1;
                        pyo = inw * Math.min(off, Math.max(0, inw > 0 ? y0 : sh - y0 - ch));
                    }
                    else {
                        const inw = x0 + cw / 2 > sw / 2 ? 1 : -1;
                        pxo = inw * Math.min(off, Math.max(0, inw > 0 ? x0 : sw - x0 - cw));
                    }
                }
                const clipId = ctx.id("m", i);
                defs += `<clipPath id="${clipId}"><rect x="${ix(x0)}" y="${ix(y0)}" width="${ix(cw)}" height="${ix(ch)}"/></clipPath>`;
                parts +=
                    /* will-change, as the melt family carries. Without it these tiles are
                       not promoted, and Blink re-rasters them on the main thread every
                       frame: six pieces on a gallery page ran at 30 fps with Map Collage
                       alone and 120 with Map Collage AND Melt Streams — MORE work and 72
                       filtered instances against 26, because melt's promoted lanes moved
                       the whole document onto the composited path and carried map along.
                       That inversion is what makes the pair look like the culprit when
                       the cost is this attribute's absence. */
                    `<g clip-path="url(#${clipId})"><g transform="translate(${ix(pxo)},${ix(pyo)})"><g style="will-change:transform">` +
                        `<animateTransform attributeName="transform" type="translate" values="0,0;${ix(gdx)},${ix(gdy)}" dur="${fx(durN, 1)}s" begin="${fx(begin, 1)}s" repeatCount="indefinite"/>` +
                        /* laneLook — the COLOUR look, 4 primitives. Not layerLook.
                         *
                         * These tiles paint their own copies of the picture, so the lane look
                         * is what keeps them in the frame's colour rather than laying the
                         * clean original over it. They do not get the treatment chain, and
                         * that is a deliberate trade rather than an oversight: `layerLook`
                         * resolves to the full chain — #glitchMain with CRT on, #glitchLook
                         * without — which is 419 primitives, and a tile evaluates its filter
                         * over the WHOLE frame because that is the bounding box of the copy it
                         * carries. Twelve tiles on the full look is ~5,000 full-frame
                         * primitive evaluations a frame against 48 on the lane look, and that
                         * is the difference between an Extreme frame that loads and one that
                         * does not.
                         *
                         * They were on the full look briefly, to stop untreated rectangles
                         * showing through against Slit Scan. The measurement that justified it
                         * was wrong: at six pieces both cases came back at exactly 33.3 ms,
                         * which is four vsync intervals — the quantisation hid a 100x
                         * difference in filter work behind an identical number. Read a timing
                         * that lands exactly on a multiple of the frame interval as "at least
                         * this", never as "equal".
                         *
                         * The tile COUNT stays at 12 rather than going back to 26, so there
                         * are half as many untreated patches as there ever were, at half the
                         * filter cost of the original. */
                        `<g${laneLook}><use href="${SRC}"/><use href="${SRC}" transform="translate(${ix(c2x)},${ix(c2y)})"/></g>` +
                        `</g></g></g>`;
                if (mrand() < 0.6) {
                    parts += `<rect x="${ix(x0)}" y="${ix(y0)}" width="${ix(cw)}" height="${ix(ch)}" fill="none" stroke="#fff" stroke-opacity="0.3" stroke-width="1"/>`;
                }
            }
        }
        if (mf > 0) {
            const rand = lehmer(seed * 211 + 37);
            const ni = (a, b) => Math.floor(a + rand() * (b - a));
            const fs = Math.max(6, sw * 0.016); // coordinate-label font
            const fsm = Math.max(5, sw * 0.013); // menu font
            const lbl = () => {
                const k = rand();
                return k < 0.3 ? `+ X = ${ni(1000, 9999)} - ${ni(10, 99)}`
                    : k < 0.55 ? `- ${ni(100, 999)}.${ni(100, 999)}`
                        : k < 0.8 ? `${ni(100, 999)}:${ni(100, 999)}`
                            : `+ ${ni(10, 99)}.${ni(100, 999)}`;
            };
            const tok = (n) => {
                let t = "";
                for (let i = 0; i < n; i++)
                    t += CS[ni(0, CS.length)];
                return t;
            };
            let g = "";
            /* Hairline grid, with brighter measurement segments on some lines. */
            const nH = 1 + Math.round(mf * 3), nV = 1 + Math.round(mf * 3);
            for (let i = 0; i < nH; i++) {
                const y = rand() * sh;
                g += `<line x1="0" y1="${fx(y, 1)}" x2="${ix(sw)}" y2="${fx(y, 1)}" stroke="#fff" stroke-width="1" opacity="${fx(0.25 + rand() * 0.3)}"/>`;
                if (rand() < 0.5) {
                    const a = rand() * sw * 0.55;
                    const b = a + sw * (0.12 + rand() * 0.3);
                    g += `<line x1="${fx(a, 1)}" y1="${fx(y, 1)}" x2="${fx(b, 1)}" y2="${fx(y, 1)}" stroke="#fff" stroke-width="2" opacity="0.85"/>`;
                }
            }
            for (let i = 0; i < nV; i++) {
                const x = rand() * sw;
                g += `<line x1="${fx(x, 1)}" y1="0" x2="${fx(x, 1)}" y2="${ix(sh)}" stroke="#fff" stroke-width="1" opacity="${fx(0.2 + rand() * 0.3)}"/>`;
            }
            /* Crosshairs with coordinate labels. */
            const nC = 2 + Math.round(mf * 4);
            for (let i = 0; i < nC; i++) {
                const x = sw * (0.06 + rand() * 0.88), y = sh * (0.06 + rand() * 0.88);
                g += `<path d="M ${fx(x - 5, 1)} ${fx(y, 1)} h 10 M ${fx(x, 1)} ${fx(y - 5, 1)} v 10" stroke="#fff" stroke-width="1" opacity="0.8" fill="none"/>`;
                if (rand() < 0.7) {
                    g += `<text x="${fx(x + 8, 1)}" y="${fx(y + 3, 1)}" font-size="${fx(fs, 1)}" fill="#fff" opacity="0.85">${esc(lbl())}</text>`;
                }
            }
            /* Corner terminal menu, one row highlighted and inverted. */
            const mx = sw * 0.015, my = sh * 0.03 + fsm, lh = fsm * 1.5;
            const nRows = 5 + Math.round(mf * 4);
            const hiRow = ni(0, nRows);
            for (let i = 0; i < nRows; i++) {
                const yy = my + i * lh;
                const left = `${tok(1)}: ${tok(3 + ni(0, 5))}`;
                const right = rand() < 0.6 ? tok(5 + ni(0, 8)) : "";
                if (i === hiRow) {
                    g += `<rect x="${fx(mx - 1, 1)}" y="${fx(yy - fsm, 1)}" width="${fx(sw * 0.2, 1)}" height="${fx(fsm * 1.3, 1)}" fill="#fff" opacity="0.9"/>`;
                }
                const fill = i === hiRow ? "#1a2030" : "#fff";
                g += `<text x="${fx(mx, 1)}" y="${fx(yy, 1)}" font-size="${fx(fsm, 1)}" fill="${fill}" opacity="0.9">${esc(left)}</text>`;
                if (right) {
                    g += `<text x="${fx(mx + sw * 0.11, 1)}" y="${fx(yy, 1)}" font-size="${fx(fsm, 1)}" fill="${fill}" opacity="0.85">${esc(right)}</text>`;
                }
            }
            /* Red dashed registration marks — some blink, the first jumps. */
            const nR = 1 + Math.round(mf * 3);
            for (let i = 0; i < nR; i++) {
                const vert = rand() < 0.65;
                const nearLo = rand() < 0.5;
                const x = vert ? sw * (nearLo ? 0.04 + rand() * 0.2 : 0.72 + rand() * 0.24) : sw * (0.1 + rand() * 0.8);
                const y = vert ? sh * (0.1 + rand() * 0.7) : sh * (nearLo ? 0.03 + rand() * 0.15 : 0.85 + rand() * 0.12);
                const len = (vert ? sh : sw) * (0.05 + rand() * 0.09);
                const d = vert ? `M ${fx(x, 1)} ${fx(y, 1)} v ${fx(len, 1)}` : `M ${fx(x, 1)} ${fx(y, 1)} h ${fx(len, 1)}`;
                const wdt = Math.max(2, sw * 0.005);
                let anim = "";
                if (i === 0) {
                    const jump = vert ? `0,${fx(-len * 0.8, 1)}` : `${fx(-len * 0.8, 1)},0`;
                    anim = `<animateTransform attributeName="transform" type="translate" values="0,0;0,0;${jump};0,0" keyTimes="0;0.45;0.5;1" calcMode="discrete" dur="${fx(3 + rand() * 3, 1)}s" repeatCount="indefinite"/>`;
                }
                else if (rand() < 0.5) {
                    anim = `<animate attributeName="opacity" values="1;1;0;1;1" keyTimes="0;0.4;0.5;0.6;1" calcMode="discrete" dur="${fx(1.5 + rand() * 3, 1)}s" repeatCount="indefinite"/>`;
                }
                g += `<path d="${d}" stroke="#e01030" stroke-width="${fx(wdt, 1)}" stroke-dasharray="${fx(wdt * 1.6, 1)} ${fx(wdt * 2, 1)}" fill="none">${anim}</path>`;
            }
            /* The white "loading tile" flashes are gone, by request — they read as
               weird rather than as a map redrawing itself. They cost nothing (8.3 ms
               a frame either way at six pieces), so this is a look decision, not a
               performance one.
               Nothing downstream rolls from `rand`, so dropping the loop does not
               shift the marks layout; and the contract never emitted them, so this
               narrows the drift rather than widening it. */
            defs += `<filter id="mcGrain" x="0" y="0" width="100%" height="100%">` +
                `<feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="4" stitchTiles="stitch" result="n">` +
                `<animate attributeName="seed" values="4;9;14;19;24;29;34;39" dur="0.55s" calcMode="discrete" repeatCount="indefinite"/></feTurbulence>` +
                `<feColorMatrix in="n" type="saturate" values="0" result="bw"/>` +
                `<feComponentTransfer in="bw">` +
                `<feFuncR type="linear" slope="0.6" intercept="0.2"/><feFuncG type="linear" slope="0.6" intercept="0.2"/>` +
                /* linear slope 0, not type="constant" — that is not a valid feFunc
                   type. Browsers fall back to identity and log an error, so the
                   grain was never fully opaque the way it was meant to be. */
                `<feFuncB type="linear" slope="0.6" intercept="0.2"/><feFuncA type="linear" slope="0" intercept="1"/>` +
                `</feComponentTransfer></filter>`;
            g += `<rect width="${ix(sw)}" height="${ix(sh)}" filter="url(#mcGrain)" style="mix-blend-mode:overlay" opacity="${fx(0.06 + mf * 0.08)}"/>`;
            parts += g;
        }
        if (!parts)
            return {};
        return { defs, overlay: `\n  <g data-l="mapCollage" font-family="monospace">${parts}</g>` };
    },
};
export default [mapCollage];
//# sourceMappingURL=map.js.map