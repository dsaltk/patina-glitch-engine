/**
 * The garden, third version: a meadow of tall grass and dandelions rising
 * from the foot of the frame, its skyline shaped by the picture.
 *
 * Two earlier layouts were rejected by eye on 12 Dec. Plants gated cell by
 * cell across the whole frame read as "flowers everywhere, no composition";
 * composed clumps on a coarse grid read as "twelve sticker patches side by
 * side", floating in mid-air. A meadow is grounded by construction: it
 * grows from the bottom edge up, every plant stands in grass, the near rows
 * are large and cut by the frame and the far rows small. What makes each
 * piece's meadow its own is the skyline, which the PICTURE draws: the field
 * climbs highest over the piece's dominant tone (its darkest masses on a
 * dark piece, its lightest on a light one) and stays low elsewhere, so it
 * wraps that artwork's own shapes.
 *
 * Rule 1 holds because nothing here reads the image. The meadow is planted
 * whole in two grids of cells: a front band of tall cells along the bottom
 * and a field of square cells above it. A GATE filter on the original (the
 * Halftone / Pixelate trick) scores each cell — a ramp rising toward the
 * foot of the frame, plus the dominant tone averaged up and down its column,
 * plus a little scatter — samples it at the cell's centre, holds it over
 * the cell (dot, tile, dilate) and thresholds it against a level that falls
 * with the days. Every plant is drawn inside its own cell, so it shows
 * whole or not at all. Because the column term barely changes from one row
 * to the next and the ramp always favours the row below, a cell opens only
 * over open ground: the meadow rises, it never floats.
 *
 * Where the gate goes is the whole cost. The plants sway, so the masks that
 * draw them change every frame; a gate inside them re-ran its filter for
 * every mask on every frame — 1.1 s a frame. So the gate sits on the other
 * side: each toned picture is gated once, inside a promoted layer that is
 * rasterised once, and only the plain shapes in the masks above it move.
 *
 * Each plant lives the dandelion's life on its own clock (bud, flower,
 * closed head, clock, and round again), so any meadow is a mix of stages
 * and changes week to week.
 *
 * Integer arithmetic throughout; NOT YET MIRRORED in patina-contracts.
 */
import { fxDiv } from "./fmt.js";
import { V, PAUSE, td, sin, lehmer, ink, bundle, flowerHead, closedHead, rosette, clock, tone, LINE, HAIR, HAIR_OP, BODY, CORE, LINE_TONES, VIVID, PALE, ASH, ASH_DAYS, } from "./garden.js";
/** Every variant is drawn at this head size and instanced at its own. */
const REF = 380;
/** Variants per stage, and of grass tufts. */
const VARS = 7;
/* ── the meadow's cells ────────────────────────────────────────────────────
 *
 * The field above is BACK_COLS square cells across; the front band below it
 * is FRONT_COLS tall cells, as high as whatever is left once the field has
 * whole rows covering at most FIELD% of the frame — about 37% on the
 * 719 x 949 pieces. */
const BACK_COLS = 6;
const FRONT_COLS = 3;
const FIELD = 75;
/* ── the score ─────────────────────────────────────────────────────────────
 *
 * In thousandths: the ramp gives GROUND at the foot of the frame falling to
 * 0 at the top; the dominant tone, blurred TONE_X% of a cell across and
 * TONE_Y% of the frame up and down (so it is nearly the same all the way up
 * a column), weighs TONE; the scatter (a vertically stretched turbulence,
 * so whole columns lean together) weighs SCAT. They sum to at most 1: every
 * primitive clamps to 0..1. */
const GROUND = 400;
const TONE = 480;
const SCAT = 120;
const TONE_X = 40;
const TONE_Y = 22;
/** The flowers' colour is the original's own, at the flower's place: its
 *  neighbourhood colour a little saturated (x1.7) and only lightly lifted
 *  (gamma .7, floor .06), so a blue robe grows blue flowers and a dark
 *  corner dark ones. The first garden's VIVID / PALE lifts (gamma .42 /
 *  .35 with a .16 / .35 floor) bleached most pieces to near-white pastel:
 *  13 Dec, "they should get the colour of the original artwork". The
 *  florets of open flowers are the one lifted tone, so a head still has a
 *  light heart. */
export const TRUE_TONE = [170, 70, 6, 0];
export const FLORET_TONE = [170, 50, 20, 0];
/** The outline: the original's colour at that place taken down to a
 *  quarter of its light (amplitude .25 — a gamma alone leaves a pure
 *  magenta as bright as it was), so the edge is a deep shade of the flower
 *  rather than flat ink. It is OUT_W drawing units wider than the plant on
 *  every side by the drawing's weight in OUT_W, under a pixel round most
 *  plants on the working frame and about two on the heavy side of the
 *  largest. */
