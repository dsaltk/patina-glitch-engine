/**
 * The ivy garden as a token draws it: the plant ivy.ts grows, written in as
 * few bytes as it takes. Mirrored byte for byte by patina-contracts
 * (IvyStems.sol, IvyLeaves.sol, IvyWind.sol, joined by Bloom.sol; test/Bloom.t.sol hashes both).
 *
 * ivy.ts's own `ivyMarkup` draws the same picture in ~3.1 MB, because it
 * writes everything where it is used: each leaf's transform five times, each
 * stem three. A tokenURI is base64 twice over, so on chain that was past any
 * node's gas cap. Here every shape is written once and used again:
 *
 *  stems     one path per green and level, in HALF units, where the middle of
 *            a segment is exact, so a joint is one `t` (the control point it
 *            implies IS the next node). The ink is the same paths, wider.
 *  stalks    a stroke in the stems' space, not a leaf-space <use>; their
 *            widths, 0.5-1.5 px, step by ~0.09 px.
 *  leaves    one matrix each, of integers: a leaf's space is a hundred of the
 *            drawings' units, so a coefficient is the leaf's size in units of
 *            V times a cosine.
 *  maps      one list of leaves for both, each leaf carrying its two colours;
 *            a custom property picks which one a map shows. Custom properties
 *            inherit into <use>, selectors from outside do not reach there.
 *
 * `ivyMarkup` stays as the reference this is compared against
 * (scripts/ivy-diff.mjs) and as the home of the prototypes. The plant itself,
 * every constant and every WHY, is in ivy.ts and wind.ts.
 *
 * Integers throughout, bounded loops, truncating division.
 */
import { fxDiv } from "./fmt.js";
import { V, PAUSE, td, sin, lehmer } from "./garden.js";
import {
  cos, plantVines, reach, grown100, mix, leafSize, vineTone, IVY_LEAVES,
  MAX_SEG, SEG, ROOT_OUT, VINE_W, VINE_TAPER, CURL, CURL_LEN, CURL_SHRINK, CURL_TURN, CURL_TIGHTEN,
  TENDRIL_CHANCE, TENDRIL_MIN, TENDRIL_SPREAD, TENDRIL_DAYS, TENDRIL_W, TENDRIL_INK,
  LEAF_VARS, REF, LEAF, LEAF_DAYS, GREENER, INK, SHADOW_TONE, SHADE_PAD, STEM_INK, STEM_DROP, STALK_INK, RIM, OUT_W, WIND_PAD,
  type IvyState, type Vine,
} from "./ivy.js";
import {
  windCell, windFilter, mapFilter, windMargin, sheetDrop,
  JITTER, GIVE, GIVE_SPREAD, LEVELS, DIR, FULL, LEAF_GO, RANGE, EDGE_ON,
} from "./wind.js";

/** The light-and-depth look's ink weight, percent. */
export const INK_K = 65;
/** Image pixels are magnified this much inside a leaf's space, so the whole
 *  leaf lies well inside one of them: one flat colour. */
export const ZOOM = 20;
/** Where in the original's 0.1 px speck a blade's middle fell, 8000ths of a
 *  pixel: which of two pixels a leaf on their border takes. */
export const SPECK_X = 304;
export const SPECK_Y = 400;
/** Stalk widths step by this many units of V. */
export const STALK_STEP = 2;
/** More of them than the largest leaf's stalk takes. */
export const STALK_CLASSES = 20;

/* A path's numbers: a minus sign separates as well as a space does. */
const num = (n: number) => (n < 0 ? `${n}` : ` ${n}`);
const nums = (...n: number[]) => n.map((v, i) => (i ? num(v) : `${v}`)).join("");

/** An absolute path in hundredths of a unit ("M1.25 0C...") as relative
 *  integers. For the leaf drawings, which are constants: this runs when the
 *  module loads, and the contract holds the result (codegen-sol.mjs). */
