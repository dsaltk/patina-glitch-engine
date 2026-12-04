/* Phase 0, part B — the byte budget.
   Encodes one representative artwork as WebP and AVIF across a grid of
   (edge, quality) and records bytes-per-pixel, so the on-chain resolution
   budget is measured rather than guessed.

   SSTORE2 costs 200 gas/byte, so bytes here translate directly to what a
   minter pays. EIP-170 caps a single contract at 24576 bytes, so the chunk
   count is part of the answer too. */

import sharp from "sharp";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const SRC = process.env.SRC ?? "../../../patina-website/public/hero.png";
const OUT = "out";

/* buildSVG paints the artwork over a <rect fill="#0a0a0f">, so alpha is
   composited against that backdrop no matter which format ships. Flattening
   here makes every encode start from identical pixels — otherwise JPEG (which
   has no alpha) is measured against a different image than WebP/PNG and the
   quality comparison is meaningless. quality.mjs flattens its reference the
   same way. */
export const BACKDROP = "#0a0a0f";
export const source = () => sharp(SRC).flatten({ background: BACKDROP });

/* quality.mjs must build its reference through this exact call. Resizing the
   source a second time by any other route (even to the same final dimensions)
   lands on a fractionally different scale factor, and on detailed content a
   sub-pixel shift is enough to drag a lossless encode down to ~36 dB. */
export const resized = (edge) =>
  source().resize(edge, edge, { fit: "inside", withoutEnlargement: true });

const EDGES = [450, 560, 640, 800, 1000];

/* All five are measured, not just the two that were shortlisted. The decoder
   gate in rasterize.mjs rejects webp and avif outright, so jpeg and png are the
   real candidates and the webp/avif rows exist to price what that costs. */
const FORMATS = [
  { fmt: "webp", ext: "webp", qs: [60, 70, 80], enc: (p, q) => p.webp({ quality: q, effort: 6 }) },
  { fmt: "avif", ext: "avif", qs: [40, 50, 60], enc: (p, q) => p.avif({ quality: q, effort: 6 }) },
  { fmt: "jpeg", ext: "jpg", qs: [70, 80, 85, 90, 95], enc: (p, q) => p.jpeg({ quality: q, mozjpeg: true }) },
  /* q0 is true lossless (the PSNR sanity check); q1-q3 are palette quantization
     levels, which is the only way PNG competes on size for photographic work. */
  { fmt: "png", ext: "png", qs: [0, 1, 2, 3], enc: (p, q) =>
      q === 0
        ? p.png({ compressionLevel: 9, palette: false })
        : p.png({ compressionLevel: 9, palette: true, colours: [0, 256, 128, 64][q] }) },
];

const GAS_PER_BYTE = 200n;
const EIP170 = 24576;

/* Gas -> USD. Both are volatile; override when the numbers matter.
   Defaults are deliberately conservative rather than optimistic. */
const GWEI = Number(process.env.GWEI ?? 0.5);
const ETH_USD = Number(process.env.ETH_USD ?? 3000);

const usd = (bytes) =>
  (Number(BigInt(bytes) * GAS_PER_BYTE) * GWEI * 1e-9 * ETH_USD).toFixed(2);

async function main() {
  await mkdir(OUT, { recursive: true });

  const meta = await sharp(SRC).metadata();
  console.log(`source: ${SRC}  ${meta.width}x${meta.height} ${meta.format}\n`);

  const rows = [];

  for (const edge of EDGES) {
    const base = resized(edge);
    const { width, height } = await base.clone().toBuffer({ resolveWithObject: true }).then((r) => r.info);
    const px = width * height;

    for (const f of FORMATS) {
      for (const q of f.qs) {
        const buf = await f.enc(base.clone(), q).toBuffer();
        const name = `${f.fmt}_${edge}_q${q}.${f.ext}`;
        await writeFile(join(OUT, name), buf);
        rows.push({ fmt: f.fmt, edge, q, w: width, h: height, bytes: buf.length, bpp: buf.length / px, name });
      }
    }
  }

  const pad = (s, n) => String(s).padEnd(n);
  const lpad = (s, n) => String(s).padStart(n);

  console.log(
    pad("format", 7) + pad("dims", 11) + lpad("q", 3) + lpad("bytes", 9) +
    lpad("KB", 8) + lpad("bpp", 8) + lpad("chunks", 8) + lpad("gas", 12) + lpad("~USD", 9),
  );
  console.log("-".repeat(75));

  for (const r of rows) {
    console.log(
      pad(r.fmt, 7) +
      pad(`${r.w}x${r.h}`, 11) +
      lpad(r.q, 3) +
      lpad(r.bytes, 9) +
      lpad((r.bytes / 1024).toFixed(1), 8) +
      lpad(r.bpp.toFixed(4), 8) +
      lpad(Math.ceil(r.bytes / EIP170), 8) +
      lpad((BigInt(r.bytes) * GAS_PER_BYTE).toString(), 12) +
      lpad("$" + usd(r.bytes), 9),
    );
  }

  console.log(`\ngas model: ${GWEI} gwei, ETH $${ETH_USD}, SSTORE2 200 gas/byte, EIP-170 chunk ${EIP170}B`);
  console.log("(storage only — excludes calldata and the merkle proof)");

  await writeFile(join(OUT, "budget.json"), JSON.stringify(rows, null, 2));
  console.log(`\nwrote ${rows.length} encodes + out/budget.json`);
}

/* quality.mjs imports BACKDROP from here, so only encode when run directly. */
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
