/**
 * Input and output of the two field solvers Zhinü runs as separate programs for a board's parasitics (D0535):
 *
 * - **fasterhenry** (MIT, github.com/2AMLogic/fasterhenry, v0.2.0): resistance and inductance. Straight bars of
 *   rectangular cross-section between nodes; it reads the `.inp` text described in its own docs/fasthenry-compat.md and
 *   writes JSON. Zhinü never uses, ships or reads the source of M.I.T.'s FastHenry.
 * - **FasterCap** (LGPL-2.1 or later, github.com/ediloren/FasterCap): capacitance. Flat panels on conductor surfaces
 *   and on the boundaries between dielectrics; the text format is in its help (hlp/InputFile).
 *
 * Only text goes in and comes out, so neither program is linked or copied. Lengths here are metres (SI), unlike the
 * layout's nanometres. Portable (D0019): running them is the host's.
 */

/** A point in metres. */
export type P3 = readonly [number, number, number];

// ------------------------------------------------------------------------------------------- fasterhenry

export interface BarSegment {
  /** Indices into `nodes`. */
  a: number;
  b: number;
  /** Across the bar (metres): along `across`, and at right angles to it. */
  w: number;
  h: number;
  across?: P3;
  /** How many filaments the bar is cut into each way, and how much each is wider than its outer neighbour. */
  nw?: number;
  nh?: number;
  ratio?: number;
  /** Its own conductivity, S/m (a pad soldered all over is links that conduct far better than the copper). */
  sigma?: number;
  /** Bars of different groups don't act on each other magnetically when `couples` is given. */
  group?: string;
}

export interface BarProblem {
  nodes: P3[];
  segments: BarSegment[];
  /** Conductivity, S/m. */
  sigma: number;
  ports: { plus: number; minus: number }[];
  /** Pairs of groups that act on each other (a group always acts on itself); empty: none do; absent: everything does. */
  couples?: [string, string][];
}

const metres = (v: number) => {
  if (!Number.isFinite(v)) throw new Error("a length or a value that isn't a number went into the solver's input");
  return String(Number(v.toPrecision(12)));
};
const num = metres;

/**
 * The problem as fasterhenry's `.inp` text; `hz` is the one frequency (0 for direct current).
 * No `.equiv`: in v0.2.0 it moves the joined nodes to one place, so bars that end apart change shape (seen 2026-12-24 on
 * a bundle of parallel bars: 48 % too much inductance). Points that are one electrically are joined by links instead.
 */
export function writeBars(p: BarProblem, hz: number): string {
  const out = ["* written by Zhinü (D0535)", ".units m", `.default sigma=${num(p.sigma)}`];
  p.nodes.forEach(([x, y, z], i) => out.push(`N${i} x=${num(x)} y=${num(y)} z=${num(z)}`));
  p.segments.forEach((s, i) => {
    const more = [
      ...(s.nw ? [`nwinc=${s.nw}`] : []), ...(s.nh ? [`nhinc=${s.nh}`] : []),
      ...(s.ratio && s.ratio !== 1 ? [`rw=${num(s.ratio)}`, `rh=${num(s.ratio)}`] : []),
      ...(s.across ? [`wx=${num(s.across[0])}`, `wy=${num(s.across[1])}`, `wz=${num(s.across[2])}`] : []),
      ...(s.sigma ? [`sigma=${num(s.sigma)}`] : []),
      ...(s.group ? [`group=${s.group}`] : []),
    ];
    out.push(`E${i} N${s.a} N${s.b} w=${num(s.w)} h=${num(s.h)}${more.length ? ` ${more.join(" ")}` : ""}`);
  });
  if (p.couples) {
    const groups = new Set(p.segments.map((s) => s.group));
    if (groups.has(undefined)) throw new Error("a bar without a group can't be kept apart from the others");
    // Without a .couples line fasterhenry lets every group act on every other, so "none do" needs one too: between two
    // small bars far away that belong to nothing (seen 2026-12-25: a net that turned back under itself had 0 nH).
    if (!p.couples.length && groups.size > 1) {
      for (const [i, y] of [[0, 9], [1, 9.1]] as const) out.push(`NZ${2 * i} x=0 y=${y} z=0`, `NZ${2 * i + 1} x=0.001 y=${y} z=0`, `EZ${i} NZ${2 * i} NZ${2 * i + 1} w=0.0001 h=0.0001 group=alone_${i}`);
      out.push(".couples alone_0 alone_1");
    }
  }
  for (const c of p.couples ?? []) out.push(`.couples ${c[0]} ${c[1]}`);
  p.ports.forEach((t, i) => {
    if (t.plus === t.minus) throw new Error(`port ${i + 1} has both ends on the same point`);
    out.push(`.external N${t.plus} N${t.minus} p${i}`);
  });
  out.push(`.freq fmin=${num(hz)} fmax=${num(hz)} ndec=1`, ".end");
  return `${out.join("\n")}\n`;
}

