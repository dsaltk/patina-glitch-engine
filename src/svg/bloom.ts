/* Bloom: the ending after the ending.
 *
 * Past the last severity band a token has no further category to fall into;
 * its values climb to the far end of Extreme over fifty more transfers and
 * hold there. Bloom
 * is the coda. Its owner may switch it on once (Patina.enableBloom), and from
 * then on small flowers grow over the ruined picture, one more every few days
 * the token is left alone. A transfer does not undo them; it puts the garden
 * to sleep for thirty days, after which it picks up exactly where it stopped.
 *
 * What this module sees is only the result of that bookkeeping: a whole
 * number of bloom days, and how many days it still has to sleep. The
 * contract owns the clock (block.timestamp, banked seconds, the pause), so
 * nothing here reads time and the same (seed, days) always draws the same
 * garden.
 *
 * Mirrored in patina-contracts/src/Bloom.sol, byte for byte; the defs, the
 * palette and the type weights reach it through Tables.sol, generated from the
 * constants below. Integer arithmetic only, one fixed loop.
 *
 * It must stay SUBTLE. The artwork is maximal and this is the quiet touch on
 * top of it: a few buds on day 0, ~50 small flowers after a month (2% of
 * the frame), ~110 by day 90 (7%), and it takes over a thousand days before
 * the garden has climbed over half the frame. The curve lives in
 * `bloomDay` and `bloomPct`; scripts/bloom-sheet.mjs prints the coverage and
 * renders the arc, and is how those numbers were chosen.
 */

import { mulberry32, transferSeed, rr, index, roll } from "../core/rng.js";
import { fx, ix, escAttr } from "./fmt.js";
import { ivyMarkup } from "./ivy.js";

export interface BloomState {
  /** The token seed (tokenSeed(id)), NOT the transfer seed: the garden
   *  belongs to the piece and must survive the transfers that move the
   *  glitch beneath it. */
  readonly seed: number;
  /** Whole days the garden has been growing, pauses excluded. */
  readonly days: number;
  /** Days left asleep after a transfer: BLOOM_PAUSE_DAYS the moment it
   *  changes hands, counting down to 0 (or absent), awake. See `sleepLook`. */
  readonly sleep?: number;
}

/* ── dusk: the garden standing out from a loud frame ──────────────────────
 *
 * Over an Extreme frame that is already all hot pink and cyan, petals cut
 * from the same palette disappear. So once the garden arrives, the ruin
 * quietens around it: dusk falls on the glitch — a little over half its
 * colour drained and a third of its light — while the flowers keep all of
 * theirs, and a soft dark aura round every flower gives each one a small
 * clearing of its own.
 *
 * Chosen by eye from six candidates rendered side by side on the loudest
 * tokens. A light glow round each flower read as die-cut stickers; a strong
 * dark aura alone read as burn marks; darkening alone (veil) worked but kept
 * the frame competing; draining almost all colour (hush) was the most
 * legible but took the Extreme glitch furthest from itself. Dusk with a soft
 * aura keeps the ruin recognisably itself and the garden the brightest thing
 * in it.
 *
 * Dusk fades in over the first BLOOM_SETTLE_DAYS of bloom, so switching it
 * on does not change the picture overnight. */
export const BLOOM_SETTLE_DAYS = 60;
/** Percent of the frame's saturation drained, and of its light, once settled. */
export const BLOOM_DUSK_DRAIN = 55;
export const BLOOM_DUSK_DARK = 32;

/** The dusk on a garden `days` old, as percentages of the frame's colour
 *  drained and light taken. */
export function bloomDusk(days: number): { drain: number; dark: number } {
  const settle = days >= BLOOM_SETTLE_DAYS ? BLOOM_SETTLE_DAYS : days < 0 ? 0 : days;
  return {
    drain: Math.floor((BLOOM_DUSK_DRAIN * settle) / BLOOM_SETTLE_DAYS),
    dark: Math.floor((BLOOM_DUSK_DARK * settle) / BLOOM_SETTLE_DAYS),
  };
}

/** The dusk as SVG: two full-frame rects to lay over everything beneath the
 *  garden. Empty on day 0. */
export function duskMarkup(days: number, w: number, h: number): string {
  const { drain, dark } = bloomDusk(days);
  if (drain === 0 && dark === 0) return "";
  return `<rect width="${ix(w)}" height="${ix(h)}" fill="#808080" style="mix-blend-mode:saturation" opacity="${fx(drain / 100, 2)}"/>` +
    `<rect width="${ix(w)}" height="${ix(h)}" fill="#07040b" opacity="${fx(dark / 100, 2)}"/>`;
}

/** Most flowers a garden ever holds. The last slot opens on day 1,253;
 *  after that the garden only thickens, through each flower's own growth. */
export const BLOOM_SLOTS = 600;

/** The slot where the garden stops slowing down and starts self-seeding:
 *  slot 472 opens on day 999, and from then on one opens every
 *  BLOOM_LATE_STEP days. */
export const BLOOM_TURN = 472;
export const BLOOM_TURN_DAY = 999;
export const BLOOM_LATE_STEP = 2;

/** Growth after opening, in two phases. First a quick spread: one more
 *  full size every BLOOM_SPREAD days, up to BLOOM_EARLY_MAX percent (reached
 *  a month after opening). Then a slow one: one percent every
 *  BLOOM_LATE_SPREAD days, up to BLOOM_MAX_PCT (after ~6 years).
 *
 *  The split is what lets the first months fill in visibly week by week —
 *  2% of the frame at day 30, 5% at 60, 7% at 90 — while the takeover still
 *  waits: 40% at day 1,000, half the frame only after it. One fast phase
 *  ran away in the first year; one capped phase levelled off around 40% and
 *  never took over. */
