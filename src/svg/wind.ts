/* The wind over the ivy garden. Mirrored on chain by PatinaIvyWind.sol, and the
 * leaves' maps (`leafMaps`) by PatinaIvyLeaves.sol. Integer throughout.
 *
 * The ivy is still pictures, bent. Awake, the plant sits on one promoted
 * layer that is rasterised once, and an animated filter over it displaces
 * that raster: the stems by a smooth noise, and the leaves by the same noise
 * and, each about the end of its own stalk, by a map of the leaves painted
 * beside them. It never stands quite still, and now and then a breeze goes
 * over (27 Dec: "I want to see soft breeze sometimes ... they always have to
 * move slightly"). Until then one travelling noise bent leaves and stems
 * alike, and no leaf moved on its own.
 *
 * It was ~90 tiles of leaves, each a promoted layer on a CSS animation
 * (14-15 Dec). Neighbouring tiles slid across each other as blocks; the
 * stems stood still, so a breeze over 5 px pulled leaves off their stalks;
 * and the tiles were 16-19 Mpx of layers at 2x on top of an Extreme
 * glitch's own ~310, past the browser's tile memory, so whole blocks of
 * leaves and stems went missing and came back (26 Dec: "smoother
 * animation"). An animation per leaf is worse still: 5 frames a second.
 *
 * This is the second animated filter allowed past "never animate a filter"
 * (../CLAUDE.md), on the same terms as Liquid Flow's: its only input is a
 * still, promoted layer, and nothing of the glitch is upstream of it. It is
 * some fourteen full-frame passes and three frames of layer (8 Mpx at 2x):
 * alone, 120 fps on an M1 Pro at 2x with token 12's 900 days of ivy, and an
 * Extreme token runs as fast with it as without.
 */
import { fxDiv } from "./fmt.js";
import { V, sin, td } from "./garden.js";

/** The grid the leaves are grouped on (ivy.ts, the patterns). */
export const WIND_COLS = 8;
export const WIND_ROWS = 6;

const clamp = (j: number, n: number) => (j < 0 ? 0 : j > n - 1 ? n - 1 : j);
/** The cell of a point (x, y) of a frame vw x vh. */
export const windCell = (x: number, y: number, vw: number, vh: number) =>
  clamp(td(x * WIND_COLS, vw), WIND_COLS) * WIND_ROWS + clamp(td(y * WIND_ROWS, vh), WIND_ROWS);

/* ── when it blows ─────────────────────────────────────────────────────────
 *
 * One signal, in thousandths, drives everything, so leaves and branches are
 * in the same air. It repeats after CYCLE hundredths of a second. */
export const CYCLE = 4000;
export const STEP = 25;
/** The stir that never stops: [turns a cycle, thousandths, start degree].
 *  Whole turns, so the loop closes; numbers that share nothing, so it does
 *  not beat like a clock. */
export const STIR = [[9, 300, 0], [14, 200, 70], [23, 80, 200]];
/** The breezes: [starts, peaks, dies] in hundredths of a second, and how
 *  strong in percent. Quick to rise and slow to let go. */
export const BREEZES = [[500, 760, 1350, 65], [1900, 2200, 2950, 100], [3200, 3380, 3800, 40]];
/** What a full breeze does, in thousandths: pushes everything downwind,
 *  and shakes it as it does, [turns a cycle, thousandths]. */
export const PUSH = 520;
export const SHAKE = [[19, 300], [31, 130]];
/** How long the air takes to cross the frame, hundredths of a second: the
 *  right hand side answers this much later. */
export const LAG = 110;

