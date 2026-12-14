/**
 * PROTOTYPES (13 Dec), after Florian Zumbrunn's "Moments": three things the
 * ivy can borrow from it, each behind its own switch on `IvyState.proto`, so
 * the ivy is byte-for-byte what it was when none is on. Not mirrored, not
 * final, not yet tuned past a first look.
 *
 *  undergrowth  hairline tufts under the ivy, combed by a flow field, in a
 *               light and a dark tone of the original that interleave
 *               strand by strand: Moments' woven field of strokes. The
 *               leaves thin out and lose most of their black rim, so they
 *               sit on the grass instead of tiling the frame.
 *  plots        a quadtree over the frame. A plot opens the day the ivy
 *               first reaches it and is surveyed (ruled lines); then it
 *               heals (the original shows through, untreated), washes (a
 *               cool tint of the original, like Moments' teal squares) or
 *               stays ruled over the ruin.
 *  umbels       ivy's own flowers, on old wood high in the frame: rays,
 *               pale florets, then dark berries, on a yearly round. They
 *               use the three draws the removed flowers left at every leaf
 *               node, so no leaf moves.
 *
 * Rule 1 holds throughout: every colour is a toned copy of the original
 * shown through a mask, or flat ink. Integer arithmetic, bounded loops.
 */
import { fxDiv } from "./fmt.js";
import { V, td, sin, lehmer } from "./garden.js";
const cos = (d) => sin(d + 90);
const norm = (a) => ((a % 360) + 360) % 360;
function isqrt(n) {
    if (n <= 0)
        return 0;
    let x = n, y = td(x + 1, 2);
    while (y < x) {
        x = y;
        y = td(x + td(n, x), 2);
    }
    return x;
}
/** The original through a mask, toned by a filter (or untreated), on its
 *  own promoted layer: the same shape every ivy layer is painted in. */
export function through(maskId, filterId, image, imageAttr, opacity = "") {
    const op = opacity ? ` opacity="${opacity}"` : "";
    const pic = `<use href="${image}"${imageAttr}/>`;
    return `<g mask="url(#${maskId})"${op}>${filterId ? `<g filter="url(#${filterId})">${pic}</g>` : pic}</g>`;
}
/** A tone of the original that keeps its hue: blurred to a neighbourhood
 *  colour, saturated, and lifted or sunk by a gamma. x100 integers. */
function hueTone(id, w, h, blur, sat, amp, exp, off, hue = 0, region = "") {
    const fn = `type="gamma" amplitude="${fxDiv(amp, 100)}" exponent="${fxDiv(exp, 100)}" offset="${fxDiv(off, 100)}"`;
    return `<filter id="${id}" filterUnits="userSpaceOnUse" ${region || `x="0" y="0" width="${w}" height="${h}"`} color-interpolation-filters="sRGB">` +
        `<feGaussianBlur stdDeviation="${blur}" edgeMode="duplicate"/>` +
        (hue ? `<feColorMatrix type="hueRotate" values="${hue}"/>` : "") +
        `<feColorMatrix type="saturate" values="${fxDiv(sat, 100)}"/>` +
        `<feComponentTransfer><feFuncR ${fn}/><feFuncG ${fn}/><feFuncB ${fn}/><feFuncA type="linear" slope="0" intercept="1"/></feComponentTransfer></filter>`;
}
/* ── 1. undergrowth: a wind-swept field of strands ───────────────────────
 *
 * The first version followed Moments: short strands combed by a flow field
 * full of vortices, so the meadow curled into whirls. It read as marbling
 * behind the ivy (14 Dec: "make them more dense and more wiggly like flow
 * with the wind"). Now the wind lays it one way. Every strand rises and
 * leans to the right — the way the gusts travel (wind.ts) — the field only
 * bends slowly across the frame, and a few weak eddies are left to break
 * it. Each strand is a wave: one quadratic, then a chain of smooth ones
 * (`t`), each reflecting the last control point, so it swings from side to
 * side along its length like a ribbon in the wind, at one command per half
 * wave rather than one line every few pixels.
 *
 * No outline: every strand is a hairline of the original in one of five
 * tones, and the gaps between strands are what the picture beneath shows.
 *
 * The meadow rises: a strand is born when the front, climbing from the foot
 * of the frame over RISE days, reaches its seed (give or take RISE_JIT), and
 * draws out to its full length over GROW days.
 *
 * Grass units: GU across the frame. Each strand is seeded in a cell of a
 * jittered grid and traced forward along the field.
 */