export const BLOOM_SPREAD = 50;
export const BLOOM_EARLY_MAX = 160;
export const BLOOM_LATE_SPREAD = 10;
export const BLOOM_MAX_PCT = 400;

/** How far back a sprout may look for its parent, in flowers. */
export const BLOOM_REACH = 24;

/** Days a new flower takes to open from a bud to its full size. Two weeks:
 *  at three, a garden's first month was mostly half-open buds. */
export const BLOOM_OPEN_DAYS = 14;

/** Days a transfer puts the garden to sleep for. Owned by the contract;
 *  exported so the apps can say it without restating it. */
export const BLOOM_PAUSE_DAYS = 30;

/** Seed salt: the garden's stream must not be the glitch stream at any
 *  transfer count, so it is folded in before transferSeed avalanches. */
export const BLOOM_SALT = 0x9e37b100;

/** Out of BLOOM_TYPES' 16 entries a quarter are leaves, which give the
 *  flowers ground to stand on; repeats are weights. */
export const BLOOM_TYPES: readonly number[] = [0, 0, 1, 1, 2, 2, 3, 4, 4, 5, 6, 6, 7, 7, 7, 7];

/** Which tone of the original a flower's petals take, by draw; repeats are
 *  weights. 0 pale, 1 bloom, 2 vivid — see BLOOM_TONE_FILTERS. Mostly the
 *  softer two: against an Extreme frame a garden of loud colour reads as one
 *  more glitch layer rather than as something growing. */
export const BLOOM_TONES: readonly number[] = [0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2];

/* ── colour: the original, grown back ─────────────────────────────────────
 *
 * The flowers carry no colours of their own. Every petal is cut out of the
 * ORIGINAL artwork — #srcImg, untouched by any transfer — so what the decay
 * destroyed is what grows back over it: a flower over a red coat is red, one
 * over the blue floor is blue, and each of the 400 gardens is in its own
 * picture's palette.
 *
 * The renderer does the reading, which is what keeps this inside rule 1: no
 * pixel is looked at by this code or by the contract. The original is drawn
 * through a heavy blur, so a petal takes the colour of its neighbourhood
 * rather than a fragment of the drawing, then lifted to a floor so a flower
 * over a black shadow is still a flower. Four tones of that one sample:
 *
 *   0 pale   pastel, mostly light        petals
 *   1 bloom  the colour, gently lifted    petals
 *   2 vivid  saturated, nearly as is      petals
 *   3 shade  a deep version               centres, stems, leaves
 *
 * Each tone is one filtered copy of the original, shown through a mask of
 * the flowers that take it. Masks rather than fills because a fill would be
 * transformed with each flower — a pattern lives in the user space of the
 * element painting it, and every flower is translated, rotated and scaled —
 * whereas mask content shares the image's frame, so every flower samples
 * the picture exactly where it stands. */

/** Blur radius as permille of the width: ~11 units on the 360-wide frame.
 *  Wide enough that a flower over a black shadow picks up the colour around
 *  the shadow instead of greying out (at 6 the darker pieces grew dead grey
 *  gardens), narrow enough that flowers over different parts of the picture
 *  still differ. */
export const BLOOM_BLUR = 30;

/** Per tone: saturate amount (x100), then a linear lift per channel as
 *  slope and intercept (x100). out = c * slope + intercept. */
export const BLOOM_TONE_FILTERS: readonly (readonly [number, number, number])[] = [
  [150, 40, 58],
  [190, 70, 26],
  [250, 105, 10],
  [200, 60, 14],
];
export const BLOOM_SHADE = 3;

/* The eight flowers, drawn once at radius ~10 around the origin and instanced
 * per flower with translate/rotate/scale. Two paint channels, both inherited:
 * petals fill with currentColor (`color`), and centres, stems and leaves have
 * no fill at all so they take `fill`. That is what lets one list of flowers
 * be stamped into every mask: white petals and black centres for a petal
 * tone, the reverse for the shade, and neither for the ink outline.
 *
 *   fl0 daisy · fl1 blossom · fl2 forget-me-not · fl3 poppy · fl4 star
 *   fl5 tulip (side view, standing on the origin) · fl6 baby's breath · fl7 leaves
 *
 * A shared petal is defined in place inside its flower and repeated with
 * <use>, which is how eight daisy petals cost one ellipse. */
const rot = (id: string, step: number, n: number): string => {
  let s = "";
  for (let k = 1; k < n; k++) s += `<use href="#${id}" transform="rotate(${k * step})"/>`;
  return s;
};

