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
import { fx, fxDiv, ix, esc } from "../fmt.js";
import { lehmer } from "../build.js";
import { stripRect } from "./melt.js";
import { SRC } from "../context.js";
const CS = "abcdefghikmnoprstuvw0123456789";
/** The corner menu's row `i` as [field, value], a transaction on a block
 *  explorer: block, hash, from, to, gas, nonce, confirmations, block hash,
 *  status. Every digit and hex nibble is cut from `src`, the row's drawn
 *  characters, so no draw is added. Integer index arithmetic only; the
 *  contract does not draw this menu, but it would have to be writable there. */
function readout(i, src) {
    const at = (j) => CS.indexOf(src[j % src.length]);
    const hex = (n, o) => {
        let s = "";
        for (let j = 0; j < n; j++)
            s += "0123456789abcdef"[(at(j + o) * 7 + (j + o) * 3) % 16];
        return s;
    };
    const dig = (n, o) => {
        let s = "";
        for (let j = 0; j < n; j++)
            s += String((at(j + o) + j + o) % 10);
        return s;
    };
    const addr = () => `0x${hex(4, 0)}…${hex(4, 4)}`;
    switch (i % 9) {
        case 0: return ["BLOCK", `#2${dig(1, 0)},${dig(3, 1)},${dig(3, 4)}`];
        case 1: return ["TX", addr()];
        case 2: return ["FROM", addr()];
        case 3: return ["TO", addr()];
        case 4: return ["GAS", `${1 + at(0) % 9}${dig(1, 1)},${dig(3, 2)}`];
        case 5: return ["NONCE", String(at(0) * 7 + at(1))];
        case 6: return ["CONFIRM", `${1 + (at(0) * 3 + at(1)) % 64}/64`];
        case 7: return ["HASH", `0x${hex(8, 0)}`];
        default: return ["STATUS", at(0) % 7 === 0 ? "REVERTED" : "SUCCESS"];
    }
}
/** The tile size at the artwork's own resolution, shared by the motion
 *  tiles and New's grid so the two land on the same cells. Integer, the
 *  artwork's long edge over 600 — the contract computes the same from the
 *  frame it renders at. */
