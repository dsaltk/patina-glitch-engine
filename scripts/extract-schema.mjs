/* One-time migration: lift the EFFECTS array out of patina-glitch-tool's page.tsx.
 *
 * Retyping 200 lines of tuned numbers by hand is a transcription-error factory,
 * and the param ORDER inside each effect is part of the determinism spec —
 * generateLevel's step 6 walks def.params in order, so a reordering silently
 * changes every generated preset. This parses the literal instead.
 *
 * Emits src/core/schema.ts (engine data) and src/core/labels.ts (UI strings,
 * kept separate so the on-chain bundle can drop them).
 *
 * Run once. After that schema.ts is hand-maintained and codegen.mjs validates
 * it against the CSVs.
 */

import { readFile, writeFile } from "node:fs/promises";

const SRC = process.argv[2] ?? "../patina-glitch-tool/src/app/page.tsx";

const src = await readFile(SRC, "utf8");
const decl = "const EFFECTS: EffectDef[] = [";
const start = src.indexOf(decl);
if (start < 0) throw new Error("EFFECTS array not found in " + SRC);
/* Anchor on the trailing "[" of the declaration itself. Searching for the first
   "[" after `start` finds the one in the `EffectDef[]` type annotation and
   matches an empty array. */
const open = start + decl.length - 1;

/* Brace-match to the closing bracket rather than regex — the array contains
   nested arrays and objects, and `];` appears elsewhere in the file. */
let depth = 0, end = -1;
for (let i = open; i < src.length; i++) {
  const c = src[i];
  if (c === "[") depth++;
  else if (c === "]") { if (--depth === 0) { end = i + 1; break; } }
}
if (end < 0) throw new Error("unterminated EFFECTS array");

const literal = src.slice(open, end);
/* The literal is plain data — no identifiers, no calls. Strip the TS type
   annotations that appear inside it (there are none today) and evaluate. */
const EFFECTS = new Function(`return ${literal};`)();

console.log(`extracted ${EFFECTS.length} effects, ${EFFECTS.reduce((a, e) => a + e.params.length, 0)} params`);

const q = (s) => JSON.stringify(s);

/* ── schema.ts ── */
const schemaBody = EFFECTS.map((e) => {
  const params = e.params.map((p) => {
    const bits = [`key: ${q(p.key)}`, `type: ${q(p.type)}`];
    if (p.type === "range") {
      if (p.min !== undefined) bits.push(`min: ${p.min}`);
      if (p.max !== undefined) bits.push(`max: ${p.max}`);
      if (p.step !== undefined) bits.push(`step: ${p.step}`);
    }
    bits.push(`value: ${typeof p.value === "string" ? q(p.value) : p.value}`);
    if (p.type === "select") bits.push(`options: [${p.options.map((o) => q(o.value)).join(", ")}]`);
    return `      { ${bits.join(", ")} },`;
  }).join("\n");
  return `  { key: ${q(e.key)}, params: [\n${params}\n  ] },`;
}).join("\n");

const schema = `/* GENERATED ONCE by scripts/extract-schema.mjs from patina-glitch-tool/src/app/page.tsx.
 * Now hand-maintained. scripts/codegen.mjs validates it against presets/*.csv
 * on every run and fails if the two drift.
 *
 * ORDER IS THE SPEC. generateLevel walks EFFECTS in order and each effect's
 * params in order, consuming one PRNG draw per decision. Reordering anything
 * here changes every preset every token would ever render, and breaks
 * equivalence with the Solidity port. Append, never reorder.
 *
 * UI labels live in labels.ts so the on-chain bundle can drop them.
 */

export type ParamType = "range" | "select";

export interface ParamDef {
  readonly key: string;
  readonly type: ParamType;
  /** Slider bounds. Rolled values are clamped into these. */
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly value: number | string;
  /** Allowed values for a select. Presets narrow this further per level. */
  readonly options?: readonly string[];
}

export interface EffectDef {
  readonly key: string;
  readonly params: readonly ParamDef[];
}

export const EFFECTS: readonly EffectDef[] = [
${schemaBody}
];

/** Canonical iteration order. Solidity indexes effects by position in this array. */
export const EFFECT_KEYS: readonly string[] = EFFECTS.map((e) => e.key);

export const EFFECT_INDEX: Readonly<Record<string, number>> =
  Object.fromEntries(EFFECT_KEYS.map((k, i) => [k, i]));

export function effect(key: string): EffectDef {
  const e = EFFECTS[EFFECT_INDEX[key] ?? -1];
  if (!e) throw new Error(\`unknown effect: \${key}\`);
  return e;
}

export function param(effectKey: string, paramKey: string): ParamDef {
  const p = effect(effectKey).params.find((x) => x.key === paramKey);
  if (!p) throw new Error(\`unknown param: \${effectKey}.\${paramKey}\`);
  return p;
}
`;

/* ── labels.ts ── */
const labelBody = EFFECTS.map((e) => {
  const params = e.params.map((p) => {
    const opts = p.type === "select"
      ? `, options: { ${p.options.map((o) => `${JSON.stringify(o.value)}: ${q(o.label)}`).join(", ")} }`
      : "";
    return `    ${JSON.stringify(p.key)}: { label: ${q(p.label)}${opts} },`;
  }).join("\n");
  return `  ${JSON.stringify(e.key)}: {\n    label: ${q(e.label)},\n${params}\n  },`;
}).join("\n");

const labels = `/* GENERATED ONCE by scripts/extract-schema.mjs. Human-facing strings only.
 *
 * Split out of schema.ts so the on-chain bundle never carries them — labels are
 * roughly a third of the schema's bytes and the contract has no use for them.
 */

export interface ParamLabel {
  readonly label: string;
  readonly options?: Readonly<Record<string, string>>;
}

export interface EffectLabel {
  readonly label: string;
  readonly [param: string]: string | ParamLabel | undefined;
}

export const LABELS: Readonly<Record<string, EffectLabel>> = {
${labelBody}
};
`;

await writeFile("src/core/schema.ts", schema);
await writeFile("src/core/labels.ts", labels);
console.log("wrote src/core/schema.ts and src/core/labels.ts");
