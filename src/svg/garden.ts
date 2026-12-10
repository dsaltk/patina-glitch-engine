/**
 * The garden, second version (8 Dec): seeds on the wind.
 *
 * Chosen from five directions rendered across seven pieces. Three outputs
 * were picked and this is them as one style: the pool's meadow of hairline
 * grass (after Zancan), patin120's fine white branching growth (after Aluan
 * Wang's Polypaths), and patin150's dandelion clocks. The plants sway, and
 * now and then a gust takes a few seeds off a dandelion; they wander up and
 * away, and later grow back on the head to leave again (8 Dec: free-floating
 * spores everywhere read as too many and too random). As a clock ages it
 * also loses seeds for good.
 *
 * Colour is cut from the ORIGINAL artwork, as before (Rule 1: the renderer
 * reads the image, nothing else does). Each line tone is a mosaic of the
 * original — one real pixel per cell, dilated over the cell and softened —
 * so the strokes carry the picture's actual colours, not a blurred grey
 * average. Four tones sample four different pixels of each cell, so
 * neighbouring plants pick up different colours of the same place. The
 * seed picks one of the two looks that were chosen by eye: the piece's
 * colours turned to the opposite hue (the pool), or the same colours lifted
 * to pale light (patin150, patin120).
 *
 * Everything is integer, on its own Lehmer generator and an integer sine
 * table, so Bloom.sol can write the same markup. Geometry is planned in a
 * virtual frame 8000 units wide (tenths of an 800-wide piece) and scaled to
 * the real frame inside the masks, so the garden is the same drawing at any
 * size. Divisions truncate toward zero (`td`), as Solidity's do.
 *
 * Every element is planned whatever the day and takes its draws
 * unconditionally; the day only decides what is SHOWN. So a plant is the
 * same plant on day 200 and day 2000.
 *
 * NOT YET MIRRORED in patina-contracts: Bloom.sol still draws the first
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
const V = 8000;
const PAUSE = 30;

/* sin of 0..90 degrees, thousandths. A literal, not Math.sin, so both sides
   read the same numbers. */
const SIN_Q = [0, 17, 35, 52, 70, 87, 105, 122, 139, 156, 174, 191, 208, 225, 242, 259, 276, 292, 309, 326, 342, 358, 375, 391, 407, 423, 438, 454, 469, 485, 500, 515, 530, 545, 559, 574, 588, 602, 616, 629, 643, 656, 669, 682, 695, 707, 719, 731, 743, 755, 766, 777, 788, 799, 809, 819, 829, 839, 848, 857, 866, 875, 883, 891, 899, 906, 914, 921, 927, 934, 940, 946, 951, 956, 961, 966, 970, 974, 978, 982, 985, 988, 990, 993, 995, 996, 998, 999, 999, 1000, 1000];

function sin(d: number): number {
  const a = ((d % 360) + 360) % 360;
  if (a <= 90) return SIN_Q[a]!;
  if (a <= 180) return SIN_Q[180 - a]!;
  if (a <= 270) return -SIN_Q[a - 180]!;
  return -SIN_Q[360 - a]!;
}
const cos = (d: number): number => sin(d + 90);

/** Division truncating toward zero, as Solidity's `/` does. */
const td = (a: number, b: number): number => Math.trunc(a / b);

/** Integer square root (floor), Babylonian; bounded for the values used. */
function isqrt(n: number): number {
  if (n <= 0) return 0;
  let x = n, y = td(x + 1, 2);
  while (y < x) { x = y; y = td(x + td(n, x), 2); }
  return x;
}

/** The garden's own generator: Lehmer, as Melt / Drip's. */
function lehmer(seed: number): (n: number) => number {
  let s = ((seed % 2147483647) + 2147483647) % 2147483647;
  if (s === 0) s = 1;
  return (n: number) => {
    s = (s * 16807 + 7) % 2147483647;
    return n <= 0 ? 0 : Math.floor((s * n) / 2147483647);
  };
}

