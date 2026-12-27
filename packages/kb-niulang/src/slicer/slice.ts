/**
 * One slice with Cura's engine (Qixi Q0094): the mesh and every setting's value in, the time, filament and layers back.
 * A program of its own, as a job (it shows in the jobs, can be stopped, has a time limit), in a temporary folder that
 * goes when it ends, the G-code with it, once its lines are read for the 3D window, unless a place to keep it is given.
 */
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import { SLICE_KINDS, type SliceLayers } from "@niulang/core";
import { withoutKbEnv } from "@zhinu/core";
import { type JobOwner, jobs } from "@zhinu/server/jobs";
import type { Bed, Resolved } from "./cura-profiles.ts";
import { type CuraReady, SLICE_DIR } from "./find.ts";

export const SLICE_MS = 10 * 60_000;

export interface Sliced {
  /** Cura's estimate, seconds. */
  seconds: number;
  /** mm³, as the engine counts it. */
  filament: number;
  /** The part's layers, and a raft's under them. */
  layers: number;
  raft: number;
  /** The highest the print goes, mm above the bed (raft included). */
  top?: number;
  /** From where to where plastic is laid, raft and brim included, as the printer counts. */
  laid?: LaidBox;
  warnings: string[];
  /** Whether the kept G-code's top has the real values. */
  headKnown?: boolean;
  /** Where plastic is laid, on the bed; when asked for. */
  paths?: LaidPaths | undefined;
}
export interface LaidBox { lo: [number, number, number]; hi: [number, number, number]; /** What is pushed out while laying, mm of filament. */ length: number; /** Some of it is beside or above the bed asked about. */ off: boolean }
/** `SliceLayers` still on the bed, and the height of the part's lowest point there. */
export type LaidPaths = Pick<SliceLayers, "layers" | "raft" | "unit" | "points" | "times"> & { bottom: number };
/** More than this many points aren't drawn: about 110 MB in the browser. */
export const MOST_POINTS = 1_500_000;

const settingArgs = (o: Record<string, string>) => Object.entries(o).flatMap(([k, v]) => ["-s", `${k}=${v}`]);

/**
 * The engine's arguments (`CuraEngine help`, 5.8.1): general settings, then the extruder's (-e0), then each body by itself
 * with its own, as Cura's window hands them over: joined into one mesh, bodies that touch overlap. Every setting is
 * given, so none is left at the engine's bare default. The bodies' coordinates are from the bed's middle, for either kind
 * of printer: the engine adds half the bed itself where the zero is in a corner. Not `center_object`, which would move
 * each body to the middle by itself.
 */
export function engineArgs(r: Pick<Resolved, "global" | "extruder">, resources: string, stls: readonly string[], out: string): string[] {
  return ["slice", "-p", "-m2", "-d", `${join(resources, "definitions")}:${join(resources, "extruders")}`, "-j", join(resources, "definitions", "fdmprinter.def.json"),
    ...settingArgs(r.global), "-e0", ...settingArgs(r.extruder), "-o", out, "-e0", ...stls.flatMap((stl) => ["-l", stl, ...settingArgs({ center_object: "False", extruder_nr: "0" })])];
}

/** What the engine said at the end. */
export function readSaid(said: string): Pick<Sliced, "seconds" | "filament" | "warnings"> | undefined {
  const last = (re: RegExp) => { const m = [...said.matchAll(re)].at(-1); return m ? Number(m[1]) : undefined; };
  const seconds = last(/Print time \(s\):\s*(\d+)/g), filament = last(/Filament \(mm\^3\):\s*(\d+)/g);
  if (seconds === undefined || filament === undefined) return undefined;
  const warnings = [...new Set([...said.matchAll(/^\[[^\]]*\] \[(?:warning|error|critical)\] (.+)$/gm)].map((m) => m[1]!.trim().replace(/[.!]+$/, "")).filter((w) => !/has no \[default_\]value/.test(w)))];
  return { seconds, filament, warnings: warnings.slice(0, 10).map((w) => w.slice(0, 300)) };
}

