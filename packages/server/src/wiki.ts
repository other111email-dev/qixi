/**
 * The Knowledge wiki's host side (Qixi Q0043, batch 38 b6): reads a cell's files into a `WikiSource` (its knowledge
 * folder by kind and history, b7; its netlist or schematic; Niulang's model; its README; its runs and their live probe
 * values; a placed library part's experience) and serves `knowledge.wiki` / `knowledge.talk` / `knowledge.restore` /
 * `knowledge.wikiExport`. The pages themselves are built by @zhinu/kb's wiki.ts (pure).
 *
 * The index is cached per cell by the stamps of the files it read (size and mtime), so a page after the first is a
 * lookup: Q0043 measures that lookup (`ms`), Ben's "if slow then not worth it" (target well under 50 ms per page).
 */
import { isAgentRules } from "@zhinu/kb-host";
import { buildScene, darkTheme, lightTheme, primsToSvg } from "@zhinu/render";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { LIBRARY_LINKS_FILE, type Actor, actorLabel, cellFolder, type Engine, loadProject, plainNetlist, type Probe, type Provenance, readPlainNetlist, settleVerification } from "@zhinu/core";
import { bareCellPath, cellFolderOf, cellNameOf, type PartCircuit, partCircuit, DATASHEET_DATA_DIR, DATASHEET_RECORDS_FILE, ERRATA_FILE, REGISTERS_FILE, type WikiChapterFiles, type WikiOnBoard, KNOWLEDGE_FILES, KNOWLEDGE_HISTORY_DIR, type KnowledgeNode, parseFrontMatter, testbenchFor, wikiExport, wikiHistory, wikiIndex, wikiInfo, wikiNav, wikiPage, wikiSearch, wikiTalk, type WikiIndex, type WikiMade, type WikiModel, type WikiNetlist, type WikiSource } from "@zhinu/kb";
import { isInside, libraryCellRel, readKnowledgeDir, readKnowledgeDirHistory, restoreKnowledgeVersion, writeNode } from "@zhinu/kb-host";
import type { WikiCellRef, WikiMethods, WikiResult } from "@zhinu/core";
import { homesOf, listedCells, partFolder } from "./project-copy/links.ts";
import { probeLiveValue } from "./probe-live.ts";
import { writerOf } from "./units.ts";
import { readProjectDir } from "./workspace.ts";

type Handlers = { [M in keyof WikiMethods]: (params: WikiMethods[M]["params"], client: { actor: Actor }) => Promise<WikiMethods[M]["result"]> | WikiMethods[M]["result"] };

export interface WikiHost {
  /** The knowledge base's folder (absolute), when the server has one. */
  workspace(): string | undefined;
  /** The open cell's folder (absolute), when one is open. */
  openCell(): string | undefined;
  /** The open cell's engine (its schematic and knowledge, newer than disk until saved). */
  engine(): Engine | undefined;
  /** A cell id → its folder (absolute). */
  cellDir(id: string): string | undefined;
  /** Save the open cell (so its knowledge on disk is current). */
  flush(): void;
  /** Run a command on the open cell as `actor` (a talk post or a restore there goes through its session, D0004). */
  dispatch(actor: Actor, call: { type: string; args: Record<string, unknown> }, why: string): { created: string[] };
}

export const isLink = (p: string) => lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
const stampOf = (p: string) => {
  try {
    const s = statSync(p);
    return `${s.size}:${s.mtimeMs}`;
  } catch {
    return "-";
  }
};
const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
const listDir = (p: string) => {
  try {
    return readdirSync(p);
  } catch {
    return [];
  }
};
const jsonl = (text: string | undefined): Record<string, unknown>[] =>
  (text ?? "").split("\n").flatMap((l) => {
    if (!l.trim()) return [];
    try {
      const o = JSON.parse(l) as unknown;
      return o && typeof o === "object" ? [o as Record<string, unknown>] : [];
    } catch {
      return [];
    }
  });
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/** A name a request gives must be plain folder words: no `..`, `.`, empty segments, drive letters, NUL or backslashes (fixK6). */
const plainSegments = (s: string) => !!s && !/[\0\\]/.test(s) && !/^[A-Za-z]:/.test(s) && !s.startsWith("/") && s.split("/").every((x) => x && x !== "." && x !== "..");

