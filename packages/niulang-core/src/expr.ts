/**
 * Expressions with units (Niulang D0164): "wall * 3", "boss_d / 2 + 0.2 mm", "30 deg", "max(wall; 1.5 mm)". What a
 * part's parameters and any feature value may be written as. Portable (Zhinü D0019), no dependency.
 *
 * FreeCAD 1.1.4 is the reference (rule 7). Read in src/App/Expression.cpp (not copied):
 *  - `OperatorExpression::priority`: comparisons 1, + − 3, * / % 4, ^ 5, unary − + and a unit after a number 6;
 *    a conditional `a ? b : c` below all of them (`ConditionalExpression`).
 *  - a number followed by a unit ("2 mm", "2mm") is the number times the unit (`OperatorExpression::calc`, UNIT
 *    evaluated as a multiply).
 *  - `FunctionExpression::evaluate`: sin / cos / tan take a unitless number as degrees, or an angle ("Unit must be
 *    either empty or an angle."); asin / acos / atan / atan2 answer in degrees; sinh, cosh, tanh, exp, log, log10
 *    need a unitless number ("Unit must be empty."); round / trunc / ceil / floor / abs keep the unit; sqrt / cbrt
 *    take the root of the unit; mod needs equal units or none ("Units must be equal or dimensionless."); pow's
 *    exponent can't have a unit ("Exponent is not allowed to have a unit.") and must be whole when the base has one.
 *  - function arguments are separated by `;` (FreeCAD's own separator; `,` is accepted here too).
 * Checked by running FreeCAD 1.1.4 headless (a spreadsheet's cells, expr.test.ts lists them): -2^2 = 4 (unary minus
 * first), 2^3^2 = 64 (left to right), "2 mm + 3" fails "Unit mismatch in plus operation", 1 m / 2 = 500 mm,
 * 1 deg + 1 rad = 58.2957… deg, pi and e are constants. The grammar file itself (ExpressionParser.y) wasn't
 * readable, so associativity is FITTED to those runs.
 *
 * Units here are the ones a mechanical part needs: lengths (mm is 1), angles (deg is 1), mass (g is 1). Feature
 * values are stored in mm and degrees (features.ts), so a value's number is its quantity in those units.
 */

/** Powers of length, angle, mass. */
export type Dim = readonly [number, number, number];
export interface Quantity { v: number; d: Dim }

const NONE: Dim = [0, 0, 0];
const LEN: Dim = [1, 0, 0];
const ANG: Dim = [0, 1, 0];
const MASS: Dim = [0, 0, 1];

/** Unit words → value in base units (mm, deg, g) and dimension. */
export const UNITS: Record<string, Quantity> = {
  mm: { v: 1, d: LEN }, cm: { v: 10, d: LEN }, m: { v: 1000, d: LEN }, um: { v: 1e-3, d: LEN }, "µm": { v: 1e-3, d: LEN }, nm: { v: 1e-6, d: LEN }, km: { v: 1e6, d: LEN },
  in: { v: 25.4, d: LEN }, "\"": { v: 25.4, d: LEN }, ft: { v: 304.8, d: LEN }, thou: { v: 0.0254, d: LEN }, mil: { v: 0.0254, d: LEN },
  deg: { v: 1, d: ANG }, "°": { v: 1, d: ANG }, rad: { v: 180 / Math.PI, d: ANG },
  g: { v: 1, d: MASS }, kg: { v: 1000, d: MASS },
};

/** What a value is: the kind a feature field takes (features.ts stores mm and degrees). */
export type ValueKind = "length" | "angle" | "number" | "mass";
export const KIND_DIM: Record<ValueKind, Dim> = { length: LEN, angle: ANG, number: NONE, mass: MASS };

export class ExprError extends Error {}

const sameDim = (a: Dim, b: Dim) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const isNone = (d: Dim) => sameDim(d, NONE);
const addDim = (a: Dim, b: Dim, k = 1): Dim => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
const scaleDim = (a: Dim, k: number): Dim => [a[0] * k, a[1] * k, a[2] * k];

/** "mm", "mm^2", "deg", "g/mm^3", "" for none. */
export function dimWords(d: Dim): string {
  const parts: string[] = [];
  const name = ["mm", "deg", "g"];
  d.forEach((p, i) => { if (p > 0) parts.push(p === 1 ? name[i]! : `${name[i]}^${p}`); });
  const den = d.map((p, i) => (p < 0 ? (p === -1 ? name[i]! : `${name[i]}^${-p}`) : "")).filter(Boolean);
  if (!parts.length && !den.length) return "";
  return `${parts.join("·") || "1"}${den.length ? `/${den.join("·")}` : ""}`;
}

