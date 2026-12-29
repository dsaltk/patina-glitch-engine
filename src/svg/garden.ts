/**
 * The garden, second version: dandelions on the ruin.
 *
 * The piece does not come back. It dies, and something else lives on it:
 * one species through its whole life — bud, flower, closed head, clock, and
 * seeds that leave on the wind — because a dandelion IS the cycle the bloom
 * is about. Four founders arrive first; every other plant is a child of an
 * earlier one, growing downwind of it once it has gone to seed, so the
 * meadow spreads across the frame as a lineage (10 Dec: lilies, cosmos and
 * the branching growth read as a textbook garden pasted on the piece).
 *
 * The colour passes from the piece into the plants. As the garden takes
 * hold the ruin drains to ash — saturation only, its light is kept; a dusk
 * that darkened it read as the artwork being dimmed — and the plants are
 * cut from the ORIGINAL artwork in its own hues (Rule 1: the renderer reads
 * the image, nothing else does). Each line tone is a mosaic of the
 * original, one real pixel per cell, so neighbouring plants pick up
 * different colours of the same place and every piece grows its own
 * palette. The seed picks vivid or pale.
 *
 * Everything is integer, on its own Lehmer generator and an integer sine
 * table, so PatinaBloom.sol can write the same markup. Geometry is planned in a
 * virtual frame 8000 units wide (tenths of an 800-wide piece) and scaled to
 * the real frame inside the masks, so the garden is the same drawing at any
 * size. Divisions truncate toward zero (`td`), as Solidity's do.
 *
 * Every element is planned whatever the day and takes its draws
 * unconditionally; the day only decides what is SHOWN. So a plant is the
 * same plant on day 200 and day 2000.
 *
 * NOT YET MIRRORED in patina-contracts: PatinaBloom.sol still draws the first
 * garden (bloom.ts, `bloomMarkupLegacy`), and the fixtures are written from
 * that until the contract is ported.
 */
import { fxDiv, ix } from "./fmt.js";

export interface GardenState {
  readonly seed: number;
  readonly days: number;
  readonly sleep?: number;
}

/** Virtual frame width. */
export const V = 8000;
/** Days the older gardens sleep after a transfer; the ivy a token wears does
 *  not (BLOOM_LOSS_DAYS in bloom.ts). */
export const PAUSE = 30;

/* sin of 0..90 degrees, thousandths. A literal, not Math.sin, so both sides
   read the same numbers. */
const SIN_Q = [0, 17, 35, 52, 70, 87, 105, 122, 139, 156, 174, 191, 208, 225, 242, 259, 276, 292, 309, 326, 342, 358, 375, 391, 407, 423, 438, 454, 469, 485, 500, 515, 530, 545, 559, 574, 588, 602, 616, 629, 643, 656, 669, 682, 695, 707, 719, 731, 743, 755, 766, 777, 788, 799, 809, 819, 829, 839, 848, 857, 866, 875, 883, 891, 899, 906, 914, 921, 927, 934, 940, 946, 951, 956, 961, 966, 970, 974, 978, 982, 985, 988, 990, 993, 995, 996, 998, 999, 999, 1000, 1000];

export function sin(d: number): number {
  const a = ((d % 360) + 360) % 360;
  if (a <= 90) return SIN_Q[a]!;
  if (a <= 180) return SIN_Q[180 - a]!;
  if (a <= 270) return -SIN_Q[a - 180]!;
  return -SIN_Q[360 - a]!;
}
const cos = (d: number): number => sin(d + 90);

/** Division truncating toward zero, as Solidity's `/` does. */
export const td = (a: number, b: number): number => Math.trunc(a / b);

/** Integer square root (floor), Babylonian; bounded for the values used. */
function isqrt(n: number): number {
  if (n <= 0) return 0;
  let x = n, y = td(x + 1, 2);
  while (y < x) { x = y; y = td(x + td(n, x), 2); }
  return x;
}

/** The garden's own generator: Lehmer, as Melt / Drip's. */
export function lehmer(seed: number): (n: number) => number {
  let s = ((seed % 2147483647) + 2147483647) % 2147483647;
  if (s === 0) s = 1;
  return (n: number) => {
    s = (s * 16807 + 7) % 2147483647;
    return n <= 0 ? 0 : Math.floor((s * n) / 2147483647);
  };
}

/* ── drawing ──────────────────────────────────────────────────────────── */

/* Four channels, each its own mask layer, because one <path> cannot stack
   its own subpaths: `line` is the drawn stroke (stems of seeds, achenes,
   midribs), `hair` the finest stroke (pappus hairs, veins, petal edges,
   filaments), `fill` a petal's translucent body and `core` a second, smaller
   body laid over its base, so a petal is denser where it joins the flower
   and fades to its tip, the way light passes through a real one. `dot` is
   solid: anthers, florets, a clock's receptacle. */
export interface Ink {
  line: string; hair: string; fill: string; core: string; dot: string;
}
export const ink = (): Ink => ({ line: "", hair: "", fill: "", core: "", dot: "" });

const pt = (x: number, y: number): string => `${x} ${y}`;

/** A point at (u along, v across) from (ox, oy) facing `ang` degrees. */
function at(ox: number, oy: number, ang: number, u: number, v: number): [number, number] {
  const c = cos(ang), s = sin(ang);
  return [ox + td(u * c - v * s, 1000), oy + td(u * s + v * c, 1000)];
}

const dot = (x: number, y: number, r: number): string => `<circle cx="${x}" cy="${y}" r="${r < 6 ? 6 : r}"/>`;

/** A petal as a bundle of `n` curves fanning from the base to a curled tip,
 *  and a translucent body under them. `curl` in percent. Kept for the closed
 *  bud a plant opens from. */
