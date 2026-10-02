/// <reference types="@webgpu/types" />
/* The WebGPU plumbing every effect shares.
 *
 * Effects never touch the device directly. They describe a pass (WGSL, the
 * textures it reads, a handful of numbers) and the engine supplies the
 * pipeline, the bind group, the uniform space and the target. That keeps every
 * effect file about the effect.
 *
 * Coordinates. Everything an effect reasons about is in USER units, the same
 * units the SVG and every plan use: the artwork spans 0..sw x 0..sh. The render
 * target is k device pixels per unit, so a pass that works in user units draws
 * the same composition at any resolution, which is the whole point of the GPU
 * path. `F.k` converts, and `user(pos)` does it for a fragment.
 *
 * Colour. Intermediate textures are rgba16float holding PREMULTIPLIED, sRGB-
 * encoded values: the same space the browser composites SVG in, so blend
 * modes and opacities mean what they mean there. Nothing is linearised except
 * where an SVG filter itself runs in linearRGB, and those say so.
 */

import { TURB_FLOATS } from "./turbulence.js";

/** Bound to every pass at binding 1. */
export interface FrameInfo {
  /** Seconds since the piece started. */
  time: number;
}

export interface PassSpec {
  /** Pipeline identity. Two passes with the same key share a pipeline, so it
   *  must change whenever `code` does. */
  readonly key: string;
  /** WGSL body. Gets the prelude, `U` (the uniforms), `F` (the frame), the two
   *  samplers and `t0..tN` / `s0..sN` declared for it. Must define `fs`, and
   *  `vs` when `instances` is set. */
  readonly code: string;
  readonly textures?: readonly GPUTexture[];
  readonly storage?: readonly GPUBuffer[];
  readonly uniforms?: ArrayLike<number>;
  readonly target: GPUTexture;
  /** Hardware blend; omitted means the pass replaces the target. */
  readonly blend?: GPUBlendState;
  /** Clear colour, or null to draw over what the target already holds. */
  readonly clear?: readonly [number, number, number, number] | null;
  /** Instanced quads: `vs` runs 6 vertices per instance. */
  readonly instances?: number;
  /** Turbulence tables, for passes that call `turb`. */
  readonly noise?: boolean;
}

/** Premultiplied source-over. */
export const BLEND_OVER: GPUBlendState = {
  color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
  alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
};

export const WORK_FORMAT: GPUTextureFormat = "rgba16float";

