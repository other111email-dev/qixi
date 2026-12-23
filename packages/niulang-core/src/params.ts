/**
 * A part's parameters, configurations and material (Niulang D0164, D0165): "wall = 2 mm", "boss_d = wall * 3",
 * named sets of values for size variants, and what it is made of (for its mass, D0166). Portable (Zhinü D0019).
 *
 * Stored per item in `<cell>/views/3d/parameters.json` as one node of kind "parameters" (id
 * `params-<item>`), like FreeCAD keeps a spreadsheet of aliases in the document (Spreadsheet::Sheet, its cells'
 * aliases used in expressions) and a property's expression beside it (App::PropertyExpressionEngine): a feature's
 * value written as an expression keeps the expression in the feature's `exprs` and its number where it always was,
 * so everything that reads numbers reads the same number (features.ts v5).
 *
 * Bump PARAMS_SCHEMA_VERSION with a migration for any change (Zhinü D0013). 2 (batch 43 n4, Niulang 0246):
 * `generalTolerance`; only an addition, so v1 reads as v2 unchanged.
 */
import { z } from "zod";
import { Provenance } from "./format.ts";
import { asKind, evaluate, ExprError, namesIn, parseExpr, type Quantity, quantityWords, UNITS, type ValueKind } from "./expr.ts";

export const PARAMS_SCHEMA_VERSION = 2;

export const Parameter = z.object({
  /** Letters, digits, `_`; starts with a letter or `_`; not a unit word ("m", "in") or a constant (pi, e). */
  name: z.string(),
  /** An expression: "2 mm", "wall * 3". */
  expr: z.string(),
  note: z.string().optional(),
});
export type Parameter = z.infer<typeof Parameter>;

/** A named set of values (Niulang D0165): each a parameter's expression while this configuration is active. */
export const Configuration = z.object({
  name: z.string(),
  values: z.record(z.string(), z.string()).default({}),
  note: z.string().optional(),
});
export type Configuration = z.infer<typeof Configuration>;

export const ParamTable = z.object({
  id: z.string(),
  kind: z.literal("parameters"),
  schemaVersion: z.literal(PARAMS_SCHEMA_VERSION),
  item: z.string(),
  parameters: z.array(Parameter).default([]),
  configurations: z.array(Configuration).default([]),
  /** The active configuration's name; absent: the parameters' own values. */
  active: z.string().optional(),
  /** A MATERIALS key, or "custom" with `density`. */
  material: z.string().optional(),
  /** g/cm³, for "custom" (or to override a known material's). */
  density: z.number().positive().optional(),
  /** "#rrggbb" the part is shown and exported in (Niulang D0212, additive: no schema bump); absent: its material's usual colour. */
  colour: z.string().optional(),
  /** v2 (Niulang 0246): the tolerance of every size without its own, printed on the part's drawings ("ISO 2768-m"); absent: none is stated. */
  generalTolerance: z.string().optional(),
  about: z.array(z.record(z.string(), z.unknown())).default([]),
  provenance: Provenance.optional(),
});
export type ParamTable = z.infer<typeof ParamTable>;

export const paramTableId = (item: string) => `params-${item}`;

export function parseParamTable(raw: unknown): ParamTable {
  const v = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (v === 1) return ParamTable.parse({ ...(raw as object), schemaVersion: PARAMS_SCHEMA_VERSION });
  if (v !== PARAMS_SCHEMA_VERSION) throw new Error(`parameters schemaVersion ${String(v)} isn't known here (this build reads 1 to ${PARAMS_SCHEMA_VERSION})`);
  return ParamTable.parse(raw);
}

export function emptyTable(item: string): ParamTable {
  return ParamTable.parse({ id: paramTableId(item), kind: "parameters", schemaVersion: PARAMS_SCHEMA_VERSION, item, about: [{ subject: `cell:${item}` }] });
}

/**
 * Densities, g/cm³. From FreeCAD 1.1.4's material cards (share/Mod/Material/Resources/Materials/Standard/…FCMat,
 * `Density`), where FreeCAD has the material; the rest (marked) are typical datasheet values, FITTED.
 */
