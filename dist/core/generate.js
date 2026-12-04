/* The preset solver — ported from patina-glitch-tool/src/app/page.tsx:907-1074.
 *
 * One call is one press of "Randomize" at a severity. It used to be the whole
 * artwork — every transfer re-rolled a token through it. A token now decays
 * progressively (progress.ts) and only its Slight starting set comes from
 * here; the tool's Randomize and the contract (until it is brought across)
 * still use it directly, and the Solidity port must agree with it exactly.
 *
 * The only change from the original is that every `Math.random()` became a draw
 * from a seeded Rng. THE ORDER AND COUNT OF THOSE DRAWS IS THE SPECIFICATION.
 * A draw that happens in one implementation and not the other desynchronises
 * everything after it, so the stages below preserve some behaviour that looks
 * accidental:
 *
 *   - Stage 1 draws for all 29 effects even where the chance is 0.
 *   - Stage 5c can return without drawing at three different points.
 *   - Stage 6 draws only for params that actually have a range or option list.
 *
 * The three PRIORITY sorts in the original are gone: PRIORITY is static, so
 * codegen resolves the orderings and Solidity never sorts.
 */
import { EFFECTS, EFFECT_KEYS, effect } from "./schema.js";
import * as T from "./tables.js";
import { appliesAt } from "./severity.js";
import { generateProgressive } from "./progress.js";
/** The top level: past the last band. */
const EXTREME = T.SEVERITY_BANDS.length;
/** Effects with an Old / New `look`, set to Old at Extreme (step 10). CRT
 *  Static is the only one left: VHS Tracking, Byte Bend, Map Collage and
 *  Liquid Flow lost their Old looks, and the slider with them, on 27 Nov. */
const OLD_AT_EXTREME = ["crtStatic"];
import { mulberry32, transferSeed, rr, index, pick, roll, roundHalfUp, } from "./rng.js";
/** All effects off, every parameter at its schema default. */
export function initEffects() {
    const eff = {};
    for (const def of EFFECTS) {
        const params = {};
        for (const p of def.params)
            params[p.key] = p.value;
        eff[def.key] = { enabled: false, params };
    }
    return eff;
}
/** Hold a rolled value inside the slider's own limits. */
const clampP = (v, p) => Math.min(p.max ?? v, Math.max(p.min ?? v, v));
const enabledKeys = (eff) => EFFECT_KEYS.filter((k) => eff[k].enabled);
const enabledBreakers = (eff) => T.BREAKS_SHAPE.filter((k) => eff[k]?.enabled);
/**
 * Build a preset for one severity level from a seeded generator.
 *
 * Passing the Rng in rather than a seed lets callers verify draw counts and
 * lets the differential harness feed a recorded stream.
 */
