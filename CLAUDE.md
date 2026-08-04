# patina-glitch-engine

The engine. Effect logic is written here and nowhere else: `patina-contracts`
mirrors it, `patina-glitch-tool` and `patina-website` import it.

`../CLAUDE.md` maps the four repos and their shared workflow. The rules below
are restated here rather than only referenced, because that file lives in a
directory that is not itself a repo and will not survive a single-repo clone.

## The four rules

**1. SVG filters only. Never a pixel engine.** No canvas, no typed arrays, no
workers, no per-pixel loops, no reading the image. A contract holds a compressed
PNG it cannot decode, so anything that reads pixels cannot exist on-chain. The
engine originally had 18 raster effects and 1,578 lines of pixel code; all of it
was deleted, not ported. The project drifted into a JS pixel engine once — that
is the specific failure this rule exists to prevent.

**2. Everything in `core/` and `svg/` must be expressible in Solidity.**
Integer arithmetic only, bounded loops, no float in any decision that reaches
the output. Before adding anything: can this be written in Solidity within ~2 KB
of bytecode?

**3. This package and `patina-contracts` must render the same thing.** Proven by
`patina-contracts/test/Differential.t.sol` over 1000 vectors — same effects, same
117 parameters, same PRNG draw count.

**4. `patina-glitch-tool` and `patina-website` consume this package.** They never hold
effect logic. Both once did; the fork was 2,900 lines and already drifting.

## How those constraints shape every file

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