export function bundle(g: (n: number) => number, out: Ink, ox: number, oy: number, ang: number, len: number, wid: number, curl: number, n: number): void {
  const tu = td(len * (100 - td(curl * 35, 100)), 100), tv = td(len * curl * 55, 10000);
  for (let k = 0; k < n; k++) {
    const t = n === 1 ? 0 : td(k * 2000, n - 1) - 1000;
    const sw = td(wid * t * (85 + g(30)), 100000);
    const tipJ = g(td(len * 6, 100) + 1);
    const c1 = at(ox, oy, ang, td(len * 3, 10), td(sw * 11, 10));
    const c2 = at(ox, oy, ang, td(len * 75, 100), td(sw * 9, 10) + td(tv * 6, 10));
    const b = at(ox, oy, ang, tu + tipJ, tv + td(sw * 12, 100));
    out.line += `M${pt(ox, oy)}C${pt(c1[0], c1[1])} ${pt(c2[0], c2[1])} ${pt(b[0], b[1])}`;
  }
  const l1 = at(ox, oy, ang, td(len * 3, 10), td(wid * 115, 100));
  const l2 = at(ox, oy, ang, td(len * 75, 100), td(wid * 95, 100) + td(tv * 6, 10));
  const tp = at(ox, oy, ang, tu, tv);
  const r2 = at(ox, oy, ang, td(len * 75, 100), td(tv * 6, 10) - td(wid * 95, 100));
  const r1 = at(ox, oy, ang, td(len * 3, 10), -td(wid * 115, 100));
  out.fill += `M${pt(ox, oy)}C${pt(l1[0], l1[1])} ${pt(l2[0], l2[1])} ${pt(tp[0], tp[1])}C${pt(r2[0], r2[1])} ${pt(r1[0], r1[1])} ${pt(ox, oy)}Z`;
}

/* ── flowers, seen in perspective ─────────────────────────────────────── */

/** A flower's frame: its centre, the turn of its face on the page, and the
 *  angle it is seen at (0: face on, 90: edge on), as that angle's cos (how
 *  much the face's depth survives) and sin (how far "up out of the face"
 *  shows as up the page). A flower drawn face on is a diagram; tipped back
 *  30-65 degrees its petals foreshorten and overlap, and it reads as a
 *  flower. */
interface Face { x: number; y: number; rot: number; tilt: number; lift: number }

function face(x: number, y: number, rot: number, view: number): Face {
  return { x, y, rot, tilt: cos(view), lift: sin(view) };
}

/** A point on a petal pointing `phi` degrees round the face: `u` out from the
 *  centre, `v` across the petal, `h` up off the face. */
function fp(f: Face, phi: number, u: number, v: number, h: number): [number, number] {
  const c = cos(phi), s = sin(phi);
  const px = td(u * c - v * s, 1000);
  const py = td(td(u * s + v * c, 1000) * f.tilt, 1000) - td(h * f.lift, 1000);
  const rc = cos(f.rot), rs = sin(f.rot);
  return [f.x + td(px * rc - py * rs, 1000), f.y + td(px * rs + py * rc, 1000)];
}

/** A closed outline from [u, v, h] triples: a start, then cubic segments of
 *  three points each, or a single point for a straight edge (`L`). */
function outline(f: Face, phi: number, pts: number[][], ops: string): string {
  const q = pts.map((p) => fp(f, phi, p[0]!, p[1]!, p[2]!));
  let d = `M${pt(q[0]![0], q[0]![1])}`, i = 1;
  for (const op of ops) {
    if (op === "C") { d += `C${pt(q[i]![0], q[i]![1])} ${pt(q[i + 1]![0], q[i + 1]![1])} ${pt(q[i + 2]![0], q[i + 2]![1])}`; i += 3; }
    else { d += `L${pt(q[i]![0], q[i]![1])}`; i += 1; }
  }
  return d + "Z";
}

/** A strap of a floret, seen on the face: `L` long, `w` wide, its tip
 *  lifted `h` off the face and cut into three small teeth. */
function strap(f: Face, phi: number, L: number, w: number, h: number): string {
  const t = td(L * 8, 100), h2 = td(h, 2);
  return outline(f, phi, [[0, td(w, 3), 0], [td(L, 2), w, h2], [L, td(w * 9, 10), h], [L + t, td(w, 3), h], [L, 0, h],
    [L + t, -td(w, 3), h], [L, -td(w * 9, 10), h], [td(L, 2), -w, h2], [0, -td(w, 3), 0]], "LLLLLLLL");
}

/** A dandelion in flower: a dense head of strap-shaped florets in four rows,
 *  the outer ones long and lying out, the inner ones short and standing up
 *  into a dome, seen from a little above. Solid, each floret cut from the
 *  next by a hairline, so the head reads as many florets and not a disc. */
export function flowerHead(gh: (n: number) => number, out: Ink, x: number, y: number, s: number): void {
  const f = face(x, y, gh(30) - 15, 38 + gh(24));
  const ROWS = [[30, 100, 6], [24, 76, 26], [18, 54, 52], [11, 30, 80]];
  for (const [n, lp, up] of ROWS) {
    const a0 = gh(360);
    for (let k = 0; k < n!; k++) {
      const phi = a0 + td(k * 360, n!) + gh(9) - 4;
      const L = td(s * lp! * (86 + gh(28)), 10000), w = td(L * (13 + gh(5)), 100);
      out.dot += `<path d="${strap(f, phi, L, w, td(L * up!, 100))}" stroke="#000" stroke-width="${td(s, 60) + 2}"/>`;
    }
  }
}

/** After flowering the head closes for a fortnight while the seeds ripen:
 *  a tight spindle of bracts pointing up, a few outer ones bent back. */
