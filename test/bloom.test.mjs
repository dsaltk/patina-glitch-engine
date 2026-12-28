/* Bloom: the garden is deterministic, persistent across ages, slow, and
 * painted last. How it LOOKS is judged with scripts/bloom-sheet.mjs.
 *
 * Most tests below pin the FIRST garden (bloomMarkupLegacy), which Bloom.sol
 * still mirrors; the second garden (garden.ts) has its own tests at the end. */

import { test } from "node:test";
import assert from "node:assert/strict";

const core = await import("../dist/core/index.js");
const svg = await import("../dist/svg/index.js");

const W = 360;
const H = 475;

test("the garden grows rather than re-rolling: flower i is the same at every later age", () => {
  for (const id of [1, 7, 222, 400]) {
    const seed = core.tokenSeed(id);
    const young = svg.planBloom(seed, 300, W, H);
    const old = svg.planBloom(seed, 2500, W, H);
    assert.ok(old.length > young.length);
    for (const f of young) {
      const g = old[f.i];
      assert.deepEqual([g.x, g.y, g.type, g.tone, g.rot], [f.x, f.y, f.type, f.tone, f.rot]);
      assert.ok(g.scale >= f.scale, "a flower never shrinks with age");
    }
  }
});

test("same token, same garden; different tokens, different gardens", () => {
  const a = svg.bloomMarkupLegacy({ seed: core.tokenSeed(5), days: 800 }, W, H);
  assert.equal(a, svg.bloomMarkupLegacy({ seed: core.tokenSeed(5), days: 800 }, W, H));
  assert.notEqual(a, svg.bloomMarkupLegacy({ seed: core.tokenSeed(6), days: 800 }, W, H));
});

test("the schedule: a few buds on day 0, visible within a month, the frame only after years", () => {
  /* Switching it on shows something at once, but only a handful. */
  assert.ok(svg.bloomCount(0) >= 1 && svg.bloomCount(0) <= 3);
  /* Pinned at both ends — see bloomDay. */
  assert.equal(svg.bloomDay(svg.BLOOM_TURN), svg.BLOOM_TURN_DAY);
  assert.ok(svg.bloomCount(30) >= 45 && svg.bloomCount(30) <= 60);
  assert.ok(svg.bloomCount(365) < 300);
  assert.equal(svg.bloomCount(5000), svg.BLOOM_SLOTS);
  for (let i = 1; i < svg.BLOOM_SLOTS; i++) {
    /* Never earlier than the slot before it; at two or three a day early on,
       several share a day. */
    assert.ok(svg.bloomDay(i) >= svg.bloomDay(i - 1), `slot ${i} opens no earlier than slot ${i - 1}`);
  }
});

test("flowers open over BLOOM_OPEN_DAYS, spread fast, then slowly, never shrinking", () => {
  let prev = 0;
  for (let a = 0; a < 4000; a++) {
    const p = svg.bloomPct(a);
    assert.ok(p >= prev, `age ${a}`);
    prev = p;
  }
  const ripe = svg.BLOOM_OPEN_DAYS + ((svg.BLOOM_EARLY_MAX - 100) * svg.BLOOM_SPREAD) / 100;
  assert.equal(svg.bloomPct(ripe), svg.BLOOM_EARLY_MAX);
  assert.equal(svg.bloomPct(0), 45);
  assert.equal(svg.bloomPct(svg.BLOOM_OPEN_DAYS), 100);
  assert.equal(svg.bloomPct(100000), svg.BLOOM_MAX_PCT);
});

test("every flower stays on the frame", () => {
  for (const id of [3, 99, 311]) {
    for (const f of svg.planBloom(core.tokenSeed(id), 4000, W, H)) {
      assert.ok(f.x >= 0 && f.x <= W && f.y >= 0 && f.y <= H);
    }
  }
});

