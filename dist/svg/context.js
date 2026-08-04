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
/** Token the CRT layer leaves behind, substituted once every layer has run.
 *  CRT re-renders the image through the phosphor mask rather than filtering
 *  what is beneath it, so anything painted after it stays crisp and anything
 *  painted before is covered — being part of that render is the only way in. */
export const CRT_SLOT = "<!--crtSlot-->";
/** Backdrop the artwork is composited over. The on-chain PNGs are flattened
 *  onto this same colour, so alpha never has to survive the round trip. */
export const BACKDROP = "#0a0a0f";
//# sourceMappingURL=context.js.map