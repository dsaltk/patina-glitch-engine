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

test("with barriers on, every chain link is read once, through its feTile", () => {
  /* The barrier keeps a one-shot CPU raster's fragment costs adding rather
     than multiplying (see renderChain); the save path asks for it. A fragment
     that read a raw bfN would re-run everything beneath for each rect it asks
     for. Nothing fails; the save just takes far longer. */
  const eff = core.initEffects();
  for (const k of ["displacementMap", "pixelDistortion", "byteBend", "vhsTracking", "rgbShift", "colorChannel"]) eff[k].enabled = true;
  const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff, barriers: true });
  for (const id of ["glitchMain", "glitchLook"]) {
    const chain = out.match(new RegExp(`<filter id="${id}"[^>]*>([\\s\\S]*?)</filter>`))[1];
    const links = [...chain.matchAll(/result="(bf\d+)"/g)].map((x) => x[1]);
    assert.ok(links.length >= 3, `${id}: expected several links`);
    for (const bf of links) {
      const readers = [...chain.matchAll(new RegExp(`<(fe\\w+)[^>]*\\sin2?="${bf}"`, "g"))].map((x) => x[1]);
      assert.deepEqual(readers, ["feTile"], `${id}: ${bf} must be read only by its barrier`);
      assert.ok(chain.includes(`<feTile in="${bf}" result="bt${bf.slice(2)}"/>`), `${id}: ${bf} has no barrier`);
    }
  }
});

test("by default there are no barriers, and each link reads the one before it", () => {
  /* Live (and on chain) the picture is rasterised in tiles, where a barrier
     costs the whole frame per tile: off unless asked for. The chain must
     still be threaded — the next fragment reads bfN directly. */
  const eff = core.initEffects();
  for (const k of ["displacementMap", "pixelDistortion", "byteBend", "vhsTracking", "rgbShift", "colorChannel"]) eff[k].enabled = true;
  const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });
  for (const id of ["glitchMain", "glitchLook"]) {
    const chain = out.match(new RegExp(`<filter id="${id}"[^>]*>([\\s\\S]*?)</filter>`))[1];
    assert.ok(!/result="bt\d+"/.test(chain), `${id}: unexpected barrier`);
    const links = [...chain.matchAll(/result="(bf\d+)"/g)].map((x) => x[1]);
    assert.ok(links.length >= 3, `${id}: expected several links`);
    for (const bf of links.slice(0, -1)) assert.ok(new RegExp(`\\sin2?="${bf}"`).test(chain), `${id}: ${bf} is never read`);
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
     like. The ramp is the distance to the nearest edge of the cell and reaches
     its no-ink end there, all the way round, so ink cannot leave the cell at
     any brightness, and a dot is a square at every size. */
  const out = halftone({ coverage: 100, dotSize: 10 });
  const pats = [...out.matchAll(/<pattern id="htS\d"[^>]*width="([\d.]+)"[^>]*>(.*?)<\/pattern>/g)];
  assert.ok(pats.length, "halftone spot pattern not found");
  for (const [, cell, body] of pats) {
    assert.equal(body, `<rect width="${cell}" height="${cell}" fill="url(#htH)"/>` +
      `<path d="M0 0L${cell} ${cell}V0L0 ${cell}z" fill="url(#htG)"/>`);
  }
  /* The ramp rides in the source's alpha as 1 - S/2, so S = 1, no ink, is
     #808080: at both ends, down the cell and across it. */
  assert.match(out, /<linearGradient id="htG"><stop offset="0" stop-color="#808080"\/><stop offset=".5" stop-color="#fff"\/><stop offset="1" stop-color="#808080"\/><\/linearGradient><linearGradient id="htH" x2="0" y2="1" href="#htG"\/>/);
});

