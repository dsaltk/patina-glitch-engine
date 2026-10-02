/* Writes a token's animation_url page as a standalone file, the way the
 * contract is meant to assemble it, and is the reference for that assembly.
 *
 *   node scripts/animation-page.mjs --token 12 --transfers 30
 *   node scripts/animation-page.mjs --token 12 --transfers 30 --svg-only
 *
 * The page is self-contained: no network. The engine travels gzipped and
 * base64'd, exactly the bytes in dist/animation.min.js.gz, and is inflated in
 * the browser with DecompressionStream before it runs. Then mount() puts the
 * SVG up at once and swaps in the WebGPU canvas if the viewer can run it.
 *
 * Open the result in a browser with WebGPU (Chrome, Edge, Safari 26, Firefox
 * on Windows) to see the GPU path; anywhere else shows the SVG. ART=<dir>
 * PIECE=<file> uses a real artwork; otherwise the stand-in painting.
 */

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { ROOT, W, H, artwork } from "./gpu-harness.mjs";

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };

const core = await import(join(ROOT, "dist/core/index.js"));

/** The page, given the gzipped engine and the token's inputs. Every value it
 *  interpolates is a number or base64, so nothing needs escaping. */
export function animationHTML({ engineGz, seed, transfers, image, width, height, svgOnly = false }) {
  return `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<style>html,body{margin:0;height:100%;background:#0a0a0f}#a{width:100vw;height:100vh}</style></head>` +
    `<body><div id="a"></div><script>(async()=>{` +
    `const b=Uint8Array.from(atob("${engineGz.toString("base64")}"),c=>c.charCodeAt(0));` +
    `const js=await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).text();` +
    /* A script element, not eval: the bundle opens with "use strict", and
       strict eval keeps its global to itself. */
    `const s=document.createElement("script");s.textContent=js;document.head.appendChild(s);` +
    `PatinaGlitch.mount(document.getElementById("a"),{seed:${seed},transfers:${transfers},` +
    `image:"${image}",width:${width},height:${height}${svgOnly ? ",svgOnly:true" : ""}});` +
    `})()</script></body></html>`;
}

const token = Number(arg("--token", "1"));
const transfers = Number(arg("--transfers", "10"));
const engineGz = await readFile(join(ROOT, "dist/animation.min.js.gz"));
const html = animationHTML({
  engineGz, seed: core.tokenSeed(token), transfers, image: await artwork(), width: W, height: H,
  svgOnly: argv.includes("--svg-only"),
});
await mkdir(join(ROOT, "preview"), { recursive: true });
const out = join(ROOT, "preview", `animation-${token}@${transfers}.html`);
await writeFile(out, html);
console.log(`${out}  ${(html.length / 1024).toFixed(1)} KB`);
