/* Determinism tests.
 *
 * The fixtures were generated against patina-glitch-tool's original generateLevel
 * (see scripts/gen-fixtures.mjs) and are the contract this engine, and later
 * the Solidity port, must both satisfy. page.tsx stops being a reference once
 * Phase 4 rewires that app onto this package, so these vectors are what
 * survives.
 *
 * Run: npm test
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const core = await import(join(ROOT, "dist/core/index.js"));

const { cases } = JSON.parse(readFileSync(join(ROOT, "test/fixtures/presets.json"), "utf8"));

/** Same stream the fixtures were generated from. */
function stream(seed) {
  let a = seed >>> 0;
  let n = 0;
  return {
    next() {
      n++;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return (t ^ (t >>> 14)) >>> 0;
    },
    count: () => n,
  };
}

const enabledOnly = (eff) => {
  const out = {};
  for (const k of core.EFFECT_KEYS) if (eff[k]?.enabled) out[k] = eff[k].params;
  return out;
};

test(`generateLevel reproduces all ${cases.length} reference vectors`, () => {
  let checked = 0;
  for (const c of cases) {
    const rng = stream(c.seed);
    const got = enabledOnly(core.generateLevel(c.level, rng));
    assert.deepEqual(got, c.effects, `level ${c.level} seed ${c.seed}`);
    assert.equal(rng.count(), c.draws, `draw count, level ${c.level} seed ${c.seed}`);
    checked++;
  }
  assert.equal(checked, cases.length);
});

test("generateLevel is a pure function of its draw stream", () => {
  for (const c of cases.slice(0, 50)) {
    const a = enabledOnly(core.generateLevel(c.level, stream(c.seed)));
    const b = enabledOnly(core.generateLevel(c.level, stream(c.seed)));
    assert.deepEqual(a, b);
  }
});

test("every generated value is an integer or a declared option", () => {
  /* Solidity has no floats. A fractional value reaching the renderer would be
     unrepresentable on-chain, so this guards the whole pipeline rather than
     just the one param known to have fractional slider bounds. */
  for (const c of cases) {
    for (const [ek, params] of Object.entries(c.effects)) {
      for (const [pk, v] of Object.entries(params)) {
        const def = core.param(ek, pk);
        if (typeof v === "number") {
          assert.ok(Number.isInteger(v), `${ek}.${pk} = ${v} is not an integer`);
          if (def.min !== undefined) assert.ok(v >= def.min, `${ek}.${pk} = ${v} below min ${def.min}`);
          if (def.max !== undefined) assert.ok(v <= def.max, `${ek}.${pk} = ${v} above max ${def.max}`);
        } else {
          assert.ok(def.options?.includes(v), `${ek}.${pk} = ${JSON.stringify(v)} is not a declared option`);
        }
      }
    }
  }
});

test("severityFor bands match the stated 0-4 / 5-20 / 21-50 / 51+", () => {
  const expected = [
    [0, 0], [1, 0], [4, 0],
    [5, 1], [20, 1],
    [21, 2], [50, 2],
    [51, 3], [100, 3], [65535, 3],
  ];
  for (const [transfers, level] of expected) {
    assert.equal(core.severityFor(transfers), level, `transfers=${transfers}`);
  }
});

test("severity never decreases as transfers rise", () => {
  let prev = 0;
  for (let t = 0; t <= 200; t++) {
    const s = core.severityFor(t);
    assert.ok(s >= prev, `severity dropped at transfer ${t}`);
    prev = s;
  }
});

test("every transfer moves the artwork", () => {
  /* Holding a token unchanged is still not an option: two consecutive
     transfers must not land on the same artwork. They differ by a little
     now rather than by everything — see the progressive tests below. */
  const seed = core.tokenSeed(42);
  let same = 0;
  for (let t = 0; t < 60; t++) {
    const a = JSON.stringify(enabledOnly(core.generateForToken(seed, t)));
    const b = JSON.stringify(enabledOnly(core.generateForToken(seed, t + 1)));
    if (a === b) same++;
  }
  assert.equal(same, 0, `${same} consecutive transfers produced an identical artwork`);
});

test("progressive: effects only join at a band's first transfer, 1-2 at a time, and never leave", () => {
  const T = core.tables;
  for (let id = 1; id <= 400; id += 7) {
    const seed = core.tokenSeed(id);
    let prev = core.generateForToken(seed, 0);
    for (let t = 1; t <= 110; t++) {
      const e = core.generateForToken(seed, t);
      const level = core.severityFor(t);
      for (const k of core.EFFECT_KEYS) {
        if (prev[k].enabled) assert.ok(e[k].enabled, `token ${id}: ${k} left at transfer ${t}`);
      }
      const added = core.EFFECT_KEYS.filter((k) => e[k].enabled && !prev[k].enabled).length;
      if (t === core.bandStart(level)) {
        assert.ok(added >= T.GROWTH_MIN[level] && added <= T.GROWTH_MAX[level],
          `token ${id}: ${added} joined at transfer ${t}`);
      } else {
        assert.equal(added, 0, `token ${id}: an effect joined mid-band at transfer ${t}`);
      }
      prev = e;
    }
  }
});

