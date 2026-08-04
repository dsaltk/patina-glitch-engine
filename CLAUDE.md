# patina-glitch

The engine. Effect logic is written here and nowhere else: `patina-contracts`
mirrors it, `glitchsvg-next` and `patinaweb2` import it.

Read `../CLAUDE.md` first — the four project rules live there and they govern
everything in this repo.

## The two constraints that shape every file

**SVG filters only.** No canvas, no typed arrays, no workers, no per-pixel
loops, no reading the image. If an effect appears to need pixel data, redesign
it — the four worked examples are in `../CLAUDE.md`.

**Everything in `core/` and `svg/` has a Solidity twin.** Integer-only, bounded
loops, no floats in any decision that reaches the output. `core/rng.ts` and
`svg/fmt.ts` are the whole mirrored numeric surface; keep them small, because
every line has to be reproduced exactly in `patina-contracts`.

`raster/` and `react/` are the exceptions — web only, never reached by
`src/onchain.ts`. `scripts/build.mjs` enforces the on-chain bundle's size
ceiling and fails rather than letting an oversized bundle through.

## Generated files — never edit

- `src/core/tables.ts` ← `scripts/codegen.mjs` from `presets/*.csv`
- `src/core/schema.ts` ← extracted once, now hand-maintained; codegen
  **validates** it against the CSVs on every run

Parameter order inside an effect is part of the determinism spec: `generateLevel`
walks `def.params` in order, one PRNG draw per decision. Append, never reorder.

## Commands

```bash
npm run codegen     # presets/*.csv -> src/core/tables.ts, validates schema
npm run build       # -> dist/, enforces the on-chain size budget
npm test            # 28 tests: determinism, rendering, filter-chain wiring

node scripts/compare.mjs dotScreen density 25,55,85   # one effect, by eye
node scripts/preview.mjs --token 12                   # one piece, whole arc

# after ANY engine change, both must be regenerated:
node scripts/codegen-sol.mjs        # -> ../patina-contracts/src/Tables.sol
node scripts/gen-fixtures-sol.mjs   # -> ../patina-contracts/test/fixtures/
```

Then `cd ../patina-contracts && forge test`. The differential test is what makes
"both render the same thing" a fact rather than an intention.

## Judging a change

`npm test` proves the markup is well-formed and the solver is deterministic. It
cannot tell you an effect looks right. Every visual bug so far — displacement
never receiving the image, halftone punching black holes, ASCII covering the
whole frame — passed the tests and was found by rendering it and looking.

Use `scripts/compare.mjs` before deciding a filter change is done.
