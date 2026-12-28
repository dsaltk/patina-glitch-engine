/**
 * The garden, fourth version: ivy. It creeps in from the frame's edges on
 * the day Bloom is switched on, lengthens every day, branches, and over
 * years covers the picture; now and then a flower opens on it.
 *
 * Chosen on 13 Dec over the dandelion meadow ("they will grow in time and
 * cover the picture, sometimes flowers bloom on them"): ivy is what takes
 * over a ruin left alone, so it is the same story as the decay, told by
 * the owner's patience instead of by transfers.
 *
 * Growth is geometry, not a gate. Every vine is a walk of fixed-length
 * segments from a start on the frame's edge, its heading drifting with a
 * slowly changing curvature, turned back whenever it nears an edge, and
 * pulled gently upward, because ivy climbs. A vine is born on a day and
 * puts on RATE segments per hundred days; a branch is born some time after
 * its parent's tip has passed the node it springs from. A leaf grows at
 * every other node, alternating sides, and opens over LEAF_DAYS after the
 * tip passes it, so a vine's newest reach always ends in small leaves.
 *
 * Every vine takes the same draws at every age (all its segments and nodes
 * are walked, drawn or not), each from its own generator, so a vine on day
 * 2,000 is the vine on day 200 grown longer, and one vine cannot move
 * another.
 *
 * Colour is the original artwork's at each place (Rule 1: the renderer
 * reads the image, nothing here does): leaves in its true tone, veins and
 * flowers lifted, vines and outlines a deep shade of it — each a toned copy
 * of the original shown through a mask of the shapes that take it. The
 * outlines are the plants drawn a little wider, shifted, underneath: a
 * heavy line on the lower right and a hairline on the upper left.
 *
 * The plant is always stirring, each leaf on its stalk and the branches
 * under them, with a breeze now and then: still pictures bent by a filter
 * (wind.ts). A sleeping garden is still.
 *
 * Integer arithmetic throughout. What a token shows, and what patina-contracts
 * mirrors, is this plant as ivyGarden.ts writes it; `ivyMarkup` below is the
 * drawing that was tightened from, kept to compare against and for the
 * prototypes.
 */
import { fxDiv } from "./fmt.js";
import { V, PAUSE, td, sin, lehmer, tone, PALE } from "./garden.js";
import { undergrowth, plots, umbelMarkup, UMBEL_CHANCE, UMBEL_ZONE, MATURE } from "./ivyProto.js";
import { leafMaps, sheetDrop, mapFilter, windCell, windFilter, windMargin, grassWindStyle } from "./wind.js";
export const cos = (d) => sin(d + 90);
/* ── the vines ─────────────────────────────────────────────────────────────
 *
 * PRIMARY vines start on the frame's edge; each carries BRANCHES branch
 * slots and each branch TWIGS of its own. Segments are SEG units (of V =
 * 8000 across the frame) long; a vine has at most MAX_SEG[level] of them. */
export const PRIMARY = 9;
export const BRANCHES = 3;
export const TWIGS = 2;
export const SEG = 110;
export const MAX_SEG = [96, 64, 40];
/** The garden is grown: three years, and it stays as it stands (28 Dec, the
 *  owner's number). Left alone it filled in until about day 1,400, slower and
 *  slower, for a plant that looked the same and took longer to draw. */
export const GROWN_DAYS = 1095;
/** A leaf this large full grown, units of V per 100 of the drawings', carries
 *  a second colour of the picture; a smaller one is flat. That is the largest
 *  quarter. Each colour is a copy of the whole picture to the browser, and its
 *  time to open them grows faster than their number: two for every leaf was
 *  1.8 s of a grown garden's opening, this is 1.0, and at any size a leaf is
 *  looked at the two are hard to tell apart (28 Dec). */
export const TWO_TONE = 400;
/** Segments per hundred days, at the slowest and the spread above it. */
export const RATE = 22;
export const RATE_SPREAD = 16;
/** Curvature: change per segment and bound, degrees. */
export const CURV_STEP = 2;
export const CURV_MAX = 7;
/** Within EDGE units of the frame's edge a vine turns back, up to TURN
 *  degrees a segment; in the lower CLIMB_ZONE% of the frame it turns toward
 *  straight up by 1/CLIMB of the difference, so the ivy rises off the
 *  ground and then wanders: pulled up everywhere, every vine ended piled
 *  along the top edge (13 Dec). */
export const EDGE = 380;
export const TURN = 22;
export const CLIMB = 16;
export const CLIMB_ZONE = 55;
/** A primary is born in its first PRIMARY_DAYS, so the first sprigs show
 *  within a month; a branch BRANCH_DELAY..+BRANCH_SPREAD days after its
 *  parent's tip passes its node, so the cover keeps thickening for years
 *  (first tuning reached its full cover by day 800 and then stood still). */
export const PRIMARY_DAYS = 20;
export const BRANCH_DELAY = 40;
export const BRANCH_SPREAD = 420;
/** The vine's width in units (~6 px on the working frame for a primary;
 *  it was ~3.2 until 14 Dec, thickened on request until 7 was too thick),
 *  narrowing by VINE_TAPER a level; its end curls through CURL segments
 *  starting CURL_LEN% of a segment long and CURL_SHRINK% shorter each,
 *  turning CURL_TURN degrees and CURL_TIGHTEN more each. */
export const VINE_W = 66;
/** How far outside the frame a primary starts, units of V (~25 px). */
export const ROOT_OUT = 280;
export const VINE_TAPER = 12;
/** Curly leafless shoots off the stems, between the leaves (14 Dec: "add
 *  more curly stems without leafs in between"): at an odd node — the
 *  leaves sit on even ones — TENDRIL_CHANCE% of the time. Each is
 *  TENDRIL_MIN + up to TENDRIL_SPREAD short segments, the first long and
 *  each shorter, bending gently and then curling harder and harder into a
 *  spiral; it uncoils to full length over TENDRIL_DAYS after the vine's
 *  tip passes. Width and ink in units of V. */
export const TENDRIL_CHANCE = 30;
export const TENDRIL_MIN = 10;
export const TENDRIL_SPREAD = 4;
export const TENDRIL_DAYS = 30;
export const TENDRIL_W = 20;
export const TENDRIL_INK = 6;
/** Light and depth: the shadow's room round a cell, in units of V
 *  (~10 px), and how far the deepest leaves sank, in percent, toward
 *  DEPTH_TONE — only under `IvyProto.leaf` 0 now. Both the cast shadow and
 *  the depth are a deep green, never black (14 Dec: "dont use black as
 *  shadow use dark green"): the ink is already near-black and a black
 *  shade turned the mass to soot.
 *
 *  15 Dec, "the leaves look muddy and dirty": the green depth wash turned
 *  pink, blue and grey leaves brown, and a wide 70% shadow smudged the
 *  gaps. The clean leaves have no wash and a short, crisp shadow at 50%.
 *  Two versions that also lifted dark leaves into a deep green (a green
 *  screened inside each leaf; then that with depth as darker, richer
 *  colour) were set aside: "others lose the blacks and that's why they
 *  look flat". The near-black leaves are what give the mass its depth. */