/** "5 mm", "30 deg", "2" (rounded to 1e-9 so 0.1 + 0.2 reads 0.3). */
export function quantityWords(q: Quantity): string {
  const n = +q.v.toPrecision(12);
  const u = dimWords(q.d);
  return u ? `${n} ${u}` : `${n}`;
}

// ── lexer ──
type Tok = { t: "num"; v: number; at: number } | { t: "id"; v: string; at: number } | { t: "op"; v: string; at: number } | { t: "end"; at: number };

function lex(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i));
    if (num) {
      // "2e" followed by a letter isn't an exponent ("2em" doesn't exist, but "2 e" is 2 × e): the regex needs digits after e.
      out.push({ t: "num", v: Number(num[0]), at: i });
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_µ°][A-Za-z0-9_µ]*/.exec(s.slice(i));
    if (id) { out.push({ t: "id", v: id[0], at: i }); i += id[0].length; continue; }
    const two = s.slice(i, i + 2);
    if (["<=", ">=", "==", "!="].includes(two)) { out.push({ t: "op", v: two, at: i }); i += 2; continue; }
    if ("+-*/%^()<>?:;,\"".includes(c)) { out.push({ t: "op", v: c, at: i }); i++; continue; }
    throw new ExprError(`"${c}" isn't allowed in an expression (at ${i + 1})`);
  }
  out.push({ t: "end", at: s.length });
  return out;
}

// ── tree ──
export type Node =
  | { k: "num"; v: number }
  | { k: "name"; name: string }
  | { k: "unit"; of: Node; unit: string; pow?: number }
  | { k: "neg"; of: Node }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "if"; c: Node; a: Node; b: Node }
  | { k: "call"; fn: string; args: Node[] };

const BIN: Record<string, number> = { "<": 1, ">": 1, "<=": 1, ">=": 1, "==": 1, "!=": 1, "+": 3, "-": 3, "*": 4, "/": 4, "%": 4, "^": 5 };
const FUNCS = new Set(["abs", "acos", "asin", "atan", "atan2", "cbrt", "ceil", "cos", "cosh", "exp", "floor", "hypot", "log", "log10", "mod", "pow", "round", "sin", "sinh", "sqrt", "tan", "tanh", "trunc", "min", "max", "sum", "average"]);
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E };

/** Parse an expression; errors say where, in words. */
export function parseExpr(src: string): Node {
  const toks = lex(src);
  let p = 0;
  const peek = () => toks[p]!;
  const take = () => toks[p++]!;
  const isOp = (v: string) => { const t = peek(); return t.t === "op" && t.v === v; };
  const expect = (v: string) => { if (!isOp(v)) throw new ExprError(`expected "${v}" at ${peek().at + 1} in "${src}"`); p++; };

  function cond(): Node {
    const c = binary(1);
    if (isOp("?")) { p++; const a = cond(); expect(":"); const b = cond(); return { k: "if", c, a, b }; }
    return c;
  }
  // Left to right at every level, as FreeCAD runs it (2^3^2 = 64).
  function binary(min: number): Node {
    let a = unary();
    for (;;) {
      const t = peek();
      const pr = t.t === "op" ? BIN[t.v] : undefined;
      if (pr === undefined || pr < min) return a;
      p++;
      const b = binary(pr + 1);
      a = { k: "bin", op: (t as { v: string }).v, a, b };
    }
  }
  // Unary minus binds tighter than ^ (FreeCAD priority 6 over 5: -2^2 = 4).
  function unary(): Node {
    if (isOp("-")) { p++; return { k: "neg", of: unary() }; }
    if (isOp("+")) { p++; return unary(); }
    return postfix(atom());
  }
  function postfix(n: Node): Node {
    // A unit right after a number or a closing bracket: "2 mm", "(1 + 2) mm", "3\"".
    const t = peek();
    if (t.t === "id" && UNITS[t.v] && (n.k === "num" || n.k === "bin" || n.k === "call")) {
      p++;
      // A power right after a unit belongs to the unit: FreeCAD reads "2 mm ^ 2" as 2 mm² (checked in 1.1.4).
      const a = toks[p], b = toks[p + 1], c = toks[p + 2];
      if (a?.t === "op" && a.v === "^") {
        if (b?.t === "num") { p += 2; return { k: "unit", of: n, unit: t.v, pow: b.v }; }
        if (b?.t === "op" && b.v === "-" && c?.t === "num") { p += 3; return { k: "unit", of: n, unit: t.v, pow: -c.v }; }
      }
      return { k: "unit", of: n, unit: t.v };
    }
    if (t.t === "op" && t.v === "\"" && n.k === "num") { p++; return { k: "unit", of: n, unit: "\"" }; }
    return n;
  }
  function atom(): Node {
    const t = take();
    if (t.t === "num") return { k: "num", v: t.v };
    if (t.t === "op" && t.v === "(") { const n = cond(); expect(")"); return { k: "bin", op: "()", a: n, b: n }; }
    if (t.t === "id") {
      if (isOp("(")) {
        if (!FUNCS.has(t.v)) throw new ExprError(`unknown function "${t.v}" (functions: ${[...FUNCS].join(", ")})`);
        p++;
        const args: Node[] = [];
        if (!isOp(")")) for (;;) { args.push(cond()); if (isOp(";") || isOp(",")) { p++; continue; } break; }
        expect(")");
        return { k: "call", fn: t.v, args };
      }
      return { k: "name", name: t.v };
    }
    if (t.t === "end") throw new ExprError(`"${src}" ends too soon`);
    throw new ExprError(`unexpected "${(t as { v: string }).v}" at ${t.at + 1} in "${src}"`);
  }
  const n = cond();
  if (peek().t !== "end") throw new ExprError(`unexpected "${String((peek() as { v?: unknown }).v)}" at ${peek().at + 1} in "${src}"`);
  return n;
}

