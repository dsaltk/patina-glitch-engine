/* How expensive the canonical SVG is to paint, in the browser people have.
 *
 * Runs the full Chromium build (not Playwright's headless shell, which paints
 * filters far faster than anything a visitor runs; see CLAUDE.md) and, per
 * composition, measures:
 *
 *   first   ms from inserting the SVG to the second painted frame
 *   frame   median and worst rAF interval over a few seconds of SMIL
 *   prims   filter primitives in the markup, and its size
 *
 *   node scripts/svg-perf.mjs                          extreme tokens 1-8 at 80 transfers
 *   node scripts/svg-perf.mjs --tokens 3,12 --transfers 60,120
 *   node scripts/svg-perf.mjs --chaos 1,2,3
 *   node scripts/svg-perf.mjs --token 12 --transfers 90 --ablate   cost of each layer
 *   node scripts/svg-perf.mjs --token 12 --set mapCollage.look=0 --off crtStatic   a variant
 *
 * CHROME=<path> picks the browser; ART / PIECE pick the artwork (see
 * scripts/artwork.mjs); GPU=1 rasterises on the GPU (see below). Absolute numbers depend on the machine; compare runs.
 */

import { chromium } from "playwright";
import { build } from "esbuild";
import http from "node:http";
import { readFileSync } from "node:fs";
import { artwork, ROOT, W, H } from "./artwork.mjs";

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const has = (n) => argv.includes(n);
const seconds = Number(arg("--seconds", "3"));
const display = Number(arg("--display", "640"));

const ENTRY = `
import { buildSVG } from "./src/svg/build.ts";
import { generateForToken, severityFor, tokenSeed, mulberry32, generateChaos } from "./src/core/index.ts";
window.P = { buildSVG, generateForToken, severityFor, tokenSeed, mulberry32, generateChaos };
`;

/* Which effect a top-level element belongs to. */
const KEY_OF = `(el) => {
  if (el.getAttribute("data-l")) return el.getAttribute("data-l");
  for (const at of ["clip-path", "filter", "mask", "fill"]) {
    const m = /url\\(#([a-zA-Z]+)/.exec(el.getAttribute(at) ?? "");
    if (m) return m[1] === "glitchLook" || m[1] === "glitchMain" ? "base" : m[1];
  }
  if (el.getAttribute("href") === "#mirPic") return "base";
  if (el.tagName === "rect" && (el.getAttribute("fill") ?? "").startsWith("#")) return "base";
  return el.tagName;
}`;

/* Candidate optimisations, as string patches on the finished SVG, so one
   can be timed and pixel-diffed before it is written into the emitters
   (and mirrored in patina-contracts). */
