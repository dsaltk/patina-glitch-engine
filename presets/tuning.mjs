/* Preset tuning that the CSVs do not cover.
 *
 * There are five CSVs — enable chance, param ranges,
 * dropdown options, the conflict matrix, and render order. Everything below
 * lived only in patina-glitch-tool's page.tsx and had no authored source at all.
 * It does now: this file is the source of truth, and codegen.mjs reads it
 * alongside the CSVs to emit both tables.ts and PatinaTables.sol.
 *
 * Level order is always [Slight, Medium, Hard, Extreme]. Level codes in
 * `levels` strings use S/M/H/E; "X" means every level.
 */

/* Not here: CHANCE, SOLO, BREAKS_SHAPE, WANTS_COMPANY and ONLY_BREAKER all come
 * from enable-chance.csv; RANGES from ranges.csv; OPTIONS from options.csv;
 * PRIORITY and CONFLICTS from conflicts.csv. Each table has exactly one source. */

/** Most effects allowed on at once, per level. 0 = no cap. */
export const CAP = [3, 5, 10, 0];

/** How many shape-breakers may run at once, per level. 0 = no cap.
 *  Keeps a level glitchy without erasing the subject, so the total cap above
 *  can stay generous. */
export const SHAPE_CAP = [1, 2, 3, 0];

/** Fewest shape-breakers a level must show. 0 = none forced.
 *
 *  Medium forces one. Without it 22% of Medium pieces drew five effects that
 *  were all colour — Channel Shift, Scan Lines, Halftone, Glow — leaving the
 *  subject's shape completely intact, which is Slight's territory. Those pieces
 *  were the worst of the overlap between the two bands: the only thing telling
 *  them apart was two extra colour effects, and colour is the axis where the
 *  two already differ least.
 *
 *  This raises Medium's FLOOR rather than its average. No piece becomes more
 *  damaged than Medium already permitted; the weak tail is what goes. Slight is
 *  untouched. */
export const SHAPE_MIN = [0, 1, 1, 0];

/** With the shape quota full, how far up their ranges the breakers may go,
 *  as a percentage. 0 = no damping. Three breakers at Hard should read as
 *  heavy glitching, not as the next level up. */
export const SHAPE_DAMP = [0, 0, 55, 0];

/** When one of these is on, every effect not on its list is switched off.
 *  One entry per effect per level scope, so a level can keep wider company
 *  than another. */
export const COMPANIONS = [
  /* Split from a shared "SM" rule. Slight keeps the calm company — nothing on
     this list moves the picture, which is the point of the effect there.
     Medium admits three breakers, because its own SHAPE_MIN is 1 and this rule
     was the only thing that could make that unsatisfiable: with Liquid Glow on,
     every candidate was filtered out and 11% of Medium pieces came back with no
     structural damage at all. Hard already widens the same way; this is the
     same step, one level earlier and smaller. Staircase stays out — it conflicts
     with Liquid Glow at S and M outright. */
  { key: "liquidGlow", levels: "S", allow: ["crtStatic", "scanLines", "rgbShift", "colorChannel", "liquidFlow", "dotScreen", "noiseMask", "glowBloom"] },
  { key: "liquidGlow", levels: "M", allow: ["crtStatic", "scanLines", "rgbShift", "colorChannel", "liquidFlow", "dotScreen", "noiseMask", "glowBloom", "displacementMap", "meltDrip", "byteBend"] },
  { key: "liquidGlow", levels: "H", allow: ["crtStatic", "scanLines", "rgbShift", "colorChannel", "liquidFlow", "dotScreen", "noiseMask", "glowBloom", "displacementMap", "byteBend", "staircase", "meltDrip", "pixelDistortion"] },
  { key: "mapCollage", levels: "SMH", allow: ["colorChannel", "crtStatic", "scanLines", "glowBloom", "vhsTracking", "rgbShift", "pixelDistortion"] },
  { key: "pixelDistortion", levels: "SM", allow: ["colorChannel", "crtStatic", "scanLines", "glowBloom", "vhsTracking", "rgbShift", "mapCollage"] },
  { key: "pixelDistortion", levels: "H", allow: ["colorChannel", "crtStatic", "scanLines", "glowBloom", "vhsTracking", "rgbShift", "mapCollage", "liquidGlow"] },
];

/** Pairs allowed to share a frame provided both run gentler. `intensity` is how
 *  far up each range the paired values may go (45 = bottom 45% of every range). */
export const SOFT_PAIRS = [
  { a: "meltDrip", b: "displacementMap", levels: "SM", intensity: 45 },
];

/** When two effects land together, hold one parameter of one of them to a
 *  window. With a min it is re-rolled inside min..max so it still varies;
 *  without one it is only clamped down to max. */