function tighten(d: string): string {
  let out = "", x = 0, y = 0, sx = 0, sy = 0, last = "";
  for (const [, c, args] of d.matchAll(/([MCQZ])([^MCQZ]*)/g)) {
    if (c === "Z") { out += "z"; x = sx; y = sy; last = "z"; continue; }
    const n = (args!.match(/-?[\d.]+/g) ?? []).map((v) => Math.round(Number(v) * 100));
    const r = n.map((v, i) => v - (i % 2 ? y : x));
    const cmd = c!.toLowerCase();
    out += cmd === last && cmd !== "m" ? r.map(num).join("") : cmd + nums(...r);
    x = n[n.length - 2]!; y = n[n.length - 1]!; last = cmd;
    if (c === "M") { sx = x; sy = y; }
  }
  return out;
}

/** The leaf drawings, ready to emit; codegen-sol.mjs writes these into
 *  patina-contracts, so there is one source for both. */
export const LEAF_ART = IVY_LEAVES.map((L) => {
  const st = L.stalk.match(/-?\d+/g)!.map(Number);
  return {
    blade: tighten(L.blade), veins: tighten(L.veins), base: L.base, half: L.half, tip: L.tip,
    /* The stalk's control point and end, from (0, 0). */
    stalk: [st[2]!, st[3]!, st[4]!] as const,
  };
});

/** Everything about a leaf that no token changes: outline, rim, clip and the
 *  fade of its second colour, per drawing. A leaf's space is 100 units of the
 *  drawings; the paths are in hundredths of one, hence the .0001. */
export const LEAF_DEFS = (() => {
  const S = `transform="scale(.0001)"`, BOX = `x="-.6" y="-1.7" width="3.4" height="3.4"`;
  const h = (n: number) => fxDiv(n, 100, 4);
  let d = `<style>`;
  for (let v = 0; v < LEAF_VARS; v++) d += `.c${v}i{clip-path:url(#ic${v})}.m${v}i{mask:url(#im${v})}`;
  d += `.iw use:first-child{display:var(--a)}.iw use:last-child{display:var(--b)}</style>`;
  for (let v = 0; v < LEAF_VARS; v++) {
    const L = LEAF_ART[v]!, ow = td(OUT_W[v]! * INK_K, 100);
    d += `<path id="ib${v}" d="${L.blade}"/>` +
      `<g id="ik${v}" transform="scale(.0001)translate(${td(ow * 200, 300)} ${td(ow * 9, 10)})" fill="${INK}" stroke="${INK}" stroke-width="${2 * ow}" stroke-linejoin="round"><use href="#ib${v}"/></g>` +
      `<g id="ir${v}" ${S} fill="none" stroke="${INK}" stroke-width="${td(RIM * INK_K, 100)}" stroke-linejoin="round"><use href="#ib${v}"/><path d="${L.veins}" fill="${INK}" fill-opacity=".72" stroke="none"/></g>` +
      `<clipPath id="ic${v}"><use href="#ib${v}" ${S}/></clipPath>` +
      `<linearGradient id="ig${v}" gradientUnits="userSpaceOnUse" x1="${h(L.base)}" y1="0" x2="${h(L.tip)}" y2="0"><stop stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff"/></linearGradient>` +
      `<mask id="im${v}" maskUnits="userSpaceOnUse" ${BOX}><rect ${BOX} fill="url(#ig${v})"/></mask>`;
  }
  return d;
})();

/** What the wind's maps need of each drawing: the axis a leaf's colour runs
 *  along, and the blade with room to swing. */
export const MAP_DEFS = (() => {
  let d = "";
  for (let v = 0; v < LEAF_VARS; v++) {
    const L = LEAF_ART[v]!;
    d += `<linearGradient id="ia${v}" gradientUnits="userSpaceOnUse" x1="${L.base * 100}" y1="0" x2="${L.tip * 100}" y2="0"/>` +
      `<g id="ie${v}" transform="scale(.0001)" stroke-width="${WIND_PAD * 100}" stroke-linejoin="round"><use href="#ib${v}"/></g>`;
  }
  return d;
})();

const norm = (a: number) => ((a % 360) + 360) % 360;

/** A vine's green: 0 the old wood's yellow-green, 1 and 2 the others. */
function kindOf(seed: number, i: number, level: number): number {
  const hue = (i * 379 + seed % 997) % 1000;
  return hue < GREENER[level]! ? 1 + (hue % 2) : 0;
}

/* ── the stems ─────────────────────────────────────────────────────────── */

/** A stem after `s` hundredths of a segment (see `stem` in ivy.ts), in half
 *  units, and its tip. Joints after the first are `t`: the control point it
 *  reflects is exactly the next node, because the middles are. */
