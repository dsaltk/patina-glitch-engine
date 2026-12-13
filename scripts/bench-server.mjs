/* A benchmark page for the browser people actually have.
 *
 * svg-perf.mjs drives Playwright's Chromium, which is the right tool for an
 * A/B on one machine and the wrong one for "does this lag a visitor": under
 * WSL it reaches the GPU through Mesa's D3D12 layer, and headless has no
 * vsync, no tab, no other pages. This serves the same engine bundle to a real
 * browser — open it by hand, or drive it with Claude in Chrome — and measures
 * there.
 *
 *   node scripts/bench-server.mjs            # http://localhost:8787
 *   PORT=9000 ART=../decayprojesi node scripts/bench-server.mjs
 *
 * In the page:
 *
 *   await B.one({ kind: "iso", effect: "byteBend", seed: 3 })
 *   await B.one({ kind: "token", token: 12, transfers: 80, mode: "img" })
 *   B.start("iso")            // runs in the background; poll B.state
 *   B.start("tokens") / B.start("page")
 *
 * Every result is POSTed back and appended to OUT (default
 * preview/bench-chrome.jsonl), so a long suite survives the tab.
 *
 * What is measured, per composition, exactly as svg-perf.mjs does:
 *   first   ms from inserting the SVG to the second rAF
 *   hitch   the longest rAF gap while the first raster lands (3 s)
 *   median / p95 / worst   rAF gaps over `seconds` of SMIL after that
 * `mode: "img"` embeds the SVG as an <img>, which is how a marketplace shows
 * a tokenURI: no DOM, no per-element promotion, one raster for the lot.
 */