/** Eases 0..1000 at both ends (3t^2 - 2t^3). */
const ease = (t: number) => td(td(t * t, 1000) * (3000 - 2 * t), 1000);
function breeze(t: number): number {
  let g = 0;
  for (const [a, b, c, k] of BREEZES) {
    if (t <= a! || t >= c!) continue;
    g += td((t < b! ? ease(td((t - a!) * 1000, b! - a!)) : ease(td((c! - t) * 1000, c! - b!))) * k!, 100);
  }
  return g;
}
const wave = (turns: number, t: number, from: number) => sin(td(turns * 360 * t, CYCLE) + from);
/** The air at `t`: the stir, and the breeze with its shaking. */
function air(t: number): number {
  t = (t % CYCLE + CYCLE) % CYCLE;
  const g = breeze(t);
  let all = td(g * PUSH, 1000);
  for (const [n, k, from] of STIR) all += td(wave(n!, t, from!) * k!, 1000);
  for (const [n, k] of SHAKE) all += td(td(wave(n!, t, 0) * k!, 1000) * g, 1000);
  return all;
}

/* ── the leaves ────────────────────────────────────────────────────────────
 *
 * Every leaf turns on the end of its own stalk, on its own beat, and still costs
 * nothing of its own: where it goes is PAINTED. Beside the ivy, on the same
 * still raster, lies a map of it in which each leaf is a gradient — no
 * movement at its base, the most at its tip, square to its axis — and the
 * filter displaces the ivy by it. A map cannot be played at a leaf's own
 * time, but its channels can be mixed: across, red follows the air as it is
 * now and blue as it was LAG ago, and a leaf that has cos(p) of one and
 * sin(p) of the other swings somewhere between the two. So p is where the
 * leaf stands across the frame, give or take JITTER, and with a strength of
 * its own no two leaves do quite the same thing, while neighbours do nearly.
 * Green is up and down, for all leaves with the air as it is.
 *
 * It was two maps, one per moment, until 28 Dec: every leaf drawn four times
 * more only to say how it moves. A grown garden then took 4 s to open. */
export const JITTER = 32;
/** The leaf's own strength, percent: least, and the spread above it. */
export const GIVE = 65;
export const GIVE_SPREAD = 71;
/** Colours in the map: LEVELS steps of strength, BEATS of p, each BEAT
 *  degrees, in directions DIR degrees apart; and the tip's reach, units of V,
 *  at the last step of strength. */
export const LEVELS = 5;
export const BEATS = 5;
export const BEAT = 27;
export const DIR = 15;
export const FULL = 700;
/** How far the last step moves a tip when the air stands at 1000, in
 *  thousandths of the frame's width; and how far a map's full black or
 *  white would, which leaves room for the branches. */
export const LEAF_GO = 32;
export const RANGE = 42;
/** Which way a leaf goes is downwind, whichever way it points; one that
 *  points along the wind has little to catch it and goes this much, %. */
export const EDGE_ON = 45;

/** How a leaf goes: the direction, the step of strength and the beat, from
 *  its heading, where it stands across the frame, its tip's reach (units of
 *  V) and two draws. */
export function leafSway(a: number, x: number, reach: number, r1: number, r2: number): { dir: number; lv: number; beat: number } {
  /* Square to the leaf, on the side the wind blows to. */
  let d = (a + 90) % 360;
  if (sin(d + 90) < 0) d = (d + 180) % 360;
  const face = EDGE_ON + td((100 - EDGE_ON) * sin(d + 90), 1000);
  const go = td(td(reach * (GIVE + r1 % GIVE_SPREAD), 100) * face, 100);
  const lv = clamp(td(2 * go * LEVELS + FULL, 2 * FULL), LEVELS + 1);
  /* p runs from 10 - JITTER at the left edge to 80 + JITTER at the right. */
  const beat = clamp(td(td(70 * x, V) + r2 % (2 * JITTER + 1), BEAT), BEATS);
  return { dir: td(d + td(DIR, 2), DIR) % (360 / DIR), lv, beat: lv === 0 ? 0 : beat };
}
/** The colour of its tip. The filter samples from where the map says, so what
 *  is meant to go right is painted as left. */
