# @dsaltk/patina-glitch

A deterministic SVG glitch engine. Given a token's seed and how many times it
has changed hands, it produces the artwork — and produces the same artwork in
TypeScript here and in Solidity on-chain.

```ts
import { buildSVG, generateForToken, severityFor, tokenSeed } from "@dsaltk/patina-glitch";

const transfers = 14;
const effects = generateForToken(tokenSeed(1), transfers, severityFor(transfers));
const svg = buildSVG({ image: "…", width: 360, height: 475, effects });
```

Two integers in, one artwork out. Nothing about a token's appearance is stored,
chosen, or revealed later.

## Who reads this

| | |
|---|---|
| `patina-glitch-tool` | the authoring tool — tune presets, preview a token |
| `patina-website` | the gallery — the modal renders this exact markup |
| `patina-contracts` | `Tables.sol`, `Generate.sol`, `Renderer.sol` mirror `core/` and `svg/` |

Before this existed, the first two carried a fork of the same engine — 2,900
lines copied from one to the other, already drifting. The contract would have
made it three.

## Layout

```
core/    severity, PRNG, the preset solver   mirrored in Solidity, no DOM
svg/     effects → an <svg> string           mirrored in Solidity, no DOM
raster/  (removed — see below)
react/   hooks and components                web only
```

Subpath exports (`./core`, `./svg`, `./labels`) exist so the on-chain bundle can
drop what a contract has no use for. `scripts/build.mjs` enforces the size
ceiling and fails the build rather than letting an oversized bundle reach a
deploy.

```
dist/onchain.min.js      70 KB raw
dist/onchain.min.js.gz   18 KB stored — one SSTORE2 chunk, ~$5.50 once
```

The budget applies to the gzipped bytes because that is what goes into SSTORE2;
the `animation_url` wrapper inflates it with `DecompressionStream`.

## The determinism contract

This is the hardest property in the project and everything else depends on it.
`core/rng.ts` and `svg/fmt.ts` are the whole mirrored surface — keep them small,
because every line has a Solidity twin that must agree bit for bit.

**Integer-only.** No operation may depend on IEEE-754 rounding. Three places
where that is subtle:

- `rr(min, max)` guards on `span = max - min + 1 <= 0`, not `max <= min`. A
  degenerate range like `dataMosh.corruption`'s `[10, 10]` at Slight still
  consumes its draw. The Solidity port got this wrong and desynchronised every
  value after it.
- `roundHalfUp` sends halves toward +Infinity, because JS `Math.round(-2.5)` is
  `-2` and `colorChannel`'s ranges are negative.
- `fx()` does not use `toFixed`, which rounds the binary double:
  `(0.615).toFixed(2)` is `"0.61"` where exact arithmetic gives `"0.62"`.

**Draw order is the specification.** `generateLevel` takes a variable number of
PRNG draws. A draw taken in one implementation and not the other shifts
everything after it. Several things that look accidental are not — stage 1 draws
for all 29 effects even where the chance is 0; stage 5c returns without drawing
at three separate points.

**Layers that treat the picture must thread the filter chain explicitly.** Read
from `CHAIN_IN`, write to `CHAIN_OUT`. Omitting `in` means "the previous
primitive", so a layer that opens with a generator makes the *generator* the
input — the filter then processes noise and the image never enters. Four effects
shipped that way and looked catastrophically broken at every parameter value.

## Presets are generated, never hand-written

`presets/glitch-preset-ranges.xlsx` is the source of truth; the CSVs are its
exported sheets. `scripts/codegen.mjs` is the only thing allowed to write
`core/tables.ts`, and it validates `core/schema.ts` against the CSVs on every
run — slider bounds, defaults, option lists, level codes.

```
npm run codegen                     # -> src/core/tables.ts
npm run build                       # -> dist/, enforces the size budget
node scripts/codegen-sol.mjs        # -> ../patina-contracts/src/Tables.sol
node scripts/gen-fixtures-sol.mjs   # -> ../patina-contracts/test/fixtures/
npm test
```

`schema.ts` stays hand-maintained because parameter order inside an effect is
part of the determinism spec and the CSVs cannot express it — `freqMod` has
selects both first and last where every other effect puts them last.

## Tests

`test/fixtures/presets.json` holds 1000 vectors generated against
patina-glitch-tool's original `generateLevel`, verified draw-for-draw. They outlive
that tool — Phase 4 rewired it onto this package — and they are the target the
Solidity port has to hit.

```
npm test    # 28 tests: determinism, rendering, filter-chain wiring
```

## Judging it by eye

Tests prove a filter graph is well-formed. They cannot tell you it looks right.

```
node scripts/preview.mjs --token 12              # one piece across its decay arc
node scripts/compare.mjs dotScreen density 25,55,85   # one effect across a range
```

## What happened to the raster engine

The original had two halves: 18 pixel effects mutating a `Uint8ClampedArray`,
and an SVG filter builder. Only the second can exist on-chain — a contract
holding a compressed PNG cannot decode it, let alone run 400k per-pixel
operations.

So the pixel half is gone, not ported. Ten effects map to exact filter
equivalents (`feComponentTransfer` with a sawtooth table reproduces `byteBend`'s
integer overflow exactly), four are honest approximations, and two are
reinterpretations — SVG has no ordering primitive, so `pixelSort` is a
directional smear, and no frame memory, so `dataMosh` is an offset trail.

Four more read image pixels and needed redesigning. ASCII came out better for
it: instead of sampling a colour per cell, it masks the *image* through a tiled
glyph pattern, so every glyph carries the real pixels beneath it.