export const MATERIALS: Record<string, { density: number; words: string; source: string }> = {
  pla: { density: 1.24, words: "PLA", source: "FreeCAD PLA-Generic.FCMat" },
  abs: { density: 1.06, words: "ABS", source: "FreeCAD ABS-Generic.FCMat" },
  petg: { density: 1.27, words: "PETG", source: "typical (FITTED: FreeCAD has no PETG card)" },
  pet: { density: 1.38, words: "PET", source: "FreeCAD PET-Generic.FCMat" },
  pa6: { density: 1.15, words: "nylon (PA6)", source: "FreeCAD PA6-Generic.FCMat" },
  pc: { density: 1.2, words: "polycarbonate", source: "FreeCAD PC-Molded.FCMat" },
  pmma: { density: 1.17, words: "acrylic (PMMA)", source: "FreeCAD PMMA-Generic.FCMat" },
  pom: { density: 1.41, words: "acetal (POM)", source: "FreeCAD POM-Copolymer-Generic.FCMat" },
  pp: { density: 0.916, words: "polypropylene", source: "FreeCAD PP-Generic.FCMat" },
  ptfe: { density: 2.07, words: "PTFE", source: "FreeCAD PTFE-Generic.FCMat" },
  peek: { density: 1.34, words: "PEEK", source: "FreeCAD PEEK-Generic.FCMat" },
  tpu: { density: 1.21, words: "TPU", source: "typical (FITTED: FreeCAD has no TPU card)" },
  aluminium: { density: 2.7, words: "aluminium (6061)", source: "FreeCAD Aluminum-6061-T6.FCMat" },
  "aluminium-7075": { density: 2.81, words: "aluminium 7075", source: "FreeCAD Aluminum-7075-T6.FCMat" },
  steel: { density: 7.9, words: "steel", source: "FreeCAD Steel-Generic.FCMat" },
  stainless: { density: 8.0, words: "stainless steel (304)", source: "typical (FITTED: FreeCAD's standard cards have no stainless)" },
  brass: { density: 8.5, words: "brass", source: "typical (FITTED: FreeCAD has no brass card)" },
  copper: { density: 8.96, words: "copper", source: "FreeCAD Copper-Generic.FCMat" },
  titanium: { density: 4.43, words: "titanium (Ti-6Al-4V)", source: "FreeCAD Ti-6Al-4V.FCMat" },
  wood: { density: 0.7, words: "wood", source: "FreeCAD Wood-Generic.FCMat" },
  glass: { density: 2.52, words: "glass", source: "FreeCAD Glass-Generic.FCMat" },
  fr4: { density: 1.85, words: "FR-4", source: "typical (FITTED)" },
};

/** The material's key, from a key or its words ("PLA", "aluminium", "Aluminum", "stainless steel"). */
export function materialKey(s: string): string | undefined {
  const k = s.trim().toLowerCase().replace(/aluminum/g, "aluminium");
  if (MATERIALS[k]) return k;
  return Object.entries(MATERIALS).find(([, m]) => m.words.toLowerCase() === k || m.words.toLowerCase().startsWith(`${k} `))?.[0];
}