const GU = 10000;
const GCELL = 150;
const PER_CELL = 3;
/** A half wave, STEP + up to STEP_SPREAD units along the field (~14-21
 *  px), and how many a strand has: 2-4, 30-85 px. Three settings so far,
 *  all 14 Dec: 11 px half waves with a 2-5 px swing read as crinkled
 *  hair; 19-29 px with 1.5-4 px, on strands up to 200 px, as combed fur
 *  ("make grass shorter ... make them more wiggly"). */
const STEP = 200;
const STEP_SPREAD = 90;
const MIN_WAVES = 2;
const WAVE_SPREAD = 2;
/** How far the first control point stands off the strand's line, either
 *  side: SWING + up to SWING_SPREAD units (~3-6 px of swing). */
const SWING = 42;
const SWING_SPREAD = 40;
const RISE = 1100;
const RISE_JIT = 260;
const GROW = 40;
/** The lean: straight up, turned LEAN + up to LEAN_SPREAD degrees to the
 *  right, per piece. */
const LEAN = 26;
const LEAN_SPREAD = 30;
/** The field's slow bends: three crossed sine waves, degrees each. */
const BENDS = [24, 24, 14];
/** Eddies: few, wide and weak — enough to break the field, not to curl it. */
const VORT = 2;
const VORT_SPREAD = 3;
const VR = 450;
const VR_SPREAD = 700;
const VPULL = 450;
const VPULL_SPREAD = 600;
/** Clumps: the field is turned by up to ±CLUMP_TURN degrees per patch of
 *  CLUMP units (~35 px), and a patch mostly takes one of the five tones,
 *  as Moments' clumps of colour do. */
const CLUMP = 480;
const CLUMP_TURN = 14;
const CLUMP_KEEP = 8;
/** The five tones, each the original under the strand: [saturate,
 *  amplitude, exponent, offset, hue turn], x100 but the hue. Deep, vivid,
 *  cool (turned toward blue), warm and light (toward yellow), and a pale
 *  cream; the hue turns stay within 55 degrees, so each piece still grows
 *  its own palette. */
const TONES = [[170, 58, 130, 0, 0], [240, 96, 85, 0, 0], [220, 95, 75, 2, -55], [230, 100, 55, 6, 50], [45, 100, 45, 18, 0]];
/** How often a clump takes each tone, in twentieths. Cream on one clump in
 *  three bleached every light piece to white hair. */
const TONE_SHARE = [4, 5, 4, 5, 2];
/** Strand widths by tone, in grass units (~0.9-1.3 px). */
const WIDTH = [18, 16, 16, 14, 12];
/** The flow field: a heading at every point — the lean, bent by three
 *  crossed sine waves of the position. */
function flow(f, x, y) {
    return norm(f[0] + td(BENDS[0] * sin(td(x * 360, f[4]) + f[1]), 1000) +
        td(BENDS[1] * sin(td(y * 360, f[5]) + f[2]), 1000) + td(BENDS[2] * sin(td((x + y) * 360, f[6]) + f[3]), 1000));
}
/** The field's direction at (x, y), as a vector in thousandths (not unit
 *  length): the sine field, plus each eddy's turn, strongest at its
 *  centre and gone at its rim. */
