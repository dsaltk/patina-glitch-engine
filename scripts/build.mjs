/* dist/: ESM + .d.ts, what the two Next.js apps import. Committed, because
 * the apps consume this package as a github dependency and there is no
 * install-time build step.
 *
 * There is no script bundle. The project launches as SVG only: the contract
 * renders the token in Solidity, so nothing needs the engine as a script
 * stored on-chain.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { rm, stat, readdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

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

  const dist = await du(join(ROOT, "dist"));
  console.log(`dist total        ${(dist / 1024).toFixed(1)} KB`);
}

async function du(dir) {
  let total = 0;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    total += e.isDirectory() ? await du(p) : (await stat(p)).size;
  }
  return total;
}

main().catch((e) => { console.error(e); process.exit(1); });
