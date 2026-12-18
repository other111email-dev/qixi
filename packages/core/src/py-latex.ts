/**
 * Python → LaTeX for computed traces (Zhinü D0503, batch 30 e9). Ben,
 * 2026-12-08: "for computed traces, it'd be nice if when click and open card,
 * it can show nicely printed latex of the math"; the person "can easily read
 * the latex formula to make sure agent plotted how like".
 *
 * The formula is generated from the script that runs, never written
 * separately, so what the person reads is what ran. The printer reads a small
 * subset of Python: imports, `name = expression` lines and a last expression
 * (or `result = …`); arithmetic, calls, attributes, numbers and strings.
 * Variables are put in where they're used (the mockup's `shifted`). Functions
 * it knows print as mathematics (`V("IN")` as V(IN), `np.imag(hilbert(v))` as
 * 𝓗{v}, `np.sqrt(np.mean(v**2))` as RMS(v), `np.gradient` as d/dt, …).
 * Anything else (a loop, a slice, a function it doesn't know, a keyword it
 * can't show) makes the whole formula unprintable: the card shows the code,
 * never a guess.
 *
 * The same reading gives a computed trace's default name from its operands'
 * names (Ben: "RMS(OUT)", "OUT shifted 90°", "IN + (OUT shifted 90°)").
 *
 * Portable (D0019).
 */

// ---------- Tokens ----------

type Tok = { t: "name" | "num" | "str" | "op" | "nl" | "end"; v: string; line: number };

const OPS = ["**", "//", "==", "!=", "<=", ">=", "->", "+=", "-=", "*=", "/=", "+", "-", "*", "/", "%", "@", "(", ")", "[", "]", "{", "}", ",", ".", "=", ":", "<", ">", "~", ";", "&", "|", "^"];

export class Unprintable extends Error {}

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0, line = 1, depth = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i]!;
    if (c === "#") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (c === "\\" && src[i + 1] === "\n") {
      i += 2;
      line++;
      continue;
    }
    if (c === "\n") {
      if (depth === 0 && out.length && out[out.length - 1]!.t !== "nl") out.push({ t: "nl", v: "\n", line });
      line++;
      i++;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r") {
      i++;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /\w/.test(src[j]!)) j++;
      // String prefixes (r"", b"", f""): f-strings aren't printable.
      if ((src[j] === '"' || src[j] === "'") && /^[rRbBuUfF]{1,2}$/.test(src.slice(i, j))) {
        if (/[fFbB]/.test(src.slice(i, j))) throw new Unprintable("f-strings and bytes");
        i = j;
        continue;
      }
      out.push({ t: "name", v: src.slice(i, j), line });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = src.slice(i).match(/^(?:0[xX][0-9a-fA-F_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)[jJ]?/)!;
      if (/[jJ]$/.test(m[0])) throw new Unprintable("complex literals");
      out.push({ t: "num", v: m[0].replace(/_/g, ""), line });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      if (src.startsWith(c.repeat(3), i)) throw new Unprintable("triple-quoted strings");
      let j = i + 1, s = "";
      while (j < n && src[j] !== c) {
        if (src[j] === "\n") throw new Unprintable("an unclosed string");
        if (src[j] === "\\") {
          s += src[j + 1] ?? "";
          j += 2;
          continue;
        }
        s += src[j];
        j++;
      }
      out.push({ t: "str", v: s, line });
      i = j + 1;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new Unprintable(`"${c}"`);
    if ("([{".includes(op)) depth++;
    if (")]}".includes(op)) depth = Math.max(0, depth - 1);
    out.push({ t: op === ";" ? "nl" : "op", v: op, line });
    i += op.length;
  }
  out.push({ t: "end", v: "", line });
  return out;
}

// ---------- Syntax ----------

export type PyNode =
  | { k: "num"; v: number; text: string }
  | { k: "str"; v: string }
  | { k: "name"; id: string }
  | { k: "attr"; obj: PyNode; attr: string }
  | { k: "call"; fn: PyNode; args: PyNode[]; kw: Record<string, PyNode> }
  | { k: "bin"; op: "+" | "-" | "*" | "/" | "**" | "@" | "//" | "%"; l: PyNode; r: PyNode }
  | { k: "neg"; e: PyNode }
  | { k: "tuple"; items: PyNode[] }
  | { k: "const"; v: "True" | "False" | "None" };

export type PyStmt =
  | { k: "import"; names: { mod: string; as: string }[] }
  | { k: "from"; mod: string; names: { name: string; as: string }[] }
  | { k: "assign"; target: string; e: PyNode; line: number }
  | { k: "expr"; e: PyNode; line: number };