export const BLOOM_DEFS =
  `<g id="fl0"><g fill="currentColor"><ellipse id="flp" cy="-5.6" rx="1.8" ry="4"/>${rot("flp", 45, 8)}</g><circle r="2.5"/></g>` +
  `<g id="fl1"><g fill="currentColor"><path id="flq" d="M0-.5C-4.4-2.8-5.2-7.8-2.1-9.6L0-8.2 2.1-9.6C5.2-7.8 4.4-2.8 0-.5Z"/>${rot("flq", 72, 5)}</g><circle r="1.8"/></g>` +
  `<g id="fl2"><g fill="currentColor"><circle id="flr" cy="-4.3" r="3.3"/>${rot("flr", 72, 5)}</g><circle r="2"/></g>` +
  `<g id="fl3"><g fill="currentColor"><circle id="fls" cy="-3.4" r="4.6"/>${rot("fls", 90, 4)}</g><circle r="2.2"/></g>` +
  `<g id="fl4"><g fill="currentColor"><path id="flt" d="M0-1.2L-2.3-5.2 0-10 2.3-5.2Z"/>${rot("flt", 60, 6)}</g><circle r="1.5"/></g>` +
  `<g id="fl5"><path d="M-.55 9.5V0H.55V9.5Z"/><path d="M0 9C-1.5 6-3.8 5.4-5 5.6-3.4 7.4-2 8.6 0 9Z"/>` +
  `<path fill="currentColor" d="M-3.8-7.6Q-4.6 1 0 1.6 4.6 1 3.8-7.6L1.9-4.6 0-8.6-1.9-4.6Z"/></g>` +
  `<g id="fl6" fill="currentColor"><circle cx="-3.8" cy="-3.4" r="2"/><circle cx="2.8" cy="-4.6" r="1.8"/><circle cx="4.6" cy="1.4" r="2"/>` +
  `<circle cx="-.6" cy="1" r="2.2"/><circle cx="-4.8" cy="3.2" r="1.6"/><circle cx="1.6" cy="5.4" r="1.7"/><circle cx="-1" cy="-7.2" r="1.5"/></g>` +
  `<g id="fl7"><path id="flu" d="M0 0C-2.6-2.6-2.6-7.4 0-10 2.6-7.4 2.6-2.6 0 0Z"/>` +
  `<use href="#flu" transform="rotate(-55)" opacity=".8"/><use href="#flu" transform="rotate(50)" opacity=".9"/></g>` +
  /* The two stages before a flower is itself, shared by every type — buds
     look alike in nature too, and a bud is a few pixels across. Both lean,
     like the tulip. Stem and sepals take `fill` (the shade), the body takes
     `color` (the petal tone).
       flb  bud: a closed teardrop cupped by two sepals on a stem stub
       flo  opening: three petals fanning out of the same sepals
     Both are drawn 2.6 units up (the translate) so that the point where the
     petals meet the stem sits on the origin — which is where the flower's
     own centre is. Standing on the origin instead, the flower opened below
     the cup it came out of, and the two never read as one thing. */
  `<g id="flb"><g transform="translate(0 -2.6)"><path id="flst" d="M-.5 9.5V3.5H.5V9.5Z"/><path fill="currentColor" d="M0-7C-3.2-4.2-3.6 1-1.6 3.6H1.6C3.6 1 3.2-4.2 0-7Z"/>` +
  `<path id="flse" d="M0 4.6C-2.6 3.7-3.8.9-3.4-1.6-2 .6-1 2 0 2.4 1 2 2 .6 3.4-1.6 3.8.9 2.6 3.7 0 4.6Z"/></g></g>` +
  `<g id="flo"><g transform="translate(0 -2.6)"><use href="#flst"/><g fill="currentColor"><path id="flv" d="M0 2.6C-2.6-.4-3-6 0-9 3-6 2.6-.4 0 2.6Z"/>` +
  `<use href="#flv" transform="rotate(-38 0 2.6)"/><use href="#flv" transform="rotate(38 0 2.6)"/></g><use href="#flse"/></g></g>`;

/** flof: the cup as it opens out of the bud. The side petals start folded
 *  against the middle one and fan out to the cup's angle; their resting
 *  transform IS that angle, so a still render shows the open cup. Emitted
 *  only for an awake garden, like the wind, so a sleeping one carries no
 *  animation at all. */
/* ── the opening, as it plays when the piece is looked at ──────────────────
 *
 * Every young flower plays the same timeline from the same moment, and it
 * always runs forward from a bud:
 *
 *   0    - 1.2 s   a bud grows in
 *   1.2  - 2.6 s   the bud opens into a cup: its shell fades as the side
 *                  petals fan out                     (a cup stops here)
 *   2.6  - 4.4 s   the cup opens into the flower      (a new flower ends here):
 *                  its side petals keep fanning until they lie nearly flat
 *                  and it swells a little as it fades, while the flower
 *                  comes out of its centre at 40% size and turns 50 degrees
 *                  into place — one motion, not a cup swapped for a flower
 *
 * Each stage stops at the step its age has reached, so a bud only grows in,
 * a cup grows and opens, and a flower in its first days open does all three.
 *
 * It used to give each stage its own clip — a cup appeared already open and
 * fanned again, a new flower started from a cup, and each STAGE was delayed
 * separately — so neighbours replayed the same move out of step and nothing
 * started from a bud. Now one timeline is shared, and each flower plays it
 * whole, shifted by its own delay (see BLOOM_STAGGER). */
/** The opening's keyframes, in tenths of a second from the flower's start. */
const T_BUD = 12;
const T_CUP = 26;
const T_ALL = 44;
const T_CUP_IN = 20;

/** Flowers start their opening up to 2.4 s apart, in BLOOM_STAGGER steps of
 *  0.8 s, so neighbours open a beat after one another instead of all at
 *  once. The delay shifts a flower's WHOLE timeline — bud, cup and flower
 *  together — and until it comes the flower holds its starting state (an
 *  empty patch where its bud will be), so the order is always kept and the
 *  finished flower never shows early. Four steps because the fanning cups
 *  are shared drawings: one copy of each per step (flof0-3, flog0-3). */
export const BLOOM_STAGGER = 4;
const STAGGER_STEP = 8;
const delayOf = (f: Flower): number => (f.i % BLOOM_STAGGER) * STAGGER_STEP;