test("halftone radius comes from the picture, not from a parameter", () => {
  /* The previous version tiled a circle of one fixed radius taken from
     Coverage, so the screen carried no image response at all — the defining
     behaviour of an amplitude-modulated halftone was the one thing missing.
     The radius now falls out of thresholding (brightness + spot ramp). */
  const out = halftone();
  /* The threshold: 40 * SourceAlpha - 20 * B - 20 = 20 - 20 * (B + S), with
     the ramp S in the source's alpha as 1 - S/2. */
  const f = out.match(/<filter id="htF\d"[\s\S]*?<\/filter>/)[0];
  assert.match(f, /in="SourceAlpha"[^>]*operator="arithmetic"[^>]*k2="40" k3="-20" k4="-20"/,
    "no threshold turning the sum into ink");
  const mask = out.match(/<mask id="htM\d"[\s\S]*?<\/mask>/)[0];
  assert.match(mask, /fill="url\(#htS\d\)"/, "the spot ramp never reaches the screen");
  assert.match(out, /<g filter="url\(#htF\d\)"><g mask="url\(#htM\d\)"><use href="#srcImg"\/>/,
    "the mosaic does not read the picture with the ramp in its alpha");
  /* In the frame's colours: under a colour look the patches are drawn
     through #laneLook, or every dot keeps the original's colours over a
     recoloured frame and reads as a black blot. Never #srcT, which carries
     the treatment chain and would re-run it once per ruling. */
  const eff = core.initEffects();
  eff.halftoneRegions.enabled = true;
  eff.colorChannel = { enabled: true, params: { redBoost: 40, greenBoost: -20, blueBoost: 10 } };
  const looked = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });
  assert.match(looked, /<g mask="url\(#htM\d\)"><use href="#srcImg" filter="url\(#laneLook\)"\/>/,
    "halftone paints the untreated colours over a recoloured frame");
  assert.match(looked, /<filter id="laneLook"/, "the lane look halftone points at is never defined");
  assert.doesNotMatch(looked, /htM\d\)"><use href="#srcT"/, "halftone re-runs the treatment chain per ruling");
  /* The dot is a colour of the picture behind it, untouched: neither an
     average of the cell, which is a grey the picture does not have, nor inked. */
  assert.match(f, /<feComponentTransfer in="SourceGraphic" result="h4o"><feFuncA type="linear" slope="40" intercept="-[\d.]+"\/><\/feComponentTransfer><feMorphology in="h4o"/,
    "the dot is not the picture's own colour");
  assert.match(f, /<feComposite in="h5" in2="hM" operator="in"\/>/, "something recolours the dot after it is sampled");

  /* And that brightness is the CELL's, not the pixel's: the mosaic has to sample
     and dilate before luminance is taken. Thresholding raw luminance makes the
     ink follow the picture's contours, and the screen comes out as irregular
     blobs rather than dots — visible only under magnification. */
  assert.doesNotMatch(f, /<feTile/, "a second grid beside the ramp's: it drifts at every size but a multiple of the frame");
  assert.match(f, /<feMorphology/, "the mosaic never fills the cell");
  assert.ok(f.indexOf("feMorphology") < f.indexOf('result="hB"'),
    "luminance is taken before the cell is flattened, which thresholds the pixel not the cell");

  /* One mosaic per ruling, and one REFERENCE to it. A mosaic ends in
     feMorphology — the most expensive primitive in the spec — and the screen
     used to run it twice per ruling, once to colour the ink and once more in
     the mask that thresholded it (and before that a third time, as htQ). */
  assert.doesNotMatch(out, /id="htQ/, "the duplicated mosaic is back");
  for (const k of [0, 1, 2]) {
    const refs = (out.match(new RegExp(`url\\(#htF${k}\\)`, "g")) ?? []).length;
    assert.ok(refs <= 1, `ruling ${k}'s mosaic is evaluated ${refs} times — once does`);
  }

  /* Coverage moves patch size only; it must not reach the dots. Comparing the
     two renders' radii directly would compare different things — the seed
     folds coverage in, so a different set of rulings gets populated. The
     invariant is per ruling: the ramp spans exactly its own cell,
     whatever Coverage says. */
  for (const coverage of [5, 40, 100]) {
    const s = halftone({ coverage });
    const pats = [...s.matchAll(/<pattern id="htS\d"[^>]*width="([\d.]+)"[^>]*>(.*?)<\/pattern>/g)];
    assert.ok(pats.length, `no screen emitted at coverage ${coverage}`);
    for (const [, cell, body] of pats) {
      assert.ok(body.includes(`d="M0 0L${cell} ${cell}V0L0 ${cell}z"`),
        `at coverage ${coverage} a ${cell}px ruling's ramp is not its cell — Coverage is reaching the dots`);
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
  /* The body lives in defs as #htPic now, referenced where it paints and again
     inside the fuller gate so Edge Glow and Liquid Glow can see the dots. */
  const layer = out.match(/<g id="htPic">([\s\S]*?)<\/g><\/g>/);
  assert.ok(layer, "halftone body not found");
  assert.match(out, /<g data-l="halftone"><use href="#htPic"\/><\/g>/,
    "halftone no longer paints through its referenceable body");
  const opaque = /fill="#0a0a0f"(?![^>]*opacity)/.test(layer[1]);
  assert.ok(!opaque, "halftone paints an opaque backdrop, erasing the colour beneath");
});

test("ascii's letters and the noise's specks keep their size on any frame", () => {
  /* The website draws at 719x949 and the contract at 360x475. Counted in frame
     units both came out twice as large against the picture on chain. */
  const eff = core.initEffects();
  eff.dotScreen.enabled = eff.noiseMask.enabled = true;
  const at = (width, height) => {
    const out = svg.buildSVG({ image: PNG_2x2, width, height, effects: eff });
    const scale = +out.match(/<pattern id="asP0"[^>]*patternTransform="scale\(([\d.]+)\)"/)[1];
    return {
      letter: scale * +out.match(/<pattern id="asP0"[^>]* width="(\d+)"/)[1] / width,
      twinklers: out.match(/<text [^>]*opacity="0"/g).length,
      speck: 1 / (width * +out.match(/<feTurbulence type="fractalNoise" baseFrequency="([\d.]+)" numOctaves="2" seed="1" stitchTiles/)[1]),
    };
  };
  const site = at(719, 949), chain = at(360, 475);
  assert.equal(chain.twinklers, site.twinklers);
  for (const k of ["letter", "speck"]) assert.ok(Math.abs(chain[k] / site[k] - 1) < 0.003, `${k}: ${chain[k]} on chain, ${site[k]} on the site`);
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

  /* Two: the region, and the three bands as the three channels of one
     filtered copy (asG). They were four masks, and every one re-ran the base
     chain, because what a gate reads is the treated picture. */
  const defs = out.slice(0, out.indexOf('<g data-l="ascii"'));
  const gates = (defs.match(/<use href="#src[^"]*" filter="url\(#as(R|G)\)"/g) ?? []).length;
  assert.equal(gates, 2, `ascii runs ${gates} gate passes over the source, budget is 2`);
});

test("image-gated layers sample the picture as displayed", () => {
  /* Slit Scan, Displacement Map, Pixel Distortion and Byte Bend all move the
     picture inside the base chain before an overlay paints. A layer that gates
     on image content and samples #srcImg builds its mask against geometry that
     is no longer on screen — the ASCII field sat exactly where it sat without
     Slit Scan while the wave slid out from under it. */
  const eff = core.initEffects();
  eff.slitScan.enabled = true;
  for (const k of ["dotScreen", "noiseMask", "edgeGlow", "liquidGlow", "blueScreen", "glowBloom", "strobe"]) {
    eff[k].enabled = true;
  }
  const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });

  assert.match(out, /<g id="srcT"><use href="#srcImg" filter="url\(#glitch(Main|Look)\)"\/><\/g>/,
    "no treated source defined while a base chain is running");
  /* Two gates, by what the layer is asking. A MASK wants geometry — where is
     the picture — and takes the lean `#srcT`. A layer that REDRAWS the frame,
     or DERIVES light from it, wants substance — what is actually on screen —
     and takes `#srcTF`, which also carries the order-2 bodies (Block Corrupt,
     Data Mosh, Halftone).

     The glows are the derive case: painting after Halftone only decides where
     their light LANDS, and sampling #srcT meant they traced the plain picture
     and screened that over the dots instead of responding to them.
     Sampling #srcImg is the bug either way: the mask lands on geometry the
     chain already moved. Keeping masks off #srcTF is not fussiness — it is
     four fewer renders of those bodies on a heavy frame. */
  for (const [name, re, want] of [
    ["ascii region gate", /<mask id="asRM"[^>]*><use href="([^"]+)"/, "#srcT"],
    ["ascii band gate", /<mask id="asM"[^>]*><g filter="url\(#asS\)"><use href="([^"]+)" filter="url\(#asG\)"/, "#srcT"],
    ["ascii glyphs", /<g mask="url\(#asM\)"[^>]*><use href="([^"]+)"/, "#srcTF"],
    /* The mask wants geometry, but its wash covers enough of the frame to
       draw the subject by itself, so it takes #srcTG, which keeps the chain
       on the lite tier. The GRAIN is coloured from the picture and paints
       last, over Block Corrupt, Data Mosh and Halftone, so it takes the
       fuller one — reading #srcT laid a grainy copy of the plain picture over
       all of them. */
    ["noise mask", /<mask id="nmMask"[^>]*><use href="([^"]+)"/, "#srcTG"],
    /* Strobe's flashes re-form the frame's darks, the same case. */
    ["strobe patches", /<g filter="url\(#sbR0\)"><use href="([^"]+)"/, "#srcTG"],
    /* Through a promoted child, so the stepping grain reads a cached raster. */
    ["noise grain", /<g filter="url\(#nmGrain\)"><g style="will-change:transform"><use href="([^"]+)"\/>/, "#srcTF"],
    ["edge glow", /<g data-l="edgeGlow"[^>]*><use href="([^"]+)"/, "#srcTF"],
    /* Through the still half: the animated filter reads lgStat's cached raster. */
    ["liquid glow", /<g data-l="liquidGlow"[^>]*><g filter="url\(#liquidGlow\)"><g style="will-change:transform"><use href="([^"]+)" filter="url\(#lgStat\)"/, "#srcTF"],
    ["blue screen", /<mask id="bsMask"[^>]*><use href="([^"]+)"/, "#srcT"],
    ["glow bloom", /<use href="([^"]+)"[^>]*filter="url\(#glowFilter\)"/, "#srcT"],
    ["glow bloom sharp", /<use href="([^"]+)"[^>]*filter="url\(#glowFilterSharp\)"/, "#srcT"],
  ]) {
    const m = out.match(re);
    assert.ok(m, `${name} did not paint`);
    assert.equal(m[1], want, `${name} samples ${m[1]}, expected ${want}`);
  }

  /* And nothing is defined when nothing reads it. */
  const solo = core.initEffects();
  solo.slitScan.enabled = true;
  assert.doesNotMatch(svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: solo }),
    /id="srcT"/, "treated source emitted with no layer reading it");
});