export const SHADE_PAD = 140;
const DEPTH_DARK = 38;
const DEPTH_TONE = "#0d3a1f";
export const SHADOW_TONE = "#0f4424";
export const CURL = 12;
export const CURL_LEN = 120;
export const CURL_SHRINK = 9;
export const CURL_TURN = 16;
export const CURL_TIGHTEN = 6;
/* ── leaves and flowers ──────────────────────────────────────────────────── */
/** Leaf drawings, and the size of a full leaf in units of V (~24 px across
 *  the working frame's 719). Leaves are drawn at REF and scaled. */
export const LEAF_VARS = 6;
export const REF = 100;
export const LEAF = 430;
/** A leaf's size in percent of LEAF, from its size draw (70-129). The
 *  lowest 18 draws give the small leaves, 38-72%; the rest run from 72 to
 *  130%. They were 70-129% evenly, and every leaf read as one size (15
 *  Dec: "more variety ... make some smaller ones"). Reshaped, not redrawn,
 *  so no leaf moves and none changes kind. */
export const leafSize = (sz) => (sz < 88 ? 38 + (sz - 70) * 2 : 72 + td((sz - 88) * 58, 41));
/** Days a leaf takes to open after the tip passes its node. */
export const LEAF_DAYS = 24;
/** The ink of the whole drawing — the leaves' outline, rim and veins and
 *  the stems' outline: a very dark green. Near-black read as too heavy
 *  beside the greens (14 Dec: "very dark green instead of black"). */
export const INK = "#0f2618";
/** The stems' ink, units of V: a line `STEM_INK` wide each side, and a
 *  second copy dropped by STEM_DROP, so the stems carry the leaves'
 *  thick-and-thin line. Until 14 Dec the stems' outline was a toned copy
 *  of the picture and on most pieces did not show: stems without a line
 *  next to leaves with one read as two different drawings. */
export const STEM_INK = 9;
export const STEM_DROP = [8, 11];
/** The same line round a leaf's stalk, in the leaf's units at REF. */
export const STALK_INK = 160;
const STALK_DROP = [140, 190];
/** The speck of the original magnified into a leaf's colour, in frame
 *  pixels: small enough to be one colour. */
const SPECK = ".1";
/** The rim drawn round every leaf, hundredths of a unit at REF. Both it
 *  and the outline are 55% of what they were (14 Dec: thinned three times,
 *  each time asked for a little less). */
export const RIM = 275;
/** The room round a leaf in the wind's maps, in the leaf's units at REF
 *  (both sides together): what its tip swings through. */
export const WIND_PAD = 56;
/** Outline weights by drawing, hundredths of a unit at REF: the drop
 *  that makes the line thick on one side and thin on the other. */
export const OUT_W = [165, 330, 220, 385, 275, 165];
/* ── drawings ────────────────────────────────────────────────────────────── */
const P = (x, y) => `${x} ${y}`;
/** Point at angle a (degrees) and radius r from (cx, cy). */
const polar = (cx, cy, a, r) => P(cx + td(r * cos(a), 1000), cy + td(r * sin(a), 1000));
/** Integer square root (floor). */
function isqrtL(n) {
    if (n <= 0)
        return 0;
    let x = Math.floor(Math.sqrt(n));
    while (x * x > n)
        x--;
    while ((x + 1) * (x + 1) <= n)
        x++;
    return x;
}
/** A vein from (x0, y0) to (x1, y1), in hundredths of a unit: a filled
 *  sliver w wide at its foot and nothing at its end, bowed `bend` to its
 *  left. Tapered and curved, as a pen draws it — the straight even lines
 *  read as a wire frame (14 Dec: "they have only 3 lines connecting"). */
function vein(x0, y0, x1, y1, bend, w) {
    const dx = x1 - x0, dy = y1 - y0, len = isqrtL(dx * dx + dy * dy);
    if (len === 0)
        return "";
    const nx = td(-dy * 1000, len), ny = td(dx * 1000, len);
    const mx = td(x0 + x1, 2) + td(nx * bend, 1000), my = td(y0 + y1, 2) + td(ny * bend, 1000);
    const h = (n) => fxDiv(n, 100, 2);
    const o = (x, y, k) => `${h(x + td(nx * k, 1000))} ${h(y + td(ny * k, 1000))}`;
    return `M${o(x0, y0, td(w, 2))}Q${o(mx, my, td(w, 4))} ${h(x1)} ${h(y1)}Q${o(mx, my, -td(w, 4))} ${o(x0, y0, -td(w, 2))}Z`;
}
/** The leaf drawings. For each, half by half from the centre lobe out: the
 *  lobes as [angle, reach, spread] and between them the sinuses as [angle,
 *  reach, roundness], degrees and percent of the leaf's radius. `spread` is
 *  how wide the lobe stands behind its tip; a lobe with spread 0 has no
 *  tip and is a round ear. The five habits a single ivy carries: the
 *  classic five-lobed leaf, a shallow broad one, a narrow bird's foot, an
 *  arrowhead, a young leaf with hardly any lobes, and a wide three-lobed
 *  one. */
const SHAPES = [
    [[0, 112, 33], [31, 54, 14], [57, 86, 36], [92, 49, 12], [126, 62, 0]],
    [[0, 106, 37], [32, 63, 16], [60, 82, 38], [96, 55, 13], [129, 62, 0]],
    [[0, 120, 28], [28, 45, 12], [53, 92, 31], [88, 42, 12], [121, 60, 0]],
    [[0, 116, 35], [36, 52, 15], [70, 78, 35], [102, 50, 11], [133, 60, 0]],
    [[0, 102, 42], [34, 68, 18], [62, 76, 46], [96, 60, 16], [128, 63, 0]],
    [[0, 110, 38], [34, 55, 16], [63, 90, 38], [100, 52, 14], [131, 63, 0]],
];
/** An ivy leaf pointing along +x from its stalk's foot at (0, 0), drawn as
 *  Hedera's: a long central lobe, shorter side lobes, round ears and a
 *  heart-shaped base.
 *
 *  One continuous line. Every sinus and ear is passed along its tangent,
 *  so the outline turns there and never breaks; the only corners are the
 *  tips. The version before (14 Dec) ran quadratics from tip to notch and
 *  patched a tiny one into each notch, which left a nick at every shoulder
 *  and square ears (26 Dec: "better shaped leafs"); the first, all inward
 *  curves, was a seven-pointed star. */
