/* Phase 0, part A — the decoder gate. THIS IS THE BLOCKING TEST.

   The artwork ships as <image href="data:image/{webp,avif};base64,..."> inside an
   SVG that Solidity generates. Browsers decode both. Server-side SVG rasterizers
   are the weak link, and marketplaces use them to build thumbnails from the
   `image` field. A rasterizer that can't decode the payload yields a blank
   thumbnail — permanently, because the bytes are immutable once minted.

   The dangerous failure is silent: a rasterizer that returns a valid PNG of
   nothing rather than throwing. So every check measures the output's pixel
   spread; a near-zero stddev is a failure no matter what the exit code said.

   Two cases per format, because they fail independently:
     bare   — <image> alone, does the decoder handle the format at all
     filter — <image filter="url(#decay)">, does it survive the filter pipeline */

import sharp from "sharp";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const OUT = "out";

/* PNG is the control. If it fails, the harness is wrong, not the format —
   the first run of this spike reported every format blank because there was no
   control to prove the <image> element was drawing at all. */
const CASES = [
  { fmt: "png", mime: "image/png", file: "png_640_q0.png", control: true },
  { fmt: "jpeg", mime: "image/jpeg", file: "jpeg_640_q80.jpg" },
  { fmt: "webp", mime: "image/webp", file: "webp_640_q70.webp" },
  { fmt: "avif", mime: "image/avif", file: "avif_640_q50.avif" },
];

/* Representative of what the real engine emits: turbulence-driven displacement
   plus a channel-transfer pass. If a rasterizer supports filters at all it
   supports these; they are the most common primitives in buildSVG. */
const FILTER = `
    <filter id="decay" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency="0.012 0.04" numOctaves="2" seed="4412" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="18" xChannelSelector="R" yChannelSelector="G" result="d"/>
      <feComponentTransfer in="d">
        <feFuncR type="linear" slope="1.18" intercept="-0.04"/>
        <feFuncG type="linear" slope="0.94" intercept="0.02"/>
        <feFuncB type="linear" slope="1.22" intercept="-0.06"/>
      </feComponentTransfer>
    </filter>`;

const svg = ({ mime, b64, w, h, withFilter }) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
  (withFilter ? `<defs>${FILTER}</defs>` : "") +
  `<rect width="${w}" height="${h}" fill="#0a0a0f"/>` +
  `<image href="data:${mime};base64,${b64}" width="${w}" height="${h}"` +
  (withFilter ? ` filter="url(#decay)"` : "") + `/>` +
  `</svg>`;

/* A rasterizer that "succeeds" into a flat field decoded nothing. The backdrop
   is #0a0a0f, so a failed decode still returns a uniform dark image. */
async function verdict(png, label) {
  try {
    const st = await sharp(png).stats();
    const spread = Math.max(...st.channels.map((c) => c.stdev));
    const mean = st.channels.slice(0, 3).reduce((a, c) => a + c.mean, 0) / 3;
    if (spread < 3) return { ok: false, why: `blank (stdev ${spread.toFixed(2)}, mean ${mean.toFixed(1)})` };
    return { ok: true, why: `stdev ${spread.toFixed(1)}, mean ${mean.toFixed(1)}` };
  } catch (e) {
    return { ok: false, why: `unreadable output: ${e.message}` };
  }
}

async function viaResvg(svgStr, tag) {
  let Resvg;
  try {
    ({ Resvg } = await import("@resvg/resvg-js"));
  } catch {
    return { skip: "not installed" };
  }
  try {
    const png = new Resvg(svgStr, { font: { loadSystemFonts: false } }).render().asPng();
    await writeFile(join(OUT, `raster_resvg_${tag}.png`), png);
    return await verdict(png, tag);
  } catch (e) {
    return { ok: false, why: `threw: ${e.message.split("\n")[0]}` };
  }
}

async function viaSharp(svgStr, tag) {
  try {
    const png = await sharp(Buffer.from(svgStr), { density: 96 }).png().toBuffer();
    await writeFile(join(OUT, `raster_sharp_${tag}.png`), png);
    return await verdict(png, tag);
  } catch (e) {
    return { ok: false, why: `threw: ${e.message.split("\n")[0]}` };
  }
}

