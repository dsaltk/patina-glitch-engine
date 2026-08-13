/* What a layer is, and what it gets to work with.
 *
 * The original buildSVG was one 1,057-line function that accumulated four
 * strings by +=. That worked, but it made the render order implicit, hid which
 * layer owned which filter id, and left no seam for the Solidity port to mirror
 * piece by piece. Splitting it into layers with a declared order gives all
 * three, and makes adding an effect a matter of writing one module and adding
 * it to the registry — the "minimal and heavily extendable" part of the brief.
 */
/** The `<use>` reference every layer paints with.
 *
 *  The source image is embedded ONCE in <defs> and referenced from there.
 *  Embedding it per instance grew the SVG to tens of megabytes with several
 *  effects enabled, which froze GIF baking because the string was re-parsed
 *  per frame. */
export const SRC = "#srcImg";
/** Mirror's reflected slab, defined once and referenced twice: it paints, and
 *  it is also part of `#srcT`, because it replaces a piece of the picture
 *  rather than sitting over it. */
export const MIRROR_PIC = "#mirPic";
/** The reflection without the treatment chain, for the lite #srcT gate. Same
 *  clip, same transforms, laneLook instead of layerLook — emitted alongside
 *  #mirPic so the gate keeps Mirror's geometry when the full look is too
 *  expensive to instantiate per reference. */
export const MIRROR_PIC_LITE = "#mirPicL";
/** Block Corrupt's and Data Mosh's painted bodies, defined once and referenced
 *  twice — where they paint, and inside `#srcT`.
 *
 *  They ADD to the picture rather than replacing a slab of it, which is why
 *  they were originally kept out of the gate. But a layer that redraws the
 *  frame from the gate — ASCII masks the image through its glyphs — then paints
 *  over them from a source that never had them, and they vanish exactly where
 *  the glyphs land. Being in the gate is what makes them read as part of the
 *  picture instead of something ASCII eats.
 *
 *  The cost is real and is why this is a decision rather than an obvious fix:
 *  `#srcT` is referenced once per image-gated overlay — six times in a heavy
 *  Extreme composition — so anything added here is rendered that many times. */
export const BLOCK_PIC = "#bcPic";
export const MOSH_PIC = "#dmPic";
/** Halftone's screened patches as painted, so a layer that DERIVES light from
 *  the picture — Edge Glow, Liquid Glow — can see the dots instead of the
 *  plain image underneath them. Painting after Halftone only decides where a
 *  glow LANDS; what it traces comes from whatever it samples, and sampling
 *  `#srcT` meant both glows outlined the picture and screened that over the
 *  dots rather than responding to them. */
export const HALFTONE_PIC = "#htPic";
/** Frequency Mod's body. It REPLACES the frame rather than adding to it, so a
 *  layer that redraws the picture has to see it or it paints the original back
 *  over a replacement that was meant to be total. */
export const FREQ_PIC = "#fmPic";
/** The picture as displayed, INCLUDING the order-2 overlays that paint on it.
 *
 *  Two gates exist because two different questions are being asked, and only
 *  one of them is expensive:
 *
 *    `#srcT`  — geometry. What shape is the picture, so a mask lands on it?
 *               Noise Mask, Blue Screen, Edge Glow and Glow / Bloom all want
 *               this and nothing more. Six references in a heavy composition.
 *    `#srcTF` — substance. What is actually on screen, so a layer that
 *               REDRAWS the frame reproduces it rather than erasing it? Only
 *               ASCII's painted field and Pixelate's mosaic want this.
 *
 *  Keeping them separate is the whole cost argument. Folding Block Corrupt,
 *  Data Mosh and Frequency Mod into `#srcT` gave the right picture and made an
 *  Extreme frame 2.3x dearer, because every one of those six references then
 *  rendered all three bodies. Here they are rendered twice, where they are
 *  actually looked at. */
export const SRC_FULL = "#srcTF";
/** Halftone's screened patches, as a mask that is white everywhere EXCEPT
 *  over them. A layer that redraws its region honours this so the screen is
 *  not erased where the two overlap — Halftone inks in place and leaves the
 *  gaps, so it composites happily under most things, but a redraw replaces
 *  the pixels outright. Defined only when Halftone is on. */
export const HALFTONE_KEEPOUT = "#htKeep";
/** Frequency Mod's palette, as 0-255 components.
 *
 *  Shared rather than duplicated because Pixelate tints itself to whatever
 *  Frequency Mod picked — a mosaic in the picture's own colours sitting on a
 *  frame Frequency Mod has rebuilt in cyan reads as two unrelated effects. The
 *  hex strings used to live inside the layer; two copies of a palette is how
 *  they drift.
 *
 *  `image` is the no-tint case: Frequency Mod keeps the picture's own colours,
 *  so a redraw over it has nothing to match and stays untinted. */
export const FREQ_TINT = {
    cyan: [0, 229, 255],
    white: [255, 255, 255],
    green: [57, 255, 136],
    blue: [58, 107, 255],
    image: null,
};
/** Token the CRT layer leaves behind, substituted once every layer has run.
 *  CRT re-renders the image through the phosphor mask rather than filtering
 *  what is beneath it, so anything painted after it stays crisp and anything
 *  painted before is covered — being part of that render is the only way in. */
export const CRT_SLOT = "<!--crtSlot-->";
/** Backdrop the artwork is composited over. The on-chain PNGs are flattened
 *  onto this same colour, so alpha never has to survive the round trip. */
export const BACKDROP = "#0a0a0f";
/* Placeholders a `baseFilter` fragment uses to name the picture coming in and
 * going out. Substituted by build.ts, which can only assign real names after
 * it knows which layers contributed — byteBend, for one, emits nothing when its
 * direction is "none", and reserving it a slot would leave a dangling
 * reference. */
export const CHAIN_IN = "__chainIn__";
export const CHAIN_OUT = "__chainOut__";
//# sourceMappingURL=context.js.map