const KEYWORDS = new Set(["def", "for", "while", "if", "elif", "else", "with", "return", "try", "except", "class", "lambda", "yield", "global", "nonlocal", "del", "assert", "raise", "pass", "break", "continue", "async", "await", "and", "or", "not", "in", "is"]);

class Parser {
  i = 0;
  private toks: Tok[];
  constructor(toks: Tok[]) {
    this.toks = toks;
  }
  peek(o = 0) {
    return this.toks[this.i + o]!;
  }
  next() {
    return this.toks[this.i++]!;
  }
  isOp(v: string, o = 0) {
    const t = this.peek(o);
    return t.t === "op" && t.v === v;
  }
  expect(v: string) {
    const t = this.next();
    if (t.t !== "op" || t.v !== v) throw new Unprintable(`"${v}" expected on line ${t.line}`);
  }
  name(): string {
    const t = this.next();
    if (t.t !== "name" || KEYWORDS.has(t.v)) throw new Unprintable(`a name expected on line ${t.line}`);
    return t.v;
  }
  dotted(): string {
    let s = this.name();
    while (this.isOp(".")) {
      this.next();
      s += `.${this.name()}`;
    }
    return s;
  }
  program(): PyStmt[] {
    const out: PyStmt[] = [];
    while (this.peek().t !== "end") {
      if (this.peek().t === "nl") {
        this.next();
        continue;
      }
      out.push(this.statement());
      const t = this.next();
      if (t.t !== "nl" && t.t !== "end") throw new Unprintable(`more than one thing on line ${t.line}`);
      if (t.t === "end") break;
    }
    return out;
  }
  statement(): PyStmt {
    const t = this.peek();
    if (t.t === "name" && t.v === "import") {
      this.next();
      const names: { mod: string; as: string }[] = [];
      do {
        if (names.length) this.next();
        const mod = this.dotted();
        let as = mod.split(".")[0]!;
        if (this.peek().t === "name" && this.peek().v === "as") {
          this.next();
          as = this.name();
          names.push({ mod, as });
        } else names.push({ mod: as, as });
      } while (this.isOp(","));
      return { k: "import", names };
    }
    if (t.t === "name" && t.v === "from") {
      this.next();
      const mod = this.dotted();
      const imp = this.next();
      if (imp.t !== "name" || imp.v !== "import") throw new Unprintable(`"import" expected on line ${imp.line}`);
      const paren = this.isOp("(");
      if (paren) this.next();
      const names: { name: string; as: string }[] = [];
      do {
        if (names.length) this.next();
        if (this.isOp("*")) throw new Unprintable("import *");
        const name = this.name();
        let as = name;
        if (this.peek().t === "name" && this.peek().v === "as") {
          this.next();
          as = this.name();
        }
        names.push({ name, as });
      } while (this.isOp(","));
      if (paren) this.expect(")");
      return { k: "from", mod, names };
    }
    if (t.t === "name" && KEYWORDS.has(t.v)) throw new Unprintable(`"${t.v}" (line ${t.line})`);
    if (t.t === "name" && this.isOp("=", 1)) {
      this.next();
      this.next();
      return { k: "assign", target: t.v, e: this.tupleExpr(), line: t.line };
    }
    return { k: "expr", e: this.tupleExpr(), line: t.line };
  }
  tupleExpr(): PyNode {
    const first = this.expr();
    if (!this.isOp(",")) return first;
    const items = [first];
    while (this.isOp(",")) {
      this.next();
      if (this.peek().t === "nl" || this.peek().t === "end" || this.isOp(")")) break;
      items.push(this.expr());
    }
    return { k: "tuple", items };
  }
  expr(): PyNode {
    const t = this.peek();
    if (t.t === "op" && ["<", ">", "==", "!=", "<=", ">=", "&", "|", "^", ":"].includes(this.peek(0).v)) throw new Unprintable(`"${t.v}"`);
    const e = this.sum();
    const n = this.peek();
    if ((n.t === "op" && ["<", ">", "==", "!=", "<=", ">=", "&", "|", "^", "+=", "-=", "*=", "/=", ":", "->"].includes(n.v)) || (n.t === "name" && KEYWORDS.has(n.v))) throw new Unprintable(`"${n.v}" (line ${n.line})`);
    return e;
  }
  sum(): PyNode {
    let l = this.term();
    while (this.isOp("+") || this.isOp("-")) {
      const op = this.next().v as "+" | "-";
      l = { k: "bin", op, l, r: this.term() };
    }
    return l;
  }
  term(): PyNode {
    let l = this.unary();
    while (this.isOp("*") || this.isOp("/") || this.isOp("//") || this.isOp("%") || this.isOp("@")) {
      const op = this.next().v as "*" | "/" | "//" | "%" | "@";
      l = { k: "bin", op, l, r: this.unary() };
    }
    return l;
  }
  unary(): PyNode {
    if (this.isOp("-")) {
      this.next();
      return { k: "neg", e: this.unary() };
    }
    if (this.isOp("+")) {
      this.next();
      return this.unary();
    }
    if (this.isOp("~")) throw new Unprintable('"~"');
    return this.power();
  }
  power(): PyNode {
    const base = this.postfix();
    if (this.isOp("**")) {
      this.next();
      return { k: "bin", op: "**", l: base, r: this.unary() };
    }
    return base;
  }
  postfix(): PyNode {
    let e = this.atom();
    for (;;) {
      if (this.isOp(".")) {
        this.next();
        e = { k: "attr", obj: e, attr: this.name() };
      } else if (this.isOp("(")) {
        this.next();
        const args: PyNode[] = [];
        const kw: Record<string, PyNode> = {};
        while (!this.isOp(")")) {
          if (this.isOp("*") || this.isOp("**")) throw new Unprintable("*args");
          if (this.peek().t === "name" && this.isOp("=", 1)) {
            const k = this.name();
            this.next();
            kw[k] = this.expr();
          } else {
            if (Object.keys(kw).length) throw new Unprintable("a positional argument after a keyword");
            args.push(this.expr());
          }
          if (!this.isOp(",")) break;
          this.next();
        }
        this.expect(")");
        e = { k: "call", fn: e, args, kw };
      } else if (this.isOp("[")) throw new Unprintable(`a subscript (line ${this.peek().line})`);
      else return e;
    }
  }
  atom(): PyNode {
    const t = this.next();
    if (t.t === "num") return { k: "num", v: Number(t.v.startsWith("0x") || t.v.startsWith("0X") ? parseInt(t.v, 16) : t.v), text: t.v };
    if (t.t === "str") {
      let s = t.v;
      while (this.peek().t === "str") s += this.next().v;
      return { k: "str", v: s };
    }
    if (t.t === "name") {
      if (t.v === "True" || t.v === "False" || t.v === "None") return { k: "const", v: t.v };
      if (KEYWORDS.has(t.v)) throw new Unprintable(`"${t.v}" (line ${t.line})`);
      return { k: "name", id: t.v };
    }
    if (t.t === "op" && t.v === "(") {
      if (this.isOp(")")) throw new Unprintable("an empty tuple");
      const e = this.tupleExpr();
      this.expect(")");
      return e;
    }
    throw new Unprintable(t.t === "op" ? `"${t.v}" (line ${t.line})` : `line ${t.line}`);
  }
}

