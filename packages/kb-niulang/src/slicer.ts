/**
 * `slicer.*` (add-on `slicer`, Qixi Q0094): the person's own slicer, run without its window on a part. Printer, material
 * and quality are the slicer's; Qixi has none of its own. Only `slicer.save` writes into the knowledge base (Q0103).
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { withoutKbEnv } from "@zhinu/core";
import { jobs } from "@zhinu/server/jobs";
import { type Methods, type PlacedMesh, type SliceAnswer, type SliceLayers, type SlicerView, transformPoint, type Vec3, write3mf, writeStl } from "@niulang/core";
import { type Bed, type CuraPrinter, Which } from "./slicer/cura-profiles.ts";
import { type CuraReady, fileToOpen, findCura, givenPath, keepPath, madeDir, notHere, readyCura, windowOf } from "./slicer/find.ts";
import { printersOf, resolveFor } from "./slicer/profiles-thread.ts";
import { type LaidBox, type LaidPaths, slice } from "./slicer/slice.ts";

type H = { [M in "slicer.get" | "slicer.set" | "slicer.slice" | "slicer.open" | "slicer.stop" | "slicer.now" | "slicer.save"]: (p: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export interface SlicerContext {
  /** A part's bodies as triangles, fine enough to print; its title; the way up it is made (`params.set` making). */
  mesh(item: string, by: string): Promise<{ title: string; parts: PlacedMesh[]; up?: Vec3; left?: string[] }>;
  /** Another one when the part's shape or its way up changed. */
  mark(item: string): Promise<string>;
  isAgent(by: string): boolean;
  /** Copies a file into the part's 3D view, `derived/exports/`, by this name; where it is then, from the knowledge base's root. */
  keep(item: string, name: string, from: string): Promise<string>;
}

/** The last slices' G-code, until it is saved or newer ones come: which part it is of, and of which shape. */
interface Made { id: string; file: string; item: string; mark: string; name: string; title: string }
const made: Made[] = [];
const MOST_MADE = 4;
const forget = (m: Made) => { const i = made.indexOf(m); if (i >= 0) made.splice(i, 1); rmSync(m.file, { force: true }); };
/** A name for a file on a printer's card: letters, numbers, dots and dashes. */
const plain = (s: string) => s.normalize("NFKC").replace(/[^\p{L}\p{N}.]+/gu, "-").replace(/^[-.]+|[-.]+$/g, "");
const NO_HEAD = "Qixi can't fill in the top of this printer's kind of G-code file, so it doesn't give it out: open the part in Cura and save it there.";

const NONE = "No Cura was found on this computer (looked in Applications, Desktop, Downloads, /opt and the PATH). Give the path of its AppImage or folder in the Slice row under the 3D view, or export a 3MF and open it in your slicer.";
/** The path a person gave, when it is the one that counts and nothing is there now. */
const gone = () => (process.env["QIXI_CURA"] === undefined && givenPath() ? `Cura isn't at ${givenPath()} any more. Give its new path in the Slice row under the 3D view.` : undefined);
/**
 * Slices from the call to the answer, so that Stop counts from the first second: finding Cura, unpacking it, its
 * profiles and the part's triangles take a while before there is an engine to stop. `job`: the engine's, once it runs.
 */
interface Going { by: string; item: string; stopped?: boolean; job?: string; /** Waiting for its turn: ends the wait. */ wake?: () => void; waiting?: boolean }
const going = new Set<Going>();
/** One engine at a time, whoever asks: each takes every core and a lot of memory. The rest wait here, in order. */
let before: Promise<unknown> = Promise.resolve();
async function inTurn<T>(g: Going, work: () => Promise<T>): Promise<T> {
  const mine = before;
  let done!: () => void;
  before = Promise.all([mine, new Promise<void>((ok) => { done = ok; })]);
  try {
    g.waiting = true;
    await Promise.race([mine, new Promise<void>((ok) => { g.wake = ok; })]);
    g.waiting = false;
    unlessStopped(g);
    return await work();
  } finally { done(); }
}
/** Also while its part is still made ready, which takes seconds beside a running engine: it has to wait for that one. */
const waits = (g: Going) => !g.stopped && (!!g.waiting || (!g.job && [...going].some((o) => o !== g && !!o.job && !o.stopped)));
const unlessStopped = (g: Going) => { if (g.stopped) throw new Error(`The slice was stopped by ${g.by}`); };
const NO_PRINTERS = "Cura has no printer set up yet: open Cura once and add yours.";

