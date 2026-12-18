/**
 * S-expression parser for KiCad files (.kicad_sch, .kicad_sym, netlists, …).
 *
 * KiCad's dialect: lists in parentheses, bare atoms (symbols and numbers),
 * and double-quoted strings with backslash escapes.
 */

export type SExpr = SList | SAtom;
export interface SList {
  type: "list";
  items: SExpr[];
  /** Offsets of this list in the parsed text: text.slice(start, end) is its original form. */
  start?: number;
  end?: number;
  /** Skipped while parsing (`parseSExpr`'s `skip`): only its head is here; `text.slice(start, end)` is all of it. */
  skipped?: true;
}
export interface SAtom {
  type: "atom";
  value: string;
  quoted: boolean;
}

export class SExprError extends Error {}

/**
 * `skip`: lists with these heads (at any depth) are passed over without building them, kept as a stub with
 * their head, offsets and `skipped` (e.g. a board's zone fills, most of a big `.kicad_pcb`).
 */
export function parseSExpr(text: string, opts: { skip?: ReadonlySet<string> } = {}): SList {
  const skip = opts.skip?.size ? opts.skip : undefined;
  let i = 0;
  const n = text.length;
  const stack: SList[] = [];
  let root: SList | undefined;
  let nextBackslash = -1;

  const skipSpace = () => {
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) i++;
      else break;
    }
  };

  while (true) {
    skipSpace();
    if (i >= n) break;
    const c = text[i]!;
    if (c === "(") {
      if (skip && stack.length) {
        const stub = skipList(text, i, skip);
        if (stub) {
          stack[stack.length - 1]!.items.push(stub);
          i = stub.end!;
          continue;
        }
      }
      const list: SList = { type: "list", items: [], start: i };
      if (stack.length) stack[stack.length - 1]!.items.push(list);
      else if (root) throw new SExprError(`Unexpected second top-level list at offset ${i}`);
      else root = list;
      stack.push(list);
      i++;
    } else if (c === ")") {
      if (!stack.length) throw new SExprError(`Unbalanced ')' at offset ${i}`);
      stack.pop()!.end = i + 1;
      i++;
    } else {
      const top = stack[stack.length - 1];
      if (!top) throw new SExprError(`Atom outside of a list at offset ${i}`);
      if (c === '"') {
        i++;
        // Fast path: copy runs between escapes with slice instead of char by char.
        let s = "";
        while (true) {
          // The next backslash is cached: searching to the end of a large file for every string is quadratic.
          if (nextBackslash < i) {
            nextBackslash = text.indexOf("\\", i);
            if (nextBackslash < 0) nextBackslash = n;
          }
          const q = text.indexOf('"', i), b = nextBackslash < n ? nextBackslash : -1;
          if (q < 0) throw new SExprError("Unterminated string");
          if (b < 0 || q < b) {
            s += text.slice(i, q);
            i = q + 1;
            break;
          }
          s += text.slice(i, b);
          const e = text[b + 1];
          s += e === "n" ? "\n" : e === "t" ? "\t" : e === "r" ? "\r" : (e ?? "");
          i = b + 2;
        }
        top.items.push({ type: "atom", value: s, quoted: true });
      } else {
        const start = i;
        while (i < n) {
          const ch = text.charCodeAt(i);
          if (ch === 40 || ch === 41 || ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 34) break;
          i++;
        }
        top.items.push({ type: "atom", value: text.slice(start, i), quoted: false });
      }
    }
  }
  if (stack.length) throw new SExprError("Unbalanced '(' at end of input");
  if (!root) throw new SExprError("Empty input");
  return root;
}

