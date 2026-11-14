import { severityFor } from "./core/severity.js";
import { generateForToken } from "./core/generate.js";
import type { Effects } from "./core/generate.js";
import { buildSVG } from "./svg/build.js";
import { type BloomState } from "./svg/bloom.js";
export { severityFor, generateForToken, buildSVG };
export type { Effects };
/** The SVG for a token, exactly as onchain.ts renders it. */
export declare function render(seed: number, transfers: number, image: string, width: number, height: number, bloom?: BloomState): string;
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
    /** The garden, when the owner has switched Bloom on. */
    readonly bloom?: BloomState | undefined;
}
/**
 * Everything bloom lays over a GPU-drawn frame, as elements to put on top of
 * the canvas inside a positioned box the canvas fills.
 *
 * The garden itself is not drawn on the GPU: it is a few hundred small
 * vector shapes painted after everything else and outside every effect,
 * which the browser's own SVG renderer already does crisply at any size, so
 * it rides over the canvas as its own SVG.
 *
 * The dusk cannot ride inside that SVG: a saturation blend in it blends only
 * with the SVG's own content and never reaches the canvas. So it is two
 * plain boxes laid directly over the canvas, which a CSS blend DOES reach —
 * the same drain and darkness, at the same amounts, from the same
 * bloomDusk the SVG's rects come from. Nothing here decides anything.
 *
 * Exported so the authoring tool's GPU view shows exactly this, rather than
 * a second copy of it.
 */
export declare function bloomOverlay(b: BloomState, width: number, height: number, image: string): HTMLElement[];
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