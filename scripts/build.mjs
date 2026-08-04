/* Two outputs from one source.
 *
 *   dist/          ESM + .d.ts, what the two Next.js apps import. Committed,
 *                  because the apps consume this package as a github dependency
 *                  and there is no install-time build step.
 *
 *   dist/onchain.min.js
 *                  A single self-contained IIFE holding core + svg only — no
 *                  React, no raster engine, no labels. This is the file that
 *                  goes into SSTORE2 and is inlined into the token's
 *                  animation_url, so it has a hard size ceiling.
 *
 * The budget is enforced here rather than checked by hand: going over it is a
 * deployment problem discovered at deploy time otherwise.
 */

import { build } from "esbuild";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { rm, stat, readdir, writeFile } from "node:fs/promises";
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

  /* The on-chain bundle. Minified, no sourcemap, no external references —
     whatever ends up here has to run from a <script> tag inlined in a data:
     URI with no network available. */
  const onchainEntry = join(ROOT, "src/onchain.ts");
  let onchainSize = null;
  if (await exists(onchainEntry)) {
    process.stdout.write("onchain bundle ... ");
    await build({
      entryPoints: [onchainEntry],
      outfile: join(ROOT, "dist/onchain.min.js"),
      bundle: true,
      minify: true,
      format: "iife",
      globalName: "PatinaGlitch",
      target: ["es2020"],
      legalComments: "none",
      logLevel: "warning",
    });
    onchainSize = (await stat(join(ROOT, "dist/onchain.min.js"))).size;
    console.log("ok");
  }

  const dist = await du(join(ROOT, "dist"));
  console.log(`\ndist total        ${(dist / 1024).toFixed(1)} KB`);

  if (onchainSize !== null) {
    const raw = readFileSync(join(ROOT, "dist/onchain.min.js"));
    const gz = gzipSync(raw, { level: 9 });
    await writeFile(join(ROOT, "dist/onchain.min.js.gz"), gz);

    const pct = (gz.length / ONCHAIN_LIMIT) * 100;
    console.log(`onchain.min.js    ${(onchainSize / 1024).toFixed(1)} KB raw`);
    console.log(`onchain.min.js.gz ${(gz.length / 1024).toFixed(1)} KB stored  ` +
      `(${pct.toFixed(0)}% of the ${ONCHAIN_LIMIT / 1024} KB budget)`);
    console.log(`  SSTORE2 ${Math.ceil(gz.length / 24576)} chunk(s), ` +
      `~${((gz.length * 200) / 1e6).toFixed(1)}M gas once for the whole collection`);

    if (gz.length > ONCHAIN_LIMIT) {
      console.error(`\nover budget by ${((gz.length - ONCHAIN_LIMIT) / 1024).toFixed(1)} KB gzipped.\n` +
        `Check that nothing pulled in labels.ts, the raster engine, or React.`);
      process.exit(1);
    }
    if (onchainSize > RAW_WARN) {
      console.warn(`\nnote: raw bundle is ${(onchainSize / 1024).toFixed(1)} KB. It compresses fine, but\n` +
        `every viewer inflates it before the first frame — worth watching.`);
    }
  }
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
