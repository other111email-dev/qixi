/**
 * The Simulation window's own small helpers (batch 31 f12, D0504). The setup, the run shape, the Results table and the
 * paths are Q0016's (`@zhinu/core` sim-setup.ts); here is only what the window adds on top: the text a person types in a
 * cell ("> 100k", "10p to 47p, 3 steps") read into the setup's shape and written back, and a Results cell's points.
 * Plain code, no AI (D0009).
 */
import { formatSi, spiceValueOk, type ResultLine, type SetupOp, type SetupParameter, type SetupSpec, type SimSetup } from "@zhinu/core";

/** The setup lists a row can be patched in; an output's key is "<test>/<name>". */
export type PatchList = "test" | "variable" | "parameter" | "corner" | "output";

export type RunMode = "single" | "sweeps" | "montecarlo";
export const RUN_MODES: { mode: RunMode; label: string; hint: string }[] = [
  { mode: "single", label: "Single run", hint: "Each ticked test once, at the variables' values: no sweeps, no corners" },
  { mode: "sweeps", label: "Sweeps and corners", hint: "Every ticked parameter value in every ticked corner: one point each, its own job and folder" },
  { mode: "montecarlo", label: "Monte Carlo", hint: "Random samples of the models' spreads (not built yet: needs statistical models)" },
];

/** A test as the Data View lists it: the setup's row joined with its test file's analysis line. */
export interface TestRow { name: string; enabled: boolean; engine: string; /** "tran 1u 5m", as ngspice writes it (no dot). */ analysis: string; /** The test file, for opening it. */ path?: string; /** The file's text, for rewriting its analysis line. */ text?: string }

// ---------- Values ----------

/**
 * One value as a person types it, made into one SPICE value for the setup (Q0016 takes only `10k`, `4.7u`, `1Meg`,
 * `{2*VDD}`): spaces and a unit symbol go ("1 MΩ" → "1Meg", "85 °C" → "85", "4.7 kohm" → "4.7k"; SPICE's M is milli, so
 * mega before a unit becomes Meg). Throws with the reason, for the field, on a list or anything else.
 */
export function valueFromText(text: string): string {
  let t = text.trim();
  if (!t) throw new Error("Write a value (10k, 4.7u, 1Meg, or a {expression})");
  if (t.startsWith("{")) {
    if (spiceValueOk(t)) return t;
    throw new Error(`"${text}" isn't an expression this can run: {names, numbers and + - * / ( )}`);
  }
  if (/[,;]/.test(t)) throw new Error(`"${text}" is a list: one value here (a list of values is a Parameter)`);
  t = t.replace(/\s+/g, "").replace(/°C$|℃$/i, "");
  const unit = t.match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(meg|[fpnuµmkKMGT])?(ohms?|Ω|F|H|Hz|V|A|s)$/i);
  if (unit) {
    const [, num, scale = "", u] = unit;
    // "1 MΩ", "2 MHz": mega (SPICE's M alone is milli); "5 mA", "3 mV": milli.
    const sc = scale === "M" && u !== "" ? "Meg" : scale.toLowerCase() === "meg" ? "Meg" : scale === "K" ? "k" : scale;
    t = `${num}${sc}`;
  }
  if (!spiceValueOk(t)) throw new Error(`"${text}" isn't one value: write a number with an optional scale (10k, 4.7u, 1Meg) or a {expression}`);
  return t;
}

// ---------- Specs ----------

const NUM = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?([a-zµ]+)?$/i;
/**
 * "> 100k", "< 1", "19.5 to 20.5", "range 19.5 20.5", ">= 1M" → the setup's spec ({ min, max } as written); "" → none.
 * Throws with the reason on text that isn't a spec.
 */
