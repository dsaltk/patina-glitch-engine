import { type BlendMode } from "../ops.js";
import type { Paint, Scene } from "../paint.js";
/** A layer that never changes: built once per size, then composited every
 *  frame it is not part of the cached prefix. */
export declare function staticLayer(key: string, opts: {
    inner: boolean;
    mode?: BlendMode;
    opacity?: (s: Scene) => number;
    body?: boolean;
}, build: (s: Scene) => GPUTexture): Paint;
export declare const rgb255: (c: readonly [number, number, number]) => [number, number, number];
/** "#rgb" or "#rrggbb" as 0-1 RGB. */
export declare const hexRGB: (h: string) => [number, number, number];
//# sourceMappingURL=common.d.ts.map