/** Parse the printable subset of Python; throws Unprintable for anything else. */
export function parsePython(code: string): PyStmt[] {
  return new Parser(tokenize(code)).program();
}

// ---------- Meaning: names resolved, variables put in, the result found ----------

/** What a script's names mean before any import: the namespace qixi_compute.py gives it. */
const BUILTIN_NAMES: Record<string, string> = {
  np: "numpy", numpy: "numpy", scipy: "scipy", signal: "scipy.signal", hilbert: "scipy.signal.hilbert", math: "math",
  V: "qixi.V", I: "qixi.I", S: "qixi.S", x: "qixi.x",
  ...Object.fromEntries(["rms", "average", "deriv", "integ", "cross", "frequency", "risetime", "falltime", "thd", "psd", "shift"].map((h) => [h, `qixi.${h}`])),
  abs: "builtins.abs", max: "builtins.max", min: "builtins.min", float: "builtins.float",
};

/** An expression with its names resolved ("np.sqrt" → numpy.sqrt) and variables put in. */
export type PyResolved =
  | { k: "num"; v: number; text: string }
  | { k: "str"; v: string }
  | { k: "fn"; q: string }
  | { k: "call"; q: string; args: PyResolved[]; kw: Record<string, PyResolved> }
  | { k: "bin"; op: "+" | "-" | "*" | "/" | "**"; l: PyResolved; r: PyResolved }
  | { k: "neg"; e: PyResolved }
  | { k: "tuple"; items: PyResolved[] }
  | { k: "const"; v: "True" | "False" | "None" };

/** Modules a printable script may import: what the result can be computed with (D0503 review fix 6). */
const IMPORTABLE = new Set(["numpy", "scipy", "math"]);
const importable = (mod: string) => IMPORTABLE.has(mod.split(".")[0]!);

/**
 * The script's result as one expression (the last line, or `result = …`), variables put in. Every line must
 * feed the result (D0503 review fix 6): a line whose value isn't used (`junk = builtins.setattr(…)`,
 * `np.copyto(v, 0)`), an import of anything but numpy, scipy or math, or an `out=` argument makes the
 * script unprintable, so the formula can't show one thing while the script computes another.
 */