test("progressive: nothing that joins at Extreme paints over what Hard left", () => {
  const { COVERS } = core.tables;
  for (let id = 1; id <= 400; id++) {
    const { sets } = core.composition(core.tokenSeed(id));
    const on = [...sets[2]];
    const news = sets[3].filter((k) => !on.includes(k));
    assert.ok(news.length >= 1, `token ${id}: nothing joined at Extreme`);
    for (const k of news) {
      /* The two newcomers are not told apart here, and the tube may be one of
         them, so what counts is the list of the tube the picker could see. */
      const tubes = on.includes("crtStatic") ? [1] : news.includes("crtStatic") && k !== "crtStatic" ? [0, 1] : [0];
      const clear = tubes.some((t) => !(COVERS[k]?.[t] ?? []).some((h) => on.includes(h)));
      assert.ok(clear, `token ${id}: ${k} covers what was there`);
    }
  }
});

test("progressive: an effect keeps its character for life", () => {
  /* Selects, seeds and Channel Shift's directions are decided once, when the
     effect arrives. Only strength moves. */
  for (let id = 3; id <= 400; id += 11) {
    const seed = core.tokenSeed(id);
    const first = {};
    for (let t = 0; t <= 110; t++) {
      const e = core.generateForToken(seed, t);
      for (const def of core.EFFECTS) {
        if (!e[def.key].enabled) continue;
        for (const p of def.params) {
          const v = e[def.key].params[p.key];
          const id2 = `${def.key}.${p.key}`;
          const fixed = p.type === "select" || p.key === "seed";
          const sig = fixed ? v : def.key === "rgbShift" ? Math.sign(v) || first[id2] : undefined;
          if (sig === undefined) continue;
          first[id2] ??= sig;
          assert.equal(sig, first[id2], `token ${id}: ${id2} changed at transfer ${t}`);
        }
      }
    }
  }
});

test("progressive: values stay inside their sliders and Extreme settles at its span", () => {
  const T = core.tables;
  const end = core.bandStart(3) + T.EXTREME_SPAN;
  for (let id = 5; id <= 400; id += 13) {
    const seed = core.tokenSeed(id);
    for (const t of [0, 4, 5, 20, 21, 50, 51, 75, end]) {
      const e = core.generateForToken(seed, t);
      for (const def of core.EFFECTS) {
        for (const p of def.params) {
          if (p.type !== "range") continue;
          const v = e[def.key].params[p.key];
          assert.ok(v >= p.min && v <= p.max, `token ${id} t${t}: ${def.key}.${p.key}=${v}`);
        }
      }
    }
    assert.deepEqual(core.generateForToken(seed, end + 40), core.generateForToken(seed, end));
  }
});

test("distinct tokens at the same transfer count differ", () => {
  const seen = new Set();
  for (let id = 1; id <= 400; id++) {
    seen.add(JSON.stringify(enabledOnly(core.generateForToken(core.tokenSeed(id), 3))));
  }
  /* Slight is sparse enough that a few collisions across 400 tokens are
     plausible, but the collection must not be visibly repetitive. */
  assert.ok(seen.size > 390, `only ${seen.size}/400 distinct compositions at transfer 3`);
});

test("rr stays in range and consumes exactly one draw", () => {
  for (const [min, max] of [[0, 0], [1, 1], [-50, 50], [0, 255], [0, 300], [5, 200]]) {
    for (let s = 0; s < 400; s++) {
      const rng = stream(s + 1);
      const v = core.rr(rng, min, max);
      assert.ok(Number.isInteger(v) && v >= min && v <= max, `rr(${min},${max}) = ${v}`);
      assert.equal(rng.count(), 1);
    }
  }
});

test("roll matches Math.random()*100 < percent on the same stream", () => {
  for (const percent of [0, 1, 14, 50, 85, 100]) {
    for (let s = 0; s < 200; s++) {
      const a = stream(s + 1), b = stream(s + 1);
      assert.equal(core.roll(a, percent), b.next() / 4294967296 * 100 < percent,
        `roll(${percent}) seed ${s}`);
    }
  }
});

test("roundHalfUp matches Math.round, including negative halves", () => {
  /* JS rounds -2.5 to -2, not -3. damp() relies on this and colorChannel's
     ranges are negative, so a truncating Solidity port would visibly diverge. */
  for (let num = -1000; num <= 1000; num++) {
    for (const den of [1, 2, 4, 100, 200]) {
      /* `+ 0` normalises -0 to 0. Math.round(-0.5) is -0, and assert.equal uses
         Object.is, which separates the two zeroes. Nothing downstream can tell
         them apart — String(-0) is "0" — so the distinction is noise here. */
      assert.equal(core.roundHalfUp(num, den) + 0, Math.round(num / den) + 0, `${num}/${den}`);
    }
  }
});

test("floorDiv floors rather than truncating toward zero", () => {
  for (let a = -100; a <= 100; a++) {
    for (const b of [1, 2, 3, 7, 100]) {
      assert.equal(core.floorDiv(a, b), Math.floor(a / b), `${a}/${b}`);
    }
  }
});

