/**
 * The 3D models of a whole board as files (Q0593): what its 3D view shows, for who needs them outside the page.
 *
 * - **KiCad export:** the models that aren't KiCad's own go beside the project (`Qixi_Parts.3dshapes/`), named there by
 *   `${KIPRJMOD}`, so the parts keep their shapes on a computer without Qixi.
 * - **STEP:** the board as one assembly, a plate with its holes and cut-outs and each part under its designator, in the
 *   frame `kicad-cli pcb export step` uses by default (Niulang D0012): x as KiCad, y up, the board's underside at z = 0.
 *   Tracks, pads and vias aren't in it, as in KiCad's own by default. `views/layout/derived/board.step` is where Niulang
 *   looks for a board's body, so its assemblies, clash checks and exports have the parts' real shapes.
 */
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { type Board, boardFromLayout, type Footprint as Placed, type Model3d, outlineLoops } from "@zhinu/board";
import { boardModelMatrix, type Footprint, type FootprintModel, loadProject, mulMat4, partCellOf, partNumbersOf, PART_FOOTPRINT_LIB, plainRelativePath, type Project, type StepPart, stepAssembly, writeColouredStep } from "@zhinu/core";
import { parseFootprint } from "@zhinu/kicad-io";
import { cellPaths } from "@zhinu/kb";
import { isInside, libraryFilePath, relKey } from "@zhinu/kb-host";
import { drawnModel } from "./drawn-model.ts";
import { footprintText } from "./export.ts";
import { hasLayout, readLayoutView } from "./layout-store.ts";
import { chosenFor, fetchedKicadDirs, type ModelRecordsHost } from "./model-records.ts";
import { ModelFiles, type ModelRoots } from "./model3d.ts";
import { findPartFootprint, partFootprintText } from "./part-footprints.ts";
import { PartLibraries } from "./part-libraries.ts";
import { cellFor } from "./shared-library/versions.ts";
import { readProjectDir } from "./workspace.ts";

/** A part's model as the 3D view shows it, its file on this computer. */
export interface PlacedModel {
  file: string;
  /** From the knowledge base's folder when it is the part's own or a chosen one; absent: the footprint's own line, whose path KiCad knows. */
  path?: string;
  placement: Pick<FootprintModel, "offset" | "rotate" | "scale">;
}
export interface BoardModelsHost extends Pick<ModelRecordsHost, "workspace" | "footprint" | "partNumbers" | "cellModel" | "changed"> {
  files: ModelFiles;
  roots(): ModelRoots;
}

/** The STEP in the cell a placed part is bound to, in the version the design has (Q0573), from the knowledge base's folder. */
export function cellModelOf(libraries: PartLibraries, project: Project | undefined, ref: string): string | undefined {
  const b = project && partCellOf(project, ref);
  try {
    const at = b && cellFor(libraries, project, b.library, b.cell), file = at?.cell?.views.model3d?.stored?.file;
    const kb = libraries.kbRoot();
    return at && file && kb ? relKey(kb, libraryFilePath(join(kb, at.folder), file)) : undefined;
  } catch {
    return undefined; // its library isn't here
  }
}

const NONE = { x: 0, y: 0, z: 0 }, ONE = { x: 1, y: 1, z: 1 };
const partNumbers = (f: Placed) => Object.entries(f.fields ?? {}).flatMap(([k, v]) => (/mpn|lcsc|part.?(number|no)|manufacturer.?part/i.test(k) && v.trim() ? [v.trim()] : []));
type Part = Pick<Placed, "refdes" | "value" | "libId" | "models" | "fields">;

/** Each part's models, in the order of `parts`; `without`: parts that have none here, and why. */
export async function boardModels(h: BoardModelsHost, parts: readonly Part[], opts: { /** Only those KiCad hasn't by its own libraries. */ own?: boolean } = {}): Promise<{ models: (PlacedModel[] | undefined)[]; without: { ref: string; why: string }[] }> {
  const ws = h.workspace(), models: (PlacedModel[] | undefined)[] = parts.map(() => undefined), without: { ref: string; why: string }[] = [];
  const { chosen, unplaced } = await chosenFor(h, parts.map((f) => ({ ...(f.libId ? { footprint: f.libId } : {}), mpns: partNumbers(f as Placed), ref: f.refdes })));
  parts.forEach((f, i) => {
    const c = chosen[i], line = f.models[0], why = unplaced?.find((u) => u.ref === f.refdes)?.why;
    if (why) without.push({ ref: f.refdes, why });
    if (c && ws && plainRelativePath(c.path) && isInside(join(ws, c.path), ws) && existsSync(join(ws, c.path))) {
      // A record without a placement of its own takes the footprint's line's, as the 3D view does (D0431).
      models[i] = [{ file: join(ws, c.path), path: c.path, placement: c.placement ?? { offset: line?.offset ?? NONE, rotate: line?.rotation ?? NONE, scale: line?.scale ?? ONE } }];
      return;
    }
    if (opts.own) return;
    const found = f.models.flatMap((m): PlacedModel[] => {
      const r = h.files.resolve(m.path, h.roots());
      const file = r.found ? r.file : r.fetchable && drawnModel(r.fetchable, h.footprint, f.value)?.file;
      return file ? [{ file, placement: { offset: m.offset, rotate: m.rotation, scale: m.scale } }] : [];
    });
    if (found.length) models[i] = found;
    else if (!why) without.push({ ref: f.refdes, why: f.models.length ? "its footprint's 3D model file isn't here" : "its footprint names no 3D model" });
  });
  return { models, without };
}