export const PAIR_CAPS = [
  { a: "edgeGlow", b: "glowBloom", levels: "H", key: "edgeGlow", param: "strength", max: 30 },
  { a: "edgeGlow", b: "glowBloom", levels: "H", key: "edgeGlow", param: "thickness", max: 2 },
  /* x0.4 with Density's own ranges when it was capped at 40 (11 Dec), so it
     still thins the water under Frequency Mod rather than matching it. */
  { a: "freqMod", b: "liquidFlow", levels: "H", key: "liquidFlow", param: "holo", min: 6, max: 12 },
];

/* ── NFT mapping ──────────────────────────────────────────────────────────
 * Transfer count is the only thing that decides how damaged a token is, and
 * every transfer re-rolls the composition inside its band. Past the last
 * threshold the token stays at Extreme and keeps churning — it never settles.
 */

/** Upper bound of each severity band, by transfer count. The last band is open.
 *
 *  0-4 slight, 5-20 medium, 21-50 hard, 51+ extreme. Stretched from
 *  [5, 10, 20]: extreme by the 21st transfer burned the whole arc in a
 *  token's first act, and everything after was churn at maximum. Now the
 *  first few hands barely mark the work, the long middle of its life is
 *  visibly damaged, and extreme is the back half — a milestone rather than
 *  a given. */
export const SEVERITY_BANDS = [4, 20, 50];

/** Progressive decay: how many new effects join a token at the start of each
 *  band, as [fewest, most] per level. Slight is the token's first roll and
 *  adds nothing on top of it. A transfer inside a band adds nothing at all —
 *  it only pushes what is already there a little further — so these are the
 *  only moments the piece gains something new. */
export const GROWTH = [[0, 0], [1, 2], [1, 2], [1, 2]];

/** What an effect paints over, so it may not join where that is already on:
 *  first without CRT Static, then with it, because the tube moves layers in
 *  front of or behind itself. Extreme only, where an arrival is meant to make
 *  the piece heavier; before this, one could lay a clean copy of the picture
 *  over what Hard had done (token 49's Map Collage hid its Frequency Mod).
 *
 *  Measured, then looked at: each effect was put on 25-50 tokens as if it
 *  joined at 51, and what is listed mostly disappeared under it. Left out
 *  after looking, though they measure much the same: Pixelate, CRT Static,
 *  and Map Collage over Melt / Drip, Liquid Flow, the scan lines and the tube.
 *  What those bury they replace with something heavier. */
export const COVERS = {
  staircase: [
    ["meltDrip", "blueScreen", "edgeGlow", "dataMosh", "blockCorrupt", "halftoneRegions", "byteBend", "vhsTracking"],
    ["blueScreen"],
  ],
  mapCollage: [
    ["freqMod", "staircase", "blueScreen", "dotScreen"],
    ["freqMod", "staircase", "blueScreen", "dotScreen", "edgeGlow"],
  ],
  freqMod: [
    ["meltDrip", "edgeGlow", "halftoneRegions", "dataMosh", "blockCorrupt", "colorChannel", "byteBend", "vhsTracking"],
    ["staircase", "blueScreen", "mirror"],
  ],
  dataMosh: [
    ["blockCorrupt", "byteBend", "slitScan"],
    ["blockCorrupt", "byteBend", "slitScan", "meltDrip", "staircase", "blueScreen"],
  ],
  blockCorrupt: [
    [],
    ["staircase", "meltDrip"],
  ],
  halftoneRegions: [
    ["pixelate"],
    ["pixelate"],
  ],
};

/** Past the last band there is no next level to grow towards, so each value
 *  climbs in even steps to the intense end of its Extreme range, arriving
 *  this many transfers into Extreme (transfer 101 with bands [4, 20, 50]),
 *  and holds there. Even steps rather than a curve that never arrives: the
 *  curve slowed so fast that most integer values stopped moving within a few
 *  transfers, and Extreme read as frozen. */
export const EXTREME_SPAN = 50;

/** Edits (progress.ts `editToken`): how many effects a token may hold once
 *  its holder chooses them, per level. CAP's own numbers, except at Extreme.
 *  CAP leaves Extreme open because nothing grows past nine effects on its own
 *  (3 + 2 + 2 + 2); a hand can switch on all 26, and that token costs 83M gas
 *  to read bare, so with a grown garden no node would serve it. Growth keeps
 *  to the same numbers, so an edited token cannot pass them later either. */
export const EDIT_CAP = [3, 5, 10, 10];

/** Edit rights one burned token gives the token it is burned for. */
export const EDITS_PER_BURN = 3;

/* No fixed-point scaling table here, because none is needed. dotScreen.dotSize
 * is the only param with fractional slider bounds (min 0.5, step 0.5), but its
 * preset ranges are [[1,2],[1,2],[2,2],[2,2]] — all integer, so a preset can
 * never roll 0.5 or 1.5, and clamping an integer against a 0.5 floor cannot
 * change it. The half-steps are reachable only by dragging the slider in the
 * editor, which never reaches the chain.
 *
 * codegen.mjs enforces the real invariant: every bound in ranges.csv must be an
 * integer. If a fractional preset range is ever authored, that check fails and
 * this decision has to be revisited — Solidity has no floats. */
