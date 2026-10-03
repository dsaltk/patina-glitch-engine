/* The browser side of the GPU scripts: one Chromium page that can draw any
 * composition both ways (the SVG, and the WebGPU renderer off-screen) and
 * measure how far apart they are.
 *
 * Used by gpu-compare.mjs (look at one) and gpu-check.mjs (sweep many).
 * Everything is bundled from src on each run, so no build step is needed.
 *
 * WebGPU runs on SwiftShader when there is no GPU. Two things about that
 * build are load-bearing here: a WebGPU canvas never presents in headless
 * Chromium, and once one is configured every async GPU call fails, so the
 * renderer is driven through snapshot(), which renders to a texture and
 * reads it back, and no canvas context is ever created.
 */

import { chromium } from "playwright";
import { build } from "esbuild";
import { wgslPlugin } from "./wgsl-squeeze.mjs";
import sharp from "sharp";
import http from "node:http";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const W = 360, H = 475;

/** A stand-in painting: sky, sun, hills, a figure, texture: enough edges,
 *  flats and colour families for every effect to have something to bite. */
const PAINTING = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1b2a6b"/><stop offset="0.55" stop-color="#e0785a"/><stop offset="1" stop-color="#f6c66a"/></linearGradient>
<radialGradient id="sun"><stop offset="0" stop-color="#fff6c8"/><stop offset="1" stop-color="#ffb347"/></radialGradient>
<filter id="tex"><feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="3" seed="4"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="0.35"/></feComponentTransfer></filter>
</defs>
<rect width="${W}" height="${H}" fill="url(#sky)"/>
<circle cx="250" cy="150" r="46" fill="url(#sun)"/>
<path d="M0 300 Q 90 230 180 290 T 360 270 V 475 H 0 Z" fill="#2f5d3a"/>
<path d="M0 350 Q 120 300 220 360 T 360 340 V 475 H 0 Z" fill="#1d3b2a"/>
<rect x="40" y="380" width="280" height="60" fill="#3b6fb6"/>
<g fill="#7a3b2e"><rect x="60" y="250" width="16" height="80"/><circle cx="68" cy="235" r="34" fill="#356b2e"/></g>
<g transform="translate(180 330)">
<ellipse cx="0" cy="40" rx="42" ry="70" fill="#a3243b"/>
<circle cx="0" cy="-50" r="30" fill="#f1c9a5"/>
<circle cx="-10" cy="-55" r="4" fill="#202020"/><circle cx="10" cy="-55" r="4" fill="#202020"/>
<path d="M-12 -38 Q0 -30 12 -38" stroke="#7a2a2a" stroke-width="3" fill="none"/>
<path d="M-32 -60 Q0 -100 32 -60 L30 -50 Q0 -80 -30 -50 Z" fill="#3a2414"/>
</g>
<g stroke="#f4f0e6" stroke-width="2" opacity="0.8"><path d="M20 60 h60 M30 70 h40 M280 40 h50"/></g>
<rect width="${W}" height="${H}" filter="url(#tex)"/>
</svg>`;

/** The artwork as the contract stores it: 360 x 475, 16-colour palette PNG.
 *  ART=<dir> PIECE=<file> uses a real one. */
export async function artwork() {
  const src = process.env.ART
    ? join(process.env.ART, process.env.PIECE ?? "patin1.png")
    : Buffer.from(PAINTING);
  const png = await sharp(src)
    .flatten({ background: "#0a0a0f" })
    .resize(W, H, { kernel: "lanczos3" })
    .png({ compressionLevel: 9, palette: true, colours: 16, dither: 0 })
    .toBuffer();
  return "data:image/png;base64," + png.toString("base64");
}

const ENTRY = `
import { createRenderer } from "./src/gpu/index.ts";
import { buildSVG } from "./src/svg/build.ts";
import { generateForToken, initEffects, severityFor, tokenSeed, mulberry32, generateChaos } from "./src/core/index.ts";
window.P = { createRenderer, buildSVG, generateForToken, initEffects, severityFor, tokenSeed, mulberry32, generateChaos };
`;

/* Runs in the page. Builds the effects a spec names, draws the SVG at 1x
   (and at `scale` when asked), then the GPU at 1x and at `scale`. */
async function renderInPage({ spec, image, W, H, t, scale }) {
  const P = window.P;
  let effects, only;
  if (spec.token) {
    const tr = Number(spec.transfers ?? 10);
    effects = P.generateForToken(P.tokenSeed(Number(spec.token)), tr, P.severityFor(tr));
  } else if (spec.chaos) {
    effects = P.generateChaos(P.mulberry32(Number(spec.chaos) * 7919));
  } else {
    effects = P.initEffects();
    if (spec.effect) for (const k of spec.effect.split("+")) effects[k].enabled = true;
  }
  for (const s of spec.sets ?? []) {
    const [path, v] = s.split("=");
    const [k, p] = path.split(".");
    effects[k].enabled = true;
    effects[k].params[p] = isNaN(Number(v)) ? v : Number(v);
  }
  if (spec.effect && spec.alone !== false) only = spec.effect.split("+");
  if (spec.only) only = spec.only.split("+");
  const on = Object.keys(effects).filter((k) => effects[k].enabled && (!only || only.includes(k)));

  document.body.innerHTML = "";
  const box = document.createElement("div");
  box.style.cssText = "display:flex;gap:8px;align-items:flex-start;padding:8px;background:#222";
  document.body.appendChild(box);

  if (!spec.gpuOnly) {
    const svgHost = document.createElement("div");
    svgHost.innerHTML = P.buildSVG({ image, width: W, height: H, effects, only });
    box.appendChild(svgHost);
    const svg = svgHost.querySelector("svg");
    svg.pauseAnimations();
    svg.setCurrentTime(t);
  }

  if (spec.svgHi) {
    const hi = document.createElement("div");
    hi.innerHTML = P.buildSVG({ image, width: W, height: H, effects, only });
    const s2 = hi.querySelector("svg");
    s2.setAttribute("width", String(W * scale));
    s2.setAttribute("height", String(H * scale));
    box.appendChild(hi);
    s2.pauseAnimations();
    s2.setCurrentTime(t);
  }

  const img = new Image();
  img.src = image;
  await img.decode();
  const bmp = await createImageBitmap(img);
  window.dev ??= await (await navigator.gpu.requestAdapter()).requestDevice();

  const mk = async (w) => {
    const r = await P.createRenderer(null, { image: bmp, width: W, height: H, effects, only, device: window.dev });
    r.resize(w);
    const snap = await r.snapshot(t);
    const c = document.createElement("canvas");
    c.width = snap.width;
    c.height = snap.height;
    c.getContext("2d").putImageData(new ImageData(snap.data, snap.width, snap.height), 0, 0);
    box.appendChild(c);
    r.destroy();
  };
  const t0 = performance.now();
  if (!spec.gpuOnly) await mk(W);
  const t1 = performance.now();
  if (scale > 1 || spec.gpuOnly) await mk(Math.round(W * scale));
  return { on, effects: Object.fromEntries(on.map((k) => [k, effects[k].params])), ms1: Math.round(t1 - t0), msN: Math.round(performance.now() - t1) };
}

export async function openHarness({ scale = 3, svgHi = false, gpuOnly = false } = {}) {
  const [bundle, image] = await Promise.all([
    /* With the same shader squeeze the bundles get, so what is compared is
       what ships. */
    build({ stdin: { contents: ENTRY, resolveDir: ROOT, loader: "ts" }, bundle: true, format: "iife", write: false, target: ["es2022"], logLevel: "warning", plugins: [wgslPlugin] }),
    artwork(),
  ]);
  const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#222}</style><body><script>${bundle.outputFiles[0].text}</script>`;
  const srv = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(html); }).listen(0);
  /* CHROME=<path> picks a browser when the bundled one is not installed. */
  const exe = process.env.CHROME ?? "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
  const browser = await chromium.launch({
    headless: true,
    executablePath: existsSync(exe) ? exe : undefined,
    args: ["--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader", "--enable-unsafe-swiftshader"],
  });
  const page = await browser.newPage({ viewport: { width: Math.ceil(W * (2 + scale * (svgHi ? 2 : 1)) + 60), height: Math.ceil(H * Math.max(1, scale) + 20) } });
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`http://localhost:${srv.address().port}/`);

  return {
    page,
    errors,
    /** Draw `spec` at time t. Returns which effects ran and how long it took. */
    render: (spec, t = 0) => page.evaluate(renderInPage, { spec: { ...spec, svgHi, gpuOnly }, image, W, H, t, scale }),
    /** Mean absolute difference, 0-255, between the SVG and the GPU at 1x. */
    async diff() {
      const a = await (await page.$("body > div > div > svg")).screenshot();
      const b = await (await page.$("body > div > canvas")).screenshot();
      const [ra, rb] = await Promise.all([a, b].map((x) => sharp(x).removeAlpha().raw().toBuffer()));
      let d = 0;
      const n = Math.min(ra.length, rb.length);
      for (let i = 0; i < n; i++) d += Math.abs(ra[i] - rb[i]);
      return d / n;
    },
    shot: (path) => page.$("body > div").then((el) => el.screenshot({ path })),
    async close() { await browser.close(); srv.close(); },
  };
}
