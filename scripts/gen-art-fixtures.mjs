/* Encodes real artworks for the contract's gallery test.
 *
 * The Solidity suite renders tokens and writes the SVGs to disk so the output
 * can be judged by eye. Judging a glitch engine against dummy bytes tells you
 * nothing, so it needs real images — encoded exactly the way they will be
 * on-chain: 16-colour palette PNG at 360x475, the format the Phase 0 spike
 * settled on.
 *
 * Written as raw hex, not base64. The contract base64s the bytes itself when it
 * builds the data URI, so a base64 fixture would be encoded twice and decode to
 * nothing.
 *
 *   node scripts/gen-art-fixtures.mjs [count]
 */

import sharp from "sharp";
import { writeFile, mkdir, readdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ART = process.env.ART ?? join(ROOT, "../decayprojesi");
const OUT = process.env.OUT ?? join(ROOT, "../patina-contracts/test/fixtures");
const COUNT = Number(process.argv[2] ?? 3);

const W = 360;
const H = 475;

const files = (await readdir(ART))
  .filter((f) => f.toLowerCase().endsWith(".png"))
  .sort(new Intl.Collator(undefined, { numeric: true }).compare);

if (!files.length) {
  console.error(`no artworks in ${ART} — set ART=<dir>`);
  process.exit(1);
}

await mkdir(OUT, { recursive: true });

for (let i = 0; i < COUNT; i++) {
  const src = files[i % files.length];
  const buf = await sharp(join(ART, src))
    .flatten({ background: "#0a0a0f" })
    /* lanczos, then re-quantize. Nearest preserves the palette exactly but
       shatters thin linework; resizing smoothly and snapping back to 16 colours
       keeps the lines continuous for about 11% more bytes. */
    .resize(W, H, { kernel: "lanczos3" })
    .png({ compressionLevel: 9, palette: true, colours: 16, dither: 0 })
    .toBuffer();

  await writeFile(join(OUT, `art${i + 1}.png.hex`), "0x" + buf.toString("hex"));
  console.log(`art${i + 1}  ${src.padEnd(16)} ${(buf.length / 1024).toFixed(1)} KB`);
}

console.log(`\nwrote ${COUNT} fixture(s) to ${OUT}`);
console.log("then: cd ../patina-contracts && forge test --match-contract Gallery -vv");