export function closedHead(gh: (n: number) => number, out: Ink, x: number, y: number, s: number): void {
  bundle(gh, out, x, y + td(s * 22, 100), -90 - 4 + gh(9), td(s * 62, 100), td(s * 11, 100), 6, 11);
  for (let k = 0; k < 5; k++) {
    const a = 90 + (k - 2) * 28 + gh(10), b = at(x, y + td(s * 22, 100), -90 + (k - 2) * 25, td(s * 12, 100), 0), e = at(b[0], b[1], a, td(s * 18, 100), 0);
    out.line += `M${pt(b[0], b[1])}Q${pt(td(b[0] + e[0], 2) + (k - 2) * td(s, 30), b[1] - td(s, 20))} ${pt(e[0], e[1])}`;
  }
}

/** A dandelion's rosette: toothed "lion's tooth" leaves lying on the ground,
 *  fanned left and right of the plant's foot and foreshortened by the
 *  ground plane, each lobe pointing back to the root. */
export function rosette(g2: (n: number) => number, out: Ink, x: number, y: number, s: number): void {
  const n = 4 + g2(4);
  for (let k = 0; k < n; k++) {
    const side = k % 2 ? 1 : -1, ang = side > 0 ? -8 - g2(60) : -172 + g2(60);
    const L = td(s * (70 + g2(60)), 100), Wd = td(L * (11 + g2(6)), 100);
    const G = (u: number, v: number): string => { const q = at(x, y, ang, u, v); return pt(q[0], y + td((q[1] - y) * 45, 100)); };
    let d = `M${G(0, 0)}`, back = "";
    for (let j = 1; j <= 5; j++) {
      const u = td(L * j, 6), lobe = td(Wd * (100 - j * 9), 100);
      d += `L${G(u - td(L, 12), td(lobe * 35, 100))}L${G(u - td(L, 7), lobe)}`;
      back = `L${G(u - td(L, 7), -lobe)}L${G(u - td(L, 12), -td(lobe * 35, 100))}` + back;
    }
    d += `L${G(L, 0)}` + back + "Z";
    out.fill += d;
    out.hair += d;
    out.line += `M${G(0, 0)}L${G(td(L * 92, 100), 0)}`;
  }
}

/* ── dandelions ───────────────────────────────────────────────────────── */

/** A pappus: the seed's parachute, `n` fine hairs fanning in a cone round
 *  the direction the seed points, seen in projection. The seed points at
 *  `a` degrees on the page, with `f` the share of its length that lies in the
 *  page and `z` the share that points at the viewer (thousandths). A seed
 *  pointing at the viewer shows its parachute as a full starburst, one at the
 *  rim as an open umbrella, so the clock reads as a sphere of fluff and not
 *  as spokes. Each hair rises out of the cone and bends out to its tip. */
function pappus(gh: (n: number) => number, out: Ink, x: number, y: number, a: number, f: number, z: number, len: number, n: number, open: number): void {
  const c = cos(a), s = sin(a);
  const d = [td(f * c, 1000), td(f * s, 1000)], e1 = [-s, c], e2 = [-td(z * c, 1000), -td(z * s, 1000)];
  const dir = (th: number, ph: number): number[] => {
    const ct = cos(th), st = sin(th), cp = cos(ph), sp = sin(ph);
    return [0, 1].map((i) => td(ct * d[i]! + st * (td(cp * e1[i]!, 1000) + td(sp * e2[i]!, 1000)), 1000));
  };
  const ph0 = gh(360);
  for (let k = 0; k < n; k++) {
    const ph = ph0 + td(k * 360, n) + gh(24), th = open + gh(20) - 10, l = td(len * (78 + gh(36)), 100);
    const m = dir(td(th * 45, 100), ph), t = dir(th, ph);
    out.hair += `M${pt(x, y)}Q${pt(x + td(m[0]! * l * 55, 100000), y + td(m[1]! * l * 55, 100000))} ${pt(x + td(t[0]! * l, 1000), y + td(t[1]! * l, 1000))}`;
  }
}

/** One dandelion seed in flight, side on: a parachute of hairs above a
 *  thin beak and the seed itself, the achene, a darker spindle at its foot.
 *  Points along `ang` from the parachute's centre (x, y) toward the achene's
 *  opposite end. */
function seedMark(gh: (n: number) => number, x: number, y: number, ang: number, s: number): Ink {
  const o = ink();
  const ach = at(x, y, ang, td(s * 110, 100), 0), ach2 = at(x, y, ang, td(s * 150, 100), 0);
  o.hair += `M${pt(x, y)}L${pt(ach[0], ach[1])}`;
  o.line += `M${pt(ach[0], ach[1])}L${pt(ach2[0], ach2[1])}`;
  pappus(gh, o, x, y, ang + 180, 1000, 0, s, 10, 70);
  return o;
}
/** How a clock's seeds take to the air: `pct` percent of them are flyers,
 *  and they leave together in a gust once every `dur` seconds, `beg`
 *  seconds into the cycle. `wind` false (asleep) keeps them on the head. */
export interface Fly {
  pct: number; dur: number; beg: number; wind: boolean; out: string[];
  /** How far a seed flies, percent of the usual (formGarden.ts shortens it:
   *  its plants are gated per cell, and a seed flown past its cell was cut
   *  off mid-air). Absent: 100, this garden's flight, unchanged. */
  reach?: number;
}

const kt = (v: number): string => fxDiv(v, 1000, 3);

/** The strokes of a seed as mask paths: the beak and parachute hairs fine,
 *  the achene drawn, each with a faint wide stroke for its glow (a blur over
 *  moving content would re-run every frame). */