function fieldAt(f, vs, x, y, turn) {
    const a = flow(f, x, y) + turn(x, y);
    let vx = cos(a), vy = sin(a);
    for (const v of vs) {
        /* Squashed along x by ax%: an oval curl, not a circle. */
        const dx = td((x - v.x) * 100, v.ax), dy = y - v.y;
        if (dx >= v.r || dx <= -v.r || dy >= v.r || dy <= -v.r)
            continue;
        const d = isqrt(dx * dx + dy * dy);
        if (d >= v.r || d === 0)
            continue;
        const w = td((v.r - d) * v.pull, v.r);
        vx += td(td(-dy * v.dir * 1000 - dx * 250, d) * w, 1000);
        vy += td(td(dx * v.dir * 1000 - dy * 250, d) * w, 1000);
    }
    return [vx, vy];
}
export function undergrowth(seed, days, W, H, image, imageAttr, live = false) {
    const GH = td(H * GU, W);
    const gf = lehmer(seed * 104729 + 3);
    gf(2);
    const field = [270 + LEAN + gf(LEAN_SPREAD + 1), gf(360), gf(360), gf(360), 2400 + gf(3600), 2400 + gf(3600), 3000 + gf(4000)];
    const vs = [];
    const nv = VORT + gf(VORT_SPREAD + 1);
    for (let i = 0; i < nv; i++)
        vs.push({ x: gf(GU), y: gf(GH), r: VR + gf(VR_SPREAD), dir: gf(2) === 0 ? -1 : 1, pull: VPULL + gf(VPULL_SPREAD), ax: 55 + gf(96) });
    /* Each clump's turn and tone, one generator per clump, so a strand can
       ask any clump it wanders into. */
    const pc = td(GU + CLUMP - 1, CLUMP) + 1;
    const clump = (x, y) => {
        const cx = x < 0 ? 0 : td(x, CLUMP), cy = y < 0 ? 0 : td(y, CLUMP);
        const g = lehmer(seed * 7907 + cy * pc + cx + 1);
        /* Neighbouring clumps' seeds differ by one, and a Lehmer stream's first
           draw barely moves with its seed: read first, every clump took the
           same tone and the same turn. Discard it. */
        g(2);
        let pick = g(20), tone = 0;
        while (pick >= TONE_SHARE[tone]) {
            pick -= TONE_SHARE[tone];
            tone++;
        }
        return [g(2 * CLUMP_TURN + 1) - CLUMP_TURN, tone];
    };
    const turn = (x, y) => clump(x, y)[0];
    const tones = TONES.map(() => "");
    const cols = td(GU + GCELL - 1, GCELL), rows = td(GH + GCELL - 1, GCELL);
    const gs = lehmer(seed * 15485863 + 29);
    gs(2);
    for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++)
            for (let k = 0; k < PER_CELL; k++) {
                /* Seven draws a strand, taken whether or not it shows. */
                const x0 = c * GCELL + gs(GCELL), y0 = r * GCELL + gs(GCELL);
                const n = MIN_WAVES + gs(WAVE_SPREAD + 1), t = gs(10), jit = gs(2 * RISE_JIT + 1) - RISE_JIT;
                const sw0 = gs(2 * SWING_SPREAD + 1) - SWING_SPREAD, sw = sw0 >= 0 ? SWING + sw0 : sw0 - SWING;
                const step = STEP + gs(STEP_SPREAD + 1);
                const born = td((GH - y0) * RISE, GH) + jit;
                if (days < born)
                    continue;
                const shown = days - born >= GROW ? n : 1 + td((days - born) * (n - 1), GROW);
                let x = x0, y = y0, d = `M${x0} ${y0}`;
                for (let s = 0; s < shown; s++) {
                    const [vx, vy] = fieldAt(field, vs, x, y, turn);
                    const len = isqrt(vx * vx + vy * vy);
                    if (len === 0)
                        break;
                    const sx = td(vx * step, len), sy = td(vy * step, len);
                    /* The first half wave sets the swing, off the line by sw across it;
                       every later one reflects the control before it. */
                    d += s === 0 ? `q${td(sx, 2) - td(sy * sw, step)} ${td(sy, 2) + td(sx * sw, step)} ${sx} ${sy}` : `t${sx} ${sy}`;
                    x += sx;
                    y += sy;
                }
                /* The clump's own tone, eight strands in ten; the rest a warm light or
                   a deep stroke across it. */
                tones[t < CLUMP_KEEP ? clump(x0, y0)[1] : t < 9 ? 3 : 0] += d;
            }
    if (tones.every((x) => !x))
        return { defs: "", paint: "" };
    const S = fxDiv(W, GU, 5);
    const blur = Math.max(1, td(W * 2, 800));
    let defs = "";
    for (let i = 0; i < TONES.length; i++) {
        if (!tones[i])
            continue;
        const T = TONES[i];
        defs += `<mask id="ivmG${i}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><g transform="scale(${S})">` +
            `<path d="${tones[i]}" fill="none" stroke="#fff" stroke-width="${WIDTH[i]}" stroke-linecap="round" stroke-linejoin="round"/></g></mask>` +
            hueTone(`ivG${i}`, W, H, blur, T[0], T[1], T[2], T[3], T[4]);
    }
    /* Deep first, pale last: the light strands catch the eye. Two moving
       layers, the tones alternating between them, which sway against each
       other (wind.ts) so the field shimmers. Not one per tone: each promoted
       layer is a whole frame, and five of them with the ivy and the glitch
       went past the page's tile memory at 2x. Not one per wind column
       either: a gust running across the meadow was tried on 14 Dec and the
       two-layer sway preferred ("return to the previous animation"). */
    const sway = ["", ""];
    for (let i = 0; i < TONES.length; i++)
        if (tones[i])
            sway[i % 2] += through(`ivmG${i}`, `ivG${i}`, image, imageAttr);
    let paint = "";
    for (let j = 0; j < 2; j++)
        if (sway[j])
            paint += live ? `<g class="ivg ivg${j}">${sway[j]}</g>` : sway[j];
    return { defs, paint };
}
/* ── 2. plots ───────────────────────────────────────────────────────────── */
/** Root cells CELL0 units square (~184 px), split down to MAXD levels:
 *  SPLIT[d]% of the cells at depth d split in four. */