test("the treated source is defined exactly when a layer declares it", () => {
  /* build.ts derives the condition from `samplesTreated`, so declaring the flag
     is the whole change on this side. PatinaRenderer.sol has to spell the same set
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
  /* Mirror, Melt / Drip and Staircase all draw the source again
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
    "dataMosh", "vhsTracking", "halftoneRegions", "freqMod"];
  /* Frequency Mod covers the tube outright (it is the screen, opaque), and
     with it on the phosphor is not emitted at all — so the tube's own
     structure is asserted without it, and Frequency Mod's place separately. */
  const eff = core.initEffects();
  for (const k of [...band, "crtStatic"]) if (k !== "freqMod") eff[k].enabled = true;
  const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });
  const effFm = core.initEffects();
  for (const k of [...band, "crtStatic"]) effFm[k].enabled = true;
  const outFm = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: effFm });

  /* The chain reaches the phosphor. Without this the tube shows a clean
     photograph however corrupted the picture beneath it was. */
  assert.match(out, /<g filter="url\(#crtBoost\)"><use href="#srcImg" filter="url\(#glitchMain\)"\/>/,
    "the phosphor redraws the untreated artwork");

  /* And every overlay at those orders is inside it — ONCE. The phosphor used
     to be written twice, for the main pass and again for the bloom, which
     doubled the most expensive content in the document: the treatment chain
     plus everything re-parented into the tube. #crtTube now derives the bloom
     from the same raster inside one filter graph, so the slot is emitted once.

     Which means a count alone no longer proves anything — one occurrence is
     also what a layer painting on TOP of the tube would give. Assert position:
     the slot sits between the phosphor's boost and the dot mask that closes
     it, so anything re-parented must land in that window. */
  const boost = out.indexOf('filter="url(#crtBoost)"');
  const triad = out.indexOf('fill="url(#crtTriad)"');
  assert.ok(boost !== -1 && triad > boost, "the phosphor is not built as expected");
  /* Mirror swaps a slab of the picture and rebuilds inside the tube. */
  for (const tag of ["mirror"]) {
    const hits = [...out.matchAll(new RegExp(`data-l="${tag}"`, "g"))].map((m) => m.index);
    assert.equal(hits.length, 1, `${tag} is emitted ${hits.length} times, expected once`);
    assert.ok(hits[0] > boost && hits[0] < triad,
      `${tag} is not rendering inside the tube`);
  }
  /* The layers that ADD damage paint over it, once, after the tube's group
     closes. Inside, the phosphor's gain and bloom washed them into the glow
     around them and Block Corrupt all but vanished. Before the tube they would
     be covered outright. */
  /* Where the tube's own <g> closes, by depth from its opening tag. */
  const crtOpen = out.lastIndexOf("<g", out.indexOf('data-l="crtStatic"'));
  let depth = 0, tubeEnd = -1;
  for (const m of out.slice(crtOpen).matchAll(/<g[\s>]|<\/g>/g)) {
    depth += m[0] === "</g>" ? -1 : 1;
    if (depth === 0) { tubeEnd = crtOpen + m.index; break; }
  }
  assert.ok(tubeEnd > triad, "could not find where the tube closes");
  for (const tag of ["edgeGlow", "blockCorrupt", "dataMosh", "vhs", "halftone"]) {
    const hits = [...out.matchAll(new RegExp(`data-l="${tag}"`, "g"))].map((m) => m.index);
    assert.equal(hits.length, 1, `${tag} is emitted ${hits.length} times, expected once`);
    assert.ok(hits[0] > tubeEnd, `${tag} is not painting over the tube`);
  }
  /* Each damage layer in its own skin, so the bare ones keep their place
     between them: Halftone and Edge Glow bare, the rest skinned, and Frequency
     Mod — a replacement — still last. */
  const skinned = (tag, o = out) => new RegExp(`<g filter="url\\(#crtSkin\\)">\\s*<g data-l="${tag}"`).test(o);
  for (const tag of ["blockCorrupt", "dataMosh", "vhs"]) assert.ok(skinned(tag), `${tag} is not in its own skin`);
  assert.ok(skinned("freqMod", outFm), "freqMod is not in its own skin");
  for (const tag of ["halftone", "edgeGlow"]) assert.ok(!skinned(tag), `${tag} should paint bare, in front of the screen`);
  /* Covered: no phosphor, no base picture under it, the skin still defined,
     the tube's (cheap, promoted) shell still there. */
  assert.match(outFm, /data-l="crtStatic"/, "the covered tube's shell went too");
  assert.doesNotMatch(outFm, /filter="url\(#crtTube\)"/, "the covered tube is still rasterised");
  const base = (o) => /^<rect[^>]*\/>\s*<use href="#srcImg"/.test(o.slice(o.indexOf("</defs>") + 7));
  assert.ok(base(out), "the base picture under an uncovered tube is gone");
  assert.ok(!base(outFm), "the base picture under a covered tube is still drawn");
  assert.match(outFm, /<filter id="crtSkin"/, "the skin went with the tube");
  for (const tag of ["blockCorrupt", "dataMosh", "vhs", "halftone", "edgeGlow"]) {
    assert.equal((outFm.match(new RegExp(`data-l="${tag}"`, "g")) ?? []).length, 1, `${tag} lost under a covered tube`);
  }
  const at = (tag) => outFm.indexOf(`data-l="${tag}"`);
  /* Frequency Mod becomes the screen with the tube on: first over it, so the
     rest of the damage paints over its opaque frame instead of under it. */
  for (const tag of ["blockCorrupt", "dataMosh", "vhs", "halftone", "edgeGlow"]) {
    assert.ok(at("freqMod") < at(tag), `Frequency Mod covers ${tag} with the tube on`);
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
    ["dataMosh", "dataMosh"], ["halftoneRegions", "halftone"],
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

test("the tube at full opacity covers the base stack", () => {
  /* The tube's group opens with an opaque black rect and carries the Opacity
     slider as its group opacity. At 100 the base picture beneath it (the
     whole treatment chain, and Mirror's reflection appended for the sub-100
     case) can never be seen, so it is not painted. Below 100 it shows through
     and must stay. */
  const eff = core.initEffects();
  for (const k of ["byteBend", "mirror", "crtStatic"]) eff[k].enabled = true;
  const paintOf = (op) => {
    eff.crtStatic.params.opacity = op;
    const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });
    const paint = out.slice(out.lastIndexOf("</defs>"));
    return paint.slice(0, paint.indexOf('data-l="crtStatic"'));
  };
  assert.match(paintOf(99), /<use href="#srcImg" filter="url\(#glitchMain\)"\/><use href="#mirPic"\/>/, "below 100 the base stack must stay");
  assert.doesNotMatch(paintOf(100), /<use /, "the base stack is painted under an opaque tube");
});

