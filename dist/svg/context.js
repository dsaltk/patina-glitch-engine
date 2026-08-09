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