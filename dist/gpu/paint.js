/* What a GPU layer is.
 *
 * The SVG has `Layer`, which emits markup; the GPU renderer has `Paint`,
 * which draws. One paint per effect key that has a layer in svg/layers, in
 * the same compositing order — the scene takes the order from activeLayers()
 * rather than keeping its own.
 */
export {};
//# sourceMappingURL=paint.js.map