/**
 * Which cell a request names: `dir` (from the knowledge base's top), `cell` (an id or `lib:<library>/<name>`), else the
 * open one. The folder must be inside the knowledge base with no link anywhere on the way (fixK6: a link in a folder
 * above the cell let a read, a talk post or an export land outside), and not the knowledge base's top itself.
 */
export function wikiCellDir(host: WikiHost, ref: WikiCellRef): { abs: string; rel: string } {
  const ws = host.workspace();
  if (!ws) throw new Error("The Knowledge wiki needs a knowledge base; this server has none");
  let abs: string | undefined;
  if (ref.dir !== undefined) {
    const d = ref.dir.replace(/\/+$/, "");
    if (!plainSegments(d)) throw new Error(`${ref.dir}: not a cell folder in the knowledge base`);
    abs = join(ws, d);
  } else if (ref.cell?.startsWith("lib:")) {
    const rest = ref.cell.slice(4);
    const at = rest.indexOf("/");
    const library = at > 0 ? rest.slice(0, at) : "";
    if (!plainSegments(library) || library.includes("/")) throw new Error(`${ref.cell}: not a library cell (lib:<library>/<name>)`);
    abs = join(ws, libraryCellRel(ws, library, cellFolder(rest.slice(at + 1))));
  } else if (ref.cell) abs = host.cellDir(ref.cell);
  else abs = host.openCell();
  if (!abs) throw new Error(ref.cell ? `No cell "${ref.cell}" in the knowledge base` : "Open a cell first, or name one (dir or cell)");
  const rel = relative(ws, abs).split(sep).join("/");
  if (!rel || rel.startsWith("..") || isAbsolute(rel) || rel.startsWith("_kb")) throw new Error(`${ref.dir ?? ref.cell ?? rel}: not a cell folder in the knowledge base`);
  if (!existsSync(abs)) throw new Error(`${rel}: no such cell folder`);
  if (isLink(abs)) throw new Error(`${rel} is a link; the wiki doesn't follow links`);
  // No link on the way from the knowledge base's top (the top itself may be one, e.g. a moved Desktop folder).
  let real: string;
  try {
    real = realpathSync(abs);
  } catch {
    throw new Error(`${rel}: no such cell folder`);
  }
  if (real !== join(realpathSync(ws), ...rel.split("/"))) throw new Error(`${rel} goes through a link; the wiki doesn't follow links`);
  return { abs, rel };
}

/** A part's datasheet, registers and errata, and the datasheet's points and tables (Qixi Q0597). Nothing through a link. */
function chapterPaths(abs: string): string[] {
  const v = join(abs, "views", "datasheet"), d = join(v, DATASHEET_DATA_DIR);
  return [join(v, DATASHEET_RECORDS_FILE), join(v, REGISTERS_FILE), join(abs, "knowledge", ERRATA_FILE), ...(isLink(v) || isLink(d) ? [] : listDir(d).filter((f) => f.endsWith(".csv")).map((f) => join(d, f)))];
}
function chaptersOf(abs: string): WikiChapterFiles | undefined {
  const [ds, rg, er, ...csv] = chapterPaths(abs), read = (p: string | undefined) => (p && !isLink(p) && !isLink(dirname(p)) ? readText(p) : undefined);
  const datasheet = read(ds), registers = read(rg), errata = read(er);
  if (!datasheet && !registers && !errata) return undefined;
  const data = Object.fromEntries((datasheet ? csv : []).flatMap((p) => { const t = read(p); return t === undefined ? [] : [[`${DATASHEET_DATA_DIR}/${basename(p)}`, t]]; }));
  return { ...(datasheet ? { datasheet, data } : {}), ...(registers ? { registers } : {}), ...(errata ? { errata } : {}) };
}

/** The files whose change makes a new index (knowledge, history, netlist / schematic, model, README, runs). */
function stampsOf(abs: string): string {
  const k = join(abs, "knowledge");
  const parts = [
    ...KNOWLEDGE_FILES.map((f) => stampOf(join(k, f))),
    stampOf(join(k, "knowledge.jsonl")),
    ...listDir(join(k, KNOWLEDGE_HISTORY_DIR)).map((f) => stampOf(join(k, KNOWLEDGE_HISTORY_DIR, f))),
    // Every file of the schematic view (its sheets) and its history (a probe's "out of date" reads it), fixK6.
    ...listDir(join(abs, "views", "schematic")).map((f) => `${f}=${stampOf(join(abs, "views", "schematic", f))}`),
    ...listDir(join(abs, "views", "schematic", "history")).map((f) => stampOf(join(abs, "views", "schematic", "history", f))),
    stampOf(join(abs, "views", "schematic", "derived", "netlist.json")),
    stampOf(join(abs, "views", "3d", "3d.jsonl")),
    stampOf(join(abs, "views", "assembly", "assembly.jsonl")),
    stampOf(join(abs, "README.md")),
    stampOf(join(abs, "views", "simulation", "runs")),
    ...chapterPaths(abs).map(stampOf),
    listDir(join(abs, "views")).join(","),
  ];
  return parts.join("|");
}