export function specFromText(text: string): SetupSpec | undefined {
  const t = text.trim().replace(/≥/g, ">=").replace(/≤/g, "<=");
  if (!t) return undefined;
  const one = t.match(/^(>=?|<=?|min|max)\s*(.+)$/i);
  const v = (x: string) => (NUM.test(x) ? x : valueFromText(x));
  if (one) return /^(>|min)/i.test(one[1]!) ? { min: v(one[2]!) } : { max: v(one[2]!) };
  const range = t.match(/^(?:range\s+)?(.+?)(?:\s+to\s+|\s*\.\.\s*|\s*…\s*)(.+)$/i) ?? t.match(/^(?:range\s+)?(\S+)\s+(\S+)$/i);
  if (range) return { min: v(range[1]!), max: v(range[2]!) };
  throw new Error(`"${text}" isn't a spec: write > 100k, < 1, or 19.5 to 20.5`);
}

/** The spec as typed back ("> 100k", "19.5 to 20.5"). */
export function specText(s: SetupSpec | undefined): string {
  if (!s) return "";
  if (s.min !== undefined && s.max !== undefined) return `${s.min} to ${s.max}`;
  if (s.min !== undefined) return `> ${s.min}`;
  if (s.max !== undefined) return `< ${s.max}`;
  return "";
}

// ---------- Parameters ----------

/** A parameter's values as typed: "10k, 100k, 1M" or "10p to 47p, 3 steps" (steps + 1 values, Q0016), "1 to 1M, 6 steps log". */
export function parameterText(p: Pick<SetupParameter, "values" | "range">): string {
  if (p.values?.length) return p.values.join(", ");
  if (p.range) return `${p.range.from} to ${p.range.to}, ${p.range.steps} step${p.range.steps === 1 ? "" : "s"}${p.range.scale === "log" ? " log" : ""}`;
  return "";
}

/** The text back into the setup's shape: a list or a range. Throws with the reason when it's neither. */
export function parameterFromText(text: string): Pick<SetupParameter, "values"> | { range: { from: string; to: string; steps: number; scale: "lin" | "log" } } {
  const t = text.trim();
  const r = t.match(/^(.+?)\s+to\s+(.+?)\s*(?:,\s*(\d+)\s*steps?)?\s*(log|lin)?$/i);
  if (r) return { range: { from: valueFromText(r[1]!), to: valueFromText(r[2]!), steps: r[3] ? Number(r[3]) : 10, scale: r[4]?.toLowerCase() === "log" ? "log" : "lin" } };
  // Each item of a list its own value (Q0016: never "10k, 100k" as one).
  const values = t.split(/[,;]/).map((s) => s.trim()).filter(Boolean).map(valueFromText);
  if (!values.length) throw new Error("Write values (10k, 100k, 1Meg) or a range (10p to 47p, 3 steps)");
  return { values };
}

// ---------- Results ----------

/** A Results cell's column: its corner, or "" when the run had none ("Nominal" in the header). */
export const columnName = (corner: string) => corner || "Nominal";

/** The points of a Results cell (an output in one corner), worst first as the table judged them, for "click to see the points". */
export function cellPoints(lines: readonly ResultLine[], key: string, corner: string, worst?: number): { point: number; dir: string; values: Record<string, string>; value: number | null; pass: boolean | undefined; error?: string }[] {
  const pts = lines.filter((l) => (l.corner ?? "") === corner && l.outputs[key]).map((l) => {
    const o = l.outputs[key]!;
    return { point: l.point, dir: l.dir, values: l.values, value: typeof o.value === "number" && Number.isFinite(o.value) ? o.value : null, pass: o.pass, ...(o.error ? { error: o.error } : {}) };
  });
  return pts.sort((a, b) => (a.point === worst ? -1 : b.point === worst ? 1 : a.pass === false && b.pass !== false ? -1 : b.pass === false && a.pass !== false ? 1 : a.point - b.point));
}

/** A value for a table cell: "19.92", "142 k", "2.1 M" (the unit is in the row's spec). */
export function cellValue(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e4 || a < 1e-2)) return formatSi(v, "", 3).trim();
  return String(Number(v.toPrecision(4)));
}

/** A point in words for the Results footer: "RL = 1M, C3 = 10p, Hot". */
export function pointWords(p: Pick<ResultLine, "values" | "corner">, show?: readonly string[]): string {
  const vals = Object.entries(p.values).filter(([k]) => !show || show.includes(k));
  return [...vals.map(([k, v]) => `${k} = ${v}`), ...(p.corner ? [p.corner] : [])].join(", ");
}