export function generateLevel(level, rng) {
    const eff = initEffects();
    // 1 — every effect rolls independently against its per-level chance.
    //     The draw is taken even when the chance is 0, which keeps the stream
    //     aligned regardless of how the workbook is tuned.
    for (const def of EFFECTS) {
        if (roll(rng, T.CHANCE[def.key]?.[level] ?? 0))
            eff[def.key].enabled = true;
    }
    // 2 — a blocked pair that both rolled on loses its lower-priority half.
    //     Order matters: a pair whose member an earlier pair already disabled is
    //     skipped, so this list is emitted in a fixed order by codegen.
    for (const [a, b, code] of T.CONFLICTS) {
        if (!eff[a]?.enabled || !eff[b]?.enabled)
            continue;
        if (!appliesAt(code, level))
            continue;
        const loser = (T.PRIORITY[a] ?? 99) <= (T.PRIORITY[b] ?? 99) ? b : a;
        eff[loser].enabled = false;
    }
    // 3 — a solo effect takes the whole preset for itself.
    const solo = T.SOLO_ORDER.find((k) => eff[k]?.enabled && appliesAt(T.SOLO[k] ?? "", level));
    if (solo)
        for (const k of EFFECT_KEYS)
            if (k !== solo)
                eff[k].enabled = false;
    // 4 — an effect with a companion list clears out anything not on it.
    for (const i of T.COMPANION_ORDER) {
        const rule = T.COMPANIONS[i];
        if (!appliesAt(rule.levels, level) || !eff[rule.key]?.enabled)
            continue;
        for (const o of EFFECT_KEYS) {
            if (o !== rule.key && eff[o].enabled && !rule.allow.includes(o))
                eff[o].enabled = false;
        }
    }
    // 5a — cap the shape-breakers first. A level can carry plenty of effects and
    //      still read as the original picture, as long as only a few of them are
    //      tearing the subject apart.
    const shapeCap = T.SHAPE_CAP[level] ?? 0;
    if (shapeCap > 0) {
        const breakers = enabledBreakers(eff);
        while (breakers.length > shapeCap) {
            eff[breakers.splice(index(rng, breakers.length), 1)[0]].enabled = false;
        }
    }
    // 5b — trim to the level's ceiling, dropping extras at random so the mix
    //      stays proportional rather than favouring whatever sorts first.
    const cap = T.CAP[level] ?? 0;
    if (cap > 0) {
        const on = enabledKeys(eff);
        while (on.length > cap) {
            eff[on.splice(index(rng, on.length), 1)[0]].enabled = false;
        }
    }
    // 5c — a level with a minimum always shows at least that many breakers. The
    //      stand-in must break no rule: nothing it conflicts with is on, every
    //      active companion list admits it, and it brings no list of its own
    //      (that would clear the frame it just joined). If the total cap is full,
    //      a non-breaker steps aside for it.
    const addBreaker = () => {
        if (shapeCap > 0 && enabledBreakers(eff).length >= shapeCap)
            return false;
        const gatekeepers = T.COMPANIONS.filter((c) => appliesAt(c.levels, level));
        const active = gatekeepers.filter((c) => eff[c.key]?.enabled);
        const candidates = T.BREAKS_SHAPE.filter((k) => !eff[k]?.enabled &&
            (T.CHANCE[k]?.[level] ?? 0) > 0 &&
            !gatekeepers.some((c) => c.key === k) &&
            active.every((c) => c.allow.includes(k)) &&
            !T.CONFLICTS.some(([a, b, code]) => appliesAt(code, level) &&
                ((a === k && eff[b]?.enabled) || (b === k && eff[a]?.enabled))));
        if (!candidates.length)
            return false;
        if (cap > 0 && enabledKeys(eff).length >= cap) {
            const spare = enabledKeys(eff).filter((k) => !T.BREAKS_SHAPE.includes(k));
            if (!spare.length)
                return false;
            eff[spare[index(rng, spare.length)]].enabled = false;
        }
        eff[candidates[index(rng, candidates.length)]].enabled = true;
        return true;
    };
    const shapeMin = T.SHAPE_MIN[level] ?? 0;
    while (shapeMin > 0 && enabledBreakers(eff).length < shapeMin) {
        if (!addBreaker())
            break;
    }
    // 5d — some effects must not be the only thing tearing the picture up.
    //      Melt / Drip on its own at Hard reads as a soft smear, so it asks for
    //      one more breaker to play against.
    for (const [key, levels] of Object.entries(T.WANTS_COMPANY)) {
        if (!appliesAt(levels, level) || !eff[key]?.enabled)
            continue;
        if (T.BREAKS_SHAPE.some((k) => k !== key && eff[k]?.enabled))
            continue;
        addBreaker();
    }
    // 5e — and the reverse: an effect that rebuilds the whole composition wants
    //      the damage to itself. Runs after 5d so it also clears a companion that
    //      step just brought in. Two at once resolve by priority.
    for (const key of T.ONLY_BREAKER_ORDER) {
        if (!appliesAt(T.ONLY_BREAKER[key] ?? "", level) || !eff[key].enabled)
            continue;
        for (const k of T.BREAKS_SHAPE)
            if (k !== key && eff[k]?.enabled)
                eff[k].enabled = false;
    }
    // 6 — roll a value for every parameter the workbook gives a range for; the
    //     rest keep their defaults, and take no draw.
    for (const def of EFFECTS) {
        if (!eff[def.key].enabled)
            continue;
        for (const p of def.params) {
            if (p.type === "select") {
                const allowed = T.OPTIONS[def.key]?.[p.key]?.[level];
                if (allowed?.length)
                    eff[def.key].params[p.key] = pick(rng, allowed);
            }
            else {
                const r = T.RANGES[def.key]?.[p.key]?.[level];
                if (r)
                    eff[def.key].params[p.key] = clampP(rr(rng, r[0], r[1]), p);
            }
        }
    }
    /* Pull an effect down its ranges: each value keeps its floor and climbs only
       `intensity` percent of the way up, so the effect still reads as itself,
       just quieter. Seeds are left alone — they pick a pattern, not a level.
  
       The original was Math.round(floor + (v - floor) * intensity / 100). Since
       floor is always an integer here, that is the same as scaling first and
       rounding once, which is what roundHalfUp does without floats. Rounding
       direction matters: colorChannel's ranges are negative, and JS rounds -2.5
       to -2, not -3. */
    const damp = (key, intensity) => {
        for (const p of effect(key).params) {
            if (p.type !== "range" || p.key === "seed")
                continue;
            const floor = T.RANGES[key]?.[p.key]?.[level]?.[0] ?? p.min ?? 0;
            const v = eff[key].params[p.key];
            eff[key].params[p.key] = clampP(roundHalfUp(floor * 100 + (v - floor) * intensity, 100), p);
        }
    };
    // 7 — a soft pair that landed together pulls both effects down its range, so
    //     they read as one texture instead of two loud ones fighting.
    for (const { a, b, levels, intensity } of T.SOFT_PAIRS) {
        if (!appliesAt(levels, level) || !eff[a]?.enabled || !eff[b]?.enabled)
            continue;
        if (intensity >= 100)
            continue;
        damp(a, intensity);
        damp(b, intensity);
    }
    // 8 — a level carrying its full quota of shape-breakers turns them all down,
    //     so three of them read as heavy glitching rather than the next level up.
    const dampPct = T.SHAPE_DAMP[level] ?? 0;
    if (dampPct > 0 && dampPct < 100 && shapeCap > 0) {
        const loud = enabledBreakers(eff);
        if (loud.length >= shapeCap)
            for (const k of loud)
                damp(k, dampPct);
    }
    // 9 — pairs that work together but need one side to give way. With a min the
    //     parameter is re-rolled inside the window so it still varies rather than
    //     pinning to the ceiling; without one it is only clamped down.
    for (const { a, b, levels, key, param, min, max } of T.PAIR_CAPS) {
        if (!appliesAt(levels, level) || !eff[a]?.enabled || !eff[b]?.enabled)
            continue;
        const v = eff[key]?.params[param];
        if (typeof v !== "number")
            continue;
        const p = effect(key).params.find((q) => q.key === param);
        if (min !== undefined) {
            const rolled = rr(rng, min, max);
            eff[key].params[param] = p ? clampP(rolled, p) : rolled;
        }
        else if (v > max) {
            eff[key].params[param] = max;
        }
    }
    // Channel Shift ranges are magnitudes — each offset picks its own direction.
    if (eff.rgbShift.enabled) {
        for (const k of ["redX", "redY", "blueX", "blueY"]) {
            eff.rgbShift.params[k] = eff.rgbShift.params[k] * (index(rng, 2) ? 1 : -1);
        }
    }
    // 10 — Extreme wears CRT Static's Old look. The New look (25 Nov) is the
    //      piece through Hard; at Extreme it reads tamer than the frame should,
    //      and the artist wants the old tube back there. The other four
    //      reworked effects have only their New looks now. Set, not rolled:
    //      no draw, so no token's other values move, and on or off alike, so
    //      switching CRT on in the tool shows it Old.
    if (level === EXTREME)
        for (const k of OLD_AT_EXTREME)
            eff[k].params.look = 0;
    return eff;
}
/**
 * The token's appearance, derived entirely from what the contract stores.
 *
 * A token now decays progressively (see progress.ts): it keeps its effects,
 * each transfer pushes them a little further, and new ones join only when the
 * count crosses into a new band. Nothing else is needed to reproduce a token:
 * no history, no off-chain state, no stored parameters.
 *
 * `level` is accepted for the callers that already pass severityFor(transfers)
 * and is otherwise unused: the band follows from the count.
 *
 * NOT YET MIRRORED. patina-contracts still renders a token the old way, one
 * generateLevel re-roll per transfer — rerollForToken below — so the chain
 * and this function disagree until the contracts are brought across.
 */
export function generateForToken(seed, transfers, level) {
    void level;
    return generateProgressive(seed, transfers);
}
/** The previous model: every transfer re-rolls the whole composition inside
 *  its band. What the contract still does. */
export function rerollForToken(seed, transfers, level) {
    return generateLevel(level, mulberry32(transferSeed(seed, transfers)));
}
//# sourceMappingURL=generate.js.map