export const OUTLINE_TONE = [130, 140, 0, 0, 25];
const OUT_W = [3, 6, 4, 8, 5, 3, 7];
/** The outline of one drawing, `w` units round it: drawn shifted down and
 *  right by about its own width, so its lower-right side is a heavy line
 *  and its upper-left a hairline — an ink line's thick and thin, not a
 *  uniform keyline (13 Dec: "more thin, thick and thin lines"). */
function outline(d, w) {
    return `<g transform="translate(${td(w * 2, 3)} ${td(w * 9, 10)})" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">` +
        `<path d="${d.head.fill}" fill="#fff" stroke-width="${2 * w}"/>` +
        (d.head.line ? `<path d="${d.head.line}" stroke-width="${LINE + 2 * w}"/>` : "") +
        `<path d="${d.head.hair}" stroke-width="${HAIR + 2 * w}"/>` +
        `<path d="${d.stem}" stroke-width="${16 + 2 * w}"/>` +
        `<g fill="#fff" stroke-width="${2 * w}">${d.head.dot}</g></g>`;
}
/** Slope of the threshold: past `t` by 1/STEP and a cell is fully on. */
const STEP = 50;
/** The grass's edge: on SOFT_LEAD (thousandths) below the plants'
 *  threshold, fading over 1/STEP_SOFT beneath that — about a cell. */
const STEP_SOFT = 25;
const SOFT_LEAD = 0;
/** The grass rows: tufts GRASS_H% of the drawing tall at the front, set
 *  GRASS_DX apart, each row GRASS_STEP% of its height above the last. */
const GRASS_H = 230;
const GRASS_DX = 950;
const GRASS_STEP = 60;
const GRASS_ROWS = 60;
/** What a cell's score must reach, in thousandths, by age. */
export function formThreshold(days) {
    return 750 - td(230 * days, days + 350);
}
/* ── the wind ─────────────────────────────────────────────────────────────
 *
 * Wind blows from the left, always: stems lean right, grass curls right and
 * seeds leave to the right and up. One direction across the whole garden is
 * what makes a hundred scattered plants read as one meadow in one weather.
 *
 * Every drawing has PHASES swaying copies, each a beat apart and a little
 * slower than the last, rotating about the plant's foot; a cell points at
 * one. Each layer of a plant (body, lines, florets) is its own copy with
 * the same timing, so the masks move as one plant. */
export const PHASES = 3;
/** Sway, tenths of a degree either way: plants, grass. */
const SWAY_PLANT = 22;
const SWAY_GRASS = 50;
/** Seeds fly this percent of the second garden's distance: they must fade
 *  out before they leave their own cell, or the gate cuts them mid-air. */
const REACH = 38;
/** Percent of a clock's seeds that take to the air, and on how many of the
 *  clock variants: every clock in the garden is a <use> of one, and a use
 *  clones its animations, so flyers on every variant came to ~1,500 SMIL
 *  animations ticking on every frame of every gust, and the frame over a
 *  glitch went from 9 ms to 21. They also have a mask of their own (`F`), so
 *  a flight does not redraw every clock's hairs. */
const FLY = 8;
const FLY_VARS = 2;
/* The sway is STEPPED: TICKS discrete values a cycle, a tick every TICK
 * tenths of a second, and every copy on the same clock (its offset a whole
 * number of ticks). A mask that holds a moving shape is redrawn whole on
 * every frame it moves, gated-off cells included, and a smooth sway cost
 * 14 ms a frame; stepped, the masks are redrawn ~2.5 times a second and
 * every other frame is free. At this size the sway is a pixel or two at a
 * flower's head, so a step is a fraction of a pixel and reads as motion,
 * not as a jerk. */
const TICKS = 16;
const TICK = 4;
export function swayAnim(p, amp, fx, fy, slow) {
    const c = ` ${fx} ${fy}`;
    const vals = [];
    for (let k = 0; k < TICKS; k++)
        vals.push(fxDiv(amp * sin(td(k * 360, TICKS)), 10000, 2) + c);
    const dur = TICKS * TICK, beg = ((p * 5 + slow * 3) % TICKS) * TICK;
    return `<animateTransform attributeName="transform" type="rotate" values="${vals.join(";")}" calcMode="discrete" ` +
        `dur="${fxDiv(dur, 10, 1)}s" begin="-${fxDiv(beg, 10, 1)}s" repeatCount="indefinite"/>`;
}
/** One variant of a plant, drawn around its head at (0, 0): the stage's
 *  head, a stem down to its foot, and a small rosette there. A clock's
 *  flying seeds come once per phase, so neighbouring clocks let go at
 *  different moments. */
