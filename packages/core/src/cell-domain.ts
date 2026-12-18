/**
 * A cell's domain (library format v2, D0347 point 3, D0368): whether a set of input values is a point
 * of it. Each parameter is checked by its type (range, choice, table), the table parameters together
 * must be one row, and the constraints across parameters must hold.
 *
 * Constraints are small expressions over parameter values: numbers read as values ("0.22u", "10k",
 * parseValue in debug-sim.ts), parameter names, + - * / and brackets, comparisons (< <= > >= == !=),
 * `and` / `or` / `not` (or && || !). Names that aren't parameters, or values that don't read as numbers,
 * make the constraint unknown: it's reported, not failed. A parameter can also be compared as text with a
 * quoted value, `material == "steel"`, `class != "12.9"`, or a list, `material in ("A2", "A4")` (batch 18 item
 * 14, Zhinü D0382: the fasteners' material and strength class; case and spaces don't matter, numbers compare
 * as values). A series: `value in E24` (E3 … E192, v3, Zhinü D0386).
 *
 * Portable (D0019).
 */
import { parseValue } from "./debug-sim.ts";
import { inSeries, isESeries } from "./cell-family.ts";
import { type CellParameter, type CellTable, type LibraryCell, parameterType } from "./library.ts";

const same = (a: string, b: string) => {
  const x = parseValue(a), y = parseValue(b);
  if (x !== undefined && y !== undefined) return Math.abs(x - y) <= 1e-9 * Math.max(Math.abs(x), Math.abs(y));
  return a.trim().toLowerCase() === b.trim().toLowerCase();
};

/** Why a value isn't in one parameter's own domain; undefined = it is. */
export function parameterProblem(name: string, def: CellParameter, value: string, table?: CellTable): string | undefined {
  if (def.fixed && def.default !== undefined && !same(def.default, value)) return `${name} is ${def.default}, not ${value}`;
  if (def.choices && !def.choices.some((c) => same(c, value))) return `${name} must be one of ${def.choices.join(", ")}`;
  if (parameterType(def) === "range") {
    const v = parseValue(value);
    if (v === undefined) return `${name} must be a value${def.unit ? ` in ${def.unit}` : ""} (not ${value})`;
    const lo = def.min !== undefined ? parseValue(def.min) : undefined, hi = def.max !== undefined ? parseValue(def.max) : undefined;
    if (lo !== undefined && v < lo * (1 - 1e-9)) return `${name} must be at least ${def.min} (not ${value})`;
    if (hi !== undefined && v > hi * (1 + 1e-9)) return `${name} must be at most ${def.max} (not ${value})`;
    if (def.series && !inSeries(v, def.series)) return `${name} ${value} isn't an ${def.series} value`;
  }
  if (parameterType(def) === "table") {
    const col = (table?.rows ?? []).map((r) => r.values[name]).filter((x): x is string => x !== undefined);
    if (!col.some((c) => same(c, value))) return `${name} ${value} isn't in the table (${[...new Set(col)].slice(0, 8).join(", ") || "no rows"})`;
  }
  return undefined;
}

// ---------- Constraint expressions ----------

type Tok = { t: "num"; v: number; raw: string } | { t: "id"; v: string } | { t: "op"; v: string } | { t: "str"; v: string };

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (/\s/.test(ch)) { i++; continue; }
    const q = /^("([^"]*)"|'([^']*)')/.exec(src.slice(i));
    if (q) { out.push({ t: "str", v: q[2] ?? q[3] ?? "" }); i += q[0].length; continue; }
    const op = /^(<=|>=|==|!=|&&|\|\||[-+*/()<>!,])/.exec(src.slice(i));
    if (op) { out.push({ t: "op", v: op[1]! }); i += op[1]!.length; continue; }
    const num = /^(\d+\.?\d*|\.\d+)(e[-+]?\d+)?[a-zA-Zµ]*/.exec(src.slice(i));
    if (num) {
      const v = parseValue(num[0]);
      if (v === undefined) throw new Error(`can't read ${num[0]}`);
      out.push({ t: "num", v, raw: num[0] }); i += num[0].length; continue;
    }
    const id = /^[A-Za-z_][\w.]*/.exec(src.slice(i));
    if (id) {
      const w = id[0];
      out.push(w === "and" ? { t: "op", v: "&&" } : w === "or" ? { t: "op", v: "||" } : w === "not" ? { t: "op", v: "!" } : w === "in" ? { t: "op", v: "in" } : { t: "id", v: w });
      i += w.length; continue;
    }
    throw new Error(`unexpected "${ch}"`);
  }
  return out;
}

class Unknown extends Error {}