/** The list at `at` (its "(") as a stub if its head is in `skip`, scanned to its matching ")" (strings respected). */
function skipList(text: string, at: number, skip: ReadonlySet<string>): SList | undefined {
  const n = text.length;
  let i = at + 1;
  while (i < n && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9 || text.charCodeAt(i) === 10 || text.charCodeAt(i) === 13)) i++;
  const h = i;
  while (i < n) {
    const ch = text.charCodeAt(i);
    if (ch === 40 || ch === 41 || ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 34) break;
    i++;
  }
  const name = text.slice(h, i);
  if (!name || !skip.has(name)) return undefined;
  let depth = 1;
  while (i < n && depth) {
    const ch = text.charCodeAt(i++);
    if (ch === 40) depth++;
    else if (ch === 41) depth--;
    else if (ch === 34) {
      // A string: to its closing quote, past escaped ones.
      while (i < n && text.charCodeAt(i) !== 34) i += text.charCodeAt(i) === 92 ? 2 : 1;
      i++;
    }
  }
  if (depth) throw new SExprError("Unbalanced '(' at end of input");
  return { type: "list", items: [{ type: "atom", value: name, quoted: false }], start: at, end: i, skipped: true };
}

// ---- Writing ----

/** Build helpers: L("at", 1, 2) → (at 1 2); S("x") → quoted string; A("yes") → bare atom. */
export const S = (value: string): SAtom => ({ type: "atom", value, quoted: true });
export const A = (value: string | number): SAtom => ({ type: "atom", value: formatNumber(value), quoted: false });
export function L(name: string, ...items: (SExpr | string | number | undefined)[]): SList {
  return {
    type: "list",
    items: [A(name), ...items.filter((x) => x !== undefined).map((x) => (typeof x === "object" ? x : A(x)))],
  };
}

function formatNumber(v: string | number): string {
  if (typeof v === "string") return v;
  // KiCad uses up to 4 decimals for mm; avoid float noise like 12.700000000000001.
  return String(Math.round(v * 10_000) / 10_000);
}

function quote(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
}

/** Serialize with KiCad-style tab indentation (short lists of atoms stay on one line). */
export function printSExpr(e: SExpr, indent = 0): string {
  if (e.type === "atom") return e.quoted ? quote(e.value) : e.value;
  const pad = "\t".repeat(indent);
  const atoms = e.items.every((x) => x.type === "atom");
  if (atoms) return `${pad}(${e.items.map((x) => printSExpr(x)).join(" ")})`;
  const parts: string[] = [];
  let line = `${pad}(`;
  let i = 0;
  for (; i < e.items.length && e.items[i]!.type === "atom"; i++) line += (i ? " " : "") + printSExpr(e.items[i]!);
  parts.push(line);
  for (; i < e.items.length; i++) {
    const x = e.items[i]!;
    parts.push(x.type === "atom" ? `${pad}\t${printSExpr(x)}` : printSExpr(x, indent + 1));
  }
  parts.push(`${pad})`);
  return parts.join("\n");
}

// ---- Helpers for walking KiCad trees ----

export const isList = (e: SExpr | undefined): e is SList => e?.type === "list";

/** The first atom of a list, e.g. "symbol" for (symbol …). */
export function head(l: SList): string | undefined {
  const h = l.items[0];
  return h?.type === "atom" ? h.value : undefined;
}

/** Direct child lists with the given head. */
export function children(l: SList, name: string): SList[] {
  return l.items.filter((e): e is SList => isList(e) && head(e) === name);
}

export function child(l: SList, name: string): SList | undefined {
  return l.items.find((e): e is SList => isList(e) && head(e) === name);
}

/** The atom at position `i` (1 = first argument after the head). */
export function atom(l: SList | undefined, i = 1): string | undefined {
  const e = l?.items[i];
  return e?.type === "atom" ? e.value : undefined;
}

export function num(l: SList | undefined, i = 1): number {
  const v = atom(l, i);
  const x = v === undefined ? NaN : Number(v);
  if (!Number.isFinite(x)) throw new SExprError(`Expected a number at position ${i} of (${l ? head(l) : "?"} …)`);
  return x;
}

/** Bare flag atoms after the head, e.g. `hide` in old-style (pin … hide). */
export function hasFlag(l: SList, flag: string): boolean {
  return l.items.some((e, i) => i > 0 && e.type === "atom" && !e.quoted && e.value === flag);
}

/** (name yes|no) booleans; also accepts a bare (name) as true. */
export function yesNo(l: SList, name: string, dflt: boolean): boolean {
  const c = child(l, name);
  if (!c) return dflt;
  const v = atom(c);
  return v === undefined ? true : v === "yes";
}