function variant(band, v, wind) {
    const g = lehmer(9173 + band * 131 + v * 7);
    /* Each variant its own head size against its stem, 70-125% (12 Dec:
       "they look like the same shape"): a small head high on a long stem, a
       fat one low on a short one. Drawn first so the rest of the variant's
       draws follow it. */
    const s = td(REF * (70 + g(56)), 100);
    let head = ink();
    const fly = [];
    if (band === 0) {
        /* A bud: a tight bundle, each variant its own length, girth and lean.
           Larger than the second garden's: a bud a third of a head across read
           as a speck. */
        bundle(g, head, 0, 0, -90 - 8 + g(17), td(s * (48 + g(18)), 100), td(s * (10 + g(5)), 100), g(15), 11);
    }
    else if (band === 3) {
        /* A closed head: a flower gone over, ripening its seeds. */
        closedHead(g, head, 0, 0, td(s * 80, 100));
    }
    else if (band === 1) {
        flowerHead(g, head, 0, 0, td(s * 70, 100));
        head.dot = ringsOf(head.dot);
    }
    else {
        /* The same clock for every phase: its own generator restarted, so the
           head is identical and only when its flyers leave differs. */
        /* How far gone the clock is: a full ball, half blown, or a few seeds
           left on a bare receptacle. */
        const hs = g(1 << 30), blown = [4, 12, 25, 45, 62][g(5)] + g(8);
        for (let p = 0; p < PHASES; p++) {
            const h = ink();
            const f = { pct: wind && v < FLY_VARS ? FLY : 0, dur: 14 + p * 5 + v, beg: p * 4 + v * 3, wind, out: [], reach: REACH };
            clock(lehmer(hs), h, 0, 0, s, blown, f);
            if (p === 0)
                head = h;
            fly.push(f.out.join(""));
        }
    }
    /* Stems lean downwind: the head stands right of its foot. */
    /* The stem and rosette belong to the variant, not the stage: a plant
       keeps its height, lean and leaves as it goes from bud to clock, so it
       stands in the same place all its life. */
    const gs = lehmer(5531 + v * 13);
    /* Stems 1.4-2.6 heads long (13 Dec: 0.65-1.45 read as short handles),
       leaning up to a third of their length; a lean is written so no
       division sees a negative. */
    const L = td(REF * (140 + gs(120)), 100);
    const l = td(L * gs(40), 100) - td(L * 8, 100);
    const r = ink();
    rosette(gs, r, -td(l * 4, 3), L, td(REF * 70, 100));
    return {
        head, fly, L, l,
        stem: `M${-l} ${L}Q${td(l, 3)} ${td(L, 2)} 0 0`,
        leafLine: r.line, leafHair: r.hair, leafFill: r.fill,
    };
}
/** A flower head's florets come as one <path> each, 83 of them, and a
 *  swaying mask redraws every one on every frame: the flowers alone took
 *  12 ms a frame. Merged ring by ring (flowerHead's rows: 30, 24, 18, 11),
 *  a head is four paths. A ring's own florets now show each other's edges
 *  where they overlap, which reads as more florets, not as a fault; the
 *  rings still cover the ones beneath, so the dome keeps its depth. */
const RINGS = [30, 24, 18, 11];
function ringsOf(dot) {
    const all = [...dot.matchAll(/<path d="([^"]*)" stroke="#000" stroke-width="([^"]*)"\/>/g)];
    let out = "", k = 0;
    for (const n of RINGS) {
        const ring = all.slice(k, k + n);
        k += n;
        if (ring.length)
            out += `<path d="${ring.map((m) => m[1]).join("")}" stroke="#000" stroke-width="${ring[0][2]}"/>`;
    }
    return out;
}
/** A tuft of grass, standing on (0, 0): 7-13 blades from a narrow base,
 *  most curling downwind. Drawn at REF_GRASS units tall. */
const REF_GRASS = 420;
function tuft(v) {
    const g = lehmer(4421 + v * 37);
    const n = 7 + g(7);
    let d = "";
    for (let k = 0; k < n; k++) {
        const bx = g(160) - 80, h = td(REF_GRASS * (40 + g(61)), 100), lean = g(td(h * 70, 100)) - td(h * 15, 100);
        d += `M${bx} 0Q${bx + td(lean, 4)} ${-td(h * 6, 10)} ${bx + lean} ${-h}`;
    }
    return d;
}
/** A ramp in red from 0 at the top to `ground` thousandths at the foot:
 *  eight flood slabs merged and blurred into one slope. */