export interface BarResult {
  hz: number;
  /** Ports × ports, ohms and henries (at 0 Hz the program gives no inductance: null). */
  r: number[][];
  l: number[][] | null;
}

/** Reads fasterhenry's JSON (its docs/output-formats.md, schema_version 1): impedances in ohms at each frequency. */
export function readBars(json: string, ports: number): BarResult {
  const j = JSON.parse(json) as { schema_version?: number; frequencies_hz?: number[]; impedance_ohm?: { re: number; im: number }[][][] };
  if (j.schema_version !== 1) throw new Error(`fasterhenry's result is format ${String(j.schema_version)}; this Zhinü reads format 1`);
  const hz = j.frequencies_hz?.[0], z = j.impedance_ohm?.[0];
  if (hz === undefined || z?.length !== ports || z.some((r) => r.length !== ports || r.some((v) => !Number.isFinite(v.re) || !Number.isFinite(v.im)))) throw new Error("fasterhenry's result can't be read");
  return { hz, r: z.map((row) => row.map((v) => v.re)), l: hz > 0 ? z.map((row) => row.map((v) => v.im / (2 * Math.PI * hz))) : null };
}

// --------------------------------------------------------------------------------------------- FasterCap

export interface Panel {
  /** Three or four corners in order, in one plane. */
  points: P3[];
}

export interface CapProblem {
  /** Conductors, each with its panels sorted by the dielectric that touches them. */
  conductors: { name: string; surfaces: { er: number; panels: Panel[] }[] }[];
  /** Boundaries between two dielectrics where there is no conductor; `above` is a point on the `erAbove` side of every panel. */
  boundaries?: { erAbove: number; erBelow: number; above: P3; panels: Panel[] }[];
}

/**
 * How FasterCap is run on a problem written by `writePanels`: no cutting finer of its own (-m), and how near two panels
 * must be to act on each other one by one rather than in groups (-d, times -m). Its rule for that compares with the
 * largest conductor's whole area, and weighs 1/distance² on a dielectric boundary against 1/distance on copper
 * (Autorefine.cpp, RefineCriteria and BuildSuperHierarchy), so it depends on the unit and on how much there is: the
 * problem is written with the height over the plane as 1 (`scale`), and the area taken out here. Left to cut by itself
 * it makes tens of thousands of panels at a track's edge on a dielectric and never ends (measured 2026-12-24).
 * -f0: it never writes its links to disk when memory is short.
 */
export function panelArgs(p: CapProblem, scale: number): string[] {
  const areaOf = (panels: Panel[]) => panels.reduce((s, { points: q }) => {
    let x = 0, y = 0, z = 0;
    for (let i = 1; i + 1 < q.length; i++) {
      const a = q[0]!, b = q[i]!, c = q[i + 1]!, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const, v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
      x += u[1] * v[2] - u[2] * v[1]; y += u[2] * v[0] - u[0] * v[2]; z += u[0] * v[1] - u[1] * v[0];
    }
    return s + Math.hypot(x, y, z) / 2;
  }, 0);
  const most = Math.max(...p.conductors.map((c) => c.surfaces.reduce((s, f) => s + areaOf(f.panels), 0)), ...(p.boundaries ?? []).map((f) => areaOf(f.panels)));
  return ["-b", "-m1e32", `-d${(LINKS / (most * scale * scale) / 1e32).toExponential(3)}`, "-ap", "-g", "-f0"];
}
const LINKS = 0.006;