/** Evaluate a constraint: true / false, or undefined when it can't be read with these values (with why). */
export function evalConstraint(expr: string, values: Record<string, string>, opts: { /** Take `x in E24` as true (finding a range's bounds, cell-choices.ts). */ anySeries?: boolean } = {}): { ok: boolean | undefined; why?: string } {
  let toks: Tok[];
  try {
    toks = lex(expr);
  } catch (e) {
    return { ok: undefined, why: `can't read "${expr}": ${(e as Error).message}` };
  }
  let i = 0;
  const peek = () => toks[i];
  const take = (v?: string) => {
    const t = toks[i];
    if (!t || (v !== undefined && !(t.t === "op" && t.v === v))) throw new Error(`expected ${v ?? "more"} in "${expr}"`);
    i++;
    return t;
  };
  const isOp = (v: string) => peek()?.t === "op" && peek()!.v === v;
  const primary = (): number => {
    const t = take();
    if (t.t === "num") return t.v;
    if (t.t === "str") throw new Unknown(`"${t.v}" is text: compare it with a parameter (name == "${t.v}")`);
    if (t.t === "id") {
      const raw = values[t.v];
      if (raw === undefined) throw new Unknown(`${t.v} has no value`);
      const v = parseValue(raw);
      if (v === undefined) throw new Unknown(`${t.v} = ${raw} isn't a number`);
      return v;
    }
    if (t.v === "(") { const v = or(); take(")"); return v; }
    if (t.v === "-") return -primary();
    if (t.v === "!") return primary() ? 0 : 1;
    throw new Error(`unexpected ${t.v} in "${expr}"`);
  };
  const mul = (): number => {
    let v = primary();
    while (isOp("*") || isOp("/")) v = take().v === "*" ? v * primary() : v / primary();
    return v;
  };
  const add = (): number => {
    let v = mul();
    while (isOp("+") || isOp("-")) v = take().v === "+" ? v + mul() : v - mul();
    return v;
  };
  const eps = (a: number, b: number) => 1e-9 * Math.max(Math.abs(a), Math.abs(b), 1e-30);
  /** `name == "text"`, `name != "text"`, `name in ("a", "b")`: the parameter's value as text. */
  const textCmp = (): number | undefined => {
    const t0 = toks[i], t1 = toks[i + 1], t2 = toks[i + 2];
    if (t0?.t !== "id" || t1?.t !== "op") return undefined;
    const isList = t1.v === "in";
    if (!isList && !((t1.v === "==" || t1.v === "!=") && t2?.t === "str")) return undefined;
    // `value in E24`: a preferred-number series (v3, D0386).
    if (isList && t2?.t === "id" && isESeries(t2.v)) {
      i += 3;
      const raw = values[t0.v];
      if (raw === undefined) throw new Unknown(`${t0.v} has no value`);
      return opts.anySeries || inSeries(raw, t2.v) ? 1 : 0;
    }
    i += 2;
    const raw = values[t0.v];
    let list: string[];
    if (isList) {
      take("(");
      list = [];
      for (;;) {
        const t = take();
        if (t.t === "str") list.push(t.v);
        else if (t.t === "num") list.push(t.raw);
        else throw new Error(`expected a value in the list in "${expr}"`);
        if (isOp(",")) { take(); continue; }
        take(")");
        break;
      }
    } else list = [(take() as { v: string }).v];
    if (raw === undefined) throw new Unknown(`${t0.v} has no value`);
    const hit = list.some((x) => same(x, raw));
    return (t1.v === "!=" ? !hit : hit) ? 1 : 0;
  };
  const cmp = (): number => {
    const text = textCmp();
    if (text !== undefined) return text;
    const a = add();
    const t = peek();
    if (t?.t === "op" && ["<", "<=", ">", ">=", "==", "!="].includes(t.v)) {
      i++;
      const b = add(), e = eps(a, b);
      const r = t.v === "<" ? a < b - e : t.v === "<=" ? a <= b + e : t.v === ">" ? a > b + e : t.v === ">=" ? a >= b - e : t.v === "==" ? Math.abs(a - b) <= e : Math.abs(a - b) > e;
      return r ? 1 : 0;
    }
    return a;
  };
  const and = (): number => {
    let v = cmp();
    while (isOp("&&")) { take(); const w = cmp(); v = v && w ? 1 : 0; }
    return v;
  };
  const or = (): number => {
    let v = and();
    while (isOp("||")) { take(); const w = and(); v = v || w ? 1 : 0; }
    return v;
  };
  try {
    const v = or();
    if (i < toks.length) return { ok: undefined, why: `can't read "${expr}": unexpected ${toks[i]!.v}` };
    return { ok: v !== 0 };
  } catch (e) {
    return { ok: undefined, why: e instanceof Unknown ? `${expr}: ${e.message}` : (e as Error).message };
  }
}

export interface DomainCheck {
  /** The values are a point of the domain (nothing failed; unknown constraints don't fail it). */
  ok: boolean;
  problems: string[];
  /** Constraints that couldn't be evaluated with these values. */
  unknown: string[];
  /** The table row these values pick, when the table parameters are all given and one row matches. */
  row?: number;
}

/**
 * Whether input values are a point of the cell's domain (D0368). `values` are the parameters as they'd be
 * placed (given ones over defaults); parameters without a value aren't checked. `eachParameter: false`
 * checks only across parameters (the table row and the constraints), for callers that checked each one.
 */
export function checkDomain(cell: Pick<LibraryCell, "parameters" | "constraints" | "table">, values: Record<string, string>, opts: { eachParameter?: boolean } = {}): DomainCheck {
  const problems: string[] = [], unknown: string[] = [];
  if (opts.eachParameter !== false) for (const [k, def] of Object.entries(cell.parameters)) {
    const v = values[k];
    if (v === undefined) continue;
    const p = parameterProblem(k, def, v, cell.table);
    if (p) problems.push(p);
  }
  let row: number | undefined;
  const tableParams = Object.entries(cell.parameters).filter(([, d]) => parameterType(d) === "table").map(([k]) => k).filter((k) => values[k] !== undefined);
  if (cell.table && tableParams.length) {
    const hits = cell.table.rows.map((r, i) => [r, i] as const).filter(([r]) => tableParams.every((k) => r.values[k] !== undefined && same(r.values[k]!, values[k]!)));
    if (!hits.length && !problems.length) problems.push(`no table row has ${tableParams.map((k) => `${k} ${values[k]}`).join(", ")}`);
    if (hits.length === 1) row = hits[0]![1];
  }
  for (const c of cell.constraints ?? []) {
    const r = evalConstraint(c.expr, values);
    if (r.ok === false) problems.push(c.message ?? `${c.expr} doesn't hold`);
    else if (r.ok === undefined) unknown.push(r.why ?? c.expr);
  }
  return { ok: !problems.length, problems, unknown, ...(row !== undefined ? { row } : {}) };
}