import { build } from "esbuild";
import http from "node:http";
import sharp from "sharp";
import { appendFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ART = process.env.ART ?? join(ROOT, "../decayprojesi");
const OUT = process.env.OUT ?? join(ROOT, "preview/bench-chrome.jsonl");
const PORT = Number(process.env.PORT ?? 8787);
const W = 360, H = 475;

const ENTRY = `
import { buildSVG } from "./src/svg/build.ts";
import * as core from "./src/core/index.ts";
window.P = { buildSVG, ...core };
`;

/* Rebuilt per request for the bundle, so an engine edit is one reload away. */
async function bundle() {
  const b = await build({ stdin: { contents: ENTRY, resolveDir: ROOT, loader: "ts" }, bundle: true, format: "iife", write: false, target: ["es2022"], logLevel: "warning" });
  return b.outputFiles[0].text;
}

const artCache = new Map();
async function art(n) {
  if (!artCache.has(n)) {
    const file = join(ART, `patin${n}.png`);
    if (!existsSync(file)) return null;
    /* The format the contract stores: 360 x 475, 16-colour palette PNG. */
    const png = await sharp(file).flatten({ background: "#0a0a0f" }).resize(W, H, { kernel: "lanczos3" })
      .png({ compressionLevel: 9, palette: true, colours: 16, dither: 0 }).toBuffer();
    artCache.set(n, png);
  }
  return artCache.get(n);
}

const PAGE = String.raw`<!doctype html><meta charset="utf-8"><title>patina bench</title>
<style>body{margin:0;background:#111;color:#9a9;font:12px monospace}#hud{position:fixed;right:8px;top:8px;z-index:9;background:#000a;padding:6px;white-space:pre}#stage{display:flex;flex-wrap:wrap;gap:4px;padding:4px}</style>
<div id="hud">idle</div><div id="stage"></div>
<script src="/bundle.js"></script>
<script>
const W = ${W}, H = ${H};
const raf = () => new Promise((r) => requestAnimationFrame(r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hud = (s) => { document.getElementById("hud").textContent = s; };
const stage = document.getElementById("stage");
const images = new Map();
async function image(piece) {
  if (!images.has(piece)) {
    const buf = await (await fetch("/art/" + piece)).arrayBuffer();
    let bin = ""; const u = new Uint8Array(buf);
    for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    images.set(piece, "data:image/png;base64," + btoa(bin));
  }
  return images.get(piece);
}

/* One effect alone, with parameters an Extreme roll actually produced for
   it: the seed walks until a roll switches the effect on. */
function isolated(effect, seed) {
  const P = window.P;
  for (let s = seed, tries = 0; tries < 4000; s++, tries++) {
    const e = P.generateLevel(3, P.mulberry32(s * 2654435761 >>> 0));
    if (e[effect] && e[effect].enabled) {
      const out = P.initEffects();
      out[effect] = { enabled: true, params: { ...e[effect].params } };
      return { effects: out, rolledAt: s };
    }
  }
  const out = P.initEffects();
  out[effect].enabled = true;
  return { effects: out, rolledAt: -1 };
}

function compose(spec) {
  const P = window.P;
  if (spec.kind === "iso") {
    const r = isolated(spec.effect, spec.seed ?? 1);
    for (const [k, v] of Object.entries(spec.set ?? {})) r.effects[spec.effect].params[k] = v;
    return { effects: r.effects, only: [spec.effect], note: "rolled@" + r.rolledAt };
  }
  if (spec.kind === "pristine") return { effects: P.initEffects() };
  if (spec.kind === "chaos") return { effects: P.generateChaos(P.mulberry32(Number(spec.chaos) * 7919)) };
  const seed = P.tokenSeed(Number(spec.token)), n = Number(spec.transfers), lvl = P.severityFor(n);
  const effects = spec.model === "reroll" ? P.rerollForToken(seed, n, lvl) : P.generateForToken(seed, n, lvl);
  for (const k of spec.off ?? []) if (effects[k]) effects[k] = { ...effects[k], enabled: false };
  return { effects };
}

async function svgFor(spec) {
  const P = window.P;
  const c = compose(spec);
  const img = await image(spec.piece ?? 1);
  let svg = P.buildSVG({ image: img, width: W, height: H, effects: c.effects, only: c.only, bloom: spec.bloom });
  for (const p of spec.patches ?? []) svg = new Function("s", "return (" + p + ")(s)")(svg);
  return { svg, on: Object.keys(c.effects).filter((k) => c.effects[k].enabled), note: c.note };
}

function mount(svg, mode, display) {
  const host = document.createElement("div");
  let el;
  if (mode === "img") {
    el = document.createElement("img");
    el.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  } else {
    host.innerHTML = svg;
    el = host.firstElementChild;
  }
  el.setAttribute("width", String(Math.round(display * W / H)));
  el.setAttribute("height", String(display));
  stage.appendChild(host);
  return el;
}

function stats(gaps) {
  const g = [...gaps].sort((a, b) => a - b);
  const at = (q) => Math.round(10 * (g[Math.min(g.length - 1, Math.floor(g.length * q))] ?? 0)) / 10;
  /* An occluded or background tab ticks rAF once a second: such a run measured
     the throttle, not the picture, and must be thrown away. */
  const throttled = g.filter((x) => x > 990 && x < 1020).length >= 2 || document.hidden;
  return { frames: g.length, median: at(0.5), p95: at(0.95), worst: at(1), over50: g.filter((x) => x > 50).length, throttled };
}

async function measure(spec) {
  const mode = spec.mode ?? "inline", display = spec.display ?? 800, seconds = spec.seconds ?? 2.5, settle = spec.settle ?? 3;
  const { svg, on, note } = await svgFor(spec);
  stage.innerHTML = "";
  await raf(); await sleep(150); await raf();
  const t0 = performance.now();
  const el = mount(svg, mode, display);
  if (mode === "img") await el.decode().catch(() => {});
  await raf(); await raf();
  const first = performance.now() - t0;
  let hitch = 0;
  for (let prev = performance.now(), end = prev + settle * 1000; performance.now() < end;) {
    await raf();
    const now = performance.now();
    hitch = Math.max(hitch, now - prev);
    prev = now;
  }
  const gaps = [];
  for (let last = performance.now(), end = last + seconds * 1000; last < end;) {
    await raf();
    const now = performance.now();
    gaps.push(now - last);
    last = now;
  }
  return {
    spec, mode, display, dpr: devicePixelRatio, on, note, hidden: document.hidden,
    prims: (svg.match(/<fe[A-Z]\w*/g) ?? []).length, kb: Math.round(svg.length / 1024),
    anims: (svg.match(/<animate/g) ?? []).length, promoted: (svg.match(/will-change/g) ?? []).length,
    filters: (svg.match(/<filter\b/g) ?? []).length, masks: (svg.match(/<mask\b/g) ?? []).length,
    first: Math.round(first), hitch: Math.round(hitch), ...stats(gaps),
  };
}

/* What one full frame costs to rasterise, away from the compositor: the SVG as
   an image drawn into a canvas and read back, which forces the whole filter
   graph to run to completion. rAF cannot see this on a fast GPU, where raster
   happens off the main thread and every composition "runs" at the display's
   rate. gpu: an accelerated canvas (the filters run in Skia on the GPU, as on
   screen); cpu: a software canvas, the proxy for a machine without one. This
   reads pixels to TIME the renderer, in the harness only: nothing here is
   engine code. */
async function raster(spec) {
  const display = spec.display ?? 800, reps = spec.reps ?? 5;
  const { svg, on, note } = await svgFor(spec);
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  img.src = url;
  await img.decode();
  const h = Math.round(display * devicePixelRatio), w = Math.round(h * W / H);
  /* A canvas is demoted to software after its first readback, so the GPU
     figure takes a fresh canvas per repetition. Yields between repetitions
     (a message, not a timer: timers are throttled in an occluded tab) so a
     ten-second software frame does not freeze the page for a minute. */
  const tick = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  const once = (opts) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const ctx = c.getContext("2d", opts);
    const t0 = performance.now();
    ctx.drawImage(img, 0, 0, w, h);
    ctx.getImageData(0, 0, 1, 1);
    return performance.now() - t0;
  };
  const time = async (opts, n) => {
    const t = [];
    for (let i = 0; i < n; i++) { t.push(once(opts)); await tick(); }
    const rest = (t.length > 1 ? t.slice(1) : t).sort((x, y) => x - y);
    return { first: Math.round(t[0] * 10) / 10, median: Math.round(rest[Math.floor(rest.length / 2)] * 10) / 10 };
  };
  const gpu = await time({}, reps);
  /* Software: twice is enough to drop the warm-up, and a slow one only once. */
  let cpu = null;
  if (spec.cpu !== false) {
    const c1 = once({ willReadFrequently: true }); await tick();
    cpu = c1 > 3000 ? { first: Math.round(c1), median: Math.round(c1) } : { first: Math.round(c1 * 10) / 10, median: Math.round(once({ willReadFrequently: true }) * 10) / 10 };
  }
  URL.revokeObjectURL(url);
  return { spec, mode: "raster", display, dpr: devicePixelRatio, px: w * h, on, note,
    prims: (svg.match(/<fe[A-Z]\w*/g) ?? []).length, kb: Math.round(svg.length / 1024),
    gpuFirst: gpu.first, gpu: gpu.median, cpuFirst: cpu && cpu.first, cpu: cpu && cpu.median };
}

/* N copies of one composition on a page: amplifies the per-frame main-thread
   cost (SMIL ticks, style, paint, commit) that one copy hides under vsync. */
async function multi(spec) {
  const display = spec.display ?? 400, copies = spec.copies ?? 8, mode = spec.mode ?? "inline";
  const { svg, on } = await svgFor(spec.base);
  stage.innerHTML = "";
  await raf(); await sleep(150);
  const t0 = performance.now();
  for (let i = 0; i < copies; i++) mount(mode === "inline" ? svg.replace(/(id="|url\(#|href="#)/g, "$1c" + i + "_") : svg, mode, display);
  await raf(); await raf();
  const first = performance.now() - t0;
  let hitch = 0;
  for (let prev = performance.now(), end = prev + 3000; performance.now() < end;) {
    await raf(); const now = performance.now(); hitch = Math.max(hitch, now - prev); prev = now;
  }
  const gaps = [];
  for (let last = performance.now(), end = last + 2500; last < end;) {
    await raf(); const now = performance.now(); gaps.push(now - last); last = now;
  }
  return { spec, mode, display, copies, dpr: devicePixelRatio, on, anims: (svg.match(/<animate/g) ?? []).length, promoted: (svg.match(/will-change/g) ?? []).length, first: Math.round(first), hitch: Math.round(hitch), ...stats(gaps) };
}

/* Several tokens on one page: what a gallery costs, and where layer memory
   (not frame time) is what breaks. */
async function page(spec) {
  const display = spec.display ?? 400, mode = spec.mode ?? "inline";
  stage.innerHTML = "";
  await raf(); await sleep(150);
  const t0 = performance.now();
  let prims = 0, kb = 0;
  for (const t of spec.tokens) {
    const { svg } = await svgFor({ kind: "token", token: t, transfers: spec.transfers, model: spec.model, piece: spec.pieceOf ? spec.pieceOf[t] : t });
    prims += (svg.match(/<fe[A-Z]\w*/g) ?? []).length; kb += Math.round(svg.length / 1024);
    mount(svg, mode, display);
  }
  await raf(); await raf();
  const first = performance.now() - t0;
  let hitch = 0;
  for (let prev = performance.now(), end = prev + 4000; performance.now() < end;) {
    await raf(); const now = performance.now(); hitch = Math.max(hitch, now - prev); prev = now;
  }
  const gaps = [];
  for (let last = performance.now(), end = last + 3000; last < end;) {
    await raf(); const now = performance.now(); gaps.push(now - last); last = now;
  }
  return { spec, mode, display, dpr: devicePixelRatio, hidden: document.hidden, prims, kb, first: Math.round(first), hitch: Math.round(hitch), ...stats(gaps) };
}

async function post(tag, r) {
  await fetch("/result", { method: "POST", body: JSON.stringify({ tag, ua: navigator.userAgent, ...r }) }).catch(() => {});
}

const SUITES = {
  /* Every effect alone, two rolls each, in the DOM and as an image. */
  iso: () => {
    const P = window.P, out = [];
    out.push({ kind: "pristine" }, { kind: "pristine", mode: "img" });
    for (const effect of P.EFFECT_KEYS) for (const seed of [1, 500]) for (const mode of ["inline", "img"]) out.push({ kind: "iso", effect, seed, mode });
    return out;
  },
  /* Whole tokens along the arc, as the website draws them (progressive). */
  tokens: () => {
    const out = [];
    for (const token of [2, 4, 6, 7, 12, 18, 30, 34]) for (const transfers of [10, 30, 60, 80, 110]) for (const mode of ["inline", "img"]) out.push({ kind: "token", token, transfers, mode, piece: token });
    return out;
  },
  /* One full frame's raster cost, every effect alone and whole tokens. Needs
     no rAF, so it runs in an occluded tab too. */
  raster: () => {
    const P = window.P, out = [{ kind: "pristine", raster: true }];
    for (const effect of P.EFFECT_KEYS) for (const seed of [1, 500, 900]) out.push({ kind: "iso", effect, seed, raster: true });
    for (const token of [2, 4, 6, 7, 12, 18, 30, 34]) for (const transfers of [30, 80, 110]) out.push({ kind: "token", token, transfers, piece: token, raster: true });
    return out;
  },
  /* Eight copies of each effect alone: its per-frame cost when it animates. */
  multi: () => {
    const P = window.P, out = [{ kind: "multi", base: { kind: "pristine" } }];
    for (const effect of P.EFFECT_KEYS) out.push({ kind: "multi", base: { kind: "iso", effect, seed: 1 } });
    return out;
  },
  /* The same tokens under the old per-transfer re-roll (rerollForToken), which
     no PATINA token renders any more: kept to compare against older numbers. */
  reroll: () => {
    const out = [];
    for (const token of [2, 4, 6, 7, 12, 18]) for (const transfers of [30, 60, 80]) for (const mode of ["inline", "img"]) out.push({ kind: "token", token, transfers, mode, piece: token, model: "reroll" });
    return out;
  },
};

window.B = {
  state: { running: false, done: 0, total: 0, last: null, results: [], error: null },
  one: measure, page, raster, multi, svgFor, compose,
  async run(tag, specs) {
    const st = this.state;
    Object.assign(st, { running: true, done: 0, total: specs.length, results: [], error: null, tag });
    try {
      for (const spec of specs) {
        hud(tag + " " + (st.done + 1) + "/" + st.total + "\n" + JSON.stringify(spec));
        const r = spec.kind === "page" ? await page(spec) : spec.kind === "multi" ? await multi(spec) : spec.raster ? await raster(spec) : await measure(spec);
        st.results.push(r); st.last = r; st.done++;
        await post(tag, r);
      }
    } catch (e) { st.error = String(e && e.stack || e); }
    st.running = false;
    hud(tag + " done " + st.done + "/" + st.total + (st.error ? "\n" + st.error : ""));
  },
  start(name, tag) { this.run(tag ?? name, SUITES[name]()); return SUITES[name]().length; },
  startPages(tag = "page") {
    const specs = [];
    for (const transfers of [30, 80]) for (const n of [4, 8, 16]) for (const mode of ["inline", "img"]) specs.push({ kind: "page", tokens: Array.from({ length: n }, (_, i) => i + 1), transfers, mode });
    this.run(tag, specs); return specs.length;
  },
  /* Compact rows for reading back through a tool call. */
  table() {
    return this.state.results.map((r) => r.mode === "raster" ? [(r.spec.effect ?? r.spec.kind + (r.spec.token ?? "")) + "#" + (r.spec.seed ?? r.spec.transfers ?? ""), "gpu", r.gpuFirst, r.gpu, "cpu", r.cpuFirst, r.cpu, r.prims].join(" ") : r.spec.kind === "multi" ? [(r.spec.base.effect ?? r.spec.base.kind) + "x" + r.copies, r.first, r.hitch, r.median, r.p95, r.worst, r.throttled ? "THROTTLED" : ""].join(" ") : [r.spec.kind === "iso" ? r.spec.effect + "#" + r.spec.seed : r.spec.kind === "page" ? "page" + r.spec.tokens.length + "@" + r.spec.transfers : r.spec.kind + (r.spec.token ?? "") + "@" + (r.spec.transfers ?? ""), r.mode, r.first, r.hitch, r.median, r.p95, r.worst, r.prims, r.kb, r.promoted ?? "", r.anims ?? ""].join(" ")).join("\n");
  },
};
hud("ready  dpr " + devicePixelRatio + "\nB.start('iso' | 'tokens' | 'reroll'), B.startPages()");
</script>`;

mkdirSync(dirname(OUT), { recursive: true });
http.createServer(async (q, r) => {
  try {
    const url = new URL(q.url, "http://x");
    if (url.pathname === "/") { r.setHeader("content-type", "text/html"); return r.end(PAGE); }
    if (url.pathname === "/bundle.js") { r.setHeader("content-type", "text/javascript"); r.setHeader("cache-control", "no-store"); return r.end(await bundle()); }
    if (url.pathname.startsWith("/art/")) {
      const png = await art(Number(url.pathname.slice(5)));
      if (!png) { r.statusCode = 404; return r.end(); }
      r.setHeader("content-type", "image/png"); return r.end(png);
    }
    if (url.pathname === "/result" && q.method === "POST") {
      let body = ""; for await (const c of q) body += c;
      appendFileSync(OUT, body.replace(/\n/g, " ") + "\n");
      return r.end("ok");
    }
    r.statusCode = 404; r.end();
  } catch (e) { r.statusCode = 500; r.end(String(e)); }
}).listen(PORT, () => console.log(`bench: http://localhost:${PORT}  ->  ${OUT}`));