function leaf(v) {
    const g = lehmer(4421 + v * 37);
    const stalkL = 30 + g(12), R = 60 + g(8);
    const cx = stalkL + td(R * 30, 100);
    /* In hundredths: a unit is ~half a pixel on the working frame. */
    const h = (n) => fxDiv(n, 100, 2);
    const X = (a, rr) => cx * 100 + td(rr * cos(a), 10);
    const Y = (a, rr) => td(rr * sin(a), 10);
    const at = (x, y) => `${h(x)} ${h(y)}`;
    /* From (x, y), `l` hundredths of a unit in the direction `a`. */
    const step = (x, y, a, l) => at(x + td(l * cos(a), 1000), y + td(l * sin(a), 1000));
    const rad = (pct) => td(R * pct, 100);
    const notch = rad(20);
    const shape = SHAPES[v];
    /* One half, from the foot round to the centre's tip or back: `sd` is
       which side, and each side takes its own small differences, so no leaf
       is its own mirror image. */
    const half = (sd) => shape.map(([a, r, k], i) => {
        const da = g(7) - 3, dr = g(7) - 3;
        return i === 0 ? [0, rad(r), k] : [sd * (a + da), rad(r + dr), k];
    });
    const up = half(-1), down = half(1);
    /* The curve between two neighbours of one half, always from the lobe `L`
       to the sinus `S` or the other way: off a tip it leaves along the lobe's
       side, `spread` degrees off its axis; at a sinus and an ear it runs
       square to the radius. */
    const handles = (L, S, sd) => {
        const [la, lr, lk] = L, [sa, sr, sk] = S;
        const lx = X(la, lr), ly = Y(la, lr), sx = X(sa, sr), sy = Y(sa, sr);
        const dx = lx - sx, dy = ly - sy, len = isqrtL(dx * dx + dy * dy);
        /* Toward the lobe, along the sinus' own tangent. */
        const toL = Math.abs(la) < Math.abs(sa) ? -1 : 1;
        const sh = step(sx, sy, sa + sd * toL * 90, R * sk);
        if (lk === 0)
            return [step(lx, ly, la - sd * toL * 90, R * 24), sh];
        return [step(lx, ly, la + 180 + sd * toL * lk, td(len * 45, 100)), sh];
    };
    const foot = at(X(180, notch), 0);
    let d = `M${foot}`;
    /* From the foot out over the ear, and back in over the other: the ear
       falls behind the foot, which makes the heart. */
    const ear = (E, sd) => [
        step(X(180, notch), 0, 180 - sd * 48, R * 24),
        step(X(E[0], E[1]), Y(E[0], E[1]), E[0] + sd * 90, R * 30),
    ];
    const n = shape.length - 1;
    const [e1, e2] = ear(up[n], -1);
    d += `C${e1} ${e2} ${at(X(up[n][0], up[n][1]), Y(up[n][0], up[n][1]))}`;
    for (let i = n; i > 0; i--) {
        const lobe = i % 2 === 0, [lh, sh] = lobe ? handles(up[i], up[i - 1], -1) : handles(up[i - 1], up[i], -1);
        d += `C${lobe ? lh : sh} ${lobe ? sh : lh} ${at(X(up[i - 1][0], up[i - 1][1]), Y(up[i - 1][0], up[i - 1][1]))}`;
    }
    for (let i = 0; i < n; i++) {
        const lobe = i % 2 === 0, [lh, sh] = lobe ? handles(down[i], down[i + 1], 1) : handles(down[i + 1], down[i], 1);
        d += `C${lobe ? lh : sh} ${lobe ? sh : lh} ${at(X(down[i + 1][0], down[i + 1][1]), Y(down[i + 1][0], down[i + 1][1]))}`;
    }
    const [f1, f2] = ear(down[n], 1);
    d += `C${f2} ${f1} ${foot}`;
    /* The veins all leave from the blade's foot, where the stalk joins: one
       to each lobe, bowed the way the lobe sweeps, and off the long ones
       side veins that run on toward the margin. */
    const bx = X(180, rad(16)), by = 0;
    let veins = "";
    const lobes = [[...up[0], 0], [...up[2], -1], [...down[2], 1], [...up[4], -1], [...down[4], 1]];
    for (let i = 0; i < lobes.length; i++) {
        const [a, rr, , sd] = lobes[i];
        const len = td(rr * (i < 3 ? 84 : 66), 100), ex = X(a, len), ey = Y(a, len);
        veins += vein(bx, by, ex, ey, sd * len * 7, i === 0 ? 330 : i < 3 ? 270 : 190);
        for (const f of i === 0 ? [30, 52, 72] : i < 3 ? [46, 68] : []) {
            /* On the bow, not on its chord. */
            const bow = td(sd * len * 7 * 2 * f * (100 - f), 10000);
            const dx = ex - bx, dy = ey - by, dl = isqrtL(dx * dx + dy * dy);
            const fx = bx + td(dx * f, 100) + td(-dy * bow, dl), fy = by + td(dy * f, 100) + td(dx * bow, dl);
            const bl = td(rr * td((i === 0 ? 46 : 34) * shape[i === 0 ? 0 : 2][2], 36) * (108 - f), 100);
            for (const s of [-1, 1]) {
                const ba = a + s * 40;
                veins += vein(fx, fy, fx + td(bl * cos(ba), 1000), fy + td(bl * sin(ba), 1000), -s * td(bl, 9), 120);
            }
        }
    }
    /* The stalk, bent a little one way or the other. */
    const sf = cx - notch, bend = (v % 2 === 0 ? 1 : -1) * (4 + g(4));
    return {
        blade: `${d}Z`,
        veins,
        stalk: `M0 0Q${P(td(sf, 2), bend)} ${P(sf + 2, 0)}`,
        /* Along the leaf's axis: where the blade meets the stalk, and half way
           from there to the tip. */
        base: sf,
        half: cx + td(R * 47, 100),
        tip: cx + td(R * shape[0][1], 100),
    };
}
/** Walk a vine of `n` segments from (x, y) heading `hd`, inside a frame
 *  vw x vh. Always walks all `n`: the draws do not depend on age. */