function stemPath(vn: Vine, s: number): { d: string; x: number; y: number; hd: number } {
  const last = MAX_SEG[vn.level]!;
  const X = (k: number) => 2 * vn.pts[2 * k]!, Y = (k: number) => 2 * vn.pts[2 * k + 1]!;
  const at = s < 50 ? 2 * s : s + 50, n = td(at, 100), t = at - n * 100;
  let ax = X(0), ay = Y(0), d: string;
  const h = vn.hd[0]!;
  if (vn.level === 0) {
    const ox = td(2 * ROOT_OUT * cos(h), 1000), oy = td(2 * ROOT_OUT * sin(h), 1000);
    d = `M${nums(ax - ox, ay - oy)}l${nums(ox, oy)}`;
  } else d = `M${nums(ax, ay)}`;
  for (let k = 0; k <= n; k++) {
    const cx = X(k), cy = Y(k);
    const ex = k < last ? td(cx + X(k + 1), 2) : cx, ey = k < last ? td(cy + Y(k + 1), 2) : cy;
    if (k < n) {
      if (k === 0) d += `l${nums(ex - ax, ey - ay)}`;
      else if (k === 1) d += `q${nums(cx - ax, cy - ay, ex - ax, ey - ay)}`;
      else d += (k === 2 ? `t${ex - ax}` : num(ex - ax)) + num(ey - ay);
      ax = ex; ay = ey;
      continue;
    }
    const px = mix(ax, cx, t), py = mix(ay, cy, t);
    const nx = k === 0 ? mix(ax, ex, t) : mix(px, mix(cx, ex, t), t), ny = k === 0 ? mix(ay, ey, t) : mix(py, mix(cy, ey, t), t);
    d += k === 0 ? `l${nums(nx - ax, ny - ay)}` : `q${nums(px - ax, py - ay, nx - ax, ny - ay)}`;
    ax = nx; ay = ny;
  }
  const h0 = vn.hd[n]!, h1 = n < last ? vn.hd[n + 1]! : h0;
  return { d, x: td(ax, 2), y: td(ay, 2), hd: h0 + td((((h1 - h0 + 540) % 360) - 180) * t, 100) };
}

/** The spiral a stem ends in. */
function curlPath(vn: Vine, s: number, tip: { x: number; y: number; hd: number }): string {
  const cs = s >= 300 ? 100 : td(s, 3);
  let ch = tip.hd, d = `M${nums(tip.x, tip.y)}q`;
  for (let i = 0; i < CURL; i++) {
    ch += vn.curl * (CURL_TURN + i * CURL_TIGHTEN);
    const len = td(td(SEG * (CURL_LEN - i * CURL_SHRINK), 100) * cs, 100), m = ch - vn.curl * td(CURL_TURN, 2);
    const a = td(len * cos(m), 2000);
    d += (i ? num(a) : `${a}`) + num(td(len * sin(m), 2000)) + num(td(len * cos(ch), 1000)) + num(td(len * sin(ch), 1000));
  }
  return d;
}

/** The tendrils of vine `i` (see ivy.ts), one after another. */
function tendrilPaths(seed: number, vn: Vine, i: number, sg: number, days: number): string {
  const g = lehmer(seed * 7121 + i * 389 + 17);
  g(2);
  let d = "";
  for (let k = 3; k < MAX_SEG[vn.level]!; k += 2) {
    const chance = g(100), side = g(2) === 0 ? -1 : 1, off = 35 + g(40), n = TENDRIL_MIN + g(TENDRIL_SPREAD + 1);
    const dir = g(2) === 0 ? -1 : 1, wig = g(13) - 6;
    if (chance >= TENDRIL_CHANCE || k > sg) continue;
    const age = days - reach(vn, k);
    const m100 = age >= TENDRIL_DAYS ? n * 100 : 20 + td(age * (n * 100 - 20), TENDRIL_DAYS), m = td(m100 + 99, 100);
    let th = vn.hd[k]! + side * off;
    d += `M${nums(vn.pts[2 * k]!, vn.pts[2 * k + 1]!)}q`;
    for (let q = 0; q < m; q++) {
      const turn = q < 3 ? (q === 1 ? -wig : wig) : dir * (7 + (q - 3) * 4);
      th += turn;
      const part = m100 - q * 100, len = td(td(SEG * (100 - q * 4), 100) * (part < 100 ? part : 100), 100), h = th - td(turn, 2);
      const a = td(len * cos(h), 2000);
      d += (q ? num(a) : `${a}`) + num(td(len * sin(h), 2000)) + num(td(len * cos(th), 1000)) + num(td(len * sin(th), 1000));
    }
  }
  return d;
}