// ---------- KiCad ----------

/** Beside the KiCad project: the models KiCad hasn't by its own libraries. */
export const SHAPES_DIR = `${PART_FOOTPRINT_LIB}.3dshapes`;

/**
 * Copy a board's own models beside the KiCad project in `outDir`; gives the (model …) lines of each part that has one, in the same order.
 * A file is named after its model; two of the same name but not the same content are told apart by theirs.
 */
export function shapesForKicad(outDir: string, models: readonly (readonly PlacedModel[] | undefined)[]): (FootprintModel[] | undefined)[] {
  const named = new Map<string, string>(), dir = join(outDir, SHAPES_DIR), wanted = new Map<string, string>();
  const lines = models.map((all) => {
    if (!all?.some((m) => m.path)) return undefined;
    return all.map((m) => {
      let name = wanted.get(m.file);
      if (!name) {
        const hash = createHash("sha256").update(readFileSync(m.file)).digest("hex").slice(0, 8), own = basename(m.file).replace(/\.(stp|step)$/i, "");
        name = `${own}.step`;
        if ((named.get(name) ?? hash) !== hash) name = `${own}-${hash}.step`;
        named.set(name, hash);
        wanted.set(m.file, name);
      }
      return { path: `\${KIPRJMOD}/${SHAPES_DIR}/${name}`, ...m.placement };
    });
  });
  if (existsSync(dir)) for (const n of readdirSync(dir)) if (/\.step$/.test(n)) rmSync(join(dir, n)); // an earlier export's
  for (const [file, name] of wanted) mkdirSync(dir, { recursive: true }), copyFileSync(file, join(dir, name));
  return lines;
}
/** The same lines as a board keeps them. */
export const asBoardModels = (m: readonly FootprintModel[] | undefined): Model3d[] | undefined => m?.map(({ rotate, ...o }) => ({ ...o, rotation: rotate }));

// ---------- STEP ----------

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const GREEN = [0.07, 0.35, 0.18] as const;
/** Changes when what is written does: a kept board.step is then made again. */
const WRITER = 1;
type P = [number, number];

const inLoop = (p: P, l: readonly P[]) => l.reduce((into, a, i) => {
  const b = l[(i + 1) % l.length]!;
  return a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0] ? !into : into;
}, false);
const fromLine = (p: P, a: P, b: P) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
const fromLoop = (p: P, l: readonly P[]) => Math.min(...l.map((a, i) => fromLine(p, a, l[(i + 1) % l.length]!)));