function ramp(W, H, ground) {
    let m = "";
    const N = 8, sh = td(H + N - 1, N);
    for (let k = 0; k < N; k++) {
        m += `<feFlood x="0" y="${k * sh}" width="${W}" height="${sh}" flood-color="rgb(${td(ground * 255 * k, 1000 * (N - 1))},0,0)" result="r${k}"/>`;
    }
    return m + `<feMerge>${Array.from({ length: N }, (_, k) => `<feMergeNode in="r${k}"/>`).join("")}</feMerge>` +
        `<feGaussianBlur stdDeviation="${td(sh, 2)}"/>` +
        `<feColorMatrix type="matrix" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1" result="gR"/>`;
}
/** The meadow's gate: white over every cell whose score has passed `t`,
 *  transparent elsewhere. Static — rasterised once. `t` < 0 returns the
 *  held score as grey, for tuning scripts. */
function gate(id, W, H, cb, fw, FH, t, seed, soft = false) {
    const s0 = fxDiv(td(W, 8) * 25, 100, 1);
    /* A blur fades into the transparent outside the frame; a colour matrix
       works unpremultiplied, so re-opaquing straight after a blur divides that
       fade back out — the blur of only what is inside. Without it every
       frame edge read as a hard outline. */
    const opaque = `<feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 0 1"`;
    const k = STEP * t - 1000;
    const icpt = k > 0 ? `-${fxDiv(k, 1000, 3)}` : fxDiv(-k, 1000, 3);
    /* Soft: fully on SOFT_LEAD past t (the grass a little ahead of the
       plants), fading to nothing over 1/STEP_SOFT below that. */
    const ks = STEP_SOFT * (t - SOFT_LEAD) - 1000;
    const icptS = ks > 0 ? `-${fxDiv(ks, 1000, 3)}` : fxDiv(-ks, 1000, 3);
    const top = H - FH, b2 = td(cb, 2), f2 = td(fw, 2), h2 = td(FH, 2);
    const fq = td(10000, cb * 15);
    return `<filter id="${id}" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">` +
        `<feColorMatrix in="SourceGraphic" type="matrix" values=".2126 .7152 .0722 0 0 .2126 .7152 .0722 0 0 .2126 .7152 .0722 0 0 0 0 0 0 1"/>` +
        `<feGaussianBlur stdDeviation="${s0}"/>${opaque} result="y"/>` +
        /* The dominant tone: dark share in red, light share in green, averaged
           over the whole frame; T = 1 where dark has the larger share. */
        `<feComponentTransfer in="y"><feFuncR type="discrete" tableValues="1 0 0"/><feFuncG type="discrete" tableValues="0 0 1"/><feFuncB type="discrete" tableValues="0"/></feComponentTransfer>` +
        `<feGaussianBlur stdDeviation="${td(W, 2)}"/>${opaque}/>` +
        `<feColorMatrix type="matrix" values="1 -1 0 0 .5 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1"/>` +
        `<feComponentTransfer><feFuncR type="discrete" tableValues="0 1"/></feComponentTransfer>` +
        `<feColorMatrix type="matrix" values="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 0 0 1" result="T"/>` +
        /* |y - T| — a dark piece (T = 1) scores 1 - y, a light one y — then
           spread up and down the column. A magnitude by difference, never
           arithmetic (../CLAUDE.md). */
        `<feBlend in="y" in2="T" mode="difference"/>` +
        `<feGaussianBlur stdDeviation="${fxDiv(cb * TONE_X, 100, 1)} ${fxDiv(H * TONE_Y, 100, 1)}"/>${opaque}/>` +
        `<feColorMatrix type="matrix" values="${fxDiv(TONE, 1000, 3)} 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1" result="tR"/>` +
        /* The scatter: turbulence carries noise in alpha, so it is made opaque
           before any arithmetic (../CLAUDE.md). Stretched five times up the
           frame, so a column leans one way all the way up. */
        `<feTurbulence type="fractalNoise" baseFrequency="${fxDiv(fq, 1000, 4)} ${fxDiv(fq, 5000, 4)}" numOctaves="2" seed="${seed}"/>` +
        `<feColorMatrix type="matrix" values="${fxDiv(SCAT, 1000, 3)} 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1" result="nR"/>` +
        `<feComposite in="tR" in2="nR" operator="arithmetic" k2="1" k3="1" result="m0"/>` +
        ramp(W, H, GROUND) +
        `<feComposite in="m0" in2="gR" operator="arithmetic" k2="1" k3="1" result="m"/>` +
        /* The grass's gate: the score itself, unheld, with a soft edge. */
        (soft ? `<feComponentTransfer><feFuncR type="linear" slope="${STEP_SOFT}" intercept="${icptS}"/></feComponentTransfer>` +
            `<feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 1 0 0 0 0"/></filter>` :
            /* One sample at each cell's centre, held over the cell: the field's
               square cells above, the front band's tall ones below. */
            `<feFlood x="${b2 - 1}" y="${b2 - 1}" width="2" height="2" flood-color="#fff" result="d1"/>` +
                `<feComposite in="d1" in2="d1" operator="over" x="0" y="0" width="${cb}" height="${cb}" result="d2"/><feTile in="d2" result="d3"/>` +
                `<feComposite in="m" in2="d3" operator="in"/><feMorphology operator="dilate" radius="${b2 + 1}" x="0" y="0" width="${W}" height="${top}" result="hb"/>` +
                `<feFlood x="${f2 - 1}" y="${top + h2 - 1}" width="2" height="2" flood-color="#fff" result="e1"/>` +
                `<feComposite in="e1" in2="e1" operator="over" x="0" y="${top}" width="${fw}" height="${FH}" result="e2"/><feTile in="e2" result="e3"/>` +
                `<feComposite in="m" in2="e3" operator="in"/><feMorphology operator="dilate" radius="${f2 + 1} ${h2 + 1}" x="0" y="${top}" width="${W}" height="${FH}" result="hf"/>` +
                `<feMerge><feMergeNode in="hb"/><feMergeNode in="hf"/></feMerge>` +
                (t < 0
                    ? `<feColorMatrix type="matrix" values="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 0 0 1"/></filter>`
                    : `<feComponentTransfer><feFuncR type="linear" slope="${STEP}" intercept="${icpt}"/></feComponentTransfer>` +
                        `<feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 1 0 0 0 0"/></filter>`));
}
/** The two grids, in native units: the field's square cell, the front
 *  band's cell width and height. */