export function mapCell(ctx) {
    const bs = Math.round(ctx.n("mapCollage", "blockSize", 40));
    const srcDim = Math.round(Math.max(ctx.sw, ctx.sh) / ctx.scale);
    return Math.max(6, Math.floor((bs * srcDim * 2 + 600) / 1200));
}
export function planMapCollage(ctx) {
    const { sw, sh, scale } = ctx;
    const mf = ctx.n("mapCollage", "marks", 60) / 100;
    const motion = ctx.n("mapCollage", "motion", 35) / 100;
    const seed = ctx.n("mapCollage", "seed", 23) || 23;
    /* Motion tiles — an endless seamless flow inside a few grid-aligned tiles,
       like pixel-sort streaks left running. Own random stream so changing
       Motion never reshuffles the marks layout. */
    const tiles = [];
    if (motion > 0) {
        const mrand = lehmer(seed * 379 + 101);
        const cell = mapCell(ctx) * scale;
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
            const outline = mrand() < 0.6;
            tiles.push({ x0, y0, cw, ch, pxo, pyo, gdx, gdy, c2x, c2y, durN, begin, outline });
        }
    }
    if (!(mf > 0))
        return { tiles, marks: null, grainOp: 0 };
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
    const marks = [];
    /* Hairline grid, with brighter measurement segments on some lines. */
    const nH = 1 + Math.round(mf * 3), nV = 1 + Math.round(mf * 3);
    for (let i = 0; i < nH; i++) {
        const y = rand() * sh;
        marks.push({ k: "line", x1: 0, y1: y, x2: sw, y2: y, w: 1, op: 0.25 + rand() * 0.3 });
        if (rand() < 0.5) {
            const a = rand() * sw * 0.55;
            const b = a + sw * (0.12 + rand() * 0.3);
            marks.push({ k: "line", x1: a, y1: y, x2: b, y2: y, w: 2, op: 0.85 });
        }
    }
    for (let i = 0; i < nV; i++) {
        const x = rand() * sw;
        marks.push({ k: "line", x1: x, y1: 0, x2: x, y2: sh, w: 1, op: 0.2 + rand() * 0.3 });
    }
    /* Crosshairs with coordinate labels. */
    const nC = 2 + Math.round(mf * 4);
    for (let i = 0; i < nC; i++) {
        const x = sw * (0.06 + rand() * 0.88), y = sh * (0.06 + rand() * 0.88);
        marks.push({ k: "cross", x, y });
        if (rand() < 0.7) {
            marks.push({ k: "text", x: x + 8, y: y + 3, size: fs, fill: "#fff", op: 0.85, text: lbl() });
        }
    }
    /* Corner terminal menu, one row highlighted and inverted. */
    const mx = sw * 0.015, my = sh * 0.03 + fsm, lh = fsm * 1.5;
    const nRows = 5 + Math.round(mf * 4);
    const hiRow = ni(0, nRows);
    for (let i = 0; i < nRows; i++) {
        const yy = my + i * lh;
        /* The rows read as a transaction on a block explorer rather than random
           letters. The draws are exactly the ones the old random rows took, in the
           same order (one char, a length, a token, a coin, a length, a token), so
           the registration marks rolled after this keep their layout; the drawn
           characters are only the material the row's digits and hex are cut from.
           The row's field comes from its index, which costs no draw. */
        const a = tok(1), b = tok(3 + ni(0, 5));
        const c = rand() < 0.6 ? tok(5 + ni(0, 8)) : "";
        const [left, right] = readout(i, a + b + c);
        if (i === hiRow) {
            marks.push({ k: "rect", x: mx - 1, y: yy - fsm, w: sw * 0.2, h: fsm * 1.3 });
        }
        const fill = i === hiRow ? "#1a2030" : "#fff";
        marks.push({ k: "text", x: mx, y: yy, size: fsm, fill, op: 0.9, text: left });
        if (right) {
            marks.push({ k: "text", x: mx + sw * 0.11, y: yy, size: fsm, fill, op: 0.85, text: right });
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
        const wdt = Math.max(2, sw * 0.005);
        let anim = null;
        if (i === 0) {
            anim = { kind: "jump", dur: 3 + rand() * 3 };
        }
        else if (rand() < 0.5) {
            anim = { kind: "blink", dur: 1.5 + rand() * 3 };
        }
        marks.push({ k: "reg", vert, x, y, len, wdt, anim });
    }
    /* The white "loading tile" flashes are gone, by request — they read as
       weird rather than as a map redrawing itself. They cost nothing (8.3 ms
       a frame either way at six pieces), so this is a look decision, not a
       performance one.
       Nothing downstream rolls from `rand`, so dropping the loop does not
       shift the marks layout; and the contract never emitted them, so this
       narrows the drift rather than widening it. */
    return { tiles, marks, grainOp: 0.06 + mf * 0.08 };
}
/* Map Collage, New: the frame as a tiled map being rebuilt.
 *
 * Taken apart from a reference the artist chose. Four things, none of them
 * reading a pixel:
 *
 * FLAT TILES. The frame is a grid of C-unit tiles, and every tile with
 * little detail in it — sky, a wall, a backdrop — collapses to one flat
 * colour with paper grain, the way an unloaded map tile is a flat swatch.
 * Busy tiles (the subject) survive. The renderer decides which: detail is
 * |luma - blur(luma)|, spread by a wide blur, sampled once per tile and grown
 * to fill it (Pixelate's mosaic construction); the tile's colour is sampled
 * the same way. So the subject comes out cut on the grid, its silhouette a
 * staircase of tiles, which is the look.
 *
 * THE BAND. Two full rows of tiles across the frame show other tiles: each
 * either a tile from elsewhere in the picture, or a single column of one
 * stretched across the whole tile into horizontal streaks (scale(C,1) about
 * that column). Shuffle is how many swap and how much of the frame goes
 * flat, Stretch how many streak. Three of
 * them flick to a second source on a slow discrete cycle.
 *
 * THE GRID. A few survey lines on tile edges, drawn inside the flat-tile
 * filter and kept to the flat tiles, so the subject cuts them the way it cuts
 * the reference's grid. Each line is broken: a handful of segments, each
 * nudged a unit or two off the line, some dropped, some heavier, a tick at
 * a few joins. It replaced a hairline at EVERY tile edge — a flat grey
 * graph-paper grid over everything, which read as an overlay rather than a
 * map being rebuilt.
 *
 * The band's tiles go under ONE colour look rather than one each: the look
 * is per pixel and commutes with the translations, and a filter per tile is
 * a full-frame evaluation per tile. The band is drawn once in the defs and
 * each tile is a use of it, clipped, so a tile can shake on its own.
 *
 * Its own integer generator, so the motion tiles and the marks never move,
 * and every coordinate is an integer, for the contract. */