export function resolveScript(code: string): PyResolved {
  const stmts = parsePython(code);
  const names: Record<string, string> = { ...BUILTIN_NAMES };
  /** A variable: its value, the line that set it, and every line that value needed. */
  const vars: Record<string, { v: PyResolved; line: number; deps: Set<number> }> = {};
  const qual = (e: PyNode): string | undefined => {
    if (e.k === "name") return vars[e.id] ? undefined : names[e.id];
    if (e.k === "attr") {
      const b = qual(e.obj);
      return b ? `${b}.${e.attr}` : undefined;
    }
    return undefined;
  };
  const res = (e: PyNode, deps: Set<number>): PyResolved => {
    switch (e.k) {
      case "num":
      case "str":
      case "const":
        return e;
      case "name": {
        const v = vars[e.id];
        if (v) {
          deps.add(v.line);
          for (const d of v.deps) deps.add(d);
          return v.v;
        }
        const q = names[e.id];
        if (!q) throw new Unprintable(`"${e.id}" isn't defined`);
        return { k: "fn", q };
      }
      case "attr": {
        const q = qual(e);
        if (!q) throw new Unprintable(`".${e.attr}" on a value`);
        return { k: "fn", q };
      }
      case "call": {
        const q = qual(e.fn);
        if (!q) throw new Unprintable("calling a value");
        if ("out" in e.kw) throw new Unprintable("out= (it writes into an array)");
        return { k: "call", q, args: e.args.map((a) => res(a, deps)), kw: Object.fromEntries(Object.entries(e.kw).map(([k, v]) => [k, res(v, deps)])) };
      }
      case "bin":
        if (e.op === "//" || e.op === "%" || e.op === "@") throw new Unprintable(`"${e.op}"`);
        return { k: "bin", op: e.op, l: res(e.l, deps), r: res(e.r, deps) };
      case "neg":
        return { k: "neg", e: res(e.e, deps) };
      case "tuple":
        return { k: "tuple", items: e.items.map((x) => res(x, deps)) };
    }
  };
  // Python's result: the last statement when it's an expression, else `result` (qixi_compute.py).
  let last: { v: PyResolved; deps: Set<number>; i: number } | undefined;
  stmts.forEach((s, i) => {
    if (s.k === "import" || s.k === "from") {
      for (const n of s.k === "import" ? s.names.map((x) => x.mod) : [s.mod]) if (!importable(n)) throw new Unprintable(`an import of ${n} (only numpy, scipy and math)`);
      if (s.k === "import") for (const n of s.names) names[n.as] = n.mod;
      else for (const n of s.names) names[n.as] = `${s.mod}.${n.name}`;
      for (const n of s.k === "import" ? s.names.map((x) => x.as) : s.names.map((x) => x.as)) delete vars[n];
    } else if (s.k === "assign") {
      const deps = new Set<number>();
      vars[s.target] = { v: res(s.e, deps), line: i, deps };
    } else {
      const deps = new Set<number>();
      last = { v: res(s.e, deps), deps, i };
    }
  });
  const fin = last && last.i === stmts.length - 1 ? last : vars["result"] ? { v: vars["result"].v, deps: new Set([vars["result"].line, ...vars["result"].deps]), i: -1 } : undefined;
  if (!fin) throw new Unprintable("no result: the last line is an expression, or result = …");
  stmts.forEach((s, i) => {
    if ((s.k === "assign" || s.k === "expr") && i !== fin.i && !fin.deps.has(i)) throw new Unprintable(`line ${s.line}, which isn't part of the result`);
  });
  return fin.v;
}

// ---------- LaTeX ----------