/** The bare board as a STEP: its edge, cut-outs and drilled holes. Undefined when its edge isn't closed yet. */
function plateStep(board: Board, name: string): { step: string; notes: string[] } | undefined {
  let open = false;
  const loops = outlineLoops(board.outline, undefined, () => (open = true)), notes: string[] = [];
  if (!loops.length || open) return undefined;
  // A loop inside an odd number of others is cut out of the one just around it.
  const around = loops.map((l) => loops.filter((o) => o !== l && inLoop(l[0]!, o)));
  const edges = loops.filter((_, i) => around[i]!.length % 2 === 0);
  type Hole = { at: P; r: number; slot?: P[] };
  const holes: Hole[] = [], seen = new Set<string>(), skipped: string[] = [];
  for (const f of board.footprints) for (const p of f.pads) {
    if (!p.drill || !(p.drill.w > 0 && p.drill.h > 0)) continue;
    const { w, h } = p.drill, r = Math.min(w, h) / 2, half = Math.max(w, h) / 2 - r, at: P = [p.at.x, p.at.y];
    const key = [at, w, h, p.rotation].flat().map((v) => (v ?? 0).toFixed(3)).join();
    if (seen.has(key)) continue;
    seen.add(key);
    const a = ((w >= h ? 0 : 90) + (p.rotation ?? 0)) * (Math.PI / 180), ux = Math.cos(a), uy = -Math.sin(a); // KiCad's angles: counter-clockwise, y down
    const ends = half > 1e-4 ? [at[0] + half * ux, at[1] + half * uy, at[0] - half * ux, at[1] - half * uy] : undefined;
    const slot = ends && Array.from({ length: 26 }, (_, i): P => {
      const first = i < 13, t = Math.atan2(uy, ux) - Math.PI / 2 + (Math.PI * (first ? i : i - 1)) / 12;
      return [ends[first ? 0 : 2]! + r * Math.cos(t), ends[first ? 1 : 3]! + r * Math.sin(t)];
    });
    const hole: Hole = { at, r: r + Math.max(0, half), ...(slot ? { slot } : {}) };
    // A hole through an edge (a castellated pad) or into another one would make a body that isn't one: left closed, said.
    if (loops.some((l) => fromLoop(at, l) <= hole.r + 1e-3) || holes.some((o) => Math.hypot(o.at[0] - at[0], o.at[1] - at[1]) <= o.r + hole.r + 1e-3)) skipped.push(f.refdes);
    else holes.push(hole);
  }
  if (skipped.length) notes.push(`${skipped.length} hole${skipped.length === 1 ? "" : "s"} on the board's edge or into another one ${skipped.length === 1 ? "isn't" : "aren't"} cut (${[...new Set(skipped)].slice(0, 6).join(", ")})`);
  const up = (p: P) => [p[0], -p[1]] as const;
  const solids = edges.map((edge, k) => {
    const mine = (p: P) => inLoop(p, edge) && !loops.some((o, i) => o !== edge && around[i]!.includes(edge) && inLoop(p, o));
    const cut = loops.filter((_, i) => around[i]!.includes(edge) && around[i]!.length === around[loops.indexOf(edge)]!.length + 1);
    const inMine = holes.filter((h) => mine(h.at));
    return {
      type: "plate" as const, name: edges.length > 1 ? `${name} board ${k + 1}` : `${name} board`, colour: GREEN, edge: edge.map(up),
      cutouts: [...cut, ...inMine.flatMap((h) => (h.slot ? [h.slot] : []))].map((l) => l.map(up)),
      holes: inMine.filter((h) => !h.slot).map((h) => ({ at: up(h.at), radius: h.r })), z: 0, thickness: board.thickness,
    };
  });
  return { step: writeColouredStep(`${name} board`, solids, { description: "The bare board, drawn by Qixi" }), notes };
}

export interface BoardStep {
  /** What it is made from: the same key, the same file. */
  key: string;
  /** Parts on it with a shape; known for sure once written. */
  readonly parts: number;
  without: { ref: string; why: string }[];
  notes: string[];
  /** Write it; what couldn't be used is added to `without`. */
  write(file: string): void;
}

/** A board as a STEP assembly, ready to write. Parts marked "do not place" are left out, as in the 3D view. */
export async function boardStep(h: BoardModelsHost, board: Board, name: string): Promise<BoardStep> {
  const plate = plateStep(board, name);
  if (!plate) throw new Error("The board has no closed edge yet: draw its outline, or close its gap, first");
  const placed = board.footprints.filter((f) => !f.dnp), { models, without } = await boardModels(h, placed), t = board.thickness;
  const up = [...IDENTITY];
  up[14] = t / 2; // the 3D view's zero is the board's middle
  const parts: StepPart[] = [{ name: "Board", key: "", matrix: IDENTITY }], hashes = new Map<string, string>();
  const of = new Map<StepPart, number>();
  for (const [i, f] of placed.entries()) for (const m of models[i] ?? []) {
    if (!hashes.has(m.file)) hashes.set(m.file, createHash("sha256").update(readFileSync(m.file)).digest("hex").slice(0, 16));
    const part = { name: f.refdes, key: m.file, matrix: mulMat4(up, boardModelMatrix(f, t, m.placement)) };
    parts.push(part);
    of.set(part, i);
  }
  const key = createHash("sha256").update(JSON.stringify([WRITER, name, plate.step, parts.map((p) => [p.name, hashes.get(p.key) ?? "", p.matrix.map((v) => Number(v.toFixed(6)))])])).digest("hex").slice(0, 16);
  return {
    key, without,
    get parts() {
      return new Set(of.values()).size;
    },
    notes: plate.notes,
    write(file) {
      mkdirSync(dirname(file), { recursive: true });
      const tmp = join(dirname(file), `.${basename(file)}.tmp-${process.pid}`), fd = openSync(tmp, "w");
      try {
        // Latin-1 both ways: a part's file keeps its bytes.
        for (const piece of stepAssembly(name, parts, (k) => (k ? readFileSync(k, "latin1") : plate.step), { description: `Qixi board ${key}`, left: (p, why) => {
          of.delete(p);
          without.push({ ref: p.name, why });
        } })) writeSync(fd, piece, null, "latin1");
      } catch (e) {
        closeSync(fd);
        rmSync(tmp, { force: true });
        throw e;
      }
      closeSync(fd);
      renameSync(tmp, file);
    },
  };
}

