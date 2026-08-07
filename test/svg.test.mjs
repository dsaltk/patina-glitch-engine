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

/* ── filter-chain wiring ─────────────────────────────────────────────────── */

test("every base-filter layer actually consumes the picture", () => {
  /* The bug this exists for: a layer that opens with a generator (feTurbulence,
     feImage, feFlood) and then omits `in` on the primitive that should treat
     the image. An omitted `in` means "the previous primitive", which is the
     generator — so the filter processes noise, the picture never enters, and
     the effect looks catastrophically broken at every parameter value rather
     than merely mis-tuned. displacementMap, pixelDistortion, slitScan and
     freqMod all shipped with it. */
  for (const key of core.EFFECT_KEYS) {
    const eff = core.initEffects();
    eff[key].enabled = true;
    const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });

    assert.ok(!/__chain(In|Out)__/.test(out), `${key}: unsubstituted chain placeholder`);

    const m = out.match(/<filter id="glitchMain"[^>]*>([\s\S]*?)<\/filter>/);
    if (!m) continue;
    const chain = m[1];
    assert.match(
      chain,
      /\sin="SourceGraphic"/,
      `${key}: glitchMain never reads SourceGraphic, so the image never enters the chain`,
    );
  }
});

test("chained base filters thread through each other in order", () => {
  const eff = core.initEffects();
  for (const k of ["displacementMap", "byteBend", "colorChannel"]) eff[k].enabled = true;
  const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });
  const chain = out.match(/<filter id="glitchMain"[^>]*>([\s\S]*?)<\/filter>/)[1];

  /* Each contributor names its output, and something downstream reads it —
     otherwise a layer's work is computed and discarded. */
  const produced = [...chain.matchAll(/result="(bf\d+)"/g)].map((x) => x[1]);
  assert.ok(produced.length >= 2, "expected several chained contributors");
  const consumed = new Set([...chain.matchAll(/\sin="([^"]+)"/g)].map((x) => x[1]));
  for (const name of produced.slice(0, -1)) {
    assert.ok(consumed.has(name), `${name} is produced but never consumed`);
  }
});

const halftone = (over = {}) => {
  const eff = core.initEffects();
  eff.halftoneRegions.enabled = true;
  Object.assign(eff.halftoneRegions.params, over);
  return svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });
};

test("halftone dots stay inside their own cells", () => {
  /* A spot ramp wider than half a cell makes neighbouring dots meet and spill
     past the patch edge, which is what "circles outside of circles" looked
     like. The ramp reaches white at exactly half a cell and the corners it
     never covers are white too, so ink cannot leave the cell at any brightness. */
  const out = halftone({ coverage: 100, dotSize: 10 });
  const pats = [...out.matchAll(/<pattern id="htS\d"[^>]*width="([\d.]+)"[^>]*>(.*?)<\/pattern>/g)];
  assert.ok(pats.length, "halftone spot pattern not found");
  for (const [, cell, body] of pats) {
    const r = Number(body.match(/<circle[^>]*r="([\d.]+)"/)[1]);
    assert.ok(r <= Number(cell) / 2 + 1e-9, `spot ramp ${r} exceeds half the ${cell}px cell`);
    assert.match(body, /<rect[^>]*fill="#fff"/, "cell corners take ink — they must stay white");
  }
});