/** g/cm³ of a table's material, and its words; undefined when none is set. */
export function densityOf(t: Pick<ParamTable, "material" | "density">): { density: number; words: string; source: string } | undefined {
  if (t.density !== undefined) return { density: t.density, words: t.material && MATERIALS[t.material] ? MATERIALS[t.material]!.words : t.material ?? "custom", source: "set on the part" };
  return t.material ? MATERIALS[t.material] : undefined;
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Why a name can't be a parameter's, or undefined when it can. */
export function badName(name: string): string | undefined {
  if (!NAME.test(name)) return `"${name}" can't be a parameter name: use letters, digits and _, starting with a letter`;
  if (UNITS[name]) return `"${name}" is a unit, so it can't be a parameter name`;
  if (name === "pi" || name === "e") return `"${name}" is a constant, so it can't be a parameter name`;
  return undefined;
}

export interface Resolved {
  /** Every parameter that evaluated. */
  values: Map<string, Quantity>;
  /** Parameter name → why it has no value (in words). */
  errors: Map<string, string>;
  /** The expression each parameter used (the active configuration's, or its own). */
  exprs: Map<string, string>;
  /** Parameters in the order they were worked out (each after what it uses). */
  order: string[];
}

/** The expression a parameter has now: the active configuration's value, or its own. */
export function activeExpr(t: Pick<ParamTable, "parameters" | "configurations" | "active">, name: string): string | undefined {
  const c = t.active ? t.configurations.find((x) => x.name === t.active) : undefined;
  return c?.values[name] ?? t.parameters.find((p) => p.name === name)?.expr;
}

/**
 * Work out every parameter (FreeCAD recomputes a document's objects in dependency order, App::Document::recompute;
 * a cycle is refused there with "Dependency cycle detected"; here it is that parameter's error, in words).
 */
export function resolveParams(t: Pick<ParamTable, "parameters" | "configurations" | "active">): Resolved {
  const values = new Map<string, Quantity>();
  const errors = new Map<string, string>();
  const exprs = new Map<string, string>();
  const order: string[] = [];
  const names = new Set(t.parameters.map((p) => p.name));
  const state = new Map<string, "busy" | "done">();
  const visit = (name: string, path: string[]): void => {
    if (state.get(name) === "done") return;
    if (state.get(name) === "busy") {
      const cyc = [...path.slice(path.indexOf(name)), name];
      throw new ExprError(`${cyc.join(" uses ")}: a parameter can't depend on itself`);
    }
    state.set(name, "busy");
    const src = activeExpr(t, name) ?? "";
    exprs.set(name, src);
    try {
      const tree = parseExpr(src);
      for (const n of namesIn(tree)) {
        if (!names.has(n)) throw new ExprError(`"${n}" isn't a parameter of this part`);
        try { visit(n, [...path, name]); } catch (e) { state.set(name, "done"); throw e; }
        if (errors.has(n)) throw new ExprError(`it uses ${n}, which has no value (${errors.get(n)})`);
      }
      values.set(name, evaluate(src, values));
    } catch (e) {
      errors.set(name, e instanceof Error ? e.message : String(e));
    }
    state.set(name, "done");
    order.push(name);
  };
  for (const p of t.parameters) {
    try { visit(p.name, []); } catch (e) { errors.set(p.name, e instanceof Error ? e.message : String(e)); state.set(p.name, "done"); }
  }
  return { values, errors, exprs, order };
}

/** One line per parameter for agents and the card: "wall = 2 mm", "boss_d = wall * 3 → 6 mm". */
export function paramsText(t: ParamTable, r: Resolved = resolveParams(t)): string {
  const head = `Parameters of ${t.item}${t.active ? ` (configuration "${t.active}")` : ""}${t.configurations.length ? `; configurations: ${t.configurations.map((c) => c.name).join(", ")}` : ""}${t.material ? `; material ${densityOf(t)?.words ?? t.material} (${densityOf(t)?.density ?? "?"} g/cm³)` : ""}:`;
  if (!t.parameters.length) return `${head} none yet.`;
  const lines = t.parameters.map((p) => {
    const src = r.exprs.get(p.name) ?? p.expr;
    const v = r.values.get(p.name);
    const shown = v ? quantityWords(v) : undefined;
    const plain = shown && src.replace(/\s+/g, "") === shown.replace(/\s+/g, "");
    return `  ${p.name} = ${src}${v ? (plain ? "" : ` → ${shown}`) : ` ✗ ${r.errors.get(p.name)}`}${src !== p.expr ? ` (own value ${p.expr})` : ""}${p.note ? `  (${p.note})` : ""}`;
  });
  return [head, ...lines].join("\n");
}

/**
 * What kind of value each bindable feature field is (a key path into the feature: "length", "counterbore.diameter",
 * "helix.pitch", "params.distance"). Everything numeric a feature has: lengths in mm, angles in degrees, counts.
 */
export function fieldKind(path: string): ValueKind {
  const last = path.split(".").pop()!;
  if (/^(angle|taper)\d?$/.test(last) || last === "twist") return "angle";
  if (last === "occurrences" || last === "factor" || last === "endScale" || last === "squareStart" || last === "squareEnd") return "number";
  return "length";
}

/** Fields a feature can bind to an expression (its own numbers); anything else is refused, in words. */
const BINDABLE = new Set(["length", "length2", "radius", "size", "size2", "angle", "angle2", "thickness", "occurrences", "depth", "diameter", "counterbore.diameter", "counterbore.depth", "countersink.diameter", "countersink.angle", "helix.pitch", "helix.height", "helix.radius", "params.distance", "params.angle", "params.factor", "taper", "taper2", "twist", "endScale", "squareStart", "squareEnd", "extend"]);
/** Fields that look bindable but hold words for some kinds: a hole's `size` is "M3", not a number. */
const WORDS: Record<string, readonly string[]> = { hole: ["size"] };
export const isBindable = (path: string, kind?: string) => BINDABLE.has(path) && !(kind && WORDS[kind]?.includes(path));

const getPath = (o: Record<string, unknown>, path: string): unknown => path.split(".").reduce<unknown>((x, k) => (x && typeof x === "object" ? (x as Record<string, unknown>)[k] : undefined), o);
function setPath(o: Record<string, unknown>, path: string, v: unknown): Record<string, unknown> {
  const [k, ...rest] = path.split(".");
  if (!rest.length) return { ...o, [k!]: v };
  const inner = (o[k!] && typeof o[k!] === "object" ? o[k!] : {}) as Record<string, unknown>;
  return { ...o, [k!]: setPath(inner, rest.join("."), v) };
}

/**
 * A feature with its expressions worked out (`exprs`: field path → expression): the numbers set from the
 * parameters' values, and the errors in words. Fields whose expression fails keep the number they had (FreeCAD
 * keeps a property's last value when its expression fails, and marks the object in error).
 */
export function applyExprs<T extends Record<string, unknown>>(feature: T, values: ReadonlyMap<string, Quantity>): { feature: T; errors: string[]; changed: string[] } {
  const exprs = (feature.exprs ?? {}) as Record<string, string>;
  let out: Record<string, unknown> = feature;
  const errors: string[] = [];
  const changed: string[] = [];
  for (const [path, src] of Object.entries(exprs)) {
    try {
      let v = asKind(evaluate(src, values), fieldKind(path), path);
      if (path === "occurrences") v = Math.round(v);
      if (getPath(out, path) !== v) { out = setPath(out, path, v); changed.push(path); }
    } catch (e) {
      errors.push(`${path} = ${src}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { feature: out as T, errors, changed };
}

/** Split a feature edit's values: plain numbers stay numbers; strings on numeric fields are expressions (bound). */
export function splitEdit(set: Record<string, unknown>, kind?: string, prefix = ""): { numbers: Record<string, unknown>; exprs: Record<string, string> } {
  const numbers: Record<string, unknown> = {};
  const exprs: Record<string, string> = {};
  for (const [k, v] of Object.entries(set)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string" && isBindable(path, kind)) exprs[path] = v;
    else if (v && typeof v === "object" && !Array.isArray(v) && ["counterbore", "countersink", "helix", "params"].includes(k) && !prefix) {
      const inner = splitEdit(v as Record<string, unknown>, kind, k);
      Object.assign(exprs, inner.exprs);
      numbers[k] = inner.numbers;
    } else numbers[k] = v;
  }
  return { numbers, exprs };
}

/** "length = wall * 3 → 6 mm" for each bound field. */
export function exprWords(exprs: Record<string, string> | undefined, f: Record<string, unknown>): string {
  return Object.entries(exprs ?? {}).map(([p, e]) => `${p} = ${e} (${String(getPath(f, p))})`).join(", ");
}