const CELL0 = 2048;
const MAXD = 4;
const SPLIT = [80, 70, 55, 40];
/** The finest cell, for finding a node's plot without a search. */
const FINE = CELL0 >> MAXD;
/** Moments' squares are not graph paper: a pale patch of the photo crossed
 *  by long straight strokes at irregular spacing and angles, like straw
 *  (13 Dec: a regular ruled grid read as "weird small grids"). A plot
 *  carries 5 + STRAW lines at its largest size, fewer as it shrinks; one
 *  in PALE_LINE is light. */
const STRAW = 20;
const PALE_LINE = 4;
/** The straw draws in over SURVEY days; the patch then comes in over WASH
 *  (pale or teal) or HEAL (the original), HOLD days after. */
const SURVEY = 24;
const HOLD = 30;
const WASH = 50;
const HEAL = 120;
export function plots(seed, vines, maxSeg, reach, days, VH, W, H, image, imageAttr, mask) {
    const cols = td(V + CELL0 - 1, CELL0), rows = td(VH + CELL0 - 1, CELL0);
    const fc = cols << MAXD, fr = rows << MAXD;
    const NEVER = 1 << 30;
    /* The tree, depth first, every cell's split decided by one draw. */
    const gq = lehmer(seed * 48271 + 11);
    const ps = [];
    const grid = new Array(fc * fr).fill(-1);
    for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
            const stack = [[c * CELL0, r * CELL0, CELL0, 0]];
            while (stack.length) {
                const [x, y, s, d] = stack.pop();
                if (d < MAXD && gq(100) < SPLIT[d]) {
                    const h2 = s >> 1;
                    /* Pushed in reverse so they come off in reading order. */
                    stack.push([x + h2, y + h2, h2, d + 1], [x, y + h2, h2, d + 1], [x + h2, y, h2, d + 1], [x, y, h2, d + 1]);
                    continue;
                }
                const id = ps.length;
                ps.push({ x: x, y: y, s: s, open: NEVER, fate: 0, dl: 0 });
                const n = s / FINE, fx0 = x / FINE, fy0 = y / FINE;
                for (let j = 0; j < n; j++)
                    for (let i = 0; i < n; i++)
                        grid[(fy0 + j) * fc + fx0 + i] = id;
            }
        }
    /* What becomes of each plot, decided whether or not the ivy ever comes. */
    const gp = lehmer(seed * 16411 + 5);
    for (const p of ps) {
        p.fate = gp(20);
        p.dl = gp(30);
    }
    /* A plot opens the day the first vine tip enters it. */
    for (const vn of vines)
        for (let k = 0; k <= maxSeg[vn.level]; k++) {
            const x = vn.pts[2 * k], y = vn.pts[2 * k + 1];
            if (x < 0 || y < 0 || x >= V || y >= VH)
                continue;
            const p = ps[grid[td(y, FINE) * fc + td(x, FINE)]];
            const d = reach(vn, k);
            if (d < p.open)
                p.open = d;
        }
    const ramp = (a, n) => (a <= 0 ? 0 : a >= n ? 100 : td(a * 100, n));
    const rect = (p, o) => `<rect x="${p.x}" y="${p.y}" width="${p.s}" height="${p.s}" fill-opacity="${fxDiv(o, 100)}"/>`;
    let heal = "", pale = "", teal = "", dark = "", light = "";
    for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        if (p.open === NEVER)
            continue;
        const a = days - p.open - p.dl;
        if (a <= 0)
            continue;
        const sv = ramp(a, SURVEY);
        /* 0-5 heal, 6-11 a pale patch, 12-14 a teal one, 15-19 straw only. */
        if (p.fate < 6) {
            const o = ramp(a - HOLD, HEAL);
            if (o)
                heal += rect(p, o);
        }
        else if (p.fate < 12) {
            const o = ramp(a - HOLD, WASH);
            if (o)
                pale += rect(p, td(o * 90, 100));
        }
        else if (p.fate < 15) {
            const o = ramp(a - HOLD, WASH);
            if (o)
                teal += rect(p, td(o * 85, 100));
        }
        /* The straw: each line runs from one side of the plot to another,
           mostly top to bottom or side to side, leaning by up to a quarter of
           the plot; one in five cuts a corner. Its own generator per plot. */
        const g = lehmer(seed * 3571 + i * 97 + 1);
        const n = 5 + td(p.s * STRAW, CELL0);
        let dk = "", lt = "";
        for (let j = 0; j < n; j++) {
            /* Leaning hard and mostly upright, like blades of grass; side to
               side only one in ten, or the crossings read as a grid again. */
            const kind = g(10), u = g(p.s), w = u + g(p.s + 1) - td(p.s, 2), c = w < 0 ? 0 : w > p.s ? p.s : w;
            const d = kind < 7 ? `M${p.x + u} ${p.y}L${p.x + c} ${p.y + p.s}`
                : kind < 8 ? `M${p.x} ${p.y + u}L${p.x + p.s} ${p.y + c}`
                    : `M${p.x + u} ${p.y}L${p.x + p.s} ${p.y + c}`;
            if (g(PALE_LINE) === 0)
                lt += d;
            else
                dk += d;
        }
        const op = ` stroke-opacity="${fxDiv(sv, 100)}"`;
        if (dk)
            dark += `<path d="${dk}"${op}/>`;
        if (lt)
            light += `<path d="${lt}"${op}/>`;
    }
    let defs = "", paint = "";
    const white = (body) => `<g fill="#fff">${body}</g>`;
    const blur = Math.max(1, td(W * 2, 800));
    if (teal) {
        /* Moments' darker squares: the original's luminance run from a deep
           slate to a pale cyan. */
        defs += mask("ivmPT", white(teal)) +
            `<filter id="ivPT" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}" color-interpolation-filters="sRGB">` +
            `<feColorMatrix type="matrix" values=".12 .40 .05 0 .03 .17 .55 .07 0 .09 .18 .58 .07 0 .13 0 0 0 0 1"/></filter>`;
        paint += through("ivmPT", "ivPT", image, imageAttr);
    }
    /* The pale patch: the original bleached toward cream, as if overexposed. */
    if (pale) {
        defs += mask("ivmPP", white(pale)) + hueTone("ivPP", W, H, blur, 70, 100, 45, 16);
        paint += through("ivmPP", "ivPP", image, imageAttr);
    }
    if (heal) {
        defs += mask("ivmPH", white(heal));
        paint += through("ivmPH", "", image, imageAttr);
    }
    const straw = (body) => `<g fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round">${body}</g>`;
    if (dark) {
        defs += mask("ivmPD", straw(dark)) + hueTone("ivPD", W, H, blur, 130, 45, 150, 0);
        paint += through("ivmPD", "ivPD", image, imageAttr, ".85");
    }
    if (light) {
        defs += mask("ivmPL", straw(light)) + hueTone("ivPL", W, H, blur, 90, 100, 50, 20);
        paint += through("ivmPL", "ivPL", image, imageAttr, ".8");
    }
    return { defs, paint };
}
/* ── 3. umbels ──────────────────────────────────────────────────────────── */
/** One leaf node in UMBEL_CHANCE of 13 carries an umbel, on a primary or a
 *  branch, in the upper UMBEL_ZONE% of the frame, once the node is MATURE
 *  days old: ivy flowers only as adult wood, where it has climbed to the
 *  light. */
