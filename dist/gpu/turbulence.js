/* feTurbulence's lattice and gradient tables, from the SVG 1.1 reference code.
 *
 * Every grain, every wobble and every wisp in the SVG comes out of
 * feTurbulence, and its noise is not "some Perlin noise": it is one specific
 * table built from one specific LCG, so a seed means a particular field. The
 * GPU renderer has to draw the same field or the grain sits in different
 * places from the canonical image. This builds the tables exactly as the spec
 * (and Skia, which follows it) does; engine.ts's `turb` walks them.
 *
 * Layout per seed: 514 lattice entries, then 4 channels x 514 gradients x 2.
 */
const B = 0x100;
const RAND_M = 2147483647;
const RAND_A = 16807;
const RAND_Q = 127773;
const RAND_R = 2836;
/** Floats per seed block, padded to a multiple of 4. */
export const TURB_FLOATS = 4628;
export function turbulenceTable(seed) {
    let s = Math.trunc(seed);
    if (s <= 0)
        s = -(s % (RAND_M - 1)) + 1;
    if (s > RAND_M - 1)
        s = RAND_M - 1;
    const random = () => {
        let r = RAND_A * (s % RAND_Q) - RAND_R * Math.floor(s / RAND_Q);
        if (r <= 0)
            r += RAND_M;
        s = r;
        return r;
    };
    const lattice = new Array(B + B + 2).fill(0);
    const grad = [0, 1, 2, 3].map(() => Array.from({ length: B + B + 2 }, () => [0, 0]));
    let i = 0;
    for (let k = 0; k < 4; k++) {
        for (i = 0; i < B; i++) {
            lattice[i] = i;
            const g = grad[k][i];
            for (let j = 0; j < 2; j++)
                g[j] = ((random() % (B + B)) - B) / B;
            const n = Math.sqrt(g[0] * g[0] + g[1] * g[1]);
            /* A zero gradient divides to NaN in the reference code; Skia's
               normalize leaves it at zero, which is what a renderer shows. */
            if (n > 0) {
                g[0] = g[0] / n;
                g[1] = g[1] / n;
            }
        }
    }
    while (--i) {
        const k = lattice[i];
        const j = random() % B;
        lattice[i] = lattice[j];
        lattice[j] = k;
    }
    for (i = 0; i < B + 2; i++) {
        lattice[B + i] = lattice[i];
        for (let k = 0; k < 4; k++) {
            grad[k][B + i][0] = grad[k][i][0];
            grad[k][B + i][1] = grad[k][i][1];
        }
    }
    const out = new Float32Array(TURB_FLOATS);
    for (let n = 0; n < B + B + 2; n++)
        out[n] = lattice[n];
    for (let k = 0; k < 4; k++) {
        for (let n = 0; n < B + B + 2; n++) {
            out[514 + (k * 514 + n) * 2] = grad[k][n][0];
            out[514 + (k * 514 + n) * 2 + 1] = grad[k][n][1];
        }
    }
    return out;
}
/** Collects the seeds a composition uses and hands out their table slots. */
export class NoiseBank {
    constructor() {
        this.seeds = [];
    }
    slot(seed) {
        let i = this.seeds.indexOf(seed);
        if (i < 0) {
            i = this.seeds.length;
            this.seeds.push(seed);
        }
        return i;
    }
    tables() {
        const out = new Float32Array(Math.max(1, this.seeds.length) * TURB_FLOATS);
        this.seeds.forEach((s, i) => out.set(turbulenceTable(s), i * TURB_FLOATS));
        return out;
    }
}
//# sourceMappingURL=turbulence.js.map