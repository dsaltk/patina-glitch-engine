/* Text, for the four places the composition writes it: ASCII's glyph field
 * and its twinklers, Blue Screen's stop screen, Map Collage's labels.
 *
 * WebGPU has no text, so glyphs are rasterised once by the browser — the
 * same `monospace` the SVG names, so the same face — into an atlas at the
 * size they will actually appear on screen, and drawn as quads. Rasterising
 * at display size rather than scaling one big atlas down is what keeps them
 * as crisp as the SVG's own text, without mipmaps.
 *
 * Each atlas holds every printable ASCII character twice: the fill, and the
 * stroke a halo needs (ASCII's twinklers draw paint-order:stroke outlines).
 */

import { type Engine, BLEND_OVER } from "./engine.js";

export interface Atlas {
  readonly tex: GPUTexture;
  /** Device pixels per em, and the cell and metrics in those pixels. */
  readonly fontPx: number;
  readonly cellW: number;
  readonly cellH: number;
  readonly pad: number;
  readonly ascent: number;
  readonly advance: number;
  /** Y offset of the halo half of the atlas, in pixels. */
  readonly haloY: number;
}

const FIRST = 32;
const COUNT = 95;
const COLS = 16;
const ROWS = Math.ceil(COUNT / COLS);

function canvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/** One line of text to draw, in user units. `y` is the baseline. */
export interface TextRun {
  readonly x: number;
  readonly y: number;
  /** Font size in user units. */
  readonly size: number;
  readonly text: string;
  readonly anchor?: "start" | "middle";
  /** Fill, 0-1 RGB, and the element's opacity. */
  readonly fill: readonly [number, number, number];
  readonly opacity: number;
  /** A paint-order:stroke halo behind the fill: colour and opacity. */
  readonly halo?: { readonly rgb: readonly [number, number, number]; readonly opacity: number };
}

const TEXT = /* wgsl */ `
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) id: u32 };
fn inst(id: u32, k: u32) -> f32 { return s0[id * 16u + k]; }
@vertex fn vs(@builtin(vertex_index) v: u32, @builtin(instance_index) id: u32) -> VOut {
  var c = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0));
  let q = c[v];
  let r = vec4f(inst(id, 0u), inst(id, 1u), inst(id, 2u), inst(id, 3u));
  let p = (r.xy + q * r.zw) * F.k;
  var o: VOut;
  o.pos = vec4f(p.x / F.size.x * 2.0 - 1.0, 1.0 - p.y / F.size.y * 2.0, 0.0, 1.0);
  o.uv = mix(vec2f(inst(id, 4u), inst(id, 5u)), vec2f(inst(id, 6u), inst(id, 7u)), q);
  o.id = id;
  return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let sz = vec2f(textureDimensions(t0));
  let fill = textureSampleLevel(t0, sL, i.uv / sz, 0.0).a;
  let halo = textureSampleLevel(t0, sL, (i.uv + vec2f(0.0, U[0].x)) / sz, 0.0).a;
  let fc = vec4f(inst(i.id, 8u), inst(i.id, 9u), inst(i.id, 10u), 1.0) * fill;
  let hc = vec4f(inst(i.id, 12u), inst(i.id, 13u), inst(i.id, 14u), 1.0) * inst(i.id, 15u) * halo;
  return overP(hc, fc) * inst(i.id, 11u);
}`;

export class Glyphs {
  private readonly atlases = new Map<string, Atlas>();

  constructor(private readonly e: Engine) {}

  /** Forget every atlas — they were rasterised for the old size. */
  reset(): void {
    for (const a of this.atlases.values()) a.tex.destroy();
    this.atlases.clear();
  }

