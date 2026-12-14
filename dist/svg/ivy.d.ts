import { type IvyProto } from "./ivyProto.js";
/** `proto` switches on the Moments prototypes (ivyProto.ts); absent, the
 *  ivy is exactly what it was. */
export interface IvyState {
    readonly seed: number;
    readonly days: number;
    readonly sleep?: number;
    readonly proto?: IvyProto;
}
interface Leaf {
    blade: string;
    veins: string;
    stalk: string;
    base: number;
    half: number;
    tip: number;
}
/** The drawings, for the leaf sheet script. */
export declare const IVY_LEAVES: readonly Leaf[];
export declare function ivyMarkup(b: IvyState, w: number, h: number, image?: string, imageAttr?: string): string;
export {};
//# sourceMappingURL=ivy.d.ts.map