/** A schematic object's own provenance (D0016) in words, for its page's History rows (the card's History until Q0047, fixK9). */
export function madeOf(p: Provenance | undefined): WikiMade | undefined {
  if (!p?.createdBy) return undefined;
  const settled = settleVerification(p.verification);
  return {
    by: actorLabel(p.createdBy), at: p.createdAt,
    ...(p.why ? { why: p.why } : {}),
    ...(p.modifiedBy ? { changedBy: actorLabel(p.modifiedBy), ...(p.modifiedAt ? { changedAt: p.modifiedAt } : {}) } : {}),
    verification: settled.settledBy === "none" && settled.label === "unverified" ? (p.origin === "imported" ? "imported, not verified" : "unverified") : settled.label,
  };
}

/** A Niulang line's `prov` (Qixi Q0012; `provenance` before) in words. */
function madeOfLine(o: Record<string, unknown>): WikiMade | undefined {
  const p = (o.prov ?? o.provenance) as Record<string, unknown> | undefined;
  const by = p && typeof p === "object" ? str(p.model) ?? str(p.by) : undefined;
  if (!by) return undefined;
  const at = str(p!.at) ?? str(p!.date);
  const level = str((p!.verification as { level?: unknown } | undefined)?.level) ?? (p!.verified === true ? "verified" : undefined);
  return { by, ...(at ? { at } : {}), ...(str(p!.why) ? { why: str(p!.why)! } : {}), ...(level ? { verification: level } : {}) };
}

/** The cell's netlist: from its schematic (with each part's Datasheet field), else its derived netlist.json. */
function netlistOf(abs: string, engine: Engine | undefined): WikiNetlist | undefined {
  type Proj = Parameters<typeof plainNetlist>[0];
  const withFields = (project: Proj): WikiNetlist => {
    const nl = plainNetlist(project);
    const ds = new Map<string, string>();
    for (const doc of Object.values(project.sheets)) for (const s of doc.symbols) for (const a of s.annotations) {
      const d = s.fields["Datasheet"];
      if (d && d !== "~" && !ds.has(a.reference)) ds.set(a.reference, d);
    }
    // Each part's own history: its first unit's provenance that there is (fixK9).
    const made = (ids: string[]) => madeOf(ids.map((id) => project.provenance?.[id]).find(Boolean));
    // The library part each was placed from (its binding, D0206): a family such as GL55-GL56 sits on a generic
    // symbol (`Zhinu_Generic:R`), so its libId doesn't name the library cell whose experience it shows (batch 38 trial).
    const bindings = project.libraries?.bindings ?? {};
    const libraryOf = (ids: string[]) => {
      const b = ids.map((id) => bindings[id]).find(Boolean);
      return b ? `${b.library}:${b.cell}` : undefined;
    };
    return {
      parts: nl.parts.map((p) => {
        const m = made(p.ids);
        const library = libraryOf(p.ids);
        return { ...p, ...(ds.get(p.ref) ? { datasheet: ds.get(p.ref)! } : {}), ...(m ? { made: m } : {}), ...(library && library !== p.libId ? { library } : {}) };
      }),
      nets: nl.nets,
    };
  };
  if (engine) return withFields(engine.state as Proj);
  const sch = join(abs, "views", "schematic");
  if (existsSync(join(sch, "schematic.jsonl"))) {
    try {
      const files = readProjectDir(sch, { remember: false }); // a look, not a session's read: never the merge base of an open cell's save (fixK6)
      if (files) return withFields(loadProject(files).project);
    } catch {
      // a schematic that won't load: its derived netlist, if any
    }
  }
  const nl = readPlainNetlist(readText(join(sch, "derived", "netlist.json")) ?? "");
  return nl ? { parts: nl.parts, nets: nl.nets } : undefined;
}