function mcRand(seed) {
    let s = seed % 2147483647;
    if (s <= 0)
        s += 2147483646;
    return (n) => {
        s = (s * 16807 + 7) % 2147483647;
        return Math.floor((s * n) / 2147483647);
    };
}
/** The broken survey grid, as feFlood strips merged into `mgL`.
 *
 *  Lines sit on tile edges, every `step` tiles, with `step` stretched so
 *  there are never more than six in a direction: the reference's grid is a
 *  few long lines, not graph paper, and every strip is markup the contract
 *  writes too. Each line is cut into 3-5 segments of uneven length; a
 *  segment may be dropped (a gap), jogged up to two units off the line,
 *  drawn two units heavy, and may carry a short tick across the line at its
 *  start. Six draws per segment whatever it does, so the stream never
 *  depends on a branch. Its own generator, so the band never moves.
 *
 *  Integer throughout, and no division of a negative: the jog is centred as
 *  `g(5) * u - 2u`. */
function mapGrid(C, cols, rows, seed) {
    const g = mcRand(seed * 613 + 29);
    const u = 1 + Math.floor(C / 24);
    let fl = "", merge = "", n = 0;
    const strip = (x, y, w, h, op) => {
        fl += `<feFlood x="${ix(x)}" y="${ix(y)}" width="${ix(w)}" height="${ix(h)}" flood-color="#eaf1ff" flood-opacity="${fxDiv(op, 100)}" result="mg${n}"/>`;
        merge += `<feMergeNode in="mg${n}"/>`;
        n++;
    };
    for (let dir = 0; dir < 2; dir++) {
        const cells = dir === 0 ? rows : cols; // lines across this many
        const along = (dir === 0 ? cols : rows) * C; // each line this long
        let step = 3 + g(3);
        if (step < Math.floor((cells + 5) / 6))
            step = Math.floor((cells + 5) / 6);
        for (let at = 1 + g(step); at < cells; at += step) {
            const segs = 3 + g(3);
            let p = 0;
            for (let k = 0; k < segs; k++) {
                let len = Math.floor((along * (60 + g(80))) / (100 * segs));
                if (k === segs - 1 || p + len > along)
                    len = along - p;
                const drop = g(100) < 20;
                const jog = g(5) * u - 2 * u;
                const w = g(100) < 25 ? 2 * u : u;
                const op = 60 + g(3) * 15;
                const tick = g(100) < 30;
                if (!drop && len > 0) {
                    const o = at * C + jog;
                    if (dir === 0)
                        strip(p, o, len, w, op);
                    else
                        strip(o, p, w, len, op);
                    if (tick) {
                        const t = Math.floor(C / 3);
                        if (dir === 0)
                            strip(p, at * C - Math.floor(t / 2), u, t, op);
                        else
                            strip(at * C - Math.floor(t / 2), p, t, u, op);
                    }
                }
                p += len;
            }
        }
    }
    /* An empty grid still defines mgL, so the composite that reads it is
       never dangling (a dangling in falls back to SourceGraphic). */
    if (!n)
        return `<feFlood flood-opacity="0" result="mgL"/>`;
    return fl + `<feMerge result="mgL">${merge}</feMerge>`;
}
/** The shake's eight steps, in half display pixels. */
const SHAKE_X = [0, 1, 0, -1, 0, 0, 1, -1];
const SHAKE_Y = [0, 0, 1, 0, 0, -1, 1, -1];
function mapNew(ctx) {
    const { sw, sh, lanePrims } = ctx;
    const shuffle = Math.round(ctx.n("mapCollage", "shuffle", 55));
    const stretch = Math.round(ctx.n("mapCollage", "stretch", 40));
    const seed = Math.round(ctx.n("mapCollage", "seed", 23)) || 23;
    const sc = Math.round(ctx.scale * 1000);
    /* The motion tiles' cell, so the grid, the band and the moving tiles all
       sit on the same cells. */
    const C = Math.floor((mapCell(ctx) * sc) / 1000);
    const H = Math.floor(C / 2);
    const cols = Math.max(1, Math.floor(sw / C));
    const rows = Math.max(1, Math.floor(sh / C));
    const nx = mcRand(seed * 523 + 17);
    const k = 8 + Math.floor((100 - shuffle) / 4);
    const dot = `<feFlood x="${ix(H - 1)}" y="${ix(H - 1)}" width="2" height="2" flood-color="#fff" result="d1"/>` +
        `<feComposite in="d1" in2="d1" operator="over" x="0" y="0" width="${ix(C)}" height="${ix(C)}" result="d2"/>` +
        `<feTile in="d2" result="d3"/>`;
    /* ONE dilate, and every result read once. This filter is the layer's whole
       raster cost, and it used to be paid about four times over:
  
       - The tile colour and the detail gate were each sampled at the dots and
         grown by their own feMorphology. A dilate of half a tile is some thirty
         samples a pixel and axis in Chromium; the two were 88% of the filter.
         Now the gate rides in the alpha of the colour sample, so one dilate
         grows both. It is written INVERTED, alpha = 2/3 + detail * k/3: a
         dilate is a max, and where two tiles' dots overlap (the unit either
         side of a tile edge) the old graph took the max colour and the max
         DETAIL, the busier tile winning. Max of the inverted alpha is that.
         2/3 and not 0, so the colour (premultiplied in a filter) keeps its
         bits and an unsampled part-cell, alpha 0, stays distinguishable; and
         2/3 exactly, 170/255, so a flat tile comes back fully opaque. The
         table then turns it into the gate: 0 where nothing was sampled, 1 up
         to 2/3, down to 0 at 1.
       - fO had two readers, the grid's `in` and the final merge, and they
         asked for it over different rectangles (the grid's box is not the
         frame). Chromium caches a filter node per requested rectangle, so the
         whole graph under fO ran twice. The grid now goes on with one `atop`
         — the lines where the frame went flat, over it — and fO is read once.
       - The grain is black at alpha 0.15 * (1 - noise) laid `atop`, which is
         the old multiply by 0.85 + 0.15 * noise without a blend that has to
         be cut back to the tiles by two more composites.
  
       A software frame of the layer alone at 2x went from 4.3-7.8 s to
       1.3-2.1 s (3.0-3.7x, two pieces, three rolls), the picture within
       rounding: mean channel difference 0.33-0.65 of 255, under 0.13% of
       channels off by more than 24. The residual is at the tile overlaps,
       where the max is now of a premultiplied colour. */
    let defs = `<filter id="mcFlat" x="0" y="0" width="100%" height="100%" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">` +
        dot +
        `<feColorMatrix in="SourceGraphic" type="matrix" values="0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0 0 0 0 1" result="L"/>` +
        `<feGaussianBlur in="L" stdDeviation="${fxDiv(C, 8)}" result="Lb"/>` +
        `<feBlend in="L" in2="Lb" mode="difference" result="dd"/>` +
        `<feGaussianBlur in="dd" stdDeviation="${fxDiv(C, 3)}" result="dw"/>` +
        `<feColorMatrix in="dw" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${fxDiv(k, 3)} 0 0 0 0.6667" result="gp"/>` +
        `<feComposite in="SourceGraphic" in2="gp" operator="in" result="sp"/>` +
        `<feComposite in="sp" in2="d3" operator="in" result="c1"/>` +
        `<feMorphology in="c1" operator="dilate" radius="${ix(H)}" result="cX"/>` +
        /* A part-cell at the right or bottom edge too narrow to hold a dot has
           no colour and alpha 0, and the table leaves it at 0: it keeps the
           picture. Gated as flat it was the grain alone, a white strip that
           widened with Block Size. */
        `<feComponentTransfer in="cX" result="cF"><feFuncA type="table" tableValues="0 1 1 0"/></feComponentTransfer>` +
        `<feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="${ix(seed)}" result="n0"/>` +
        `<feColorMatrix in="n0" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -0.15 0 0 0 0.15" result="nB"/>` +
        `<feComposite in="nB" in2="cF" operator="atop" result="fO"/>` +
        mapGrid(C, cols, rows, seed) +
        /* The lines only where the frame went flat: over the subject they would
           be a sheet of glass in front of the picture, which is the look this
           replaced. */
        `<feComposite in="mgL" in2="fO" operator="atop"/></filter>`;
    /* The band: two rows in the middle third. */
    const rb = Math.floor(((rows - 1) * (33 + nx(34))) / 100);
    let band = "", alts = "", paint = "";
    let flick = 0;
    const bId = ctx.id("b", 0), aId = ctx.id("a", 0), pId = ctx.id("p", 0), qId = ctx.id("q", 0);
    for (let t = 0; t < cols * 2; t++) {
        const j = t % cols;
        const x0 = j * C;
        const y0 = (rb + Math.floor(t / cols)) * C;
        const swap = nx(100) < 40 + Math.floor((shuffle * 6) / 10);
        const streak = nx(100) < stretch;
        const sx = nx(cols) * C, sy = nx(rows) * C;
        const col = sx + nx(C);
        const alt = nx(cols) * C;
        if (!swap)
            continue;
        const id = ctx.id("t", t);
        defs += `<clipPath id="${id}"><rect x="${ix(x0)}" y="${ix(y0)}" width="${ix(C)}" height="${ix(C)}"/></clipPath>`;
        const body = streak
            ? `<use href="${SRC}" transform="translate(${ix(x0)},${ix(y0)}) scale(${ix(C)},1) translate(-${ix(col)},-${ix(sy)})"/>`
            : `<use href="${SRC}" transform="translate(${ix(x0 - sx)},${ix(y0 - sy)})"/>`;
        band += `<g clip-path="url(#${id})">${body}</g>`;
        /* Each tile trembles, as the reference's pieces do: eight discrete
           half-pixel steps round its home in 0.2-0.36 s, phase and rate from its
           index so neighbours never move together. Half a pixel, not one: the
           compositor resamples a sub-pixel offset, so the tile shimmers in place
           rather than visibly hopping. The tile is a USE of the band, which
           sits in the defs under its colour look, static. The shake is a
           transform on a promoted group outside that filter, so the compositor
           moves a raster cut once. Animating a tile inside the filtered band
           would re-run the look on every frame. */
        let vals = "";
        for (let i = 0; i < 8; i++) {
            const q = (i + t) % 8;
            vals += (i ? ";" : "") + `${fxDiv(SHAKE_X[q] * sc, 2000)},${fxDiv(SHAKE_Y[q] * sc, 2000)}`;
        }
        paint += `<g style="will-change:transform"><animateTransform attributeName="transform" type="translate" values="${vals}" calcMode="discrete" dur="${fxDiv(20 + 4 * (t % 5), 100)}s" repeatCount="indefinite"/>` +
            /* A rect filled from the band's pattern, not a use of the band: see
               the pattern below. */
            `<rect x="${ix(x0)}" y="${ix(y0)}" width="${ix(C)}" height="${ix(C)}" fill="url(#${qId})"/>`;
        if (flick < 3) {
            flick++;
            alts += `<g clip-path="url(#${id})"><use href="${SRC}" transform="translate(${ix(x0 - alt)},${ix(y0 - sy)})"/></g>`;
            paint += `<use href="#${aId}" clip-path="url(#${id})" opacity="0" style="will-change:opacity">` +
                `<animate attributeName="opacity" values="0;1;0" keyTimes="0;0.5;1" calcMode="discrete" dur="${ix(3 + flick)}s" repeatCount="indefinite"/></use>`;
        }
        paint += `</g>`;
    }
    /* The band's look under a region of its own, the band's two rows plus a
       cell all round, in user space. Under #laneLook the region is a margin
       round the group's bounding box, and a bounding box ignores clipping: a
       streak tile is the whole picture stretched C times across, so the box
       ran to some 35 frames wide. Every trembling tile is a promoted layer
       holding a use of this group, so each layer was that size too: on
       PTN-0013 at 80, 487 Mpx of layers at 2x, about 2 GB. That exhausted the
       GPU's tile memory, and once it was gone every composition shown after
       it painted at one frame every few seconds — the freeze. Bounded here it
       is 29 Mpx, the picture identical. */
    let bandLook = "";
    if (band) {
        /* The def goes in even with no lane look (an unreferenced filter draws
           nothing), because the contract writes it before it knows: the
           primitives are a placeholder the Renderer fills once the groups have
           run, like $LANE$. */
        const fId = ctx.id("f", 0);
        defs += `<filter id="${fId}" filterUnits="userSpaceOnUse" x="-${ix(C)}" y="${ix(rb * C - C)}" width="${ix(sw + 2 * C)}" height="${ix(4 * C)}" color-interpolation-filters="sRGB">${lanePrims}</filter>`;
        if (lanePrims)
            bandLook = ` filter="url(#${fId})"`;
    }
    if (band)
        defs += `<g id="${bId}"${bandLook}>${band}</g>` + (alts ? `<g id="${aId}"${bandLook}>${alts}</g>` : "");
    /* Every trembling tile paints its cell out of ONE raster of the band.
       Each tile is its own promoted layer, and each used to paint a use of the
       WHOLE band group (every swapped tile's clipped copy of the picture, and
       under a lane look its filter, re-run per reference) cut down by a clip:
       with ~70 tiles at Block Size 11 that is ~70 x 70 picture draws recorded,
       and Blink re-records them as the page animates — 8 copies on a page ran
       at 85-180 ms a frame, 17 with the band removed. A <pattern> tile is
       rasterised once and cached, and a pattern whose content is one rect
       filled from another pattern makes every client share that one raster
       (with the band's pattern used directly, each client rasterises its own).
       Same pixels within resampling: the tile is rasterised at the device
       scale rounded up to whole pixels. */
    if (band) {
        defs += `<pattern id="${pId}" patternUnits="userSpaceOnUse" x="0" y="0" width="${ix(sw)}" height="${ix(sh)}"><use href="#${bId}"/></pattern>` +
            `<pattern id="${qId}" patternUnits="userSpaceOnUse" x="0" y="0" width="${ix(sw)}" height="${ix(sh)}"><rect width="${ix(sw)}" height="${ix(sh)}" fill="url(#${pId})"/></pattern>`;
    }
    const overlay = `<g opacity="${fxDiv(100, 100)}"><use href="${ctx.srcFull}" filter="url(#mcFlat)"/>` + paint + `</g>`;
    return { defs, overlay };
}
const mapCollage = {
    key: "mapCollage",
    order: 14,
    /* Its motion tiles paint their own copies of the source. */
    readsLook: true,
    /* New redraws the frame as displayed, flattened to tiles. */
    samplesTreated: true,
    emit(ctx) {
        const { sw, sh, laneLook, lanePrims } = ctx;
        const plan = planMapCollage(ctx);
        let defs = "";
        let parts = "";
        /* The tiles' look under a region of their own, as the band has below.
           Under #laneLook the region is a margin round the bounding box of what
           the tile carries, two whole pictures, and a promoted layer is the size
           of its filter region whatever clips it (STRIPS in melt.ts): with a
           colour look on, the twelve tiles were 16 Mpx of layers at 2x for
           windows of a few thousand pixels, and every one re-rastered a frame's
           worth of filter as it scrolled.
    
           ONE filter serves every tile of a direction, although each tile needs
           its region somewhere else: the region is userSpaceOnUse from the
           origin, and the group that references it is translated to the tile's
           strip and its content translated back, so the region lands on the
           strip and the picture does not move. (A filter per tile would copy the
           look twelve times; a filter's href is followed by no browser.)
    
           The region is the strip plus the furthest the channel split can reach,
           20 units across and 12 down (Channel Shift's +-50 and +-30 at 0.4), so
           an offset channel still finds picture at the strip's edge and the
           tile is the same pixels as before. */
        const look = lanePrims !== "" && plan.tiles.length > 0;
        const cellR = Math.round(mapCell(ctx) * ctx.scale);
        const mx = Math.ceil(20 * ctx.scale), my = Math.ceil(12 * ctx.scale);
        const lhId = ctx.id("lh", 0), lvId = ctx.id("lv", 0);
        if (look) {
            defs +=
                `<filter id="${lhId}" filterUnits="userSpaceOnUse" x="0" y="0" width="${ix(sw + Math.min(sw, 3 * cellR) + 2 + 2 * mx)}" height="${ix(Math.min(sh, cellR) + 2 + 2 * my)}" color-interpolation-filters="sRGB">${lanePrims}</filter>` +
                    `<filter id="${lvId}" filterUnits="userSpaceOnUse" x="0" y="0" width="${ix(Math.min(sw, cellR) + 2 + 2 * mx)}" height="${ix(sh + Math.min(sh, 3 * cellR) + 2 + 2 * my)}" color-interpolation-filters="sRGB">${lanePrims}</filter>`;
        }
        plan.tiles.forEach(({ x0, y0, cw, ch, pxo, pyo, gdx, gdy, c2x, c2y, durN, begin, outline }, i) => {
            const clipId = ctx.id("m", i);
            const stripId = ctx.id("s", i);
            /* The strip each tile can ever show; see STRIPS in melt.ts. */
            defs += `<clipPath id="${clipId}"><rect x="${ix(x0)}" y="${ix(y0)}" width="${ix(cw)}" height="${ix(ch)}"/></clipPath>` +
                `<clipPath id="${stripId}">${stripRect(x0, y0, cw, ch, pxo, pyo, gdx, gdy)}</clipPath>`;
            /* The strip's corner less the margin, from the rounded numbers the
               clip above is written from (stripRect in melt.ts). */
            const iv = (v) => Number(ix(v));
            const ox = iv(x0) - iv(pxo) - Math.max(0, iv(gdx)) - 1 - mx;
            const oy = iv(y0) - iv(pyo) - Math.max(0, iv(gdy)) - 1 - my;
            const pics = `<use href="${SRC}"/><use href="${SRC}" transform="translate(${ix(c2x)},${ix(c2y)})"/>`;
            parts +=
                /* will-change, as the melt family carries. Without it these tiles are
                   not promoted, and Blink re-rasters them on the main thread every
                   frame: six pieces on a gallery page ran at 30 fps with Map Collage
                   alone and 120 with Map Collage AND (the old) Melt Streams — MORE work and 72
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
                    `<g clip-path="url(#${stripId})">` +
                    (look
                        ? `<g transform="translate(${ix(ox)},${ix(oy)})" filter="url(#${gdy === 0 ? lhId : lvId})"><g transform="translate(${ix(-ox)},${ix(-oy)})">${pics}</g></g>`
                        : `<g${laneLook}>${pics}</g>`) +
                    `</g></g></g></g>`;
            if (outline) {
                parts += `<rect x="${ix(x0)}" y="${ix(y0)}" width="${ix(cw)}" height="${ix(ch)}" fill="none" stroke="#fff" stroke-opacity="0.3" stroke-width="1"/>`;
            }
        });
        if (plan.marks) {
            let g = "";
            for (const m of plan.marks) {
                if (m.k === "line") {
                    g += `<line x1="${fx(m.x1, 1)}" y1="${fx(m.y1, 1)}" x2="${fx(m.x2, 1)}" y2="${fx(m.y2, 1)}" stroke="#fff" stroke-width="${ix(m.w)}" opacity="${fx(m.op)}"/>`;
                }
                else if (m.k === "cross") {
                    const { x, y } = m;
                    g += `<path d="M ${fx(x - 5, 1)} ${fx(y, 1)} h 10 M ${fx(x, 1)} ${fx(y - 5, 1)} v 10" stroke="#fff" stroke-width="1" opacity="0.8" fill="none"/>`;
                }
                else if (m.k === "text") {
                    g += `<text x="${fx(m.x, 1)}" y="${fx(m.y, 1)}" font-size="${fx(m.size, 1)}" fill="${m.fill}" opacity="${fx(m.op)}">${esc(m.text)}</text>`;
                }
                else if (m.k === "rect") {
                    g += `<rect x="${fx(m.x, 1)}" y="${fx(m.y, 1)}" width="${fx(m.w, 1)}" height="${fx(m.h, 1)}" fill="#fff" opacity="0.9"/>`;
                }
                else {
                    const { vert, x, y, len, wdt, anim } = m;
                    const d = vert ? `M ${fx(x, 1)} ${fx(y, 1)} v ${fx(len, 1)}` : `M ${fx(x, 1)} ${fx(y, 1)} h ${fx(len, 1)}`;
                    let a = "";
                    if (anim?.kind === "jump") {
                        const jump = vert ? `0,${fx(-len * 0.8, 1)}` : `${fx(-len * 0.8, 1)},0`;
                        a = `<animateTransform attributeName="transform" type="translate" values="0,0;0,0;${jump};0,0" keyTimes="0;0.45;0.5;1" calcMode="discrete" dur="${fx(anim.dur, 1)}s" repeatCount="indefinite"/>`;
                    }
                    else if (anim) {
                        a = `<animate attributeName="opacity" values="1;1;0;1;1" keyTimes="0;0.4;0.5;0.6;1" calcMode="discrete" dur="${fx(anim.dur, 1)}s" repeatCount="indefinite"/>`;
                    }
                    g += `<path d="${d}" stroke="#e01030" stroke-width="${fx(wdt, 1)}" stroke-dasharray="${fx(wdt * 1.6, 1)} ${fx(wdt * 2, 1)}" fill="none">${a}</path>`;
                }
            }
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
            g += `<rect width="${ix(sw)}" height="${ix(sh)}" filter="url(#mcGrain)" style="mix-blend-mode:overlay" opacity="${fx(plan.grainOp)}"/>`;
            parts += g;
        }
        /* The flattened map, laid under the tiles. It used to fade in on an
           Old / New slider; Old (tiles alone) was deleted 27 Nov. */
        const nw = mapNew(ctx);
        defs = nw.defs + defs;
        parts = nw.overlay + parts;
        if (!parts)
            return {};
        return { defs, overlay: `\n  <g data-l="mapCollage" font-family="monospace">${parts}</g>` };
    },
};
export default [mapCollage];
//# sourceMappingURL=map.js.map