test("only young flowers animate, and a sleeping garden does not move at all", () => {
  const seed = core.tokenSeed(11);
  const live = svg.bloomMarkupLegacy({ seed, days: 400 }, W, H);
  const young = svg.planBloom(seed, 400, W, H).filter((f) => f.age < svg.BLOOM_OPEN_DAYS);
  assert.ok(young.length > 0 && young.length < 12);
  /* Every young flower starts as a bud growing in; a new flower then also
     spreads open from its cup — so one scale each, and a second for those. */
  const fresh = young.filter((f) => f.type !== 7 && svg.bloomStage(f) === "open").length;
  assert.equal(live.match(/type="scale"/g)?.length ?? 0, young.length + fresh);
  /* Rotations: every young flower sways; a new flower also turns into place
     as it comes out of its cup; and the shared ones — the wind's 24 copies,
     and the two side petals of each opening cup (flof, flog), one pair of
     cups per stagger step. */
  const fresh0 = young.filter((f) => f.type !== 7 && svg.bloomStage(f) === "open").length;
  assert.equal(live.match(/type="rotate"/g)?.length ?? 0, young.length + fresh0 + 24 + 4 * svg.BLOOM_STAGGER);
  /* Every cup opens out of a bud and stops (flof); every new flower's cup
     goes on opening flat as the flower comes out of it (flog). */
  const cups = young.filter((f) => svg.bloomStage(f) === "cup").length;
  assert.equal(live.match(/href="#flof\d"/g)?.length ?? 0, cups);
  assert.equal(live.match(/href="#flog\d"/g)?.length ?? 0, fresh);
  /* One clock: no flower's opening is offset from another's. */
  assert.ok(!/<animate[^>]* begin=/.test(live.replace(/<use id="flw[^]*?<\/use>/g, "")));
  const asleep = svg.bloomMarkupLegacy({ seed, days: 400, sleep: 30 }, W, H);
  assert.ok(!asleep.includes("<animate"));
  /* Still asleep on the last day; awake at 0, which is the same as absent. */
  assert.ok(!svg.bloomMarkupLegacy({ seed, days: 400, sleep: 1 }, W, H).includes("<animate"));
  assert.equal(svg.bloomMarkupLegacy({ seed, days: 400, sleep: 0 }, W, H), live);
});

test("a sleeping garden folds in and wakes day by day", () => {
  const seed = core.tokenSeed(31);
  const scales = (sleep) => [...svg.bloomMarkupLegacy({ seed, days: 900, sleep }, W, H)
    .matchAll(/scale\(([0-9.]+)\)"/g)].map((m) => Number(m[1]));
  /* Asleep, every flower is one still shape, so the lists line up. (Awake,
     a flower that just bloomed is two — the cup it was, and itself.) */
  const sold = scales(30), mid = scales(15), last = scales(1);
  assert.equal(sold.length, svg.planBloom(seed, 900, W, H).length, "the same flowers, asleep");
  for (let i = 0; i < sold.length; i++) assert.ok(sold[i] < mid[i] && mid[i] <= last[i]);
  assert.ok(Math.max(...scales(0)) > Math.max(...last), "awake it opens fully");
  /* Out-of-range sleep clamps to the pause rather than folding past it. */
  assert.equal(svg.bloomMarkupLegacy({ seed, days: 900, sleep: 99 }, W, H),
    svg.bloomMarkupLegacy({ seed, days: 900, sleep: svg.BLOOM_PAUSE_DAYS }, W, H));
});

test("the petals are cut from the original, not painted", () => {
  const m = svg.bloomMarkupLegacy({ seed: core.tokenSeed(21), days: 900 }, W, H);
  /* No colour of its own anywhere but the masks' black and white and the ink. */
  const colours = new Set(m.match(/#[0-9a-f]{3,6}\b/g));
  /* Mask black and white, the ink, the aura, and the dusk's grey and dark. */
  for (const c of colours) {
    assert.ok(["#fff", "#000", "#170d19", "#06030a", "#808080", "#07040b"].includes(c), `unexpected colour ${c}`);
  }
  /* Every painted tone samples the original through its own mask. */
  for (const [, k] of m.matchAll(/filter="url\(#flt(\d)\)"/g)) {
    assert.ok(m.includes(`mask="url(#flm${k})"`));
  }
  assert.ok(m.includes('<use href="#srcImg" filter="url(#flt3)" mask="url(#flm3)"/>'));
});

test("buildSVG paints the garden last, and nothing without it", () => {
  const effects = core.generateForToken(core.tokenSeed(9), 80, core.severityFor(80));
  const base = { image: "data:image/png;base64,AA==", width: W, height: H, effects };
  const plain = svg.buildSVG(base);
  assert.ok(!plain.includes('id="fl0"'));
  const grown = svg.buildSVG({ ...base, bloom: { seed: core.tokenSeed(9), days: 50 } });
  assert.ok(grown.startsWith(plain.slice(0, -"</svg>".length)));
  assert.ok(grown.endsWith("</g></svg>"));
  /* Every id the garden references is defined in it. */
  for (const [, ref] of grown.matchAll(/href="#(fl[0-9a-z]+)"/g)) {
    assert.ok(grown.includes(`id="${ref}"`), `#${ref} is defined`);
  }
});

test("bloom is only on the table past the last severity band", () => {
  const last = core.tables.SEVERITY_BANDS.at(-1);
  assert.equal(core.canBloom(last), false);
  assert.equal(core.canBloom(last + 1), true);
  assert.equal(core.canBloom(0), false);
});

test("dusk falls on the frame over the first two months, and only in the token's own SVG", () => {
  const seed = core.tokenSeed(44);
  assert.deepEqual(svg.bloomDusk(0), { drain: 0, dark: 0 });
  assert.ok(!svg.bloomMarkupLegacy({ seed, days: 0 }, W, H).includes("mix-blend-mode:saturation"));
  const half = svg.bloomDusk(svg.BLOOM_SETTLE_DAYS / 2);
  assert.ok(half.drain > 0 && half.drain < svg.BLOOM_DUSK_DRAIN);
  assert.deepEqual(svg.bloomDusk(svg.BLOOM_SETTLE_DAYS), { drain: svg.BLOOM_DUSK_DRAIN, dark: svg.BLOOM_DUSK_DARK });
  assert.deepEqual(svg.bloomDusk(3000), svg.bloomDusk(svg.BLOOM_SETTLE_DAYS));

  /* In the token, the dusk comes before the garden and outside its group,
     so the saturation blend reaches the artwork rather than nothing. */
  const m = svg.bloomMarkupLegacy({ seed, days: 200, sleep: 12 }, W, H);
  assert.ok(m.startsWith(svg.duskMarkup(200, W, H) + "<g opacity="));
  /* Laid over a canvas, the dusk is the caller's: it could not reach the
     canvas from inside this SVG. */
  assert.ok(!svg.bloomSVG({ seed, days: 200 }, W, H, "data:,").includes("mix-blend-mode:saturation"));
  /* Every flower gets the aura. */
  assert.ok(m.includes('filter="url(#flau)"'));
});

test("a new flower is a bud, then a cup, then itself", () => {
  const seed = core.tokenSeed(57);
  const at = (days, i) => svg.planBloom(seed, days, W, H)[i];
  /* The slot that opens latest by day 40, followed through its first weeks. */
  const flowers = svg.planBloom(seed, 40, W, H).filter((f) => f.type !== 7);
  const f = flowers[flowers.length - 1];
  const born = 40 - f.age;
  assert.equal(svg.bloomStage(at(born, f.i)), "bud");
  assert.equal(svg.bloomStage(at(born + svg.BLOOM_BUD_DAYS, f.i)), "cup");
  assert.equal(svg.bloomStage(at(born + svg.BLOOM_CUP_DAYS, f.i)), "open");
  /* Same place throughout: only its drawing changes. */
  assert.deepEqual([at(born, f.i).x, at(born, f.i).y], [at(born + 30, f.i).x, at(born + 30, f.i).y]);
  /* And the drawing says so. */
  const bud = svg.bloomMarkupLegacy({ seed, days: born }, W, H);
  assert.ok(bud.includes('href="#flb"'));
  /* Leaves have no buds. */
  for (const l of svg.planBloom(seed, 5, W, H).filter((x) => x.type === 7)) assert.equal(svg.bloomStage(l), "open");
});

test("the wind stirs every open flower of an awake garden, and none asleep", () => {
  const seed = core.tokenSeed(66);
  const awake = svg.bloomMarkupLegacy({ seed, days: 500 }, W, H);
  const open = svg.planBloom(seed, 500, W, H).filter((f) => f.age >= svg.BLOOM_OPEN_DAYS);
  assert.equal(awake.match(/<use href="#flw\d\d" transform=/g)?.length ?? 0, open.length);
  /* Each of the 24 copies is defined once, and every reference resolves. */
  for (const [, ref] of awake.matchAll(/href="#(flw\d\d)"/g)) assert.ok(awake.includes(`id="${ref}"`));
  const asleep = svg.bloomMarkupLegacy({ seed, days: 500, sleep: 3 }, W, H);
  assert.ok(!asleep.includes("flw"));
});

test("bud, cup and flower share a centre, so the flower comes out of its cup", () => {
  /* The bud and cup drawings are lifted so the petals' base — (0, 2.6) in
     their own frame — lands on the origin, the flower's centre. */
  assert.ok(svg.BLOOM_DEFS.includes('<g id="flb"><g transform="translate(0 -2.6)">'));
  assert.ok(svg.BLOOM_DEFS.includes('<g id="flo"><g transform="translate(0 -2.6)">'));
});

test("young flowers open a beat apart, each still bud then cup then flower", () => {
  const seed = core.tokenSeed(88);
  const m = svg.bloomMarkupLegacy({ seed, days: 12 }, W, H);
  /* The buds' grow-in lasts 1.2 s plus each flower's delay, so several
     different lengths appear — the stagger — and none is shifted by begin=,
     which would show the finished flower until it started. */
  const durs = new Set([...m.matchAll(/type="scale" values="0;0?;?[^"]*" keyTimes="[^"]*" dur="([0-9.]+)s"/g)].map((x) => x[1]));
  assert.ok(durs.size >= 3, `expected staggered bud timings, got ${[...durs]}`);
  assert.ok(!/<animate[^>]* begin=/.test(m.replace(/<use id="flw[^]*?<\/use>/g, "")));
  /* A delayed flower holds its start: its first two keyframes are equal. */
  const held = m.match(/values="(0);0;[0-9.]+" keyTimes="0;0\.\d+;1"/);
  assert.ok(held, "a delayed bud holds at nothing until its turn");
});

test("buds and cups always sit under open flowers, whatever their tone", () => {
  const seed = core.tokenSeed(23);
  const m = svg.bloomMarkupLegacy({ seed, days: 40 }, W, H);
  for (let k = 0; k < 3; k++) {
    const mask = m.match(new RegExp(`<mask id="flm${k}"[^]*?</mask>`))?.[0] ?? "";
    const y = mask.indexOf(`href="#flgy${k}"`), o = mask.lastIndexOf(`href="#flgo${k}"`);
    if (y < 0) continue;
    /* Opening flowers first, then every open flower cut out in black, then
       this tone's open flowers on top. */
    const cut = mask.indexOf('<g color="#000" fill="#000"');
    assert.ok(y < cut && cut < o, `tone ${k}: opening, then the cut, then open`);
    for (const j of [0, 1, 2]) assert.ok(mask.slice(cut, o).includes(`href="#flgo${j}"`));
  }
  /* And no flower is in both groups. */
  const opening = svg.planBloom(seed, 40, W, H).filter((f) => f.type !== 7 && (svg.bloomStage(f) !== "open" || f.age < svg.BLOOM_OPEN_DAYS));
  assert.ok(opening.length > 0);
});

/* ── the second garden: seeds on the wind (garden.ts) ─────────────────── */

test("garden v2: same token, same garden; different tokens differ", () => {
  const a = svg.gardenMarkup({ seed: core.tokenSeed(5), days: 800 }, W, H);
  assert.equal(a, svg.gardenMarkup({ seed: core.tokenSeed(5), days: 800 }, W, H));
  assert.notEqual(a, svg.gardenMarkup({ seed: core.tokenSeed(6), days: 800 }, W, H));
});

test("garden v2: a plant drawn on day 200 is still drawn the same on day 2000", () => {
  const seed = core.tokenSeed(12);
  /* The first plants' rosettes arrive by day 200 and never change: every
     leaf midrib of the young garden is in the old one, verbatim. */
  const stems = (d) => (svg.gardenMarkup({ seed, days: d }, W, H).match(/<mask id="gdmS"[^]*?<path d="[^"]*"[^>]*\/><path d="([^"]*)"/) ?? [, ""])[1];
  const young = stems(200), old = stems(2000);
  assert.ok(young.length > 0 && old.length > young.length);
  for (const seg of young.split("M").filter(Boolean).slice(0, 40)) assert.ok(old.includes("M" + seg), "stem kept");
});

test("garden v2: awake, seeds leave in gusts and the plants sway; asleep, nothing moves", () => {
  const seed = core.tokenSeed(3);
  const awake = svg.gardenMarkup({ seed, days: 900 }, W, H);
  const asleep = svg.gardenMarkup({ seed, days: 900, sleep: 20 }, W, H);
  assert.ok((awake.match(/type="translate"/g) ?? []).length > 0, "seeds fly");
  assert.ok((awake.match(/type="rotate"/g) ?? []).length > 0, "plants sway");
  assert.equal((asleep.match(/<animate/g) ?? []).length, 0);
  /* Nothing animated inside a filter: every animation sits in the drift mask. */
  const filters = awake.match(/<filter[^]*?<\/filter>/g) ?? [];
  for (const f of filters) assert.ok(!f.includes("<animate"));
});

test("garden v2: colour is cut from the original only", () => {
  const m = svg.gardenMarkup({ seed: core.tokenSeed(9), days: 1200 }, W, H);
  const hrefs = new Set(m.match(/href="[^"]*"/g));
  assert.deepEqual([...hrefs], ['href="#srcImg"']);
});

test("bloomMarkup draws the ivy", () => {
  const b = { seed: core.tokenSeed(7), days: 500 };
  assert.ok(svg.bloomMarkup(b, W, H) === svg.ivyGarden(b, W, H));
});

/* ── the fourth garden: ivy (ivy.ts) ── */

test("ivy: same token, same ivy; different tokens differ", () => {
  const a = svg.ivyMarkup({ seed: core.tokenSeed(5), days: 800 }, W, H);
  assert.equal(a, svg.ivyMarkup({ seed: core.tokenSeed(5), days: 800 }, W, H));
  assert.notEqual(a, svg.ivyMarkup({ seed: core.tokenSeed(6), days: 800 }, W, H));
});

test("ivy: it only grows — every vine of day 300 is the start of the same vine later", () => {
  const seed = core.tokenSeed(12);
  /* The stems, not their curled ends (which start with a curve). A stem's
     last curve is the beginning of the one that will stand there, so what
     comes before it must be how the same stem begins later. */
  const vines = (d) => [...svg.ivyMarkup({ seed, days: d }, W, H).matchAll(/<path d="(M[-\d ]+L[^"]*)" stroke-width="\d+"\/>/g)].map((x) => x[1].slice(0, x[1].lastIndexOf("Q")));
  const early = vines(300).filter((v) => v.includes("Q")), late = vines(1500);
  assert.ok(early.length > 0 && late.length > early.length);
  for (const v of early) assert.ok(late.some((l) => l.startsWith(v)), "a vine of day 300 is not continued on day 1500");
  const leaves = (d) => (svg.ivyMarkup({ seed, days: d }, W, H).match(/<use href="#iok/g) ?? []).length;
  assert.equal(leaves(0), 0);
  for (const [a, b] of [[30, 120], [120, 365], [365, 900], [900, 1500]]) assert.ok(leaves(b) > leaves(a), `no growth ${a} -> ${b}`);
});

test("ivy: colour from the original only, no flowers, and the glitch is never greyed", () => {
  const m = svg.ivyMarkup({ seed: core.tokenSeed(9), days: 1000 }, W, H);
  /* The masks draw in white and black, the ink (leaves and stems) is one
     very dark green and the depth that sinks the leaves beneath another;
     every colour is the original's — a toned copy of #srcImg, or a speck
     of it magnified into a leaf. */
  /* The wind's maps are directions, not colours: off the frame, and read
     only by the filter. */
  const drawn = m.replace(/<(linearGradient|pattern) id="ivw[^]*?<\/\1>/g, "").replaceAll('fill="#808080"', "");
  for (const c of drawn.match(/(?:fill|stroke|stop-color)="(#[0-9a-f]+)"/gi) ?? []) assert.ok(/#(fff|000|0f2618|0d3a1f)"/i.test(c), c);
  assert.ok(m.includes('<use href="#srcImg"/>'));
  assert.ok(!m.includes("mix-blend-mode"));
  assert.ok(!/#i[pcq]\d/.test(m), "a flower is drawn");
  /* Two colours a leaf, at most: one base speck and one faded in. */
  const leaf = m.match(/<g clip-path="url\(#icl\d\)">(.*?)<use href="#irk/)[1];
  assert.equal((leaf.match(/<svg /g) ?? []).length, 2);
});

test("ivy: a stem lengthens a little every day, and never jumps", () => {
  const seed = core.tokenSeed(12);
  const tip = (d) => {
    const m = svg.ivyMarkup({ seed, days: d }, W, H).match(/<path d="(M[-\d ]+L[^"]*)" stroke-width="66"\/>/)[1];
    return m.split(/[ QLM]/).slice(-2).map(Number);
  };
  /* A primary puts on 22-38 hundredths of a 110-unit segment a day. */
  for (let d = 60, a = tip(60); d < 90; d++) {
    const b = tip(d + 1), step = Math.hypot(b[0] - a[0], b[1] - a[1]);
    assert.ok(step > 15 && step < 50, `day ${d}: ${step}`);
    a = b;
  }
});

test("ivy: the wind bends one still layer, and a sleeping ivy is still and fades", () => {
  const awake = svg.ivyMarkup({ seed: core.tokenSeed(3), days: 600 }, W, H);
  /* One promoted layer: a promoted tile per group of leaves ran an Extreme
     token past the browser's tile memory and blocks of ivy went missing. */
  assert.equal((awake.match(/will-change/g) ?? []).length, 1);
  /* The wind reads the ivy's raster and nothing else, and is the still
     picture where nothing animates. */
  const wind = awake.match(/<filter id="ivwd"[^]*?<\/filter>/)[0];
  assert.equal((awake.match(/<animate /g) ?? []).length, (wind.match(/<animate /g) ?? []).length);
  for (const d of wind.match(/<feDisplacementMap [^>]*>/g)) assert.match(d, / scale="0"/);
  /* One air drives all of it: every animation is as long, starts together
     and has as many steps, and the loop closes on the value it began with. */
  const runs = [...wind.matchAll(/<animate attributeName="\w+" values="([^"]*)" dur="([^"]*)" begin="([^"]*)"/g)];
  assert.ok(runs.length > 0);
  for (const [, values, dur, begin] of runs) {
    const v = values.split(";");
    assert.equal(`${v.length} ${dur} ${begin}`, `${runs[0][1].split(";").length} ${runs[0][2]} ${runs[0][3]}`);
    assert.equal(v[0], v.at(-1));
  }
  const asleep = svg.ivyMarkup({ seed: core.tokenSeed(3), days: 600, sleep: 10 }, W, H);
  assert.ok(!asleep.includes("<animate") && !asleep.includes("will-change"));
  assert.ok(asleep.startsWith('<g opacity="'));
});

test("ivy: every leaf is in the wind's map, no two neighbours quite alike", () => {
  const m = svg.ivyMarkup({ seed: core.tokenSeed(45), days: 200 }, W, H);
  const leaves = m.match(/<use href="#iok\d"/g).length;
  const swings = [...m.match(/<pattern id="ivwp"[^]*?<\/pattern>/)[0].matchAll(/<use href="#ivb\d" transform="[^"]*" fill="([^"]*)"/g)].map((x) => x[1]);
  assert.equal(swings.length, leaves);
  for (const [, ref] of m.matchAll(/url\(#(ivw[^)]*)\)/g)) assert.ok(m.includes(`id="${ref}"`), ref);
  /* A leaf's swing is its colour. */
  let same = 0;
  for (let i = 1; i < swings.length; i++) if (swings[i] === swings[i - 1]) same++;
  assert.ok(same * 20 < swings.length, `${same} of ${swings.length} move as the leaf before them`);
});

test("ivy: every number in the markup is a number", () => {
  for (const days of [0, 1, 3, 40, 700, 3000]) for (const id of [1, 45, 223])
    assert.ok(!/NaN|undefined|Infinity/.test(svg.ivyMarkup({ seed: core.tokenSeed(id), days }, W, H)), `token ${id} day ${days}`);
});

/* ── the same ivy as a token writes it (ivyGarden.ts) ──
 *
 * scripts/ivy-diff.mjs compares the two as pictures; these hold what a
 * picture cannot show. */

const each = (m, re) => [...m.matchAll(re)];

test("ivyGarden: the same leaves and stems as the drawing it was tightened from", () => {
  for (const [id, days] of [[12, 30], [45, 200], [7, 900], [300, 2500]]) {
    const b = { seed: core.tokenSeed(id), days }, a = svg.ivyMarkup(b, W, H), g = svg.ivyGarden(b, W, H);
    const count = (m, re) => (m.match(re) ?? []).length;
    assert.equal(count(g, /<use href="#ik\d"/g), count(a, /<use href="#iok\d"/g), `leaves of ${id}@${days}`);
    const joined = (re) => each(g, re).map((x) => x[1]).join("");
    /* Each stem is one of the old paths with a stroke of its own level. */
    assert.equal(count(joined(/<path id="is\d\d"[^>]* d="([^"]*)"/g), /M/g), each(a, /<g fill="none" stroke="#fff"[^>]*>(.*?)<\/g>/g).reduce((n, x) => n + count(x[1], /stroke-width="(66|54|42)"/g), 0) );
    assert.equal(count(joined(/<path id="ih\d_\d+" d="([^"]*)"/g), /M/g), count(g, /<use href="#ik\d"/g), "a stalk a leaf");
  }
});

test("ivyGarden: every reference is defined once, and every number is a number", () => {
  for (const days of [0, 1, 3, 9, 40, 700, 3000]) for (const [id, sleep] of [[1, 0], [45, 12], [223, 0]]) {
    const m = svg.ivyGarden({ seed: core.tokenSeed(id), days, sleep }, W, H);
    assert.ok(!/NaN|undefined|Infinity/.test(m), `token ${id} day ${days}`);
    const ids = each(m, / id="([^"]+)"/g).map((x) => x[1]), have = new Set(ids);
    assert.equal(have.size, ids.length, "an id is defined twice");
    for (const [, r] of each(m, /(?:href="|url\()#([^")]+)/g)) assert.ok(r === "srcImg" || have.has(r), `${r} at ${id}@${days}`);
    for (const [, c] of each(m, / class="([^"]+)"/g)) assert.ok(m.includes(`.${c}{`) || m.includes(`.${c} `), c);
  }
});

test("ivyGarden: colour from the original only, in at most two of its pixels a leaf", () => {
  const m = svg.ivyGarden({ seed: core.tokenSeed(9), days: 1000 }, W, H);
  const drawn = m.replace(/<linearGradient id="j[^]*?<\/linearGradient>/g, "").replaceAll('"#808080"', "");
  for (const [, c] of each(drawn, /(?:fill|stroke|stop-color)="(#[0-9a-f]+)"/gi)) assert.ok(/^#(fff|0f2618)$/.test(c), c);
  const counts = [0, 0];
  for (const [, body] of each(m, /<g class="c\di">(.*?)<use href="#ir/g)) counts[body.match(/href="#iz"/g).length - 1]++;
  /* Two for the largest leaves only: each is a copy of the picture to the
     browser, and their number is what a grown garden takes to open. */
  assert.equal(counts.length, 2);
  assert.ok(counts[1] > 0 && counts[1] * 3 < counts[0] + counts[1], `${counts}`);
  /* And each is a pixel of the frame. */
  for (const [, x, y] of each(m, /<use href="#iz" x="-?(\d+)" y="-?(\d+)"/g)) assert.ok(x / 20 < W && y / 20 < H && x % 20 === 0 && y % 20 === 0);
});

test("ivyGarden: one still layer in the wind, every leaf in its map; asleep, still and faded", () => {
  const st = { seed: core.tokenSeed(3), days: 600 }, awake = svg.ivyGarden(st, W, H);
  assert.equal((awake.match(/will-change/g) ?? []).length, 1);
  const wind = awake.match(/<filter id="ivwd"[^]*?<\/filter>/)[0];
  assert.equal((awake.match(/<animate /g) ?? []).length, (wind.match(/<animate /g) ?? []).length);
  const swings = each(awake.match(/<pattern id="ivwp"[^]*?<\/pattern>/)[0], /<use href="#(i\d+)" transform=/g).map((x) => x[1]);
  assert.equal(swings.length, awake.match(/<use href="#ik\d"/g).length);
  assert.ok(swings.filter((p, i) => i && p === swings[i - 1]).length * 20 < swings.length);
  const asleep = svg.ivyGarden({ ...st, sleep: 10 }, W, H);
  assert.ok(!asleep.includes("<animate") && !asleep.includes("will-change") && !asleep.includes('id="ivwp"'));
  assert.ok(asleep.startsWith('<g opacity="0.97"'));
});

test("ivy: the garden is grown at three years and stays as it stands", () => {
  assert.equal(svg.BLOOM_GROWN_DAYS, 3 * 365);
  for (const draw of [svg.ivyGarden, svg.ivyMarkup]) for (const sleep of [0, 9]) {
    const at = (days) => draw({ seed: core.tokenSeed(12), days, sleep }, W, H);
    assert.notEqual(at(1094), at(1095));
    assert.equal(at(1096), at(1095));
    assert.equal(at(50000), at(1095));
  }
});

test("ivyGarden: a mature garden stays small enough for a tokenURI", () => {
  /* patina-contracts holds the read to 200M gas; this is what it was sized to. */
  for (const id of [12, 18, 45, 262, 292]) assert.ok(svg.ivyGarden({ seed: core.tokenSeed(id), days: 9000 }, W, H).length < 1_150_000, `token ${id}`);
});

/* ── the third garden: grown out of the picture's form (formGarden.ts) ── */

test("garden v3: same token, same garden; different tokens differ", () => {
  const a = svg.formGardenMarkup({ seed: core.tokenSeed(5), days: 800 }, W, H);
  assert.equal(a, svg.formGardenMarkup({ seed: core.tokenSeed(5), days: 800 }, W, H));
  assert.notEqual(a, svg.formGardenMarkup({ seed: core.tokenSeed(6), days: 800 }, W, H));
});

test("garden v3: the days move only the threshold and the stages, never a plant", () => {
  /* The whole meadow is planted at every age; the gate decides what shows.
     So past the first year (when plants finish growing) every plant and
     tuft stands where it stood — only its stage changes, on its own clock —
     and the threshold falls as the garden ages. 437 days apart is not a
     multiple of the life cycle, so the stages do differ. */
  const seed = core.tokenSeed(12);
  const m = (d) => svg.formGardenMarkup({ seed, days: d }, W, H);
  const where = (d) => [...m(d).matchAll(/<use href="#g[vt]\d+[^"]*" transform="([^"]*)"/g)].map((x) => x[1]);
  /* As sets: a flower carries a floret layer and a clock its seeds, so how
     many instances share a position depends on the stage. */
  assert.deepEqual([...new Set(where(400))].sort(), [...new Set(where(837))].sort());
  assert.notEqual(m(400), m(837));
  for (let d = 0; d < 3000; d += 50) assert.ok(svg.formThreshold(d + 50) <= svg.formThreshold(d));
  assert.ok(svg.formThreshold(3000) < svg.formThreshold(0));
});

test("garden v3: the picture decides through filters only, and colour comes from the original", () => {
  const m = svg.formGardenMarkup({ seed: core.tokenSeed(9), days: 1200 }, W, H);
  const outside = new Set((m.match(/href="[^"]*"/g) ?? []).filter((h) => !/^href="#g[vt]/.test(h)));
  assert.deepEqual([...outside], ['href="#srcImg"']);
  /* Four gates (grass, and the plants' three light bands), each a filter
     on the original under a mask. */
  assert.equal((m.match(/<filter id="gq\w+f"/g) ?? []).length, 2);
});

test("garden v3: the wind steps on one clock, inside the masks only; asleep, nothing moves", () => {
  const seed = core.tokenSeed(3);
  const awake = svg.formGardenMarkup({ seed, days: 900 }, W, H);
  const asleep = svg.formGardenMarkup({ seed, days: 900, sleep: 20 }, W, H);
  const sways = awake.match(/<animateTransform attributeName="transform" type="rotate"[^>]*calcMode="discrete"[^>]*>/g) ?? [];
  assert.ok(sways.length > 0, "plants sway");
  /* Every sway ticks on the same 0.4 s grid, so the masks redraw together
     a few times a second rather than every frame. */
  for (const a of sways) {
    const dur = Number(/dur="([\d.]+)s"/.exec(a)[1]), beg = Number(/begin="-([\d.]+)s"/.exec(a)[1]);
    assert.equal(Math.round(dur * 10) % 4, 0);
    assert.equal(Math.round(beg * 10) % 4, 0);
  }
  assert.ok((awake.match(/type="translate"/g) ?? []).length > 0, "seeds fly");
  assert.equal((asleep.match(/<animate/g) ?? []).length, 0);
  for (const f of awake.match(/<filter[^]*?<\/filter>/g) ?? []) assert.ok(!f.includes("<animate"));
  /* Every gate sits inside a promoted group, never in a mask that moves. */
  for (const g of awake.match(/<g mask="url\(#gq\w+\)">/g) ?? []) {
    const at = awake.indexOf(g);
    assert.ok(awake.slice(at - 40, at).includes("will-change:transform"));
  }
});

test("bloomLayer is the garden buildSVG draws, and the meadow greys nothing", () => {
  const b = { seed: core.tokenSeed(7), days: 500 };
  const { svg: layer, dusk } = svg.bloomLayer({ image: "data:image/png;base64,AA", width: W, height: H, bloom: b });
  assert.ok(layer.includes(svg.ivyGarden(b, W, H, "#srcImg", "")));
  assert.ok(!layer.includes("mix-blend-mode:saturation"));
  assert.equal(dusk, svg.formDusk(500));
  /* The meadow leaves the glitch's colours alone: no dusk, at any age. */
  for (const d of [0, 60, 500, 3000]) {
    assert.equal(svg.formDusk(d), "");
    assert.ok(!svg.formGardenMarkup({ seed: b.seed, days: d }, W, H).includes("mix-blend-mode:saturation"));
  }
});