/** Niulang's model of the cell (its 3D view's features, bodies, named faces, sketches; its assembly's instances and mates). */
export function modelOf(abs: string): WikiModel | undefined {
  const three = jsonl(readText(join(abs, "views", "3d", "3d.jsonl")));
  const asm = jsonl(readText(join(abs, "views", "assembly", "assembly.jsonl")));
  if (!three.length && !asm.length) return undefined;
  const head = three.find((o) => o.kind === "3d");
  const bodies = Object.entries((head?.bodies ?? {}) as Record<string, Record<string, unknown>>).map(([id, b]) => ({ id, ...(str(b.title) ?? str(b.name) ? { title: (str(b.title) ?? str(b.name))! } : {}), features: Array.isArray(b.features) ? (b.features as string[]) : [], ...(str(b.material) ? { material: str(b.material)! } : {}) }));
  const skip = new Set(["id", "kind", "title", "body", "feature", "sketch", "about", "refs", "schemaVersion", "prov", "provenance", "suppressed", "reasons"]);
  type Reason = NonNullable<NonNullable<WikiModel["features"]>[number]["reasons"]>[number];
  const reasonsOf = (x: unknown): Reason[] => (Array.isArray(x) ? x : []).flatMap((r: Record<string, unknown>) => (r && str(r.text) ? [{ text: str(r.text)!, by: str(r.by) ?? "unknown", ...(str(r.at) ? { at: str(r.at)! } : {}), ...(str(r.action) ? { action: str(r.action)! } : {}), ...(r.proposed === true ? { proposed: true } : {}) }] : []));
  const features = three.filter((o) => o.kind === "feature").map((o) => ({
    id: String(o.id), ...(str(o.title) ? { title: str(o.title)! } : {}), ...(str(o.feature) ? { feature: str(o.feature)! } : {}), ...(str(o.body) ? { body: str(o.body)! } : {}), ...(str(o.sketch) ? { sketch: str(o.sketch)! } : {}), ...(o.suppressed === true ? { suppressed: true } : {}),
    params: Object.fromEntries(Object.entries(o).filter(([k, v]) => !skip.has(k) && (typeof v === "number" || typeof v === "string" || typeof v === "boolean"))),
    ...(madeOfLine(o) ? { made: madeOfLine(o)! } : {}),
    ...(reasonsOf(o.reasons).length ? { reasons: reasonsOf(o.reasons) } : {}),
  }));
  const faces = three.filter((o) => o.kind === "named-ref").map((o) => {
    const about = Array.isArray(o.about) ? (o.about as { subject?: string }[]) : [];
    const feat = about.map((a) => a.subject ?? "").find((s) => s.startsWith("feature:"))?.slice(8);
    return { id: String(o.id), ...(str(o.name) ? { name: str(o.name)! } : {}), ...(str(o.body) ? { body: str(o.body)! } : {}), ...(feat ? { feature: feat } : {}), ...(madeOfLine(o) ? { made: madeOfLine(o)! } : {}) };
  });
  const sketches = three.filter((o) => o.kind === "sketch").map((o) => ({ id: String(o.id), ...(str(o.title) ? { title: str(o.title)! } : {}) }));
  const instances = asm.filter((o) => o.kind === "instance").map((o) => ({ id: String(o.id), ...(str(o.name) ? { name: str(o.name)! } : {}), ...(str(o.cell) ? { cell: str(o.cell)! } : {}) }));
  const side = (x: unknown) => {
    const s = x as { instance?: string; ref?: string } | undefined;
    return s ? [s.instance, s.ref?.replace(/^ref:ref-/, "")].filter(Boolean).join(" · ") : undefined;
  };
  const mates = asm.filter((o) => o.kind === "mate").map((o) => ({ id: String(o.id), ...(str(o.title) ? { title: str(o.title)! } : {}), ...(str(o.mate) ? { kind: str(o.mate)! } : {}), ...(side(o.a) ? { a: side(o.a)! } : {}), ...(side(o.b) ? { b: side(o.b)! } : {}) }));
  return { bodies, features, faces, sketches, instances, mates, ...(existsSync(join(abs, "views", "drawing")) ? { drawing: true } : {}) };
}

