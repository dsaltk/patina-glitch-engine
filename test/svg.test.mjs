/* Rendering tests.
 *
 * The preset tests prove the engine decides the right things. These prove the
 * decisions turn into an SVG a renderer will actually draw — which is a
 * separate failure mode, and a quiet one: a malformed filter graph does not
 * throw, it just paints nothing, and a token whose image is silently blank is
 * indistinguishable from a token that has not loaded yet.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const core = await import(join(ROOT, "dist/core/index.js"));
const svg = await import(join(ROOT, "dist/svg/index.js"));

/* A 2x2 PNG. Content is irrelevant — these tests are about the markup around
   it — but it has to be a real decodable image so rasterizers do not bail. */
const PNG_2x2 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91" +
  "JpzAAAAF0lEQVQI12P8z8DAwMDAxMDAwMDAwAAADgEBAWfSlnAAAAAASUVORK5CYII=";

const W = 360, H = 475;   // the on-chain resolution

const renderAt = (seed, transfers) =>
  svg.buildSVG({
    image: PNG_2x2,
    width: W,
    height: H,
    effects: core.generateForToken(seed, transfers, core.severityFor(transfers)),
  });

test("every schema effect has a renderer", () => {
  /* Without this, generateLevel can switch on an effect that paints nothing and
     the gap only shows up as a token looking wrong months later. */
  assert.deepEqual(svg.missingLayers(), [], "effects with no layer and no builtin");
  assert.deepEqual(svg.orphanLayers(), [], "layers for effects that no longer exist");
});

test("renders every token across its whole decay arc", () => {
  for (let id = 1; id <= 40; id++) {
    const seed = core.tokenSeed(id);
    for (const t of [0, 1, 5, 6, 11, 20, 21, 50, 200]) {
      const out = renderAt(seed, t);
      assert.ok(out.startsWith("<svg "), `token ${id}@${t} is not an svg`);
      assert.ok(out.endsWith("</svg>"), `token ${id}@${t} is truncated`);
      assert.ok(out.includes(PNG_2x2), `token ${id}@${t} lost the artwork`);
    }
  }
});

test("markup is well-formed: tags balance and quotes close", () => {
  for (let id = 1; id <= 25; id++) {
    for (const t of [1, 8, 15, 30]) {
      const out = renderAt(core.tokenSeed(id), t);
      const where = `token ${id}@${t}`;

      /* Angle brackets only ever appear as tag delimiters — everything else is
         escaped through fmt.esc — so counting them catches truncation and
         unbalanced nesting. */
      const opens = (out.match(/</g) ?? []).length;
      const closes = (out.match(/>/g) ?? []).length;
      assert.equal(opens, closes, `${where}: ${opens} "<" vs ${closes} ">"`);

      const quotes = (out.match(/"/g) ?? []).length;
      assert.equal(quotes % 2, 0, `${where}: odd number of quote characters`);

      assert.ok(!out.includes("undefined"), `${where}: emitted the string "undefined"`);
      assert.ok(!out.includes("NaN"), `${where}: emitted NaN`);
      assert.ok(!/=""/.test(out.replace(/(stroke-dasharray|values|d)=""/g, "")),
        `${where}: emitted an empty required attribute`);
    }
  }
});

test("element ids are unique within a render", () => {
  /* Two layers colliding on a clipPath id silently makes one of them clip to
     the other's rectangle — the effect appears in the wrong place rather than
     failing. ctx.id() namespaces per layer to prevent it; this proves it. */
  for (let id = 1; id <= 30; id++) {
    for (const t of [3, 12, 25]) {
      const out = renderAt(core.tokenSeed(id), t);
      const ids = [...out.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
      const seen = new Set();
      for (const i of ids) {
        assert.ok(!seen.has(i), `token ${id}@${t}: duplicate id "${i}"`);
        seen.add(i);
      }
    }
  }
});

test("every url(#...) reference resolves to something defined", () => {
  /* A dangling filter reference renders as nothing at all in most engines —
     the element vanishes rather than drawing unfiltered. */
  for (let id = 1; id <= 30; id++) {
    for (const t of [2, 9, 22]) {
      const out = renderAt(core.tokenSeed(id), t);
      const defined = new Set([...out.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
      const used = new Set([...out.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]));
      for (const u of used) {
        assert.ok(defined.has(u), `token ${id}@${t}: url(#${u}) is never defined`);
      }
      /* href="#srcImg" is the one reference not written as url(). */
      assert.ok(defined.has("srcImg"), `token ${id}@${t}: source image missing`);
    }
  }
});

test("the CRT slot is always substituted", () => {
  /* Left in place it would appear as a literal comment, and the layers meant to
     ride inside the phosphor render would be missing entirely. */
  for (let id = 1; id <= 60; id++) {
    for (const t of [4, 14, 28]) {
      const out = renderAt(core.tokenSeed(id), t);
      assert.ok(!out.includes(svg.CRT_SLOT), `token ${id}@${t} still contains the CRT slot token`);
    }
  }
});

test("output size stays sane at every severity", () => {
  /* tokenURI nests this inside base64(json ⊃ base64(svg ⊃ base64(png))), so
     runaway markup becomes a contract problem, not just a slow page. */
  let worst = 0, worstAt = "";
  for (let id = 1; id <= 60; id++) {
    for (const t of [1, 7, 16, 40]) {
      const n = renderAt(core.tokenSeed(id), t).length;
      if (n > worst) { worst = n; worstAt = `token ${id}@${t}`; }
    }
  }
  assert.ok(worst < 400_000, `largest render is ${(worst / 1024).toFixed(0)} KB at ${worstAt}`);
});

test("rendering is deterministic", () => {
  for (let id = 1; id <= 20; id++) {
    const seed = core.tokenSeed(id);
    assert.equal(renderAt(seed, 9), renderAt(seed, 9), `token ${id} rendered differently twice`);
  }
});

test("fx formats identically to a fixed-point integer division", () => {
  /* This is the Solidity-parity surface. Solidity will compute the scaled
     integer and divide; the string it produces has to match this exactly. */
  const cases = [
    [0, 2, "0"], [1, 2, "1"], [-1, 2, "-1"],
    [1.5, 1, "1.5"], [1.25, 1, "1.3"], [1.24, 1, "1.2"],
    [-1.25, 1, "-1.3"], [-0.001, 2, "0"],
    [12.3456, 3, "12.346"], [100, 0, "100"], [0.5, 0, "1"], [-0.5, 0, "-1"],
  ];
  for (const [v, d, want] of cases) {
    assert.equal(svg.fx(v, d), want, `fx(${v}, ${d})`);
  }
  /* Never emit "-0": it is a different string for the same number, which would
     break byte-equality against a Solidity port that has no signed zero. */
  assert.equal(svg.fx(-0.0001, 2), "0");
  assert.equal(svg.ix(-0.4), "0");
});

test("attribute values are escaped", () => {
  /* The original never escaped attributes at all, relying on every
     interpolation happening to be a number or a fixed enum. The image URI is
     the one caller-supplied attribute, so it is the one that has to hold. */
  const out = svg.buildSVG({
    image: 'data:image/png;base64,AAA" onload="alert(1)',
    width: 10, height: 10,
    effects: core.generateForToken(core.tokenSeed(1), 1, 0),
  });
  assert.ok(!out.includes('onload="alert(1)"'), "injected attribute survived escaping");
  assert.ok(out.includes("&quot;"), "quote was not escaped");
});
