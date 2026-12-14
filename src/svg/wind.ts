/* The wind over the ivy garden. Not mirrored on chain: the ivy itself is
 * not yet (Bloom.sol still draws the first garden). Integer throughout all
 * the same, so it can be.
 *
 * The wind moves GROUPS, never single leaves. A CSS rotation per leaf
 * (~2,400 of them) gives every leaf its own compositor layer and still
 * repaints the whole garden each frame: an Extreme token fell from 80
 * frames a second to 5. So the leaves of each cell of a coarse grid go
 * together — the two sides of a vine as two groups moving against each
 * other, so a cell flutters instead of sliding as a block — and each group
 * is promoted once and only transformed after that, which the compositor
 * does without repainting anything.
 */
import { fxDiv } from "./fmt.js";
import { V, td } from "./garden.js";

/** The grid the leaves are grouped on. */
export const WIND_COLS = 8;
export const WIND_ROWS = 6;
/** Tenths of a second between columns and between rows: a gust crosses
 *  the garden left to right in WIND_COLS * WIND_LAG, and climbs it a little
 *  as it goes, so neighbours move together and the far side follows. */
const WIND_LAG = 3;
const WIND_ROW_LAG = 1;
/** The two sides' motions, in the garden's units (V across the frame):
 *  [dx, dy, tenths of a degree], at a quarter of the cycle; the opposite at
 *  three quarters. Period in tenths of a second. */
const LEAF_MOVES = [[34, -10, 18], [-26, 8, -22]];
const LEAF_PERIOD = 48;

const clamp = (j: number, n: number) => (j < 0 ? 0 : j > n - 1 ? n - 1 : j);
/** The cell of a point (x, y) of a frame vw x vh. */
export const windCell = (x: number, y: number, vw: number, vh: number) =>
  clamp(td(x * WIND_COLS, vw), WIND_COLS) * WIND_ROWS + clamp(td(y * WIND_ROWS, vh), WIND_ROWS);

/** The classes of a leaf group: its cell's delay and its side's motion. */
export const leafWindClass = (cell: number, side: number) => `ivw ivwd${cell} ivwa${side}`;

const deg = (t: number) => `${fxDiv(t, 10, 1)}deg`;

/** Every keyframe starts and ends at rest and every delay is positive, so
 *  until the gust reaches it a group is exactly the still picture: the wind
 *  arrives rather than cutting in. */
export function leafWindStyle(w: number): string {
  let css = `.ivw{will-change:transform;transform-box:fill-box;transform-origin:center;animation:${fxDiv(LEAF_PERIOD, 10, 1)}s ease-in-out infinite}`;
  for (let a = 0; a < LEAF_MOVES.length; a++) {
    const [dx, dy, r] = LEAF_MOVES[a]!;
    const px = (u: number) => fxDiv(w * u, V, 2);
    css += `@keyframes ivw${a}{25%{transform:translate(${px(dx!)}px,${px(dy!)}px) rotate(${deg(r!)})}75%{transform:translate(${px(-dx!)}px,${px(-dy!)}px) rotate(${deg(-r!)})}}` +
      `.ivwa${a}{animation-name:ivw${a}}`;
  }
  for (let c = 0; c < WIND_COLS; c++) for (let r = 0; r < WIND_ROWS; r++)
    css += `.ivwd${c * WIND_ROWS + r}{animation-delay:${fxDiv(c * WIND_LAG + r * WIND_ROW_LAG, 10, 1)}s}`;
  return css;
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