const LINEAR = "0 0 1 1";
const EASE_OUT = ".2 .7 .3 1";
const FAN_OUT = ".3 0 .2 1";

/** One animation from keyframes `[tenths, value]` (the first at 0), shifted
 *  by `delay` tenths and holding its first value until then. keyTimes are
 *  integer permille, so the contract can write the same string. */
function anim(
  tag: "opacity" | "scale" | "rotate",
  keys: readonly (readonly [number, string])[],
  delay: number,
  splines?: readonly string[],
  additive = false,
): string {
  const ks = delay > 0 ? [[0, keys[0]![1]] as const, ...keys.map(([t, v]) => [t + delay, v] as const)] : keys;
  const sp = splines && (delay > 0 ? [LINEAR, ...splines] : splines);
  const dur = ks[ks.length - 1]![0];
  const times = ks.map(([t]) => (t === dur ? "1" : fx(Math.floor((t * 1000) / dur) / 1000, 3))).join(";");
  const head = tag === "opacity"
    ? `<animate attributeName="opacity"`
    : `<animateTransform attributeName="transform" type="${tag}"`;
  return `${head} values="${ks.map(([, v]) => v).join(";")}" keyTimes="${times}" dur="${fx(dur / 10, 1)}s" fill="freeze"` +
    (sp ? ` calcMode="spline" keySplines="${sp.join(";")}"` : "") + (additive ? ` additive="sum"` : "") + `/>`;
}

/** A cup's side petal fanning out: `to` degrees by the end of the cup step,
 *  then (for a flower on its way) on to `flat`. */
const fan = (to: number, delay: number, flat?: number): string => {
  const p = (a: number): string => `${a} 0 2.6`;
  return `<use href="#flv" transform="rotate(${p(flat ?? to)})">` +
    (flat === undefined
      ? anim("rotate", [[0, p(0)], [T_BUD, p(0)], [T_CUP, p(to)]], delay, [LINEAR, FAN_OUT])
      : anim("rotate", [[0, p(0)], [T_BUD, p(0)], [T_CUP, p(to)], [T_ALL, p(flat)]], delay, [LINEAR, FAN_OUT, ".3 0 .4 1"])) +
    `</use>`;
};

/* flof{n}: a cup opening out of its bud, and stopping there.
   flog{n}: a cup that goes on opening — its side petals fan on until they lie
   nearly flat, as the flower comes out of it. One of each per stagger step. */
function cupOpening(): string {
  let d = "";
  for (let n = 0; n < BLOOM_STAGGER; n++) {
    const del = n * STAGGER_STEP;
    d += `<g id="flof${n}"><g transform="translate(0 -2.6)"><use href="#flst"/><g fill="currentColor"><use href="#flv"/>${fan(-38, del)}${fan(38, del)}</g><use href="#flse"/></g></g>` +
      `<g id="flog${n}"><g transform="translate(0 -2.6)"><use href="#flst"/><g fill="currentColor"><use href="#flv"/>${fan(-38, del, -100)}${fan(38, del, 100)}</g><use href="#flse"/></g></g>`;
  }
  return d;
}

/** Width of the gap cut round every shape, in drawing units (it scales with
 *  the flower). */
const INK = ".5";
const INK_COLOUR = "#170d19";
const AURA_COLOUR = "#06030a";
/** Aura blur as permille of the width. */
const AURA_BLUR = 20;

/** Type 5 is a side view: it stands up, so it only leans. */
const TULIP = 5;
/** Type 7 sits under everything else. */
const LEAVES = 7;

/** The day slot `i` opens on. Quadratic: two or three flowers a day at the
 *  start, easing to one every 3.8 days by day 1,000, where the late linear
 *  stretch takes over. Together with `bloomPct` this is tuned to the share
 *  of the frame covered — 2% / 5% / 7% / 9% / 17% at days 30 / 60 / 90 /
 *  120 / 300 — so change both together and measure with
 *  scripts/bloom-sheet.mjs.
 *
 *  Four earlier curves were too slow, each by the owner's eye: nine barely
 *  visible buds on day 30; a garden that slowed so days 300-450 looked alike;
 *  then 1-5-10% at days 30-120-300, which still read as slow week to week.
 *  The frame must still take years to be taken over.
 *
 *  All operands are non-negative, so floor and Solidity's `/` agree. */
export function bloomDay(i: number): number {
  if (i <= BLOOM_TURN) return Math.floor((i * 4180 + i * i * 36) / 10000);
  return BLOOM_TURN_DAY + (i - BLOOM_TURN) * BLOOM_LATE_STEP;
}

/** How many slots have opened by `days`. */
export function bloomCount(days: number): number {
  let n = 0;
  while (n < BLOOM_SLOTS && bloomDay(n) <= days) n++;
  return n;
}

/** A flower's size as a percentage of its own full size, by age in days.
 *  A bud at 45% (30% was a speck nobody could find in the first month),
 *  open at 100% after BLOOM_OPEN_DAYS, then a slow spread of
 *  one more full size every 700 days up to three — the old flowers become
 *  shrubs, which is what lets the garden finally cover the frame. */
