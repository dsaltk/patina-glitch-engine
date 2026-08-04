# Phase 0 — on-chain image format gate

Artwork bytes go into SSTORE2 and are **immutable once minted**. This spike
decides the format before anything is built.

Run: `pnpm install && node encode.mjs && node rasterize.mjs && node quality.mjs && node png-opt.mjs`

Source used: `patinaweb2/public/hero.png` (1296×912). See *Caveat* — it may not
represent the whole collection.

## Result 1 — WebP and AVIF are both disqualified

The artwork ships as `<image href="data:image/…;base64,…">` inside an SVG that
Solidity generates. Browsers decode everything. Server-side SVG rasterizers —
which marketplaces use to build thumbnails from the `image` field — do not.

| Format | resvg 2.6.2 | sharp / librsvg | Chrome |
|---|---|---|---|
| PNG | pass | pass | pass |
| JPEG | pass | pass | pass |
| GIF | pass | **fail** | pass |
| WebP | **fail** | **fail** | pass |
| AVIF | **fail** | **fail** | pass |

Tested both bare (`<image>` alone) and through a representative filter graph
(`feTurbulence` → `feDisplacementMap` → `feComponentTransfer`); results identical.
`href` and `xlink:href` behave the same, so the attribute form is not the issue.
resvg-js 2.6.2 is the latest published version — there is no newer build to
fall back on.

Failures are **silent**: the rasterizer returns a valid PNG of the bare backdrop
rather than throwing. A blank thumbnail, permanently. That is why every check
measures pixel spread and why PNG runs as a control — the first version of this
spike reported "everything fails" because the `<image>` was never drawing at
all, and without a control that looked like a format verdict.

## Result 2 — the artwork is flat-colour illustration, so PNG beats JPEG

`hero.png` has **25 unique colours**, hard edges, and no photographic gradients.
That inverts the normal ranking: DCT codecs ring on every hard edge, while a
palette PNG stores it losslessly.

At 640px, measured against its own resize:

| Encoding | Size | Fidelity |
|---|---|---|
| JPEG q95 | 158 KB | 23.6 dB — heavy ringing |
| JPEG q80 | 80 KB | 22.5 dB |
| PNG lanczos + 256-colour palette | 150 KB | 35.9 dB |
| **PNG nearest + 256-colour palette** | **54 KB** | **pixel-exact** |

The resize kernel dominates. Lanczos invents ~96,000 intermediate colours along
the edges, which is what forces a large palette and a large file.
Nearest-neighbour preserves the original 25 colours exactly — 54 KB, 3 SSTORE2
chunks, ~$16 at 0.5 gwei / ETH $3000. The tradeoff is aliasing on hard edges,
which has to be judged by eye rather than by PSNR.

**Better still: export the masters at the target on-chain resolution.** Then
there is no resampling at all, the native palette survives, and the PNG is both
exact and minimal.

Palette depth: 25 colours needs an 8-bit PNG palette (4-bit caps at 16). Forcing
16 colours saves ~10% for visible colour loss — not worth it.

## Recommendation

**8-bit palette PNG, authored at the on-chain resolution.** It is the only
format every rasterizer decodes, it is lossless for this art style, and it is
smaller than any lossy alternative here.

## Caveat — this is one image

`hero.png` is the site hero, not a gallery piece. If any of the 400 artworks are
photographic, painterly, or gradient-heavy, their palettes will be far larger and
these numbers will not hold; PNG would balloon and JPEG would become competitive
again. Re-run against the real set before minting:

```
SRC=/path/to/artwork.png node encode.mjs && node quality.mjs && node png-opt.mjs
```

Result 1 is content-independent and stands regardless.

## Gas model

SSTORE2 is 200 gas/byte; EIP-170 caps one contract at 24,576 bytes, so each
artwork spans several chunks stitched at read time. Dollar figures assume
0.5 gwei and ETH $3000 (`GWEI=… ETH_USD=… node encode.mjs` to change) and cover
storage only — calldata and merkle proof verification are extra.

## Files

| | |
|---|---|
| `encode.mjs` | encodes the (edge × quality × format) grid, prices each in gas |
| `rasterize.mjs` | **the gate** — decoder matrix with a PNG control |
| `quality.mjs` | matched-fidelity PSNR comparison; asserts lossless PNG reads as lossless |
| `png-opt.mjs` | PNG tuning across resize kernel and palette depth |
