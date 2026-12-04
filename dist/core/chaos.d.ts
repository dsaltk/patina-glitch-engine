import { type Effects } from "./generate.js";
import { type Rng } from "./rng.js";
export declare function generateChaos(rng: Rng): Effects;
/** Every effect Chaos touches must still exist in the schema. */
export declare function chaosCoverage(): {
    missing: string[];
    unused: string[];
};
//# sourceMappingURL=chaos.d.ts.map