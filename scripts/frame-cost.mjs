/* What a composition costs, as numbers that can be compared before and after
 * a change — and whether the change moved any pixels.
 *
 * svg-perf.mjs times a live page with rAF, which on a fast GPU reads the
 * display's refresh rate for almost anything: raster is off the main thread.
 * This measures the two things rAF hides, the same way scripts/bench-server.mjs
 * does in a real browser:
 *
 *   cpu    ms to rasterise ONE full frame in software (the SVG drawn into a
 *          canvas and read back) — the machine without a GPU, and the cost
 *          every other number scales with
 *   gpu    the same through an accelerated canvas (GPU=1; under WSL also
 *          GALLIUM_DRIVER=d3d12)
 *   live   median / p95 rAF gap with N copies on one page (--live N): the
 *          per-frame main-thread cost of the SMIL the composition carries
 *
 *   node scripts/frame-cost.mjs --effects mapCollage,pixelate --seeds 1,500
 *   node scripts/frame-cost.mjs --effects all
 *   node scripts/frame-cost.mjs --tokens 2,12 --transfers 30,80 --live 8
 *   node scripts/frame-cost.mjs --tokens 2 --transfers 30 --off liquidFlow,byteBend
 *
 * To judge a change: --engine <dir> is the engine to measure (default: this
 * one) and --base <dir> another checkout of it. With --base every case is
 * measured on both and pixel-diffed at each --t (seconds of SMIL, default
 * 0,0.7,2.3):
 *
 *   node scripts/frame-cost.mjs --base ../engine-before --tokens 2,4 --transfers 80
 *
 * mean is the mean absolute channel difference (0-255); off is the share of
 * channel values that differ by more than 24. Two runs of the SAME engine give
 * the noise floor: run --base with the same directory once to see it.
 *
 * --json prints one JSON object per line. ART / PIECE pick the artwork as in
 * scripts/artwork.mjs (ART=../decayprojesi PIECE=patin12.png).
 */

import { chromium } from "playwright";
import { build } from "esbuild";
import http from "node:http";
import { resolve } from "node:path";
import sharp from "sharp";
import { artwork, ROOT, W, H } from "./artwork.mjs";

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const has = (n) => argv.includes(n);
const list = (n) => (arg(n) ? arg(n).split(",") : []);

const display = Number(arg("--display", "800"));
const dpr = Number(arg("--dpr", "2"));
const live = Number(arg("--live", "0"));
const times = arg("--t", "0,0.7,2.3").split(",").map(Number);
const engineDir = resolve(arg("--engine", ROOT));
const baseDir = arg("--base") ? resolve(arg("--base")) : null;

const ENTRY = (name) => `
import { buildSVG } from "./src/svg/build.ts";
import * as core from "./src/core/index.ts";
window[${JSON.stringify(name)}] = { buildSVG, ...core };
`;
const bundle = async (dir, name) => (await build({ stdin: { contents: ENTRY(name), resolveDir: dir, loader: "ts" }, bundle: true, format: "iife", write: false, target: ["es2022"], logLevel: "warning" })).outputFiles[0].text;

const scripts = [await bundle(engineDir, "E")];
if (baseDir) scripts.push(await bundle(baseDir, "B"));
const image = await artwork();
const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#111}#stage{display:flex;flex-wrap:wrap}</style><body><div id="stage"></div>${scripts.map((s) => `<script>${s.replaceAll("</script", "<\\/script")}</script>`).join("")}`;
const srv = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(html); }).listen(0);

const gpuArgs = process.env.GPU ? ["--use-angle=gl", "--ignore-gpu-blocklist", "--enable-gpu-rasterization"] : [];
const browser = await chromium.launch({ channel: "chromium", executablePath: process.env.CHROME, headless: true, args: gpuArgs });
const page = await browser.newPage({ viewport: { width: Math.round(display * W / H) + 40, height: display + 40 }, deviceScaleFactor: dpr });
await page.goto(`http://localhost:${srv.address().port}/`);