const PATCHES = {
  /* The look filters' region: 160% x 120% of the frame, evaluated, then
     clipped away by the viewport. */
  /* Nothing: the noise floor of the diff. */
  none: (s) => s,
  /* No SMIL at all: what a frame costs when nothing invalidates it. */
  static: (s) => s.replace(/<animate(Transform)?\b[^>]*\/>/g, "").replace(/<animate(Transform)?\b[^>]*>[\s\S]*?<\/animate(Transform)?>/g, ""),
  /* The base picture on its own promoted layer, so animation elsewhere
     cannot invalidate its raster. */
  promote: (s) => s.replace(/(<\/defs>[\s\S]*?)(<use href="#srcImg"[^>]*\/>)/, '$1<g style="will-change:transform">$2</g>'),
  /* Every lane's laneLook lifted to one wrapper per run of lanes. */
  lanes: (s) => {
    let out = s.replaceAll('<g filter="url(#laneLook)"><use href="#srcImg"/></g>', '<use href="#srcImg"/>');
    const i = out.indexOf("</defs>");
    return out.slice(0, i + 7) + out.slice(i + 7).replace(/(<g clip-path="url\(#(meltDrip|meltStreams|staircase|mapCollage)_[^"]*\)">[\s\S]*?)(?=\n  <g data-l|<g data-l|$)/g, (m) => m);
  },
  /* One promoted layer per effect, and the lane look lifted from every
     lane onto that effect's layer: animation in one effect re-rasters only
     that effect, and the melt family evaluates its look once, not per
     lane. */
  layers: (s) => {
    const doc = new DOMParser().parseFromString(s, "image/svg+xml");
    const root = doc.documentElement;
    const NS = "http://www.w3.org/2000/svg";
    const keyOf = (el) => {
      if (el.getAttribute("data-l")) return el.getAttribute("data-l");
      for (const at of ["clip-path", "filter", "mask", "fill"]) {
        const m = /url\(#([a-zA-Z]+)/.exec(el.getAttribute(at) ?? "");
        if (m) return m[1] === "glitchLook" || m[1] === "glitchMain" ? "base" : m[1];
      }
      const h = el.getAttribute("href");
      if (h === "#mirPic") return "base";
      if (el.tagName === "rect" && el.getAttribute("fill")?.startsWith("#")) return "base";
      return el.tagName;
    };
    const kids = [...root.children].filter((c) => c.tagName !== "defs");
    const runs = [];
    for (const c of kids) {
      const k = keyOf(c);
      if (runs.length && runs.at(-1).k === k) runs.at(-1).els.push(c);
      else runs.push({ k, els: [c] });
    }
    const LANES = ["meltDrip", "meltStreams", "staircase", "mapCollage"];
    for (const r of runs) {
      const wrap = doc.createElementNS(NS, "g");
      wrap.setAttribute("style", "will-change:transform");
      r.els[0].before(wrap);
      let inner = wrap;
      if (LANES.includes(r.k) && s.includes('id="laneLook"')) {
        inner = doc.createElementNS(NS, "g");
        inner.setAttribute("filter", "url(#laneLook)");
        wrap.append(inner);
      }
      for (const e of r.els) {
        inner.append(e);
        if (inner !== wrap) {
          for (const g of [...e.querySelectorAll('g[filter="url(#laneLook)"]')]) g.replaceWith(...g.childNodes);
        }
        if (r.k !== "base") for (const g of [e, ...e.querySelectorAll('[style*="will-change"]')]) {
          const st = g.getAttribute("style");
          if (st && st.includes("will-change")) {
            const rest = st.replace(/will-change:\s*transform;?/, "");
            if (rest) g.setAttribute("style", rest); else g.removeAttribute("style");
          }
        }
      }
    }
    return new XMLSerializer().serializeToString(doc);
  },
  /* Each promoted, animated lane clipped (inside its own moving content) to
     the strip it can ever show through its window: the window, pulled back
     by every translate between the window and the content, swept over the
     animation's range. The layer then holds that strip, not the frame. */
  strips: (s) => {
    const doc = new DOMParser().parseFromString(s, "image/svg+xml");
    const root = doc.documentElement;
    const NS = "http://www.w3.org/2000/svg";
    const defs = root.querySelector("defs");
    const tr = (el) => {
      const m = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/.exec(el.getAttribute("transform") ?? "");
      return m ? [Number(m[1]), Number(m[2])] : [0, 0];
    };
    let n = 0;
    for (const g of [...root.querySelectorAll('g[style*="will-change:transform"]')]) {
      const at = [...g.children].find((c) => c.tagName === "animateTransform" && c.getAttribute("type") === "translate");
      if (!at) continue;
      const vals = at.getAttribute("values").split(";").map((v) => v.split(/[ ,]+/).map(Number));
      const minX = Math.min(...vals.map((v) => v[0])), maxX = Math.max(...vals.map((v) => v[0]));
      const minY = Math.min(...vals.map((v) => v[1] ?? 0)), maxY = Math.max(...vals.map((v) => v[1] ?? 0));
      /* The window, and the translates between it and this group. */
      let ox = 0, oy = 0, win = null;
      for (let e = g.parentElement; e && e !== root; e = e.parentElement) {
        const cp = /url\(#([^)]+)\)/.exec(e.getAttribute("clip-path") ?? "");
        if (cp) { win = doc.getElementById(cp[1])?.querySelector("rect"); break; }
        const [tx, ty] = tr(e); ox += tx; oy += ty;
      }
      if (!win) continue;
      const wx = Number(win.getAttribute("x") ?? 0), wy = Number(win.getAttribute("y") ?? 0);
      const ww = Number(win.getAttribute("width")), wh = Number(win.getAttribute("height"));
      const pad = 2;
      const x0 = wx - ox - maxX - pad, x1 = wx + ww - ox - minX + pad;
      const y0 = wy - oy - maxY - pad, y1 = wy + wh - oy - minY + pad;
      const id = "strip" + n++;
      const cp = doc.createElementNS(NS, "clipPath");
      cp.setAttribute("id", id);
      const r = doc.createElementNS(NS, "rect");
      r.setAttribute("x", String(x0)); r.setAttribute("y", String(y0));
      r.setAttribute("width", String(x1 - x0)); r.setAttribute("height", String(y1 - y0));
      cp.append(r);
      defs.append(cp);
      const w = doc.createElementNS(NS, "g");
      w.setAttribute("clip-path", `url(#${id})`);
      for (const c of [...g.childNodes]) if (!(c.tagName && c.tagName.startsWith("animate"))) w.append(c);
      g.append(w);
    }
    return new XMLSerializer().serializeToString(doc);
  },
  /* strips, but the clip goes on every filtered group inside the lane
     (shifted by the translates between), since Chromium promotes those
     on their own and a clip on an ancestor does not shrink their layer;
     and every mask gets a frame-sized region in user space. */
  strips2: (s) => {
    const doc = new DOMParser().parseFromString(s, "image/svg+xml");
    const root = doc.documentElement;
    const NS = "http://www.w3.org/2000/svg";
    const defs = root.querySelector("defs");
    const [, , vw, vh] = root.getAttribute("viewBox").split(" ").map(Number);
    for (const m of root.querySelectorAll("mask")) {
      m.setAttribute("maskUnits", "userSpaceOnUse");
      m.setAttribute("x", "0"); m.setAttribute("y", "0");
      m.setAttribute("width", String(vw)); m.setAttribute("height", String(vh));
    }
    const tr = (el) => {
      const m = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/.exec(el.getAttribute("transform") ?? "");
      return m ? [Number(m[1]), Number(m[2])] : [0, 0];
    };
    let n = 0;
    for (const g of [...root.querySelectorAll('g[style*="will-change:transform"]')]) {
      const at = [...g.children].find((c) => c.tagName === "animateTransform" && c.getAttribute("type") === "translate");
      if (!at) continue;
      const vals = at.getAttribute("values").split(";").map((v) => v.split(/[ ,]+/).map(Number));
      const minX = Math.min(...vals.map((v) => v[0])), maxX = Math.max(...vals.map((v) => v[0]));
      const minY = Math.min(...vals.map((v) => v[1] ?? 0)), maxY = Math.max(...vals.map((v) => v[1] ?? 0));
      let ox = 0, oy = 0, win = null;
      for (let e = g.parentElement; e && e !== root; e = e.parentElement) {
        const cp = /url\(#([^)]+)\)/.exec(e.getAttribute("clip-path") ?? "");
        if (cp) { win = doc.getElementById(cp[1])?.querySelector("rect"); break; }
        const [tx, ty] = tr(e); ox += tx; oy += ty;
      }
      if (!win) continue;
      const wx = Number(win.getAttribute("x") ?? 0), wy = Number(win.getAttribute("y") ?? 0);
      const ww = Number(win.getAttribute("width")), wh = Number(win.getAttribute("height"));
      const pad = 2;
      const x0 = wx - ox - maxX - pad, x1 = wx + ww - ox - minX + pad;
      const y0 = wy - oy - maxY - pad, y1 = wy + wh - oy - minY + pad;
      const targets = [...g.querySelectorAll("g[filter], use")].filter((t) => !t.parentElement.closest("[filter]") || t.parentElement === g);
      for (const t of targets.length ? targets : [g]) {
        let dx = 0, dy = 0;
        for (let e = t.parentElement; e && e !== g; e = e.parentElement) { const [a, b] = tr(e); dx += a; dy += b; }
        if (t.tagName === "use") { const [a, b] = tr(t); if (a || b) continue; }
        const id = "strip" + n++;
        const cp = doc.createElementNS(NS, "clipPath");
        cp.setAttribute("id", id);
        const r = doc.createElementNS(NS, "rect");
        r.setAttribute("x", String(x0 - dx)); r.setAttribute("y", String(y0 - dy));
        r.setAttribute("width", String(x1 - x0)); r.setAttribute("height", String(y1 - y0));
        cp.append(r);
        defs.append(cp);
        t.setAttribute("clip-path", `url(#${id})`);
      }
    }
    return new XMLSerializer().serializeToString(doc);
  },
  /* Every mask clamped to the frame, in user space. */
  masks: (s) => s.replace(/<mask id="([^"]+)" maskContentUnits="userSpaceOnUse">/g, (m, id) => {
    const vb = /viewBox="0 0 (\d+) (\d+)"/.exec(s);
    return `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${vb[1]}" height="${vb[2]}" maskContentUnits="userSpaceOnUse">`;
  }),
  /* No promotion at all. */
  nowc: (s) => s.replaceAll(' style="will-change:transform"', "").replaceAll("will-change:transform;", "").replaceAll("will-change:transform", ""),
  region: (s) => s.replaceAll('x="-30%" y="-10%" width="160%" height="120%"', 'x="0" y="0" width="100%" height="100%"'),
};