export function swayColour(dir: number, lv: number, beat: number): string {
  const p = 10 - JITTER + BEAT * beat + td(BEAT, 2), go = 127 * LEAF_GO * lv, full = RANGE * LEVELS;
  const cx = sin(dir * DIR + 90), k = full * 1000000;
  return `rgb(${128 - td(go * cx * sin(p + 90), k)},${128 - td(go * sin(dir * DIR), full * 1000)},${128 - td(go * cx * sin(p), k)})`;
}

export interface LeafMaps { defs: string; body: string }
/** The map, built leaf by leaf in the order the leaves are painted (ivy.ts;
 *  a token's is in ivyGarden.ts). */
export function leafMaps() {
  const used = new Map<string, string>();
  const cells = new Map<number, string>();
  return {
    /** A leaf: its cell, drawing, transform, and what `leafSway` takes; base
     *  and tip are where on its axis the blade begins and ends. */
    add(cell: number, v: number, tf: string, a: number, x: number, reach: number, base: number, tip: number, r1: number, r2: number) {
      const { dir, lv, beat } = leafSway(a, x, reach, r1, r2);
      let f = "#808080";
      if (lv) {
        const id = `ivw${v}_${dir}_${lv}_${beat}`;
        f = `url(#${id})`;
        if (!used.has(id))
          used.set(id, `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${base}" y1="0" x2="${tip}" y2="0"><stop stop-color="#808080"/><stop offset="1" stop-color="${swayColour(dir, lv, beat)}"/></linearGradient>`);
      }
      cells.set(cell, (cells.get(cell) ?? "") + `<use href="#ivb${v}" transform="${tf}" fill="${f}" stroke="${f}"/>`);
    },
    done(): LeafMaps { return { defs: [...used.values()].join(""), body: [...cells.values()].join("") }; },
  };
}

/* ── the branches ──────────────────────────────────────────────────────────
 *
 * Laid into the same map, a smooth noise in each channel: so the plant bends as
 * one, leaves with their stems, each stretch of branch swinging its own way
 * and its neighbour a little after. */
/** Waves of the noise across the frame's width: each some six leaves long,
 *  so a leaf leans as one passes and keeps its shape. A second octave, two
 *  leaves long, stretched and squeezed them (26 Dec: "dont stretch the
 *  leafs"). */
export const WAVES = 3;
/** The noise's strength in the maps, percent; it spans about half its range
 *  to begin with. Up and down moves LIFT percent of across. */
export const BOUGH = 34;
export const LIFT = 60;
/** The last blur, tenths of a pixel at 719 wide, in tenths. */
export const SOFT = 28;
/** And all of it sways together, this far, thousandths of the width: with
 *  the noise alone two branches were as often against each other as not (27
 *  Dec: "dont make them move identically but make them move similar"). */
export const DRAG = 3;

/** Frame pixels the ivy is drawn past the frame's edge: what the strongest
 *  gust can pull in. */
export const windMargin = (w: number): number => td(w * 20, 1000) + 1;
/** The sheets of the raster lie this far apart, one beneath the other: the
 *  stems, on the frame itself; the leaves; and the leaves' map. Leaves
 *  and stems are apart because a leaf swinging across a stem drew the stem
 *  along with it and kinked it. */
export const sheetDrop = (w: number, h: number): number => h + 2 * windMargin(w) + 8;

/** The branches' noise: three fields of one turbulence, across for the air as
 *  it is and as it was, and up and down for the air as it is. */
const boughs = (w: number, seed: number, box: string) =>
  `<feTurbulence type="fractalNoise" baseFrequency="${fxDiv(WAVES, w, 5)}" numOctaves="1" seed="${seed % 997}"${box}/>`;

/** What finishes the map, once, in its raster: the leaves' edges softened,
 *  because where one leaf's map met the next cut sharp the leaf beneath broke
 *  there in a gust; and the branches' noise laid over, so a leaf goes where
 *  its stem goes. */