test("ascii twinkle stays under the frame-cost knee", () => {
  /* Re-measured at 719x949 after the layer changed; the old table (flat to 64,
     then 62 ms at 128 and 93 at 256) no longer holds:

         cap 64 -> 60 glyphs,  78 ms      cap 256 -> 243 glyphs, 117 ms
         cap 128 -> 121 glyphs, 85 ms     cap 512 -> 512 glyphs, 212 ms
         cap 192 -> 182 glyphs, 121 ms

     The other ceiling is BYTES, not time: each twinkler is 174 bytes of markup
     and the worst render is 330 KB against the 400 KB assertion above. 512 is
     what fits with room; 800 would leave ~20 KB.

     What costs is the painted area of animated content, not the element count —
     which is why making each glyph flicker faster and harder was free, and only
     the count is not. The budget is a ceiling on unbounded growth, not on the
     current value: nothing but the count brings the frame cost back. */
  const eff = core.initEffects();
  eff.dotScreen.enabled = true;
  eff.dotScreen.params.flicker = 100;
  const out = svg.buildSVG({ image: PNG_2x2, width: 719, height: 949, effects: eff });
  const n = (out.match(/<animate /g) ?? []).length;
  assert.ok(n <= 512, `ascii emits ${n} animated glyphs, budget is 512`);

  /* And it must be a BREATH, not a strobe. This is the one animation in the
     piece that is deliberately interpolated: Pixelate and CRT Static step
     because they want a hard electrical snap, ASCII wants a soft twinkle, and
     stepping it turns the twinkle into a strobe. Two pulses a cycle at the
     quarter points — one reads as a slow fade, two reads as twinkling. */
  const tw = out.match(/<animate attributeName="opacity" values="[^"]*" keyTimes="[^"]*"[^>]*>/);
  assert.ok(tw, "no twinkle animation emitted");
  assert.doesNotMatch(tw[0], /calcMode="discrete"/,
    "twinkle steps — that is a strobe, not a breath");
  assert.match(tw[0], /values="0;1;0;1;0" keyTimes="0;0\.25;0\.5;0\.75;1"/,
    "twinkle is not two pulses at the quarter points");
  /* Spread, not a fixed value: a fixed duration makes the field pulse in
     unison like a heartbeat. Negative begin so glyphs are already mid-cycle at
     load rather than staggering into life over the first seconds. */
  const durs = [...out.matchAll(/<animate [^>]*dur="([\d.]+)s"/g)].map((m) => Number(m[1]));
  assert.ok(Math.min(...durs) < Math.max(...durs), "every twinkle shares one duration");
  assert.match(out, /<animate [^>]*begin="-/, "twinkle begins are not negative");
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

test("animated filters read a promoted, still child", () => {
  /* Chromium re-runs an animated filter's whole graph every SMIL tick and
     keeps nothing between ticks; the only cache is a promoted element's
     raster. So Liquid Flow and Liquid Glow split what never moves into a
     still filter on a will-change child, and the animated filter on its
     parent reads that. Dropping the will-change, or letting an <animate>
     into the still half, renders exactly the same picture and takes a
     retina Extreme frame from 10 ms back to 130. */
  const eff = core.initEffects();
  for (const k of ["liquidFlow", "liquidGlow", "byteBend", "mirror"]) eff[k].enabled = true;
  const out = svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });
  for (const [moving, still] of [["liqNeon", "liqStat"], ["liquidGlow", "lgStat"]]) {
    assert.match(out, new RegExp(`<g filter="url\\(#${moving}\\)"><g style="will-change:transform"><use href="[^"]+" filter="url\\(#${still}\\)"/></g></g>`),
      `${moving} must sit on a promoted child carrying ${still}`);
    assert.equal((out.match(new RegExp(`url\\(#${moving}\\)`, "g")) ?? []).length, 1, `${moving} applied more than once`);
    const body = out.match(new RegExp(`<filter id="${still}"[^>]*>([\\s\\S]*?)</filter>`))[1];
    assert.doesNotMatch(body, /<animate/, `${still} animates, so it is no longer cached`);
    assert.match(out.match(new RegExp(`<filter id="${moving}"[^>]*>([\\s\\S]*?)</filter>`))[1], /<animate/, `${moving} has nothing left to animate`);
  }
});

test("baked looks: offered only when still and worn, and every wearer swapped for the picture", () => {
  /* The save path rasterises each still look once and hands it back as
     `baked`; a look left in place re-runs the whole chain per frame, and a
     baked look that animated would freeze motion the viewer shows. */
  let offered = 0;
  for (let id = 1; id <= 60; id++) {
    const effects = core.generateForToken(core.tokenSeed(id), 70, core.severityFor(70));
    const opts = { image: PNG_2x2, width: W, height: H, effects, barriers: true };
    const plain = svg.buildSVG(opts);
    const bakes = svg.lookBakes(opts);
    for (const b of bakes) {
      const filter = plain.match(new RegExp(`<filter id="${b.look}"[\\s\\S]*?</filter>`));
      assert.ok(filter, `token ${id}: ${b.look} offered but not defined`);
      assert.ok(!/<(animate|set)\b/.test(filter[0]), `token ${id}: ${b.look} animates and was offered`);
      assert.ok(plain.includes(`href="#srcImg" filter="url(#${b.look})"`), `token ${id}: ${b.look} offered but nothing wears it`);
      assert.ok(b.svg.includes(`<use href="#srcImg" filter="url(#${b.look})"/>`));
    }
    offered += bakes.length;
    const baked = svg.buildSVG({ ...opts, baked: Object.fromEntries(bakes.map((b) => [b.look, PNG_2x2])) });
    for (const b of bakes) {
      assert.ok(!baked.includes(`href="#srcImg" filter="url(#${b.look})"`), `token ${id}: a wearer of ${b.look} was left`);
      assert.ok(baked.includes(`<image id="bk_${b.look}"`), `token ${id}: bk_${b.look} not defined`);
    }
    /* without `baked`, the option changes nothing */
    assert.equal(svg.buildSVG({ ...opts, baked: undefined }), plain);
  }
  assert.ok(offered > 0, "no look was ever offered for baking");
});

/* ── what decay must not take back (28 Dec) ── */

const oneEffect = (key, params) => {
  const eff = core.initEffects();
  eff[key].enabled = true;
  Object.assign(eff[key].params, params);
  return svg.buildSVG({ image: PNG_2x2, width: W, height: H, effects: eff });
};

test("byte bend keeps its wrapped palette at every intensity", () => {
  /* It was dropped above Hard once, and a piece recoloured for fifty transfers
     went back to its own colours at Extreme. */
  for (const intensity of [10, 50, 51, 70, 100])
    assert.match(oneEffect("byteBend", { intensity }), /<feFuncR type="table" tableValues="0 0\.168 0\.337 0\.506 0\.675 0\.843 0\.012 0\.181 0\.35"\/>/, `intensity ${intensity}`);
});

test("kaleidoscope folds both ways and covers the frame", () => {
  const out = oneEffect("mirror", { mode: "kaleidoscope" });
  const pic = out.match(/<g id="mirPic">(.*?)<\/g><\/g>/)[0];
  assert.deepEqual([...pic.matchAll(/scale\((-?1,-?1)\)/g)].map((x) => x[1]), ["-1,1", "1,-1", "-1,-1"]);
  const seen = new Set();
  for (const [, id] of pic.matchAll(/clip-path="url\(#([^)]+)\)"/g)) {
    const [x, y, w, h] = out.match(new RegExp(`<clipPath id="${id}"><rect x="(\\d+)" y="(\\d+)" width="(\\d+)" height="(\\d+)"`)).slice(1).map(Number);
    for (let i = x; i < x + w; i++) for (let j = y; j < y + h; j++) seen.add(j * W + i);
  }
  assert.equal(seen.size, W * H);
});