/** Run ids → their folder under `views/simulation/runs/`. */
function runsOf(abs: string): Record<string, string> {
  const root = join(abs, "views", "simulation", "runs");
  const out: Record<string, string> = {};
  for (const f of listDir(root)) {
    const run = readText(join(root, f, "run.json"));
    if (!run) continue;
    try {
      const uuid = (JSON.parse(run) as { uuid?: unknown }).uuid;
      if (typeof uuid === "string") out[uuid] = f;
    } catch {
      // a run.json that doesn't read isn't listed
    }
  }
  return out;
}

/** A placed part's library cell (`<library>:<cell>` → `libraries/<library>/<cell>`) and its experience records. */
function experienceOf(ws: string, netlist: WikiNetlist | undefined): WikiSource["experience"] {
  const out: Record<string, NonNullable<WikiSource["experience"]>[string]> = {}, lists = listedCells(ws);
  for (const p of netlist?.parts ?? []) {
    // Its library part: the binding when it was placed from a library, else its library id (batch 38 trial).
    const key = p.library ?? p.libId;
    if (out[key] !== undefined) continue;
    const at = key.indexOf(":");
    if (at <= 0) continue;
    const lib = key.slice(0, at);
    const name = key.slice(at + 1);
    if (/[/\\]|^\.\.?$/.test(lib)) continue; // a plain library name, never a path
    const rel = partFolder(ws, lists, lib, name); // also one that moved to another public library, or is listed by link (Q0577)
    const k = join(ws, rel, "knowledge");
    if (!existsSync(k) || isLink(join(ws, rel))) continue;
    try {
      const nodes = readKnowledgeDir(k).nodes.filter((n) => n.kind === "experience");
      out[key] = { dir: rel, name, nodes };
    } catch {
      // a library folder that won't read adds nothing
    }
  }
  return out;
}

/** The READMEs of every cell under `libraries/`. */
function* libraryReadmes(ws: string): Generator<{ dir: string; folder: string; fm: Record<string, unknown> }> {
  const libs = join(ws, "libraries");
  for (const lib of listDir(libs)) for (const c of listDir(join(libs, lib))) {
    const readme = readText(join(libs, lib, c, "README.md"));
    if (readme) yield { dir: `libraries/${lib}/${c}`, folder: c, fm: parseFrontMatter(readme).fm };
  }
}

/** The cells that name this library part: testbenches (by `tests:` or `testbench_for`) and the circuits that show it (Q0596). */
function aboutPart(ws: string, rel: string, name: string, id?: string): { benches: { name: string; dir: string }[]; circuits: PartCircuit[] } {
  const benches: { name: string; dir: string }[] = [], circuits: PartCircuit[] = [];
  for (const { dir, folder, fm } of libraryReadmes(ws)) {
    const tests = [...(Array.isArray(fm.tests) ? (fm.tests as unknown[]).map(String) : []), ...(testbenchFor(fm) ? [testbenchFor(fm)!] : [])];
    // `tests:` names a part by its cell id (migration v21 writes `parts-gl55-gl56`), its folder or its name (batch 38 trial: the id was missed).
    const own = bareCellPath(rel);
    if (tests.map(bareCellPath).some((t) => t === name || t === own || (id !== undefined && t === id) || t.endsWith(`/${name}`) || t.endsWith(`:${name}`))) benches.push({ name: cellNameOf(folder), dir });
    const circuit = id === undefined ? undefined : partCircuit(fm, id, dir);
    if (circuit) { const picture = sheetPicture(join(ws, dir)); circuits.push({ ...circuit, ...(picture ? { picture } : {}) }); }
  }
  return { benches, circuits };
}

/** A cell's first sheet as a small picture, without its notes; none when it can't be read or is too large for a page. */
const PICTURE_MAX = 400_000;
function sheetPicture(abs: string): PartCircuit["picture"] {
  const sch = join(abs, "views", "schematic");
  if (isLink(abs) || isLink(sch)) return undefined;
  try {
    const files = readProjectDir(sch, { remember: false });
    if (!files) return undefined;
    const prims = buildScene(loadProject(files).project, undefined, undefined, { notes: false }).prims.filter((p) => p.role !== "paper"), light = primsToSvg(prims, lightTheme), dark = primsToSvg(prims, darkTheme);
    return prims.length && light.length < PICTURE_MAX ? { light, dark } : undefined;
  } catch {
    return undefined; // the page still names it, and its window says what is wrong
  }
}