export function mapFilter(id: string, w: number, h: number, seed: number): string {
  const mg = windMargin(w), g = fxDiv(BOUGH, 100, 2), gl = fxDiv(BOUGH * LIFT, 10000, 3);
  const mx = fxDiv(100 - BOUGH, 200, 3), my = fxDiv(10000 - BOUGH * LIFT, 20000, 3);
  return `<filter id="${id}" filterUnits="userSpaceOnUse" x="${-mg}" y="${-mg}" width="${w + 2 * mg}" height="${h + 2 * mg}" color-interpolation-filters="sRGB">` +
    `<feGaussianBlur stdDeviation="${fxDiv(w * 16, 7190, 2)}" edgeMode="duplicate" result="l"/>` + boughs(w, seed, "") +
    /* Opaque, or the noise's colour arrives premultiplied. */
    `<feColorMatrix type="matrix" values="${g} 0 0 0 ${mx} 0 ${gl} 0 0 ${my} 0 0 ${g} 0 ${mx} 0 0 0 0 1"/>` +
    `<feComposite in2="l" operator="arithmetic" k2="1" k3="1" k4="-.502"/></filter>`;
}

/** The wind. The leaves' map is brought up over the frame, its channels turned
 *  up or down by the air of their moment and added; the leaves are displaced
 *  by the sum, and the stems by the branches' noise alone, mixed the same way.
 *  Everything is displaced once: three displacements in a row did the same,
 *  and as each samples the nearest device pixel the edges came out ragged. */
