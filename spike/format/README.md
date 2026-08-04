# Phase 0 — on-chain image format gate

Artwork bytes go into SSTORE2 and are **immutable once minted**. This spike
decides format, encoding pipeline, and resolution before anything is built.

```
pnpm install
node survey.mjs          # what is the collection actually made of
node rasterize.mjs       # THE GATE — which formats decode inside an SVG
node onchain-budget.mjs  # cost per resolution, on the real 400
node encode.mjs && node quality.mjs && node png-opt.mjs   # supporting detail
```

## Result 1 — WebP and AVIF are disqualified

The artwork ships as `<image href="data:image/…;base64,…">` inside an SVG that
Solidity generates. Browsers decode everything. Server-side SVG rasterizers —
which marketplaces use to build thumbnails from the `image` field — do not.

| Format | resvg 2.6.2 | sharp / librsvg | Chrome |
|---|---|---|---|
| **PNG** | pass | pass | pass |
| **JPEG** | pass | pass | pass |
| GIF | pass | **fail** | pass |
| WebP | **fail** | **fail** | pass |
| AVIF | **fail** | **fail** | pass |

Tested bare and through a representative filter graph (`feTurbulence` →
`feDisplacementMap` → `feComponentTransfer`); identical results. `href` and
`xlink:href` behave the same. resvg-js 2.6.2 is the latest published version.

Failures are **silent** — the rasterizer returns a valid PNG of the bare
backdrop rather than throwing. A permanently blank thumbnail with no error
anywhere. That is why every check measures pixel spread, and why PNG runs as a
control: the first version of this spike reported *every* format blank because
the `<image>` was never drawing at all, which without a control reads as a
format verdict rather than a broken harness.

## Result 2 — the collection is ideal for on-chain PNG

`survey.mjs` over all 400:

| | |
|---|---|
| Dimensions | **719×949, all 400**, no variation |
| Colours | min 6, median **15**, p95 15, max 544 |
| ≤16 colours | **395 / 400 (98.8%)** |
| Alpha used | 391 / 400 |
| Edge energy | median 10.6 — dense linework, hard edges |

Already through `reduce_colors.py` (MAX_COLORS = 15). Five palette outliers:
patin277 (544), patin12 (196), patin113 (112), patin19 (29), patin342 (17).

Flat colour + hard edges inverts the usual format ranking: JPEG rings on every
edge (q95 reached only 23.6 dB on this content), while a palette PNG is
effectively lossless. Combined with Result 1, **PNG is the answer** — it is both
the safest and the smallest option here.

## Result 3 — resize with lanczos, then re-quantize

The one counterintuitive finding. Nearest-neighbour preserves the palette
exactly, but it **shatters thin linework** — the cable curves in these pieces
come out dotted. Resizing with lanczos3 and *then* snapping back to 16 colours
keeps lines continuous for about 11% more bytes (39.0 vs 35.0 KB at 0.5x).

An earlier pass concluded nearest was best. That was an artifact of comparing
nearest-at-native-palette against lanczos-at-256-colours; once the lanczos
output is re-quantized to the same 16 colours, it wins on quality at nearly the
same size.

**Pipeline: flatten onto `#0a0a0f` → lanczos3 resize → quantize to 16 colours
(`dither: 0`) → `optipng -o7 -strip all`.** optipng buys ~15% and fixes the bit
depth sharp leaves at 8 for a 16-colour palette.

Colour reduction is spent as a lever — 15 → 8 colours saves only ~13%. The
linework density caps deflate around 3.3:1 regardless. **Resolution is the only
lever with real leverage.**

## Result 4 — the budget

Measured over a 34-piece stratified sample including the palette outliers:

| Resolution | median | worst | chunks | median mint | worst mint | 400 total |
|---|---|---|---|---|---|---|
| 719×949 (native) | 100.5 KB | 143.0 KB | 5 | $30.87 | $43.93 | $11,766 |
| 540×712 (0.75×) | 77.2 KB | 102.8 KB | 4 | $23.72 | $31.59 | $8,865 |
| 360×475 (0.5×) | 40.6 KB | 50.5 KB | 2 | $12.47 | $15.52 | $4,642 |
| 288×380 (0.4×) | 28.2 KB | 35.7 KB | 2 | $8.67 | $10.97 | $3,209 |

0.5 gwei, ETH $3000, SSTORE2 200 gas/byte, EIP-170 chunk 24,576 B. Storage
only — calldata and merkle proof verification are extra. Minters pay, not you.
Override with `GWEI=… ETH_USD=… node onchain-budget.mjs`.

`out/onchain/_detail_compare.png` and `_kernel_compare.png` show the same crop
across resolutions and kernels. At 0.5× fine linework begins to fragment; at
0.4× it is clearly degraded.

## Decision

**16-colour palette PNG at 360×475 (0.5×)**, via the Result 3 pipeline.

40.6 KB median / 50.5 KB worst → **2 SSTORE2 chunks**, ~$12.47 median mint,
~$4,642 across the collection. Composition and colour survive fully; the finest
CRT/keyboard linework coarsens, which for a project about decay is a defensible
place to spend the loss. Two chunks also keeps the read-time stitch simple.

## Files

| | |
|---|---|
| `survey.mjs` | characterizes all 400 — dimensions, exact palette, alpha, edge energy |
| `rasterize.mjs` | **the gate** — decoder matrix with a PNG control |
| `onchain-budget.mjs` | cost per resolution on the real collection, full pipeline |
| `encode.mjs` | format × quality × size grid, priced in gas |
| `quality.mjs` | matched-fidelity PSNR; asserts lossless PNG reads as lossless |
| `png-opt.mjs` | PNG tuning across resize kernel and palette depth |
