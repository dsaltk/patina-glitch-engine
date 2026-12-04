/* Renders real tokens and rasterizes them, so the engine can be judged by eye
 * rather than by assertion.
 *
 * The test suite proves the markup is well-formed and every reference resolves.
 * It cannot tell you whether the artwork looks like anything. This does: it
 * takes an actual piece, walks it through its decay arc, and writes PNGs.
 *
 *   node scripts/preview.mjs                      one token, six transfer counts
 *   node scripts/preview.mjs --token 12           a specific piece
 *   node scripts/preview.mjs --grid               many tokens at one count
 *   node scripts/preview.mjs --effect meltStreams isolate a single layer
 *
 * Chromium is the reference renderer because it supports SMIL and the full
 * filter set. resvg is used as a second opinion — it ignores animation, so a
 * layer that only exists in its animated state shows up as a blank there and
 * that difference is worth seeing.
 */

import { mkdir, writeFile, readdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ART = process.env.ART ?? join(ROOT, "../decayprojesi");
const OUT = join(ROOT, "preview");

const core = await import(join(ROOT, "dist/core/index.js"));
const svgMod = await import(join(ROOT, "dist/svg/index.js"));

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const has = (name) => process.argv.includes(name);

/** The on-chain encoding: 360x475, 16-colour palette PNG, as a data URI. */
async function artwork(file) {
  const buf = await sharp(join(ART, file))
    .flatten({ background: "#0a0a0f" })
    .resize(360, 475, { kernel: "lanczos3" })
    .png({ compressionLevel: 9, palette: true, colours: 16, dither: 0 })
    .toBuffer();
  return { uri: "data:image/png;base64," + buf.toString("base64"), bytes: buf.length };
}

async function main() {
  await mkdir(OUT, { recursive: true });

  const files = (await readdir(ART)).filter((f) => f.endsWith(".png"))
    .sort(new Intl.Collator(undefined, { numeric: true }).compare);
  if (!files.length) {
    console.error(`no artworks in ${ART}. Set ART=<dir>.`);
    process.exit(1);
  }

  const effect = arg("--effect", null);
  const only = effect ? [effect, "rgbShift", "colorChannel"] : undefined;

  /* Which (file, transfers) pairs to render. */
  const jobs = [];
  if (has("--grid")) {
    const t = Number(arg("--transfers", 12));
    for (let i = 0; i < 12; i++) {
      const id = i * 33 + 1;
      jobs.push({ file: files[id % files.length], id, transfers: t });
    }
  } else {
    const id = Number(arg("--token", 1));
    for (const t of [0, 3, 7, 14, 25, 60]) {
      jobs.push({ file: files[(id - 1) % files.length], id, transfers: t });
    }
  }

  let chromium = null;
  try { ({ chromium } = await import("playwright")); } catch { /* optional */ }
  const browser = chromium ? await chromium.launch() : null;

  const pad = (s, n) => String(s).padEnd(n);
  console.log(pad("token", 8) + pad("xfers", 7) + pad("sev", 9) + pad("effects", 9) + pad("svg KB", 9) + "layers");
  console.log("-".repeat(78));

  for (const job of jobs) {
    const { uri } = await artwork(job.file);
    const seed = core.tokenSeed(job.id);
    const level = core.severityFor(job.transfers);
    const effects = core.generateForToken(seed, job.transfers, level);
    const out = svgMod.buildSVG({
      image: uri, width: 360, height: 475, effects,
      ...(only ? { only } : {}),
    });

    const enabled = core.EFFECT_KEYS.filter((k) => effects[k]?.enabled);
    const name = `t${job.id}_x${job.transfers}${effect ? "_" + effect : ""}`;
    await writeFile(join(OUT, `${name}.svg`), out);

    console.log(
      pad(job.id, 8) + pad(job.transfers, 7) + pad(core.levelName(level), 9) +
      pad(enabled.length, 9) + pad((out.length / 1024).toFixed(1), 9) +
      enabled.slice(0, 5).join(",") + (enabled.length > 5 ? ` +${enabled.length - 5}` : ""),
    );

    if (browser) {
      const page = await browser.newPage({ viewport: { width: 360, height: 475 } });
      await page.setContent(`<body style="margin:0">${out}</body>`, { waitUntil: "load" });
      /* Let SMIL advance past t=0 — several layers are mid-animation by design
         and a screenshot at zero misrepresents them. */
      await page.waitForTimeout(900);
      await page.screenshot({ path: join(OUT, `${name}.png`) });
      await page.close();
    }
  }

  if (browser) await browser.close();
  console.log(`\nwrote ${jobs.length} render(s) to ${OUT}`);
  if (!browser) console.log("(playwright not installed — SVG only, no PNG)");
}

main().catch((e) => { console.error(e); process.exit(1); });