const textEsc = (s: string) => s.replace(/[\\{}$&#^_%~]/g, (c) => (c === "\\" ? "\\textbackslash{}" : c === "~" ? "\\textasciitilde{}" : c === "^" ? "\\textasciicircum{}" : `\\${c}`));

/** A signal name as V("…") gets it, shown short: "/IN" → "IN" (e8's names are shown without the root's slash). */
const shortSignal = (s: string) => s.trim().replace(/^[VvIi]\s*\((.*)\)$/, "$1").replace(/^\//, "");

function numLatex(v: number, text?: string): string {
  if (!Number.isFinite(v)) throw new Unprintable("a number");
  // As written: 1e-3 as 10^{-3}, 0.001 as 0.001.
  if (text && /[eE]/.test(text) && v !== 0) {
    const exp = Math.floor(Math.log10(Math.abs(v)) + 1e-12);
    const m = Number((v / 10 ** exp).toPrecision(6));
    return m === 1 ? `10^{${exp}}` : m === -1 ? `-10^{${exp}}` : `${m} \\times 10^{${exp}}`;
  }
  if (text) return text.replace(/^\./, "0.");
  return String(Number(v.toPrecision(10)));
}

/** Precedence of what an expression prints as: atoms bind tightest. */
const P = { add: 10, mul: 20, neg: 30, pow: 40, atom: 100 };

export interface LatexResult {
  latex: string;
  /** Lines that explain symbols it used ("where 𝓗 is the Hilbert transform…"), as LaTeX. */
  notes: string[];
}

export interface LatexOptions {
  /** The x symbol: "t" for time, "f" for frequency (default "x"). */
  x?: string;
}

const NOTES: Record<string, string> = {
  H: String.raw`\text{where }\mathcal{H}\text{ is the Hilbert transform: a }90^\circ\text{ lag at every frequency}`,
  A: String.raw`\text{where }\mathcal{A}\{v\} = v + j\,\mathcal{H}\{v\}\text{ is the analytic signal}`,
  F: String.raw`\text{where }\mathcal{F}\text{ is the discrete Fourier transform}`,
  S: String.raw`\text{where }\mathcal{S}_{\varphi}\text{ shifts every frequency }\varphi\text{ later (Hilbert transform)}`,
  PSD: String.raw`\text{where PSD is Welch's power spectral density (Hann window)}`,
};

/**
 * The script's result as LaTeX. Throws Unprintable for anything it can't show
 * exactly; `toLatexOrCode` turns that into "show the code".
 */
export function pythonToLatex(code: string, opts: LatexOptions = {}): LatexResult {
  const xs = opts.x ?? "x";
  const notes = new Set<string>();
  const paren = (s: string) => String.raw`\left(${s}\right)`;
  const brace = (s: string) => String.raw`\left\{${s}\right\}`;
  const isSq = (e: PyResolved): PyResolved | undefined => (e.k === "bin" && e.op === "**" && e.r.k === "num" && e.r.v === 2 ? e.l : e.k === "bin" && e.op === "*" && same(e.l, e.r) ? e.l : undefined);
  const one = (e: Extract<PyResolved, { k: "call" }>, allowKw: string[] = []) => {
    if (e.args.length !== 1) throw new Unprintable(`${e.q} with ${e.args.length} arguments`);
    for (const k of Object.keys(e.kw)) if (!allowKw.includes(k)) throw new Unprintable(`${e.q}(${k}=…)`);
    return e.args[0]!;
  };
  const kwSub = (e: Extract<PyResolved, { k: "call" }>, allowed: string[]) => {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(e.kw)) {
      if (!allowed.includes(k)) throw new Unprintable(`${e.q}(${k}=…)`);
      parts.push(String.raw`\text{${textEsc(k)}}=${v.k === "str" ? String.raw`\text{${textEsc(v.v)}}` : lx(v)[0]}`);
    }
    return parts.length ? `_{${parts.join(",\\,")}}` : "";
  };
  /** [latex, precedence] */
  const lx = (e: PyResolved): [string, number] => {
    switch (e.k) {
      case "num": {
        const t = numLatex(e.v, e.text);
        // 1.5 \times 10^{-3} is a product: 2 * 1.5e-3 mustn't print as "2 1.5 × 10⁻³".
        return [t, e.v < 0 ? P.neg : /\\times/.test(t) ? P.mul : P.atom];
      }
      case "str":
        throw new Unprintable("a string outside V(…)");
      case "const":
        throw new Unprintable(e.v);
      case "tuple":
        return [paren(e.items.map((x) => lx(x)[0]).join(",\\ ")), P.atom];
      case "neg": {
        const [s, p] = lx(e.e);
        return [`-${p <= P.neg && p !== P.atom ? paren(s) : s}`, P.neg];
      }
      case "fn":
        if (e.q === "qixi.x") return [xs, P.atom];
        if (e.q === "numpy.pi" || e.q === "math.pi") return [String.raw`\pi`, P.atom];
        if (e.q === "numpy.e" || e.q === "math.e") return ["e", P.atom];
        throw new Unprintable(`${e.q} as a value`);
      case "bin": {
        const [l, lp] = lx(e.l);
        const [r, rp] = lx(e.r);
        switch (e.op) {
          case "+":
            return [`${l} + ${rp === P.neg ? paren(r) : r}`, P.add];
          case "-":
            return [`${l} - ${rp <= P.add || rp === P.neg ? paren(r) : r}`, P.add];
          case "*": {
            const L = lp < P.mul ? paren(l) : l;
            const R = rp < P.mul || rp === P.neg || (rp === P.mul && e.r.k !== "num") ? paren(r) : r;
            // 2\,V(IN) reads as a product; before a number (2 · 3) or after a mantissa form, a dot.
            const thin = e.l.k === "num" && lp === P.atom && !/^[\d.]/.test(R);
            return [thin ? `${L}\\,${R}` : `${L} \\cdot ${R}`, P.mul];
          }
          case "/":
            return [String.raw`\frac{${l}}{${r}}`, P.atom];
          case "**": {
            const B = lp < P.atom || e.l.k === "call" && /\^/.test(l) ? paren(l) : l;
            return [`{${B}}^{${r}}`, P.pow];
          }
        }
        throw new Unprintable(e.op);
      }
      case "call":
        return call(e);
    }
  };
  const call = (e: Extract<PyResolved, { k: "call" }>): [string, number] => {
    const q = e.q;
    const fnOf = (name: string, a: PyResolved): [string, number] => [`${name}${paren(lx(a)[0])}`, P.atom];
    const base = q.replace(/^math\./, "numpy.");
    switch (base) {
      case "qixi.V":
      case "qixi.I":
      case "qixi.S": {
        const a = one(e);
        if (a.k !== "str") throw new Unprintable(`${q.slice(5)}() with a name that isn't written out`);
        const name = String.raw`\text{${textEsc(shortSignal(a.v))}}`;
        return [q === "qixi.S" ? name : `${q.slice(5)}(${name})`, P.atom];
      }
      case "numpy.sqrt": {
        const a = one(e);
        // np.sqrt(np.mean(v**2)): the root mean square.
        if (a.k === "call" && a.q === "numpy.mean" && a.args.length === 1 && !Object.keys(a.kw).length) {
          const v = isSq(a.args[0]!);
          if (v) return fnOf(String.raw`\operatorname{RMS}`, v);
        }
        return [String.raw`\sqrt{${lx(a)[0]}}`, P.atom];
      }
      case "numpy.abs":
      case "numpy.absolute":
      case "builtins.abs":
        return [String.raw`\left|${lx(one(e))[0]}\right|`, P.atom];
      case "numpy.exp":
        return [`e^{${lx(one(e))[0]}}`, P.pow];
      case "numpy.log":
        return fnOf(String.raw`\ln`, one(e));
      case "numpy.log10":
        return fnOf(String.raw`\log_{10}`, one(e));
      case "numpy.log2":
        return fnOf(String.raw`\log_{2}`, one(e));
      case "numpy.sin": case "numpy.cos": case "numpy.tan": case "numpy.sinh": case "numpy.cosh": case "numpy.tanh":
        return fnOf(`\\${base.slice(6)}`, one(e));
      case "numpy.arcsin": case "numpy.arccos": case "numpy.arctan":
        return fnOf(`\\${base.slice(6)}`, one(e));
      case "numpy.mean":
      case "qixi.average":
        return [String.raw`\overline{${lx(one(e))[0]}}`, P.atom];
      case "numpy.max": case "numpy.amax": case "builtins.max":
        return fnOf(String.raw`\max`, one(e));
      case "numpy.min": case "numpy.amin": case "builtins.min":
        return fnOf(String.raw`\min`, one(e));
      case "numpy.real":
        return [String.raw`\operatorname{Re}${brace(lx(one(e))[0])}`, P.atom];
      case "numpy.imag": {
        const a = one(e);
        // np.imag(hilbert(v)): the Hilbert transform, v 90° later.
        if (a.k === "call" && a.q === "scipy.signal.hilbert" && !Object.keys(a.kw).length) {
          notes.add(NOTES.H!);
          return [String.raw`\mathcal{H}${brace(lx(one(a))[0])}`, P.atom];
        }
        return [String.raw`\operatorname{Im}${brace(lx(a)[0])}`, P.atom];
      }
      case "numpy.angle": {
        const a = one(e, ["deg"]);
        const deg = e.kw["deg"];
        if (deg && deg.k !== "const") throw new Unprintable("angle(deg=…)");
        return [`${deg?.k === "const" && deg.v === "True" ? String.raw`\angle_{\circ}` : String.raw`\angle`}${paren(lx(a)[0])}`, P.atom];
      }
      case "numpy.gradient":
      case "qixi.deriv": {
        if (base === "numpy.gradient") {
          if (e.args.length < 1 || e.args.length > 2 || Object.keys(e.kw).length) throw new Unprintable("gradient with these arguments");
          if (e.args.length === 2 && !(e.args[1]!.k === "fn" && e.args[1]!.q === "qixi.x")) throw new Unprintable("gradient against something other than x");
          if (e.args.length === 1) throw new Unprintable("gradient against the sample number"); // np.gradient(v) is per sample, not per second
        } else one(e);
        return [String.raw`\frac{d}{d${xs}}${paren(lx(e.args[0]!)[0])}`, P.atom];
      }
      case "qixi.integ":
        return [String.raw`\int_{0}^{${xs}}${lx(one(e))[0]}\,d${xs}`, P.add];
      case "numpy.trapezoid":
      case "numpy.trapz": {
        if (e.args.length !== 2 || !(e.args[1]!.k === "fn" && e.args[1]!.q === "qixi.x") || Object.keys(e.kw).length) throw new Unprintable("trapezoid with these arguments");
        return [String.raw`\int ${lx(e.args[0]!)[0]}\,d${xs}`, P.add];
      }
      case "numpy.fft.fft":
      case "numpy.fft.rfft":
        notes.add(NOTES.F!);
        return [String.raw`\mathcal{F}${brace(lx(one(e))[0])}`, P.atom];
      case "scipy.signal.hilbert":
        notes.add(NOTES.A!);
        return [String.raw`\mathcal{A}${brace(lx(one(e))[0])}`, P.atom];
      case "qixi.shift": {
        if (e.args.length !== 2 || Object.keys(e.kw).length) throw new Unprintable("shift(v, degrees)");
        notes.add(NOTES.S!);
        return [String.raw`\mathcal{S}_{${lx(e.args[1]!)[0]}^\circ}${brace(lx(e.args[0]!)[0])}`, P.atom];
      }
      case "qixi.rms":
        return fnOf(String.raw`\operatorname{RMS}`, one(e));
      case "qixi.frequency":
        return fnOf(String.raw`\operatorname{freq}`, one(e));
      case "qixi.thd":
        return [String.raw`\operatorname{THD}${kwSub(e, ["harmonics"])}${paren(lx(e.args[0]!)[0])}`, P.atom];
      case "qixi.risetime":
        if (e.args.length !== 1 || Object.keys(e.kw).length) throw new Unprintable("risetime with levels");
        return fnOf(String.raw`t_{\text{rise}}`, e.args[0]!);
      case "qixi.falltime":
        if (e.args.length !== 1 || Object.keys(e.kw).length) throw new Unprintable("falltime with levels");
        return fnOf(String.raw`t_{\text{fall}}`, e.args[0]!);
      case "qixi.cross": {
        if (e.args.length < 1 || e.args.length > 2 || Object.keys(e.kw).some((k) => k !== "edge")) throw new Unprintable("cross with these arguments");
        const level = e.args[1] ? lx(e.args[1])[0] : "0";
        const edge = e.kw["edge"];
        const sub = edge ? (edge.k === "str" ? String.raw`_{\text{${textEsc(edge.v)}}}` : (() => { throw new Unprintable("cross(edge=…)"); })()) : "";
        return [String.raw`\operatorname{cross}${sub}${paren(`${lx(e.args[0]!)[0]} = ${level}`)}`, P.atom];
      }
      case "qixi.psd":
      case "scipy.signal.welch": {
        if (e.args.length !== 1) throw new Unprintable("PSD with these arguments");
        notes.add(NOTES.PSD!);
        return [String.raw`\operatorname{PSD}${kwSub(e, ["nperseg", "fs", "window"])}${paren(lx(e.args[0]!)[0])}`, P.atom];
      }
      case "builtins.float":
        return lx(one(e));
    }
    throw new Unprintable(`${q.replace(/^numpy\./, "np.")}()`);
  };
  const r = resolveScript(code);
  return { latex: lx(r)[0], notes: [...notes] };
}

const same = (a: PyResolved, b: PyResolved) => JSON.stringify(a) === JSON.stringify(b);

/** The formula, or why it shows as code (the card shows the Python then; never a guess). */
export function toLatexOrCode(code: string, opts: LatexOptions = {}): { latex?: string; notes: string[]; why?: string } {
  try {
    return pythonToLatex(code, opts);
  } catch (e) {
    if (e instanceof Unprintable) return { notes: [], why: e.message };
    throw e;
  }
}

// ---------- Names (D0503 point 5) ----------

/**
 * How a computed trace is named when nobody gave it a name, from its
 * operands' names (Ben, 2026-12-08: "RMS(OUT)", "OUT shifted 90°",
 * "IN + (OUT shifted 90°)", never the raw Python, never "expr1"): a function
 * of one signal as `RMS(OUT)`, an operation in words where that reads better
 * (`OUT shifted 90°`), and combinations keeping their parts' names with
 * parentheses around any part that is itself a combination. Undefined when it
 * can't (the caller asks for a name).
 */
export function nameFromCode(code: string, opts: { x?: string } = {}): string | undefined {
  const xs = opts.x ?? "t";
  type N = { s: string; combo: boolean };
  const atom = (s: string): N => ({ s, combo: false });
  const words = (s: string): N => ({ s, combo: true });
  const wrap = (n: N) => (n.combo ? `(${n.s})` : n.s);
  const num = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(4))));
  const nm = (e: PyResolved): N => {
    switch (e.k) {
      case "num":
        return atom(num(e.v));
      case "neg":
        return atom(`−${wrap(nm(e.e))}`);
      case "bin": {
        const l = nm(e.l), r = nm(e.r);
        if (e.op === "**") return atom(e.r.k === "num" && e.r.v === 2 ? `${wrap(l)}²` : `${wrap(l)}^${wrap(r)}`);
        const op = { "+": "+", "-": "−", "*": "×", "/": "/" }[e.op];
        if (e.op === "*" && e.l.k === "num") return words(`${l.s}×${wrap(r)}`);
        return words(`${wrap(l)} ${op} ${wrap(r)}`);
      }
      case "fn":
        if (e.q === "qixi.x") return atom(xs);
        if (e.q.endsWith(".pi")) return atom("π");
        throw new Unprintable(e.q);
      case "call": {
        const q = e.q.replace(/^math\./, "numpy.");
        const a0 = () => {
          if (!e.args[0]) throw new Unprintable(q);
          return nm(e.args[0]);
        };
        const f = (name: string) => atom(`${name}(${a0().s})`);
        if (q === "qixi.V" || q === "qixi.I" || q === "qixi.S") {
          const a = e.args[0];
          if (a?.k !== "str") throw new Unprintable(q);
          return atom(q === "qixi.I" ? `I(${shortSignal(a.v)})` : shortSignal(a.v));
        }
        if (q === "numpy.sqrt" && e.args[0]?.k === "call" && e.args[0].q === "numpy.mean") {
          const inner = e.args[0].args[0];
          const sq = inner && inner.k === "bin" && inner.op === "**" && inner.r.k === "num" && inner.r.v === 2 ? inner.l : undefined;
          if (sq) return atom(`RMS(${nm(sq).s})`);
        }
        if (q === "numpy.imag" && e.args[0]?.k === "call" && e.args[0].q === "scipy.signal.hilbert" && e.args[0].args[0]) return words(`${wrap(nm(e.args[0].args[0]))} shifted 90°`);
        if (q === "qixi.shift" && e.args[1]?.k === "num") return words(`${wrap(a0())} shifted ${num(e.args[1].v)}°`);
        const names: Record<string, string> = {
          "qixi.rms": "RMS", "qixi.average": "mean", "numpy.mean": "mean", "qixi.deriv": `d/d${xs}`, "numpy.gradient": `d/d${xs}`, "qixi.integ": "∫", "numpy.trapezoid": "∫", "numpy.trapz": "∫",
          "qixi.psd": "PSD", "scipy.signal.welch": "PSD", "qixi.thd": "THD", "qixi.frequency": "freq", "qixi.risetime": "rise time", "qixi.falltime": "fall time", "qixi.cross": "cross",
          "numpy.abs": "abs", "numpy.absolute": "abs", "builtins.abs": "abs", "numpy.sqrt": "√", "numpy.log10": "log10", "numpy.log": "ln", "numpy.exp": "exp",
          "numpy.max": "max", "numpy.amax": "max", "builtins.max": "max", "numpy.min": "min", "numpy.amin": "min", "builtins.min": "min",
          "numpy.real": "Re", "numpy.imag": "Im", "numpy.angle": "phase", "numpy.fft.fft": "FFT", "numpy.fft.rfft": "FFT", "scipy.signal.hilbert": "analytic",
          "numpy.sin": "sin", "numpy.cos": "cos", "numpy.tan": "tan",
        };
        const n = names[q];
        if (n) return f(n);
        throw new Unprintable(q);
      }
      default:
        throw new Unprintable(e.k);
    }
  };
  try {
    const n = nm(resolveScript(code)).s;
    return n.length <= 80 ? n : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A name a person or agent gave a computed trace: refused when it's the raw
 * Python or a generic placeholder (Ben, 2026-12-08: "in cadence i remember it
 * just defaulted to literally whatever the equation was which is ugly").
 * Returns the reason, or undefined when the name is fine.
 */
export function badComputedName(name: string): string | undefined {
  const n = name.trim();
  if (!n) return "a computed trace needs a name";
  if (n.length > 80) return "a name is at most 80 characters";
  if (/\b(np|numpy|scipy|signal)\.|\bV\(\s*["']|\bI\(\s*["']|\*\*|\bresult\s*=|\bimport\b|["']/.test(n)) return `"${n}" is code, not a name: name it from its signals, like "RMS(OUT)", "OUT shifted 90°" or "IN + (OUT shifted 90°)"`;
  if (/^(expr|expression|trace|computed|calc|signal|result|new|untitled)\s*\d*$/i.test(n)) return `"${n}" says nothing: name it from its signals, like "RMS(OUT)" or "d/dt(OUT)"`;
  return undefined;
}