/** The rows of the turn that makes `up` +Z; none when it is already. */
function turnOf(up: Vec3 | undefined): number[][] | undefined {
  const l = up ? Math.hypot(...up) : 0;
  if (!up || !(l > 0)) return undefined;
  const [x, y, z] = up.map((v) => v / l) as unknown as Vec3;
  if (z > 1 - 1e-9) return undefined;
  // Rodrigues about up × Z; upside down: half a turn about X.
  return z < -1 + 1e-9 ? [[1, 0, 0], [0, -1, 0], [0, 0, -1]] : [[1 - (x * x) / (1 + z), (-x * y) / (1 + z), -x], [(-x * y) / (1 + z), 1 - (y * y) / (1 + z), -y], [x, y, z]];
}
const moved = (parts: readonly PlacedMesh[], to: (v: Vec3) => Vec3): { name: string; mesh: PlacedMesh["mesh"] }[] => parts.map((p) => {
  const position = [...p.mesh.position];
  for (let i = 0; i < position.length; i += 3) [position[i], position[i + 1], position[i + 2]] = to([position[i]!, position[i + 1]!, position[i + 2]!]);
  return { name: p.name, mesh: { ...p.mesh, position } };
});
/** Turned so that `up` is +Z: the part's own Z stays when it is up already. */
export function standing(parts: readonly PlacedMesh[], up: Vec3 | undefined): PlacedMesh[] {
  const R = turnOf(up);
  if (!R && !parts.some((p) => p.transform)) return [...parts];
  const turn = (v: Vec3): Vec3 => (R ? R.map((r) => r[0]! * v[0] + r[1]! * v[1] + r[2]! * v[2]) as unknown as Vec3 : v);
  return parts.flatMap((p) => moved([p], (v) => turn(transformPoint(p.transform, v))));
}
/** All bodies moved together, so that the middle of their box is at `x`, `y` and the lowest point of them on the bed. */
export function onBed(parts: readonly PlacedMesh[], { lo, hi }: Box, x: number, y: number) {
  const by = [x - (lo[0]! + hi[0]!) / 2, y - (lo[1]! + hi[1]!) / 2, -lo[2]!];
  return moved(parts, (v) => [v[0] + by[0]!, v[1] + by[1]!, v[2] + by[2]!]);
}
type Box = { lo: number[]; hi: number[] };
export function boxOf(parts: readonly PlacedMesh[]): Box {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (let i = 0; i < p.mesh.position.length; i++) { const k = i % 3, v = p.mesh.position[i]!; if (v < lo[k]!) lo[k] = v; if (v > hi[k]!) hi[k] = v; }
  return { lo, hi };
}
const sizeOf = ({ lo, hi }: Box) => [0, 1, 2].map((k) => hi[k]! - lo[k]!) as unknown as Vec3;

/** The layers where the part stands (`box`: its own, the way up it is made): its box's middle was put on the bed's, its lowest point on the bed or raft. */
export function onPart({ bottom, ...laid }: LaidPaths, box: Box, bed: Bed): SliceLayers {
  const mid = (k: number) => (box.lo[k]! + box.hi[k]!) / 2;
  return { ...laid, bed, at: [mid(0) - (bed.middle ? 0 : bed.x / 2), mid(1) - (bed.middle ? 0 : bed.y / 2), box.lo[2]! - bottom] };
}

/** Why a slice that lays plastic beside the bed, or higher than the printer goes, isn't given out: the engine says nothing of it. */
function offBed(title: string, printer: string, { lo, hi }: LaidBox, bed: Bed): string {
  const [x0, y0] = bed.middle ? [-bed.x / 2, -bed.y / 2] : [0, 0], to = (a: number, b: number) => `${r1(a)} to ${r1(b)}`;
  return `Printed this way, ${title} goes outside what ${printer} can reach: it lays plastic from X ${to(lo[0], hi[0])}, Y ${to(lo[1], hi[1])}, up to Z ${r1(hi[2])} mm, and the ${bed.round ? "round bed" : "bed"} is X ${to(x0, x0 + bed.x)}, Y ${to(y0, y0 + bed.y)}, up to Z ${r1(bed.z)} mm. A raft or brim around the part counts too. Another way up, or without the raft or brim in Cura, may fit`;
}