test("halftone radius comes from the picture, not from a parameter", () => {
  /* The previous version tiled a circle of one fixed radius taken from
     Coverage, so the screen carried no image response at all — the defining
     behaviour of an amplitude-modulated halftone was the one thing missing.
     The radius now falls out of thresholding (brightness + spot ramp). */
  const out = halftone();
  assert.match(out, /<filter id="htT"[\s\S]*?slope="-40"/, "no threshold turning the sum into ink");
  const mask = out.match(/<mask id="htM\d"[\s\S]*?<\/mask>/)[0];
  assert.match(mask, /filter="url\(#htQ\d\)"/, "the screen never reads the picture's brightness");
  assert.match(mask, /fill="url\(#htS\d\)" opacity="0.5"/, "the spot ramp is not averaged with it");

  /* And that brightness is the CELL's, not the pixel's: htQ has to tile and
     dilate before it takes luminance. Thresholding raw luminance makes the ink
     follow the picture's contours, and the screen comes out as irregular blobs
     rather than dots — visible only under magnification. */
  const q = out.match(/<filter id="htQ\d"[\s\S]*?<\/filter>/)[0];
  assert.match(q, /<feTile/, "htQ takes luminance per pixel, not per cell");
  assert.ok(q.indexOf("feMorphology") < q.indexOf("feColorMatrix"),
    "htQ takes luminance before flattening the cell, which defeats the point");

  /* Coverage moves patch size only; it must not reach the dots. Comparing the
     two renders' radii directly would compare different things — the seed
     folds coverage in, so a different set of rulings gets populated. The
     invariant is per ruling: the ramp spans exactly half its own cell,
     whatever Coverage says. */
  for (const coverage of [5, 40, 100]) {
    const s = halftone({ coverage });
    const pats = [...s.matchAll(/<pattern id="htS\d"[^>]*width="([\d.]+)"[^>]*>(.*?)<\/pattern>/g)];
    assert.ok(pats.length, `no screen emitted at coverage ${coverage}`);
    for (const [, cell, body] of pats) {
      const r = Number(body.match(/<circle[^>]*r="([\d.]+)"/)[1]);
      assert.equal(r, Math.floor(Number(cell) / 2),
        `at coverage ${coverage} a ${cell}px ruling has a ${r} ramp — Coverage is reaching the dots`);
    }
  }

  /* And it does reach patch size, which is its actual job. */
  const area = (s) =>
    [...s.matchAll(/<clipPath id="htC\d">([\s\S]*?)<\/clipPath>/g)]
      .flatMap((m) => [...m[1].matchAll(/width="(\d+)" height="(\d+)"/g)])
      .reduce((a, m) => a + Number(m[1]) * Number(m[2]), 0);
  assert.ok(area(halftone({ coverage: 100 })) > area(halftone({ coverage: 5 })) * 2,
    "Coverage barely changes how much of the frame the patches cover");
});

test("halftone screens patches at more than one ruling", () => {
  /* Every patch had its own pitch in the original, which is what stops the
     screen reading as one uniform texture across the frame. */
  const out = halftone({ regionCount: 20, dotSize: 20 });
  const pitches = new Set([...out.matchAll(/<pattern id="htS\d"[^>]*width="([\d.]+)"/g)].map((m) => m[1]));
  assert.ok(pitches.size > 1, `all ${pitches.size} patches share one ruling`);
});

test("halftone keeps colour in the gaps", () => {
  /* It used to paint the region opaque black behind the dots, which read as a
     hole punched in the artwork rather than a screen laid over it. */
  const eff = core.initEffects();
  eff.halftoneRegions.enabled = true;
  const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });
  const layer = out.match(/<g data-l="halftone">([\s\S]*?)<\/g><\/g>/);
  assert.ok(layer, "halftone layer not found");
  const opaque = /fill="#0a0a0f"(?![^>]*opacity)/.test(layer[1]);
  assert.ok(!opaque, "halftone paints an opaque backdrop, erasing the colour beneath");
});

test("ascii flickers glyphs at independent times", () => {
  /* Animating a whole tier's opacity made every glyph blink in unison, which
     read as the layer strobing rather than letters twinkling. */
  const eff = core.initEffects();
  eff.dotScreen.enabled = true;
  eff.dotScreen.params.flicker = 90;
  const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });

  const durs = new Set([...out.matchAll(/<animate[^>]*dur="([\d.]+)s"/g)].map((m) => m[1]));
  const begins = new Set([...out.matchAll(/<animate[^>]*begin="(-?[\d.]+)s"/g)].map((m) => m[1]));
  assert.ok(durs.size > 4, `only ${durs.size} distinct flicker durations — glyphs blink together`);
  assert.ok(begins.size > 4, `only ${begins.size} distinct start phases — glyphs blink together`);
});

