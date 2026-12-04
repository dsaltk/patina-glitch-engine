/* Phase 0, part D — PNG tuning for flat-palette artwork.

   The source turned out to be flat-colour illustration (25 unique colours, hard
   edges, no photographic gradient), not a photograph. That inverts the usual
   format ranking: DCT codecs ring badly on hard edges, while a palette PNG is
   effectively lossless and tiny. Since the decoder gate already limits us to
   PNG and JPEG, this finds the cheapest PNG that stays visually exact.

   The variable that matters most is the resize kernel. Lanczos downscaling
   invents thousands of intermediate colours along every edge, which is what
   forces a large palette; nearest-neighbour preserves the original palette
   exactly at the cost of aliasing. */

import sharp from "sharp";
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const SRC = process.env.SRC ?? "../../../patina-website/public/hero.png";
const OUT = "out/png";
const BACKDROP = "#0a0a0f";

const EDGES = [450, 640, 800];
const KERNELS = ["lanczos3", "mitchell", "nearest"];
const PALETTES = [0, 256, 128, 64, 32];

const GAS_PER_BYTE = 200n;
const EIP170 = 24576;
const GWEI = Number(process.env.GWEI ?? 0.5);
const ETH_USD = Number(process.env.ETH_USD ?? 3000);
const usd = (b) => (Number(BigInt(b) * GAS_PER_BYTE) * GWEI * 1e-9 * ETH_USD).toFixed(2);

const src = () => sharp(SRC).flatten({ background: BACKDROP });

function psnr(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; sum += d * d; }
  const mse = sum / a.length;
  return mse === 0 ? Infinity : 10 * Math.log10(65025 / mse);
}

async function colourCount(buf) {
  const { data } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const s = new Set();
  for (let i = 0; i < data.length; i += 3) s.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
  return s.size;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  console.log(`source: ${SRC}, ${await colourCount(await src().png().toBuffer())} unique colours\n`);

  const pad = (s, n) => String(s).padEnd(n);
  const lpad = (s, n) => String(s).padStart(n);
  console.log(
    pad("kernel", 10) + pad("dims", 10) + lpad("pal", 5) + lpad("KB", 8) +
    lpad("colours", 9) + lpad("PSNR", 10) + lpad("chunks", 8) + lpad("~USD", 8),
  );
  console.log("-".repeat(68));

  const rows = [];
  for (const kernel of KERNELS) {
    for (const edge of EDGES) {
      /* Reference for this (kernel, edge): the resized image before any
         quantization. PSNR here measures only what palette reduction cost,
         not what the resize cost. */
      const base = () => src().resize(edge, edge, { fit: "inside", withoutEnlargement: true, kernel });
      const ref = await base().removeAlpha().raw().toBuffer();

      for (const colours of PALETTES) {
        const buf = colours === 0
          ? await base().png({ compressionLevel: 9, palette: false }).toBuffer()
          : await base().png({ compressionLevel: 9, palette: true, colours, dither: 0 }).toBuffer();

        const got = await sharp(buf).flatten({ background: BACKDROP }).removeAlpha().raw().toBuffer();
        const p = psnr(ref, got);
        const n = await colourCount(buf);
        const name = `${kernel}_${edge}_p${colours}.png`;
        await writeFile(join(OUT, name), buf);
        rows.push({ kernel, edge, colours, bytes: buf.length, psnr: p, n });

        console.log(
          pad(kernel, 10) + pad(`${edge}`, 10) + lpad(colours || "none", 5) +
          lpad((buf.length / 1024).toFixed(1), 8) + lpad(n, 9) +
          lpad(Number.isFinite(p) ? p.toFixed(2) : "exact", 10) +
          lpad(Math.ceil(buf.length / EIP170), 8) + lpad("$" + usd(buf.length), 8),
        );
      }
      console.log("");
    }
  }

  const exact = rows.filter((r) => !Number.isFinite(r.psnr)).sort((a, b) => a.bytes - b.bytes);
  console.log("smallest pixel-exact encodes (palette reproduces the resized image perfectly):");
  for (const r of exact.slice(0, 6)) {
    console.log(`  ${pad(r.kernel, 10)} ${r.edge}px  pal=${String(r.colours || "none").padStart(4)}  ` +
      `${(r.bytes / 1024).toFixed(1)} KB  ${Math.ceil(r.bytes / EIP170)} chunk(s)  $${usd(r.bytes)}`);
  }
  if (!exact.length) console.log("  (none — every palette setting altered pixels)");

  console.log("\nnote: 'exact' is exact against its own resize. Nearest-neighbour keeps the");
  console.log("original palette but aliases hard edges; judge that by eye, not by PSNR.");

  await writeFile("out/png-opt.json", JSON.stringify(rows, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