/* ── the leaves ────────────────────────────────────────────────────────── */

interface Put {
  x: number; y: number; v: number; kind: number; cell: number;
  /** Heading as it stands and full grown; which way up; its size as it
   *  stands and full grown, units of V per 100 of the drawings'. */
  a: number; af: number; flip: number; sc: number; full: number; w1: number; w2: number;
}

/** Every leaf out by `days`, vine by vine: the draws are ivy.ts's, taken in
 *  the same order whether or not a leaf shows. */
function leavesOf(seed: number, vn: Vine, i: number, sg: number, days: number, VH: number, out: Put[]): void {
  const gl = lehmer(seed * 3301 + i * 577 + 5), gw = lehmer(seed * 5189 + i * 443 + 29), kind = kindOf(seed, i, vn.level);
  gw(2);
  for (let k = 2; k <= sg; k += 2) {
    const w1 = gw(1000), w2 = gw(1000);
    const v = gl(LEAF_VARS), da = 50 + gl(35), sz = 70 + gl(60);
    gl(13);
    const u1 = gl(220);
    gl(3);
    const age = days - reach(vn, k), odd = (k >> 1) % 2, side = odd ? -1 : 1;
    const left = age >= LEAF_DAYS ? 0 : LEAF_DAYS - age;
    const open = 100 - td(92 * left * left, LEAF_DAYS * LEAF_DAYS);
    const full = td(td(LEAF * leafSize(sz), 100) * (10 - vn.level), 10);
    const x = vn.pts[2 * k]!, y = vn.pts[2 * k + 1]!;
    out.push({
      x, y, v, kind, cell: windCell(x, y, V, VH) * 2 + odd,
      a: norm(vn.hd[k]! + side * td(da * (45 + td(open * 55, 100)), 100)), af: norm(vn.hd[k]! + side * da),
      flip: u1 % 2 === 0 ? 1 : -1, sc: td(full * open, 100), full, w1, w2,
    });
  }
}

/** Its stalk's width, in steps. */
const stalkClass = (sc: number) => { const c = td(3 * sc + 50 * STALK_STEP / 2, 50 * STALK_STEP); return c < 1 ? 1 : c; };

/** Its stalk, in the stems' space. */
function stalkPath(p: Put): string {
  const [cx, cy, ex] = LEAF_ART[p.v]!.stalk, c = cos(p.a), s = sin(p.a);
  const X = (x: number, y: number) => td(p.sc * (x * c - p.flip * y * s), 100000), Y = (x: number, y: number) => td(p.sc * (x * s + p.flip * y * c), 100000);
  return `M${nums(p.x, p.y)}q${nums(X(cx, cy), Y(cx, cy), X(ex, 0), Y(ex, 0))}`;
}

/** Where it stands, as the attribute every list of leaves opens with. */
function put(p: Put): string {
  const c = td(p.sc * cos(p.a), 1000), s = td(p.sc * sin(p.a), 1000);
  return `<g transform="matrix(${nums(c, s, -p.flip * s, p.flip * c, p.x, p.y)})">`;
}

/** The leaf: outline, two colours of the picture, rim. */
function leafEl(p: Put, W: number, H: number, VH: number): string {
  const L = LEAF_ART[p.v]!;
  /* The picture's pixel under a point of its axis, full grown. */
  const at = (lx: number) => {
    const r = td(lx * p.full, REF);
    let x = p.x + td(r * cos(p.af), 1000), y = p.y + td(r * sin(p.af), 1000);
    x = x < 0 ? 0 : x > V - 1 ? V - 1 : x;
    y = y < 0 ? 0 : y > VH - 1 ? VH - 1 : y;
    const u = td(x * W + SPECK_X, V), v = td(y * W + SPECK_Y, V);
    return `<use href="#iz" x="${-ZOOM * (u < W ? u : W - 1)}" y="${-ZOOM * (v < H ? v : H - 1)}"/>`;
  };
  return put(p) + `<use href="#ik${p.v}"/><g class="c${p.v}i">${at(L.base + td(L.half - L.base, 3))}<g class="m${p.v}i">${at(td(L.tip * 85, 100))}</g></g><use href="#ir${p.v}"/></g>`;
}

