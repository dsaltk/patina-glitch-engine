import type { Layer } from "../context.js";
export declare const LAYERS: readonly Layer[];
/** Effects intentionally implemented in build.ts rather than as layers. */
export declare const BUILTIN: readonly ["colorChannel", "rgbShift"];
/**
 * Every schema effect must be renderable, or a preset can switch on something
 * that silently paints nothing — the kind of gap that only shows up as a token
 * looking wrong months later. Checked at module load so it fails at import,
 * and covered by a test.
 */
export declare function missingLayers(): string[];
/** Layers registered for an effect that no longer exists in the schema. */
export declare function orphanLayers(): string[];
//# sourceMappingURL=index.d.ts.map