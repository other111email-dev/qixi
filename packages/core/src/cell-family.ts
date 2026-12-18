/**
 * What a family from a datasheet needs beyond a domain (library format v3, batch 18 item 9, Zhinü D0386):
 * preferred-number series (E3 … E192), resistance written as RKM code, the MPN for a point (the cell's `mpn`
 * template) and the data that holds for a point (the cell's `data` table).
 *
 * Portable (D0019).
 */
import { parseValue } from "./debug-sim.ts";
import type { CellParameter, CellRef, LibraryCell } from "./library.ts";

// ---------- Preferred numbers (IEC 60063) ----------

/**
 * E192, three significant digits (IEC 60063). From memory (claude-opus-5-5), not read from the standard here;
 * cell-family.test.ts checks it against its own structure: 192 values, every second one is E96 (and E96's
 * printed list), every fourth E48. E24 and below are two-digit series of their own (not every n-th E192).
 */
const E192 = [
  100, 101, 102, 104, 105, 106, 107, 109, 110, 111, 113, 114, 115, 117, 118, 120, 121, 123, 124, 126, 127, 129, 130, 132, 133, 135, 137, 138, 140, 142, 143, 145,
  147, 149, 150, 152, 154, 156, 158, 160, 162, 164, 165, 167, 169, 172, 174, 176, 178, 180, 182, 184, 187, 189, 191, 193, 196, 198, 200, 203, 205, 208, 210, 213,
  215, 218, 221, 223, 226, 229, 232, 234, 237, 240, 243, 246, 249, 252, 255, 258, 261, 264, 267, 271, 274, 277, 280, 284, 287, 291, 294, 298, 301, 305, 309, 312,
  316, 320, 324, 328, 332, 336, 340, 344, 348, 352, 357, 361, 365, 370, 374, 379, 383, 388, 392, 397, 402, 407, 412, 417, 422, 427, 432, 437, 442, 448, 453, 459,
  464, 470, 475, 481, 487, 493, 499, 505, 511, 517, 523, 530, 536, 542, 549, 556, 562, 569, 576, 583, 590, 597, 604, 612, 619, 626, 634, 642, 649, 657, 665, 673,
  681, 690, 698, 706, 715, 723, 732, 741, 750, 759, 768, 777, 787, 796, 806, 816, 825, 835, 845, 856, 866, 876, 887, 898, 909, 920, 931, 942, 953, 965, 976, 988,
];
const E24 = [10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91];
const every = (xs: number[], n: number) => xs.filter((_, i) => i % n === 0);

export type ESeries = NonNullable<CellParameter["series"]>;
export const E_SERIES: Record<ESeries, number[]> = {
  E3: every(E24, 8), E6: every(E24, 4), E12: every(E24, 2), E24,
  E48: every(E192, 4), E96: every(E192, 2), E192,
};
export const isESeries = (s: string): s is ESeries => s in E_SERIES;

/** Whether a value (as written: "4k7", "4.75k", "100") is a number of the series, in any decade. */
export function inSeries(value: string | number, series: ESeries): boolean {
  const v = typeof value === "number" ? value : parseValue(value);
  if (v === undefined || !(v > 0)) return false;
  const list = E_SERIES[series];
  const digits = list[0]! >= 100 ? 3 : 2;
  // The mantissa in [10^(d-1), 10^d): 4750 → 475 (three digits), 4700 → 47 (two).
  let m = v / 10 ** (Math.floor(Math.log10(v)) - (digits - 1));
  if (m >= 10 ** digits * (1 - 1e-9)) m /= 10; // log10 of 999.9999… rounding up a decade
  if (m < 10 ** (digits - 1) * (1 - 1e-9)) m *= 10;
  return list.some((x) => Math.abs(x - m) <= 1e-6 * x);
}

// ---------- RKM code (IEC 60062) ----------

/** A resistance as RKM code, the way ordering codes write it: 4.7 kΩ → 4K7, 100 kΩ → 100K, 10 Ω → 10R, 0.47 Ω → R47, 1 MΩ → 1M. */
export function rkm(ohms: number): string {
  if (!(ohms >= 0) || !Number.isFinite(ohms)) throw new Error(`can't write ${ohms} Ω as RKM code`);
  const [mult, letter] = ohms >= 1e9 ? [1e9, "G"] : ohms >= 1e6 ? [1e6, "M"] : ohms >= 1e3 ? [1e3, "K"] : [1, "R"];
  const m = Number((ohms / mult).toPrecision(4));
  const s = String(m);
  if (!s.includes(".")) return `${s}${letter}`;
  const [a, b] = s.split(".");
  return `${a === "0" ? "" : a}${letter}${b}`;
}

