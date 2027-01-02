# @dsaltk/patina-glitch

The rendering engine behind **[PATINA](https://patina.duygusaltik.com)**: 400
artworks that corrupt permanently each time they change hands.

Pass in a token's seed and its transfer count, and the engine returns the
artwork as a self-contained SVG. The engine is deterministic and uses integer
arithmetic only, so a Solidity contract can render the same token
byte for byte without anything being stored, chosen or revealed later.

```ts
import { buildSVG, generateForToken, severityFor, tokenSeed } from "@dsaltk/patina-glitch";

const transfers = 14;
const effects = generateForToken(tokenSeed(1), transfers, severityFor(transfers));
const svg = buildSVG({ image: "https://…/0001.png", width: 360, height: 475, effects });
```

The input is two integers and the output is one artwork.

## How a token decays

The transfer count is the only input. It maps to four severity bands: 0–4,
5–20, 21–50 and 51+. A token keeps the effects it rolled at birth for life.
Each transfer pushes them further along their range, and new effects join
only when the count enters a new band. Past the last band the effects climb
to the far end of their ranges over 50 more transfers, then hold.

Past that point an owner can opt in to **bloom**. Ivy grows over the
damage, a little every day, its leaves in the original artwork's own colours.
A sale cuts it back by thirty days' growth, and it grows on from there.

## SVG filters only

Every effect is an SVG filter graph: a recipe that the browser evaluates.
There is no canvas, no per-pixel loop and no image analysis. This is a hard
rule, not a style choice: a contract holds a compressed PNG it cannot decode,
so nothing on-chain can read the image. An effect that seems to need pixel
data is redesigned instead:

- **ASCII** masks the image through a tiled glyph pattern instead of sampling
  a colour per cell.
- **Halftone** compares a per-cell spot ramp with the image's brightness, so
  the renderer draws every dot.
- **Pixel Sort** uses `feMorphology`, the spec's only order statistic.
- **Byte Bend** writes its displacement map from flat `feFlood` slabs rather
  than deriving it from noise.

## Determinism

Everything in `src/core/` and `src/svg/` has a Solidity twin that must agree
with it bit for bit. That means no floats in any decision, no `Math.sin`, no
`toFixed` and only bounded loops. A few rules look accidental but are part of
the specification:

- **Draw order.** `generateLevel` consumes a variable number of PRNG draws,
  and one extra draw on either side shifts every value after it.
- **Degenerate ranges still draw.** `rr(min, max)` guards on
  `max - min + 1 <= 0`, so a range like `[10, 10]` consumes a draw.
- **Rounding.** `roundHalfUp` rounds halves toward +∞, and the engine never
  divides a negative, because JS floors where Solidity truncates.

`test/fixtures/presets.json` holds 1,000 reference vectors. The contract's
differential test replays them and checks the same effects, the same
parameter values and the same number of draws.

## Layout

```
src/core/    severity, PRNG, preset solver, gradual decay   integer-only
src/svg/     effects → an <svg> string, one module per layer
presets/     tuning tables (CSV), edited by hand
scripts/     codegen, preview and comparison tools
```

Subpath exports: `./core`, `./svg`, `./labels`, `./presets/*`.

`src/core/tables.ts` is generated from the preset CSVs by
`scripts/codegen.mjs`. Never edit it by hand.

## Using it

The package is not on npm. Install it from GitHub, pinned to a commit:

```bash
pnpm add "github:dsaltk/patina-glitch-engine#<sha>"
```

The package's `prepare` script runs codegen and the build on install. With
pnpm 10, allow that by listing `@dsaltk/patina-glitch` under
`onlyBuiltDependencies`.

## Developing

```bash
npm install
npm run codegen     # presets/*.csv → src/core/tables.ts
npm run build       # → dist/
npm test
```

Tests can show that a filter graph is well formed, but not whether it looks
right. Look at it:

```bash
node scripts/preview.mjs --token 12                    # one piece across its decay arc
node scripts/compare.mjs dotScreen density 25,55,85    # one effect across a parameter range
```

Rasterise with Chromium. resvg panics on `feDisplacementMap` and ignores
SMIL animation.

`scripts/codegen-sol.mjs` and `scripts/gen-fixtures-sol.mjs` write into a
sibling `patina-contracts` checkout, which keeps the Solidity mirror in step.

## License

MIT (see `LICENSE`), for the code: the engine, its tables and its scripts,
so other collections can render with it, on chain and off. The 400 PATINA
artworks are not part of this package and are not covered by it: all rights to
them belong to the artist, Duygu Saltik (see `ARTWORK.md`).