test("ascii composites the picture once, whatever the bands cost", () => {
  /* An earlier version rendered the image through a mask once per luminance
     tier. The bands are back — brightness has to bias the glyph — but only the
     greyscale GATES repeat; the picture itself is composited a single time.

     The gates are bounded too, at one region gate plus one per band. Measured
     at 719x949 they are free: the whole layer costs the same 17.5 ms a frame as
     the bare image until the twinkle starts animating. */
  const eff = core.initEffects();
  eff.dotScreen.enabled = true;
  const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });

  const layer = out.match(/<g data-l="ascii"[\s\S]*$/)[0];
  const composites = (layer.match(/<use href="#src/g) ?? []).length;
  assert.equal(composites, 1, `ascii composites the picture ${composites} times`);

  const defs = out.slice(0, out.indexOf('<g data-l="ascii"'));
  const gates = (defs.match(/<mask id="as(RM|B\d)"[^>]*><use href="#src/g) ?? []).length;
  assert.ok(gates <= 4, `ascii runs ${gates} gate passes over the source, budget is 4`);
});

test("image-gated layers sample the picture as displayed", () => {
  /* Slit Scan, Displacement Map, Pixel Distortion and Byte Bend all move the
     picture inside the base chain before an overlay paints. A layer that gates
     on image content and samples #srcImg builds its mask against geometry that
     is no longer on screen — the ASCII field sat exactly where it sat without
     Slit Scan while the wave slid out from under it. */
  const eff = core.initEffects();
  eff.slitScan.enabled = true;
  for (const k of ["dotScreen", "noiseMask", "edgeGlow", "liquidGlow", "blueScreen", "glowBloom"]) {
    eff[k].enabled = true;
  }
  const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });

  assert.match(out, /<g id="srcT"><use href="#srcImg" filter="url\(#glitch(Main|Look)\)"\/><\/g>/,
    "no treated source defined while a base chain is running");
  for (const [name, re] of [
    ["ascii region gate", /<mask id="asRM"[^>]*><use href="([^"]+)"/],
    ["ascii band gate", /<mask id="asB0"[^>]*><use href="([^"]+)"/],
    ["ascii glyphs", /<g mask="url\(#asM\)"[^>]*><use href="([^"]+)"/],
    ["noise mask", /<mask id="nmMask"[^>]*><use href="([^"]+)"/],
    ["noise grain", /<use href="([^"]+)" filter="url\(#nmGrain\)"/],
    ["edge glow", /<g data-l="edgeGlow"[^>]*><use href="([^"]+)"/],
    ["liquid glow", /<g data-l="liquidGlow"[^>]*><use href="([^"]+)"/],
    ["blue screen", /<mask id="bsMask"[^>]*><use href="([^"]+)"/],
    ["glow bloom", /<use href="([^"]+)"[^>]*filter="url\(#glowFilter\)"/],
    ["glow bloom sharp", /<use href="([^"]+)"[^>]*filter="url\(#glowFilterSharp\)"/],
  ]) {
    const m = out.match(re);
    assert.ok(m, `${name} did not paint`);
    assert.equal(m[1], "#srcT", `${name} samples the untreated picture`);
  }

  /* And nothing is defined when nothing reads it. */
  const solo = core.initEffects();
  solo.slitScan.enabled = true;
  assert.doesNotMatch(svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: solo }),
    /id="srcT"/, "treated source emitted with no layer reading it");
});

test("the treated source is defined exactly when a layer declares it", () => {
  /* build.ts derives the condition from `samplesTreated`, so declaring the flag
     is the whole change on this side. Renderer.sol has to spell the same set
     out as a bitmask instead, and the two silently disagreeing gives either a
     `#srcT` nothing defines — which renders as an empty <use>, so the layer
     vanishes — or an unread group in the defs. Gallery.t.sol checks the
     contract; this checks the flag actually reaches the markup. */
  for (const layer of svg.LAYERS) {
    const eff = core.initEffects();
    eff[layer.key].enabled = true;
    const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });
    const defined = out.includes('id="srcT"');
    assert.equal(defined, layer.samplesTreated === true,
      `${layer.key}: samplesTreated is ${layer.samplesTreated === true} but srcT ${defined ? "is" : "is not"} defined`);
    if (layer.samplesTreated === true) {
      assert.ok(out.includes('href="#srcT"'), `${layer.key} declares samplesTreated but never reads it`);
    }
  }
});