const seedPaths = (o: Ink): string =>
  `<path d="${o.hair}" stroke-width="12" stroke-opacity=".06"/><path d="${o.hair}" stroke-width="${HAIR}" stroke-opacity="${HAIR_OP}"/>` +
  (o.line ? `<path d="${o.line}" stroke-width="${LINE}"/>` : "");

/** One seed's life on the wind, in thousandths of the gust cycle: on the
 *  head until f0, a wandering flight up and away that fades out, a jump
 *  back while unseen, then it grows again out of the head's centre and
 *  waits for the next gust. Transform and opacity only — it lives in a
 *  mask, over a toned picture that never re-renders. */
function flyer(seed: Ink, cx: number, cy: number, turn: number, f0: number, dx: number, dy: number, wob: number, dur: number, beg: number): string {
  const t = [f0, f0 + 60, f0 + 120, f0 + 180, f0 + 240, f0 + 300, f0 + 302, f0 + 400, f0 + 450];
  const p1 = `${td(dx * 20, 100)} ${wob - td(dy * 12, 100)}`, p2 = `${td(dx * 45, 100)} ${-td(dy * 40, 100) - wob}`;
  const p3 = `${td(dx * 72, 100)} ${td(wob, 2) - td(dy * 68, 100)}`, p4 = `${dx} ${-dy}`;
  const time = `dur="${dur}s" begin="-${beg}s" repeatCount="indefinite"`;
  return `<g><animateTransform attributeName="transform" type="translate" values="0 0;0 0;${p1};${p2};${p3};${p4};${p4};0 0;0 0" ` +
    `keyTimes="0;${kt(t[0]!)};${kt(t[1]!)};${kt(t[2]!)};${kt(t[3]!)};${kt(t[4]!)};${kt(t[5]!)};${kt(t[6]!)};1" ${time}/>` +
    `<animate attributeName="opacity" values="1;1;0;0;1;1" keyTimes="0;${kt(t[2]!)};${kt(t[4]!)};${kt(t[6]!)};${kt(t[7]!)};1" ${time}/>` +
    /* About the seed's own point: it turns parachute-up as it lifts off,
       and grows back from nothing on its stalk. */
    `<g transform="translate(${cx} ${cy})"><g><animateTransform attributeName="transform" type="scale" values="1;1;0;1;1" keyTimes="0;${kt(t[5]!)};${kt(t[6]!)};${kt(t[8]!)};1" additive="sum" ${time}/>` +
    `<animateTransform attributeName="transform" type="rotate" values="0;0;${turn};${turn};0;0" keyTimes="0;${kt(t[0]!)};${kt(t[2]!)};${kt(t[5]!)};${kt(t[6]!)};1" additive="sum" ${time}/>` +
    `<g transform="translate(${-cx} ${-cy})">${seedPaths(seed)}</g></g></g></g>`;
}

/** A dandelion clock: a sphere of seeds on a small receptacle. Each seed is
 *  an achene at the receptacle, a hair-fine beak out to the surface and a
 *  pappus there, laid on the sphere by the golden angle with a little
 *  scatter, and foreshortened by how far it points toward or away from the
 *  viewer. Every seed takes seven draws (whether it has gone for good,
 *  whether it flies, its flight, its own hairs' seed) whatever happens to it,
 *  so a head is the same head at every age. Seeds under `blown` percent have
 *  left for good; of the rest, the flyers come and go with the gusts. */
export function clock(g: (n: number) => number, out: Ink, x: number, y: number, s: number, blown: number, fly: Fly | null): void {
  /* Fewer seeds and hairs on a small head: they would only merge into a
     blot, and every one is markup in a swaying mask. */
  const n = s < 450 ? 34 + td(s * 6, 100) : 60 + td(s * 9, 100);
  const hairs = s < 250 ? 4 : s < 450 ? 6 : 8;
  for (let k = 0; k < n; k++) {
    const thr = g(100), sel = g(100), f0 = 400 + g(60), dx = 1200 + g(1600), dy = 500 + g(1100), wob = g(300) - 150, hs = g(1 << 30);
    const gh = lehmer(hs + 1);
    const a = (td(k * 1375, 10) + gh(11) - 5 + 360) % 360;
    const z = 1000 - td(1000 * (2 * k + 1), 2 * n) * 2;
    const f = isqrt(1000000 - z * z);
    const len = td(s * f, 1000);
    if (thr < blown) continue;
    /* The pappus sits on the sphere's surface; the beak reaches it from the
       receptacle, and only the part in the page is seen. */
    const r = td(s * (80 + gh(10)), 100);
    const tip = at(x, y, a, td(r * f, 1000), 0);
    /* The achenes crowd the receptacle as a soft boss: hair-weight, or
       their strokes close into a ring round it. */
    const a0 = at(x, y, a, td(s * 3, 100), 0), a1 = at(x, y, a, td(s * 11, 100), 0);
    if (len >= td(s * 20, 100)) out.hair += `M${pt(a0[0], a0[1])}L${pt(a1[0], a1[1])}`;
    const pap = td(s * (27 + gh(7)), 100);
    if (fly && fly.wind && sel < fly.pct) {
      /* Only the seed leaves, with a short length of its beak: a seed that
         took the whole stalk with it flew as a long stick. */
      const up = (((-90 - a) % 360) + 540) % 360 - 180; // the shortest turn to parachute-up
      const sm = seedMark(gh, tip[0], tip[1], a + 180, pap);
      const cut = at(x, y, a, td(td(r * f, 1000) * 70, 100), 0);
      out.hair += `M${pt(a1[0], a1[1])}L${pt(cut[0], cut[1])}`;
      const rc = fly.reach ?? 100;
      fly.out.push(flyer(sm, tip[0], tip[1], up, f0, td(td(dx * s, 600) * rc, 100), td(td(dy * s, 600) * rc, 100), td(td(wob * s, 600) * rc, 100), fly.dur, fly.beg));
    } else {
      out.hair += `M${pt(a1[0], a1[1])}L${pt(tip[0], tip[1])}`;
      pappus(gh, out, tip[0], tip[1], a, f, z, pap, hairs, 72);
    }
  }
  out.dot += dot(x, y, td(s * 35, 1000));
}