const SAID = Object.fromEntries(["X", "Y", "Z", "E", "F"].map((k) => [k, new RegExp(` ${k}(-?[\\d.]+)`)])) as Record<"X" | "Y" | "Z" | "E" | "F", RegExp>;
/** A move of a G-code line: where it ends, and whether it lays plastic down. E counts up (`M82`) or is said for each move (`M83`). */
export class Moves {
  x = 0; y = 0; z = 0;
  /** Where the last move began. */
  fromX = 0; fromY = 0; fromZ = 0;
  /** How long the move takes at its speed, seconds: no speeding up or slowing down, which only the slicer's own times have. */
  seconds = 0;
  private e = 0;
  private f = 0;
  private each = false;
  /** Whether the line moves anything; `lays` then says if plastic is laid down on the way. */
  take(line: string): boolean {
    const code = /^[GM]\d+/.exec(line)?.[0];
    if (code === "M83") this.each = true;
    if (code === "M82") this.each = false;
    if (!code || !/^G(0|1|2|3|92)$/.test(code)) return false;
    const said = (k: keyof typeof SAID) => { const m = SAID[k].exec(line); return m ? Number(m[1]) : undefined; };
    const E = said("E"), out = E !== undefined && code !== "G92" ? (this.each ? E : E - this.e) : 0;
    if (E !== undefined) this.e = E;
    [this.fromX, this.fromY, this.fromZ] = [this.x, this.y, this.z];
    this.x = said("X") ?? this.x; this.y = said("Y") ?? this.y; this.z = said("Z") ?? this.z;
    this.out = out;
    this.f = said("F") ?? this.f;
    const far = code === "G92" ? 0 : Math.hypot(this.x - this.fromX, this.y - this.fromY, this.z - this.fromZ) || Math.abs(out);
    this.seconds = this.f > 0 ? (far * 60) / this.f : 0;
    this.lays = out > 1e-9 && (this.x !== this.fromX || this.y !== this.fromY);
    return true;
  }
  lays = false;
  /** Filament pushed out (below 0: pulled back), mm. */
  out = 0;
}

/** Counts the layers in a G-code file of Cura's (a raft's have numbers below 0) and measures what is laid in them, against `bed`. */
export async function readLayers(file: string, bed?: Bed): Promise<Pick<Sliced, "layers" | "raft" | "top" | "laid">> {
  let layers = 0, raft = 0, inside = false;
  const m = new Moves(), lo: LaidBox["lo"] = [Infinity, Infinity, Infinity], hi: LaidBox["hi"] = [-Infinity, -Infinity, -Infinity];
  let off = false, length = 0;
  // A thousandth is what the file is written to.
  const E = 0.001, mx = bed?.middle ? 0 : (bed?.x ?? 0) / 2, my = bed?.middle ? 0 : (bed?.y ?? 0) / 2;
  const beside = (b: Bed, x: number, y: number) => (b.round ? Math.hypot((x - mx) / (b.x / 2 + E), (y - my) / (b.y / 2 + E)) > 1 : Math.abs(x - mx) > b.x / 2 + E || Math.abs(y - my) > b.y / 2 + E);
  for await (const line of createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity })) {
    const l = /^;LAYER:(-?\d+)/.exec(line);
    if (l) { inside = true; if (Number(l[1]) < 0) raft++; else layers++; continue; }
    // A layer's time stands at its end: after the last one comes the printer's end code.
    if (line.startsWith(";TIME_ELAPSED:")) { inside = false; continue; }
    if (!m.take(line) || !inside || !m.lays) continue;
    length += m.out;
    for (const [x, y, z] of [[m.fromX, m.fromY, m.fromZ], [m.x, m.y, m.z]] as const) {
      [x, y, z].forEach((v, k) => { if (v < lo[k]!) lo[k] = v; if (v > hi[k]!) hi[k] = v; });
      if (bed && !off) off = beside(bed, x, y) || z > bed.z + E;
    }
  }
  return { layers, raft, ...(hi[2] > -Infinity ? { top: hi[2], laid: { lo, hi, length, off } } : {}) };
}

const HEAD: Record<string, (v: HeadValues) => string> = {
  TIME: (v) => String(v.seconds), "Filament used": (v) => ` ${six(v.metres)}m`,
  ...Object.fromEntries(["X", "Y", "Z"].flatMap((a, k) => [[`MIN${a}`, (v: HeadValues) => six(v.laid.lo[k]!)], [`MAX${a}`, (v: HeadValues) => six(v.laid.hi[k]!)]])),
};
export interface HeadValues { seconds: number; metres: number; laid: Pick<LaidBox, "lo" | "hi">; /** What the engine calls each body (its file) and its own name. */ names: Record<string, string> }
/** As C++ writes a number: six figures, no zeros behind. */
const six = (v: number) => String(Number(v.toPrecision(6)));
/**
 * A copy of a G-code file with the lines at its top filled in, which a printer's screen may show: run without its window,
 * the engine writes them before it knows (`;TIME:6666`, `;Filament used: 0m`, `;MINX:2.14748e+06`; gcodeExport.cpp
 * getFileHeader), and names each body by its file. False when something at the top is still not known, as for a kind of
 * printer whose head is another one.
 */