async function measure({ spec, image, W, H, seconds, display, only, patches, still, mode, sets }) {
  const P = window.P;
  let effects;
  if (spec.chaos) effects = P.generateChaos(P.mulberry32(Number(spec.chaos) * 7919));
  else effects = P.generateForToken(P.tokenSeed(Number(spec.token)), Number(spec.transfers), P.severityFor(Number(spec.transfers)));
  /* --set / --off: one parameter or effect changed after the roll, so a
     variant (an effect's Old look, say) is timed on the same composition. */
  for (const [k, p, v] of sets) {
    if (!effects[k]) continue;
    effects[k] = p === "enabled" ? { ...effects[k], enabled: v === "true" } : { ...effects[k], params: { ...effects[k].params, [p]: isNaN(Number(v)) ? v : Number(v) } };
  }
  const on = Object.keys(effects).filter((k) => effects[k].enabled);
  let svg = P.buildSVG({ image, width: W, height: H, effects, only });
  for (const p of patches) svg = new Function("s", "return (" + p + ")(s)")(svg);
  const prims = (svg.match(/<fe[A-Z]\w*/g) ?? []).length;
  document.body.innerHTML = "";
  /* GC=1: collect the previous composition before timing this one, to tell
     a leak held by detached markup from one the renderer keeps itself. */
  if (window.gc) { window.gc(); await new Promise((r) => setTimeout(r, 300)); }
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  await raf();
  const t0 = performance.now();
  const host = document.createElement("div");
  let el;
  if (mode === "img") {
    /* As a page would embed it to keep it out of the DOM: an image. */
    el = document.createElement("img");
    el.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    el.width = Math.round(display * W / H);
    el.height = display;
    host.appendChild(el);
    document.body.appendChild(host);
    await el.decode().catch(() => {});
  } else {
    host.innerHTML = svg;
    el = host.firstElementChild;
    el.setAttribute("width", String(Math.round(display * W / H)));
    el.setAttribute("height", String(display));
    document.body.appendChild(host);
  }
  await raf();
  await raf();
  const first = performance.now() - t0;
  if (still !== undefined) {
    el.pauseAnimations();
    el.setCurrentTime(still);
    await raf();
    await raf();
    return { on, prims, kb: Math.round(svg.length / 1024), first: Math.round(first) };
  }
  /* Let the first raster land before timing: what matters is the frame the
     piece keeps running at, not the one it opened with. */
  /* The settle is also where a new composition's first raster lands, and a
     page sees it as one long frame: the hitch a slider move costs. */
  const settleEnd = performance.now() + 3000;
  let hitch = 0;
  for (let prev = performance.now(); performance.now() < settleEnd;) {
    await raf();
    const now = performance.now();
    hitch = Math.max(hitch, now - prev);
    prev = now;
  }
  const gaps = [];
  let last = performance.now();
  const end = last + seconds * 1000;
  while (last < end) {
    await raf();
    const now = performance.now();
    gaps.push(now - last);
    last = now;
  }
  gaps.sort((a, b) => a - b);
  return {
    on, prims, kb: Math.round(svg.length / 1024), first: Math.round(first), hitch: Math.round(hitch),
    median: Math.round(gaps[Math.floor(gaps.length / 2)] ?? 0), worst: Math.round(gaps[gaps.length - 1] ?? 0),
    frames: gaps.length,
  };
}