/** The parameter names an expression uses (not units, constants or functions). */
export function namesIn(n: Node, out: Set<string> = new Set()): Set<string> {
  switch (n.k) {
    case "name": if (!(n.name in CONSTS) && !UNITS[n.name]) out.add(n.name); break;
    case "unit": case "neg": namesIn(n.of, out); break;
    case "bin": namesIn(n.a, out); if (n.op !== "()") namesIn(n.b, out); break;
    case "if": namesIn(n.c, out); namesIn(n.a, out); namesIn(n.b, out); break;
    case "call": n.args.forEach((a) => namesIn(a, out)); break;
  }
  return out;
}

const q = (v: number, d: Dim = NONE): Quantity => ({ v, d });
const DEG = Math.PI / 180;

/** Evaluate a tree; `lookup` gives a name's value (throws for an unknown one). */
export function evalNode(n: Node, lookup: (name: string) => Quantity): Quantity {
  const ev = (x: Node) => evalNode(x, lookup);
  switch (n.k) {
    case "num": return q(n.v);
    case "name": {
      if (n.name in CONSTS) return q(CONSTS[n.name]!);
      if (UNITS[n.name]) return UNITS[n.name]!;
      return lookup(n.name);
    }
    case "unit": { const a = ev(n.of), u = UNITS[n.unit]!, k = n.pow ?? 1; return q(a.v * u.v ** k, addDim(a.d, scaleDim(u.d, k))); }
    case "neg": { const a = ev(n.of); return q(-a.v, a.d); }
    case "if": return ev(n.c).v !== 0 ? ev(n.a) : ev(n.b);
    case "bin": {
      if (n.op === "()") return ev(n.a);
      const a = ev(n.a), b = ev(n.b);
      switch (n.op) {
        case "+": case "-": case "<": case ">": case "<=": case ">=": case "==": case "!=": {
          // Words from Base::Quantity (FreeCAD 1.1.4 prints "Quantity::operator +(): Unit mismatch in plus operation").
          if (!sameDim(a.d, b.d)) throw new ExprError(`can't ${n.op === "+" ? "add" : n.op === "-" ? "subtract" : "compare"} ${quantityWords(a)} and ${quantityWords(b)}: the units don't match`);
          const r = n.op === "+" ? a.v + b.v : n.op === "-" ? a.v - b.v : n.op === "<" ? +(a.v < b.v) : n.op === ">" ? +(a.v > b.v) : n.op === "<=" ? +(a.v <= b.v) : n.op === ">=" ? +(a.v >= b.v) : n.op === "==" ? +(Math.abs(a.v - b.v) < 1e-12) : +(Math.abs(a.v - b.v) >= 1e-12);
          return n.op === "+" || n.op === "-" ? q(r, a.d) : q(r);
        }
        case "*": return q(a.v * b.v, addDim(a.d, b.d));
        case "/": if (b.v === 0) throw new ExprError("division by zero"); return q(a.v / b.v, addDim(a.d, b.d, -1));
        case "%": if (b.v === 0) throw new ExprError("division by zero"); return q(a.v % b.v, a.d);
        case "^": return pow(a, b);
      }
      throw new ExprError(`unknown operator ${n.op}`);
    }
    case "call": return call(n.fn, n.args.map(ev));
  }
}

function pow(a: Quantity, b: Quantity): Quantity {
  if (!isNone(b.d)) throw new ExprError("the exponent can't have a unit");
  if (!isNone(a.d) && !Number.isInteger(b.v)) throw new ExprError("the exponent must be a whole number when the base has a unit");
  return q(a.v ** b.v, scaleDim(a.d, b.v));
}