/** The analysis line of a test file's form ("tran 1u 5m"): the dot-command's text without the dot. */
export const analysisLine = (directive: string | undefined) => (directive ?? "").trim().replace(/^\./, "");

/** A test file's analysis line as the Data View shows it ("tran 1u 5m"), from its text and form's line number. */
export function testAnalysis(text: string | undefined, line: number | undefined): string {
  if (text === undefined || line === undefined) return "";
  return analysisLine(text.replace(/\r/g, "").split("\n")[line]);
}

/**
 * The test file's text with its analysis line set to what the person typed ("ac dec 20 1 10Meg" → ".ac dec 20 1 10Meg"),
 * every other line kept; a file with no analysis line gets it after the circuit's include (or the title).
 */
export function withAnalysis(text: string, line: number | undefined, typed: string): string {
  const t = typed.trim().replace(/^\./, "");
  if (!/^(op|tran|ac|dc|noise|tf|disto|pz|sens|sp)\b/i.test(t)) throw new Error(`"${typed}" isn't an analysis: op, tran 1u 5m, ac dec 20 1 10Meg, dc V1 0 5 0.1, noise V(OUT) V1 dec 10 1 1Meg`);
  const lines = text.replace(/\r/g, "").split("\n");
  if (line !== undefined && line < lines.length) lines[line] = `.${t}`;
  else {
    const inc = lines.findIndex((l) => /^\s*\.include\b/i.test(l));
    lines.splice(Math.max(inc, 0) + 1, 0, `.${t}`);
  }
  return lines.join("\n");
}

/** A row's change: fields to set, or a function of the row as it is in the latest setup (for nested fields like a corner's `vars`). */
export type RowChange = Record<string, unknown> | ((row: Record<string, unknown>) => Record<string, unknown>);

const rowsOf = (s: SimSetup, list: PatchList): { name: string; test?: string }[] => ({ test: s.tests, variable: s.variables, parameter: s.parameters, corner: s.corners, output: s.outputs })[list];
const keyOf = (list: PatchList, r: { name: string; test?: string }) => (list === "output" ? `${r.test}/${r.name}` : r.name);

/** One row's fields changed (and some dropped), on the given setup: the `<list>.set` operation, or none if the row is gone. */
export function patchOps(s: SimSetup, list: PatchList, key: string, change: RowChange, unset: readonly string[] = []): SetupOp[] | undefined {
  const row = rowsOf(s, list).find((r) => keyOf(list, r) === key) as Record<string, unknown> | undefined;
  if (!row) return undefined;
  const next: Record<string, unknown> = { ...row, ...(typeof change === "function" ? change(row) : change) };
  for (const k of unset) delete next[k];
  return [{ op: `${list}.set`, [list]: next } as unknown as SetupOp];
}

/**
 * A corner or an output renamed, on the given setup: remove and set again under the new name, the corner kept in its
 * place. None if the row is gone or the name is taken.
 */
export function renameOps(s: SimSetup, list: "corner" | "output", key: string, to: string): SetupOp[] | undefined {
  const rows = rowsOf(s, list);
  const i = rows.findIndex((r) => keyOf(list, r) === key);
  if (i < 0 || !to) return undefined;
  const row = rows[i]!;
  if (list === "corner") {
    if (s.corners.some((c) => c.name === to)) throw new Error(`There is a corner ${to} already`);
    return [{ op: "corner.remove", name: row.name }, { op: "corner.set", corner: { ...s.corners[i]!, name: to } }, { op: "move", list: "corners", from: rows.length - 1, to: i }];
  }
  const o = s.outputs[i]!;
  if (s.outputs.some((x) => x.test === o.test && x.name === to)) throw new Error(`There is an output ${to} for ${o.test} already`);
  return [{ op: "output.remove", test: o.test, name: o.name }, { op: "output.set", output: { ...o, name: to } }, { op: "move", list: "outputs", from: rows.length - 1, to: i }];
}