const bundle = await build({ stdin: { contents: ENTRY, resolveDir: ROOT, loader: "ts" }, bundle: true, format: "iife", write: false, target: ["es2022"], logLevel: "warning" });
const image = await artwork();
const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#111}</style><body><script>${bundle.outputFiles[0].text}</script>`;
const srv = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(html); }).listen(0);
/* GPU=1 rasterises on the real GPU. Under WSL that goes through Mesa's
   D3D12 driver: run with GALLIUM_DRIVER=d3d12 and, to pick an adapter,
   MESA_D3D12_DEFAULT_ADAPTER_NAME=NVIDIA (or Intel, for an integrated
   GPU, which is the machine to tune for). Without it Chromium rasterises
   on the CPU and every filter costs ten to a hundred times more. */
const gpuArgs = (process.env.GC ? ["--js-flags=--expose-gc"] : []).concat(process.env.GPU ? [`--use-angle=${process.platform === "darwin" ? "metal" : "gl"}`, "--ignore-gpu-blocklist", "--enable-gpu-rasterization"] : []);
const browser = await chromium.launch({ channel: "chromium", executablePath: process.env.CHROME, headless: true, args: gpuArgs });
/* --dpr 2 measures a retina display: four times the pixels per frame. */
const page = await browser.newPage({ viewport: { width: Math.round(display * W / H) + 40, height: display + 40 }, deviceScaleFactor: Number(arg("--dpr", "1")) });
await page.goto(`http://localhost:${srv.address().port}/`);

