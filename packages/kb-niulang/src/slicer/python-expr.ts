/**
 * The small part of Python's expressions that Cura's profiles use ("line_width * 2 if magic_spiralize else 0"), so
 * their values can be worked out without running Cura or Python (Qixi Q0094). It reads names and a fixed list of
 * functions and nothing else: a profile can't start anything. What it doesn't know it refuses by name; it never
 * gives a value it isn't sure of.
 */
export type PyValue = number | string | boolean | null | PyValue[] | { [k: string]: PyValue };
export type PyFn = (...args: PyValue[]) => PyValue;

export class CantWorkOut extends Error {}

type Node =
  | { t: "const"; v: PyValue }
  | { t: "name"; n: string }
  | { t: "list"; items: Node[] }
  | { t: "dict"; items: [Node, Node][] }
  | { t: "un"; op: string; a: Node }
  | { t: "bin"; op: string; a: Node; b: Node }
  | { t: "cmp"; first: Node; rest: [string, Node][] }
  | { t: "and" | "or"; a: Node; b: Node }
  | { t: "if"; c: Node; a: Node; b: Node }
  | { t: "call"; f: string; args: Node[] }
  | { t: "index"; a: Node; i: Node }
  | { t: "each"; body: Node; v: string; of: Node; when: Node[] };

interface Tok { k: "num" | "str" | "id" | "op" | "end"; s: string }

function tokens(src: string): Tok[] {
  const out: Tok[] = [];
  const re = /\s+|(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+(?:[eE][-+]?\d+)?)|([A-Za-z_]\w*)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(\*\*|\/\/|==|!=|<=|>=|[-+*/%<>()[\]{},.:])/y;
  while (re.lastIndex < src.length) {
    const at = re.lastIndex, m = re.exec(src);
    if (!m) throw new CantWorkOut(`"${src.slice(at, at + 20)}" isn't understood`);
    if (m[1] !== undefined) out.push({ k: "num", s: m[1] });
    else if (m[2] !== undefined) out.push({ k: "id", s: m[2] });
    else if (m[3] !== undefined) out.push({ k: "str", s: m[3].slice(1, -1).replace(/\\(.)/gs, (_, c: string) => (c === "n" ? "\n" : c === "t" ? "\t" : c)) });
    else if (m[4] !== undefined) out.push({ k: "op", s: m[4] });
  }
  out.push({ k: "end", s: "" });
  return out;
}

function parse(src: string): Node {
  const ts = tokens(src);
  let p = 0;
  const is = (s: string) => ts[p]!.s === s && (ts[p]!.k === "op" || ts[p]!.k === "id");
  const eat = (s: string) => (is(s) ? (p++, true) : false);
  const need = (s: string) => { if (!eat(s)) throw new CantWorkOut(`"${s}" expected in "${src}"`); };
  const name = () => { const t = ts[p++]!; if (t.k !== "id") throw new CantWorkOut(`a name expected in "${src}"`); return t.s; };

  function ternary(): Node {
    const a = or();
    if (!eat("if")) return a;
    const c = or();
    need("else");
    return { t: "if", c, a, b: ternary() };
  }
  function or(): Node { let a = and(); while (eat("or")) a = { t: "or", a, b: and() }; return a; }
  function and(): Node { let a = not(); while (eat("and")) a = { t: "and", a, b: not() }; return a; }
  function not(): Node { return eat("not") ? { t: "un", op: "not", a: not() } : compare(); }
  function compare(): Node {
    const first = sum(), rest: [string, Node][] = [];
    for (;;) {
      const op = ["==", "!=", "<=", ">=", "<", ">", "in"].find(is);
      if (op) { p++; rest.push([op, sum()]); continue; }
      if (is("not") && ts[p + 1]!.s === "in") { p += 2; rest.push(["not in", sum()]); continue; }
      break;
    }
    return rest.length ? { t: "cmp", first, rest } : first;
  }
  function left(next: () => Node, ops: string[]): Node {
    let a = next();
    for (let op = ops.find(is); op; op = ops.find(is)) { p++; a = { t: "bin", op, a, b: next() }; }
    return a;
  }
  function sum(): Node { return left(term, ["+", "-"]); }
  function term(): Node { return left(unary, ["*", "//", "/", "%"]); }
  function unary(): Node { return eat("-") ? { t: "un", op: "-", a: unary() } : eat("+") ? unary() : power(); }
  function power(): Node { const a = atom(); return eat("**") ? { t: "bin", op: "**", a, b: unary() } : a; }
  /** Items up to `close`; or `body for x in list if …`. */
  function items(close: string): Node[] {
    const out: Node[] = [];
    while (!eat(close)) {
      const e = ternary();
      if (!out.length && eat("for")) {
        const v = name();
        need("in");
        const of = or(), when: Node[] = [];
        while (eat("if")) when.push(or());
        need(close);
        return [{ t: "each", body: e, v, of, when }];
      }
      out.push(e);
      if (!is(close)) need(",");
    }
    return out;
  }
  function atom(): Node {
    const t = ts[p++]!;
    let a: Node;
    if (t.k === "num") a = { t: "const", v: Number(t.s) };
    else if (t.k === "str") a = { t: "const", v: t.s };
    else if (t.k === "id") {
      if (t.s === "True" || t.s === "False") a = { t: "const", v: t.s === "True" };
      else if (t.s === "None") a = { t: "const", v: null };
      else {
        let n = t.s;
        while (is(".")) { p++; n += `.${name()}`; }
        a = eat("(") ? { t: "call", f: n, args: items(")") } : { t: "name", n };
      }
    } else if (t.s === "(") {
      const from = p, inside = items(")");
      a = inside.length === 1 && ts[p - 2]!.s !== "," && inside[0]!.t !== "each" ? inside[0]! : { t: "list", items: inside };
      if (p === from + 1) a = { t: "list", items: [] };
    } else if (t.s === "[") {
      const inside = items("]");
      a = inside[0]?.t === "each" ? inside[0] : { t: "list", items: inside };
    } else if (t.s === "{") {
      const d: [Node, Node][] = [];
      while (!eat("}")) { const k = ternary(); need(":"); d.push([k, ternary()]); if (!is("}")) need(","); }
      a = { t: "dict", items: d };
    } else throw new CantWorkOut(`"${src}" isn't understood`);
    while (eat("[")) { const i = ternary(); need("]"); a = { t: "index", a, i }; }
    return a;
  }
  const n = ternary();
  if (ts[p]!.k !== "end") throw new CantWorkOut(`"${src}" isn't understood from "${ts[p]!.s}"`);
  return n;
}