/** How a leaf's tip goes in the wind (see `leafMaps` in wind.ts): the
 *  direction, and the steps it takes with the air of each moment. */
function sway(p: Put): { dir: number; lv: [number, number] } {
  const L = LEAF_ART[p.v]!;
  let d = (p.a + 90) % 360;
  if (sin(d + 90) < 0) d = (d + 180) % 360;
  const face = EDGE_ON + td((100 - EDGE_ON) * sin(d + 90), 1000);
  const go = td(td(td((L.tip - L.base) * p.sc, REF) * (GIVE + p.w1 % GIVE_SPREAD), 100) * face, 100);
  const q = 10 + td(70 * p.x, V) + p.w2 % (2 * JITTER + 1) - JITTER;
  const step = (k: number) => {
    const n = go * k * LEVELS, m = FULL * 1000;
    const l = n < 0 ? -td(-2 * n + m, 2 * m) : td(2 * n + m, 2 * m);
    return l > LEVELS ? LEVELS : l < -LEVELS ? -LEVELS : l;
  };
  return { dir: td(d + td(DIR, 2), DIR) % (360 / DIR), lv: [step(sin(q + 90)), step(sin(q))] };
}

/** The colours the maps' leaves take, numbered as they are first used. A
 *  step back in one direction is a step forward in the opposite one. */
function swayInks() {
  const ids = new Map<number, number>();
  let defs = "";
  return {
    defs: () => defs,
    use(v: number, dir: number, lv: number): string {
      const turns = 360 / DIR;
      if (lv < 0) { lv = -lv; dir = (dir + turns / 2) % turns; }
      if (lv === 0) dir = 0;
      const key = (v * turns + dir) * (LEVELS + 1) + lv;
      let id = ids.get(key);
      if (id === undefined) {
        id = ids.size;
        ids.set(key, id);
        const ch = (n: number) => 128 - td(127 * LEAF_GO * lv * n, RANGE * LEVELS * 1000);
        const f = lv === 0 ? "#808080" : `url(#j${id})`;
        if (lv) defs += `<linearGradient id="j${id}" href="#ia${v}"><stop stop-color="#808080"/><stop offset="1" stop-color="rgb(${ch(cos(dir * DIR))},${ch(sin(dir * DIR))},128)"/></linearGradient>`;
        defs += `<use id="i${id}" href="#ie${v}" fill="${f}" stroke="${f}"/>`;
      }
      return `<use href="#i${id}"/>`;
    },
  };
}

/* ── the garden ──────────────────────────────────────────────────────────
 *
 * Three parts, each its own contract on chain (a contract holds 24 KB), so
 * the markup runs in their order: the definitions of the stems, the leaves
 * and the wind, then what they paint. */

interface Part { defs: string; paint: string }
interface Frame { W: number; H: number; VH: number; S: string; mg: number; wide: string; pic: string }

/** The stems, their curls and tendrils, and the leaves' stalks: one path for
 *  all that share a green and a width. IvyStems.sol. */