/* ── drawing ──────────────────────────────────────────────────────────── */

interface Ink {
  line: string; fill: string; dot: string;
}
const ink = (): Ink => ({ line: "", fill: "", dot: "" });

const pt = (x: number, y: number): string => `${x} ${y}`;

/** A point at (u along, v across) from (ox, oy) facing `ang` degrees. */
function at(ox: number, oy: number, ang: number, u: number, v: number): [number, number] {
  const c = cos(ang), s = sin(ang);
  return [ox + td(u * c - v * s, 1000), oy + td(u * s + v * c, 1000)];
}

const dot = (x: number, y: number, r: number): string => `<circle cx="${x}" cy="${y}" r="${r < 6 ? 6 : r}"/>`;

/** A petal as a bundle of `n` curves fanning from the base to a curled tip,
 *  and a translucent body under them. `curl` in percent. */
function bundle(g: (n: number) => number, out: Ink, ox: number, oy: number, ang: number, len: number, wid: number, curl: number, n: number): void {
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

/** A filament ending in a dot (a stamen). `bend` in percent. */
function filament(out: Ink, ox: number, oy: number, ang: number, len: number, bend: number, r: number): void {
  const c1 = at(ox, oy, ang, td(len * 35, 100), td(bend * len * 25, 10000));
  const c2 = at(ox, oy, ang, td(len * 7, 10), td(bend * len * 45, 10000));
  const b = at(ox, oy, ang, len, td(bend * len * 3, 1000));
  out.line += `M${pt(ox, oy)}C${pt(c1[0], c1[1])} ${pt(c2[0], c2[1])} ${pt(b[0], b[1])}`;
  out.dot += dot(b[0], b[1], r);
}

/** A star lily: six broad recurved bundle petals and six stamens. */
function lily(g: (n: number) => number, out: Ink, x: number, y: number, s: number): void {
  const a0 = g(180);
  for (let k = 0; k < 6; k++) {
    const a = a0 + k * 60 + g(9) - 4;
    bundle(g, out, x, y, a, td(s * (90 + g(15)), 100), td(s * 20, 100), 55 + g(25), 16);
  }
  for (let k = 0; k < 6; k++) filament(out, x, y, a0 + k * 60 + 29, td(s * (70 + g(20)), 100), 50, td(s * 35, 1000));
}

/** One dandelion seed: a filament, a seven-ray parachute, the seed. */
function seedMark(x: number, y: number, ang: number, s: number): Ink {
  const e = at(x, y, ang, s, 0);
  let line = `M${pt(x, y)}L${pt(e[0], e[1])}`;
  for (let j = -3; j <= 3; j++) {
    const f = at(e[0], e[1], ang + j * 15, td(s * 42, 100), 0);
    line += `M${pt(e[0], e[1])}L${pt(f[0], f[1])}`;
  }
  return { line, fill: "", dot: dot(x, y, td(s * 7, 100)) };
}

/** How a clock's seeds take to the air: `pct` percent of them are flyers,
 *  and they leave together in a gust once every `dur` seconds, `beg`
 *  seconds into the cycle. `wind` false (asleep) keeps them on the head. */
interface Fly { pct: number; dur: number; beg: number; wind: boolean; out: string[] }

const kt = (v: number): string => fxDiv(v, 1000, 3);

/** One seed's life on the wind, in thousandths of the gust cycle: on the
 *  head until f0, a wandering flight up and away that fades out, a jump
 *  back while unseen, then it grows again out of the head's centre and
 *  waits for the next gust. Transform and opacity only — it lives in a
 *  mask, over a toned picture that never re-renders. */
function flyer(line: string, cx: number, cy: number, turn: number, f0: number, dx: number, dy: number, wob: number, dur: number, beg: number): string {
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
    `<g transform="translate(${-cx} ${-cy})"><path d="${line}" stroke-width="26" stroke-opacity=".12"/><path d="${line}" stroke-width="5.5"/></g></g></g></g>`;
}

/** A dandelion clock. Every seed takes six draws (whether it has gone for
 *  good, whether it flies, and its flight) whatever happens to it, so a
 *  head is the same head at every age. Seeds under `blown` percent have
 *  left for good; of the rest, the flyers come and go with the gusts. */
function clock(g: (n: number) => number, out: Ink, x: number, y: number, s: number, blown: number, fly: Fly | null): void {
  const n = 60 + td(s * 9, 100);
  for (let k = 0; k < n; k++) {
    const thr = g(100), sel = g(100), f0 = 400 + g(60), dx = 1200 + g(1600), dy = 500 + g(1100), wob = g(300) - 150;
    const a = td(k * 1375, 10) % 360;
    const z = 1000 - td(1000 * (2 * k + 1), 2 * n) * 2;
    const len = td(s * isqrt(1000000 - z * z), 1000);
    if (len < td(s * 15, 100) || thr < blown) continue;
    const b = at(x, y, a, td(len * 82, 100), 0);
    /* The stalk stays on the head; only the seed and its parachute leave —
       a seed carrying the whole stalk flew as a long stick. */
    out.line += `M${pt(x, y)}L${pt(b[0], b[1])}`;
    const seedLine = seedMark(b[0], b[1], a, td(len * 2, 10)).line;
    if (fly && fly.wind && sel < fly.pct) {
      const up = (((-90 - a) % 360) + 540) % 360 - 180; // the shortest turn to parachute-up
      fly.out.push(flyer(seedLine, b[0], b[1], up, f0, td(dx * s, 600), td(dy * s, 600), td(wob * s, 600), fly.dur, fly.beg));
    } else out.line += seedLine;
  }
  out.dot += dot(x, y, td(s * 7, 100));
}

/** A closed bud on the stem's tip, pointing up: a few seed lines bundled
 *  tight. Its own generator, so it adds no draw to the garden. */
function budOf(x: number, y: number, s: number): string {
  const o = ink();
  bundle(lehmer(x * 31 + y), o, x, y + td(s * 12, 100), -90, td(s * 55, 100), td(s * 9, 100), 0, 9);
  return o.line;
}

/* ── the plan ─────────────────────────────────────────────────────────── */

interface Item { day: number; draw: (age: number) => void }

/** A plant on the wind: rotates about its foot (bx, by) by +-amp tenths of
 *  a degree, over dur seconds, starting beg seconds into its cycle. */
interface Sway {
  bx: number; by: number; amp: number; dur: number; beg: number; b: number; stem: string; line: string; fill: string; dot: string; fly: string;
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
 * The arc, by appearance day: the meadow comes up over the first ~400 days
 * (each blade growing to full height over 60), the branching starts at
 * day 40 and reaches a new depth every 70 days, meadow flowers from day 20,
 * the four tall clocks at 120, 250, 400 and 600, each losing seeds for
 * good over 600 days while the rest come and go with the gusts.
 */
function plan(seed: number, days: number, vh: number, wind: boolean) {
  const g = lehmer(seed * 7919 + 17);
  const B = [ink(), ink(), ink(), ink()];
  let stem = "", leafLine = "", leafFill = "", grass = "";
  const items: Item[] = [];
  /* Plants that sway in the wind, each kept apart so its stem, lines, body
     and dots can go into the masks inside one rotating group. */
  const sway: Sway[] = [];
  const pale = g(2) === 1;

  // meadow: hairline blades from the foot of the frame
  const GRASS = 1100;
  for (let k = 0; k < GRASS; k++) {
    const x = g(V), q = g(1000), lq = g(1000);
    const full = 200 + td(q * q * 36, 10000);
    items.push({ day: td(k * 400, GRASS), draw: (age) => {
      const h = td(full * (age < 60 ? age + 1 : 60), 60);
      const l = td(lq * h * 6, 10000) - td(h * 3, 10);
      grass += `M${pt(x, vh + 40)}Q${pt(x + td(l * 3, 10), vh - td(h * 6, 10))} ${pt(x + l, vh - h)}`;
    } });
  }

  // small flowers held in the meadow
  for (let k = 0; k < 22; k++) {
    const x = g(V), y = vh - 600 - td(g(4200) * g(1000), 1000), b = k % 4;
    const isLily = g(2) === 0, s = isLily ? 80 + g(80) : 100 + g(120);
    const flower = ink(), fly: Fly = { pct: 7, dur: 26 + (x % 12), beg: y % 30, wind, out: [] };
    if (isLily) lily(g, flower, x, y, s); else clock(g, flower, x, y, s, 40, fly);
    items.push({ day: 20 + k * 14, draw: (age) => {
      // short stems sway wider than the tall clocks, and a little quicker
      sway.push({ bx: x, by: vh, amp: 16 + (x % 10), dur: 7 + (x % 4), beg: y % 8, b,
        stem: `M${pt(x, vh)}Q${pt(x + 80, td(vh + y, 2))} ${pt(x, y)}`, ...flower, fly: age < YOUNG ? "" : fly.out.join(""),
        hx: x, hy: y, grow: 100, bud: budOf(x, y, s), intro: age < YOUNG ? (k % 3) * 6 : -1 });
    } });
  }

  // branching growth, after Polypaths: three roots, depth 5, iterative so
  // it ports as a bounded loop over an explicit stack
  const roots = [1200 + g(1200), 3800 + g(800), 6000 + g(1200)];
  for (let ri = 0; ri < 3; ri++) {
    const stack: number[][] = [[roots[ri]!, vh, -90 + g(30) - 15, 1700 + g(500), 5]];
    while (stack.length) {
      const [x, y, ang, len, depth] = stack.pop()!;
      const bend = g(52) - 26;
      const e = at(x!, y!, ang!, len!, 0), c = at(x!, y!, ang! + bend, td(len! * 55, 100), 0);
      const hasLeaf = g(100) < 45, lt = 40 + g(30), side = g(2) === 0 ? -1 : 1, la = 40 + g(23), ll = 45 + g(20), lc = g(60) - 30;
      const leaf = ink();
      if (hasLeaf) {
        const u = 100 - lt;
        const lx = td(u * u * x! + 2 * u * lt * c[0] + lt * lt * e[0], 10000), ly = td(u * u * y! + 2 * u * lt * c[1] + lt * lt * e[1], 10000);
        bundle(g, leaf, lx, ly, ang! + side * la, td(len! * ll, 100), td(len! * 5, 100), lc, 5);
      }
      const d = 40 + (5 - depth!) * 70 + ri * 30;
      items.push({ day: d, draw: () => {
        stem += `M${pt(x!, y!)}Q${pt(c[0], c[1])} ${pt(e[0], e[1])}M${pt(x! + 10, y!)}Q${pt(c[0] + 12, c[1])} ${pt(e[0] + 6, e[1])}`;
        leafLine += leaf.line; leafFill += leaf.fill;
      } });
      if (depth === 0 || len! < 140) {
        const q = g(100), tip = ink();
        let b = 3;
        if (q < 18) { clock(g, tip, e[0], e[1], 140 + g(180), 30, null); b = 0; }
        else if (q < 42) lily(g, tip, e[0], e[1], 80 + g(90));
        else tip.dot += dot(e[0], e[1], 8 + g(9));
        items.push({ day: d + 30, draw: () => {
          B[b]!.line += tip.line; B[b]!.fill += tip.fill; B[b]!.dot += tip.dot;
        } });
        continue;
      }
      const forks = g(100) < 60 ? 2 : 1;
      for (let k = 0; k < forks; k++) {
        const turn = forks === 1 ? g(28) - 14 : (k ? 1 : -1) * (17 + g(20));
        stack.push([e[0], e[1], ang! + turn, td(len! * (62 + g(20)), 100), depth! - 1]);
      }
    }
  }

  // the tall clocks, going to seed as they age
  /* Which quarter of the frame each arrives in, shuffled by the seed:
     in arrival order they always took the same quarters, so the first one
     stood top left on every piece. Fisher-Yates, three draws. */
  const slot = [0, 1, 2, 3];
  for (let i = 3; i > 0; i--) { const j = g(i + 1), t = slot[i]!; slot[i] = slot[j]!; slot[j] = t; }
  const HERO_DAY = [120, 250, 400, 600];
  for (let k = 0; k < 4; k++) {
    const x = 500 + slot[k]! * 1900 + g(1200), y = td(vh * 21, 100) + g(td(vh * 36, 100));
    const s0 = 320 + g(300), s = k === 1 ? td(s0 * 125, 100) : s0, l = g(800) - 400, most = 25 + g(35);
    const hseed = g(1 << 30);
    items.push({ day: HERO_DAY[k]!, draw: (age) => {
      const blown = td(most * (age < 600 ? age : 600), 600);
      /* It opens at a little over half its size and fills out over three
         months. The head is drawn at full size and scaled: a smaller `s`
         would change its seed count and re-lay every seed day by day. */
      const grow = 55 + td(45 * (age < 90 ? age : 90), 90);
      const head = ink(), fly: Fly = { pct: age < YOUNG ? 0 : 16, dur: 24 + (x % 14), beg: y % 30, wind, out: [] };
      clock(lehmer(hseed), head, x, y, s, blown, fly);
      /* A slow sway from the foot of the stem: ~1.2-2 degrees over 9-13 s,
         so a tall head travels a little and never whips. */
      sway.push({ bx: x - l, by: vh, amp: 12 + (x % 9), dur: 9 + (y % 5), beg: x % 9, b: k % 2 ? 2 : 1,
        stem: `M${pt(x - l, vh)}Q${pt(x + l, td(vh + y, 2))} ${pt(x, y)}`, line: head.line, fill: "", dot: head.dot, fly: fly.out.join(""),
        hx: x, hy: y, grow, bud: budOf(x, y, s), intro: age < YOUNG ? (k % 3) * 6 : -1 });
    } });
  }

  for (const it of items) if (days >= it.day) it.draw(days - it.day);
  return { B, stem, leafLine, leafFill, grass, pale, sway };
}

/* ── render ───────────────────────────────────────────────────────────── */

/* Where each line tone samples its cell, in 800ths of the width. */
const LINE_TONES = [[5, 5], [23, 9], [13, 27], [30, 17]];

/* [saturate, gamma exponent, offset, hue rotate], x100 except the hue. */
const OPPOSITE = [300, 60, 6, 180];
const PALE = [160, 35, 35, 0];

/** A mosaic tone of the original: one pixel per cell (at dx, dy inside it)
 *  grown over the cell and softened, then saturated, optionally turned to
 *  the opposite hue, and lifted by a gamma. Static — nothing animates it. */
function tone(id: string, w: number, h: number, dx: number, dy: number, t: number[]): string {
  const c = Math.max(4, td(w * 36, 800));
  const ox = td(dx * w, 800), oy = td(dy * w, 800);
  const fn = `type="gamma" amplitude="1" exponent="${fxDiv(t[1]!, 100)}" offset="${fxDiv(t[2]!, 100)}"`;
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
  const T = P.pale ? PALE : OPPOSITE;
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

  const yl = P.B.map((_, i) => swayIn((p) => p.b === i && p.line
      ? headOf(p, `<path d="${p.line}" fill="none" stroke="#fff" stroke-linecap="round" stroke-width="26" stroke-opacity=".12"/><path d="${p.line}" fill="none" stroke="#fff" stroke-width="5.5" stroke-linecap="round"/>`) +
        (budOfP(p) && `<g fill="none" stroke="#fff" stroke-linecap="round">${budOfP(p)}</g>`) : "") +
    swayIn((p) => (p.b === i && p.fly ? `<g fill="none" stroke="#fff" stroke-linecap="round">${headOf(p, p.fly)}</g>` : "")));

  const dark = days < 60 ? td(days * 40, 60) : 40;
  const defs =
    tone("gdA", W, H, 17, 17, [td(T[0]! * 85, 100), td(T[1]! * 120, 100), td(T[2]!, 2), T[3]!]) +
    tone("gdC", W, H, 29, 29, [td(T[0]! * 80, 100), td(T[1]! * 140, 100), td(T[2]! * 4, 10), T[3]!]) +
    tone("gdP", W, H, 11, 11, [160, 40, 40, T[3]!]) +
    LINE_TONES.map(([x, y], i) => tone("gdL" + i, W, H, x!, y!, T)).join("") +
    `<filter id="gdGl" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><feGaussianBlur stdDeviation="${fxDiv(W * 24, 8000)}"/></filter>` +
    `<radialGradient id="gdVg" cx=".5" cy=".55" r=".75"><stop offset=".3" stop-color="#05020a" stop-opacity="0"/><stop offset="1" stop-color="#05020a" stop-opacity="${fxDiv(dark * 55, 4000)}"/></radialGradient>` +
    mask("gdmF", `<path d="${P.B.map((x) => x.fill).join("")}" fill="#fff" fill-opacity=".2"/><path d="${P.leafFill}" fill="#fff" fill-opacity=".18"/>`) +
    mask("gdmS", `<path d="${P.stem}" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round"/><path d="${P.leafLine}" fill="none" stroke="#fff" stroke-width="5"/>` +
      `<path d="${P.grass}" fill="none" stroke="#fff" stroke-width="4" stroke-opacity=".55"/>`) +
    mask("gdmD", `<g fill="#fff">${P.B.map((x) => x.dot).join("")}</g>`) +
    P.B.map((x, i) => mask("gdmL" + i, `<path d="${x.line}" fill="none" stroke="#fff" stroke-width="5.5" stroke-linecap="round"/>`)).join("") +
    /* The swaying plants have masks of their own, so the static ones never
       change and stay cached. Their glow is a wide faint stroke in the same
       mask rather than the blur: a blur over moving content re-runs every
       frame. */
    mask("gdmYS", swayIn((p) => stemOf(p, `<path d="${p.stem}" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round"/>`))) +
    mask("gdmYF", swayIn((p) => p.fill && headOf(p, `<path d="${p.fill}" fill="#fff" fill-opacity=".2"/>`))) +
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
    (dusk && dark ? `<rect width="${W}" height="${H}" fill="#06030c" opacity="${fxDiv(dark, 100)}"/><rect width="${W}" height="${H}" fill="url(#gdVg)"/>` : "") +
    /* Still: stems and bodies, then lines and dots — one layer. */
    `<g style="will-change:transform">${still("gdC", "gdmS") + still("gdA", "gdmF")}</g>` +
    `<g style="will-change:transform;mix-blend-mode:screen"><g filter="url(#gdGl)">${lines}${dots}</g></g>` +
    `<g style="will-change:transform">${lines}${dots}</g>` +
    swayCut("gdC", "gdmYS") + swayCut("gdA", "gdmYF") + P.B.map((_, i) => (yl[i] ? cut("gdL" + i, "gdmYL" + i) : "")).join("") + swayCut("gdP", "gdmYD");
  return `<g${sleep > 0 ? ` opacity="${fxDiv(300 - sleep, 300)}"` : ""}><defs>${defs}</defs>${paint}</g>`;
}
