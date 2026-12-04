/* The test artwork for scripts that render a token in a browser: the format the
 * contract stores (360 x 475, 16-colour palette PNG), from a stand-in painting
 * or, with ART=<dir> PIECE=<file>, from a real piece. */

import sharp from "sharp";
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