/* Runs in the page. `which` is "E" (the engine under test) or "B" (base). */
async function inPage({ which, spec, image, W, H, display, live, still, cpuOnly, gpu }) {
  const P = window[which];
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  const stage = document.getElementById("stage");
  let effects, only;
  if (spec.effect) {
    /* One effect alone, with parameters an Extreme roll produced for it. */
    effects = P.initEffects();
    let found = false;
    for (let s = spec.seed, tries = 0; tries < 4000 && !found; s++, tries++) {
      const e = P.generateLevel(3, P.mulberry32((s * 2654435761) >>> 0));
      if (e[spec.effect]?.enabled) { effects[spec.effect] = { enabled: true, params: { ...e[spec.effect].params } }; found = true; }
    }
    if (!found) effects[spec.effect].enabled = true;
    only = [spec.effect];
  } else {
    const seed = P.tokenSeed(Number(spec.token)), n = Number(spec.transfers), lvl = P.severityFor(n);
    effects = spec.reroll ? P.rerollForToken(seed, n, lvl) : P.generateForToken(seed, n, lvl);
  }
  for (const k of spec.off ?? []) if (effects[k]) effects[k] = { ...effects[k], enabled: false };
  for (const [k, p, v] of spec.set ?? []) if (effects[k]) effects[k] = { ...effects[k], params: { ...effects[k].params, [p]: isNaN(Number(v)) ? v : Number(v) } };
  const svg = P.buildSVG({ image, width: W, height: H, effects, only });
  const on = Object.keys(effects).filter((k) => effects[k].enabled);
  const count = (re) => (svg.match(re) ?? []).length;
  const out = { on, prims: count(/<fe[A-Z]\w*/g), kb: Math.round(svg.length / 1024), anims: count(/<animate/g), promoted: count(/will-change/g), filters: count(/<filter\b/g), masks: count(/<mask\b/g) };

  if (still !== undefined) {
    /* For the pixel diff: the frame at one moment of its SMIL. */
    stage.innerHTML = svg;
    const el = stage.firstElementChild;
    el.setAttribute("width", String(Math.round(display * W / H)));
    el.setAttribute("height", String(display));
    el.pauseAnimations();
    el.setCurrentTime(still);
    await raf(); await raf();
    return out;
  }

  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  img.src = url;
  await img.decode();
  const h = Math.round(display * devicePixelRatio), w = Math.round(h * W / H);
  const once = (opts) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const ctx = c.getContext("2d", opts);
    const t0 = performance.now();
    ctx.drawImage(img, 0, 0, w, h);
    ctx.getImageData(0, 0, 1, 1);
    return performance.now() - t0;
  };
  const med = (t) => { const s = (t.length > 1 ? t.slice(1) : t).sort((a, b) => a - b); return Math.round(s[Math.floor(s.length / 2)] * 10) / 10; };
  if (!cpuOnly) {
    const c1 = once({ willReadFrequently: true });
    out.cpu = c1 > 4000 ? Math.round(c1) : med([c1, once({ willReadFrequently: true }), once({ willReadFrequently: true })]);
  }
  /* A canvas drops to software after its first readback: a fresh one each. */
  if (gpu) out.gpu = med([once({}), once({}), once({}), once({}), once({})]);
  URL.revokeObjectURL(url);

  if (live) {
    stage.innerHTML = "";
    await raf();
    const hd = Math.round(display / 2);
    for (let i = 0; i < live; i++) {
      const host = document.createElement("div");
      host.innerHTML = svg.replace(/(id="|url\(#|href="#)/g, "$1c" + i + "_");
      const el = host.firstElementChild;
      el.setAttribute("width", String(Math.round(hd * W / H)));
      el.setAttribute("height", String(hd));
      stage.appendChild(host);
    }
    let hitch = 0;
    for (let prev = performance.now(), end = prev + 2500; performance.now() < end;) { await raf(); const now = performance.now(); hitch = Math.max(hitch, now - prev); prev = now; }
    const gaps = [];
    for (let last = performance.now(), end = last + 2500; last < end;) { await raf(); const now = performance.now(); gaps.push(now - last); last = now; }
    gaps.sort((a, b) => a - b);
    out.hitch = Math.round(hitch);
    out.liveMedian = Math.round(gaps[Math.floor(gaps.length / 2)] * 10) / 10;
    out.liveP95 = Math.round(gaps[Math.floor(gaps.length * 0.95)] * 10) / 10;
    stage.innerHTML = "";
  }
  return out;
}

const run = (which, spec, still) => page.evaluate(inPage, { which, spec, image, W, H, display, live, still, cpuOnly: false, gpu: !!process.env.GPU });

async function diff(spec, t) {
  const shot = async (which) => { await run(which, spec, t); return (await page.$("#stage svg")).screenshot(); };
  const [a, b] = await Promise.all([await shot("B"), await shot("E")].map((x) => sharp(x).removeAlpha().raw().toBuffer()));
  let sum = 0, big = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { const d = Math.abs(a[i] - b[i]); sum += d; if (d > 24) big++; }
  return { t, mean: Math.round(1000 * sum / n) / 1000, off: Math.round(100000 * big / n) / 1000 };
}

const specs = [];
const off = list("--off"), sets = list("--set").map((kv) => { const [k, v] = kv.split("="); const [e, p] = k.split("."); return [e, p, v]; });
if (arg("--effects")) {
  let keys = list("--effects");
  if (keys[0] === "all") keys = await page.evaluate(() => window.E.EFFECT_KEYS);
  for (const effect of keys) for (const seed of (arg("--seeds", "1,500")).split(",").map(Number)) specs.push({ effect, seed, set: sets });
} else {
  for (const token of list("--tokens").length ? list("--tokens") : ["2", "4", "6", "7", "12", "18", "30", "34"])
    for (const transfers of arg("--transfers", "80").split(",")) specs.push({ token, transfers, off, set: sets, reroll: has("--reroll") });
}

const label = (s) => (s.effect ? `${s.effect}#${s.seed}` : `#${s.token}@${s.transfers}`);
const fmt = (r) => `cpu ${String(r.cpu).padStart(7)} ms${r.gpu !== undefined ? `  gpu ${String(r.gpu).padStart(6)} ms` : ""}${r.liveMedian !== undefined ? `  live x${live} ${String(r.liveMedian).padStart(5)} / ${String(r.liveP95).padStart(5)} ms  hitch ${String(r.hitch).padStart(5)}` : ""}  ${String(r.prims).padStart(4)} prims ${String(r.kb).padStart(4)} KB ${String(r.anims).padStart(4)} anims ${String(r.promoted).padStart(3)} promoted`;

try {
  for (const s of specs) {
    /* --diff-only: skip the timing, which is most of a run, when all that
       is asked is whether a change moved pixels. */
    const e = has("--diff-only") ? {} : await run("E", s);
    const row = { case: label(s), engine: e };
    if (baseDir) {
      row.base = has("--diff-only") ? {} : await run("B", s);
      row.diff = [];
      for (const t of times) row.diff.push(await diff(s, t));
    }
    if (has("--json")) { console.log(JSON.stringify(row)); continue; }
    if (!baseDir) { console.log(`${label(s).padEnd(22)} ${fmt(e)}  [${e.on.join(" ")}]`); continue; }
    if (!has("--diff-only")) {
      console.log(`${label(s).padEnd(22)} base ${fmt(row.base)}`);
      console.log(`${"".padEnd(22)} new  ${fmt(e)}`);
    } else console.log(label(s));
    console.log(`${"".padEnd(22)} diff ${row.diff.map((d) => `t=${d.t}: mean ${d.mean} off ${d.off}%`).join("   ")}`);
  }
} finally {
  await browser.close();
  srv.close();
}
