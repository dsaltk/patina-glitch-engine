/* Two outputs from one source.
 *
 *   dist/          ESM + .d.ts, what the two Next.js apps import. Committed,
 *                  because the apps consume this package as a github dependency
 *                  and there is no install-time build step.
 *
 *   dist/onchain.min.js
 *                  A single self-contained IIFE holding core + svg only — no
 *                  React, no raster engine, no labels. The SVG renderer as a
 *                  script, with a hard size ceiling.
 *
 *   dist/animation.min.js
 *                  The same, plus the WebGPU renderer and mount(): the file
 *                  animation_url inlines. A superset of onchain.min.js under
 *                  the same global, so a contract that stores this one does
 *                  not also need the other. Its own, larger ceiling.
 *
 * The budget is enforced here rather than checked by hand: going over it is a
 * deployment problem discovered at deploy time otherwise.
 */

import { build } from "esbuild";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { rm, stat, readdir, writeFile } from "node:fs/promises";
import { wgslPlugin } from "./wgsl-squeeze.mjs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";

const run = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/* Hard ceiling for what is actually STORED on-chain, in bytes.
 *
 * The budget applies to the gzipped bundle, not the raw one, because gzip is
 * what goes into SSTORE2: the animation_url wrapper inflates it in the browser
 * with DecompressionStream, which Chrome, Firefox and Safari have all shipped.
 * Storing 69 KB raw to avoid a 12-line decompression stub would be paying
 * ~10M gas for nothing.
 *
 * This is also a one-time cost shared by the whole collection — the engine is
 * written once and every token's tokenURI references the same pointer — so it
 * is a deploy-time expense of a few dollars, not a per-mint one. */
const ONCHAIN_LIMIT = 50 * 1024;
const RAW_WARN = 96 * 1024;

/* The animation bundle carries the GPU renderer on top: every effect's
   shaders as WGSL text. Same reasoning, same one-time cost, a larger
   ceiling. */
const ANIMATION_LIMIT = 72 * 1024;
const ANIMATION_RAW_WARN = 192 * 1024;

async function main() {
  await rm(join(ROOT, "dist"), { recursive: true, force: true });

  /* tsc emits both JS and declarations. Imports are written with explicit .js
     extensions so the output is valid ESM without a resolver. */
  process.stdout.write("tsc ... ");
  try {
    await run("npx", ["tsc", "--project", join(ROOT, "tsconfig.json")], { cwd: ROOT });
  } catch (e) {
    console.error("\n" + (e.stdout || e.message));
    process.exit(1);
  }
  console.log("ok");

  /* The on-chain bundles. Minified, no sourcemap, no external references —
     whatever ends up here has to run from a <script> tag inlined in a data:
     URI with no network available. */
  const bundles = [
    { entry: "src/onchain.ts", out: "onchain.min.js", limit: ONCHAIN_LIMIT, rawWarn: RAW_WARN,
      hint: "Check that nothing pulled in labels.ts, the raster engine, or React." },
    { entry: "src/animation.ts", out: "animation.min.js", limit: ANIMATION_LIMIT, rawWarn: ANIMATION_RAW_WARN,
      hint: "Check that nothing pulled in labels.ts or React, and that shader strings carry the /* wgsl */ tag." },
  ];
  const built = [];
  for (const bd of bundles) {
    if (!(await exists(join(ROOT, bd.entry)))) continue;
    process.stdout.write(`${bd.out.replace(".min.js", "")} bundle ... `);
    await build({
      entryPoints: [join(ROOT, bd.entry)],
      outfile: join(ROOT, "dist", bd.out),
      bundle: true,
      minify: true,
      format: "iife",
      globalName: "PatinaGlitch",
      target: ["es2020"],
      legalComments: "none",
      logLevel: "warning",
      plugins: [wgslPlugin],
    });
    built.push(bd);
    console.log("ok");
  }

  const dist = await du(join(ROOT, "dist"));
  console.log(`\ndist total        ${(dist / 1024).toFixed(1)} KB`);

  let over = false;
  for (const bd of built) {
    const raw = readFileSync(join(ROOT, "dist", bd.out));
    const gz = gzipSync(raw, { level: 9 });
    await writeFile(join(ROOT, "dist", `${bd.out}.gz`), gz);

    const pct = (gz.length / bd.limit) * 100;
    const pad = (t) => t.padEnd(20);
    console.log(`\n${pad(bd.out)}${(raw.length / 1024).toFixed(1)} KB raw`);
    console.log(`${pad(bd.out + ".gz")}${(gz.length / 1024).toFixed(1)} KB stored  ` +
      `(${pct.toFixed(0)}% of the ${bd.limit / 1024} KB budget)`);
    console.log(`  SSTORE2 ${Math.ceil(gz.length / 24576)} chunk(s), ` +
      `~${((gz.length * 200) / 1e6).toFixed(1)}M gas once for the whole collection`);

    if (gz.length > bd.limit) {
      console.error(`\n${bd.out} over budget by ${((gz.length - bd.limit) / 1024).toFixed(1)} KB gzipped.\n${bd.hint}`);
      over = true;
    }
    if (raw.length > bd.rawWarn) {
      console.warn(`\nnote: raw ${bd.out} is ${(raw.length / 1024).toFixed(1)} KB. It compresses fine, but\n` +
        `every viewer inflates it before the first frame — worth watching.`);
    }
  }
  if (over) process.exit(1);
}

const exists = (p) => stat(p).then(() => true, () => false);

async function du(dir) {
  let total = 0;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    total += e.isDirectory() ? await du(p) : (await stat(p)).size;
  }
  return total;
}

main().catch((e) => { console.error(e); process.exit(1); });