export const UMBEL_CHANCE = 2;
export const UMBEL_ZONE = 62;
export const MATURE = 300;
/** Umbel radius and floret size, in units of V (~9 px and ~3 px). */
const UMB_R = 100;
const FLORET = 15;
/** An umbel's rays (vine-toned, under the leaves) and its florets or
 *  berries (over them), on its own generator so no draw elsewhere moves.
 *  The year turns per umbel: bud, flower, berry, spent. */
export function umbelMarkup(seed, us, days, W, H, image, imageAttr, mask, paleTone) {
    let rays = "", petals = "", ink = "", buds = "";
    for (const u of us) {
        const g = lehmer(seed * 2909 + u.key);
        const n = 7 + u.kind * 2;
        const stalk = 140 + g(90), a = u.hd + u.side * (55 + g(40));
        const cx = u.x + td(stalk * cos(a), 1000), cy = u.y + td(stalk * sin(a), 1000);
        rays += `<path d="M${u.x} ${u.y}Q${u.x + td(stalk * cos(a - u.side * 25), 2000)} ${u.y + td(stalk * sin(a - u.side * 25), 2000)} ${cx} ${cy}" stroke-width="12"/>`;
        const t = (days + u.spin * 7) % 365;
        for (let j = 0; j < n; j++) {
            const fa = u.spin + j * 137, fr = td(UMB_R * isqrt(td((j + 1) * 1000000, n)), 1000);
            /* The dome: florets toward the far side of the stalk sit a little
               higher, so the head reads as a ball and not a disc. */
            const fx = cx + td(fr * cos(fa), 1000), fy = cy + td(td(fr * sin(fa), 1000) * 80, 100) - td(fr * 20, 100);
            if (t >= 320)
                continue;
            rays += `<path d="M${cx} ${cy}L${fx} ${fy}" stroke-width="6"/>`;
            if (t < 50)
                buds += `<circle cx="${fx}" cy="${fy}" r="${td(FLORET * (40 + t), 100)}"/>`;
            else if (t < 200) {
                petals += `<use href="#iuf" transform="translate(${fx} ${fy}) rotate(${norm(fa * 3)}) scale(${fxDiv(FLORET * (90 + g(25)), 100 * 10, 3)})"/>`;
                ink += `<circle cx="${fx}" cy="${fy}" r="${td(FLORET * 32, 100)}" fill="#2a2a12"/>`;
            }
            else if (j % 3 !== 2) {
                /* Not every floret sets fruit; a full head of black dots read as
                   a cluster of insect eggs (second render). Blue-black, as ivy's. */
                const r = td(FLORET * (78 + g(26)), 100);
                ink += `<circle cx="${fx}" cy="${fy}" r="${r}" fill="#1b1830"/><circle cx="${fx - td(r * 35, 100)}" cy="${fy - td(r * 35, 100)}" r="${td(r * 30, 100)}" fill="#e6e8f6" fill-opacity=".5"/>`;
            }
        }
    }
    /* A floret: five round petals, drawn at ten units to the petal. */
    let f = "";
    for (let p = 0; p < 5; p++) {
        const px = td(11 * cos(p * 72), 1000), py = td(11 * sin(p * 72), 1000);
        f += `M${px - 7} ${py}a7 7 0 1 0 14 0a7 7 0 1 0 -14 0`;
    }
    let defs = `<path id="iuf" d="${f}"/>`, paint = "";
    if (petals) {
        defs += mask("ivmU", `<g fill="#fff">${petals}</g>`) + paleTone;
        paint += through("ivmU", "ivU", image, imageAttr);
    }
    const S = fxDiv(W, V, 5);
    if (ink || buds)
        paint += `<g transform="scale(${S})">${buds ? `<g fill="#3d4a1c">${buds}</g>` : ""}${ink}</g>`;
    void H;
    return { rays, defs, paint };
}
//# sourceMappingURL=ivyProto.js.map