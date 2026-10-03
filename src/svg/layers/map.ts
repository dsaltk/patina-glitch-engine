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

import { fx, ix, esc } from "../fmt.js";
import { lehmer } from "../build.js";
import { stripRect } from "./melt.js";
import { SRC, type Layer, type LayerContext, type PlanContext, type Emission } from "../context.js";

const CS = "abcdefghikmnoprstuvw0123456789";

/** A motion tile: a window at (x0, y0, cw, ch) onto the picture offset by
 *  (pxo, pyo), scrolling from 0 to (gdx, gdy) every `durN` seconds and wrapped
 *  by a copy at (c2x, c2y). `outline` adds the faint white frame. */
export interface MapTile {
  readonly x0: number; readonly y0: number; readonly cw: number; readonly ch: number;
  readonly pxo: number; readonly pyo: number;
  readonly gdx: number; readonly gdy: number;
  readonly c2x: number; readonly c2y: number;
  readonly durN: number; readonly begin: number;
  readonly outline: boolean;
}

/** One map-UI mark, in paint order. Lines and the crosshair are white;
 *  registration marks are red and dashed, and may jump or blink on a
 *  discrete cycle of `dur` seconds. */
export type MapMark =
  | { readonly k: "line"; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly w: number; readonly op: number }
  | { readonly k: "cross"; readonly x: number; readonly y: number }
  | { readonly k: "text"; readonly x: number; readonly y: number; readonly size: number; readonly fill: string; readonly op: number; readonly text: string }
  | { readonly k: "rect"; readonly x: number; readonly y: number; readonly w: number; readonly h: number }
  | { readonly k: "reg"; readonly vert: boolean; readonly x: number; readonly y: number; readonly len: number; readonly wdt: number;
      readonly anim: null | { readonly kind: "jump" | "blink"; readonly dur: number } };

export interface MapPlan {
  readonly tiles: readonly MapTile[];
  /** Null when Marks is zero: no UI and no grain. */
  readonly marks: readonly MapMark[] | null;
  readonly grainOp: number;
}