const patchNames = arg("--patch") ? arg("--patch").split(",") : [];
/* "anim:<key>" keeps the SMIL of one top-level run (see keyOf in layers)
   and strips every other animation. */
const animOnly = (key) => `(s) => {
  const doc = new DOMParser().parseFromString(s, "image/svg+xml");
  const root = doc.documentElement;
  const keyOf = ${KEY_OF};
  for (const c of [...root.children]) {
    if (c.tagName === "defs") continue;
    if (keyOf(c) === ${JSON.stringify(key)}) continue;
    for (const a of [...c.querySelectorAll("animate, animateTransform")]) a.remove();
  }
  for (const a of [...root.querySelector("defs").querySelectorAll("animate, animateTransform")]) {
    const owner = a.closest("[id]");
    if (!owner || !owner.id.startsWith(${JSON.stringify(key)})) a.remove();
  }
  return new XMLSerializer().serializeToString(doc);
}`;
const patchSrc = patchNames.map((n) => {
  if (n.startsWith("anim:")) return animOnly(n.slice(5));
  /* "file:<path>": a module whose default export is a self-contained
     (svg) => svg, for one-off experiments that do not belong in PATCHES. */
  if (n.startsWith("file:")) return readFileSync(n.slice(5), "utf8").replace(/^[\s\S]*?export default\s+/, "");
  if (!PATCHES[n]) throw new Error(`no patch ${n}`);
  return PATCHES[n].toString();
});
const mode = arg("--mode", "inline");
const sets = [
  ...(arg("--set") ? arg("--set").split(",").map((kv) => { const [k, v] = kv.split("="); const [e, p] = k.split("."); return [e, p, v]; }) : []),
  ...(arg("--off") ? arg("--off").split(",").map((e) => [e, "enabled", "false"]) : []),
];
const run = (spec, only, patches = patchSrc, still) => page.evaluate(measure, { spec, image, W, H, seconds, display, only, patches, still, mode, sets });

/* Pixel difference between the unpatched and patched SVG at time t. */
async function diff(spec, t) {
  const shot = async (patches) => {
    await run(spec, undefined, patches, t);
    return page.$("body svg").then((e) => e.screenshot());
  };
  const sharp = (await import("sharp")).default;
  const pa = await shot([]), pb = await shot(patchSrc);
  if (has("--save")) {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(`${ROOT}/preview/svgdiff-${label(spec).replace(/[^\w@]/g, "")}-a.png`, pa);
    await writeFile(`${ROOT}/preview/svgdiff-${label(spec).replace(/[^\w@]/g, "")}-b.png`, pb);
  }
  const [a, b] = await Promise.all([pa, pb].map((x) => sharp(x).removeAlpha().raw().toBuffer()));
  let sum = 0, big = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const d = Math.abs(a[i] - b[i]);
    sum += d;
    if (d > 24) big++;
  }
  return { mean: sum / a.length, bigPct: (100 * big) / a.length };
}
const label = (s) => (s.chaos ? `chaos ${s.chaos}` : `#${s.token}@${s.transfers}`);

