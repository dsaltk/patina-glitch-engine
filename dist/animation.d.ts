import { severityFor } from "./core/severity.js";
import { generateForToken } from "./core/generate.js";
import type { Effects } from "./core/generate.js";
import { buildSVG } from "./svg/build.js";
export { severityFor, generateForToken, buildSVG };
export type { Effects };
/** The SVG for a token, exactly as onchain.ts renders it. */
export declare function render(seed: number, transfers: number, image: string, width: number, height: number): string;
export declare function effectsFor(seed: number, transfers: number): Effects;
export interface MountOptions {
    readonly seed: number;
    readonly transfers: number;
    /** The artwork as a data: URI, as the contract hands it to render(). */
    readonly image: string;
    readonly width: number;
    readonly height: number;
    /** Skip the GPU and show the SVG. */
    readonly svgOnly?: boolean;
}
/** Which renderer ended up drawing. */
export type Mounted = {
    readonly via: "gpu" | "svg";
    destroy(): void;
};
/**
 * Show a token in `el`, filling it at the artwork's aspect ratio.
 *
 * Resolves once the final renderer is in place. Never rejects: anything that
 * goes wrong on the GPU path leaves the SVG showing.
 */
export declare function mount(el: HTMLElement, o: MountOptions): Promise<Mounted>;
//# sourceMappingURL=animation.d.ts.map