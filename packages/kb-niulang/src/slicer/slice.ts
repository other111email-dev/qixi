/**
 * One slice with Cura's engine (Qixi Q0094): the mesh and every setting's value in, the time, filament and layers back.
 * A program of its own, as a job (it shows in the jobs, can be stopped, has a time limit), in a temporary folder that
 * goes when it ends. The G-code goes with it, once its lines are read for the 3D window: printing is the person's own,
 * from Cura.
 */
import { createReadStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { SLICE_KINDS, type SliceLayers } from "@niulang/core";
import { withoutKbEnv } from "@zhinu/core";
import { type JobOwner, jobs } from "@zhinu/server/jobs";
import type { Resolved } from "./cura-profiles.ts";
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
  warnings: string[];
  /** Where plastic is laid, on the bed; when asked for. */
  paths?: LaidPaths | undefined;
}
/** `SliceLayers` still on the bed, and the height of the part's lowest point there. */
export type LaidPaths = Pick<SliceLayers, "layers" | "raft" | "unit" | "points"> & { bottom: number };
/** More than this many points aren't drawn: about 100 MB in the browser. */
export const MOST_POINTS = 1_500_000;

const settingArgs = (o: Record<string, string>) => Object.entries(o).flatMap(([k, v]) => ["-s", `${k}=${v}`]);

/**
 * The engine's arguments (`CuraEngine help`, 5.8.1): general settings, then the extruder's (-e0), then the mesh and its
 * own. Every setting is given, so none is left at the engine's bare default. `center_object` puts the middle of the
 * mesh's box on the middle of the bed and its lowest point on it, where Cura's window puts a part.
 */
export function engineArgs(r: Pick<Resolved, "global" | "extruder">, resources: string, stl: string, out: string): string[] {
  return ["slice", "-p", "-m2", "-d", `${join(resources, "definitions")}:${join(resources, "extruders")}`, "-j", join(resources, "definitions", "fdmprinter.def.json"),
    ...settingArgs(r.global), "-e0", ...settingArgs(r.extruder), "-o", out, "-e0", "-l", stl, ...settingArgs({ center_object: "True", extruder_nr: "0" })];
}

/** What the engine said at the end. */
export function readSaid(said: string): Pick<Sliced, "seconds" | "filament" | "warnings"> | undefined {
  const last = (re: RegExp) => { const m = [...said.matchAll(re)].at(-1); return m ? Number(m[1]) : undefined; };
  const seconds = last(/Print time \(s\):\s*(\d+)/g), filament = last(/Filament \(mm\^3\):\s*(\d+)/g);
  if (seconds === undefined || filament === undefined) return undefined;
  const warnings = [...new Set([...said.matchAll(/^\[[^\]]*\] \[(?:warning|error|critical)\] (.+)$/gm)].map((m) => m[1]!.trim().replace(/[.!]+$/, "")).filter((w) => !/has no \[default_\]value/.test(w)))];
  return { seconds, filament, warnings: warnings.slice(0, 10).map((w) => w.slice(0, 300)) };
}

/** Counts the layers in a G-code file of Cura's: a raft's have numbers below 0. */
export async function readLayers(file: string): Promise<Pick<Sliced, "layers" | "raft" | "top">> {
  let layers = 0, raft = 0, inside = false, z: number | undefined, top: number | undefined;
  for await (const line of createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity })) {
    const l = /^;LAYER:(-?\d+)/.exec(line);
    if (l) { inside = true; if (Number(l[1]) < 0) raft++; else layers++; continue; }
    if (!inside || !/^G[01] /.test(line)) continue;
    const up = / Z(-?[\d.]+)/.exec(line);
    if (up) z = Number(up[1]);
    // The end code lifts the nozzle after the last layer: only where something is laid down counts.
    if (z !== undefined && / E/.test(line) && / [XY]/.test(line) && (top === undefined || z > top)) top = z;
  }
  return { layers, raft, ...(top !== undefined ? { top } : {}) };
}

/** Cura's `;TYPE:` words (LayerPlan / gcodeExport of CuraEngine 5.8.1), as `SLICE_KINDS`, and the setting that gives their width. */
const KINDS: Record<string, [(typeof SLICE_KINDS)[number], string]> = {
  "WALL-OUTER": ["outer wall", "wall_line_width_0"], "WALL-INNER": ["inner wall", "wall_line_width_x"], SKIN: ["top and bottom", "skin_line_width"], FILL: ["infill", "infill_line_width"],
  SUPPORT: ["support", "support_line_width"], "SUPPORT-INTERFACE": ["support", "support_interface_line_width"], SKIRT: ["raft, brim or skirt", "skirt_brim_line_width"], "PRIME-TOWER": ["support", "prime_tower_line_width"],
};