/** The prelude every pass gets. */
const PRELUDE = /* wgsl */ `
struct Frame {
  size: vec2f,   // target, device pixels
  user: vec2f,   // artwork, user units
  src: vec2f,    // source image, texels
  k: f32,        // device pixels per user unit
  time: f32,
  pixelated: f32,
  pad0: f32, pad1: f32, pad2: f32,
};
@group(0) @binding(1) var<uniform> F: Frame;
@group(0) @binding(2) var sL: sampler;
@group(0) @binding(3) var sN: sampler;

struct VO { @builtin(position) pos: vec4f };

@vertex fn vsFull(@builtin(vertex_index) i: u32) -> VO {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VO;
  o.pos = vec4f(p[i], 0.0, 1.0);
  return o;
}

/* Fragment position to user units. */
fn user(pos: vec4f) -> vec2f { return pos.xy / F.k; }

fn inside(u: vec2f) -> bool {
  return u.x >= 0.0 && u.y >= 0.0 && u.x <= F.user.x && u.y <= F.user.y;
}

/* A frame-sized texture at user coordinates, bilinear, transparent outside the
   artwork, which is what SVG returns for a sample off the picture. */
fn at(t: texture_2d<f32>, u: vec2f) -> vec4f {
  if (!inside(u)) { return vec4f(0.0); }
  return textureSampleLevel(t, sL, u / F.user, 0.0);
}

/* Nearest sample of a frame texture at user coordinates. */
fn atN(t: texture_2d<f32>, u: vec2f) -> vec4f {
  if (!inside(u)) { return vec4f(0.0); }
  return textureSampleLevel(t, sN, u / F.user, 0.0);
}

/* The SOURCE image at user coordinates. With pixelated on (the canonical
   look, image-rendering:pixelated in the SVG) each texel is a hard square,
   antialiased over exactly one device pixel at its edge so it neither
   shimmers nor blurs. Off, it is a plain bilinear upscale. */
fn srcAt(t: texture_2d<f32>, u: vec2f) -> vec4f {
  if (!inside(u)) { return vec4f(0.0); }
  let isz = F.src;
  let tx = u / F.user * isz;
  if (F.pixelated < 0.5) { return textureSampleLevel(t, sL, tx / isz, 0.0); }
  let ppt = F.k * F.user / isz;
  let b = floor(tx - 0.5);
  let f = tx - 0.5 - b;
  let a = clamp((f - 0.5) * ppt + 0.5, vec2f(0.0), vec2f(1.0));
  return textureSampleLevel(t, sL, (b + 0.5 + a) / isz, 0.0);
}

fn unpremul(c: vec4f) -> vec4f {
  if (c.a <= 0.0) { return vec4f(0.0); }
  return vec4f(c.rgb / c.a, c.a);
}
fn premul(c: vec4f) -> vec4f { return vec4f(c.rgb * c.a, c.a); }
fn sat(v: f32) -> f32 { return clamp(v, 0.0, 1.0); }
fn sat3(v: vec3f) -> vec3f { return clamp(v, vec3f(0.0), vec3f(1.0)); }
fn sat4(v: vec4f) -> vec4f { return clamp(v, vec4f(0.0), vec4f(1.0)); }

/* Rec.601 luma, as every LUMA matrix in the SVG uses. */
fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.299, 0.587, 0.114)); }

/* Mask luminance, as a browser computes it for an SVG <mask>. */
fn maskLum(c: vec4f) -> f32 {
  let u = unpremul(c);
  return dot(u.rgb, vec3f(0.2125, 0.7154, 0.0721)) * c.a;
}

fn toSRGB(c: vec3f) -> vec3f {
  let lo = c * 12.92;
  let hi = 1.055 * pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.4)) - 0.055;
  return select(hi, lo, c <= vec3f(0.0031308));
}

/* Screen, multiply and overlay on premultiplied colour, with the source
   already carrying its opacity: the W3C compositing formulas. */
fn screenP(b: vec4f, s: vec4f) -> vec4f { return b + s - b * s; }
fn multiplyP(b: vec4f, s: vec4f) -> vec4f {
  return vec4f(s.rgb * (1.0 - b.a) + b.rgb * (1.0 - s.a) + s.rgb * b.rgb, s.a + b.a - s.a * b.a);
}
fn overP(b: vec4f, s: vec4f) -> vec4f { return s + b * (1.0 - s.a); }
fn overlayP(b: vec4f, s: vec4f) -> vec4f {
  let cb = unpremul(b).rgb;
  let cs = unpremul(s).rgb;
  let hard = select(1.0 - 2.0 * (1.0 - cb) * (1.0 - cs), 2.0 * cb * cs, cb <= vec3f(0.5));
  let mixed = (1.0 - b.a) * cs + b.a * hard;
  return vec4f(s.a * mixed + (1.0 - s.a) * b.rgb, s.a + b.a - s.a * b.a);
}

/* feColorMatrix type="saturate" and type="hueRotate", on unpremultiplied
   colour, exactly as the spec writes them. */
fn saturateM(c: vec3f, s: f32) -> vec3f {
  let m = mat3x3f(
    vec3f(0.213 + 0.787 * s, 0.213 - 0.213 * s, 0.213 - 0.213 * s),
    vec3f(0.715 - 0.715 * s, 0.715 + 0.285 * s, 0.715 - 0.715 * s),
    vec3f(0.072 - 0.072 * s, 0.072 - 0.072 * s, 0.072 + 0.928 * s));
  return m * c;
}
fn hueRotateM(c: vec3f, deg: f32) -> vec3f {
  let a = radians(deg);
  let co = cos(a);
  let si = sin(a);
  let m = mat3x3f(
    vec3f(0.213 + co * 0.787 - si * 0.213, 0.213 - co * 0.213 + si * 0.143, 0.213 - co * 0.213 - si * 0.787),
    vec3f(0.715 - co * 0.715 - si * 0.715, 0.715 + co * 0.285 + si * 0.140, 0.715 - co * 0.715 + si * 0.715),
    vec3f(0.072 - co * 0.072 + si * 0.928, 0.072 - co * 0.072 - si * 0.283, 0.072 + co * 0.928 + si * 0.072));
  return m * c;
}

/* Cubic smoothstep the SVG turbulence and Slit Scan both use. */
fn scurve(t: f32) -> f32 { return t * t * (3.0 - 2.0 * t); }
`;