test("transferSeed does not collide across the collection's lifetime", () => {
  /* Token 2 at transfer 1 must not equal token 1 at transfer 2, or two tokens
     would decay into the same artwork. */
  const seen = new Map();
  for (let id = 1; id <= 400; id++) {
    const seed = core.tokenSeed(id);
    for (let t = 0; t <= 60; t++) {
      const v = core.transferSeed(seed, t);
      const at = `${id}@${t}`;
      if (seen.has(v)) assert.fail(`collision: ${at} and ${seen.get(v)} both hash to ${v}`);
      seen.set(v, at);
    }
  }
  assert.equal(seen.size, 400 * 61);
});

test("edits: the category's limits hold, and nothing can pass them later", () => {
  const seed = core.tokenSeed(12);
  const T = core.tables;
  for (const [t, cap] of [[0, 3], [10, 5], [30, 10], [60, 10], [101, 10]]) {
    const level = core.severityFor(t);
    const pool = core.EFFECT_KEYS.filter((k) => T.CHANCE[k][level]);
    assert.equal(core.editRefusal(seed, t, pool.slice(0, cap)), null);
    assert.equal(core.editRefusal(seed, t, pool.slice(0, cap + 1)), "too many");
    assert.equal(core.editRefusal(seed, t, []), "empty");
    const e = core.editToken(seed, t, pool.slice(0, cap));
    for (const later of [t, 21, 51, 200].filter((x) => x >= t)) {
      const on = core.EFFECT_KEYS.filter((k) => core.generateProgressive(seed, later, e)[k].enabled);
      assert.ok(on.length <= T.EDIT_CAP[core.severityFor(later)], `${on.length} on at ${later}`);
      assert.ok(pool.slice(0, cap).every((k) => on.includes(k)), "what was chosen stays");
    }
  }
  assert.equal(core.editRefusal(seed, 0, ["mapCollage"]), "not at this level");
});

test("edits: an effect that is kept does not change, and choosing what is on changes nothing", () => {
  const T = core.tables;
  for (let id = 1; id <= 60; id++) {
    const seed = core.tokenSeed(id);
    /* past the last band there are no dampers for a changed frame to move */
    const before = core.generateProgressive(seed, 80);
    const on = core.EFFECT_KEYS.filter((k) => before[k].enabled);
    assert.deepEqual(core.generateProgressive(seed, 80, core.editToken(seed, 80, on)), before);
    const e = core.editToken(seed, 80, [on[0], core.EFFECT_KEYS.find((k) => !on.includes(k))]);
    assert.deepEqual(core.generateProgressive(seed, 80, e)[on[0]], before[on[0]]);
  }
});

test("edits: parameters are exactly what was set, survive packing, and go on decaying", () => {
  const T = core.tables;
  let later = 0;
  for (let id = 1; id <= 120; id++) {
    const seed = core.tokenSeed(id), t = [0, 7, 30, 51, 101][id % 5];
    const level = core.severityFor(t);
    const keys = core.EFFECT_KEYS.filter((k) => T.CHANCE[k][level]).slice(id % 9, id % 9 + 3);
    const values = {};
    core.EFFECTS.filter((d) => keys.includes(d.key)).forEach((d) => {
      values[d.key] = Object.fromEntries(d.params.map((p, i) => [p.key,
        p.type === "select" ? p.options[id % p.options.length] : (id + i) % 3 ? Math.ceil((p.min + p.max) / 2) : (id + i) % 2 ? p.max : Math.ceil(p.min)]));
    });
    const e = core.editToken(seed, t, keys, undefined, values);
    const back = core.unpackEdit(core.packEdit(e), core.packMoved(e));
    assert.deepEqual(back, e);
    const now = core.generateProgressive(seed, t, back);
    for (const k of keys) assert.deepEqual(now[k].params, values[k]);
    const own = core.generateProgressive(seed, 200, { level: e.level, joined: e.joined });
    const old = core.generateProgressive(seed, 200, back);
    for (const d of core.EFFECTS.filter((x) => keys.includes(x.key))) for (const p of d.params) {
      const v = old[d.key].params[p.key];
      if (p.type === "select") { assert.equal(v, values[d.key][p.key]); continue; }
      assert.ok(v >= p.min && v <= p.max);
      if (v !== values[d.key][p.key]) later++;
    }
    assert.deepEqual(Object.keys(old).filter((k) => old[k].enabled), Object.keys(own).filter((k) => own[k].enabled));
  }
  assert.ok(later > 50, `only ${later} moved on`);
  const seed = core.tokenSeed(1);
  assert.equal(core.editRefusal(seed, 0, ["rgbShift"], undefined, { rgbShift: { redX: 51 } }), "out of range");
  assert.equal(core.editRefusal(seed, 0, ["rgbShift"], undefined, { rgbShift: { redX: 1.5 } }), "out of range");
  assert.equal(core.packMoved(core.editToken(seed, 60, ["rgbShift"], undefined, { rgbShift: core.generateProgressive(seed, 60, core.editToken(seed, 60, ["rgbShift"])).rgbShift.params })), "");
});