function call(fn: string, args: Quantity[]): Quantity {
  const one = () => { if (args.length !== 1) throw new ExprError(`${fn}() takes exactly one value`); return args[0]!; };
  const two = () => { if (args.length !== 2) throw new ExprError(`${fn}() takes two values`); return [args[0]!, args[1]!] as const; };
  const unitless = (x: Quantity) => { if (!isNone(x.d)) throw new ExprError(`${fn}() needs a number without a unit (got ${quantityWords(x)})`); return x.v; };
  const angle = (x: Quantity) => { if (!isNone(x.d) && !sameDim(x.d, ANG)) throw new ExprError(`${fn}() needs an angle or a plain number of degrees (got ${quantityWords(x)})`); return x.v * DEG; };
  const same = (xs: Quantity[]) => { if (!xs.length) throw new ExprError(`${fn}() needs at least one value`); if (xs.some((x) => !sameDim(x.d, xs[0]!.d))) throw new ExprError(`${fn}(): the units must be the same`); return xs[0]!.d; };
  switch (fn) {
    case "sin": return q(Math.sin(angle(one())));
    case "cos": return q(Math.cos(angle(one())));
    case "tan": return q(Math.tan(angle(one())));
    case "asin": return q(Math.asin(unitless(one())) / DEG, ANG);
    case "acos": return q(Math.acos(unitless(one())) / DEG, ANG);
    case "atan": return q(Math.atan(unitless(one())) / DEG, ANG);
    case "atan2": { const [y, x] = two(); same([y, x]); return q(Math.atan2(y.v, x.v) / DEG, ANG); }
    case "sinh": return q(Math.sinh(unitless(one())));
    case "cosh": return q(Math.cosh(unitless(one())));
    case "tanh": return q(Math.tanh(unitless(one())));
    case "exp": return q(Math.exp(unitless(one())));
    case "log": return q(Math.log(unitless(one())));
    case "log10": return q(Math.log10(unitless(one())));
    case "abs": { const x = one(); return q(Math.abs(x.v), x.d); }
    // FreeCAD rounds halves away from zero (std::round).
    case "round": { const x = one(); return q(Math.sign(x.v) * Math.round(Math.abs(x.v)), x.d); }
    case "trunc": { const x = one(); return q(Math.trunc(x.v), x.d); }
    case "ceil": { const x = one(); return q(Math.ceil(x.v), x.d); }
    case "floor": { const x = one(); return q(Math.floor(x.v), x.d); }
    case "sqrt": { const x = one(); if (x.d.some((p) => p % 2)) throw new ExprError(`sqrt() of ${quantityWords(x)}: the unit has no square root`); return q(Math.sqrt(x.v), scaleDim(x.d, 0.5)); }
    case "cbrt": { const x = one(); if (x.d.some((p) => p % 3)) throw new ExprError(`cbrt() of ${quantityWords(x)}: the unit has no cube root`); return q(Math.cbrt(x.v), scaleDim(x.d, 1 / 3)); }
    case "pow": { const [a, b] = two(); return pow(a, b); }
    case "mod": { const [a, b] = two(); if (!sameDim(a.d, b.d) && !isNone(b.d)) throw new ExprError("mod(): the units must be equal or none"); if (b.v === 0) throw new ExprError("division by zero"); return q(a.v % b.v, a.d); }
    case "hypot": { const d = same(args); return q(Math.hypot(...args.map((x) => x.v)), d); }
    case "min": { const d = same(args); return q(Math.min(...args.map((x) => x.v)), d); }
    case "max": { const d = same(args); return q(Math.max(...args.map((x) => x.v)), d); }
    case "sum": { const d = same(args); return q(args.reduce((s, x) => s + x.v, 0), d); }
    case "average": { const d = same(args); return q(args.reduce((s, x) => s + x.v, 0) / args.length, d); }
  }
  throw new ExprError(`unknown function "${fn}"`);
}

/** Evaluate a string expression against named quantities. */
export function evaluate(src: string, values: ReadonlyMap<string, Quantity> | Record<string, Quantity> = {}): Quantity {
  const get = values instanceof Map ? (k: string) => values.get(k) : (k: string) => (values as Record<string, Quantity>)[k];
  return evalNode(parseExpr(src), (name) => {
    const v = get(name);
    if (!v) throw new ExprError(`"${name}" isn't a parameter of this part`);
    return v;
  });
}

/**
 * A quantity as the number a feature field stores (mm, degrees, or plain). A plain number is taken in the field's
 * own unit, as FreeCAD does when an expression without units is bound to a Length property (`PropertyQuantity`).
 */
export function asKind(x: Quantity, kind: ValueKind, what = "the value"): number {
  if (isNone(x.d)) return x.v;
  if (sameDim(x.d, KIND_DIM[kind])) return x.v;
  throw new ExprError(`${what} needs ${kind === "number" ? "a plain number" : `a ${kind}`}, but the expression gives ${quantityWords(x)}`);
}
