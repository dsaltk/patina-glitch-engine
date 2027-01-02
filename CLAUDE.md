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

The project launches as SVG only. There was a WebGPU renderer for
`animation_url`, and a script bundle of this engine to store on-chain for it;
both were removed. Nothing renders the artwork except the filter graph the
contract also emits.

**2. Everything in `core/` and `svg/` must be expressible in Solidity.**
Integer arithmetic only, bounded loops, no float in any decision that reaches
the output. Before adding anything: can this be written in Solidity within ~2 KB
of bytecode?

**3. This package and `patina-contracts` must render the same thing.** Proven by
`patina-contracts/test/solver/Differential.t.sol` over 1000 vectors — same effects, same
106 parameters, same PRNG draw count — and `test/solver/Progressive.t.sol` over 2,278
for a token's progressive decay. Those prove both sides DECIDE the same thing;
`patina-contracts/tools/parity/run.sh` diffs the markup both sides DRAW, and
fails if any case drifts further than its committed baseline.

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

## Chromium is the reference renderer

Three things that are not in the spec text but are in every canonical render,
and that any change to a filter has to respect:
`feGaussianBlur` is the spec's three-box approximation, a no-op below
stdDeviation 0.8; `feTurbulence` sits half a unit past the pixel centre; and a
colour matrix that writes alpha 0 premultiplies its colour away (Liquid Flow's
sheen, Byte Bend's next-pixel bytes).

## Progressive decay

A token no longer re-rolls on every transfer. `generateForToken` runs
`src/core/progress.ts`: the Slight roll is the token's starting set and it
keeps it for life; each transfer moves every value a step along the
workbook's own arc between this level's range and the next; 1-2 effects
join at the first transfer of each band (`GROWTH` in `presets/tuning.mjs`),
chosen only from what fits the frame as it stands; past the last band values
climb to the far end of their Extreme range over `EXTREME_SPAN` transfers
and hold. Every decision has its own stream (per band, per effect), so one
cannot move another. `generateLevel` is unchanged and is still what the
tool's Randomize runs. The contract mirrors the
progressive model (`patina-contracts/src/solver/PatinaProgress.sol`), proven by
`test/solver/Progressive.t.sol` over 2,278 vectors from `gen-fixtures-sol.mjs`;
after a change to `progress.ts` or the GROWTH tables, regenerate and re-run
it as you would Differential.

An effect must never lose ground as it decays. Judge its five stages side by
side (2, 12, 35, 60, 101 transfers) on a dark piece and a light one, and then on
whole tokens: on 28 Dec Noise Mask passed alone and greyed out every
composition it was in. Three that had regressed: Scan Lines got so dense they
vanished (Spacing stays at 6 and up), Byte Bend dropped its wrapped palette past
Hard to save time (`bbWrap` keeps it for one primitive), and Edge Glow and Liquid
Glow were near full strength from the first band. Noise Mask was retuned with
them and put back the same day: the owner wants it exactly as the website has it.

**The contract's frame is half the website's** (360x475 against 719x949), and a
length written in frame units is therefore twice as large against the picture on
chain. ASCII's letters and Noise Mask's grain are laid out on a 719-wide frame
and scaled onto the real one; most other effects still count frame units and
were judged at 360 on the bench. When one is said to be too coarse against the
website, look here first.

## Edits

A holder can choose which effects a token has (`editToken`, `packEdit` in
`progress.ts`): at most `EDIT_CAP` for its category (`presets/tuning.mjs`), and
only effects that category can have or the token already carries. With `values`
it also sets their parameters, anywhere on their sliders (whole numbers);
`Edit.moved` keeps how far each was moved from where the transfer count has it,
so decay carries on from there. `gen-fixtures-sol.mjs` writes 1,380 vectors of it to
`edits.hex`; regenerate them with the progressive ones.

## Bloom

The garden that grows over a token from the day it turns Extreme (see
`../CLAUDE.md`) is ivy. `src/svg/ivy.ts` is the plant and its reasons,
`src/svg/ivyGarden.ts` writes it as a token draws it, `src/svg/wind.ts` moves
it; `bloomMarkup` in `bloom.ts` is the door to them.

`ivyGarden` is mirrored in `patina-contracts` (`PatinaIvyPlant`, `PatinaIvyStems`,
`PatinaIvyLeaves`, `PatinaIvyWind`, `Bloom`) and compared there **as bytes**, so any change
to the markup, the growth or the drawings needs the Solidity changed with it,
then `node scripts/codegen-sol.mjs` (constants and drawings go into
`PatinaIvyTables.sol`) and `node scripts/gen-fixtures-sol.mjs` (the vectors go into
`test/fixtures/bloom.hex`).

Growth stops at `GROWN_DAYS` (1095). Only leaves of `TWO_TONE` and up carry a
second colour of the picture, and the wind bends the plant by one map: both are
about how long a grown garden takes to open (see `../CLAUDE.md`).

`ivyMarkup` draws the same picture three times as large; it stays as the
reference and as the home of the prototypes (`ivyProto.ts`), which no token
draws. After changing either:

```bash
CHROME=<full chromium> JOBS=8 node scripts/ivy-diff.mjs   # pixel-diff the two
```

The garden is planned on the artwork's native frame even when the editor
works at another scale, so the tool shows the ivy the contract will draw.

## Generated files — never edit

- `src/core/tables.ts` ← `scripts/codegen.mjs` from `presets/*.csv`
- `src/core/schema.ts` ← extracted once, now hand-maintained; codegen
  **validates** it against the CSVs on every run

Parameter order inside an effect is part of the determinism spec: `generateLevel`
walks `def.params` in order, one PRNG draw per decision. Append, never reorder.

## Commands

```bash
npm run codegen     # presets/*.csv -> src/core/tables.ts, validates schema
npm run build       # -> dist/
npm test            # 63 tests: determinism, progressive decay, rendering, filter-chain wiring, bloom

node scripts/compare.mjs dotScreen density 25,55,85   # one effect, by eye
node scripts/preview.mjs --token 12                   # one piece, whole arc

# after ANY engine change, both must be regenerated:
node scripts/codegen-sol.mjs        # -> ../patina-contracts/src/solver/PatinaTables.sol
node scripts/gen-fixtures-sol.mjs   # -> ../patina-contracts/test/fixtures/
```

Then `cd ../patina-contracts && forge test`.

```bash
# what the SVG costs to paint, in the full Chromium build (not the headless
# shell, which hides filter cost): first raster, steady frames, layer memory
node scripts/svg-perf.mjs --tokens 2,4,6,7 --transfers 80 --display 800 --layers
node scripts/svg-perf.mjs --token 4 --transfers 80 --patch strips --diff   # try a markup patch, pixel-diff it
```

Two rules from `../CLAUDE.md`'s traps that decide most of a frame's cost.
Chromium caches a filter node per requested rect, so fan-out multiplies; an
identity `feTile` between chain links is a cache barrier, but only for a
one-shot raster of the whole frame (the save path, `barriers: true`). On a
live, tiled picture it makes every tile evaluate the whole frame upstream and
roughly doubles first paint, so it is off by default and off on chain. And
anything that never moves stays out of an animated filter, in a still filter
on a `will-change` child (an animated filter re-runs its whole graph every
tick; Noise Mask's stepping grain once re-rendered the chain twelve times a
second). `scripts/raster-cost.mjs` times the CPU save path; `svg-perf.mjs
--dpr 2` the live retina frame, and its `hitch` is the long frame a new
composition costs to first appear — what a slider move feels like, and what
the `frame` numbers, taken after a settle, never show.

Measure on a real GPU: `GPU=1`, and under WSL `GALLIUM_DRIVER=d3d12` with
`MESA_D3D12_DEFAULT_ADAPTER_NAME=NVIDIA` (or `Intel`, the machine to worry
about). Without it Chromium rasterises on the CPU and every filter looks ten
to a hundred times worse than it is. The differential test is what makes
"both render the same thing" a fact rather than an intention.

## Judging a change

`npm test` proves the markup is well-formed and the solver is deterministic. It
cannot tell you an effect looks right. Every visual bug so far — displacement
never receiving the image, halftone punching black holes, ASCII covering the
whole frame — passed the tests and was found by rendering it and looking.

Use `scripts/compare.mjs` before deciding a filter change is done.