try {
  let specs;
  if (arg("--chaos")) specs = arg("--chaos").split(",").map((c) => ({ chaos: c }));
  else {
    const tokens = (arg("--tokens") ?? arg("--token") ?? "1,2,3,4,5,6,7,8").split(",");
    const trs = arg("--transfers", "80").split(",");
    specs = tokens.flatMap((t) => trs.map((tr) => ({ token: t, transfers: tr })));
  }
  for (const s of specs) {
    if (has("--trace")) {
      /* Where a frame's time goes, by trace event, summed over the run. */
      await browser.startTracing(page, { categories: ["disabled-by-default-devtools.timeline", "cc", "benchmark", "toplevel", "blink", "skia", "gpu", "viz", "disabled-by-default-skia"] });
      const r = await run(s);
      const buf = await browser.stopTracing();
      const ev = JSON.parse(buf.toString()).traceEvents ?? [];
      const tot = new Map();
      for (const e of ev) if (e.ph === "X" && e.dur) tot.set(e.name, (tot.get(e.name) ?? 0) + e.dur / 1000);
      console.log(`${label(s)}  frames ${r.frames}  median ${r.median} ms`);
      for (const [n, d] of [...tot].sort((a, b) => b[1] - a[1]).slice(0, Number(arg("--top", "30")))) console.log(`  ${d.toFixed(0).padStart(8)} ms  ${n}`);
      continue;
    }
    if (has("--diff")) {
      for (const t of arg("--t", "0.7,2.3").split(",").map(Number)) {
        const d = await diff(s, t);
        console.log(`${label(s).padEnd(12)} t=${t}  mean |diff| ${d.mean.toFixed(3)}  pixels off by >24: ${d.bigPct.toFixed(3)}%`);
      }
      continue;
    }
    let cdp = null, layers = [], painted = new Map();
    if (has("--layers")) {
      /* Which composited layers exist, and which get repainted, how often. */
      cdp = await page.context().newCDPSession(page);
      cdp.on("LayerTree.layerTreeDidChange", (e) => { if (e.layers) layers = e.layers; });
      cdp.on("LayerTree.layerPainted", (e) => {
        const p = painted.get(e.layerId) ?? { n: 0, px: 0 };
        p.n++; p.px += e.clip.width * e.clip.height;
        painted.set(e.layerId, p);
      });
      await cdp.send("LayerTree.enable");
    }
    const r = await run(s);
    if (cdp) {
      const area = layers.reduce((a, l) => a + l.width * l.height, 0);
      console.log(`  composited layers: ${layers.length}, total layer area ${(area / 1e6).toFixed(2)} Mpx`);
      if (has("--biggest")) {
        /* The largest layers, and the element each one is for. */
        const big = [...layers].sort((x, y) => y.width * y.height - x.width * x.height).slice(0, Number(arg("--biggest")));
        for (const l of big) {
          let what = "";
          if (l.backendNodeId) {
            try {
              const d = await cdp.send("DOM.describeNode", { backendNodeId: l.backendNodeId, depth: 0 });
              const at = d.node.attributes ?? [];
              what = `<${d.node.localName} ${at.join(" ").slice(0, 90)}>`;
            } catch { what = "?"; }
          }
          console.log(`    ${Math.round(l.width)}x${Math.round(l.height)}  ${what}`);
        }
      }
      const top = [...painted].sort((a, b) => b[1].px - a[1].px).slice(0, 8);
      for (const [id, p] of top) {
        const l = layers.find((x) => x.layerId === id);
        console.log(`    layer ${id} ${l ? `${Math.round(l.width)}x${Math.round(l.height)}` : "?"}  painted ${p.n}x, ${(p.px / 1e6).toFixed(2)} Mpx`);
      }
    }
    console.log(`${label(s).padEnd(12)} first ${String(r.first).padStart(6)} ms  hitch ${String(r.hitch).padStart(5)} ms  frame ${String(r.median).padStart(4)} / ${String(r.worst).padStart(5)} ms  ${String(r.prims).padStart(4)} prims  ${String(r.kb).padStart(5)} KB  [${r.on.join(" ")}]`);
    if (has("--ablate")) {
      for (const k of r.on) {
        const a = await run(s, r.on.filter((x) => x !== k));
        console.log(`   - ${k.padEnd(16)} first ${String(a.first).padStart(6)}  frame ${String(a.median).padStart(4)} / ${String(a.worst).padStart(5)}  (${a.first - r.first >= 0 ? "+" : ""}${a.first - r.first} / ${a.median - r.median >= 0 ? "+" : ""}${a.median - r.median})`);
      }
    }
  }
} finally {
  await browser.close();
  srv.close();
}