// ---------- The MPN for a point ----------

const sameValue = (a: string, b: string) => {
  const x = parseValue(a), y = parseValue(b);
  if (x !== undefined && y !== undefined) return Math.abs(x - y) <= 1e-9 * Math.max(Math.abs(x), Math.abs(y));
  return a.trim().toLowerCase() === b.trim().toLowerCase();
};

/** The MPN of a point (the cell's `mpn` template), or why there is none for it. */
export function cellMpn(cell: Pick<LibraryCell, "mpn" | "parameters">, inputs: Record<string, string>): { mpn?: string; why?: string } {
  const t = cell.mpn;
  if (!t) return { why: "no MPN template" };
  const missing: string[] = [];
  const out = t.template.replace(/\{([A-Za-z_][\w.]*)\}/g, (_, name: string) => {
    const f = t.fields[name] ?? (cell.parameters[name] ? { from: [name] } : undefined);
    if (!f) return missing.push(`the template names ${name}, which is neither a field nor an input`), "";
    const vals = f.from.map((p) => inputs[p]);
    const gone = f.from.filter((_, i) => vals[i] === undefined);
    if (gone.length) return missing.push(`${gone.join(", ")} not picked`), "";
    const vs = vals as string[];
    if (f.codes) {
      // The most specific key wins (fewest `*`): saved cells sort their keys, so order can't decide.
      const wild = (k: string) => k.split(",").filter((x) => x.trim() === "*").length;
      const hit = Object.entries(f.codes).filter(([k]) => {
        const parts = k.split(",").map((x) => x.trim());
        return parts.length === vs.length && parts.every((x, i) => x === "*" || sameValue(x, vs[i]!));
      }).sort((a, b) => wild(a[0]) - wild(b[0]))[0];
      if (!hit) return missing.push(`no ${name} code for ${f.from.map((p, i) => `${p} ${vs[i]}`).join(", ")}`), "";
      return hit[1];
    }
    if (f.format === "rkm") {
      const v = parseValue(vs[0]!);
      if (v === undefined) return missing.push(`${f.from[0]} ${vs[0]} isn't a value`), "";
      return rkm(v);
    }
    return vs.join("");
  });
  return missing.length ? { why: missing.join("; ") } : { mpn: out };
}

// ---------- Data for a point ----------

export interface PointDatum {
  name: string;
  label: string;
  unit?: string;
  value: string;
  ref?: CellRef;
}

const matches = (when: Record<string, string | string[]>, inputs: Record<string, string>) =>
  Object.entries(when).every(([k, w]) => inputs[k] !== undefined && (Array.isArray(w) ? w : [w]).some((x) => sameValue(x, inputs[k]!)));

/** The data that holds for a point: every matching row, the more specific (more inputs named) over the less. */
export function cellData(cell: Pick<LibraryCell, "data">, inputs: Record<string, string>): PointDatum[] {
  const d = cell.data;
  if (!d) return [];
  const rows = d.rows.map((r, i) => ({ r, i })).filter(({ r }) => matches(r.when, inputs)).sort((a, b) => Object.keys(a.r.when).length - Object.keys(b.r.when).length || a.i - b.i);
  const got = new Map<string, { value: string; ref?: CellRef }>();
  for (const { r } of rows) for (const [k, v] of Object.entries(r.values)) got.set(k, { value: v, ...(r.ref ? { ref: r.ref } : {}) });
  const order = [...d.columns.map((c) => c.name), ...[...got.keys()].filter((k) => !d.columns.some((c) => c.name === k))];
  return order.filter((k) => got.has(k)).map((k) => {
    const c = d.columns.find((x) => x.name === k);
    return { name: k, label: c?.label ?? k, ...(c?.unit ? { unit: c.unit } : {}), ...got.get(k)! };
  });
}

/** A choice as people see it: its label when the parameter gives one, else the value with its unit. */
export const choiceLabel = (def: Pick<CellParameter, "labels" | "unit">, value: string): string => def.labels?.[value] ?? (def.unit && /^[-+]?[\d.]+$/.test(value) ? `${value} ${def.unit}` : value);