function walk(g, x, y, hd, n, vw, vh) {
    const pts = [x, y], hds = [hd];
    let curv = 0;
    for (let i = 0; i < n; i++) {
        curv += g(2 * CURV_STEP + 1) - CURV_STEP;
        if (curv > CURV_MAX)
            curv = CURV_MAX;
        if (curv < -CURV_MAX)
            curv = -CURV_MAX;
        hd = ((hd + curv) % 360 + 360) % 360;
        /* Back from an edge: turn toward the way in. */
        let want = -1;
        if (x < EDGE)
            want = 0;
        else if (x > vw - EDGE)
            want = 180;
        else if (y < EDGE)
            want = 90;
        else if (y > vh - EDGE)
            want = 270;
        if (want >= 0) {
            const d = ((want - hd + 540) % 360) - 180;
            hd = ((hd + (d > TURN ? TURN : d < -TURN ? -TURN : d)) % 360 + 360) % 360;
        }
        /* And up: ivy climbs. */
        if (y > td(vh * (100 - CLIMB_ZONE), 100)) {
            const du = ((270 - hd + 540) % 360) - 180;
            hd = ((hd + td(du, CLIMB)) % 360 + 360) % 360;
        }
        x += td(SEG * cos(hd), 1000);
        y += td(SEG * sin(hd), 1000);
        pts.push(x, y);
        hds.push(hd);
    }
    return { pts, hd: hds };
}
/** Segments a vine has put on by `days`, and the same in hundredths. */
export const grown100 = (vn, days) => {
    const s = days > vn.born ? (days - vn.born) * vn.rate : 0;
    return s > MAX_SEG[vn.level] * 100 ? MAX_SEG[vn.level] * 100 : s;
};
export const grown = (vn, days) => td(grown100(vn, days), 100);
/** The point `t` hundredths of the way from a to b. */
export const mix = (a, b, t) => a + td((b - a) * t, 100);
/** A vine as it stands after `s` hundredths of a segment: its path, its tip
 *  and the way the tip points.
 *
 *  The stem is a chain of quadratics, joint to joint, each running from
 *  the middle of one segment to the middle of the next, and a day's growth
 *  is the exact beginning of the piece the tip is in (de Casteljau). So the
 *  stem lengthens by a hair every day along the line it will always have.
 *  It grew a whole segment (~10 px) every third or fourth day before, its
 *  curl jumping along with it, and its last piece was a straight run that
 *  bent once the next segment arrived (26 Dec: "smoother"). */
function stem(vn, s) {
    const last = MAX_SEG[vn.level];
    const X = (k) => vn.pts[2 * k], Y = (k) => vn.pts[2 * k + 1];
    /* The tip passes node k half way along the piece bent round it. */
    const at = s < 50 ? 2 * s : s + 50, n = td(at, 100), t = at - n * 100;
    let ax = X(0), ay = Y(0);
    /* A primary comes in from outside the frame, further than the wind can
       slide it, so a gust never shows its cut end. */
    const h = vn.hd[0], out = vn.level === 0 ? ROOT_OUT : 0;
    let d = out ? `M${P(ax - td(out * cos(h), 1000), ay - td(out * sin(h), 1000))}L${P(ax, ay)}` : `M${P(ax, ay)}`;
    for (let k = 0; k <= n; k++) {
        const cx = X(k), cy = Y(k);
        const ex = k < last ? td(cx + X(k + 1), 2) : cx, ey = k < last ? td(cy + Y(k + 1), 2) : cy;
        if (k < n) {
            d += k === 0 ? `L${P(ex, ey)}` : `Q${P(cx, cy)} ${P(ex, ey)}`;
            ax = ex;
            ay = ey;
            continue;
        }
        const px = mix(ax, cx, t), py = mix(ay, cy, t);
        const qx = mix(cx, ex, t), qy = mix(cy, ey, t);
        ax = k === 0 ? mix(ax, ex, t) : mix(px, qx, t);
        ay = k === 0 ? mix(ay, ey, t) : mix(py, qy, t);
        d += k === 0 ? `L${P(ax, ay)}` : `Q${P(px, py)} ${P(ax, ay)}`;
    }
    const h0 = vn.hd[n], h1 = n < last ? vn.hd[n + 1] : h0;
    return { d, x: ax, y: ay, hd: h0 + td((((h1 - h0 + 540) % 360) - 180) * t, 100) };
}
/** The day a vine's tip reaches segment `k`. */
export const reach = (vn, k) => vn.born + td(k * 100 + vn.rate - 1, vn.rate);
/** The vines' colour: yellowish green (13 Dec), not the picture's — but
 *  lit by it. The original's neighbourhood luminance, blurred, runs the
 *  green from a dark olive in its shadows to a bright yellow-green in its
 *  highlights, so the stems still darken and brighten with what they climb
 *  over. */
export function vineTone(id, w, h, lift = 0, kind = 0) {
    const b = td(Math.max(4, td(w * 36, 800)), 3), mg = windMargin(w);
    /* [weight of luminance, floor] per channel, thousandths and hundredths:
       the yellow-green; a fresh leaf green; a deep ivy green, floored so
       it never goes to black over a dark original. */
    const K = [[[450, 30], [550, 42], [200, 6]], [[230, 10], [560, 40], [230, 12]], [[160, 18], [420, 46], [190, 20]]][kind];
    const row = ([k, f], l) => `${fxDiv(k * 213, 1000000, 3)} ${fxDiv(k * 715, 1000000, 3)} ${fxDiv(k * 72, 1000000, 3)} 0 ${fxDiv(f + l, 100)} `;
    return `<filter id="${id}" filterUnits="userSpaceOnUse" x="${-mg}" y="${-mg}" width="${w + 2 * mg}" height="${h + 2 * mg}" color-interpolation-filters="sRGB">` +
        `<feGaussianBlur stdDeviation="${b}" edgeMode="duplicate"/>` +
        `<feColorMatrix type="matrix" values="` + row(K[0], lift) + row(K[1], lift) + row(K[2], td(lift, 2)) +
        `0 0 0 0 1"/></filter>`;
}
/** Which stems are greener: thousandths of a chance by level. The old
 *  wood (primaries) keeps the yellow-green; branches and twigs more often
 *  take one of the greens, as young ivy stems do (14 Dec: "keep this
 *  color but some of them can be more green"). Chosen from the vine's
 *  index, not a draw, so nothing else moves. */