test("a layer painting its own copy of the picture carries the treatment", () => {
  /* Mirror, Melt / Drip, Melt Streams and Staircase all draw the source again
     rather than filtering what is beneath. Without the look they paint an
     untreated photograph over a treated one: with Slit Scan on, one side of
     Mirror's fold had the wave and the other did not.
     Inside the tube they keep the chain and lose only the channel split —
     crtBoost does its own misconvergence and the two would compound. Dropping
     the whole look there, which is what "suppressed for CRT" used to mean, is
     the same bug wearing a different hat. */
  for (const [what, extra, want] of [
    ["plain", [], /url\(#glitchMain\)/],
    ["with channel shift", ["rgbShift"], /url\(#glitchLook\)/],
    ["inside the tube", ["crtStatic"], /url\(#glitchMain\)/],
    ["tube + channel shift", ["crtStatic", "rgbShift"], /url\(#glitchMain\)/],
  ]) {
    const eff = core.initEffects();
    for (const k of ["mirror", "slitScan", ...extra]) eff[k].enabled = true;
    const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });
    const pic = out.match(/<g id="mirPic"[^>]*>(.*?)<\/g>/)[1];
    assert.match(pic, want, `mirror ${what}: reflected copy carries the wrong look`);
  }
});

test("the treated source knows about the mirror", () => {
  /* Mirror REPLACES a slab of the frame rather than sitting over it, so a mask
     cut from a source that does not know about it lands on the geometry the
     reflection covered — which is what put Noise Mask's grain on the wrong
     shape with Mirror and Slit Scan both on. It is the one order-1 layer that
     does this; Block Corrupt and Partial Glitch add to the picture rather than
     replacing it, and stay out. */
  const eff = core.initEffects();
  for (const k of ["mirror", "slitScan", "noiseMask"]) eff[k].enabled = true;
  const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });
  assert.match(out, /<g id="srcT"><use href="#srcImg"[^>]*\/><use href="#mirPic"\/><\/g>/,
    "the treated source is missing the reflection");

  /* And it stays out when Mirror is off, or every mask picks up a dangling
     reference to a group nothing defines. */
  const off = core.initEffects();
  for (const k of ["slitScan", "noiseMask"]) off[k].enabled = true;
  const plain = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: off });
  assert.doesNotMatch(plain, /#mirPic/, "referenced the reflection with Mirror off");
});

test("the tube redraws the picture as treated, and adopts what it covers", () => {
  /* CRT does not filter what is beneath it — it lays an opaque face and
     rebuilds the picture through the phosphor mask — so whatever it rebuilds
     from IS the picture, and everything painted before it is simply covered.
     In the worker that was harmless: orders 1 and 2 were baked into the pixels,
     so the image CRT redrew was already the corrupted one. Here they are a
     filter chain and a stack of overlays, and redrawing raw #srcImg cancelled
     all of them — switching the tube on turned Byte Bend, VHS, Block Corrupt,
     Halftone, Mirror, Data Mosh, Pixel Sort, Edge Glow and Frequency Mod off. */
  const band = ["mirror", "byteBend", "slitScan", "edgeGlow", "blockCorrupt",
    "partialGlitch", "dataMosh", "vhsTracking", "halftoneRegions", "pixelSort", "freqMod"];
  const eff = core.initEffects();
  for (const k of [...band, "crtStatic"]) eff[k].enabled = true;
  const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });

  /* The chain reaches the phosphor. Without this the tube shows a clean
     photograph however corrupted the picture beneath it was. */
  assert.match(out, /<g filter="url\(#crtBoost\)"><use href="#srcImg" filter="url\(#glitchMain\)"\/>/,
    "the phosphor redraws the untreated artwork");

  /* And every overlay at those orders is inside it — twice, because the
     phosphor markup is written for the main pass and again for the bloom. */
  for (const tag of ["mirror", "edgeGlow", "blockCorrupt", "partialGlitch",
    "dataMosh", "vhs", "halftone", "pixelSort", "freqMod"]) {
    assert.equal((out.match(new RegExp(`data-l="${tag}"`, "g")) ?? []).length, 2,
      `${tag} is not rendering inside the tube`);
  }

  /* With the tube off they paint once, on top, as before. */
  const off = core.initEffects();
  for (const k of band) off[k].enabled = true;
  const plain = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: off });
  for (const tag of ["mirror", "vhs", "freqMod"]) {
    assert.equal((plain.match(new RegExp(`data-l="${tag}"`, "g")) ?? []).length, 1,
      `${tag} duplicated with no tube to duplicate it`);
  }
});