export function bloomPct(age: number): number {
  if (age < BLOOM_OPEN_DAYS) return 45 + Math.floor((age * 55) / BLOOM_OPEN_DAYS);
  const p = 100 + Math.floor(((age - BLOOM_OPEN_DAYS) * 100) / BLOOM_SPREAD);
  if (p <= BLOOM_EARLY_MAX) return p;
  /* The age the early phase ends at; past it, the slow phase. Both
     subtractions are non-negative here, so floor and Solidity's / agree. */
  const ripe = BLOOM_OPEN_DAYS + Math.floor(((BLOOM_EARLY_MAX - 100) * BLOOM_SPREAD) / 100);
  const q = BLOOM_EARLY_MAX + Math.floor((age - ripe) / BLOOM_LATE_SPREAD);
  return q > BLOOM_MAX_PCT ? BLOOM_MAX_PCT : q;
}

/** One flower, as a plan: everything decided, nothing formatted. */
export interface Flower {
  readonly i: number;
  readonly x: number;
  readonly y: number;
  readonly type: number;
  /** Petal tone, 0-2 (BLOOM_TONES). Leaves ignore it: they are all shade. */
  readonly tone: number;
  /** Degrees, 0-359 (a tulip leans 340-380, i.e. ±20). */
  readonly rot: number;
  /** Instance scale x100 against the radius-10 drawing. */
  readonly scale: number;
  /** Days since it opened. */
  readonly age: number;
}

/**
 * Where every flower is, for a garden `days` old on a `w` x `h` artwork.
 *
 * Every slot takes exactly eleven draws whatever it ends up being, and the
 * loop only ever STOPS earlier for a younger garden — so flower 40 is the
 * same flower on day 200 and on day 2,000, and the garden grows rather than
 * re-rolling. Do not make a draw conditional.
 *
 * Placement: each flower is either a new colony (16%, and always the first)
 * or a sprout beside one of the last BLOOM_REACH flowers. Colonies favour the bottom of the
 * frame (the larger of two uniform draws), and sprouts drift upward (dy in
 * [-d, d/2]), so the garden starts along the ground and climbs.
 */
export function planBloom(seed: number, days: number, w: number, h: number): Flower[] {
  const rng = mulberry32(transferSeed((seed ^ BLOOM_SALT) >>> 0, 0));
  const n = bloomCount(days < 0 ? 0 : days);
  /* Sprout reach, ~14 units on the 360-wide frame the art was tuned at. */
  const d = Math.floor((w * 40) / 1000);
  const up = Math.floor(d / 2);

  const out: Flower[] = [];
  for (let i = 0; i < n; i++) {
    const colony = roll(rng, 16);
    const cx = rr(rng, 0, w);
    const cy1 = rr(rng, 0, h);
    const cy2 = rr(rng, 0, h);
    /* One of the most recent BLOOM_REACH flowers, not any earlier one: picked
       uniformly from all of them, the first few were chosen hundreds of times
       and every colony's origin piled up dozens deep. From the recent ones
       a colony creeps outward like a runner. Still exactly one draw. */
    const back = index(rng, i < BLOOM_REACH ? (i > 0 ? i : 1) : BLOOM_REACH);
    const parent = i > 0 ? i - 1 - back : 0;
    const dx = rr(rng, -d, d);
    const dy = rr(rng, -d, up);
    const type = BLOOM_TYPES[index(rng, BLOOM_TYPES.length)]!;
    const tone = BLOOM_TONES[index(rng, BLOOM_TONES.length)]!;
    const r = rr(rng, 0, 359);
    /* Full radius, permille of the width: 4.7-10 units on the 360 frame.
       It was 11-24, which was delicate to the point of invisible early on. */
    const size = rr(rng, 13, 28);

    let x: number;
    let y: number;
    if (i === 0 || colony) {
      x = cx;
      y = cy1 > cy2 ? cy1 : cy2;
    } else {
      const p = out[parent]!;
      x = p.x + dx;
      y = p.y + dy;
      x = x < 0 ? 0 : x > w ? w : x;
      y = y < 0 ? 0 : y > h ? h : y;
    }

    const age = days - bloomDay(i);
    out.push({
      i, x, y, type, tone,
      rot: type === TULIP ? 340 + (r % 41) : r,
      /* w * size / 1000 is the full radius in units; the drawing's radius is
         10, and the scale is carried x100. Positive throughout. */
      scale: Math.floor((w * size * bloomPct(age)) / 10000),
      age,
    });
  }
  return out;
}

/* ── sleep ────────────────────────────────────────────────────────────────
 *
 * A transfer does not switch the garden off, it sends it into winter. On the
 * day it changes hands every flower folds in to 70% of itself, the colour
 * drains towards a cold dusk, and nothing moves. Then it wakes a little each
 * day of the thirty: colour and openness come back linearly with the days
 * left, and when the count reaches 0 the young flowers start unfolding again.
 * So a still image of a sleeping piece says both THAT it sleeps and how long
 * ago it was sold.
 *
 * All of it is integer arithmetic on `s`, the days left (0-30). */

/** Folding: percent of its own size a flower keeps, 100 awake, 70 just sold. */
const sleepFold = (s: number): number => 100 - s;

/* ── a flower's life ───────────────────────────────────────────────────────
 *
 * A new flower is not a small open flower. For its first BLOOM_BUD_DAYS it is
 * a closed bud; until BLOOM_CUP_DAYS, three petals opening out of it; then it
 * is itself — daisy, poppy, star — and for the rest of its first two weeks
 * it unfurls whenever the piece is looked at: the cup fades as the flower
 * spreads open over three seconds. All of it is chosen by age alone, so no
 * new draw is taken and the garden's layout is unchanged.
 *
 * Only those young stages move, which keeps the motion to the newest dozen
 * or so flowers; a sleeping garden moves not at all and stays at whatever
 * stage the transfer found it. Leaves have no buds. Every animation starts
 * from what a viewer without SMIL shows anyway, so a still render is a fair
 * picture of the stage rather than an empty spot. */
