/** A number as the SVG writes it, with `d` decimals. */
export declare const asWritten: (v: number, d?: number) => number;
/** Where a repeating animation is in its cycle at time t, 0..1, or null
 *  before it begins — when SMIL shows the attribute's base value. */
export declare function cycle(t: number, dur: number, begin?: number): number | null;
/** calcMode="linear" over `values`. */
export declare function linear(p: number, values: readonly number[], keyTimes?: readonly number[]): number;
/** calcMode="discrete": each value holds for its own interval. */
export declare function discrete<T>(p: number, values: readonly T[], keyTimes?: readonly number[]): T;
/** keySplines easing for one segment: the cubic Bezier (0,0) (x1,y1) (x2,y2)
 *  (1,1), solved for x = p. */
export declare function spline(p: number, x1: number, y1: number, x2: number, y2: number): number;
//# sourceMappingURL=smil.d.ts.map