/** A closed bud on the stem's tip, pointing up: a few seed lines bundled
 *  tight. Its own generator, so it adds no draw to the garden. */
function budOf(x: number, y: number, s: number): string {
  const o = ink();
  bundle(lehmer(x * 31 + y), o, x, y + td(s * 12, 100), -90, td(s * 55, 100), td(s * 9, 100), 0, 9);
  return o.line;
}

/* Stroke widths in the virtual frame (10 units to a pixel at 800 wide). */
export const LINE = 8;
export const HAIR = 3.6;
export const HAIR_OP = ".8";
/* A petal's body, and the denser layer over its base. */
export const BODY = ".26";
export const CORE = ".24";

/* ── the plan ─────────────────────────────────────────────────────────── */

interface Item { day: number; draw: (age: number) => void }

/** A plant on the wind: rotates about its foot (bx, by) by +-amp tenths of
 *  a degree, over dur seconds, starting beg seconds into its cycle. */
interface Sway {
  bx: number; by: number; amp: number; dur: number; beg: number; b: number; stem: string;
  line: string; hair: string; fill: string; core: string; dot: string; fly: string;
  /** The head's centre, its size in percent of full (it grows with age),
   *  the closed bud it opens from, and, for a young plant, its delay into
   *  the opening in tenths of a second (-1: no opening, it is grown). */
  hx: number; hy: number; grow: number; bud: string; intro: number;
}

/* A plant younger than this plays its opening when the piece is viewed. */
const YOUNG = 21;

/**
 * Plan the whole garden, then draw what has arrived by `days`.
 *
 * One species through its whole life, because a dandelion IS the cycle the
 * bloom is about: it flowers, closes, turns to a clock, and its seeds leave
 * on the wind to become the next plants. Four founders arrive on days 0,
 * 70, 180 and 360; every other plant is a child of an earlier one, standing
 * downwind of its parent and arriving once the parent has gone to seed, so
 * the garden spreads across the ruin as a lineage rather than being placed.
 * Plants further back stand higher in the frame and smaller.
 *
 * Each plant: 0-4 days a bud, to 34 in flower (opening to full size by 20),
 * to 48 closed, then a clock that loses its seeds for good over its span
 * while the rest come and go with the gusts. Its head is drawn from its own
 * generator, so the stage it is at never moves the garden's draws.
 */
function plan(seed: number, days: number, vh: number, wind: boolean) {
  const g = lehmer(seed * 7919 + 17);
  const B = [ink(), ink(), ink(), ink()];
  let stem = "", leafLine = "", leafHair = "", leafFill = "", grass = "";
  const items: Item[] = [];
  const sway: Sway[] = [];
  const pale = g(2) === 1;

  // meadow: hairline blades from the foot of the frame
  const GRASS = 900;
  for (let k = 0; k < GRASS; k++) {
    const x = g(V), q = g(1000), lq = g(1000);
    const full = 150 + td(q * q * 28, 10000);
    items.push({ day: td(k * 500, GRASS), draw: (age) => {
      const h = td(full * (age < 60 ? age + 1 : 60), 60);
      const l = td(lq * h * 6, 10000) - td(h * 3, 10);
      grass += `M${pt(x, vh + 40)}Q${pt(x + td(l * 3, 10), vh - td(h * 6, 10))} ${pt(x + l, vh - h)}`;
    } });
  }

  const N = 56, FOUND = [0, 70, 180, 360];
  const px: number[] = [], born: number[] = [];
  for (let k = 0; k < N; k++) {
    let x: number, day: number;
    const drift = 300 + g(1500), back = g(2) === 0, delay = 60 + g(150), depth = g(100);
    if (k < 4) { x = 700 + ((k * 2 + 1) % 4) * 1700 + g(1100); day = FOUND[k]!; }
    else {
      /* A child of an earlier plant: most seeds go with the wind (to the
         right), some against it; a seed blown off the frame lands back in
         from that side. */
      const p = k < 8 ? k - 4 : k % 3 === 0 ? (k % 4) : k - 4;
      x = px[p]! + (back ? -drift : drift);
      if (x < 300) x = 600 - x;
      if (x > V - 300) x = 2 * (V - 300) - x;
      day = born[p]! + 48 + delay + td(k, 4) * 6;
    }
    px.push(x); born.push(day);
    const hero = k < 4, scale = 100 - td(depth * 40, 100);
    const foot = vh - 40 - td(depth * 14 * vh, 10000);
    const len = hero ? td(vh * (42 + g(28)), 100) : td(td(vh * (12 + g(22)), 100) * scale, 100);
    const s = hero ? 560 + g(380) : td((230 + g(220)) * scale, 100);
    const l = g(600) - 300, most = hero ? 30 + g(35) : 55 + g(40), span = hero ? 500 : 220;
    const hseed = g(1 << 30), rseed = g(1 << 30);
    const y = foot - len;
    items.push({ day, draw: (age) => {
      const gh = lehmer(hseed), head = ink();
      const fly: Fly = { pct: 0, dur: 24 + (x % 14), beg: y % 30, wind, out: [] };
      let grow = 100;
      if (age < 4) { bundle(gh, head, x, y, -90, td(s * 30, 100), td(s * 7, 100), 0, 9); grow = 60; }
      else if (age < 34) { flowerHead(gh, head, x, y, td(s * 70, 100)); grow = age < 20 ? 60 + td((age - 4) * 40, 16) : 100; }
      else if (age < 48) closedHead(gh, head, x, y, td(s * 55, 100));
      else {
        const a2 = age - 48, blown = td(most * (a2 < span ? a2 : span), span);
        fly.pct = a2 < 21 ? 0 : hero ? 16 : 8;
        clock(gh, head, x, y, s, blown, fly);
      }
      const r = ink();
      rosette(lehmer(rseed), r, x - td(l, 3), foot, td(s * (hero ? 150 : 130), 100));
      leafLine += r.line; leafHair += r.hair; leafFill += r.fill;
      sway.push({ bx: x - l, by: foot, amp: hero ? 12 + (x % 9) : 16 + (x % 10), dur: hero ? 9 + (y % 5) : 7 + (x % 4), beg: x % 9, b: k % 4,
        stem: `M${pt(x - l, foot)}Q${pt(x + l, td(foot + y, 2))} ${pt(x, y)}`, line: head.line, hair: head.hair, fill: head.fill, core: head.core, dot: head.dot,
        fly: fly.out.join(""), hx: x, hy: y, grow, bud: budOf(x, y, s), intro: age < YOUNG ? (k % 3) * 6 : -1 });
    } });
  }

  for (const it of items) if (days >= it.day) it.draw(days - it.day);
  return { B, stem, leafLine, leafHair, leafFill, grass, pale, sway };
}