export const truthy = (v: PyValue): boolean => (Array.isArray(v) ? v.length > 0 : v !== null && typeof v === "object" ? Object.keys(v).length > 0 : !!v);
const isNum = (v: PyValue): v is number | boolean => typeof v === "number" || typeof v === "boolean";
const num = (v: PyValue): number => {
  if (!isNum(v)) throw new CantWorkOut(`a number was expected, not ${JSON.stringify(v)}`);
  return Number(v);
};
const same = (a: PyValue, b: PyValue): boolean => (isNum(a) && isNum(b) ? Number(a) === Number(b) : Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => same(x, b[i]!)) : a === b);
const list = (v: PyValue): PyValue[] => {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") return [...v];
  throw new CantWorkOut(`a list was expected, not ${JSON.stringify(v)}`);
};
/** Python's round: a half goes to the even neighbour. */
function pyRound(x: number, digits = 0): number {
  const k = 10 ** digits, y = x * k, f = Math.floor(y), d = y - f;
  return (Math.abs(d - 0.5) < 1e-9 ? (f % 2 === 0 ? f : f + 1) : Math.round(y)) / k;
}
const many = (a: PyValue[]) => (a.length === 1 ? list(a[0]!) : a);
const best = (a: PyValue[], sign: number): PyValue => {
  if (!a.length) throw new CantWorkOut("the largest or smallest of nothing");
  return a.reduce((m, x) => ((num(x) - num(m)) * sign > 0 ? x : m));
};
const FUNCTIONS: Record<string, PyFn> = {
  max: (...a) => best(many(a), 1), min: (...a) => best(many(a), -1),
  sum: (a) => list(a!).reduce<number>((s, x) => s + num(x), 0),
  len: (a) => list(a!).length, abs: (a) => Math.abs(num(a!)),
  any: (a) => list(a!).some(truthy), all: (a) => list(a!).every(truthy),
  round: (a, d) => pyRound(num(a!), d === undefined ? 0 : num(d)),
  int: (a) => {
    const n = typeof a === "string" && /^\s*[-+]?\d+\s*$/.test(a) ? Number(a) : num(a!);
    return Math.trunc(n);
  },
  float: (a) => {
    const n = typeof a === "string" && a.trim() ? Number(a) : num(a!);
    if (Number.isNaN(n)) throw new CantWorkOut(`"${String(a)}" isn't a number`);
    return n;
  },
  bool: (a) => truthy(a!), str: (a) => pyText(a!), list: (a) => list(a!),
  "math.ceil": (a) => Math.ceil(num(a!)), "math.floor": (a) => Math.floor(num(a!)), "math.sqrt": (a) => Math.sqrt(num(a!)),
  "math.tan": (a) => Math.tan(num(a!)), "math.sin": (a) => Math.sin(num(a!)), "math.cos": (a) => Math.cos(num(a!)), "math.atan": (a) => Math.atan(num(a!)),
  "math.radians": (a) => (num(a!) * Math.PI) / 180, "math.degrees": (a) => (num(a!) * 180) / Math.PI,
};
const CONSTANTS: Record<string, PyValue> = { "math.pi": Math.PI, "math.e": Math.E };