  /** An atlas for `size` user units of `bold`/regular monospace with a halo
   *  `halo` em wide, rasterised at the current resolution. */
  atlas(size: number, bold: boolean, halo = 0): Atlas {
    const fontPx = Math.max(4, Math.round(size * this.e.k * 4) / 4);
    const key = `${fontPx}|${bold}|${halo}`;
    const hit = this.atlases.get(key);
    if (hit) return hit;

    const font = `${bold ? "bold " : ""}${fontPx}px monospace`;
    const probe = canvas(8, 8).getContext("2d") as CanvasRenderingContext2D;
    probe.font = font;
    const m = probe.measureText("M");
    const advance = m.width;
    const ascent = m.fontBoundingBoxAscent || fontPx * 0.8;
    const descent = m.fontBoundingBoxDescent || fontPx * 0.25;
    const pad = Math.ceil(halo * fontPx) + 2;
    const cellW = Math.ceil(advance + pad * 2);
    const cellH = Math.ceil(ascent + descent + pad * 2);
    const haloY = cellH * ROWS;
    const cv = canvas(cellW * COLS, haloY * 2);
    const g = cv.getContext("2d") as CanvasRenderingContext2D;
    g.font = font;
    g.textBaseline = "alphabetic";
    g.fillStyle = "#fff";
    g.strokeStyle = "#fff";
    g.lineWidth = halo * fontPx;
    g.lineJoin = "miter";
    for (let i = 0; i < COUNT; i++) {
      const ch = String.fromCharCode(FIRST + i);
      const x = (i % COLS) * cellW + pad;
      const y = Math.floor(i / COLS) * cellH + pad + ascent;
      g.fillText(ch, x, y);
      if (halo > 0) g.strokeText(ch, x, y + haloY);
    }
    const tex = this.e.texture(cv.width, cv.height, "rgba8unorm");
    this.e.device.queue.copyExternalImageToTexture({ source: cv }, { texture: tex, premultipliedAlpha: true }, [cv.width, cv.height]);
    const a: Atlas = { tex, fontPx, cellW, cellH, pad, ascent, advance, haloY };
    this.atlases.set(key, a);
    return a;
  }

  /** Atlas-pixel origin of a character's cell, or null for one it lacks. */
  cell(a: Atlas, ch: string): [number, number] | null {
    const i = ch.charCodeAt(0) - FIRST;
    if (i < 0 || i >= COUNT) return null;
    return [(i % COLS) * a.cellW, Math.floor(i / COLS) * a.cellH];
  }

  /** Instance data for `runs`, all in one atlas. */
  instances(a: Atlas, runs: readonly TextRun[]): Float32Array<ArrayBuffer> {
    const out: number[] = [];
    for (const r of runs) {
      const scale = r.size / (a.fontPx / this.e.k);   // user units per atlas pixel
      const adv = a.advance * scale;
      let x = r.anchor === "middle" ? r.x - (adv * r.text.length) / 2 : r.x;
      for (const ch of r.text) {
        const c = this.cell(a, ch);
        if (c && ch !== " ") {
          out.push(
            x - a.pad * scale, r.y - (a.pad + a.ascent) * scale, a.cellW * scale, a.cellH * scale,
            c[0], c[1], c[0] + a.cellW, c[1] + a.cellH,
            r.fill[0], r.fill[1], r.fill[2], r.opacity,
            r.halo?.rgb[0] ?? 0, r.halo?.rgb[1] ?? 0, r.halo?.rgb[2] ?? 0, r.halo?.opacity ?? 0,
          );
        }
        x += adv;
      }
    }
    return new Float32Array(out);
  }

  /** Draw `runs` over whatever `target` holds. */
  draw(a: Atlas, runs: readonly TextRun[], target: GPUTexture, clear = false): void {
    const data = this.instances(a, runs);
    if (!data.length) {
      if (clear) this.e.run({ key: "clear", code: "@fragment fn fs(i: VO) -> @location(0) vec4f { return vec4f(0.0); }", target });
      return;
    }
    const buf = this.e.storage(data);
    this.e.run({
      key: "text", code: TEXT, textures: [a.tex], storage: [buf], uniforms: [a.haloY],
      target, blend: BLEND_OVER, clear: clear ? [0, 0, 0, 0] : null, instances: data.length / 16,
    });
    this.e.later(() => buf.destroy());
  }
}