test("byte bend's bands stay off each other's shoulders", () => {
  /* Both stages used to composite each band onto the previous one's output,
     which meant every band asked for its input over two different rectangles —
     its own, for the offset, and the whole filter region, for the composite.
     Nothing upstream is reused across two rects, so ten sections re-rasterised
     everything beneath them ten times over and the staircase doubled again per
     zone: 148 ms through the first, 371 through the third, past thirty seconds
     by the fourth, which is a black frame. With Pixel Distortion's three
     turbulences underneath, a third of the parameter space never painted.

     Two merges instead — sections off the chain input, zones off the sections —
     and the whole space lands under 200 ms. Only a real Chromium build shows
     the blowup, the bundled headless shell paints all of it in half a second,
     so this pins the structure rather than the timing. */
  const eff = core.initEffects();
  eff.byteBend.enabled = true;
  eff.byteBend.params.intensity = 100;
  eff.byteBend.params.diagonal = 100;
  const out = svg.buildSVG({ image: PNG_2x2, width: 480, height: 640, effects: eff });

  const merges = [...out.matchAll(/<feMerge result="(bbSec|bbStair)">(.*?)<\/feMerge>/g)];
  assert.equal(merges.length, 2, "expected one merge per stage");
  const [[, , secNodes], [, , zoneNodes]] = merges;

  /* Every section reads the same thing, and it is what the merge lays down
     first — otherwise the picture between the bands is missing. */
  const secFeeds = [...out.matchAll(/<fe[A-Za-z]+ in="([^"]+)"[^>]*result="bb(?:A|T)\d+"/g)].map((m) => m[1]);
  assert.ok(secFeeds.length >= 2, "fewer than two sections emitted");
  assert.equal(new Set(secFeeds).size, 1, "sections read different inputs, so they are chained");
  assert.match(secNodes, new RegExp(`^<feMergeNode in="${secFeeds[0].replace(/[$]/g, "\\$")}"/>`));

  /* And the zones read that merge, not each other. */
  const zoneFeeds = [...out.matchAll(/<feOffset in="([^"]+)"[^>]*result="bbZ\d+"/g)].map((m) => m[1]);
  assert.ok(zoneFeeds.length >= 2, "fewer than two zones emitted");
  assert.deepEqual([...new Set(zoneFeeds)], ["bbSec"], "zones do not read the sections' merge");
  assert.equal((zoneNodes.match(/<feMergeNode /g) ?? []).length, zoneFeeds.length + 1, "a zone is missing from the merge");
});