/** The key a board STEP was made from, read from its header. */
function keyOf(file: string): string | undefined {
  try {
    const fd = openSync(file, "r"), b = Buffer.alloc(400);
    try {
      return /'Qixi board ([0-9a-f]{16})'/.exec(b.subarray(0, readSync(fd, b, 0, b.length, 0)).toString("latin1"))?.[1];
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

/** A board cell on disk, not open in a session: what `boardStep` needs of it. */
function hostOnDisk(root: string, cellDir: string): BoardModelsHost & { project: Project | undefined } {
  const libraries = new PartLibraries(() => root);
  let project: Project | undefined;
  try {
    const files = readProjectDir(join(root, cellPaths(relative(root, cellDir)).view("schematic").dir), { remember: false });
    project = files && loadProject(files).project; // none: a layout without a schematic, its footprints' own models
  } catch (e) {
    console.warn(`Qixi: the schematic in ${relative(root, cellDir)} can't be read, so its board's parts have no 3D shape of their own: ${(e as Error).message}`);
  }
  const read = new Map<string, Footprint | undefined>();
  return {
    project, files: new ModelFiles(), workspace: () => root, changed: () => undefined,
    roots: () => ({ project: cellDir, others: [cellDir, root], fetched: fetchedKicadDirs(root) }),
    footprint: (id) => {
      if (!read.has(id)) {
        const text = partFootprintText(findPartFootprint(id, project, () => libraries.all().values())) ?? footprintText(id);
        read.set(id, text ? parseFootprint(text) : undefined);
      }
      return read.get(id);
    },
    partNumbers: (ref) => (project ? partNumbersOf(project, ref) : []),
    cellModel: (ref) => cellModelOf(libraries, project, ref),
  };
}

/** Where a cell's board body is, from the knowledge base's folder. */
export const boardBodyFile = (cellDir: string): string => join(cellPaths(cellDir).view("layout").derived, "board.step");

/** Whether a cell's layout is one of Qixi's own, which has no STEP of a KiCad board's. */
export const hasOwnLayout = (root: string, cellDir: string): boolean => hasLayout(join(root, cellPaths(cellDir).view("layout").dir));

/**
 * The body of a cell's own board for Niulang: `views/layout/derived/board.step` with its `mechanical-body` record, made
 * again when the board or a shape on it changed. Derived: safe to delete. True when it wrote.
 */
export async function refreshBoardBody(root: string, cellDir: string, cell: { id: string; title: string }): Promise<boolean> {
  const view = cellPaths(cellDir).view("layout"), step = join(root, view.derived, "board.step"), record = `${step}.json`;
  const { db } = readLayoutView(join(root, view.dir));
  // A STEP that isn't Qixi's own writing (from KiCad, by a person) stays.
  if (!db || db.technology.kind !== "pcb" || (existsSync(step) && !keyOf(step))) return false;
  const made = await boardStep(hostOnDisk(root, join(root, cellDir)), boardFromLayout(db), cell.title);
  if (keyOf(step) === made.key && existsSync(record)) return false;
  made.write(step);
  if (made.without.length) console.warn(`Qixi: ${cell.title} in 3D is without ${made.without.map((x) => `${x.ref} (${x.why})`).join(", ")}`);
  const at = statSync(step).mtime.toISOString();
  const doc = {
    id: `${cell.id}-board`, kind: "mechanical-body", schemaVersion: 1, is: { body: `${cell.id}-board` }, title: cell.title, units: "mm",
    stepHash: createHash("sha256").update(readFileSync(step)).digest("hex").slice(0, 16), about: [{ item: cell.id }],
    provenance: { origin: "tool", by: "qixi (the board and its parts' shapes)", date: at, verification: { level: "unverified" } },
  };
  const tmp = `${record}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`);
  renameSync(tmp, record);
  return true;
}
