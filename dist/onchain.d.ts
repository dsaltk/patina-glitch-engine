import { severityFor } from "./core/severity.js";
import { generateForToken } from "./core/generate.js";
import type { Effects } from "./core/generate.js";
export { severityFor, generateForToken };
export type { Effects };
/**
 * The whole on-chain contract in one call: what does token `seed` look like
 * after `transfers` changes of hands?
 */
export declare function render(seed: number, transfers: number): Effects;
//# sourceMappingURL=onchain.d.ts.map