export function planMapCollage(ctx: PlanContext): MapPlan {
  const { sw, sh, scale } = ctx;
  const mf = ctx.n("mapCollage", "marks", 60) / 100;
  const motion = ctx.n("mapCollage", "motion", 35) / 100;
  const seed = ctx.n("mapCollage", "seed", 23) || 23;

  /* Motion tiles — an endless seamless flow inside a few grid-aligned tiles,
     like pixel-sort streaks left running. Own random stream so changing
     Motion never reshuffles the marks layout. */
  const tiles: MapTile[] = [];
  if (motion > 0) {
    const mrand = lehmer(seed * 379 + 101);
    const srcDim = Math.max(sw, sh) / scale;
    const cell = Math.max(6, Math.round(ctx.n("mapCollage", "blockSize", 40) * srcDim / 600)) * scale;
    const cols = Math.max(1, Math.floor(sw / cell));
    const rows = Math.max(1, Math.floor(sh / cell));
    /* 12, down from 26. Each tile scrolls its own copy of the picture, and a
       copy evaluates its filter over the whole frame, so the count is a
       direct multiplier on this layer's cost. Halving it also halves how many
       untreated rectangles show through against Slit Scan — see the look
       below for why they stay untreated. */
    const count = Math.min(12, Math.max(2, Math.round(cols * rows * motion * 0.15)));

    for (let i = 0; i < count; i++) {
      const horiz = mrand() < 0.75;                 // mostly row streaks
      const span = 1 + Math.floor(mrand() * 3);
      const cw = Math.min(sw, Math.round(horiz ? cell * span : cell));
      const ch = Math.min(sh, Math.round(horiz ? cell : cell * span));
      const x0 = Math.max(0, Math.round(Math.min(sw - cw, Math.floor(mrand() * cols) * cell)));
      const y0 = Math.max(0, Math.round(Math.min(sh - ch, Math.floor(mrand() * rows) * cell)));
      const period = horiz ? sw : sh;
      const sgn = mrand() < 0.5 ? 1 : -1;
      const durN = period / (24 + mrand() * 32);    // ~24-56 px/s drift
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
        } else {
          const inw = x0 + cw / 2 > sw / 2 ? 1 : -1;
          pxo = inw * Math.min(off, Math.max(0, inw > 0 ? x0 : sw - x0 - cw));
        }
      }
      const outline = mrand() < 0.6;
      tiles.push({ x0, y0, cw, ch, pxo, pyo, gdx, gdy, c2x, c2y, durN, begin, outline });
    }
  }

  if (!(mf > 0)) return { tiles, marks: null, grainOp: 0 };

  const rand = lehmer(seed * 211 + 37);
  const ni = (a: number, b: number) => Math.floor(a + rand() * (b - a));
  const fs = Math.max(6, sw * 0.016);    // coordinate-label font
  const fsm = Math.max(5, sw * 0.013);   // menu font
  const lbl = () => {
    const k = rand();
    return k < 0.3 ? `+ X = ${ni(1000, 9999)} - ${ni(10, 99)}`
      : k < 0.55 ? `- ${ni(100, 999)}.${ni(100, 999)}`
        : k < 0.8 ? `${ni(100, 999)}:${ni(100, 999)}`
          : `+ ${ni(10, 99)}.${ni(100, 999)}`;
  };
  const tok = (n: number) => {
    let t = "";
    for (let i = 0; i < n; i++) t += CS[ni(0, CS.length)];
    return t;
  };
  const marks: MapMark[] = [];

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
    const left = `${tok(1)}: ${tok(3 + ni(0, 5))}`;
    const right = rand() < 0.6 ? tok(5 + ni(0, 8)) : "";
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
    let anim: { kind: "jump" | "blink"; dur: number } | null = null;
    if (i === 0) {
      anim = { kind: "jump", dur: 3 + rand() * 3 };
    } else if (rand() < 0.5) {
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

const mapCollage: Layer = {
  key: "mapCollage",
  order: 14,
  /* Its motion tiles paint their own copies of the source. */
  readsLook: true,
  emit(ctx: LayerContext): Emission {
    const { sw, sh, laneLook } = ctx;
    const plan = planMapCollage(ctx);

    let defs = "";
    let parts = "";

    plan.tiles.forEach(({ x0, y0, cw, ch, pxo, pyo, gdx, gdy, c2x, c2y, durN, begin, outline }, i) => {
      const clipId = ctx.id("m", i);
      const stripId = ctx.id("s", i);
      /* The strip each tile can ever show; see STRIPS in melt.ts. */
      defs += `<clipPath id="${clipId}"><rect x="${ix(x0)}" y="${ix(y0)}" width="${ix(cw)}" height="${ix(ch)}"/></clipPath>` +
        `<clipPath id="${stripId}">${stripRect(x0, y0, cw, ch, pxo, pyo, gdx, gdy)}</clipPath>`;
      parts +=
        /* will-change, as the melt family carries. Without it these tiles are
           not promoted, and Blink re-rasters them on the main thread every
           frame: six pieces on a gallery page ran at 30 fps with Map Collage
           alone and 120 with Map Collage AND Melt Streams — MORE work and 72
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
        `<g clip-path="url(#${stripId})"><g${laneLook}><use href="${SRC}"/><use href="${SRC}" transform="translate(${ix(c2x)},${ix(c2y)})"/></g></g>` +
        `</g></g></g>`;
      if (outline) {
        parts += `<rect x="${ix(x0)}" y="${ix(y0)}" width="${ix(cw)}" height="${ix(ch)}" fill="none" stroke="#fff" stroke-opacity="0.3" stroke-width="1"/>`;
      }
    });

    if (plan.marks) {
      let g = "";
      for (const m of plan.marks) {
        if (m.k === "line") {
          g += `<line x1="${fx(m.x1, 1)}" y1="${fx(m.y1, 1)}" x2="${fx(m.x2, 1)}" y2="${fx(m.y2, 1)}" stroke="#fff" stroke-width="${ix(m.w)}" opacity="${fx(m.op)}"/>`;
        } else if (m.k === "cross") {
          const { x, y } = m;
          g += `<path d="M ${fx(x - 5, 1)} ${fx(y, 1)} h 10 M ${fx(x, 1)} ${fx(y - 5, 1)} v 10" stroke="#fff" stroke-width="1" opacity="0.8" fill="none"/>`;
        } else if (m.k === "text") {
          g += `<text x="${fx(m.x, 1)}" y="${fx(m.y, 1)}" font-size="${fx(m.size, 1)}" fill="${m.fill}" opacity="${fx(m.op)}">${esc(m.text)}</text>`;
        } else if (m.k === "rect") {
          g += `<rect x="${fx(m.x, 1)}" y="${fx(m.y, 1)}" width="${fx(m.w, 1)}" height="${fx(m.h, 1)}" fill="#fff" opacity="0.9"/>`;
        } else {
          const { vert, x, y, len, wdt, anim } = m;
          const d = vert ? `M ${fx(x, 1)} ${fx(y, 1)} v ${fx(len, 1)}` : `M ${fx(x, 1)} ${fx(y, 1)} h ${fx(len, 1)}`;
          let a = "";
          if (anim?.kind === "jump") {
            const jump = vert ? `0,${fx(-len * 0.8, 1)}` : `${fx(-len * 0.8, 1)},0`;
            a = `<animateTransform attributeName="transform" type="translate" values="0,0;0,0;${jump};0,0" keyTimes="0;0.45;0.5;1" calcMode="discrete" dur="${fx(anim.dur, 1)}s" repeatCount="indefinite"/>`;
          } else if (anim) {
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

    if (!parts) return {};
    return { defs, overlay: `\n  <g data-l="mapCollage" font-family="monospace">${parts}</g>` };
  },
};

export default [mapCollage];
