/* WGSL is text the bundles carry verbatim, and most of that text is the
 * comments explaining it. Shader strings are tagged with a wgsl block comment
 * in the source; this strips their comments and squeezes their whitespace
 * before esbuild sees them. Only the literal parts are touched (every ${...}
 * is copied through as written), and only in tagged strings, which never
 * reach anything but the GPU's compiler.
 *
 * Used by build.mjs for what ships, and by gpu-harness.mjs so that the
 * comparison scripts compile exactly those shaders.
 */

import { readFile } from "node:fs/promises";

export function squeezeWGSL(text) {
  const tag = "/* wgsl */ `";
  let out = "";
  let i = 0;
  for (;;) {
    const at = text.indexOf(tag, i);
    if (at < 0) return out + text.slice(i);
    out += text.slice(i, at) + "`";
    let j = at + tag.length;
    let lit = "";
    const flush = () => {
      out += lit
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/\/\/[^\n]*/g, " ")
        .replace(/\s+/g, " ")
        .replace(/ ?([{}();,:=<>+\-*\/&|!?\[\]]) ?/g, "$1");
      lit = "";
    };
    while (text[j] !== "`") {
      if (text[j] === "\\") { lit += text[j] + text[j + 1]; j += 2; continue; }
      if (text[j] === "$" && text[j + 1] === "{") {
        flush();
        let depth = 1, k = j + 2;
        while (depth) { if (text[k] === "{") depth++; else if (text[k] === "}") depth--; k++; }
        out += text.slice(j, k);
        j = k;
        continue;
      }
      lit += text[j++];
    }
    flush();
    out += "`";
    i = j + 1;
  }
}

export const wgslPlugin = {
  name: "wgsl-squeeze",
  setup(b) {
    b.onLoad({ filter: /src[\\/]gpu[\\/].*\.ts$/ }, async (args) => ({
      contents: squeezeWGSL(await readFile(args.path, "utf8")),
      loader: "ts",
    }));
  },
};