export const BLOOM_BUD_DAYS = 5;
export const BLOOM_CUP_DAYS = 10;

/** A stage, as the bloom-sheet and tests see it. */
export function bloomStage(f: Flower): "bud" | "cup" | "open" {
  if (f.type === LEAVES) return "open";
  return f.age < BLOOM_BUD_DAYS ? "bud" : f.age < BLOOM_CUP_DAYS ? "cup" : "open";
}

/** One flower's markup, without any paint: colour and fill come from
 *  wherever the flower list is instanced. */
function flowerEl(f: Flower, sleep: number): string {
  const sc = Math.floor((f.scale * sleepFold(sleep)) / 100);
  const s = fx(sc / 100, 2);
  const at = `translate(${ix(f.x)} ${ix(f.y)})`;
  /* Buds and cups stand up and lean; a tulip already does. Kept positive:
     340-380 degrees is a lean of up to 20 either way. */
  const lean = ix(340 + (f.rot % 41));
  const live = sleep === 0;
  const stage = bloomStage(f);
  const sway = `<animateTransform attributeName="transform" type="rotate" values="-5;5;-5" dur="${4 + (f.i % 4)}s" repeatCount="indefinite" additive="sum"/>`;
  /* This flower's place in the stagger: everything below is shifted by it. */
  const dl = delayOf(f);
  const step = f.i % BLOOM_STAGGER;
  /* Each of these rests at the state a still render should show — the stage
     itself — and the animation starts from earlier. */
  const budGrows = anim("scale", [[0, "0"], [T_BUD, s]], dl, [EASE_OUT]);
  /* The bud of a cup or a new flower: grows in, then fades as the cup opens
     out of it. Rests invisible. */
  const budOpens = `<use href="#flb" transform="scale(${s})" opacity="0">${budGrows}` +
    anim("opacity", [[0, "1"], [T_BUD, "1"], [T_CUP, "0"]], dl) + `</use>`;

  if (stage === "bud") {
    return live
      ? `<g transform="${at}rotate(${lean})"><use href="#flb" transform="scale(${s})">${budGrows}${sway}</use></g>`
      : `<use href="#flb" transform="${at}rotate(${lean})scale(${s})"/>`;
  }
  if (stage === "cup") {
    /* The cup (flof fans its own petals on the same clock) fades in as the
       bud fades out, and rests open. */
    return live
      ? `<g transform="${at}rotate(${lean})">${budOpens}` +
        `<use href="#flof${step}" transform="scale(${s})">` +
        anim("opacity", [[0, "0"], [T_BUD, "0"], [18, "1"], [T_CUP, "1"]], dl) + `${sway}</use></g>`
      : `<use href="#flo" transform="${at}rotate(${lean})scale(${s})"/>`;
  }
  if (live && f.age < BLOOM_OPEN_DAYS && f.type === LEAVES) {
    /* Leaves have no bud or cup: they unfurl with the buds and stir. */
    return `<g transform="${at}rotate(${ix(f.rot)})"><use href="#fl7" transform="scale(${s})">${budGrows}${sway}</use></g>`;
  }
  if (live && f.age < BLOOM_OPEN_DAYS) {
    /* All three steps. The flower is drawn first, UNDER the cup, so it comes
       out of it: it waits hidden at 40% size and a half-turn back, then
       fades in, grows and turns into place while the cup above it opens
       flat, swells by a third and fades. Bud and cup rest invisible and the
       flower at its size and angle, so a still render shows the flower. */
    const small = fx(Math.floor((sc * 4) / 10) / 100, 2);
    const swell = fx(Math.floor((sc * 13) / 10) / 100, 2);
    return `<g transform="${at}">` +
      `<g transform="rotate(${ix(f.rot)})"><use href="#fl${f.type}" transform="scale(${s})">` +
      anim("scale", [[0, small], [T_CUP, small], [T_ALL, s]], dl, [LINEAR, EASE_OUT]) +
      anim("rotate", [[0, "-50"], [T_CUP, "-50"], [T_ALL, "0"]], dl, [LINEAR, EASE_OUT], true) +
      anim("opacity", [[0, "0"], [T_CUP, "0"], [34, "1"], [T_ALL, "1"]], dl) +
      `${sway}</use></g>` +
      `<g transform="rotate(${lean})">${budOpens}` +
      `<use href="#flog${step}" transform="scale(${s})" opacity="0">` +
      anim("opacity", [[0, "0"], [T_BUD, "0"], [T_CUP_IN, "1"], [T_CUP, "1"], [41, "0"], [T_ALL, "0"]], dl) +
      anim("scale", [[0, s], [T_CUP, s], [T_ALL, swell]], dl) +
      `</use></g></g>`;
  }
  /* Awake, an open flower points at one of three swaying copies of its
     drawing (see windDefs) rather than the drawing itself. */
  const ref = live ? `flw${f.type}${f.i % 3}` : `fl${f.type}`;
  return `<use href="#${ref}" transform="${at}rotate(${ix(f.rot)})scale(${s})"/>`;
}

/** The wind. Every open flower of an awake garden stirs, a few degrees back
 *  and forth: chosen over a still garden from side-by-side recordings, where
 *  it read as the one living thing in the ruin without competing with the
 *  glitch's own motion. A sleeping garden has none.
 *
 *  Three swaying copies of each drawing, a third of a cycle apart
 *  and each a little slower than the last, so neighbours never move in step.
 *  Every flower of a type that points at the same copy moves together, which
 *  is what keeps the cost to 24 small definitions instead of an animation on
 *  each of hundreds of flowers. The sway is around the drawing's origin: the
 *  centre of a flower seen from above, the foot of a tulip or a sprig. */