export function windFilter(id: string, w: number, h: number, seed: number): string {
  const mg = windMargin(w), drop = sheetDrop(w, h);
  const box = ` x="${-mg}" y="${-mg}" width="${w + 2 * mg}" height="${h + 2 * mg}"`;
  const run = (at: string, f: (t: number) => string) => {
    let v = f(0);
    for (let t = STEP; t <= CYCLE; t += STEP) v += `;${f(t)}`;
    return `<animate attributeName="${at}" values="${v}" dur="${fxDiv(CYCLE, 100, 1)}s" begin="0.05s" repeatCount="indefinite"/>`;
  };
  /* The scale follows the breeze, and the map is turned up against it, so
     the small stir has all 256 steps of a colour to move in, not 60. */
  const span = (t: number) => 620 + breeze(t % CYCLE);
  /* The same sum, straight from the noise. */
  const bend = run("values", (t) => {
    const a = air(t), b = air(t - LAG), m = span(t), n = a + b;
    const x = (f: number) => fxDiv(f * BOUGH, 100 * m, 3);
    const mx = fxDiv(100 * RANGE * m - RANGE * n * BOUGH - 100 * DRAG * n, 200 * RANGE * m, 3);
    return `${x(a)} 0 ${x(b)} 0 ${mx} 0 ${fxDiv(a * BOUGH * LIFT, 10000 * m, 3)} 0 0 ${fxDiv(10000 * m - a * BOUGH * LIFT, 20000 * m, 3)} 0 0 0 0 0 0 0 0 0 1`;
  });
  /* Chromium displaces by whole device pixels, so every edge came out
     stepped and the steps crawled as a leaf turned. Leaves and stems are
     each displaced twice, half a device pixel (at 2x) apart, and averaged: steps half the
     size, at a level between — and then everything is blurred by a hair. */
  const scale = (t: number) => 2 * RANGE * w * span(t);
  const scales = run("scale", (t) => fxDiv(scale(t), 1000000, 2));
  const sheet = (n: number, name: string) => `<feOffset in="SourceGraphic" dx="0" dy="${-n * drop}"${box} result="${name}"/>`;
  const still = "0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 0 0 0 0 0 1";
  /* One matrix mixes the two moments and moves the sample its quarter pixel,
     an eighth of a million over the scale: k is the scale over w, halved. */
  const shot = (side: number, name: string) =>
    `<feColorMatrix in="m" type="matrix" values="${still}"${box} result="w${name}">` +
    run("values", (t) => {
      const a = air(t), b = air(t - LAG), m = span(t), k = RANGE * w * m;
      const mx = fxDiv(w * (RANGE * (m - a - b) - DRAG * (a + b)) + side * 125000, 2 * k, 4);
      return `${fxDiv(a, m, 3)} 0 ${fxDiv(b, m, 3)} 0 ${mx} 0 ${fxDiv(a, m, 3)} 0 0 ${fxDiv(RANGE * w * (m - a) + side * 125000, 2 * k, 4)} 0 0 0 0 0 0 0 0 0 1`;
    }) + `</feColorMatrix>` +
    `<feDisplacementMap in="l" in2="w${name}" scale="0" xChannelSelector="R" yChannelSelector="G"${box} result="${name}">${scales}</feDisplacementMap>`;
  /* sRGB, so the middle grey is no movement. Where nothing animates the
     scale is 0 and it is the still picture. */
  return `<filter id="${id}" filterUnits="userSpaceOnUse" x="${-mg}" y="${-mg}" width="${w + 2 * mg}" height="${h + 2 * mg + 2 * drop}" color-interpolation-filters="sRGB">` +
    boughs(w, seed, box) + `<feColorMatrix type="matrix" values="${still}"${box} result="n">${bend}</feColorMatrix>` +
    `<feComposite in2="n" operator="arithmetic" k2="1"${box} result="n2">${run("k4", (t) => fxDiv(250000, scale(t), 4))}</feComposite>` +
    `<feDisplacementMap in="SourceGraphic" in2="n" scale="0" xChannelSelector="R" yChannelSelector="G"${box} result="s1">${scales}</feDisplacementMap>` +
    `<feDisplacementMap in="SourceGraphic" in2="n2" scale="0" xChannelSelector="R" yChannelSelector="G"${box}>${scales}</feDisplacementMap>` +
    `<feComposite in2="s1" operator="arithmetic" k2=".5" k3=".5"${box} result="s"/>` +
    sheet(1, "l") + sheet(2, "m") +
    shot(-1, "p") + shot(1, "q") +
    `<feComposite in2="p" operator="arithmetic" k2=".5" k3=".5"${box}/>` +
    `<feComposite in2="s" operator="over"${box}/>` +
    `<feGaussianBlur stdDeviation="${fxDiv(w * SOFT, 71900, 2)}"${box}/></filter>`;
}

/** The grass: two layers, the tones alternating between them (see
 *  ivyProto.ts), each drifting as one, a different way and at a different
 *  pace, so the strands of one slide a pixel or two across those of the
 *  other — the field shimmers. A strand cannot turn on its own: it lives
 *  in a mask, and a mask that moves repaints every frame (17 frames a
 *  second with all of them turning). A gust running across the meadow,
 *  column by column, was tried on 14 Dec and this preferred. [dx, dy] in
 *  thousandths of the frame's width, period and delay in tenths of a
 *  second. */
const GRASS_MOVES = [[3, 1, 52, 0], [-3, 1, 44, 6]];
export function grassWindStyle(w: number): string {
  let css = `.ivg{will-change:transform}`;
  for (let i = 0; i < GRASS_MOVES.length; i++) {
    const [dx, dy, p, d] = GRASS_MOVES[i]!;
    const x = fxDiv(w * dx!, 1000, 2), y = fxDiv(w * dy!, 1000, 2);
    const nx = fxDiv(w * -dx!, 1000, 2), ny = fxDiv(w * -dy!, 1000, 2);
    css += `@keyframes ivg${i}{25%{transform:translate(${x}px,${y}px)}75%{transform:translate(${nx}px,${ny}px)}}` +
      `.ivg${i}{animation:ivg${i} ${fxDiv(p!, 10, 1)}s ease-in-out ${fxDiv(d!, 10, 1)}s infinite}`;
  }
  return css;
}
