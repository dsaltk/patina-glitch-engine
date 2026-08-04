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
import { rm, stat, readdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";

const run = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Hard ceiling for the on-chain bundle, in bytes. */
const ONCHAIN_LIMIT = 50 * 1024;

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
    const gz = gzipSync(readFileSync(join(ROOT, "dist/onchain.min.js"))).length;
    const pct = (onchainSize / ONCHAIN_LIMIT) * 100;
    console.log(`onchain.min.js    ${(onchainSize / 1024).toFixed(1)} KB  ` +
      `(${pct.toFixed(0)}% of the ${ONCHAIN_LIMIT / 1024} KB budget, ${(gz / 1024).toFixed(1)} KB gzipped)`);

    if (onchainSize > ONCHAIN_LIMIT) {
      console.error(`\nover budget by ${((onchainSize - ONCHAIN_LIMIT) / 1024).toFixed(1)} KB.\n` +
        `The on-chain bundle must stay under ${ONCHAIN_LIMIT / 1024} KB. Check that nothing\n` +
        `pulled in labels.ts, the raster engine, or a React import.`);
      process.exit(1);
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