/** Read a cell's files into a WikiSource. */
export function wikiSourceOf(ws: string, abs: string, rel: string, engine: Engine | undefined): WikiSource {
  const k = join(abs, "knowledge");
  const nodes: KnowledgeNode[] = existsSync(k) && !isLink(k) ? readKnowledgeDir(k).nodes.filter((n) => n.kind !== "knowledge" && n.kind !== "conflict") : [];
  const history = existsSync(k) && !isLink(k) ? readKnowledgeDirHistory(k) : [];
  const readme = parseFrontMatter(readText(join(abs, "README.md")) ?? "").fm;
  const isLib = rel.startsWith("libraries/");
  const bench = rel.startsWith("libraries/testbenches/") || !!testbenchFor(readme) || Array.isArray(readme.tests);
  const netlist = netlistOf(abs, engine);
  const model = modelOf(abs);
  const runs = runsOf(abs);
  const live: Record<string, { value?: string; run?: string; outOfDate?: boolean }> = {};
  for (const n of nodes) {
    if (n.kind !== "probe") continue;
    const v = probeLiveValue(abs, (n as { probe?: Probe }).probe);
    if (v) live[n.id] = { value: typeof v.value === "number" ? String(Number(v.value.toPrecision(4))) : String(v.value), run: v.run, ...(v.outOfDate ? { outOfDate: true } : {}) };
  }
  const about = isLib && !bench ? aboutPart(ws, rel, cellNameOf(rel), str(readme.id)) : undefined;
  const read = chaptersOf(abs), chapters = read && about?.circuits.length ? { ...read, circuits: about.circuits } : read;
  const name = str(readme.name) ?? str(readme.title) ?? cellNameOf(rel);
  return {
    dir: rel, name, kind: bench ? "testbench" : isLib ? "library" : "project", readme, nodes, history,
    ...(netlist ? { netlist } : {}), ...(model ? { model } : {}),
    views: listDir(join(abs, "views")), runs, live, ...(chapters ? { chapters } : {}),
    ...(!isLib && netlist ? { experience: experienceOf(ws, netlist) } : {}),
    ...(about ? { benches: about.benches } : {}),
  };
}

/** At most this many cells' indexes are kept. */
export const CACHE_MAX = 64;
const cache = new Map<string, { stamp: string; state: unknown; ix: WikiIndex; readMs: number; watch: string[] }>();

/** Every `log.txt` in a run folder, as measureIn finds them (depth up to 3), and its run.json. */
function runFiles(runDir: string): string[] {
  const out = [join(runDir, "run.json")];
  const walk = (d: string, depth: number) => {
    for (const n of listDir(d)) {
      const p = join(d, n);
      if (n === "log.txt") out.push(p);
      else if (depth < 3 && !n.endsWith(".raw") && !n.endsWith(".txt") && !n.endsWith(".json") && !n.endsWith(".cir")) walk(p, depth + 1);
    }
  };
  walk(runDir, 0);
  return out;
}

/**
 * The files outside the stamped set that a cell's pages read live, so a change there makes a new index too (fixK6):
 * placed parts' library knowledge (every kind file: experience isn't only in notes.jsonl), the runs its probes read
 * (run.json and the logs, which a run writes after its folder exists), and for a library part the READMEs of the
 * testbenches that name it.
 */
function liveWatch(ws: string, abs: string, src: WikiSource): string[] {
  const out = new Set<string>(), lists = listedCells(ws);
  if (src.netlist) for (const l of listDir(join(ws, "libraries"))) out.add(join(ws, "libraries", l, LIBRARY_LINKS_FILE));
  for (const p of src.netlist?.parts ?? []) {
    const key = p.library ?? p.libId;
    const at = key.indexOf(":");
    if (at <= 0 || /[/\\]|^\.\.?$/.test(key.slice(0, at))) continue;
    // Both names its folder can have (`X.cell`, and `X` from before Qixi Q0585), in every library it may be in: one that isn't there yet can come as either.
    const name = key.slice(at + 1), cells = homesOf({ library: key.slice(0, at), cell: name }, lists).filter((l) => !/[/\\]|^\.\.?$/.test(l)).map((l) => bareCellPath(libraryCellRel(ws, l, cellFolder(name))));
    for (const dir of cells.flatMap((cell) => [cellFolderOf(cell), cell])) {
      const k = join(ws, dir, "knowledge");
      out.add(k);
      for (const f of KNOWLEDGE_FILES) out.add(join(k, f));
    }
  }
  const runs = join(abs, "views", "simulation", "runs");
  const used = new Set<string>();
  for (const n of src.nodes) {
    const run = (n as { probe?: { source?: { run?: unknown } } }).probe?.source?.run;
    if (typeof run === "string" && run.length >= 8) for (const [uuid, f] of Object.entries(src.runs ?? {})) if (uuid.startsWith(run)) used.add(f);
  }
  for (const f of used) for (const x of runFiles(join(runs, f))) out.add(x);
  for (const x of src.chapters?.circuits ?? []) out.add(join(ws, x.dir, "views", "schematic", "schematic.jsonl"));
  if (src.kind === "library") {
    const libs = join(ws, "libraries");
    for (const lib of listDir(libs)) {
      out.add(join(libs, lib));
      for (const c of listDir(join(libs, lib))) out.add(join(libs, lib, c, "README.md"));
    }
  }
  return [...out];
}