function stemsPart(seed: number, days: number, vines: Vine[], leaves: Put[], f: Frame): Part {
  const { W, H, mg, wide, pic } = f;
  const mask = (id: string, body: string) =>
    `<mask id="${id}" maskUnits="userSpaceOnUse" ${wide}><g transform="scale(${f.S})" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">${body}</g></mask>`;
  const ink = td(STEM_INK * INK_K, 100), stalkInk = 600 + td(2 * STALK_INK * INK_K, 100);
  let paths = "", masks = "", tones = "", paint = "", inkA = "", inkB = "";
  for (let k = 0; k < 3; k++) {
    let body = "";
    const add = (id: string, d: string, half: boolean, wd: string, wi: string): string => {
      if (!d) return "";
      paths += `<path id="${id}"${half ? ` transform="scale(.5)"` : ""} d="${d}"/>`;
      body += `<use href="#${id}" stroke-width="${wd}"/>`;
      return `<use href="#${id}" stroke-width="${wi}"/>`;
    };
    for (let l = 0; l < 3; l++) {
      const wv = VINE_W - l * VINE_TAPER, wc = td(wv * 11, 20);
      let st = "", cu = "";
      vines.forEach((vn, i) => {
        const s = grown100(vn, days);
        if (s === 0 || vn.level !== l || kindOf(seed, i, l) !== k) return;
        const p = stemPath(vn, s);
        st += p.d;
        cu += curlPath(vn, s, p);
      });
      inkA += add(`is${k}${l}`, st, true, `${2 * wv}`, `${2 * (wv + 2 * ink)}`);
      inkA += add(`iq${k}${l}`, cu, false, `${wc}`, `${wc + 2 * ink}`);
    }
    let te = "";
    vines.forEach((vn, i) => { if (kindOf(seed, i, vn.level) === k) te += tendrilPaths(seed, vn, i, td(grown100(vn, days), 100), days); });
    inkB += add(`it${k}`, te, false, `${TENDRIL_W}`, `${TENDRIL_W + 2 * td(TENDRIL_INK * INK_K, 100)}`);
    for (let c = 1; c <= STALK_CLASSES; c++) {
      let sk = "";
      for (const p of leaves) if (p.kind === k && stalkClass(p.sc) === c) sk += stalkPath(p);
      inkB += add(`ih${k}_${c}`, sk, false, `${STALK_STEP * c}`, fxDiv(STALK_STEP * c * stalkInk, 600, 1));
    }
    if (!body) continue;
    masks += mask(`ivmV${k}`, body);
    tones += vineTone(`ivS${k}`, W, H, 0, k);
    /* Under the picture, itself enlarged about its centre: the margin's
       colour is then the picture's own edge, not a dark border. */
    paint += `<g mask="url(#ivmV${k})"><g filter="url(#ivS${k})"><g transform="translate(${-2 * mg} ${-2 * mg})scale(${fxDiv(W + 4 * mg, W, 4)} ${fxDiv(H + 4 * mg, H, 4)})">${pic}</g>${pic}</g></g>`;
  }
  /* The ink: the same strokes, wider, and again a little down and right. */
  const drop = (div: number) => `transform="translate(${fxDiv(STEM_DROP[0]! * INK_K, 100 * div, 2)} ${fxDiv(STEM_DROP[1]! * INK_K, 100 * div, 2)})"`;
  masks += mask("ivmI", `<g id="ivI">${inkA}</g><use href="#ivI" ${drop(1)}/><g id="ivJ">${inkB}</g><use href="#ivJ" ${drop(2)}/>`);
  return { defs: paths + masks + tones, paint: `<g mask="url(#ivmI)"><rect ${wide} fill="${INK}"/></g>${paint}` };
}

/** The leaves, cell by cell in the order the cells are first met, each cell
 *  a pattern in one rect (why: ivy.ts), and awake, the wind's two maps of
 *  them. IvyLeaves.sol. */
