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

This rule governs the artwork: `core/`, `svg/`, and everything the contract
emits. `gpu/` draws that same composition with shaders for `animation_url`,
and is allowed to only because it decides nothing (see below). It may draw
each decision far better than a filter graph can; it never makes one.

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

`raster/`, `react/` and `gpu/` are the exceptions: web only, never reached
by `src/onchain.ts`. `scripts/build.mjs` enforces the on-chain bundles' size
ceilings and fails rather than letting an oversized bundle through.

## `gpu/`: the animation_url renderer

The SVG is the token's `image`. `animation_url` shows the same composition
drawn on WebGPU (`dist/animation.min.js`, `mount()` in `src/animation.ts`):
evaluated at the displayed size and frame rate instead of the 360 x 475 the
SVG was tuned at. Viewers without WebGPU get the SVG, which is the artwork,
not a degraded copy of it.

**It decides nothing.** Which effects run comes from the solver. Where every
drip, block, band, glyph and tile falls, every Lehmer draw, every number a
parameter turns into, comes from the `plan*` functions in `svg/layers`,
collected in `svg/plans.ts`. Each SVG layer is a plan plus an emitter that only
formats it; each GPU paint (`gpu/layers`) is the same plan drawn. A number the
GPU needs that a plan does not export goes into the plan, never into the paint.

**It draws the same piece at studio quality, not a copy of the SVG.** The
first GPU paints ported every filter primitive one for one and matched the
SVG to the 8-bit value, which made `animation_url` exactly as flat as
`image`. That is no longer the goal. Each paint keeps its plan's decisions
(effects, parameters, positions, durations, compositing order, the CRT
re-parenting, the lane look and the `#srcT` gates) and is free in how it
draws them: linear light and HDR, mip-pyramid bloom, curl and simplex noise
that moves continuously in time, analytic antialiasing, codec-structured
damage, and reading the image in the shader. `docs/gpu-studio.md` has the
cross-cutting rules (linear light, no per-frame white noise, fine periodic
structure evaluated per device pixel, integer-aligned corruption) and the
research behind each effect; `gpu/hq.ts` has the shared toolkit. Judge a
paint by eye with `scripts/gpu-sheet.mjs`, at its parameter extremes and on
a real heavy token, not by its distance from the SVG.

**Chromium's behaviour is the reference where a paint still reproduces a
primitive.** Three things that are not in the spec text but are in every
canonical render:
`feGaussianBlur` is the spec's three-box approximation, a no-op below
stdDeviation 0.8; `feTurbulence` sits half a unit past the pixel centre; and a
colour matrix that writes alpha 0 premultiplies its colour away (Liquid Flow's
sheen, Byte Bend's next-pixel bytes). `gpu/ops.ts`, `gpu/engine.ts` and the
layers say where each one is honoured.

**After changing a layer, change its paint, and look.** Plans are shared, so
geometry follows automatically; anything the emitter does with the numbers
(a new primitive, a different blend) has to be mirrored in the paint.

```bash
node scripts/gpu-sheet.mjs                                # every effect alone, one sheet
node scripts/gpu-sheet.mjs --effects "edgeGlow;edgeGlow@strength=100@color=magenta"
node scripts/gpu-sheet.mjs --token 12 --transfers 3,15,40,90   # one piece's decay arc
node scripts/gpu-compare.mjs --effect <key>               # SVG beside GPU, 1x and 3x
node scripts/gpu-compare.mjs --token 12 --transfers 30    # a real composition
node scripts/gpu-check.mjs                                # every effect + 16 tokens
node scripts/animation-page.mjs --token 12 --transfers 30 # the animation_url page
```

These run WebGPU on SwiftShader in headless Chromium. That build cannot
present a WebGPU canvas, and once one is configured every async GPU call fails,
so the scripts draw through `snapshot()`. `CHROME=<path>` points them at a
local Chromium when the bundled one is not installed. `gpu-check` measured
distance from the SVG, which the studio paints deliberately leave behind:
read its numbers as a smoke test for broken passes (validation errors, a
black frame), not as a quality bar.

## Bloom

`src/svg/bloom.ts` is the garden that grows over a token whose owner switched
Bloom on (see `../CLAUDE.md`). Mirrored in `patina-contracts/src/Bloom.sol`
and compared there **as bytes**, so any change to the markup, the curve or
the drawings needs `node scripts/codegen-sol.mjs` (the constants and the
drawings go into `Tables.sol`) and `node scripts/gen-fixtures-sol.mjs` (the
vectors go into `test/fixtures/bloom.hex`).

```bash
node scripts/bloom-sheet.mjs --coverage                 # how much of the frame, by age
node scripts/bloom-sheet.mjs --tokens 4,77 --days 30,365,1000,2000
```

The garden is planned on the artwork's native frame even when the editor
works at another scale, so the tool shows the flowers the contract will
draw. `gpu/` does not paint it: `mount()` lays `bloomOverlay` over the
canvas — the dusk as two CSS-blended boxes (a blend inside an SVG cannot
reach a canvas beside it), then the garden as its own SVG. The tool's GPU
view uses the same function rather than its own copy.

## Generated files — never edit

- `src/core/tables.ts` ← `scripts/codegen.mjs` from `presets/*.csv`
- `src/core/schema.ts` ← extracted once, now hand-maintained; codegen
  **validates** it against the CSVs on every run

Parameter order inside an effect is part of the determinism spec: `generateLevel`
walks `def.params` in order, one PRNG draw per decision. Append, never reorder.

## Commands

```bash
npm run codegen     # presets/*.csv -> src/core/tables.ts, validates schema
npm run build       # -> dist/, enforces the on-chain size budgets
npm test            # 45 tests: determinism, rendering, filter-chain wiring, GPU wiring

node scripts/compare.mjs dotScreen density 25,55,85   # one effect, by eye
node scripts/preview.mjs --token 12                   # one piece, whole arc

# after ANY engine change, both must be regenerated:
node scripts/codegen-sol.mjs        # -> ../patina-contracts/src/Tables.sol
node scripts/gen-fixtures-sol.mjs   # -> ../patina-contracts/test/fixtures/
```

Then `cd ../patina-contracts && forge test`.

```bash
# what the SVG costs to paint, in the full Chromium build (not the headless
# shell, which hides filter cost): first raster, steady frames, layer memory
node scripts/svg-perf.mjs --tokens 2,4,6,7 --transfers 80 --display 800 --layers
node scripts/svg-perf.mjs --token 4 --transfers 80 --patch strips --diff   # try a markup patch, pixel-diff it
```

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

Use `scripts/compare.mjs` before deciding a filter change is done, and
`scripts/gpu-compare.mjs` before deciding its GPU paint is.