/** The cell's wiki index, from the cache when no file it read has changed. */
export function wikiIndexOf(ws: string, abs: string, rel: string, engine: Engine | undefined): { ix: WikiIndex; readMs: number } {
  const stamp = stampsOf(abs);
  const hit = cache.get(abs);
  // The open cell's schematic may be newer than disk (unsaved edits): its index is rebuilt when the engine's state moved on.
  const state = engine?.state;
  const watched = (w: string[]) => w.map(stampOf).join("|");
  if (hit && hit.stamp === `${stamp}#${watched(hit.watch)}` && hit.state === state) return { ix: hit.ix, readMs: 0 };
  const t0 = performance.now();
  const ix = wikiIndex(wikiSourceOf(ws, abs, rel, engine));
  const readMs = Math.round((performance.now() - t0) * 10) / 10;
  const watch = liveWatch(ws, abs, ix.src);
  cache.delete(abs); // re-inserted last, so the cell used longest ago goes first when the cache is full
  cache.set(abs, { stamp: `${stamp}#${watched(watch)}`, state, ix, readMs, watch });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return { ix, readMs };
}

export function wikiHandlers(host: WikiHost): Handlers {
  const isOpen = (abs: string) => host.openCell() === abs;
  const open = (ref: WikiCellRef) => {
    const { abs, rel } = wikiCellDir(host, ref);
    if (isOpen(abs)) host.flush(); // knowledge added a moment ago is on disk before the wiki reads it
    const { ix, readMs } = wikiIndexOf(host.workspace()!, abs, rel, isOpen(abs) ? host.engine() : undefined);
    return { abs, rel, ix, readMs };
  };
  /** The pins of a library part that the open cell has joined to something, by name and number: its errata come first. */
  const onBoard = (rel: string): WikiOnBoard | undefined => {
    const abs = host.openCell(), ws = host.workspace(), at = /^libraries\/([^/]+)\/(.+)$/.exec(rel);
    if (!abs || !ws || !at || abs === join(ws, rel)) return undefined;
    const ix = wikiIndexOf(ws, abs, relative(ws, abs).split(sep).join("/"), host.engine()).ix, joined = new Map((ix.src.netlist?.nets ?? []).map((n) => [n.name, n.pins.length]));
    const pins = new Set<string>(), lists = listedCells(ws);
    for (const p of ix.src.netlist?.parts ?? []) {
      const [library, ...rest] = (p.library ?? p.libId).split(":");
      if (rest.length && !/[/\\]|^\.\.?$/.test(library!) && partFolder(ws, lists, library!, rest.join(":")) === rel) for (const pin of p.pins) if ((joined.get(pin.net) ?? 0) > 1) pins.add(pin.pin).add(pin.name);
    }
    pins.delete("");
    return pins.size ? { cell: ix.src.name, pins: [...pins].sort() } : undefined;
  };
  return {
    "knowledge.wiki": ({ dir, cell, page, tab, search }): WikiResult => {
      const { abs, rel, ix, readMs } = open({ ...(dir ? { dir } : {}), ...(cell ? { cell } : {}) });
      const board = page?.startsWith("errata") ? onBoard(rel) : undefined;
      const t0 = performance.now();
      const p = wikiPage(ix, page ?? "home", board), nav = wikiNav(ix, p.key, board);
      const ms = Math.round((performance.now() - t0) * 100) / 100;
      return {
        dir: rel, name: ix.src.name, kind: ix.src.kind, open: isOpen(abs), nav, page: p, ms, readMs,
        ...(tab === "talk" ? { talk: wikiTalk(ix, p) } : {}),
        ...(tab === "history" ? { history: wikiHistory(ix, p).map(({ after, ...r }) => ({ ...r, ...(after ? { after } : {}) })) } : {}),
        ...(tab === "info" ? { info: wikiInfo(ix, p) } : {}),
        ...(search ? { hits: wikiSearch(ix, search, 30, page) } : {}),
      };
    },
    "knowledge.talk": async ({ dir, cell, page, text, title, topic, record, resolves }, client) => {
      if (!text?.trim()) throw new Error("Say something to post");
      const { abs, rel } = wikiCellDir(host, { ...(dir ? { dir } : {}), ...(cell ? { cell } : {}) });
      const kind = topic ? "talk-reply" : "talk";
      const fields: Record<string, unknown> = { page, ...(topic ? { topic } : {}), ...(record ? { record } : {}), ...(resolves ? { resolves: true } : {}) };
      if (isOpen(abs)) {
        const r = host.dispatch(client.actor, { type: "knowledge.node.add", args: { kind, about: [], text: text.trim(), ...(title ? { title } : {}), fields, links: [] } }, topic ? "replying on the wiki's Talk" : "a new topic on the wiki's Talk");
        host.flush();
        return { id: r.created[0]!, message: `Posted on ${page}'s Talk (${rel}/knowledge/talk.jsonl).` };
      }
      const ws = host.workspace()!;
      const id = `talk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const r = await writeNode(ws, { path: `${rel}/knowledge/talk.jsonl`, node: { id, kind, text: text.trim(), ...(title ? { title } : {}), ...fields } }, writerOf(client.actor));
      if (!r.written) throw new Error(r.message);
      return { id, message: `Posted on ${page}'s Talk (${r.path ?? `${rel}/knowledge/talk.jsonl`}).` };
    },
    "knowledge.restore": ({ dir, cell, history, why }, client) => {
      const { abs, rel } = wikiCellDir(host, { ...(dir ? { dir } : {}), ...(cell ? { cell } : {}) });
      const k = join(abs, "knowledge");
      const by = client.actor.kind === "human" ? client.actor.id : client.actor.model;
      if (isOpen(abs)) {
        host.flush();
        const line = readKnowledgeDirHistory(k).find((c) => c.id === history);
        if (!line) throw new Error(`No history line ${history} in ${rel}`);
        if (!line.after) throw new Error(`${history} is a delete; it holds no version to restore`);
        host.dispatch(client.actor, { type: "knowledge.node.restore", args: { node: line.after as unknown as Record<string, unknown>, from: history } }, why ?? `restored a version from ${line.at.slice(0, 16)} (the wiki's History)`);
        host.flush();
        return { record: line.record, message: `Restored ${line.record} to its version of ${line.at.slice(0, 16).replace("T", " ")}; a new change in ${by}'s name.` };
      }
      const c = restoreKnowledgeVersion(k, history, by, { ...(why ? { why } : {}), ...(client.actor.kind === "agent" ? { model: client.actor.model, provider: client.actor.provider, ...(client.actor.onBehalfOf ? { onBehalfOf: client.actor.onBehalfOf } : {}) } : {}) });
      return { record: c.record, message: `Restored ${c.record} (${rel}); a new change in ${by}'s name, nothing erased.` };
    },
    "knowledge.wikiExport": ({ dir, cell }) => {
      const { abs, rel, ix } = open({ ...(dir ? { dir } : {}), ...(cell ? { cell } : {}) });
      const out = join(abs, "knowledge", "derived", "wiki");
      if (isLink(join(abs, "knowledge")) || isLink(join(abs, "knowledge", "derived")) || isLink(out)) throw new Error(`${rel}/knowledge is a link; nothing is written through links`);
      rmSync(out, { recursive: true, force: true }); // a rebuildable cache (H1's rule for derived/)
      const pages = wikiExport(ix);
      for (const [path, text] of Object.entries(pages)) {
        // Only plain names under derived/wiki/ (fixK6: no `..`, absolute or backslash path from a record's title).
        const file = resolve(out, path);
        if (!plainSegments(path) || !isInside(file, out) || isAgentRules(file)) continue; // a record's title makes no rules for agents
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
      return { dir: `${rel}/knowledge/derived/wiki`, files: Object.keys(pages).length };
    },
  };
}

/** For tests: forget cached indexes. */
export const clearWikiCache = () => cache.clear();