function cells(W, H) {
    const cb = td(W, BACK_COLS), rows = td(H * FIELD, 100 * cb);
    return { cb, fw: td(W, FRONT_COLS), FH: H - rows * cb, rows };
}
/* ── a plant's life ────────────────────────────────────────────────────────
 *
 * Every plant starts as a bud within its first BUD days, then runs its own
 * LIFE-day cycle: flower, closed head, clock, and a few days as a bud again
 * before it flowers anew. Each starts up to DELAY days late, so on day 0 the
 * meadow is all buds and by the second month it is every stage at once. */
const BUD = 12;
const DELAY = 40;
const LIFE = 100;
const STAGE_ENDS = [35, 45, 94];
function stageOf(days, delay) {
    const a = days - delay;
    if (a < BUD)
        return 0;
    const t = (a - BUD) % LIFE;
    return t < STAGE_ENDS[0] ? 1 : t < STAGE_ENDS[1] ? 3 : t < STAGE_ENDS[2] ? 2 : 0;
}
/** A stage's line tone: buds 1, flowers and closed heads 0, clocks 2. */
const LINE_OF = [1, 0, 2, 0];
/** How much of the glitch's colour the garden drains, in percent: none.
 *  The first garden greyed the glitch beneath it (up to 80%, over its first
 *  ASH_DAYS) so its petals would not vanish into an Extreme frame; on the
 *  meadow that turned most pieces black and white, and the artwork's own
 *  colours are the point (13 Dec: "don't change the colours of the
 *  background image"). The outlines now do the separating. The dusk hooks
 *  stay — formDusk, the tool's dusk layer — so it can come back as a
 *  number, not a rewrite. */
const MEADOW_ASH = 0;
function duskOf(days) {
    return days < ASH_DAYS ? td(days * MEADOW_ASH, ASH_DAYS) : MEADOW_ASH;
}
/** The dusk's opacity, as the saturation rect carries it ("" when none).
 *  For a viewer that draws the garden apart from the glitch and lays the
 *  dusk between them itself. */
