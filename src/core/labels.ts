/* GENERATED ONCE by scripts/extract-schema.mjs. Human-facing strings only.
 *
 * Split out of schema.ts so the on-chain bundle never carries them — labels are
 * roughly a third of the schema's bytes and the contract has no use for them.
 */

export interface ParamLabel {
  readonly label: string;
  readonly options?: Readonly<Record<string, string>>;
}

export interface EffectLabel {
  readonly label: string;
  readonly [param: string]: string | ParamLabel | undefined;
}

export const LABELS: Readonly<Record<string, EffectLabel>> = {
  "rgbShift": {
    label: "Channel Shift",
    "redX": { label: "Red X" },
    "redY": { label: "Red Y" },
    "blueX": { label: "Blue X" },
    "blueY": { label: "Blue Y" },
  },
  "slitScan": {
    label: "Slit Scan",
    "amplitude": { label: "Amplitude" },
    "frequency": { label: "Frequency" },
    "phase": { label: "Phase" },
    "direction": { label: "Direction", options: { "horizontal": "Horizontal", "vertical": "Vertical" } },
  },
  "pixelSort": {
    label: "Pixel Sort",
    "threshold": { label: "Threshold" },
    "streak": { label: "Streak" },
    "passes": { label: "Passes" },
    "direction": { label: "Direction", options: { "horizontal": "Horizontal", "vertical": "Vertical", "both": "Both" } },
  },
  "scanLines": {
    label: "Scan Lines",
    "spacing": { label: "Spacing" },
    "opacity": { label: "Opacity" },
    "thickness": { label: "Thickness" },
  },
  "crtStatic": {
    label: "CRT Static",
    "opacity": { label: "Opacity" },
    "pitch": { label: "Dot Size" },
    "glow": { label: "Glow" },
    "shift": { label: "RGB Shift" },
    "static": { label: "Static" },
    "flicker": { label: "Flicker" },
  },
  "dataMosh": {
    label: "Data Mosh",
    "blockSize": { label: "Block Size" },
    "shift": { label: "Shift" },
    "corruption": { label: "Corruption" },
  },
  "pixelDistortion": {
    label: "Pixel Distortion",
    "intensity": { label: "Intensity" },
    "frequency": { label: "Frequency" },
  },
  "colorChannel": {
    label: "Channel Corruption",
    "redBoost": { label: "Red" },
    "greenBoost": { label: "Green" },
    "blueBoost": { label: "Blue" },
  },
  "blockCorrupt": {
    label: "Block Corrupt",
    "density": { label: "Density" },
    "maxSize": { label: "Max Size" },
    "spread": { label: "Spread" },
    "seed": { label: "Seed" },
  },
  "partialGlitch": {
    label: "Partial Glitch",
    "coverage": { label: "Coverage" },
    "blockSize": { label: "Block Size" },
    "seed": { label: "Seed" },
  },
  "mirror": {
    label: "Mirror",
    "mode": { label: "Mode", options: { "horizontal": "Horizontal", "vertical": "Vertical", "kaleidoscope": "Kaleidoscope" } },
    "position": { label: "Position" },
  },
  "vhsTracking": {
    label: "VHS Tracking",
    "intensity": { label: "Intensity" },
    "bands": { label: "Bands" },
    "bleed": { label: "Color Bleed" },
  },
  "halftoneRegions": {
    label: "Halftone Regions",
    "regionCount": { label: "Regions" },
    "dotSize": { label: "Dot Size" },
    "coverage": { label: "Coverage" },
  },
  "byteBend": {
    label: "Byte Bend",
    "intensity": { label: "Intensity" },
    "chunkSize": { label: "Chunk Size" },
    "diagonal": { label: "Diagonal" },
    "direction": { label: "Flow", options: { "none": "None", "down": "Down", "up": "Up", "left": "Left", "right": "Right", "diagonal-down": "Diagonal ↘", "diagonal-up": "Diagonal ↗" } },
  },
  "meltDrip": {
    label: "Melt / Drip",
    "intensity": { label: "Intensity" },
    "columns": { label: "Columns" },
    "dripLength": { label: "Drip Length" },
    "speed": { label: "Speed" },
    "seed": { label: "Seed" },
  },
  "freqMod": {
    label: "Frequency Mod",
    "mode": { label: "Mode", options: { "waves": "Waves", "scan": "Scan" } },
    "pitch": { label: "Line Gap" },
    "amp": { label: "Wave Height" },
    "dots": { label: "Dotting" },
    "focus": { label: "Focus" },
    "color": { label: "Color", options: { "cyan": "Cyan", "white": "White", "green": "Green", "blue": "Blue", "image": "Image" } },
  },
  "meltStreams": {
    label: "Melt Streams",
    "streak": { label: "Streak" },
    "bands": { label: "Bands" },
    "coverage": { label: "Coverage" },
    "speed": { label: "Speed" },
    "seed": { label: "Seed" },
  },
  "oilSlick": {
    label: "Oil Slick",
    "coverage": { label: "Edges" },
    "spread": { label: "Spread" },
    "ripple": { label: "Ripple" },
    "shimmer": { label: "Shimmer" },
    "flicker": { label: "Flicker" },
    "seed": { label: "Seed" },
  },
  "mapCollage": {
    label: "Map Collage",
    "blockSize": { label: "Block Size" },
    "shuffle": { label: "Shuffle" },
    "stretch": { label: "Stretch" },
    "motion": { label: "Motion" },
    "marks": { label: "Marks" },
    "seed": { label: "Seed" },
  },
  "liquidFlow": {
    label: "Liquid Flow",
    "warp": { label: "Drift" },
    "detail": { label: "Detail" },
    "fringe": { label: "Iridescence" },
    "holo": { label: "Density" },
    "haze": { label: "Mist" },
    "speed": { label: "Speed" },
    "seed": { label: "Seed" },
  },
  "staircase": {
    label: "Staircase",
    "blockSize": { label: "Block Size" },
    "density": { label: "Density" },
    "direction": { label: "Flow", options: { "ccw": "Counter-clockwise", "cw": "Clockwise" } },
  },
  "pixelate": {
    label: "Pixelate",
    "coverage": { label: "Coverage" },
    "threshold": { label: "Threshold" },
    "zone": { label: "Area", options: { "anywhere": "Anywhere", "sides": "Sides", "topBottom": "Top & Bottom", "edges": "Edges" } },
    "seed": { label: "Seed" },
  },
  "displacementMap": {
    label: "Displacement Map",
    "intensity": { label: "Intensity" },
    "scale": { label: "Scale" },
  },
  "edgeGlow": {
    label: "Edge Glow",
    "strength": { label: "Strength" },
    "thickness": { label: "Thickness" },
    "color": { label: "Color", options: { "cyan": "Cyan", "magenta": "Magenta", "green": "Green", "white": "White" } },
  },
  "liquidGlow": {
    label: "Liquid Glow",
    "flow": { label: "Flow" },
    "wiggle": { label: "Wiggle" },
    "bands": { label: "Bands" },
    "glow": { label: "Glow" },
    "speed": { label: "Speed" },
  },
  "dotScreen": {
    label: "ASCII Art",
    "density": { label: "Density" },
    "dotSize": { label: "Letter Size" },
    "contrast": { label: "Contrast" },
    "target": { label: "Apply To", options: { "color": "Color", "dark": "Dark", "bright": "Bright" } },
    "coverage": { label: "Color Range" },
    "flicker": { label: "Flicker" },
    "seed": { label: "Color Pick" },
  },
  "blueScreen": {
    label: "Blue Screen",
    "target": { label: "Target", options: { "dark": "Dark", "bright": "Bright" } },
    "threshold": { label: "Threshold" },
    "text": { label: "Message", options: { "classic": "Classic", "off": "Off" } },
  },
  "noiseMask": {
    label: "Noise Mask",
    "target": { label: "Target", options: { "bright": "Bright", "dark": "Dark" } },
    "threshold": { label: "Threshold" },
    "amount": { label: "Amount" },
    "grain": { label: "Grain" },
  },
  "glowBloom": {
    label: "Glow / Bloom",
    "intensity": { label: "Intensity" },
    "radius": { label: "Radius" },
    "threshold": { label: "Threshold" },
  },
};