/** The problem as one FasterCap input file. Conductors are named c0, c1, … (names of nets may hold anything). */
export function writePanels(p: CapProblem, scale: number): string {
  const num = (v: number) => metres(v * scale);
  const main: string[] = ["* written by Zhinü (D0535)"];
  const files: string[] = [];
  let n = 0;
  const file = (id: string, panels: Panel[]) => {
    const name = `s${n++}.txt`;
    files.push(`File ${name}`, `* ${id}`, ...panels.flatMap(({ points: q }) => {
      if (q.length !== 3 && q.length !== 4) throw new Error("a panel has three or four corners");
      const line = (kind: string, c: P3[]) => `${kind} ${id} ${c.map((v) => v.map(num).join(" ")).join("  ")}`;
      if (q.length === 3) return [line("T", q)];
      // Only rectangles go as four corners: on others FasterCap's own cutting into triangles can put two in one place,
      // and it then never ends (seen 2026-12-24). The shorter diagonal makes the better triangles.
      const len = (i: number, j: number) => Math.hypot(q[i]![0] - q[j]![0], q[i]![1] - q[j]![1], q[i]![2] - q[j]![2]), a = len(0, 2), b = len(1, 3);
      const flat = Math.abs(len(0, 1) - len(2, 3)) + Math.abs(len(1, 2) - len(3, 0)) < 1e-6 * a;
      if (flat && Math.abs(a - b) < 1e-6 * a) return [line("Q", q)];
      return a <= b ? [line("T", [q[0]!, q[1]!, q[2]!]), line("T", [q[0]!, q[2]!, q[3]!])] : [line("T", [q[0]!, q[1]!, q[3]!]), line("T", [q[1]!, q[2]!, q[3]!])];
    }), "End");
    return name;
  };
  p.conductors.forEach((c, i) => {
    const used = c.surfaces.filter((s) => s.panels.length);
    used.forEach((s, k) => main.push(`C ${file(`c${i}`, s.panels)} ${metres(s.er)} 0 0 0${k + 1 < used.length ? " +" : ""}`));
  });
  for (const b of p.boundaries ?? []) if (b.panels.length && b.erAbove !== b.erBelow) main.push(`D ${file("d", b.panels)} ${metres(b.erAbove)} ${metres(b.erBelow)} 0 0 0 ${b.above.map(num).join(" ")}`);
  return `${[...main, "End", ...files].join("\n")}\n`;
}

export interface CapResult {
  /** Maxwell's capacitance matrix in farads, in the order of the problem's conductors; made symmetric. */
  c: number[][];
  /** How far apart its two answers for each pair are (this one from that one, and that one from this one), halved. */
  apart: number[][];
  /** The last change the program saw between two meshes (0.01 = 1 %); undefined when it made only one. */
  lastChange?: number;
  panels?: number;
  memoryKB?: number;
}

/** Reads the last capacitance matrix FasterCap printed. */
export function readPanels(said: string, count: number, scale: number): CapResult {
  const at = said.lastIndexOf("Capacitance matrix is:");
  // It says its time and memory last of all: without them it was cut off, and a matrix before that is no answer.
  if (at >= 0 && !/Total time:/.test(said.slice(at))) throw new Error("FasterCap ended before it was done");
  if (at < 0) throw new Error(`FasterCap gave no result: ${said.trim().split("\n").slice(-3).join(" ").slice(0, 300) || "it said nothing"}`);
  const lines = said.slice(at).split(/\r?\n/).slice(1);
  const dim = /Dimension\s+(\d+)\s*x\s*(\d+)/.exec(lines[0] ?? "");
  if (Number(dim?.[1]) !== count) throw new Error(`FasterCap gave ${dim?.[1] ?? "no"} conductors, ${count} were asked for`);
  const rows: number[][] = Array.from({ length: count }, () => []);
  for (const line of lines.slice(1, 1 + count)) {
    const w = line.trim().split(/\s+/);
    // "g3_c2": the program's own group number, then the name it was given.
    const id = /^(?:g\d+_)?c(\d+)$/.exec(w[0] ?? "");
    const v = w.slice(1).map(Number);
    if (!id || v.length !== count || v.some((x) => !Number.isFinite(x))) throw new Error(`FasterCap's result can't be read: ${line.slice(0, 120)}`);
    rows[Number(id[1])] = v;
  }
  if (rows.some((r) => r.length !== count)) throw new Error("FasterCap's result is missing a conductor");
  const c = rows.map((r, i) => r.map((v, j) => (v + rows[j]![i]!) / 2 / scale));
  const apart = rows.map((r, i) => r.map((v, j) => Math.abs(v - rows[j]![i]!) / 2 / scale));
  const change = /difference between capacitance[^:]*:\s*([\d.eE+-]+)/g;
  let last: number | undefined;
  for (const m of said.matchAll(change)) last = Number(m[1]);
  const panels = Number(/Number of panels after refinement:\s*(\d+)/.exec(said.slice(at))?.[1]);
  const mem = Number(/Total allocated memory:\s*(\d+)/.exec(said)?.[1]);
  return { c, apart, ...(last !== undefined ? { lastChange: last } : {}), ...(panels ? { panels } : {}), ...(mem ? { memoryKB: mem } : {}) };
}