test("byte bend's staircase ramps, rather than jumping each band once", () => {
  /* The chevrons come from a shift that grows along the flow axis and folds —
     the worker's `floor(i / stepRows) * rate` under a modulo. One constant
     shift per zone is a band jump: no ramp, no fold, and nothing that reads as
     a stair. So the map has to be a ramp with more than one level in it, and
     it has to be tiled, or the period never repeats down the frame. */
  const eff = core.initEffects();
  eff.byteBend.enabled = true;
  Object.assign(eff.byteBend.params, { intensity: 100, chunkSize: 8, diagonal: 65, direction: "up" });
  const out = svg.buildSVG({ image: PNG_2x2, width: 480, height: 640, effects: eff });

  const zones = [...out.matchAll(/result="bbY(\d+)"/g)].map((m) => m[1]);
  assert.ok(zones.length >= 2, "fewer than two zones emitted");
  for (const z of zones) {
    const greys = [...out.matchAll(new RegExp(`flood-color="rgb\\((\\d+),(\\d+),0\\)"[^>]*result="bbF${z}_`, "g"))]
      .map((m) => `${m[1]},${m[2]}`);
    assert.ok(greys.length >= 3, `zone ${z} has ${greys.length} slabs — that is a jump, not a stair`);
    assert.ok(new Set(greys).size >= 3, `zone ${z}'s map is flat, so it displaces every row alike`);
    /* The channel the shift does not use stays at the 0.5 neutral, or the
       picture slides on both axes at once. */
    for (const g of greys) assert.match(g, /^\d+,128$/, `zone ${z} moves the other axis too`);
    /* Tiled, and the displacement reads the tiling — not the single period. */
    assert.match(out, new RegExp(`<feTile in="bbR${z}"[^>]*result="bbM${z}"`), `zone ${z}'s period is not tiled`);
    assert.match(out, new RegExp(`<feDisplacementMap in="bbW${z}" in2="bbM${z}"`), `zone ${z} does not displace by its map`);
  }
});

test("frequency mod paints last of its order, over the picture copies", () => {
  /* Frequency Mod replaces the picture: an opaque backdrop goes down and the
     frame is black except where a line falls. Every other order-2 overlay
     paints a copy of the picture, so any of them painted afterwards survives a
     replacement meant to be total — with VHS on, its bleed bands sat on top of
     the wave field looking like an unglitched photograph pasted over it. */
  const eff = core.initEffects();
  const copies = [
    ["vhsTracking", "vhs"], ["blockCorrupt", "blockCorrupt"],
    ["partialGlitch", "partialGlitch"], ["dataMosh", "dataMosh"],
    ["pixelSort", "pixelSort"], ["halftoneRegions", "halftone"],
    ["edgeGlow", "edgeGlow"], ["mirror", "mirror"],
  ];
  for (const [key] of copies) eff[key].enabled = true;
  eff.freqMod.enabled = true;
  const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });

  const fm = out.indexOf('data-l="freqMod"');
  assert.ok(fm > 0, "frequency mod painted nothing");
  for (const [key, tag] of copies) {
    const at = out.indexOf(`data-l="${tag}"`);
    assert.ok(at > 0, `${key} painted nothing`);
    assert.ok(at < fm, `${key} paints over the frequency mod backdrop`);
  }
});

test("ascii twinkle stays under the frame-cost knee", () => {
  /* Cost is flat to 64 animated glyphs and linear after: 64 costs 36 ms a frame
     at 719x949, 128 costs 62 and 256 costs 93. Re-parenting the animations into
     shared phase groups was tried and changed nothing, so nothing but the count
     brings this back. */
  const eff = core.initEffects();
  eff.dotScreen.enabled = true;
  eff.dotScreen.params.flicker = 100;
  const out = svg.buildSVG({ image: PNG_2x2, width: 719, height: 949, effects: eff });
  const n = (out.match(/<animate /g) ?? []).length;
  assert.ok(n <= 64, `ascii emits ${n} animated glyphs, budget is 64`);
});

test("ascii colour target selects on hue, not luminance", () => {
  /* `color` is the default and what most presets roll. It once gated on a
     mid-luminance band, which gave the effect no colour selectivity at all —
     the seed moved nothing and the glyphs landed wherever the midtones were. */
  const mk = (target, seed) => {
    const eff = core.initEffects();
    eff.dotScreen.enabled = true;
    eff.dotScreen.params.target = target;
    eff.dotScreen.params.seed = seed;
    return svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });
  };

  const gate = (out) => out.match(/<filter id="asR"[^>]*>([\s\S]*?)<\/filter>/)[1];
  assert.match(gate(mk("color", 7)), /hueRotate/, "colour target does not rotate hue");
  assert.doesNotMatch(gate(mk("dark", 7)), /hueRotate/, "luminance target rotates hue");

  const hues = new Set([7, 23, 61, 88].map((s) => gate(mk("color", s)).match(/values="(-?\d+)"/)[1]));
  assert.ok(hues.size === 4, `Color Pick reaches only ${hues.size} distinct hues from 4 seeds`);
});