/* ── render ───────────────────────────────────────────────────────────── */

/* Where each line tone samples its cell, in 800ths of the width. */
export const LINE_TONES = [[5, 5], [23, 9], [13, 27], [30, 17]];

/* [saturate, gamma exponent, offset, hue rotate], x100 except the hue.
   Both looks keep the piece's own hues: the colour the ruin loses to ash
   is the colour the garden grows in. */
export const VIVID = [320, 42, 16, 0];
/* How much of the ruin's colour drains to ash, and over how many days. */
export const ASH = 80;
export const ASH_DAYS = 400;
export const PALE = [160, 35, 35, 0];

/** A mosaic tone of the original: one pixel per cell (at dx, dy inside it)
 *  grown over the cell and softened, then saturated, optionally turned to
 *  the opposite hue, and lifted by a gamma. Static — nothing animates it. */
export function tone(id: string, w: number, h: number, dx: number, dy: number, t: number[]): string {
  /* t[5], when given, is the cell in thousandths of the frame's width
     (default 45, ~32 px on the working frame); a smaller cell keeps a
     colour closer to the one at that very place. */
  const c = Math.max(4, td(w * (t[5] ? td(t[5] * 8, 10) : 36), 800));
  const ox = td(dx * w, 800), oy = td(dy * w, 800);
  /* t[4], when given, scales the result (an amplitude below 1 darkens
     even a pure colour, which no gamma can); absent, the markup is the
     first garden's byte for byte, which PatinaBloom.sol mirrors. */
  const fn = `type="gamma" amplitude="${t[4] ? fxDiv(t[4], 100) : "1"}" exponent="${fxDiv(t[1]!, 100)}" offset="${fxDiv(t[2]!, 100)}"`;
  return `<filter id="${id}" filterUnits="userSpaceOnUse" x="0" y="0" width="${ix(w)}" height="${ix(h)}" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">` +
    `<feFlood x="${ox}" y="${oy}" width="2" height="2" flood-color="#fff" result="d1"/>` +
    `<feComposite in="d1" in2="d1" operator="over" x="0" y="0" width="${c}" height="${c}" result="d2"/><feTile in="d2" result="d3"/>` +
    `<feComposite in="SourceGraphic" in2="d3" operator="in" result="c1"/><feMorphology in="c1" operator="dilate" radius="${td(c, 2)}"/>` +
    `<feGaussianBlur stdDeviation="${td(c, 3)}" edgeMode="duplicate"/>` +
    (t[3] ? `<feColorMatrix type="hueRotate" values="${t[3]}"/>` : "") +
    `<feColorMatrix type="saturate" values="${fxDiv(t[0]!, 100)}"/>` +
    `<feComponentTransfer><feFuncR ${fn}/><feFuncG ${fn}/><feFuncB ${fn}/><feFuncA type="linear" slope="0" intercept="1"/></feComponentTransfer></filter>`;
}