export const timeWords = (s: number) => { const m = Math.round(s / 60), h = Math.floor(m / 60); return h ? `${h} h ${m % 60} min` : m ? `${m} min` : `${s} s`; };
const r1 = (x: number) => +x.toFixed(1);

/** "Generic ABS, Generic PETG (Fast, Fine)": materials with the same qualities together, for there may be hundreds. */
function sameQualities(p: CuraPrinter): string[] {
  const by = new Map<string, string[]>();
  for (const m of p.materials) { const q = m.qualities.join(", ") || "none"; by.set(q, [...(by.get(q) ?? []), m.name]); }
  return [...by].map(([q, names]) => `${names.join(", ")} (${q})`);
}
const printerWords = (p: CuraPrinter) =>
  `${p.name}${p.active ? " (last used)" : ""}${p.nozzle ? `, nozzle ${p.nozzle}` : ""}: now ${[p.now.material ?? "no material", p.now.quality ?? "no quality", ...(p.now.intent ? [p.now.intent] : []), ...(p.now.profile ? [`the person's own profile "${p.now.profile}"`] : [])].join(", ")}. Materials and their qualities: ${sameQualities(p).join("; ") || "none with a profile"}.${p.extruders === 1 ? "" : ` ${p.extruders} extruders in use: Qixi can't slice for it yet.`}`;

const unlessNotHere = () => { const no = notHere(); if (no) throw new Error(no); };