/**
 * The lines of a G-code file of Cura's: each move that pushes filament out while it goes somewhere, by layer and kind.
 * E counts up (`M82`) or is said for each move (`M83`). Widths are the ones set for that kind, as the file has none.
 */
export async function readPaths(file: string, r: Pick<Resolved, "global" | "extruder">, most = MOST_POINTS): Promise<LaidPaths | undefined> {
  const set = (k: string) => { const v = Number(r.extruder[k] ?? r.global[k]); return Number.isFinite(v) && v > 0 ? v : undefined; };
  const line = set("line_width") ?? set("machine_nozzle_size");
  const layers: (SliceLayers["layers"][number] & { n: number; at?: number })[] = [], xy: number[] = [];
  let x = 0, y = 0, z = 0, e = 0, each = false, type = "", open = false, far = 0;
  let layer: (typeof layers)[number] | undefined;
  for await (const l of createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity })) {
    if (l.startsWith(";")) {
      const n = /^;LAYER:(-?\d+)/.exec(l), t = /^;TYPE:(.+)/.exec(l);
      if (n) layers.push(layer = { n: Number(n[1]), z: 0, height: 0, runs: [] });
      if (t) type = t[1]!.trim();
      if (n || t) open = false;
      continue;
    }
    const code = /^[GM]\d+/.exec(l)?.[0];
    if (code === "M83") each = true;
    if (code === "M82") each = false;
    if (!code || !/^G(0|1|2|3|92)$/.test(code)) continue;
    const said = (k: string) => { const m = new RegExp(` ${k}(-?[\\d.]+)`).exec(l); return m ? Number(m[1]) : undefined; };
    const X = said("X") ?? x, Y = said("Y") ?? y, Z = said("Z") ?? z, E = said("E");
    const out = E !== undefined && code !== "G92" && (each ? E > 0 : E > e + 1e-9);
    if (E !== undefined) e = E;
    if (out && layer && (X !== x || Y !== y)) {
      layer.at ??= Z;
      if (!open) {
        const [kind, width] = layer.n < 0 ? ["raft, brim or skirt" as const, "support_line_width"] : KINDS[type] ?? ["infill" as const, "line_width"];
        const w = set(width) ?? line;
        if (w === undefined) return undefined;
        layer.runs.push(SLICE_KINDS.indexOf(kind), w, 1);
        xy.push(x, y);
        far = Math.max(far, Math.abs(x), Math.abs(y));
        open = true;
      }
      layer.runs[layer.runs.length - 1]!++;
      xy.push(X, Y);
      far = Math.max(far, Math.abs(X), Math.abs(Y));
      if (xy.length > 2 * most) return undefined;
    } else if (X !== x || Y !== y || Z !== z) open = false;
    x = X; y = Y; z = Z;
  }
  const laid = layers.filter((l) => l.at !== undefined), raft = laid.filter((l) => l.n < 0).length;
  if (!laid.length || raft === laid.length) return undefined;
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
  return { layers: laid.map((l) => ({ z: r4(l.z), height: r4(l.height), runs: l.runs })), raft, unit, points: points.toString("base64"), bottom: b.z - b.height };
}

export async function slice(cura: CuraReady, r: Resolved, stl: Uint8Array, who: JobOwner, paths = false, on: { before?: () => void; started?: (job: string) => void } = {}, ms = SLICE_MS): Promise<Sliced> {
  const dir = await mkdtemp(join(tmpdir(), SLICE_DIR));
  try {
    const model = join(dir, "model.stl"), out = join(dir, "out.gcode");
    await writeFile(model, stl);
    on.before?.();
    const job = jobs.run({ ...who, kind: "slicer", command: cura.command, args: [...cura.before, ...engineArgs(r, cura.resources, model, out)], cwd: dir, timeoutMs: ms, env: withoutKbEnv(process.env), maxBuffer: 8 << 20 });
    on.started?.(job.id);
    const end = await job.done;
    const all = `${end.stdout}\n${end.stderr}`, said = readSaid(all);
    if (end.code !== 0 || !said) {
      const why = [...all.matchAll(/\[(?:error|critical)\] (.+)/g)].map((m) => m[1]!.trim().slice(0, 300)).at(-1);
      throw new Error(`Cura's engine didn't finish the slice${why ? `: ${why}` : end.code ? ` (exit ${end.code})` : ": it gave no time or filament"}`);
    }
    const laid = await readLayers(out);
    if (!laid.layers) throw new Error("Cura's engine found nothing to print in this part (is it thinner than a line or a layer?)");
    const drawn = paths ? await readPaths(out, r) : undefined;
    return { ...said, ...laid, ...(drawn ? { paths: drawn } : {}) };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