function windDefs(): string {
  let d = "";
  for (let t = 0; t < 8; t++) {
    for (let p = 0; p < 3; p++) {
      const dur = 6 + p + (t % 2);
      d += `<use id="flw${t}${p}" href="#fl${t}"><animateTransform attributeName="transform" type="rotate" values="-4;4;-4" ` +
        `dur="${dur}s" begin="-${p * 2 + (t % 3)}s" repeatCount="indefinite" calcMode="spline" keySplines=".45 0 .55 1;.45 0 .55 1"/></use>`;
    }
  }
  return d;
}

/** The tone filter: the original, blurred to a neighbourhood colour, then
 *  saturated and lifted. Region pinned to the frame; the blur duplicates its
 *  edge so a flower at the border does not sample the transparent outside.
 *
 *  Asleep, the same tone is drained: saturation falls to half and the
 *  picture's own contribution (slope) to 70%, the floor stays, and blue gets
 *  up to 0.15 more floor than red and green. That is the frost: the garden's
 *  own colours by moonlight. Draining harder (a quarter, with the floor
 *  lowered too) turned it into a grey-violet haze that read as dying, not
 *  as asleep. */
function toneFilter(k: number, w: number, h: number, sleep: number): string {
  const [sat0, slope0, icpt0] = BLOOM_TONE_FILTERS[k]!;
  const sat = Math.floor((sat0 * (120 - 2 * sleep)) / 120);
  const slope = Math.floor((slope0 * (100 - sleep)) / 100);
  const icpt = icpt0;
  const frost = Math.floor(sleep / 2);
  const lin = (c: number) => `type="linear" slope="${fx(slope / 100, 2)}" intercept="${fx(c / 100, 2)}"`;
  const lift = lin(icpt);
  return `<filter id="flt${k}" filterUnits="userSpaceOnUse" x="0" y="0" width="${ix(w)}" height="${ix(h)}" color-interpolation-filters="sRGB">` +
    `<feGaussianBlur stdDeviation="${fx((w * BLOOM_BLUR) / 1000, 1)}" edgeMode="duplicate"/>` +
    `<feColorMatrix type="saturate" values="${fx(sat / 100, 2)}"/>` +
    `<feComponentTransfer><feFuncR ${lift}/><feFuncG ${lift}/><feFuncB ${lin(icpt + frost)}/><feFuncA type="linear" slope="0" intercept="1"/></feComponentTransfer>` +
    `</filter>`;
}

/**
 * The garden's markup: a group to place after everything else in the SVG.
 * Painted last and outside every filter, so the flowers stay crisp over the
 * damage — they are not part of the corruption, they are growing on it.
 *
 * `image` is a reference to the ORIGINAL artwork (`#srcImg` inside the
 * token's own SVG). `imageAttr` is extra markup for that reference, for a
 * garden drawn inside a scaled frame.
 *
 * Each flower is written once, into one of four groups (three petal tones and
 * the leaves), and the groups are instanced: once per mask, once for the ink.
 */
/** The garden a token shows: the fourth version, ivy that creeps in from
 *  the frame's edges and covers the picture over the years, flowering now
 *  and then (ivy.ts). The third, the dandelion meadow (formGarden.ts,
 *  `formGardenMarkup`), and the second (garden.ts, `gardenMarkup`) are kept
 *  for comparison; the first below stays as `bloomMarkupLegacy` only
 *  because Bloom.sol still mirrors it — the contract draws none of the
 *  newer gardens yet. The ivy greys nothing, so `dusk` has nothing to do. */
export function bloomMarkup(b: BloomState, w: number, h: number, image = "#srcImg", imageAttr = "", dusk = true): string {
  void dusk;
  return ivyMarkup(b, w, h, image, imageAttr);
}

/** The first garden — what Bloom.sol draws today, and what its fixtures are
 *  written from (scripts/gen-fixtures-sol.mjs). */
