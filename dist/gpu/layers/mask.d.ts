import type { PaintFactory } from "../paint.js";
import type { Engine } from "../engine.js";
/** Eight seeds' grain baked into two textures: the 0.34/0.33/0.33 alpha
 *  weights (Noise Mask) or the saturate-0 grey (Map Collage). */
export declare function bakeGrain8(e: Engine, slots: readonly number[], freq: number, octaves: number, grey: boolean): [GPUTexture, GPUTexture];
export declare const pickGrain = "\nfn grainAt(a: texture_2d<f32>, b: texture_2d<f32>, pos: vec4f, which: vec2f) -> f32 {\n  let p = vec2i(pos.xy);\n  let v = select(textureLoad(a, p, 0), textureLoad(b, p, 0), which.x > 0.5);\n  return v[i32(which.y)];\n}";
export declare const MASK: Record<string, PaintFactory>;
//# sourceMappingURL=mask.d.ts.map