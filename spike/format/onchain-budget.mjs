/* Phase 0, part F — the real on-chain budget, measured on the real collection.

   The survey settled the qualitative questions: all 400 are 719x949, median 15
   colours, 98.8% at <=16, already through reduce_colors.py. So there is nothing
   left to decide about format or quantization — the only open variable is
   resolution, because it is the only lever with real leverage.

   Colour reduction is nearly spent: dropping 15 colours to 8 saves ~13%. The
   art is dense linework (mean horizontal gradient 8-20), so deflate only reaches
   about 3.3:1 no matter what. Halving the edge removes 4x the pixels.

   Pipeline is palette-quantize (sharp, no dither) then optipng -o7, which also
   fixes the bit depth sharp leaves at 8 for a 16-colour palette. */

import sharp from "sharp";
import { readdir, writeFile, mkdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const DIR = process.env.DIR ?? "../../../decayprojesi";
const OUT = "out/onchain";
const BACKDROP = "#0a0a0f";

const GAS_PER_BYTE = 200;
const EIP170 = 24576;
const GWEI = Number(process.env.GWEI ?? 0.5);
const ETH_USD = Number(process.env.ETH_USD ?? 3000);
const usd = (b) => b * GAS_PER_BYTE * GWEI * 1e-9 * ETH_USD;

const SCALES = [
  { name: "719x949 (native)", scale: 1 },
  { name: "540x712 (0.75x)", scale: 0.75 },
  { name: "360x475 (0.5x)", scale: 0.5 },
  { name: "288x380 (0.4x)", scale: 0.4 },
];

let haveOptipng = true;

async function encode(path, scale, w, h, tmp) {
  let p = sharp(path).flatten({ background: BACKDROP });
  if (scale !== 1) {
    /* lanczos3, not nearest. Nearest preserves the palette exactly but shatters
       thin linework — the cable curves in these pieces come out dotted. Resizing
       smoothly and then snapping back to 16 colours below keeps the lines
       continuous and costs ~11% more bytes. (Nearest only won on the hero image
       because that comparison quantized to 256 colours instead of re-snapping
       to the native palette size.) */
    p = p.resize(Math.round(w * scale), Math.round(h * scale), { kernel: "lanczos3" });
  }
  const buf = await p.png({ compressionLevel: 9, effort: 10, palette: true, colours: 16, dither: 0 }).toBuffer();
  if (!haveOptipng) return buf.length;

  await writeFile(tmp, buf);
  try {
    await run("optipng", ["-o7", "-quiet", "-strip", "all", tmp]);
  } catch {
    haveOptipng = false;
    return buf.length;
  }
  return (await stat(tmp)).size;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const files = (await readdir(DIR)).filter((f) => f.toLowerCase().endsWith(".png"))
    .sort(new Intl.Collator(undefined, { numeric: true }).compare);

  const OUTLIERS = ["patin277.png", "patin12.png", "patin113.png"];
  const stride = Math.max(1, Math.floor(files.length / 30));
  const sample = [...new Set([...files.filter((_, i) => i % stride === 0), ...OUTLIERS])]
    .filter((f) => files.includes(f));

  const meta0 = await sharp(join(DIR, files[0])).metadata();
  console.log(`source ${meta0.width}x${meta0.height}, sampling ${sample.length} of ${files.length}\n`);

  const tmp = join(OUT, "_tmp.png");
  const byScale = new Map(SCALES.map((s) => [s.name, []]));

  for (const f of sample) {
    for (const s of SCALES) {
      byScale.get(s.name).push(await encode(join(DIR, f), s.scale, meta0.width, meta0.height, tmp));
    }
  }
  await unlink(tmp).catch(() => {});

  if (!haveOptipng) console.log("!! optipng unavailable — figures are ~15% pessimistic\n");

  const pad = (s, n) => String(s).padEnd(n);
  const lpad = (s, n) => String(s).padStart(n);

  console.log(pad("resolution", 18) + lpad("med KB", 9) + lpad("max KB", 9) + lpad("chunks", 8) +
    lpad("med mint", 10) + lpad("worst mint", 12) + lpad("400 total", 11));
  console.log("-".repeat(77));

  const summary = [];
  for (const s of SCALES) {
    const v = byScale.get(s.name).sort((a, b) => a - b);
    const med = v[Math.floor(v.length / 2)];
    const max = v[v.length - 1];
    const total = (v.reduce((a, b) => a + b, 0) / v.length) * 400;
    summary.push({ resolution: s.name, med, max, total });
    console.log(
      pad(s.name, 18) + lpad((med / 1024).toFixed(1), 9) + lpad((max / 1024).toFixed(1), 9) +
      lpad(Math.ceil(med / EIP170), 8) + lpad("$" + usd(med).toFixed(2), 10) +
      lpad("$" + usd(max).toFixed(2), 12) + lpad("$" + usd(total).toFixed(0), 11),
    );
  }

  console.log(`\ngas: ${GWEI} gwei, ETH $${ETH_USD}, SSTORE2 ${GAS_PER_BYTE} gas/byte, EIP-170 chunk ${EIP170}B`);
  console.log("storage only; calldata and merkle proof are extra. Minters pay, not you.");
  console.log("'chunks' is SSTORE2 contracts per artwork, stitched at tokenURI read time.");

  /* One full-size sample per scale to judge by eye — the aliasing from nearest
     downscaling is a look decision, not a metric. */
  for (const s of SCALES) {
    await encode(join(DIR, "patin1.png"), s.scale, meta0.width, meta0.height,
      join(OUT, `patin1_${s.scale}.png`));
  }
  console.log(`\nwrote ${OUT}/patin1_*.png for visual comparison`);

  await writeFile("out/onchain-budget.json", JSON.stringify(summary, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