export function gardenMarkup(b: GardenState, w: number, h: number, image = "#srcImg", imageAttr = "", dusk = true): string {
  const W = Math.round(w), H = Math.round(h);
  const vh = td(H * V, W);
  const sleep = b.sleep === undefined || b.sleep < 0 ? 0 : b.sleep > PAUSE ? PAUSE : Math.floor(b.sleep);
  const wind = sleep === 0;
  const days = b.days < 0 ? 0 : Math.floor(b.days);
  const P = plan(b.seed, days, vh, wind);
  const T = P.pale ? PALE : VIVID;
  const S = fxDiv(W, V, 5); // the virtual frame's scale, as a decimal
  const sc = (body: string) => `<g transform="scale(${S})">${body}</g>`;
  const mask = (id: string, body: string) => `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}">${sc(body)}</mask>`;
  // the image under a tone and a mask; the image's own transform stays on
  // the image, so the filter and the mask live in the garden's space
  /* The toned picture sits on a promoted child, so it is rasterised once
     and only its mask moves when the plants sway: a tone filter re-run
     every frame (dilate, blur) is what an animation must never cost. */
  /* The filter goes INSIDE the promoted group, never on it: on the promoted
     element itself Chromium applies it while compositing and re-runs it every
     frame — one swaying stem cost ~26 ms a frame (38 fps), inside it 120. */
  const cut = (t: string, m: string) => `<g mask="url(#${m})"><g style="will-change:transform"><g filter="url(#${t})"><use href="${image}"${imageAttr}/></g></g></g>`;
  /* The same, unpromoted: for parts that never move, painted inside ONE
     promoted group that is rasterised once. A promoted layer is the size of
     the whole frame here (a toned copy of the picture under a mask), so each
     one is ~1 Mpx at 2x; promoting every still part separately, and again
     inside the glow, came to 25 of them and 31 Mpx over an Extreme
     composition, and the page stopped painting (8 Dec). */
  const still = (t: string, m: string) => `<g mask="url(#${m})"><g filter="url(#${t})"><use href="${image}"${imageAttr}/></g></g>`;
  /* The swaying plants' share of one mask: each in a group rotating about
     its foot, eased at both ends of the swing. Asleep, they stand still. */
  const swayIn = (part: (p: Sway) => string) => P.sway.map((p) => {
    const body = part(p);
    if (!body) return "";
    const a = fxDiv(p.amp, 10, 1), c = `${p.bx} ${p.by}`;
    return `<g>${wind ? `<animateTransform attributeName="transform" type="rotate" values="0 ${c};${a} ${c};0 ${c};-${a} ${c};0 ${c}" dur="${p.dur}s" begin="-${p.beg}s" repeatCount="indefinite" calcMode="spline" keyTimes="0;.25;.5;.75;1" keySplines=".4 0 .6 1;.4 0 .6 1;.4 0 .6 1;.4 0 .6 1"/>` : ""}${body}</g>`;
  }).join("");

  /* The opening, played once when the piece is viewed, by plants younger
     than YOUNG days: 0-1.5 s the stem rises from its foot with a closed bud
     on its tip, 1-3.2 s the head unfurls out of the bud (turning 70 degrees
     into place and overshooting a little), and it settles by 3.8 s.
     Neighbours start 0.6 s apart. Every value holds its first keyframe
     until its plant's turn — never begin=, which would show the grown
     plant until then — and freezes on its last, which is the static
     markup, so a viewer without SMIL sees the plant as it stands.
     Transform and opacity only, inside masks. */
  const OPEN = 60; // tenths of a second
  const okt = (d: number, m: number[]) => "0;" + m.map((v) => kt(td((d + v) * 1000, OPEN))).join(";") + ";1";
  const ease = (n: number) => Array(n).fill(".4 0 .6 1").join(";");
  const once = `dur="${OPEN / 10}s" fill="freeze" calcMode="spline"`;
  const opening = (p: Sway) => wind && p.intro >= 0;
  const G = (p: Sway) => fxDiv(p.grow, 100, 2);
  const stemOf = (p: Sway, body: string) => !opening(p) ? body :
    `<g transform="translate(${p.bx} ${p.by})"><g><animateTransform attributeName="transform" type="scale" values="1 0;1 0;1 1;1 1" keyTimes="${okt(p.intro, [0, 15])}" ${once} keySplines="${ease(3)}"/>` +
    `<g transform="translate(${-p.bx} ${-p.by})">${body}</g></g></g>`;
  /* The head rides the stem's tip as it rises: the same keyTimes and
     easing, so a translate of (foot - tip) to nothing tracks the scaled
     stem exactly. */
  const rise = (p: Sway, body: string) => !opening(p) ? body :
    `<g><animateTransform attributeName="transform" type="translate" values="0 ${p.by - p.hy};0 ${p.by - p.hy};0 0;0 0" keyTimes="${okt(p.intro, [0, 15])}" ${once} keySplines="${ease(3)}"/>${body}</g>`;
  const headOf = (p: Sway, body: string) => {
    if (!body) return "";
    const g = G(p), c = `${p.hx} ${p.hy}`, back = `translate(${-p.hx} ${-p.hy})`;
    if (!opening(p)) return p.grow === 100 ? body : `<g transform="translate(${c}) scale(${g}) ${back}">${body}</g>`;
    const over = fxDiv(p.grow * 110, 10000, 2);
    return rise(p, `<g transform="translate(${c})"><g transform="scale(${g})">` +
      `<animateTransform attributeName="transform" type="scale" values="0;0;${over};${g};${g}" keyTimes="${okt(p.intro, [10, 30, 38])}" ${once} keySplines="${ease(4)}"/>` +
      `<animateTransform attributeName="transform" type="rotate" values="-70;-70;0;0" keyTimes="${okt(p.intro, [10, 32])}" additive="sum" ${once} keySplines="${ease(3)}"/>` +
      `<g transform="${back}">${body}</g></g></g>`);
  };
  /* The bud: there only during the opening, gone in the static markup. */
  const budOfP = (p: Sway) => !opening(p) ? "" : rise(p,
    `<g transform="translate(${p.hx} ${p.hy}) scale(${G(p)}) translate(${-p.hx} ${-p.hy})" opacity="0">` +
    `<animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="${okt(p.intro, [3, 8, 14, 24])}" ${once} keySplines="${ease(5)}"/>` +
    `<path d="${p.bud}" stroke-width="26" stroke-opacity=".12"/><path d="${p.bud}" stroke-width="5.5"/></g>`);

  const yl = P.B.map((_, i) => swayIn((p) => p.b === i && (p.line || p.hair)
      ? headOf(p, `<g fill="none" stroke="#fff" stroke-linecap="round">` +
          (p.line ? `<path d="${p.line}" stroke-width="26" stroke-opacity=".12"/><path d="${p.line}" stroke-width="${LINE}"/>` : "") +
          /* Hairs carry no glow copy: they are most of a clock's markup,
             and a second copy of every hair in these masks was what
             pushed a full-size frame past what Chromium would paint. */
          (p.hair ? `<path d="${p.hair}" stroke-width="${HAIR}" stroke-opacity="${HAIR_OP}"/>` : "") + `</g>`) +
        (budOfP(p) && `<g fill="none" stroke="#fff" stroke-linecap="round">${budOfP(p)}</g>`) : "") +
    swayIn((p) => (p.b === i && p.fly ? `<g fill="none" stroke="#fff" stroke-linecap="round">${headOf(p, p.fly)}</g>` : "")));

  /* Ash, not dusk: as the garden takes hold the ruin's colour drains away
     (its light is kept — nothing is darkened), so the colour the piece had
     lives on only in what grows on it. Percent, reached over ASH_DAYS. */
  const ash = days < ASH_DAYS ? td(days * ASH, ASH_DAYS) : ASH;
  const defs =
    tone("gdA", W, H, 17, 17, [td(T[0]! * 85, 100), td(T[1]! * 120, 100), td(T[2]!, 2), T[3]!]) +
    tone("gdC", W, H, 29, 29, [td(T[0]! * 80, 100), td(T[1]! * 140, 100), td(T[2]! * 4, 10), T[3]!]) +
    tone("gdP", W, H, 11, 11, [160, 40, 40, T[3]!]) +
    LINE_TONES.map(([x, y], i) => tone("gdL" + i, W, H, x!, y!, T)).join("") +
    `<filter id="gdGl" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><feGaussianBlur stdDeviation="${fxDiv(W * 24, 8000)}"/></filter>` +
    mask("gdmF", `<path d="${P.B.map((x) => x.fill).join("")}" fill="#fff" fill-opacity="${BODY}"/><path d="${P.B.map((x) => x.core).join("")}" fill="#fff" fill-opacity="${CORE}"/>` +
      `<path d="${P.leafFill}" fill="#fff" fill-opacity=".22"/>`) +
    mask("gdmS", `<path d="${P.stem}" fill="none" stroke="#fff" stroke-width="16" stroke-linecap="round"/><path d="${P.leafLine}" fill="none" stroke="#fff" stroke-width="5"/>` +
      `<path d="${P.leafHair}" fill="none" stroke="#fff" stroke-width="${HAIR}" stroke-opacity=".6"/>` +
      `<path d="${P.grass}" fill="none" stroke="#fff" stroke-width="7" stroke-opacity=".7"/>`) +
    mask("gdmD", `<g fill="#fff">${P.B.map((x) => x.dot).join("")}</g>`) +
    P.B.map((x, i) => mask("gdmL" + i, `<g fill="none" stroke="#fff" stroke-linecap="round"><path d="${x.line}" stroke-width="${LINE}"/>` +
      `<path d="${x.hair}" stroke-width="${HAIR}" stroke-opacity="${HAIR_OP}"/></g>`)).join("") +
    /* The swaying plants have masks of their own, so the static ones never
       change and stay cached. Their glow is a wide faint stroke in the same
       mask rather than the blur: a blur over moving content re-runs every
       frame. */
    mask("gdmYS", swayIn((p) => stemOf(p, `<path d="${p.stem}" fill="none" stroke="#fff" stroke-width="16" stroke-linecap="round"/>`))) +
    mask("gdmYF", swayIn((p) => p.fill && headOf(p, `<path d="${p.fill}" fill="#fff" fill-opacity="${BODY}"/><path d="${p.core}" fill="#fff" fill-opacity="${CORE}"/>`))) +
    mask("gdmYD", `<g fill="#fff">${swayIn((p) => headOf(p, p.dot))}</g>`) +
    /* A tone's swaying heads and its seeds in flight share one mask, so
       one layer: the seeds fly inside their plant's sway, leaving the head
       they were swaying with. */
    P.B.map((_, i) => yl[i] ? mask("gdmYL" + i, yl[i]!) : "").join("");

  const lines = P.B.map((_, i) => still("gdL" + i, "gdmL" + i)).join("");
  const dots = still("gdP", "gdmD");
  /* Everything that never moves is drawn in promoted groups, rasterised once:
     the plants sway and the seeds fly, so without them every static
     mask and the glow's blur were redrawn on every frame (~40 fps on an M1
     Pro at 2x). The glow keeps its screen blend as a composited layer. */
  /* Moving parts keep a promoted toned picture each, so only their mask is
     redrawn when they sway; a tone with nothing swaying gets no layer. */
  const swayCut = (t: string, m: string) => P.sway.length ? cut(t, m) : "";
  const paint =
    /* Still: stems and bodies, then lines and dots — one layer. */
    `<g style="will-change:transform">${still("gdC", "gdmS") + still("gdA", "gdmF")}</g>` +
    `<g style="will-change:transform;mix-blend-mode:screen"><g filter="url(#gdGl)">${lines}${dots}</g></g>` +
    `<g style="will-change:transform">${lines}${dots}</g>` +
    swayCut("gdC", "gdmYS") + swayCut("gdA", "gdmYF") + P.B.map((_, i) => (yl[i] ? cut("gdL" + i, "gdmYL" + i) : "")).join("") + swayCut("gdP", "gdmYD");
  /* The ash sits outside the garden's group: a sleeping garden's group has
     an opacity, is isolated, and a saturation blend inside it would blend
     with nothing. */
  return (dusk && ash ? `<rect width="${W}" height="${H}" fill="#808080" style="mix-blend-mode:saturation" opacity="${fxDiv(ash, 100)}"/>` : "") +
    `<g${sleep > 0 ? ` opacity="${fxDiv(300 - sleep, 300)}"` : ""}><defs>${defs}</defs>${paint}</g>`;
}
