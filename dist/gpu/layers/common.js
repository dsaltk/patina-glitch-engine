/* Shapes most paints take. */
import { composite } from "../ops.js";
/** A layer that never changes: built once per size, then composited every
 *  frame it is not part of the cached prefix. */
export function staticLayer(key, opts, build) {
    let tex = null;
    const get = (s) => (tex ?? (tex = build(s)));
    const paint = {
        key,
        animated: false,
        inner: opts.inner,
        prepare(s) { get(s); },
        draw(s, _t, base) {
            const out = s.e.take();
            composite(s.e, base, get(s), opts.mode ?? "over", opts.opacity?.(s) ?? 1, out);
            return out;
        },
        dispose() { tex?.destroy(); tex = null; },
    };
    if (opts.body)
        return { ...paint, body: get };
    return paint;
}
export const rgb255 = (c) => [c[0] / 255, c[1] / 255, c[2] / 255];
/** "#rgb" or "#rrggbb" as 0-1 RGB. */
export const hexRGB = (h) => {
    const full = h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h;
    return [1, 3, 5].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
};
//# sourceMappingURL=common.js.map