export const GREENER = [200, 450, 650];
const LEAVES = Array.from({ length: LEAF_VARS }, (_, v) => leaf(v));
/** The drawings, for the leaf sheet script. */
export const IVY_LEAVES = LEAVES;
/** Every vine of a garden, walked to its full length whatever its age. */
export function plantVines(seed, VH) {
    /* The vines. Primaries first, each followed by its branches and theirs;
       a branch's generator is its own, seeded by its place in the tree. */
    const vines = [];
    const g0 = lehmer(seed * 6143 + 71);
    const grow = (gv, x, y, hd, born, level) => {
        /* A branch grows at three quarters of a primary's pace, a twig at
           half: the ivy spreads over years rather than arriving at once. */
        const rate = td((RATE + gv(RATE_SPREAD + 1)) * (4 - level), 4);
        const { pts, hd: hds } = walk(gv, x, y, hd, MAX_SEG[level], V, VH);
        /* Which way its end curls: one more draw after the walk, so nothing
           else in the vine moves. */
        const vn = { pts, hd: hds, born, rate, level, curl: gv(2) === 0 ? -1 : 1 };
        vines.push(vn);
        return vn;
    };
    for (let p = 0; p < PRIMARY; p++) {
        /* Where it comes in: the foot of the frame most often, then the sides,
           then hanging from the top. */
        const e = g0(20), along = g0(1000), turn = g0(81) - 40, born = g0(PRIMARY_DAYS);
        let x, y, hd;
        if (e < 9) {
            x = td(V * along, 1000);
            y = VH;
            hd = 270 + turn;
        }
        else if (e < 14) {
            x = 0;
            y = td(VH * (300 + td(along * 7, 10)), 1000);
            hd = 330 + turn;
        }
        else if (e < 19) {
            x = V;
            y = td(VH * (300 + td(along * 7, 10)), 1000);
            hd = 210 + turn;
        }
        else {
            x = td(V * along, 1000);
            y = 0;
            hd = 90 + turn;
        }
        const pv = grow(lehmer(seed * 6143 + 1009 * (p + 1)), x, y, (hd + 360) % 360, born, 0);
        for (let q = 0; q < BRANCHES; q++) {
            const gb = lehmer(seed * 6143 + 1009 * (p + 1) + 101 * (q + 1));
            const k = 8 + gb(MAX_SEG[0] - 16), side = gb(2) === 0 ? -1 : 1, off = 40 + gb(31), dl = BRANCH_DELAY + gb(BRANCH_SPREAD);
            const bv = grow(gb, pv.pts[2 * k], pv.pts[2 * k + 1], (pv.hd[k] + side * off + 360) % 360, reach(pv, k) + dl, 1);
            for (let r = 0; r < TWIGS; r++) {
                const gt = lehmer(seed * 6143 + 1009 * (p + 1) + 101 * (q + 1) + 13 * (r + 1));
                const k2 = 5 + gt(MAX_SEG[1] - 10), side2 = gt(2) === 0 ? -1 : 1, off2 = 35 + gt(31), dl2 = BRANCH_DELAY + gt(BRANCH_SPREAD);
                grow(gt, bv.pts[2 * k2], bv.pts[2 * k2 + 1], (bv.hd[k2] + side2 * off2 + 360) % 360, reach(bv, k2) + dl2, 2);
            }
        }
    }
    return vines;
}
export function ivyMarkup(b, w, h, image = "#srcImg", imageAttr = "") {
    const W = Math.round(w), H = Math.round(h);
    const sleep = b.sleep === undefined || b.sleep < 0 ? 0 : b.sleep > PAUSE ? PAUSE : Math.floor(b.sleep);
    const days = b.days < 0 ? 0 : b.days > GROWN_DAYS ? GROWN_DAYS : Math.floor(b.days);
    const VH = td(H * V, W);
    const S = fxDiv(W, V, 5);
    const pr = b.proto ?? {};
    /* A sleeping garden is still; an awake one moves in the wind. */
    const live = sleep === 0;
    const umbels = [];
    /* The look (IvyProto.look): how heavy the ink is, in percent; whether
       the leaves carry an outline at all; whether they cast a soft shadow.
       Light and depth (2) was chosen from three on 14 Dec ("too cartoony");
       1 (fine line) and 3 (tinted line, no outline) stay for comparison, and
       0 is the heavy comic line before it. */
    const look = pr.look ?? 2;
    const inkK = look === 1 ? 40 : look === 2 ? 65 : 100;
    const shade = look >= 2;
    /* Light and depth's leaves as they were before 15 Dec (IvyProto.leaf
       0): washed toward a green with depth, under a wide soft shadow. */
    const muddy = look === 2 && pr.leaf === 0;
    /* The drawings, per leaf variant, in the leaf's own space: its outline
       (offset, for the thick-and-thin line), its rim and veins, its stalk,
       the clip of its blade and the fade of its second colour. No leaf moves
       on its own: an animation per leaf would be ~2,400 of them. The wind
       bends the finished picture (wind.ts). */
    let defs = "";
    const BOX = `x="-60" y="-170" width="340" height="340"`;
    const rim = look === 1 ? td(RIM, 2) : td(RIM * inkK, 100);
    /* Hundredths of a unit, scaled by the look's ink weight. */
    const stalkW = fxDiv(600 + td(2 * STALK_INK * inkK, 100), 100, 2);
    const stalkDrop = `${fxDiv(STALK_DROP[0] * inkK, 10000, 2)} ${fxDiv(STALK_DROP[1] * inkK, 10000, 2)}`;
    const stemInk = td(STEM_INK * inkK, 100), stemDrop = `${fxDiv(STEM_DROP[0] * inkK, 100, 2)} ${fxDiv(STEM_DROP[1] * inkK, 100, 2)}`;
    for (let v = 0; v < LEAF_VARS; v++) {
        const L = LEAVES[v], ow = td(OUT_W[v] * inkK, 100);
        defs +=
            `<g id="iok${v}" transform="translate(${fxDiv(ow * 2, 300, 2)} ${fxDiv(ow * 9, 1000, 2)})" fill="${INK}" stroke="${INK}" stroke-linejoin="round" stroke-linecap="round">` +
                `<path d="${L.blade}" stroke-width="${fxDiv(2 * ow, 100, 2)}"/></g>` +
                (look === 3
                    /* Tinted line: the rim drawn INSIDE the leaf (it is clipped there)
                       in black at part strength, so it is a darker shade of the leaf's
                       own colour; the veins in light. */
                    ? `<g id="irk${v}" fill="none" stroke="#000" stroke-opacity=".42" stroke-linecap="round" stroke-linejoin="round">` +
                        `<path d="${L.blade}" stroke-width="${fxDiv(RIM * 3, 100, 2)}"/><path d="${L.veins}" fill="#fff" fill-opacity=".5" stroke="none"/></g>`
                    : `<g id="irk${v}" fill="none" stroke="${INK}" stroke-linecap="round" stroke-linejoin="round">` +
                        `<path d="${L.blade}" stroke-width="${fxDiv(rim, 100, 2)}"/><path d="${L.veins}" fill="${INK}" fill-opacity="${look === 1 ? ".5" : ".72"}" stroke="none"/></g>`) +
                `<path id="iv${v}" d="${L.stalk}" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/>` +
                `<g id="ivi${v}" fill="none" stroke="#fff" stroke-width="${stalkW}" stroke-linecap="round">` +
                `<path d="${L.stalk}"/><path d="${L.stalk}" transform="translate(${stalkDrop})"/></g>` +
                `<clipPath id="icl${v}"><path d="${L.blade}"/></clipPath>` +
                `<linearGradient id="igr${v}" gradientUnits="userSpaceOnUse" x1="${L.base}" y1="0" x2="${L.tip}" y2="0">` +
                `<stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff"/></linearGradient>` +
                `<mask id="igm${v}" maskUnits="userSpaceOnUse" ${BOX}><rect ${BOX} fill="url(#igr${v})"/></mask>`;
    }
    const vines = plantVines(b.seed, VH);
    /* What shows today. Each vine's leaves and flowers take their draws at
       every node, shown or not. */
    const inst = {};
    const vinesD = ["", "", ""];
    let ink = "";
    const leavesP = new Map();
    const cellBox = new Map();
    const maps = live ? leafMaps() : null;
    for (let i = 0; i < vines.length; i++) {
        const vn = vines[i], gl = lehmer(b.seed * 3301 + i * 577 + 5);
        const sg = grown(vn, days), s100 = grown100(vn, days);
        /* Its green, which its leaves' stalks share: a stalk in the vines'
           yellow-green on a deep green stem showed the joint (14 Dec). */
        const hue = (i * 379 + b.seed % 997) % 1000;
        const kind = hue < GREENER[vn.level] ? 1 + (hue % 2) : 0;
        if (s100 > 0) {
            const tip = stem(vn, s100), d = tip.d;
            /* Every end curls into a tendril (13 Dec: "make their ends more curvy
               always"): CURL short segments, each shorter and turning harder than
               the last, past a full turn — a spiral. A shoot's first three
               segments unroll it from nothing. */
            const cs = s100 >= 300 ? 100 : td(s100, 3);
            let cx = tip.x, cy = tip.y, ch = tip.hd, c = `M${P(cx, cy)}`;
            for (let i = 0; i < CURL; i++) {
                ch += vn.curl * (CURL_TURN + i * CURL_TIGHTEN);
                const len = td(td(SEG * (CURL_LEN - i * CURL_SHRINK), 100) * cs, 100);
                const nx = cx + td(len * cos(ch), 1000), ny = cy + td(len * sin(ch), 1000);
                c += `Q${P(cx + td(len * cos(ch - vn.curl * td(CURL_TURN, 2)), 2000), cy + td(len * sin(ch - vn.curl * td(CURL_TURN, 2)), 2000))} ${P(nx, ny)}`;
                cx = nx;
                cy = ny;
            }
            /* Thicker near the root: older wood. */
            const wv = VINE_W - vn.level * VINE_TAPER, wc = td(wv * 11, 20);
            vinesD[kind] += `<path d="${d}" stroke-width="${wv}"/><path d="${c}" stroke-width="${wc}"/>`;
            const iw = wv + 2 * stemInk, ic = wc + 2 * stemInk;
            ink += `<path d="${d}" stroke-width="${iw}"/><path d="${c}" stroke-width="${ic}"/>` +
                `<g transform="translate(${stemDrop})"><path d="${d}" stroke-width="${iw}"/><path d="${c}" stroke-width="${ic}"/></g>`;
        }
        /* The tendrils: their own stream, six draws a node whether or not one
           grows there, so they move nothing else. The first draw is thrown
           away: a Lehmer stream's first barely moves with its seed. */
        const gt = lehmer(b.seed * 7121 + i * 389 + 17);
        gt(2);
        for (let k = 3; k < MAX_SEG[vn.level]; k += 2) {
            const chance = gt(100), tside = gt(2) === 0 ? -1 : 1, off = 35 + gt(40), n = TENDRIL_MIN + gt(TENDRIL_SPREAD + 1);
            const dir = gt(2) === 0 ? -1 : 1, wig = gt(13) - 6;
            if (chance >= TENDRIL_CHANCE || k > sg)
                continue;
            const age = days - reach(vn, k);
            /* Uncoils a little every day: its last piece is drawn part long. */
            const m100 = age >= TENDRIL_DAYS ? n * 100 : 20 + td(age * (n * 100 - 20), TENDRIL_DAYS), m = td(m100 + 99, 100);
            let tx = vn.pts[2 * k], ty = vn.pts[2 * k + 1], th = vn.hd[k] + tside * off;
            let t = `M${P(tx, ty)}`;
            for (let q = 0; q < m; q++) {
                /* Three loose bends out of the stem, then the curl. The first
                   version curled after two short segments and was a dot of a
                   spiral under the leaves. */
                const turn = q < 3 ? (q === 1 ? -wig : wig) : dir * (7 + (q - 3) * 4);
                th += turn;
                const part = m100 - q * 100, len = td(td(SEG * (100 - q * 4), 100) * (part < 100 ? part : 100), 100);
                const nx = tx + td(len * cos(th), 1000), ny = ty + td(len * sin(th), 1000);
                t += `Q${P(tx + td(len * cos(th - td(turn, 2)), 2000), ty + td(len * sin(th - td(turn, 2)), 2000))} ${P(nx, ny)}`;
                tx = nx;
                ty = ny;
            }
            vinesD[kind] += `<path d="${t}" stroke-width="${TENDRIL_W}"/>`;
            const iw = TENDRIL_W + 2 * td(TENDRIL_INK * inkK, 100);
            ink += `<path d="${t}" stroke-width="${iw}"/><path d="${t}" stroke-width="${iw}" transform="translate(${fxDiv(STEM_DROP[0] * inkK, 200, 2)} ${fxDiv(STEM_DROP[1] * inkK, 200, 2)})"/>`;
        }
        /* How each leaf takes the wind: its own stream, first draw thrown away. */
        const gw = lehmer(b.seed * 5189 + i * 443 + 29);
        gw(2);
        for (let k = 2; k <= MAX_SEG[vn.level]; k += 2) {
            const w1 = gw(1000), w2 = gw(1000);
            /* The last three draws were the flowers' (removed 13 Dec); they are
               still taken so every leaf stays where it was. */
            const v = gl(LEAF_VARS), da = 50 + gl(35), sz = 70 + gl(60);
            /* The umbels prototype reads these three; nothing else does. */
            const u0 = gl(13), u1 = gl(220), u2 = gl(3);
            if (k > sg)
                continue;
            const age = days - reach(vn, k);
            const side = (k >> 1) % 2 === 0 ? 1 : -1;
            if (pr.umbels && u0 < UMBEL_CHANCE && vn.level < 2 && age >= MATURE && vn.pts[2 * k + 1] < td(VH * UMBEL_ZONE, 100))
                umbels.push({ x: vn.pts[2 * k], y: vn.pts[2 * k + 1], hd: vn.hd[k], side: -side, spin: u1, kind: u2, key: i * 811 + k });
            /* A leaf opens from a bud over LEAF_DAYS, quick at first and slowing
               (1 - (1 - t)^2), and swings out from along the stem as it does;
               twigs carry smaller leaves than the main stem. */
            const left = age >= LEAF_DAYS ? 0 : LEAF_DAYS - age;
            const open = 100 - td(92 * left * left, LEAF_DAYS * LEAF_DAYS);
            const full = td(td(LEAF * leafSize(sz), 100) * (10 - vn.level), 10);
            const sc = td(full * open, 100);
            const x = vn.pts[2 * k], y = vn.pts[2 * k + 1];
            const a = ((vn.hd[k] + side * td(da * (45 + td(open * 55, 100)), 100)) % 360 + 360) % 360;
            const af = ((vn.hd[k] + side * da) % 360 + 360) % 360;
            /* Half of them mirrored, by a draw nothing else uses, so six
               drawings do not repeat side by side. Never narrowed: turning them
               "away from the eye" (78-100% as wide) read as stretched leaves (26
               Dec: "dont stretch the leafs"). */
            const flip = u1 % 2 === 0 ? "" : "-", size = fxDiv(sc, REF, 3);
            const tf = `translate(${x} ${y}) rotate(${a}) scale(${size} ${flip}${size})`;
            vinesD[kind] += `<use href="#iv${v}" transform="${tf}"/>`;
            ink += `<use href="#ivi${v}" transform="${tf}"/>`;
            /* Two colours, each the picture's at one point: by the stalk and
               toward the tip. Each is a speck of the original magnified to fill
               the leaf — a flat colour, crisp, read by the renderer — and the
               second fades in along the leaf. A blurred mosaic of the picture
               gave every leaf a smear of its neighbourhood instead (13 Dec: "they
               look blurry"; "max 2 gradient colours taken from the picture"). */
            const Lv = LEAVES[v];
            const at = (lx) => {
                /* Where the leaf lies full grown, so its colours do not wander
                   while it opens. */
                const r = td(lx * full, REF);
                let wx = x + td(r * cos(af), 1000), wy = y + td(r * sin(af), 1000);
                wx = wx < 0 ? 0 : wx > V - 1 ? V - 1 : wx;
                wy = wy < 0 ? 0 : wy > VH - 1 ? VH - 1 : wy;
                return `<svg ${BOX} viewBox="${fxDiv(wx * W, V, 2)} ${fxDiv(wy * W, V, 2)} ${SPECK} ${SPECK}" preserveAspectRatio="none"><use href="${image}"${imageAttr}/></svg>`;
            };
            /* Grouped by cell and by side of the vine (see the patterns). */
            const cell = windCell(x, y, V, VH) * 2 + ((k >> 1) % 2);
            if (maps)
                maps.add(cell, v, tf, a, x, td((Lv.tip - Lv.base) * sc, REF), Lv.base, Lv.tip, w1, w2);
            /* What the leaf can cover: its tip's reach, plus its outline. */
            const reachL = td((Lv.tip + 24) * full, REF) + 8 + (shade ? SHADE_PAD : 0);
            const bb = cellBox.get(cell);
            if (!bb)
                cellBox.set(cell, [x - reachL, y - reachL, x + reachL, y + reachL]);
            else {
                if (x - reachL < bb[0])
                    bb[0] = x - reachL;
                if (y - reachL < bb[1])
                    bb[1] = y - reachL;
                if (x + reachL > bb[2])
                    bb[2] = x + reachL;
                if (y + reachL > bb[3])
                    bb[3] = y + reachL;
            }
            /* Light and depth: a leaf on an earlier vine sits deeper in the mass
               (it is painted beneath the later ones) and is darker, up to
               DEPTH_DARK. */
            const deep = muddy ? td(DEPTH_DARK * (vines.length - 1 - i), vines.length > 1 ? vines.length - 1 : 1) : 0;
            const specks = at(Lv.base + td(Lv.half - Lv.base, 3)) + (full >= TWO_TONE ? `<g mask="url(#igm${v})">${at(td(Lv.tip * 85, 100))}</g>` : "") +
                (deep ? `<rect ${BOX} fill="${DEPTH_TONE}" opacity="${fxDiv(deep, 100)}"/>` : "");
            leavesP.set(cell, (leavesP.get(cell) ?? "") + (look === 3
                ? `<g transform="${tf}"><g clip-path="url(#icl${v})">${specks}<use href="#irk${v}"/></g></g>`
                : `<g transform="${tf}"><use href="#iok${v}"/><g clip-path="url(#icl${v})">${specks}</g><use href="#irk${v}"/></g>`));
        }
    }
    const um = umbels.length ? umbelMarkup(b.seed, umbels, days, W, H, image, imageAttr, (id, body) => `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><g transform="scale(${S})">${body}</g></mask>`, tone("ivU", W, H, 13, 27, PALE)) : null;
    if (um)
        vinesD[0] += um.rays;
    for (let k = 0; k < 3; k++)
        if (vinesD[k])
            inst[`V${k}`] = `<g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">${vinesD[k]}</g>`;
    /* Back to front: the stems' ink; the stems with their leaves' stalks,
       in each of the three greens a toned copy of the original through a
       mask; and then the leaves, each painted whole in its turn. */
    const ORDER = [["V0", "ivS"], ["V1", "ivS1"], ["V2", "ivS2"]];
    const mask = (id, body) => `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><g transform="scale(${S})">${body}</g></mask>`;
    /* The stems are drawn a little past the frame, because the wind slides
       what lies just outside it in. */
    const mg = windMargin(W), wide = `x="${-mg}" y="${-mg}" width="${W + 2 * mg}" height="${H + 2 * mg}"`;
    const maskW = (id, body) => `<mask id="${id}" maskUnits="userSpaceOnUse" ${wide}><g transform="scale(${S})">${body}</g></mask>`;
    let masks = "", ground = "", paint = "", foliage = "";
    /* The prototypes' ground goes under everything the ivy paints. */
    if (pr.plots) {
        const p = plots(b.seed, vines, MAX_SEG, reach, days, VH, W, H, image, imageAttr, mask);
        defs += p.defs;
        ground += p.paint;
    }
    if (pr.undergrowth) {
        const g = undergrowth(b.seed, days, W, H, image, imageAttr, live);
        defs += g.defs;
        ground += g.paint;
    }
    /* The stems' ink, flat, under their colour: the line round a stem and
       round each stalk it carries is one silhouette, so a joint has no
       line across it. */
    /* Through a mask, one flat rect of ink: drawn directly, every stalk's
       outline (a <use> with its own transform) was its own paint chunk over
       the composited glitch and grass, and Chromium gave each a layer — 540
       of them, past the page's tile memory at 2x, so the stems and parts of
       the glitch stopped painting and came back in turns (14 Dec). */
    if (ink && !pr.hideIvy) {
        masks += maskW("ivmI", `<g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">${ink}</g>`);
        paint += `<g${look === 3 ? ` filter="url(#ivso)"` : ""}><g mask="url(#ivmI)"><rect ${wide} fill="${INK}"/></g></g>`;
    }
    for (const [k, t] of pr.hideIvy ? [] : ORDER) {
        if (!inst[k])
            continue;
        masks += maskW(`ivm${k}`, inst[k]);
        /* Under the picture, itself enlarged about its centre: the margin's
           colour is then the picture's own edge, not a dark border. */
        paint += `<g mask="url(#ivm${k})"><g filter="url(#${t})"><g transform="translate(${-2 * mg} ${-2 * mg}) scale(${fxDiv(W + 4 * mg, W, 4)} ${fxDiv(H + 4 * mg, H, 4)})"><use href="${image}"${imageAttr}/></g><use href="${image}"${imageAttr}/></g></g>`;
    }
    if (!paint && !ground)
        return "";
    /* Each cell's leaves are drawn once, into a pattern, and painted as one
       rect. Drawn bare, the ~2,400 leaves (each clipped, masked, with two
       magnified specks) were ~20,000 paint chunks: Chromium split them into
       ~1,000 compositor layers over the glitch's (284 Mpx for a frame of
       0.7, token 18 at day 1000). A pattern is recorded once and its rect is
       one chunk. By the cell, not one for the garden, so the shadow in each
       pattern still falls between neighbouring cells' leaves.
       Each tile is laid on whole frame pixels: a tile that starts between
       pixels is resampled where it lands and every leaf comes out soft (at
       2x it read as out of focus). On the grid it is pixel-identical to the
       leaves drawn bare. */
    if (!pr.hideIvy && leavesP.size) {
        /* Floor and ceiling into frame pixels; a box can run off the frame's
           top or left, so the floor must not truncate a negative. */
        const fl = (v) => (v >= 0 ? td(v * W, V) : -td(-v * W + V - 1, V));
        const ce = (v) => -fl(-v);
        for (const [cell, body] of leavesP) {
            const [x0, y0, x1, y1] = cellBox.get(cell);
            const X = fl(x0), Y = fl(y0);
            const box = `x="${X}" y="${Y}" width="${ce(x1) - X}" height="${ce(y1) - Y}"`;
            const leaves = `<g transform="translate(${-X} ${-Y}) scale(${S})">${body}</g>`;
            defs += `<pattern id="ivp${cell}" patternUnits="userSpaceOnUse" ${box}>${shade ? `<g filter="url(#ivsh)">${leaves}</g>` : leaves}</pattern>`;
            foliage += `<rect ${box} fill="url(#ivp${cell})"/>`;
        }
    }
    if (live && pr.undergrowth)
        defs += `<style>${grassWindStyle(W)}</style>`;
    if (um) {
        defs += um.defs;
        foliage += um.paint;
    }
    /* Awake, the whole plant is one promoted layer, rasterised once, and the
       wind bends that picture. The layer is four sheets, one beneath the
       other: the stems, on the frame; and off it the leaves, and the map
       of how each leaf turns (wind.ts). */
    if (live && (paint || foliage)) {
        const m = maps.done(), drop = sheetDrop(W, H);
        defs += windFilter("ivwd", W, H, b.seed) + mapFilter("ivwb", W, H, b.seed) + m.defs;
        for (let v = 0; v < LEAF_VARS; v++)
            defs += `<path id="ivb${v}" d="${LEAVES[v].blade}" stroke-width="${WIND_PAD}" stroke-linejoin="round"/>`;
        /* The map is one pattern in one rect, for the same reason the leaves
           are: ~1,000 leaves drawn bare were a paint chunk each, and Chromium
           made 130 more layers of them (346, 1,124 Mpx, token 12 at day 900). */
        defs += `<pattern id="ivwp" patternUnits="userSpaceOnUse" ${wide}><g transform="translate(${mg} ${mg}) scale(${S})">${m.body}</g></pattern>`;
        const sheets = `<g transform="translate(0 ${2 * drop})"><g filter="url(#ivwb)"><rect ${wide} fill="#808080"/><rect ${wide} fill="url(#ivwp)"/></g></g>`;
        paint = `<g filter="url(#ivwd)"><g style="will-change:transform">${paint}<g transform="translate(0 ${drop})">${foliage}</g>${sheets}</g></g>`;
    }
    else
        paint += foliage;
    paint = ground + paint;
    /* The looks' shadows, in frame pixels: the leaves cast one, blurred and
       dropped down-right, inside each cell's pattern so it is drawn once
       with them (a filter on the moving rect would run every frame); the
       tinted look's stems cast one in place of their ink (shadow only). */
    if (shade) {
        /* Blur and drop in 7190ths of the frame's width. Light and depth's
           leaves cast the short, crisp one (12, 8 and 14, at 50%), which parts
           a leaf from the ones beneath; the tinted look and the old leaves the
           wide, soft one (24, 18 and 30, at 70%), which smudged the gaps. */
        const sh = (id, keep, op, crisp) => {
            const [b, x, y] = crisp ? [12, 8, 14] : [24, 18, 30];
            return `<filter id="${id}" x="-15%" y="-15%" width="130%" height="130%" color-interpolation-filters="sRGB">` +
                `<feGaussianBlur in="SourceAlpha" stdDeviation="${fxDiv(W * b, 7190, 2)}"/><feOffset dx="${fxDiv(W * x, 7190, 2)}" dy="${fxDiv(W * y, 7190, 2)}" result="s"/>` +
                `<feFlood flood-color="${SHADOW_TONE}" flood-opacity="${op}"/><feComposite in2="s" operator="in"/>` +
                (keep ? `<feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>` : "") + `</filter>`;
        };
        const crisp = look === 2 && !muddy;
        defs += sh("ivsh", true, crisp ? ".5" : ".7", crisp) + (look === 3 ? sh("ivso", false, ".55", false) : "");
    }
    defs += masks + vineTone("ivS", W, H) + (inst["V1"] ? vineTone("ivS1", W, H, 0, 1) : "") + (inst["V2"] ? vineTone("ivS2", W, H, 0, 2) : "");
    return `<g${sleep > 0 ? ` opacity="${fxDiv(300 - sleep, 300)}"` : ""}><defs>${defs}</defs>${paint}</g>`;
}
//# sourceMappingURL=ivy.js.map