export function formDusk(days) {
    const a = duskOf(days < 0 ? 0 : Math.floor(days));
    return a ? fxDiv(a, 100) : "";
}
export function formGardenMarkup(b, w, h, image = "#srcImg", imageAttr = "", dusk = true) {
    const W = Math.round(w), H = Math.round(h);
    const sleep = b.sleep === undefined || b.sleep < 0 ? 0 : b.sleep > PAUSE ? PAUSE : Math.floor(b.sleep);
    const wind = sleep === 0;
    const days = b.days < 0 ? 0 : Math.floor(b.days);
    const g = lehmer(b.seed * 7919 + 23);
    g(2); // was the pale / vivid choice; the draw stays so the scatter does not move
    const scatterSeed = 1 + g(9999);
    const T = TRUE_TONE;
    const S = fxDiv(W, V, 5);
    /* The drawings, once per (stage, variant): each layer a def of its own,
       then once more per phase, swaying about the plant's foot. The rosette is
       apart, because the ground does not sway. */
    const sw = (id, body, amp, fx, fy, slow, extra = () => "") => {
        let d = `<g id="${id}">${body}</g>`;
        if (wind)
            for (let p = 0; p < PHASES; p++)
                d += `<g id="${id}${p}">${swayAnim(p, amp, fx, fy, slow)}<use href="#${id}"/>${extra(p)}</g>`;
        return d;
    };
    let vdefs = "";
    const vInfo = [];
    /* Drawings by stage: 0 bud, 1 flower, 2 clock, 3 closed head. */
    for (let band = 0; band < 4; band++) {
        vInfo.push([]);
        for (let v = 0; v < VARS; v++) {
            const d = variant(band, v, wind), id = `gv${band}${v}`;
            vInfo[band].push(d);
            const fx = -d.l, fy = d.L, slow = v % 2;
            vdefs +=
                sw(`${id}B`, `<path d="${d.head.fill}" fill="#fff" fill-opacity="${BODY}"/><path d="${d.head.core}" fill="#fff" fill-opacity="${CORE}"/>`, SWAY_PLANT, fx, fy, slow) +
                    /* The glow is a wide faint stroke under each line, not a blur: a
                       blur over swaying content re-runs every frame. A clock's flyers
                       ride its sway, so they leave the head as it is at that moment. */
                    /* The stem is drawn with the head's lines, in the head's tone: in
                       the grass's tone it vanished into the grass (13 Dec). */
                    sw(`${id}L`, `<g fill="none" stroke="#fff" stroke-linecap="round">` +
                        `<path d="${d.stem}" stroke-width="14"/>` +
                        (d.head.line ? `<path d="${d.head.line}" stroke-width="26" stroke-opacity=".12"/><path d="${d.head.line}" stroke-width="${LINE}"/>` : "") +
                        `<path d="${d.head.hair}" stroke-width="${HAIR}" stroke-opacity="${HAIR_OP}"/></g>` + (band === 1 ? "" : `<g fill="#fff">${d.head.dot}</g>`), SWAY_PLANT, fx, fy, slow) +
                    /* The flyers ride the same stepped sway as their head, so they leave
                       it as it stands at that moment. */
                    (band === 2 && wind ? d.fly.map((f, p) => `<g id="${id}F${p}">${swayAnim(p, SWAY_PLANT, fx, fy, slow)}<g fill="none" stroke="#fff" stroke-linecap="round">${f}</g></g>`).join("") : "") +
                    (band === 1 ? sw(`${id}D`, `<g fill="#fff">${d.head.dot}</g>`, SWAY_PLANT, fx, fy, slow) : "") +
                    /* The outline: the same plant drawn OUT_W wider on every side,
                       painted dark beneath it, so a head keeps its edge over the
                       loudest glitch (13 Dec: over Extreme the heads had melted into
                       soft blobs of their own colour). It sways with the plant. */
                    sw(`${id}O`, outline(d, OUT_W[(v + band * 3) % OUT_W.length]), SWAY_PLANT, fx, fy, slow) +
                    `<g id="${id}R"><path d="${d.leafFill}" fill="#fff" fill-opacity=".22"/>` +
                    `<g fill="none" stroke="#fff"><path d="${d.leafLine}" stroke-width="5"/><path d="${d.leafHair}" stroke-width="${HAIR}" stroke-opacity=".6"/></g></g>`;
        }
    }
    for (let v = 0; v < VARS; v++) {
        vdefs += sw(`gt${v}`, `<path d="${tuft(v)}" fill="none" stroke="#fff" stroke-width="12" stroke-opacity=".7" stroke-linecap="round"/>`, SWAY_GRASS, 0, 0, v % 2);
    }
    /* The meadow. Every cell takes the same draws whatever the gate decides,
       so it is the same meadow at every age: the days move only the
       threshold, the plants' size in their first year and their stages. */
    const { cb, fw, FH, rows } = cells(W, H);
    const top = H - FH;
    const nv = (x) => td(x * V, W);
    const inst = {};
    const add = (k, u) => { inst[k] = (inst[k] ?? "") + u; };
    let n = 0;
    /* Plants grow with the garden: two thirds of their size on day 0, whole
       after a year. */
    const grow = days >= 365 ? 100 : 66 + td(days * 34, 365);
    /* A plant by its foot (fx, fy): the variant's stem runs from the head at
       (0, 0) to the foot at (-l, L). Mirrored, it leans upwind. */
    const plant = (stage, v, s, fx, fy, flip) => {
        const ph = wind ? String(n++ % PHASES) : "";
        const d = vInfo[stage][v], sc = fxDiv(s, REF, 3);
        const lx = td(d.l * s, REF), ly = td(d.L * s, REF);
        const tf = `translate(${flip ? fx - lx : fx + lx} ${fy - ly}) scale(${flip ? "-" : ""}${sc} ${sc})`;
        const id = `gv${stage}${v}`;
        add("O", `<use href="#${id}O${ph}" transform="${tf}"/>`);
        add("B", `<use href="#${id}R" transform="${tf}"/><use href="#${id}B${ph}" transform="${tf}"/>`);
        add("L" + LINE_OF[stage], `<use href="#${id}L${ph}" transform="${tf}"/>`);
        if (stage === 1)
            add("D", `<use href="#${id}D${ph}" transform="${tf}"/>`);
        if (stage === 2 && ph !== "" && v < FLY_VARS)
            add("F", `<use href="#${id}F${ph}" transform="${tf}"/>`);
    };
    const tuftAt = (k, v, sc, x, y, flip) => add(k, `<use href="#gt${v}${wind ? String(n++ % PHASES) : ""}" transform="translate(${x} ${y}) scale(${flip ? "-" : ""}${fxDiv(sc, 100, 2)} ${fxDiv(sc, 100, 2)})"/>`);
    /* One cell's dandelions: `np` of head size around `s0`, all inside
       [x0, x1] x [y0, y1] (V units) except below y1 when `cut` — the front
       band's may stand below the frame and be cut by it. */
    const cell = (x0, x1, y0, y1, np, s0, cut, below = 0) => {
        const cw = x1 - x0, chh = y1 - y0;
        const items = [];
        for (let k = 0; k < 5; k++) {
            const v = g(VARS), flip = g(6) === 0, delay = g(DELAY), ps = g(60), px = g(1000), py = g(1000);
            if (k >= np)
                continue;
            const st = stageOf(days, delay);
            const d = vInfo[st][v];
            /* Its size, a third either way of the cell's, then shrunk to fit:
               a plant is ~1.3 sizes either side of its stem and (1 + L/REF)
               sizes tall. */
            let s = td(td(s0 * (70 + ps), 100) * grow, 100);
            /* A head stays inside its own cell, but its stem may run down into
               the `below` units under it: the cell beneath is open whenever this
               one is (the ground ramp; 0 floating cells over 31 pieces), so a
               long stem is never cut by the gate, and the nearer row paints
               over it. */
            const hmax = td((chh + below) * 92, 100), wmax = td(cw * 46, 100);
            if (td(s * (REF + d.L), REF) > hmax)
                s = td(hmax * REF, REF + d.L);
            if (td(s * 13, 10) > wmax)
                s = td(wmax * 10, 13);
            const m = td(s * 13, 10), tall = td(s * (REF + d.L), REF);
            const fx = x0 + m + td((cw - 2 * m) * px, 1000);
            const headY = td(d.L * s, REF);
            const lo = y0 + tall, hiFoot = cut ? y1 + td(s, 2) : y1 + below - 20, hiHead = y1 + headY - td(s, 2);
            const hi = hiFoot < hiHead ? hiFoot : hiHead;
            const fy = lo >= hi ? lo : lo + td((hi - lo) * py, 1000);
            items.push([fy, () => plant(st, v, s, fx, fy, flip)]);
        }
        /* Back to front: an insertion sort on depth, bounded at five. */
        for (let i = 1; i < items.length; i++) {
            const it = items[i];
            let j = i - 1;
            while (j >= 0 && items[j][0] > it[0]) {
                items[j + 1] = items[j];
                j--;
            }
            items[j + 1] = it;
        }
        for (const [, f] of items)
            f();
    };
    /* Far rows first: a row nearer the front covers the one behind it. The
       field's rows shrink with distance, 62% of the front's size in the row
       above the front band down to 26% at the back. */
    for (let r = 0; r < rows; r++) {
        const depth = rows - 1 - r;
        const f = 62 - td(depth * 36, rows > 1 ? rows - 1 : 1);
        for (let q = 0; q < BACK_COLS; q++) {
            cell(nv(q * cb), nv(q * cb + cb), nv(r * cb), nv(r * cb + cb), 2 + g(3), td(900 * f, 100), false, nv(cb));
        }
    }
    for (let q = 0; q < FRONT_COLS; q++) {
        cell(nv(q * fw), nv(q * fw + fw), nv(top), nv(H), 3 + g(3), 1000, true);
    }
    /* The grass: one continuous field in rows across the whole width, far
       rows first, from below the foot of the frame up to its top. It is not
       cut into cells — its own gate is the same score, unheld and with a soft
       edge, so the meadow's skyline is a soft line that follows the picture
       instead of a row of boxes (12 Dec: per-cell grass read as separate
       clumps). A row's tufts and its step up to the next are set by its depth:
       the size runs from 100% at the foot through 62% at the field's edge to
       26% at the top. The nearest row stands in front of the dandelions, low enough that their stems rise out of it. */
    const HV = nv(H), TV = nv(top);
    const depthF = (y) => y >= TV ? 62 + td(38 * (y - TV), HV - TV) : 26 + td(36 * (y > 0 ? y : 0), TV);
    const rowsG = [];
    let y = HV + 200;
    for (let j = 0; j < GRASS_ROWS && y > 0; j++) {
        const f = depthF(y), h = td(td(REF_GRASS * GRASS_H, 100) * f, 100), dx = td(GRASS_DX * f, 100);
        const nx = td(V + dx - 1, dx);
        let row = "";
        for (let i = 0; i < nx; i++) {
            const v = g(VARS), flip = g(5) === 0, jx = g(dx), jy = g(td(h, 4) + 1), gz = g(60);
            const sc = td(td(td(GRASS_H * f, 100) * (70 + gz), 100) * grow, 100);
            row += `<use href="#gt${v}${wind ? String(n++ % PHASES) : ""}" transform="translate(${i * dx + jx - td(dx, 2)} ${y - jy}) scale(${flip ? "-" : ""}${fxDiv(sc, 100, 2)} ${fxDiv(sc, 100, 2)})"/>`;
        }
        rowsG.push(row);
        y -= td(h * GRASS_STEP, 100);
    }
    /* rowsG is near to far; paint far first. */
    for (let j = rowsG.length - 1; j >= 0; j--)
        add(j < 1 ? "H" : "G", rowsG[j]);
    const gmask = (id, soft) => gate(id + "f", W, H, cb, fw, FH, formThreshold(days), scatterSeed, soft) +
        `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><g filter="url(#${id}f)"><use href="${image}"${imageAttr}/></g></mask>`;
    const gates = gmask("gqM", false) + gmask("gqS", true);
    const mask = (id, body) => `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><g transform="scale(${S})">${body}</g></mask>`;
    /* The layers, back to front: grass, the plants' bodies, their lines by
       stage, the florets of open flowers, the seeds in flight, and the
       front band's nearest grass. */
    const ORDER = [
        ["G", "gdC"], ["O", "gdK"], ["B", "gdC"], ["L1", "gdL1"], ["L0", "gdL0"], ["L2", "gdL2"], ["D", "gdP"], ["F", "gdL2"], ["H", "gdC"],
    ];
    let masks = "";
    for (const [k] of ORDER)
        if (inst[k])
            masks += mask(`gm${k}`, inst[k]);
    const ash = duskOf(days);
    const defs = vdefs + gates + masks +
        tone("gdC", W, H, 29, 29, [td(T[0] * 80, 100), td(T[1] * 140, 100), td(T[2] * 4, 10), T[3]]) +
        tone("gdP", W, H, 11, 11, FLORET_TONE) +
        tone("gdK", W, H, 29, 29, OUTLINE_TONE) +
        LINE_TONES.slice(0, 3).map(([x, y], i) => tone("gdL" + i, W, H, x, y, T)).join("");
    /* A layer: the shapes' mask (which moves) over a promoted, gated toned
       picture (which does not, and is rasterised once). The gate must stay
       INSIDE the promoted group: on the masked group it is re-rasterised with
       every frame of the sway. */
    const layer = (m, gq, t) => `<g mask="url(#${m})"><g style="will-change:transform"><g mask="url(#${gq})"><g filter="url(#${t})"><use href="${image}"${imageAttr}/></g></g></g></g>`;
    let paint = "";
    for (const [k, t] of ORDER)
        if (inst[k])
            paint += layer(`gm${k}`, k === "G" || k === "H" ? "gqS" : "gqM", t);
    return (dusk && ash ? `<rect width="${W}" height="${H}" fill="#808080" style="mix-blend-mode:saturation" opacity="${fxDiv(ash, 100)}"/>` : "") +
        `<g${sleep > 0 ? ` opacity="${fxDiv(300 - sleep, 300)}"` : ""}><defs>${defs}</defs>${paint}</g>`;
}
/** The meadow's score field alone, held per cell, as grey: for tuning. Not
 *  part of any token. Also returns the cells, to sample. */
export function meadowField(w, h, seed) {
    const g = lehmer(seed * 7919 + 23);
    g(2);
    const W = Math.round(w), H = Math.round(h), c = cells(W, H);
    return { filter: gate("raw", W, H, c.cb, c.fw, c.FH, -1, 1 + g(9999)), ...c };
}
//# sourceMappingURL=formGarden.js.map