export async function fillHead(from: string, to: string, v: HeadValues): Promise<boolean> {
  let head = true, known = true;
  const lines = createInterface({ input: createReadStream(from, "utf8"), crlfDelay: Infinity });
  await pipeline(async function* () {
    for await (const line of lines) {
      let l = line;
      if (head) {
        if (!l) continue; // Cura leaves the empty line out
        if (!l.startsWith(";")) head = false;
        const k = /^;([^:]+):/.exec(l)?.[1];
        if (k && Object.hasOwn(HEAD, k)) l = `;${k}:${HEAD[k]!(v)}`;
        else if (head && /:\s*(6666|-?2\.14748e\+0[69]|-?2147483(\.\d*)?)\s*$/.test(l)) known = false;
      }
      const body = l.startsWith(";MESH:") ? v.names[l.slice(6)] : undefined;
      yield `${body === undefined ? l : `;MESH:${body.replace(/[\r\n]+/g, " ")}`}\n`;
    }
  }, createWriteStream(to));
  return known;
}

/** Cura's `;TYPE:` words (LayerPlan / gcodeExport of CuraEngine 5.8.1), as `SLICE_KINDS`, and the setting that gives their width. */
const KINDS: Record<string, [(typeof SLICE_KINDS)[number], string]> = {
  "WALL-OUTER": ["outer wall", "wall_line_width_0"], "WALL-INNER": ["inner wall", "wall_line_width_x"], SKIN: ["top and bottom", "skin_line_width"], FILL: ["infill", "infill_line_width"],
  SUPPORT: ["support", "support_line_width"], "SUPPORT-INTERFACE": ["support", "support_interface_line_width"], SKIRT: ["raft, brim or skirt", "skirt_brim_line_width"], "PRIME-TOWER": ["support", "prime_tower_line_width"],
};

/**
 * The lines of a G-code file of Cura's: each move that pushes filament out while it goes somewhere, by layer and kind.
 * Widths are the ones set for that kind, as the file has none. When each point is reached: the moves' lengths and speeds,
 * travel and pulling back too, stretched to the time the slicer writes at the layer's end (`;TIME_ELAPSED`), else to `seconds`.
 */
export async function readPaths(file: string, r: Pick<Resolved, "global" | "extruder">, seconds: number, most = MOST_POINTS): Promise<LaidPaths | undefined> {
  const set = (k: string) => { const v = Number(r.extruder[k] ?? r.global[k]); return Number.isFinite(v) && v > 0 ? v : undefined; };
  const line = set("line_width") ?? set("machine_nozzle_size");
  const layers: (SliceLayers["layers"][number] & { n: number; at?: number; /** Its first point, its moves' seconds, and the slicer's time at its end. */ first: number; own: number; end?: number })[] = [], xy: number[] = [], when: number[] = [];
  const m = new Moves();
  let type = "", open = false, far = 0;
  let layer: (typeof layers)[number] | undefined;
  for await (const l of createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity })) {
    if (l.startsWith(";")) {
      const n = /^;LAYER:(-?\d+)/.exec(l), t = /^;TYPE:(.+)/.exec(l);
      if (n) layers.push(layer = { n: Number(n[1]), z: 0, height: 0, runs: [], until: 0, first: when.length, own: 0 });
      const end = /^;TIME_ELAPSED:([\d.]+)/.exec(l);
      // What comes after the last layer's time is the printer's end code.
      if (end && layer) { layer.end = Number(end[1]); layer = undefined; }
      if (t) type = t[1]!.trim();
      if (n || t) open = false;
      continue;
    }
    if (!m.take(l)) continue;
    const { fromX: x, fromY: y, fromZ: z, x: X, y: Y, z: Z } = m, since = layer?.own ?? 0;
    if (layer) layer.own += m.seconds;
    if (m.lays && layer) {
      layer.at ??= Z;
      if (!open) {
        const [kind, width] = layer.n < 0 ? ["raft, brim or skirt" as const, "support_line_width"] : KINDS[type] ?? ["infill" as const, "line_width"];
        const w = set(width) ?? line;
        if (w === undefined) return undefined;
        layer.runs.push(SLICE_KINDS.indexOf(kind), w, 1);
        xy.push(x, y);
        when.push(since);
        far = Math.max(far, Math.abs(x), Math.abs(y));
        open = true;
      }
      layer.runs[layer.runs.length - 1]!++;
      xy.push(X, Y);
      when.push(layer.own);
      far = Math.max(far, Math.abs(X), Math.abs(Y));
      if (xy.length > 2 * most) return undefined;
    } else if (X !== x || Y !== y || Z !== z) open = false;
  }
  const laid = layers.filter((l) => l.at !== undefined), raft = laid.filter((l) => l.n < 0).length;
  if (!laid.length || raft === laid.length) return undefined;
  // Layers without the slicer's own time share what is left of the whole.
  const all = layers.reduce((n, l) => n + l.own, 0);
  let until = 0;
  const times = Buffer.alloc(2 * when.length);
  layers.forEach((l, i) => {
    until = l.end ?? until + (all > 0 ? (seconds * l.own) / all : 0);
    l.until = +until.toFixed(2);
    for (let k = l.first, to = layers[i + 1]?.first ?? when.length; k < to; k++) times.writeUInt16LE(l.own > 0 ? Math.round((65535 * when[k]!) / l.own) : 0, 2 * k);
  });
  const surface = set("raft_surface_layers") ?? 0;
  laid.forEach((l, i) => {
    l.z = l.at!;
    // The part's first layer lies on a raft with a gap under it, so its height is the one set, not the step up to it.
    const step = l.z - (laid[i - 1]?.z ?? 0), first = i === raft ? set("layer_height_0") : undefined;
    l.height = first !== undefined ? Math.min(first, step > 0 ? step : first) : step > 0 ? step : set("layer_height") ?? 0.1;
    if (l.n < 0) {
      const w = set(i === 0 ? "raft_base_line_width" : i >= raft - surface ? "raft_surface_line_width" : "raft_interface_line_width");
      if (w !== undefined) for (let k = 1; k < l.runs.length; k += 3) l.runs[k] = w;
    }
  });
  // 0.01 mm where the bed allows it in 16 bits (327 mm each way), coarser on a bigger one.
  const unit = Math.max(0.01, Math.ceil(far / 32.767) / 1000), points = Buffer.alloc(xy.length * 2);
  xy.forEach((v, i) => points.writeInt16LE(Math.round(v / unit), 2 * i));
  const r4 = (v: number) => +v.toFixed(4), b = laid[raft]!;
  return { layers: laid.map((l) => ({ z: r4(l.z), height: r4(l.height), runs: l.runs, until: l.until })), raft, unit, points: points.toString("base64"), times: times.toString("base64"), bottom: b.z - b.height };
}