let browserPromise = null;
async function viaChrome(svgStr, tag) {
  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    return { skip: "playwright not installed" };
  }
  try {
    browserPromise ??= chromium.launch();
    const browser = await browserPromise;
    const page = await browser.newPage({ viewport: { width: 640, height: 640 } });
    await page.setContent(
      `<body style="margin:0;background:#000">${svgStr}</body>`,
      { waitUntil: "networkidle" },
    );
    const png = await page.screenshot({ type: "png" });
    await page.close();
    await writeFile(join(OUT, `raster_chrome_${tag}.png`), png);
    return await verdict(png, tag);
  } catch (e) {
    return { ok: false, why: `threw: ${e.message.split("\n")[0]}` };
  }
}

const RASTERIZERS = [
  ["resvg", viaResvg],
  ["sharp/librsvg", viaSharp],
  ["chrome", viaChrome],
];

async function main() {
  await mkdir(OUT, { recursive: true });
  const results = [];

  for (const c of CASES) {
    let bytes;
    try {
      bytes = await readFile(join(OUT, c.file));
    } catch {
      console.error(`missing ${c.file} — run encode.mjs first`);
      process.exit(1);
    }
    const meta = await sharp(bytes).metadata();
    const b64 = bytes.toString("base64");

    for (const withFilter of [false, true]) {
      const tag = `${c.fmt}_${withFilter ? "filter" : "bare"}`;
      const svgStr = svg({ mime: c.mime, b64, w: meta.width, h: meta.height, withFilter });
      await writeFile(join(OUT, `${tag}.svg`), svgStr);

      for (const [name, fn] of RASTERIZERS) {
        const r = await fn(svgStr, tag);
        results.push({ fmt: c.fmt, mode: withFilter ? "filter" : "bare", rasterizer: name, ...r });
      }
    }
  }

  const pad = (s, n) => String(s).padEnd(n);
  console.log("\n" + pad("format", 8) + pad("mode", 9) + pad("rasterizer", 16) + pad("result", 9) + "detail");
  console.log("-".repeat(78));
  for (const r of results) {
    const mark = r.skip ? "SKIP" : r.ok ? "PASS" : "FAIL";
    console.log(pad(r.fmt, 8) + pad(r.mode, 9) + pad(r.rasterizer, 16) + pad(mark, 9) + (r.skip ?? r.why));
  }

  const verdictFor = (fmt) => {
    const rs = results.filter((r) => r.fmt === fmt && !r.skip);
    const skipped = results.filter((r) => r.fmt === fmt && r.skip);
    const failed = rs.filter((r) => !r.ok);
    if (!rs.length) return "UNTESTED — no rasterizer available";
    if (failed.length) {
      const by = [...new Set(failed.map((f) => f.rasterizer))];
      return `REJECT — undecodable by ${by.join(", ")}`;
    }
    return skipped.length
      ? `OK across ${rs.length} checks; ${[...new Set(skipped.map((s) => s.rasterizer))].join(", ")} untested`
      : "clean sweep";
  };

  const control = results.filter((r) => CASES.find((c) => c.fmt === r.fmt)?.control && !r.skip);
  const controlOk = control.length && control.every((r) => r.ok);

  console.log("\nverdict");
  for (const c of CASES) {
    console.log(`  ${pad(c.fmt, 6)} ${verdictFor(c.fmt)}${c.control ? "   <- control" : ""}`);
  }

  if (!controlOk) {
    console.log("\n!! CONTROL FAILED — PNG did not render. The harness is broken, not the formats.");
    console.log("   Every other row in this table is meaningless. Fix the SVG/rasterizer wiring first.");
    process.exitCode = 1;
  } else {
    const usable = CASES.filter((c) => verdictFor(c.fmt).startsWith("REJECT") === false).map((c) => c.fmt);
    console.log(`\ncontrol passed, so the failures are real format gaps.`);
    console.log(`usable on-chain formats: ${usable.join(", ")}`);
    console.log(`decision rule: pick the smallest format that every rasterizer decodes.`);
  }

  await writeFile(join(OUT, "decoder-matrix.json"), JSON.stringify(results, null, 2));

  if (browserPromise) (await browserPromise).close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