export function slicerHandlers(ctx: SlicerContext): H {
  const ready = async (by?: string): Promise<CuraReady & { settings: string }> => {
    unlessNotHere();
    const found = findCura();
    if (!found) throw new Error(gone() ?? NONE);
    const cura = await readyCura(found, by ? { by } : {});
    const { settings } = cura;
    if (!settings) throw new Error(`${NO_PRINTERS} (Cura ${cura.version}'s own settings folder isn't there.)`);
    return { ...cura, settings };
  };
  const view = async (by?: string): Promise<SlicerView> => {
    const no = notHere();
    if (no) return { printers: [], notHere: true, problem: no, text: no };
    const found = findCura(), given = givenPath();
    if (!found) return { printers: [], ...(given ? { given } : {}), text: gone() ?? NONE };
    const base = { path: found.path, ...(given ? { given } : {}) };
    try {
      const cura = await ready(by), printers = await printersOf(cura);
      return { ...base, program: `Cura ${cura.version}`, printers, text: [`Cura ${cura.version} (${cura.path}).`, ...(printers.length ? printers.map(printerWords) : [NO_PRINTERS])].join("\n") };
    } catch (e) {
      return { ...base, printers: [], problem: (e as Error).message, text: (e as Error).message };
    }
  };
  const sliced = async ({ item, printer, material, quality, up, paths, by }: Methods["slicer.slice"]["params"], g: Going): Promise<SliceAnswer> => {
    const cura = await ready(by);
    unlessStopped(g);
    let r;
    try { r = await resolveFor(cura, { ...(printer ? { printer } : {}), ...(material ? { material } : {}), ...(quality ? { quality } : {}) }); } catch (e) {
      if (e instanceof Which) return { ask: { words: e.message, options: e.options }, text: `${e.message} Nothing was sliced: ask the person.` };
      throw e;
    }
    unlessStopped(g);
    // Before the triangles: a change after this makes it another shape, and the G-code isn't given out.
    const mark = await ctx.mark(item), m = await ctx.mesh(item, by), way = up ?? m.up;
    unlessStopped(g);
    if (up && !(Math.hypot(...up) > 0)) throw new Error("up is a direction in the part, such as [0, 0, 1]");
    const parts = standing(m.parts, way), box = boxOf(parts), size = sizeOf(box), { bed } = r;
    const fits = bed.round ? Math.hypot(size[0], size[1]) <= Math.min(bed.x, bed.y) : size[0] <= bed.x && size[1] <= bed.y;
    if (!fits || size[2] > bed.z) throw new Error(`${m.title} stands ${size.map(r1).join(" × ")} mm this way up; ${r.printer} prints ${bed.x} × ${bed.y} × ${bed.z} mm${bed.round ? " (round bed)" : ""}. Another way up may fit (\`up\`); turning it on the bed isn't done here`);
    const id = randomUUID(), file = join(madeDir(), `${id}.gcode`);
    const s = await inTurn(g, () => slice(cura, r, onBed(parts, box, 0, 0).map((p) => ({ name: p.name, stl: writeStl([p], `Qixi ${p.name}`) })), { by, label: `slicing ${m.title}` }, paths, { before: () => unlessStopped(g), started: (j) => { g.job = j; }, keep: file })).catch((e: unknown) => { rmSync(file, { force: true }); throw e; });
    if (g.stopped || s.laid?.off || !s.headKnown) rmSync(file, { force: true });
    unlessStopped(g);
    if (s.laid?.off) throw new Error(offBed(m.title, r.printer, s.laid, bed));
    const grams = r.density ? (s.filament / 1000) * r.density : undefined;
    const metres = r.diameter ? s.filament / (Math.PI * (r.diameter / 2) ** 2) / 1000 : undefined;
    // What a person looks at before they print, for the extruder where it has its own.
    const at = (k: string) => r.extruder[k] ?? r.global[k];
    const yes = (k: string) => at(k) === "True";
    const used = { layerHeight: Number(r.global["layer_height"]), infill: Number(at("infill_sparse_density")), supports: yes("support_enable"), bed: String(r.global["adhesion_type"]), nozzleTemperature: Number(at("material_print_temperature")), bedTemperature: Number(r.global["material_bed_temperature"]) };
    const chosen = { printer: r.printer, material: r.material, quality: r.quality, ...(r.intent ? { intent: r.intent } : {}), ...(r.profile ? { profile: r.profile } : {}), ...(r.changed.length ? { changed: r.changed } : {}) };
    if (s.headKnown) {
      made.push({ id, file, item, mark, title: m.title, name: `${[m.title, r.material, `${used.layerHeight}mm`].map(plain).join("_").slice(0, 120)}.gcode` });
      for (const old of made.slice(0, -MOST_MADE)) forget(old);
    }
    const text = [
      `${m.title}: ${timeWords(s.seconds)} and ${grams !== undefined ? `${r1(grams)} g` : `${r1(s.filament / 1000)} cm³`} of ${r.material}${metres !== undefined ? ` (${metres.toFixed(2)} m)` : ""}, as Cura ${cura.version} estimates it, ${s.layers} layers of ${used.layerHeight} mm${s.raft ? ` on a raft of ${s.raft}` : ""}.`,
      `On ${r.printer}, quality ${r.profile ? `"${r.profile}", your own profile on ${r.quality}` : r.quality}${r.intent ? ` (${r.intent})` : ""}: infill ${used.infill}%, supports ${used.supports ? "on" : "off"}, bed adhesion ${used.bed}, nozzle ${used.nozzleTemperature} °C, bed ${used.bedTemperature} °C. From Cura's own profiles and what is set there.`,
      // Else "infill 100 %" of last week's part would pass for this material's profile.
      ...(r.changed.length ? [`Changed by you in Cura: ${r.changed.join(", ")}.${r.other ? " Cura has another material or quality chosen now, and these were kept for this one too: to slice without them, discard them in Cura." : ""}`] : []),
      `Standing ${size.map(r1).join(" × ")} mm, ${way ? `[${way.join(", ")}] of the part up` : "the part's Z up"}.`,
      ...(grams === undefined ? ["The weight isn't given: the material in Cura has no density."] : []),
      ...(s.warnings.length ? [`Cura says: ${s.warnings.join("; ")}.`] : []),
      ...(m.left?.length ? [`${m.left.join(". ")}.`] : []),
      "Nothing was sent to a printer.",
    ].join("\n");
    return { result: { ...chosen, program: `Cura ${cura.version}`, seconds: s.seconds, filament: s.filament, ...(grams !== undefined ? { grams } : {}), ...(metres !== undefined ? { metres } : {}), layers: s.layers, raft: s.raft, ...(s.top !== undefined ? { top: s.top } : {}), size: [...size] as Vec3, ...(way ? { up: way } : {}), used, warnings: s.warnings, ...(m.left?.length ? { left: m.left } : {}) }, ...(s.headKnown ? { gcode: id } : { noGcode: NO_HEAD }), ...(s.paths ? { paths: onPart(s.paths, box, bed) } : paths ? { why: "The layers aren't drawn: too many lines, or a printer Qixi can't read the G-code of." } : {}), text };
  };
  return {
    "slicer.get": async () => view(),
    // Which program Qixi runs is a person's to say, never an agent's.
    "slicer.set": async ({ path, by }) => {
      if (ctx.isAgent(by)) throw new Error("Which program Qixi runs is for the person to say: ask them to give Cura's path in the Slice row under the 3D view");
      unlessNotHere();
      keepPath(path);
      return view(by);
    },
    "slicer.slice": async (p) => {
      const g: Going = { by: p.by, item: p.item };
      going.add(g);
      try { return await sliced(p, g); } finally { going.delete(g); }
    },
    "slicer.stop": async ({ item, by }) => {
      const mine = [...going].filter((g) => g.by === by && !g.stopped && (item === undefined || g.item === item));
      for (const g of mine) { g.stopped = true; g.wake?.(); if (g.job) jobs.cancel(g.job, by); }
      return { stopped: mine.length };
    },
    "slicer.now": async ({ item, mark, by }) => ({ ...(mark ? { shape: await ctx.mark(item) } : {}), waiting: [...going].some((g) => g.by === by && g.item === item && waits(g)) }),
    "slicer.save": async ({ item, gcode }) => {
      const m = made.find((x) => x.id === gcode && x.item === item);
      if (!m || !existsSync(m.file)) throw new Error("This slice's G-code isn't kept any more: slice the part again, then save it");
      if ((await ctx.mark(item)) !== m.mark) { forget(m); throw new Error(`${m.title} changed since it was sliced: slice it again, then save the G-code`); }
      const bytes = statSync(m.file).size, file = await ctx.keep(item, m.name, m.file);
      return { file, name: m.name, bytes, text: `Saved ${m.name} (${bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} kB` : `${(bytes / 1e6).toFixed(1)} MB`}) with the part, as ${file}. Nothing was sent to a printer.` };
    },
    // A window on the person's screen, which writes their Cura settings: theirs to open, never an agent's.
    "slicer.open": async ({ item, up, by }) => {
      if (ctx.isAgent(by)) throw new Error("Opening Cura's window is for the person: ask them to press Open in Cura in the Slice row under the 3D view");
      unlessNotHere();
      const found = findCura();
      if (!found) throw new Error(gone() ?? NONE);
      // A test that calls every method once started the person's real Cura, whose window writes their settings (2026-12-26).
      // ZHINU_E2E_TMP: every browser run's servers have it (tests/e2e/run-tmp.ts).
      if ((process.env["VITEST"] || process.env["ZHINU_E2E_TMP"]) && found.how !== "set") throw new Error("A test opens only the stand-in it names in QIXI_CURA");
      const w = windowOf(found.path);
      if (!w) throw new Error(`Cura's window isn't beside ${found.path}: export a 3MF and open it there`);
      if (process.platform === "linux" && !process.env["DISPLAY"] && !process.env["WAYLAND_DISPLAY"]) throw new Error("The computer Qixi runs on has no screen to open Cura on: export a 3MF and open it on yours");
      if (up && !(Math.hypot(...up) > 0)) throw new Error("up is a direction in the part, such as [0, 0, 1]");
      // Cura opens it on the printer last used there. Its reader takes half the bed off every 3MF, whichever kind of
      // printer (plugins/3MFReader/ThreeMFReader.py _read), and keeps the bodies where they then are: so the bed's
      // middle is always at half the bed here, also for a printer with its zero in the middle.
      const printers = await ready(by).then(printersOf).catch(() => []), bed = (printers.find((p) => p.active) ?? (printers.length === 1 ? printers[0] : undefined))?.bed;
      const m = await ctx.mesh(item, by), parts = standing(m.parts, up ?? m.up), there = onBed(parts, boxOf(parts), (bed?.x ?? 0) / 2, (bed?.y ?? 0) / 2);
      const file = fileToOpen(item, m.title, write3mf(there, there.map((_, object) => ({ object })), m.title));
      // The person's program from here on: not a job, and it stays when Qixi stops.
      await new Promise<void>((ok, no) => {
        const c = spawn(w.command, [...w.before, file], { detached: true, stdio: "ignore", env: withoutKbEnv(process.env) });
        c.once("error", (e) => no(new Error(`Cura didn't start: ${e.message}`)));
        c.once("spawn", () => { c.unref(); ok(); });
      });
      return { file, text: `Opening ${m.title} in Cura, on the computer Qixi runs on. It takes Cura a while to show. The file is a copy (${file}): a change to the part in Qixi needs opening again.${bed ? "" : " How big its bed is couldn't be read, so the part may lie in a corner of it."}` };
    },
  };
}
