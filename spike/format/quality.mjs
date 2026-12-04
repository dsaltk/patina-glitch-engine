/* Phase 0, part C — matched-quality comparison.

   Comparing formats at the same `q` number is meaningless; q70 means something
   different in every encoder. This decodes every encode back to raw pixels,
   scores it against the losslessly-resized reference, and reports what each
   format costs to reach the same fidelity. That answers the actual question:
   smallest bytes without losing much quality.

   PSNR is the metric because it needs no dependencies. It underrates modern
   encoders (AVIF in particular optimizes for perceptual metrics that PSNR does
   not capture), so treat the AVIF column as a floor on its real quality. It is
   good enough here: the decoder gate already eliminated AVIF, so this exists to
   price what that elimination costs. */

import sharp from "sharp";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BACKDROP, resized } from "./encode.mjs";

const SRC = process.env.SRC ?? "../../../patina-website/public/hero.png";
const OUT = "out";

/* The reference comes from encode.mjs's own resize so the two are pixel-aligned;
   see the note on `resized`. Encoded files are already at the right dimensions
   and are never resampled again — only decoded. */
const reference = (edge) => resized(edge).removeAlpha().raw().toBuffer();
const decoded = (file) => sharp(file).flatten({ background: BACKDROP }).removeAlpha().raw().toBuffer();

function psnr(a, b) {
  if (a.length !== b.length) throw new Error(`size mismatch ${a.length} vs ${b.length}`);
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  const mse = sum / a.length;
  return mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
}

async function main() {
  const rows = JSON.parse(await readFile(join(OUT, "budget.json"), "utf8"));

  /* Does the source actually use its alpha channel? JPEG cannot carry
     transparency, so this decides whether JPEG is even eligible. */
  const meta = await sharp(SRC).metadata();
  let alphaUsed = false;
  if (meta.channels === 4 || meta.hasAlpha) {
    const st = await sharp(SRC).ensureAlpha().extractChannel(3).stats();
    alphaUsed = st.channels[0].min < 255;
  }

  const refs = new Map();
  for (const r of rows) {
    if (!refs.has(r.edge)) refs.set(r.edge, await reference(r.edge));
  }

  for (const r of rows) {
    r.psnr = psnr(refs.get(r.edge), await decoded(join(OUT, r.name)));
  }

  /* Sanity gate: lossless PNG must be pixel-identical to the reference. Any
     finite value here means the reference is misaligned and every other number
     in this report is noise. */
  const lossless = rows.filter((r) => r.fmt === "png" && r.q === 0);
  const broken = lossless.filter((r) => Number.isFinite(r.psnr));
  if (broken.length) {
    console.error("HARNESS BROKEN — lossless PNG scored finite PSNR:");
    for (const r of broken) console.error(`  ${r.name}: ${r.psnr.toFixed(2)} dB (expected Infinity)`);
    console.error("The reference is not pixel-aligned with the encodes. Results below are meaningless.");
    process.exitCode = 1;
  }

  const pad = (s, n) => String(s).padEnd(n);
  const lpad = (s, n) => String(s).padStart(n);

  console.log(`source alpha: ${meta.channels}ch, ${alphaUsed ? "non-opaque pixels present" : "fully opaque"}`);
  console.log(alphaUsed
    ? `  -> flattened onto ${BACKDROP} before encoding, matching what buildSVG paints behind\n` +
      `     the artwork. JPEG stays eligible. Only matters if a token is ever meant to\n` +
      `     composite over something other than the engine backdrop.\n`
    : "  -> no transparency to preserve; JPEG loses nothing.\n");

  console.log(pad("format", 7) + pad("dims", 11) + lpad("q", 4) + lpad("KB", 8) + lpad("PSNR dB", 10) + lpad("KB/dB", 9));
  console.log("-".repeat(49));
  for (const r of [...rows].sort((a, b) => a.w - b.w || a.fmt.localeCompare(b.fmt) || a.q - b.q)) {
    console.log(
      pad(r.fmt, 7) + pad(`${r.w}x${r.h}`, 11) + lpad(r.q, 4) +
      lpad((r.bytes / 1024).toFixed(1), 8) +
      lpad(Number.isFinite(r.psnr) ? r.psnr.toFixed(2) : "lossless", 10) +
      lpad(Number.isFinite(r.psnr) ? (r.bytes / 1024 / r.psnr).toFixed(2) : "-", 9),
    );
  }

  /* The comparison that matters: at a fixed fidelity target, what does each
     format cost? Interpolates within each format's quality ladder per size. */
  console.log("\nbytes required to reach a fidelity target (interpolated within each ladder)");
  const TARGETS = [30, 32, 34, 36];
  const sizes = [...new Set(rows.map((r) => `${r.w}x${r.h}`))];
  const fmts = [...new Set(rows.map((r) => r.fmt))];

  console.log("\n" + pad("dims", 11) + pad("target", 8) + fmts.map((f) => lpad(f + " KB", 10)).join(""));
  console.log("-".repeat(11 + 8 + fmts.length * 10));

  for (const size of sizes) {
    for (const t of TARGETS) {
      const cells = fmts.map((f) => {
        const ladder = rows
          .filter((r) => `${r.w}x${r.h}` === size && r.fmt === f && Number.isFinite(r.psnr))
          .sort((a, b) => a.psnr - b.psnr);
        if (!ladder.length) return lpad("lossless", 10);
        if (t <= ladder[0].psnr) return lpad("<=" + (ladder[0].bytes / 1024).toFixed(0), 10);
        if (t > ladder[ladder.length - 1].psnr) return lpad(">" + (ladder[ladder.length - 1].bytes / 1024).toFixed(0), 10);
        for (let i = 1; i < ladder.length; i++) {
          const lo = ladder[i - 1], hi = ladder[i];
          if (t <= hi.psnr) {
            const f2 = (t - lo.psnr) / (hi.psnr - lo.psnr);
            return lpad(((lo.bytes + (hi.bytes - lo.bytes) * f2) / 1024).toFixed(0), 10);
          }
        }
        return lpad("?", 10);
      });
      console.log(pad(size, 11) + pad(t + " dB", 8) + cells.join(""));
    }
  }

  console.log("\nPSNR guide: ~30 dB visibly soft, ~34 dB good, ~36+ dB near-transparent.");
  console.log("AVIF is understated by PSNR; its real perceptual edge is larger than shown.");

  await writeFile(join(OUT, "quality.json"), JSON.stringify({ alphaUsed, rows }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