function leavesPart(leaves: Put[], live: boolean, f: Frame): Part {
  if (!leaves.length) return { defs: "", paint: "" };
  const { W, H, VH, S, mg, wide } = f;
  let paint = "", list = "";
  let defs = LEAF_DEFS +
    `<g id="iz" transform="translate(-10 -10)scale(${ZOOM})">${f.pic}</g>` +
    `<filter id="ivsh" x="-15%" y="-15%" width="130%" height="130%" color-interpolation-filters="sRGB">` +
    `<feGaussianBlur in="SourceAlpha" stdDeviation="${fxDiv(W * 12, 7190, 2)}"/><feOffset dx="${fxDiv(W * 8, 7190, 2)}" dy="${fxDiv(W * 14, 7190, 2)}" result="s"/>` +
    `<feFlood flood-color="${SHADOW_TONE}" flood-opacity=".5"/><feComposite in2="s" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;
  const cells = new Map<number, Put[]>();
  for (const p of leaves) { const c = cells.get(p.cell); if (c) c.push(p); else cells.set(p.cell, [p]); }
  /* Floor into frame pixels; a box can run off the frame's top or left. */
  const fl = (v: number) => (v >= 0 ? td(v * W, V) : -td(-v * W + V - 1, V));
  const inks = swayInks();
  for (const [cell, ps] of cells) {
    let x0 = 1 << 30, y0 = 1 << 30, x1 = -(1 << 30), y1 = -(1 << 30), body = "";
    for (const p of ps) {
      const r = td((LEAF_ART[p.v]!.tip + 24) * p.full, REF) + 8 + SHADE_PAD;
      if (p.x - r < x0) x0 = p.x - r;
      if (p.y - r < y0) y0 = p.y - r;
      if (p.x + r > x1) x1 = p.x + r;
      if (p.y + r > y1) y1 = p.y + r;
      body += leafEl(p, W, H, VH);
      if (live) {
        const { dir, lv } = sway(p);
        list += put(p) + inks.use(p.v, dir, lv[0]) + inks.use(p.v, dir, lv[1]) + `</g>`;
      }
    }
    const X = fl(x0), Y = fl(y0), box = `x="${X}" y="${Y}" width="${-fl(-x1) - X}" height="${-fl(-y1) - Y}"`;
    defs += `<pattern id="ivp${cell}" patternUnits="userSpaceOnUse" ${box}><g filter="url(#ivsh)"><g transform="translate(${-X} ${-Y})scale(${S})">${body}</g></g></pattern>`;
    paint += `<rect ${box} fill="url(#ivp${cell})"/>`;
  }
  if (live) {
    defs += MAP_DEFS + inks.defs() + `<g id="iw" class="iw">${list}</g>`;
    for (let i = 0; i < 2; i++)
      defs += `<pattern id="ivwp${i}" patternUnits="userSpaceOnUse" ${wide}><g transform="translate(${mg} ${mg})scale(${S})" style="${i ? "--a:none;--b:inline" : "--a:inline;--b:none"}"><use href="#iw"/></g></pattern>`;
  }
  return { defs, paint };
}

/** The garden a token wears: ivy, `days` old. Bloom.sol, which joins the
 *  parts and writes what is here. */
export function ivyGarden(b: IvyState, w: number, h: number, image = "#srcImg", imageAttr = ""): string {
  const W = Math.round(w), H = Math.round(h), VH = td(H * V, W), mg = windMargin(W);
  const sleep = b.sleep === undefined || b.sleep < 0 ? 0 : b.sleep > PAUSE ? PAUSE : Math.floor(b.sleep);
  const days = b.days < 0 ? 0 : Math.floor(b.days), live = sleep === 0;
  const f: Frame = {
    W, H, VH, S: fxDiv(W, V, 5), mg, pic: `<use href="${image}"${imageAttr}/>`,
    wide: `x="${-mg}" y="${-mg}" width="${W + 2 * mg}" height="${H + 2 * mg}"`,
  };
  const vines = plantVines(b.seed, VH);
  if (vines.every((vn) => grown100(vn, days) === 0)) return "";
  const leaves: Put[] = [];
  vines.forEach((vn, i) => leavesOf(b.seed, vn, i, td(grown100(vn, days), 100), days, VH, leaves));

  const A = stemsPart(b.seed, days, vines, leaves, f), B = leavesPart(leaves, live, f);
  let defs = A.defs + B.defs, paint = A.paint + B.paint;
  if (live) {
    const dy = sheetDrop(W, H);
    defs += windFilter("ivwd", W, H, b.seed) + mapFilter("ivwb0", W, H, b.seed, 0) + mapFilter("ivwb1", W, H, b.seed, 1);
    /* The four sheets, one beneath the other (wind.ts). */
    const map = (i: number) => `<g transform="translate(0 ${(i + 2) * dy})"><g filter="url(#ivwb${i})"><rect ${f.wide} fill="#808080"/>` +
      (B.paint ? `<rect ${f.wide} fill="url(#ivwp${i})"/>` : "") + `</g></g>`;
    paint = `<g filter="url(#ivwd)"><g style="will-change:transform">${A.paint}<g transform="translate(0 ${dy})">${B.paint}</g>${map(0)}${map(1)}</g></g>`;
  }
  return `<g${sleep > 0 ? ` opacity="${fxDiv(300 - sleep, 300)}"` : ""}><defs>${defs}</defs>${paint}</g>`;
}