/** feTurbulence, ported from the spec's reference code. The tables come from
 *  turbulence.ts, one block of TURB_FLOATS per seed in storage buffer `noise`. */
const NOISE = /* wgsl */ `
@group(0) @binding(15) var<storage, read> noise: array<f32>;

fn latt(base: u32, i: u32) -> u32 { return u32(noise[base + i]); }
fn grad(base: u32, ch: u32, i: u32) -> vec2f {
  let o = base + 514u + (ch * 514u + i) * 2u;
  return vec2f(noise[o], noise[o + 1u]);
}
fn noise2(base: u32, ch: u32, v: vec2f) -> f32 {
  let t = v + 4096.0;
  let ti = floor(t);
  let bx0 = u32(i32(ti.x) & 255);
  let bx1 = (bx0 + 1u) & 255u;
  let by0 = u32(i32(ti.y) & 255);
  let by1 = (by0 + 1u) & 255u;
  let r0 = t - ti;
  let r1 = r0 - 1.0;
  let i = latt(base, bx0);
  let j = latt(base, bx1);
  let b00 = latt(base, i + by0);
  let b10 = latt(base, j + by0);
  let b01 = latt(base, i + by1);
  let b11 = latt(base, j + by1);
  let sx = scurve(r0.x);
  let sy = scurve(r0.y);
  let a = mix(dot(grad(base, ch, b00), r0), dot(grad(base, ch, b10), vec2f(r1.x, r0.y)), sx);
  let b = mix(dot(grad(base, ch, b01), vec2f(r0.x, r1.y)), dot(grad(base, ch, b11), r1), sx);
  return mix(a, b, sy);
}
/* All four channels of feTurbulence at user point p, unpremultiplied and
   clamped, as the primitive outputs them. slot picks the seed's table.
   The field is sampled half a unit on from the pixel centre: measured
   against Chromium, that is where its noise sits, and with it this matches
   feTurbulence to the 8-bit value at every pixel. */
fn turb(slot: u32, p: vec2f, freq: vec2f, octaves: i32, fractal: bool) -> vec4f {
  return turbN(slot, p, freq, octaves, fractal, 4u);
}
/* The first n channels only, for a caller that needs no alpha (or no blue):
   each channel is a whole extra noise evaluation. */
fn turbN(slot: u32, p: vec2f, freq: vec2f, octaves: i32, fractal: bool, n: u32) -> vec4f {
  let base = slot * ${TURB_FLOATS}u;
  var out = vec4f(0.0);
  for (var ch = 0u; ch < n; ch++) {
    var v = (p + 0.5) * freq;
    var ratio = 1.0;
    var sum = 0.0;
    for (var o = 0; o < octaves; o++) {
      let n = noise2(base, ch, v);
      sum += select(abs(n), n, fractal) / ratio;
      v *= 2.0;
      ratio *= 2.0;
    }
    out[ch] = select(sum, (sum + 1.0) * 0.5, fractal);
  }
  return sat4(out);
}
`;

interface Cached {
  pipeline: GPURenderPipeline;
  layout: GPUBindGroupLayout;
}

/** Bytes of uniform arena per frame. Each pass rounds up to 256. */
const ARENA = 4 << 20;

export class Engine {
  readonly device: GPUDevice;
  /** Artwork size in user units. */
  readonly sw: number;
  readonly sh: number;
  /** Render target in device pixels, and pixels per unit. */
  W = 0;
  H = 0;
  k = 1;
  pixelated = true;
  srcW = 1;
  srcH = 1;