/** A body for the engine: its triangles from the bed's middle, standing on it. */
export interface Body { name: string; stl: Uint8Array }

export async function slice(cura: CuraReady, r: Resolved, bodies: readonly Body[], who: JobOwner, paths = false, on: { before?: () => void; started?: (job: string) => void; /** Where the finished G-code goes; else it is thrown away. */ keep?: string } = {}, ms = SLICE_MS): Promise<Sliced> {
  const dir = await mkdtemp(join(tmpdir(), SLICE_DIR));
  try {
    const models = bodies.map((_, i) => join(dir, `${i}.stl`)), out = join(dir, "out.gcode");
    for (const [i, b] of bodies.entries()) await writeFile(models[i]!, b.stl);
    on.before?.();
    const job = jobs.run({ ...who, kind: "slicer", command: cura.command, args: [...cura.before, ...engineArgs(r, cura.resources, models, out)], cwd: dir, timeoutMs: ms, env: withoutKbEnv(process.env), maxBuffer: 8 << 20 });
    on.started?.(job.id);
    const end = await job.done;
    const all = `${end.stdout}\n${end.stderr}`, said = readSaid(all);
    if (end.code !== 0 || !said) {
      const why = [...all.matchAll(/\[(?:error|critical)\] (.+)/g)].map((m) => m[1]!.trim().slice(0, 300)).at(-1);
      throw new Error(`Cura's engine didn't finish the slice${why ? `: ${why}` : end.code ? ` (exit ${end.code})` : ": it gave no time or filament"}`);
    }
    const laid = await readLayers(out, r.bed);
    if (!laid.layers) throw new Error("Cura's engine found nothing to print in this part (is it thinner than a line or a layer?)");
    const drawn = paths ? await readPaths(out, r, said.seconds) : undefined;
    // The lines' own sum is finer than the engine's whole mm³; where E isn't in mm of filament they differ, and the engine's counts.
    const area = r.diameter ? Math.PI * (r.diameter / 2) ** 2 : undefined, mm = area ? said.filament / area : undefined;
    const length = laid.laid && mm !== undefined ? (Math.abs(laid.laid.length - mm) < 1 + mm / 100 ? laid.laid.length : mm) : undefined;
    const headKnown = on.keep && laid.laid ? (await fillHead(out, on.keep, { seconds: said.seconds, metres: (length ?? 0) / 1000, laid: laid.laid, names: Object.fromEntries(bodies.map((b, i) => [models[i]!, b.name])) })) && length !== undefined : undefined;
    return { ...said, ...laid, ...(headKnown !== undefined ? { headKnown } : {}), ...(drawn ? { paths: drawn } : {}) };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
