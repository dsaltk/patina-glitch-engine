# The studio GPU paints

`gpu/` started as a one-for-one port of the SVG: every filter primitive
reproduced on the GPU, matched to the 8-bit value. That made the
`animation_url` exactly as flat as the `image`. The SVG is bounded by what a
filter graph can say; the GPU is not, and the brief now is that it shouldn't
be: **the GPU draws the same composition at studio quality.**

What is kept and what is not:

- **Kept: every decision.** Which effects run, every parameter, and where
  every band, block, drip, tile, glyph and region falls still comes from the
  solver and the `plan*` functions in `svg/layers`. A token's GPU rendering
  is the same piece as its SVG: same effects, same places, same order.
- **Not kept: how it is drawn.** Each paint is free to use whatever produces
  the best image of that decision: linear light, HDR, mip pyramids, smooth
  animated noise, analytic antialiasing, reading the image in the shader.

## Cross-cutting rules

These come out of the research below and apply to every paint.

- **Light adds in linear light.** Glows, blooms, beams and halos go to linear,
  add, then pass a hue-preserving shoulder that lets cores burn to white
  (`hq.ts`). Screen-blending in sRGB is the single biggest source of mud.
- **Near-white is a light source.** The artwork is display-referred and
  clamped at 1; a bloom of it finds no highlights. `toLinear(.., hdr)` lifts
  near-white to several times 1 before thresholding.
- **Wide blur is a pyramid**, not one Gaussian: Jimenez 13-tap down with a
  Karis prefilter, tent up (`bloom()` in `hq.ts`). Normalise its geometric
  gain so a radius widens without brightening.
- **Noise is continuous in time.** 3D simplex with time as the third axis,
  curl for anything that flows. No per-frame white noise except dither and
  film grain, and grain holds for 2-3 refreshes.
- **Fine periodic structure is evaluated per device pixel** with analytic
  box-filtered coverage (`barCov`, `fwidth`), and fades to its mean when its
  period drops under ~2.5 device px. That is what kills moire at arbitrary
  display sizes.
- **Pixel art stays crisp.** The source is 360 x 475; warped lookups go
  through `srcAt` (antialiased nearest), never plain bilinear.
- **Digital corruption is integer-aligned.** Codec-style damage snaps to an 8
  / 16 source-px grid and holds in time (burst, hold, release), never
  per-frame flicker.

## Per-effect direction (from the research)

All 26 are implemented along these lines; the comment above each paint in
`src/gpu/` says what it does and why. Where a paint deviates from the
research it says so there.

Colour & light
- **glowBloom**: linear HDR, soft-knee threshold, 13-tap/tent pyramid,
  energy-normalised, shoulder to white.
- **rgbShift**: spectral dispersion: N taps along the blue -> red polyline,
  each weighted by a spectral ramp and normalised so white stays white.
- **colorChannel**: per-channel exposure + contrast around an 18% pivot in
  log space (cross-processing), rolled off by the shoulder, not clipped.
- **edgeGlow**: XDoG / normalised-gradient edges from the treated picture,
  drawn as a white-hot core plus a pyramid halo in the neon tint.
- **liquidGlow**: iso-luminance contours of a smoothed luma field, domain
  warped by curl noise, constant-width antialiased lines via `fwidth`, phase
  marching so the lines flow across levels, HDR cores.

CRT / analog
- **scanLines**: Gaussian beam per line whose width grows with brightness
  per channel (crt-guest beam_min / beam_max), mean-compensated, halation fill.
- **crtStatic**: beam + procedural slot mask in linear light with
  highlight-dependent strength, halation and glow from a pyramid, radial
  misconvergence, horizontally-correlated snow that passes through the
  phosphor, 1/f flicker and a rolling hum bar.
- **vhsTracking**: YIQ signal path: luma / chroma bandwidth split, chroma
  delay and causal smear, ringing, line-quantised tracking skew, comet
  streaks and dropouts, head-switching at the bottom.
- **noiseMask**: film grain (Newson / AV1 style): multi-octave Gaussian-ish
  grain sized in art px, mostly luma-shared, applied in density space,
  gated softly by luminance.
- **blueScreen**: VGA text-mode cells, cell-averaged gate with a dithered
  ragged fringe, BSOD blue, bitmap glyphs, chroma-delay fringe.

Digital corruption
- **dataMosh**: macroblock motion vectors (curl field + plan vectors),
  P-frame smear, chroma dragged by a 4:2:0 field, blocks freezing and
  releasing on their own clocks.
- **blockCorrupt**: DCT-structured damage per 8x8 block: quantisation
  ringing, swapped basis coefficients, DC-only flats, chroma-only failure,
  slice-concealment streaks.
- **byteBend**: the literal byte stream at source resolution, integer math,
  real XOR, wrong-stride shear.
- **pixelDistortion**: quadtree block displacement with integer offsets held
  in time.
- **pixelate**: cell means from mips, variance-gated, binary cells, reduced
  palette with cell-scale ordered dither.
- **staircase**: stepped (held) motion, quarter-turn rotations, seams.

Fluid / warp
- **slitScan**: slits one source pixel wide, band-limited folds, velocity
  smear, chroma only at tears.
- **displacementMap**: curl of domain-warped flow noise, dispersion,
  specular from the height.
- **meltDrip**: SDF neck + bulb drips with a staggered lifecycle, refraction,
  specular, contact shadow.
- **meltStreams**: line-integral-convolution streaks along a curl field,
  exponential tail, meniscus highlight.
- **liquidFlow**: two-phase flow-map advection, chrome (env reflection),
  thin-film / diffraction colour from a spectral sensitivity fit, pyramid
  haze.
- **mirror**: antialiased fold, gloss that grows with distance, Fresnel
  falloff, slow kaleidoscope rotation.

Print / graphic
- **halftoneRegions**: rotated screens per ink, area-correct radius, 2x2
  neighbour union so dots chain, ink-edge noise, multiply onto paper.
- **dotScreen (ASCII)**: brightness-compensated glyph colour, directional
  glyphs from edges, glyphs snapped to device pixels.
- **freqMod**: analytic beam lines (perpendicular-distance Gaussian core +
  halo), dwell dimming on slopes, hidden-line occlusion in waves mode,
  exponential tone.
- **mapCollage**: cut-paper tiles: erf drop shadows, torn fibre rims, paper
  tooth, ink-multiplied marks.

## Sources

Jimenez, *Next Generation Post Processing in Call of Duty: AW* (SIGGRAPH
2014) · Khronos PBR Neutral tone mapper · Gjoel, *INSIDE* rendering (GDC 2016)
· Winnemoller, XDoG · Quilez, domain warping · Bridson, curl noise (2007) ·
Gustavson & McEwan, psrdnoise (JCGT 2022) · Vlachos, Valve water flow
(SIGGRAPH 2010) · Belcour & Barla, thin-film BRDF (2017) · libretro
crt-lottes / crt-guest-advanced / crt-royale · ntsc-rs · NTSC-CRT ·
Newson et al., film grain (IPOL 2017) · keijiro KinoDatamosh · Gustavson,
procedural halftone (OpenGL Insights) · woscope · Acerola ASCII ·
Wallace, analytic rect shadows · Surma, *Ditherpunk*.