  private readonly pipes = new Map<string, Cached>();
  private readonly frameBuf: GPUBuffer;
  private readonly arena: GPUBuffer;
  private arenaAt = 0;
  private readonly linear: GPUSampler;
  private readonly nearest: GPUSampler;
  private noiseBuf: GPUBuffer | null = null;
  private readonly pool: GPUTexture[] = [];
  private encoder: GPUCommandEncoder | null = null;
  private readonly deferred: (() => void)[] = [];
  /** Empty storage for passes that declare noise before any table exists. */
  private readonly emptyNoise: GPUBuffer;

  constructor(device: GPUDevice, sw: number, sh: number) {
    this.device = device;
    this.sw = sw;
    this.sh = sh;
    this.frameBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.arena = device.createBuffer({ size: ARENA, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.linear = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
    this.nearest = device.createSampler({ magFilter: "nearest", minFilter: "nearest", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
    this.emptyNoise = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE });
  }

  /** Size the render target. Textures from the pool are dropped, since they
   *  were the old size. */
  resize(W: number, H: number): void {
    if (W === this.W && H === this.H) return;
    this.W = W;
    this.H = H;
    this.k = W / this.sw;
    for (const t of this.pool) t.destroy();
    this.pool.length = 0;
  }

  setNoise(tables: Float32Array<ArrayBuffer>): void {
    this.noiseBuf?.destroy();
    this.noiseBuf = this.device.createBuffer({ size: Math.max(16, tables.byteLength), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(this.noiseBuf, 0, tables);
  }

  /** A working texture, frame-sized unless told otherwise. Return it with
   *  `release` when done. */
  take(format: GPUTextureFormat = WORK_FORMAT, w = this.W, h = this.H): GPUTexture {
    const i = this.pool.findIndex((t) => t.format === format && t.width === w && t.height === h);
    if (i >= 0) return this.pool.splice(i, 1)[0]!;
    return this.texture(w, h, format);
  }

  release(t: GPUTexture | null | undefined): void {
    if (t && !this.pool.includes(t)) this.pool.push(t);
  }

  /** A texture that belongs to the caller: never pooled. */
  texture(w: number, h: number, format: GPUTextureFormat = WORK_FORMAT): GPUTexture {
    return this.device.createTexture({
      size: [Math.max(1, w), Math.max(1, h)],
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
    });
  }

  storage(data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>): GPUBuffer {
    const b = this.device.createBuffer({ size: Math.max(16, data.byteLength), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(b, 0, data);
    return b;
  }

  begin(info: FrameInfo): void {
    const f = new Float32Array(16);
    f.set([this.W, this.H, this.sw, this.sh, this.srcW, this.srcH, this.k, info.time, this.pixelated ? 1 : 0]);
    this.device.queue.writeBuffer(this.frameBuf, 0, f);
    this.arenaAt = 0;
    this.encoder = this.device.createCommandEncoder();
  }

  end(): void {
    if (!this.encoder) return;
    this.device.queue.submit([this.encoder.finish()]);
    this.encoder = null;
    for (const f of this.deferred.splice(0)) f();
  }

  /** Run `f` once this frame is submitted, for freeing per-frame buffers,
   *  which WebGPU keeps alive until the work using them completes. */
  later(f: () => void): void {
    this.deferred.push(f);
  }

  /** Copy one texture into another of the same size. */
  copy(from: GPUTexture, to: GPUTexture): void {
    this.encoder!.copyTextureToTexture({ texture: from }, { texture: to }, [from.width, from.height]);
  }

  run(spec: PassSpec): void {
    const enc = this.encoder;
    if (!enc) throw new Error("Engine.run outside begin/end");
    const textures = spec.textures ?? [];
    const storage = spec.storage ?? [];
    const uniforms = spec.uniforms ?? [0];
    const vec4s = Math.max(1, Math.ceil(uniforms.length / 4));
    const format = spec.target.format;
    const cacheKey = `${spec.key}|${vec4s}|${textures.length}|${storage.length}|${format}|${spec.blend ? JSON.stringify(spec.blend) : ""}|${spec.noise ? 1 : 0}`;
    let c = this.pipes.get(cacheKey);
    if (!c) {
      c = this.build(spec, vec4s, textures.length, storage.length, format);
      this.pipes.set(cacheKey, c);
    }

    const bytes = vec4s * 16;
    const slot = Math.ceil(bytes / 256) * 256;
    if (this.arenaAt + slot > ARENA) throw new Error("uniform arena exhausted");
    const data = new Float32Array(vec4s * 4);
    data.set(Array.from(uniforms));
    this.device.queue.writeBuffer(this.arena, this.arenaAt, data);

    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: this.arena, offset: this.arenaAt, size: bytes } },
      { binding: 1, resource: { buffer: this.frameBuf } },
      { binding: 2, resource: this.linear },
      { binding: 3, resource: this.nearest },
    ];
    this.arenaAt += slot;
    textures.forEach((t, i) => entries.push({ binding: 4 + i, resource: t.createView() }));
    storage.forEach((b, i) => entries.push({ binding: 12 + i, resource: { buffer: b } }));
    if (spec.noise) entries.push({ binding: 15, resource: { buffer: this.noiseBuf ?? this.emptyNoise } });
    const group = this.device.createBindGroup({ layout: c.layout, entries });

    const clear = spec.clear === undefined ? [0, 0, 0, 0] : spec.clear;
    const attachment: GPURenderPassColorAttachment = clear
      ? { view: spec.target.createView(), loadOp: "clear", storeOp: "store", clearValue: { r: clear[0]!, g: clear[1]!, b: clear[2]!, a: clear[3]! } }
      : { view: spec.target.createView(), loadOp: "load", storeOp: "store" };
    const pass = enc.beginRenderPass({ colorAttachments: [attachment] });
    pass.setPipeline(c.pipeline);
    pass.setBindGroup(0, group);
    pass.draw(spec.instances !== undefined ? 6 : 3, spec.instances ?? 1);
    pass.end();
  }

  private build(spec: PassSpec, vec4s: number, nTex: number, nStore: number, format: GPUTextureFormat): Cached {
    if (nTex > 8) throw new Error("at most 8 textures per pass");
    if (nStore > 3) throw new Error("at most 3 storage buffers per pass");
    let decl = `@group(0) @binding(0) var<uniform> U: array<vec4f, ${vec4s}>;\n`;
    for (let i = 0; i < nTex; i++) decl += `@group(0) @binding(${4 + i}) var t${i}: texture_2d<f32>;\n`;
    for (let i = 0; i < nStore; i++) decl += `@group(0) @binding(${12 + i}) var<storage, read> s${i}: array<f32>;\n`;
    const code = PRELUDE + (spec.noise ? NOISE : "") + decl + spec.code;

    const vis = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const layoutEntries: GPUBindGroupLayoutEntry[] = [
      { binding: 0, visibility: vis, buffer: { type: "uniform" } },
      { binding: 1, visibility: vis, buffer: { type: "uniform" } },
      { binding: 2, visibility: vis, sampler: { type: "filtering" } },
      { binding: 3, visibility: vis, sampler: { type: "filtering" } },
    ];
    for (let i = 0; i < nTex; i++) {
      layoutEntries.push({ binding: 4 + i, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } });
    }
    for (let i = 0; i < nStore; i++) {
      layoutEntries.push({ binding: 12 + i, visibility: vis, buffer: { type: "read-only-storage" } });
    }
    if (spec.noise) layoutEntries.push({ binding: 15, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "read-only-storage" } });
    const layout = this.device.createBindGroupLayout({ entries: layoutEntries });
    const module = this.device.createShaderModule({ code, label: spec.key });
    const pipeline = this.device.createRenderPipeline({
      label: spec.key,
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: spec.instances !== undefined ? "vs" : "vsFull" },
      fragment: { module, entryPoint: "fs", targets: [{ format, ...(spec.blend ? { blend: spec.blend } : {}) }] },
      primitive: { topology: "triangle-list" },
    });
    return { pipeline, layout };
  }
}