export function bloomMarkupLegacy(b: BloomState, w: number, h: number, image = "#srcImg", imageAttr = "", dusk = true): string {
  const flowers = planBloom(b.seed, b.days, w, h);
  const s = b.sleep === undefined ? 0 : b.sleep < 0 ? 0 : b.sleep > BLOOM_PAUSE_DAYS ? BLOOM_PAUSE_DAYS : Math.floor(b.sleep);
  const wind = s === 0;
  /* Flowers go in by tone AND by whether they are still opening. Painting
     in slot order alone put a younger cup over an older open flower beside
     it — and across tones a cup in a later tone covered open flowers in an
     earlier one — so the masks below keep every bud and cup UNDER every open
     flower, whatever its tone. A flower mid-way through opening (its cup
     still drawn over it) counts as opening. Leaves stay in the shade. */
  const young = ["", "", ""];
  const open = ["", "", ""];
  let leaves = "";
  for (const f of flowers) {
    const el = flowerEl(f, s);
    if (f.type === LEAVES) leaves += el;
    else if (bloomStage(f) !== "open" || (wind && f.age < BLOOM_OPEN_DAYS)) young[f.tone] += el;
    else open[f.tone] += el;
  }

  let defs = BLOOM_DEFS + (wind ? windDefs() + cupOpening() : "");
  defs += `<g id="flg3">${leaves}</g>` + toneFilter(3, w, h, s);
  for (let k = 0; k < 3; k++) defs += `<g id="flgy${k}">${young[k]}</g><g id="flgo${k}">${open[k]}</g>` + toneFilter(k, w, h, s);
  const allOpen = `<use href="#flgo0"/><use href="#flgo1"/><use href="#flgo2"/>`;
  /* Petal tones: petals white, centres black. Opening flowers first; then
     every open flower of ANY tone cut out of them in black, so no bud or cup
     shows over an open flower painted in another layer; then this tone's own
     open flowers on top. */
  for (let k = 0; k < 3; k++) {
    const white = `color="#fff" fill="#000" stroke="#000" stroke-width="${INK}"`;
    defs += `<mask id="flm${k}" maskUnits="userSpaceOnUse" x="0" y="0" width="${ix(w)}" height="${ix(h)}">` +
      (young[k] === "" ? "" :
        `<use href="#flgy${k}" ${white}/><g color="#000" fill="#000" stroke="#000" stroke-width="${INK}">${allOpen}</g>`) +
      `<use href="#flgo${k}" ${white}/></mask>`;
  }
  /* The shade: every centre, stem and leaf — opening flowers before open
     ones, so an open flower's black petals cover a cup's sepals. */
  defs += `<mask id="flm3" maskUnits="userSpaceOnUse" x="0" y="0" width="${ix(w)}" height="${ix(h)}"><g color="#000" fill="#fff" stroke="#000" stroke-width="${INK}">` +
    `<use href="#flg3"/><use href="#flgy0"/><use href="#flgy1"/><use href="#flgy2"/>${allOpen}</g></mask>`;
  /* No ink pass. Each mask strokes its shapes in black, which cuts a hairline
     gap round every petal and centre and lets what is beneath show through
     as the edge. Drawn as ink over the whole garden, the outlines of buried
     flowers showed through the ones above them, and where a colony was dense
     they knotted into a black blot; inside a mask a later flower's white
     petals cover an earlier one's gap, so only the edges you can see remain. */

  /* The ink: every flower's silhouette, a little fat, in near-black, UNDER
     the garden. The gaps cut into the masks show it as a crisp dark edge.
     Without it the gaps showed the decayed picture, and where that still
     holds the original's colour — most of a piece, early on — the petal
     matched what was behind it and the flowers melted into a fog. Beneath
     everything rather than on top, so a buried flower's edge stays buried. */
  const all = `<use href="#flg3"/><use href="#flgy0"/><use href="#flgy1"/><use href="#flgy2"/>${allOpen}`;
  /* The aura: the whole garden's silhouette, fattened by a stroke, blurred
     wide (~7 units on the 360 frame) and its alpha lifted a little so the
     falloff reads as shade rather than smudge. One blur over the garden, not
     one per flower. At 88% opacity and a tighter blur it read as burn marks;
     this is the soft one. */
  defs += `<filter id="flau" filterUnits="userSpaceOnUse" x="0" y="0" width="${ix(w)}" height="${ix(h)}">` +
    `<feGaussianBlur stdDeviation="${fx((w * AURA_BLUR) / 1000, 1)}"/>` +
    `<feComponentTransfer><feFuncA type="linear" slope="1.3" intercept="0"/></feComponentTransfer></filter>`;
  let paint = `<g filter="url(#flau)" color="${AURA_COLOUR}" fill="${AURA_COLOUR}" stroke="${AURA_COLOUR}" stroke-width="4" opacity=".55">${all}</g>`;
  paint += `<g color="${INK_COLOUR}" fill="${INK_COLOUR}" stroke="${INK_COLOUR}" stroke-width="1.4" opacity=".62">${all}</g>`;
  /* The shade first (leaves, stems, and every centre), then the petal tones,
     pale to vivid. Petal masks carry their centres in black, so the shade
     shows through the hole each petal ring leaves. */
  for (const k of [3, 0, 1, 2]) {
    if (k !== 3 && young[k] === "" && open[k] === "") continue;
    paint += `<use href="${image}"${imageAttr} filter="url(#flt${k})" mask="url(#flm${k})"/>`;
  }
  /* And it recedes, slightly: 90% the day it is sold, whole on waking. Any
     further and the dark silhouette under it fades too, the flowers lose
     their edges, and a sleeping garden reads as a fog. */
  /* The dusk sits OUTSIDE the garden's group: asleep, that group has an
     opacity and so is isolated, and a saturation blend inside it would blend
     with nothing. Out here it reaches the whole artwork, because the token's
     root SVG is the isolated group. `dusk` is false only where the garden is
     laid over something that is not this SVG (see bloomSVG). */
  return `${dusk ? duskMarkup(b.days, w, h) : ""}<g${s > 0 ? ` opacity="${fx((300 - s) / 300, 2)}"` : ""}><defs>${defs}</defs>${paint}</g>`;
}

/** The garden alone as a standalone SVG, for looking at it on its own
 *  (scripts/bloom-sheet.mjs). It needs the original too, since that is what
 *  the petals are cut from.
 *
 *  WITHOUT the dusk: a saturation blend inside this SVG blends only with
 *  the SVG's own content, so it would darken the garden and nothing else. */
export function bloomSVG(b: BloomState, w: number, h: number, image: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ix(w)} ${ix(h)}" width="${ix(w)}" height="${ix(h)}">` +
    `<defs><image id="srcImg" href="${escAttr(image)}" width="${ix(w)}" height="${ix(h)}" preserveAspectRatio="none"/></defs>` +
    bloomMarkup(b, w, h, "#srcImg", "", false) + `</svg>`;
}