/** As Python's str() writes it, which is how Cura hands values to its engine. */
export function pyText(v: PyValue): string {
  if (v === null) return "None";
  if (typeof v === "boolean") return v ? "True" : "False";
  if (Array.isArray(v)) return `[${v.map(inside).join(", ")}]`;
  if (typeof v === "object") return `{${Object.entries(v).map(([k, x]) => `'${k}': ${inside(x)}`).join(", ")}}`;
  return String(v);
}
const inside = (v: PyValue) => (typeof v === "string" ? `'${v}'` : pyText(v));

export interface PyNames {
  value(name: string): PyValue;
  functions?: Record<string, PyFn>;
}

function run(n: Node, names: PyNames, local: Record<string, PyValue>): PyValue {
  const go = (x: Node) => run(x, names, local);
  switch (n.t) {
    case "const": return n.v;
    case "name": return Object.hasOwn(local, n.n) ? local[n.n]! : Object.hasOwn(CONSTANTS, n.n) ? CONSTANTS[n.n]! : names.value(n.n);
    case "list": return n.items.map(go);
    case "dict": return Object.fromEntries(n.items.map(([k, v]) => [String(go(k)), go(v)]));
    case "un": return n.op === "not" ? !truthy(go(n.a)) : -num(go(n.a));
    case "and": { const a = go(n.a); return truthy(a) ? go(n.b) : a; }
    case "or": { const a = go(n.a); return truthy(a) ? a : go(n.b); }
    case "if": return truthy(go(n.c)) ? go(n.a) : go(n.b);
    case "bin": {
      const a = go(n.a), b = go(n.b);
      if (n.op === "+" && typeof a === "string" && typeof b === "string") return a + b;
      if (n.op === "+" && Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
      const x = num(a), y = num(b);
      if (y === 0 && (n.op === "/" || n.op === "//" || n.op === "%")) throw new CantWorkOut("a division by zero");
      switch (n.op) {
        case "+": return x + y;
        case "-": return x - y;
        case "*": return x * y;
        case "/": return x / y;
        case "//": return Math.floor(x / y);
        case "%": return x - y * Math.floor(x / y);
        default: return x ** y;
      }
    }
    case "cmp": {
      let a = go(n.first);
      for (const [op, e] of n.rest) {
        const b = go(e);
        const has = () => (typeof b === "string" ? b.includes(String(a)) : list(b).some((x) => same(x, a)));
        const ok = op === "==" ? same(a, b) : op === "!=" ? !same(a, b) : op === "in" ? has() : op === "not in" ? !has()
          : op === "<" ? num(a) < num(b) : op === ">" ? num(a) > num(b) : op === "<=" ? num(a) <= num(b) : num(a) >= num(b);
        if (!ok) return false;
        a = b;
      }
      return true;
    }
    case "index": {
      const a = list(go(n.a)), i = num(go(n.i)), v = a[i < 0 ? a.length + i : i];
      if (v === undefined) throw new CantWorkOut("a place past the end of a list");
      return v;
    }
    case "each": return list(go(n.of)).flatMap((x) => {
      const l = { ...local, [n.v]: x };
      return n.when.every((w) => truthy(run(w, names, l))) ? [run(n.body, names, l)] : [];
    });
    case "call": {
      if (n.f === "map" && n.args.length === 2 && n.args[0]!.t === "name") {
        const f = n.args[0]!.n;
        return list(go(n.args[1]!)).map((x) => run({ t: "call", f, args: [{ t: "const", v: x }] }, names, local));
      }
      const own = names.functions, f = own && Object.hasOwn(own, n.f) ? own[n.f] : Object.hasOwn(FUNCTIONS, n.f) ? FUNCTIONS[n.f] : undefined;
      if (!f) throw new CantWorkOut(`the function ${n.f}() isn't known here`);
      return f(...n.args.map(go));
    }
  }
}

const parsed = new Map<string, Node>();
/** The value of one expression. Throws CantWorkOut when any of it isn't known. */
export function evaluate(src: string, names: PyNames): PyValue {
  let n = parsed.get(src);
  if (!n) {
    if (parsed.size > 20_000) parsed.clear();
    parsed.set(src, (n = parse(src.trim())));
  }
  return run(n, names, {});
}
