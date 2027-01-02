/**
 * The command API (`Methods` of @niulang/core api.ts, Niulang D0008) as
 * handlers over a knowledge base folder. The HTTP server, the CLI and the MCP
 * server all call these (Zhinü D0004: one command API). Writes go through
 * `@zhinu/kb-host`'s `writeNode`, which checks them and records provenance
 * (Zhinü D0016, D0111).
 *
 * Reads never write: when a body's STEP changed since its refs were named,
 * the views re-match the refs in memory (found again: new geometry; not
 * found: `lost`), and the next write to that body stores the result.
 */
import { pinOf } from "./tslot.ts";
import { ownBody, ownFaces, refNamed } from "./by-name.ts";
import { libraryPlace, libraryFindText } from "./library.ts";
import { type CellContext, findCell, libraryAdd, libraryUses, ownCellsText, placedHash, placeOwnCell } from "./cells.ts";
import { type Actor, STANDARD_HARDWARE_LIBRARY } from "@zhinu/core";
import { createHash } from "node:crypto";
import { type Dirent, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { meshLook } from "./mesh-look.ts";
import { asPerson } from "@zhinu/server/turns";
import { measureHandlers } from "./measure.ts";
import { readDriveLimits } from "./drive-limits.ts";
import { keptLimits, nestedAssembly, standing } from "./nested.ts";
import { openHandler } from "./open.ts";
import { ensureStepMesh } from "@zhinu/server/step-mesh";
import { cellFileAt, viewFileIn } from "./cell-files.ts";
import { buildsPathOf, isView3dFile, writeViewNodes } from "./view-store.ts";
import { loadFont } from "./fonts.ts";
import {
  type FaceRow,
  fitWords,
  meshWords,
  type Vec3,
  sketchesUsed,
  across,
  type AssemblyView,
  type BodyView,
  type Engine,
  type FaceFit,
  fingerprintOf,
  fitCheck,
  geometryOf,
  cornerPoint,
  Interface,
  type ItemView,
  type LibraryPin,
  matchFaces,
  type Method,
  methodOn,
  type Methods,
  moduleOf,
  NamedRef,
  DATUM_PLANES,
  datumPlane,
  editSketch,
  type ExternalGeometry,
  type ExternalSource,
  checkSketchSource,
  followers,
  projectSketchElement,
  refreshExternal,
  newSketch,
  parseSketch,
  type Sketch,
  type SketchAnswer,
  type SketchPlane,
  solveSketch,
  proposeInterfaces,
  cellFilePath,
  MOTION_FILE,
  cellReadmePath,
  newCellNode,
  viewDirOf,
  builtStepOfTree,
} from "@niulang/core";
import { knowledgeWritePath, type Writer } from "@zhinu/kb";
import { agentEditsDefault } from "@zhinu/core";
import { cellIndexOnce, cellNamesNow, cellsOfName, CellTaken, holdIndexSaves, listProjects, readCellTableText, viewFolders, withBreadboard, writeNode, writeNodes } from "@zhinu/kb-host";
import { ownConfig, parseCellTable, pickRow, rowChoices } from "@zhinu/core";
import { bodiesUsing, BodyNotFound, bodyCommands, cutsOf, paramValues, stepsOf } from "./body.ts";
import { outputsCommands } from "./outputs.ts";
import { slicerHandlers } from "./slicer.ts";
import { bodyColoursOf, colourCommands } from "./colours.ts";
import { boardView } from "./board.ts";
import { heightClaims, loadNiulang, type NiulangData, openNiulangKb, refUsers, sideAbout } from "./kb.ts";
import { drawHandlers } from "./draw.ts";
import { intentHandlers } from "./intent.ts";
import { mateHandlers } from "./mates.ts";
import { assemblyHandlers } from "./assembly.ts";
import { clashTools } from "./clash.ts";
import { drawingHandlers } from "./drawing.ts";
import { harnessSource } from "./harness.ts";
import { sheetCommands } from "./sheet.ts";
import { type StrengthContext, strengthHandlers } from "./strength.ts";
import { vibrationHandlers } from "./vibration.ts";
import { heatHandlers } from "./heat.ts";
import { ARMS, motionHandlers } from "./motion.ts";
import { worldImport } from "./world-import.ts";
import type { ArmsAddon } from "@zhinu/server";
import { explodeHandlers, readExploded } from "./explode.ts";
import { walkthroughHandlers } from "./walkthrough.ts";
import { partTolerances, toleranceCommands } from "./tolerances.ts";
import { madeExact } from "./mesh-exact.ts";
import { checkMaking, makeCommands } from "./make.ts";
import { hashBytes, readStep } from "./step.ts";
import { niulangFeaturesFor } from "./features.ts";
import { NIULANG_READS, NIULANG_WRITERS, writes } from "./kept.ts";
import { type BomLine, bomOf, isBodyOp } from "@niulang/core";
import { journalFor, replyOf, trackHandlers } from "./undo.ts";
import { reviewHandlers } from "./review.ts";
import { readRoutes, routeAnswer, routeHandlers } from "./routes.ts";
import { newItemDir, newNamedDir, projectFolderOfItem, projectOfItemDir } from "./project.ts";

export type Handlers = { [M in Method]: (params: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export interface HandlerOptions {
  /**
   * Add-ons that are on (default: NIULANG_FEATURES, else all: a source checkout, Niulang D0006). Read on every
   * call, so a live set works: inside Zhinü's session it is the workspace's add-ons (Niulang D0048).
   */
  features?: Pick<ReadonlySet<string>, "has">;
  /** Who `by` is: a person, or an agent (the MCP server says agent). Default: a guess from the name (model ids look like models). */
  writerKind?: "human" | "agent";
  /** For agents: the person they work for (Zhinü D0016 `on_behalf_of`). */
  onBehalfOf?: string;
  /** For agents: who runs the model (Zhinü D0016 AgentActor.provider, e.g. "anthropic (cloud)"); "not reported" when not given. */
  provider?: string;
  /** The modelling engine (Niulang D0023); default the server's WebAssembly worker, started on the first pad. */
  engine?: Engine;
  /**
   * An agent writer's mode (Zhinü D0380): "direct" (Auto, the default) keeps its changes when made,
   * "propose" (Manual) makes them proposals (D0033, D0039). Inside Zhinü's session: its person's
   * "Agent changes" setting.
   */
  agentEdits?: "propose" | "direct";
  /**
   * Zhinü commands on a cell (Qixi Q0025, batch 33 n2: a cable's `Cable_Length`): inside Zhinü's session its
   * AddonHost.editCell (the open copy when one is open); elsewhere (CLI, MCP, tests) the files (`editCellHeadless`).
   */
  editCell?: (designDir: string, commands: { type: string; args: unknown }[], actor: Actor, why: string) => Promise<{ open: boolean }>;
}

/** Whether `by`'s changes wait as proposals under these options (Zhinü D0380). */
export const proposesFor = (by: string, o: HandlerOptions = {}): boolean => writerFor(by, o).kind === "agent" && (o.agentEdits ?? agentEditsDefault()) === "propose";

const MODEL_ID = /^(claude|gpt|o\d|qwen|llama|gemma|gemini|mistral|deepseek|phi)[\w.:-]*/i;

export function writerFor(by: string, o: HandlerOptions = {}): Writer {
  const agent = o.writerKind ? o.writerKind === "agent" : MODEL_ID.test(by);
  return agent ? { kind: "agent", id: by, model: by, ...(o.provider?.trim() ? { provider: o.provider.trim() } : {}), ...(o.onBehalfOf ? { onBehalfOf: o.onBehalfOf } : {}) } : { kind: "human", id: by };
}

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

const NotFound = BodyNotFound;

/**
 * Where an item lives, absolute (batch 16 item 12, Niulang D0106): its own folder, and for a board the folders of
 * its Zhinü design and its KiCad board. Zhinü's dropdown lists the items whose folders meet the open design's
 * (designs.list `folders`) under This project, until projects (item 19) say it directly.
 */
export function itemFolders(root: string, dir: string, board: { design?: string; kicadPcb?: string } | undefined): string[] {
  const here = resolve(root, dir);
  const at = (p: string) => resolve(here, p);
  return [...new Set([here, ...(board?.design ? [at(board.design)] : []), ...(board?.kicadPcb ? [dirname(at(board.kicadPcb))] : [])])];
}

/**
 * A cell's views for the Workspace tree (batch 34 w1, Qixi Q0029; session API 42): the folder names under its
 * `views/` that hold something (the Drawing view, `views/drawing/`, since kbSchemaVersion 15, Niulang 0231), and
 * `drawing` too while a knowledge base not migrated yet keeps its drawings in the 3D view (`views/3d/drawings.json`).
 * Reads names only.
 */
export function cellViewFolders(root: string, dir: string): string[] {
  const out = viewFolders(join(root, dir));
  if (!out.includes("drawing") && existsSync(join(root, cellFileAt(root, dir, "drawings.json")))) out.push("drawing");
  return withBreadboard(join(root, dir), out.sort());
}

/**
 * Folders of `_kb/` (and of `_kb/local/`, Qixi Q0005) that `treeSignature` doesn't walk (batch 41 n1): the engine's own
 * index, which opening rewrites (it is made from the rest), and what is never part of the knowledge base: migration
 * backups (679 of Ben's 1,630 files), the trash, write metrics, migration logs. The knowledge base engine ignores them
 * too (`isIgnored`, packages/kb), so nothing Niulang reads is in them. `_kb/local/cells.json` (machine paths, read by
 * kb.ts) is a file, not one of these, so it still counts.
 */
const UNSIGNED_KB_FOLDERS = new Set(["index", "backups", "trash", "metrics", "migrations"]);

/**
 * Every file and folder under `root` with its size and modification time, hashed: what changed since the last
 * open, cheaply (batch 19 item 8). Version control and dependency folders are skipped, and so are `_kb/`'s own
 * folders above (`UNSIGNED_KB_FOLDERS`).
 */
export function treeSignature(root: string): string {
  return treeStamp(root).sig;
}

/**
 * Files changed this recently may change again within one tick of the file system's clock and keep their size and
 * time (git's racy-clean rule, as kb-host's open does): the kept knowledge base keeps their content hashes and checks
 * them before it is handed out again (batch 41 n3).
 */
const RACY_MS = 2000;

/** A mesh's temporary file while the mesh thread writes it (step-mesh-worker.ts). */
const MESH_TMP = /\.mesh\.\d+\.\d+\.\d+\.tmp$/;

/** `treeSignature`, plus the files inside the racy window (absolute paths). `sources`: without the `derived/` folders. */
function treeStamp(root: string, sources = false): { sig: string; racy: string[] } {
  const racy: string[] = [];
  const now = Date.now();
  const h = createHash("sha1");
  const walk = (dir: string) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name === ".git" || e.name === "node_modules") continue;
      const p = join(dir, e.name);
      // The index Qixi rewrites on every open isn't a change, nor are backups, trash, metrics. By folder names, not "/"
      // (batch 40 q6: on Windows the index was never skipped, so the knowledge base was never kept and every item open
      // read it all again).
      // Nor is ink (Qixi Q0107): nothing Niulang makes is read from it, and each stroke made the next 3D open read all again.
      if (e.name === "ink" && e.isDirectory() && dir === join(root, "chat")) continue;
      if (UNSIGNED_KB_FOLDERS.has(e.name) && e.isDirectory() && (dir === join(root, "_kb") || dir === join(root, "_kb", "local"))) continue;
      if (e.isDirectory()) {
        if (sources && e.name === "derived") continue;
        h.update(`d ${p}\n`);
        walk(p);
      } else {
        // A STEP's mesh (batch 41 m1) is derived for the 3D view only, made on open: nothing the knowledge base reads.
        // Its temporary file too (`<step>.mesh.<pid>.<thread>.<job>.tmp`, step-mesh-worker.ts), seen for a moment while a
        // mesh is written: it made the next call read the whole knowledge base again, twice (batch 41 rn).
        if (e.name.endsWith(".mesh") || MESH_TMP.test(e.name)) continue;
        try {
          const st = statSync(p);
          h.update(`f ${p} ${st.size} ${st.mtimeMs}\n`);
          if (now - Math.max(st.mtimeMs, st.ctimeMs) < RACY_MS) racy.push(p);
        } catch {
          /* gone meanwhile */
        }
      }
    }
  };
  walk(root);
  return { sig: h.digest("hex"), racy };
}

/** The content hashes of racy files, to check before a kept copy is handed out again. */
function racyHashes(paths: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of paths) {
    try {
      out.set(p, createHash("sha1").update(readFileSync(p)).digest("hex"));
    } catch {
      out.set(p, "gone");
    }
  }
  return out;
}

/** Whether every racy file kept with a copy still holds what it held (none: always). */
function racyStill(kept: ReadonlyMap<string, string>): boolean {
  for (const [p, h] of kept) {
    let now: string;
    try {
      now = createHash("sha1").update(readFileSync(p)).digest("hex");
    } catch {
      now = "gone";
    }
    if (now !== h) return false;
  }
  return true;
}

/** The assemblies of these handlers' knowledge base, for the servos of a live run (Qixi Q0066). */
export const servoArmsOf = (h: Handlers): ArmsAddon => (h as unknown as { [ARMS]: ArmsAddon })[ARMS];
/** The rebuild on open that is last in line, by knowledge base. */
const rebuilds = new Map<string, Promise<void>>();

export function makeHandlers(rootArg: string, opts: HandlerOptions = {}): Handlers {
  const root = rootArg;
  /**
   * Each body's mesh made in the background if it is missing (batch 41 m1, Niulang 0238): `item.get` / `assembly.get`
   * answer at once, and the page's next look (or `open`, which waits for it) finds the mesh there.
   */
  const meshesLater = <V extends { bodies: { step: string }[] }>(v: V): V => {
    if (process.env.NIULANG_MESHES === "0") return v;
    for (const b of v.bodies) void ensureStepMesh(join(root, b.step), { kbRoot: root }).catch(() => undefined);
    return v;
  };
  const on = opts.features ?? niulangFeaturesFor(root).on;
  // The opened knowledge base, kept while nothing under the root changed (batch 19 item 8): opening it indexes every
  // file (~0.9 s on Ben's 784-file workspace) and opening an item asks for it several times (item.get, body.get per
  // body, assembly.get, fit.check…), which made switching items take 15–30 s. A stat walk (~10 ms) says whether
  // anything changed since; our own writes drop it at once.
  let cached: { sig: string; racy: Map<string, string>; at: ReturnType<typeof openNiulangKb> } | undefined;
  // "read" once any open() during an item.get / assembly.get read the knowledge base again (batch 41 n1: it said "kept"
  // when the last of several opens in the call was kept, though an earlier one had read it all).
  let lastOpen: "kept" | "read" = "read";
  /** How often the knowledge base was read again (batch 41 n1): for the tests and kept-bench.ts. */
  const stats = { reads: 0, kept: 0, dataReads: 0 };
  // Niulang's files alone (loadNiulang), for calls that need no index (batch 41 n2: items.list). Opening the whole
  // knowledge base also loads every Zhinü design and its netlist (zhinuPlugins) and indexes every file; listing items
  // needs none of that, and it was most of the page's first wave. Kept for the same tree signature as `cached`, and
  // handed to the next full open of that tree, so nothing is read twice. Bound: one (the last tree's); dropped with
  // `cached` by every writer.
  let dataCached: { sig: string; racy: Map<string, string>; data: NiulangData } | undefined;
  const open = () => {
    const { sig, racy } = treeStamp(root);
    if (cached?.sig === sig && racyStill(cached.racy)) {
      stats.kept++;
      return cached.at;
    }
    lastOpen = "read";
    stats.reads++;
    const given = dataCached?.sig === sig && racyStill(dataCached.racy) ? dataCached.data : undefined;
    // Hashed before reading: a racy file changed while it is read fails its check next time (read again).
    const hashes = racyHashes(racy);
    const at = openNiulangKb(root, given ? { data: given } : {});
    cached = { sig, racy: hashes, at };
    at.catch(() => {
      if (cached?.at === at) cached = undefined;
    });
    return at;
  };
  const openData = async (): Promise<NiulangData> => {
    const { sig, racy } = treeStamp(root);
    if (cached?.sig === sig && racyStill(cached.racy)) {
      stats.kept++;
      return (await cached.at).data;
    }
    if (dataCached?.sig === sig && racyStill(dataCached.racy)) {
      stats.kept++;
      return dataCached.data;
    }
    stats.dataReads++;
    const hashes = racyHashes(racy);
    const data = loadNiulang(root);
    dataCached = { sig, racy: hashes, data };
    return data;
  };
  /** How many times the kept knowledge base was dropped (body.ts: whether anything here wrote during a build). */
  let generation = 0;
  const forget = () => {
    generation++;
    cached = undefined;
    dataCached = undefined;
  };

  /** A body's refs as they stand against its STEP now (re-matched in memory if the STEP changed). */
  async function bodyView(d: NiulangData, bodyId: string): Promise<BodyView & { hash?: string; changed: boolean; fits?: FaceFit[] }> {
    const b = d.bodies.get(bodyId)!;
    const refs = [...d.refs.values()].filter((r) => r.value.body === bodyId).map((r) => r.value);
    const abs = join(root, b.step);
    if (!existsSync(abs)) return { body: b.value, step: b.step, refs: refs.map((r) => ({ ...r, lost: true })), changed: true };
    const hash = hashBytes(new Uint8Array(readFileSync(abs)));
    const changed = !!b.value.stepHash && b.value.stepHash !== hash;
    if (!changed) return { body: b.value, step: b.step, refs: b.value.mesh && !bodies.isBuilding(bodyId) ? await stillRound(abs, `${hash} ${b.value.mesh.unit ?? ""}`, refs) : refs, hash, changed };
    // Being rebuilt (batch 33 c4): the STEP is written before its sidecar and refs, so between the two it looks
    // changed. Its refs are as stored until the build has written them; reading the STEP here would hold the server's
    // main thread (8 s for the pilot's 1719-face panel) for every viewer that asks meanwhile, for nothing.
    if (bodies.isBuilding(bodyId)) return { body: b.value, step: b.step, refs, changed: false };
    const { faces } = await readStep(abs);
    const now = refs.map((r): NamedRef => {
      // An axis with no face of its own (0244: a spring's) is where it was put, whatever the faces do.
      if (!r.faces.length && !r.lost && r.geometry.type === "axis") return r;
      const found = matchFaces(r.faces, faces);
      if (!found) return { ...r, lost: true };
      const { lost: _lost, ...rest } = r;
      // A corner (a point ref on several faces, Niulang D0137) stays a point: where its flat faces meet now, else where it was.
      if (r.geometry.type === "point" && r.faces.length > 1) return { ...rest, faces: found.map(fingerprintOf), geometry: { type: "point", at: cornerPoint(found) ?? r.geometry.at } };
      return { ...rest, faces: found.map(fingerprintOf), geometry: geometryOf(found) };
    });
    return { body: b.value, step: b.step, refs: now, hash, changed, fits: faces };
  }

  /**
   * Face numbers are of one shape of the body (Qixi Q0105): the part rebuilt since, the same number is another face, and
   * a Delete took that one. `shape` is what the asker counted on; nothing given: as before. A STEP changed outside since
   * it was read keeps its old hash in the knowledge base, and a window shows it by that one.
   */
  async function sameShape(b: { value: { title: string; stepHash?: string | undefined; id: string }; step: string }, shape: string | undefined): Promise<void> {
    if (!shape || shape === hashBytes(new Uint8Array(readFileSync(join(root, b.step))))) return;
    if (shape === b.value.stepHash && !bodies.isBuilding(b.value.id)) return;
    throw new Error(`${b.value.title} changed since those faces were picked, so their numbers can be other faces now. Nothing was changed: pick them again`);
  }

  /**
   * A mesh file's faces are found by our own reader, so they can change while the file doesn't (Niulang 0248: a flat between
   * two rounded corners was read as one huge round). A round face named before that and not there now is lost, and says so;
   * else it would go on standing for an axis the part doesn't have. Only rounds are asked: a flat was never read wrong.
   */
  const roundThere = new Map<string, boolean>();
  async function stillRound(abs: string, file: string, refs: NamedRef[]): Promise<NamedRef[]> {
    const ask = refs.filter((r) => !r.lost && r.faces.some((f) => f.surface === "cylinder"));
    if (!ask.length) return refs;
    const keyOf = (r: NamedRef) => `${file} ${JSON.stringify(r.faces)}`;
    if (ask.some((r) => !roundThere.has(keyOf(r)))) {
      const read = await readStep(abs).catch(() => undefined); // can't be read now: nothing is said about them
      if (!read) return refs;
      if (roundThere.size > 5000) roundThere.clear();
      for (const r of ask) roundThere.set(keyOf(r), !!matchFaces(r.faces, read.faces));
    }
    return refs.map((r) => (ask.includes(r) && roundThere.get(keyOf(r)) === false ? { ...r, lost: true } : r));
  }

  async function itemView(d: NiulangData, index: Awaited<ReturnType<typeof open>>["kb"]["index"], itemId: string): Promise<ItemView> {
    const it = d.items.get(itemId);
    if (!it && itemId.includes("/") && existsSync(join(root, itemId))) throw new NotFound(`${itemId} carries the same id as another cell, so it can't be told apart here: give one of them an id of its own (the \`id\` in its README.md)`);
    if (!it) throw new NotFound(`no item "${itemId}" in this knowledge base (items: ${[...d.items.keys()].join(", ") || "none"})`);
    const bodies: BodyView[] = [];
    for (const b of [...d.bodies.values()].filter((x) => x.item === itemId).sort((x, y) => x.file.localeCompare(y.file))) {
      const v = await bodyView(d, b.value.id);
      const users = refUsers(index, v.refs.map((r) => r.id));
      bodies.push({ body: v.body, step: v.step, refs: v.refs, ...(Object.keys(users).length ? { refUsers: users } : {}), colours: bodyColoursOf(d, b.value.id) });
    }
    const board = d.boards.get(itemId);
    const wheel = await wheelOf(d, itemId);
    return { item: it.value, dir: it.dir, bodies, ...(wheel ? { wheel } : {}), ...(board ? { board: boardView(board, heightClaims(index, itemId)) } : {}) };
  }

  const readPin = async (d: NiulangData, item: string): Promise<LibraryPin | undefined> => pinOf(d, item);

  /** What a generated part with teeth is (0244), from its pin, only while the part is as it was made: worked out once per open. */
  const wheels = new WeakMap<NiulangData, Map<string, ItemView["wheel"]>>();
  async function wheelOf(d: NiulangData, item: string): Promise<ItemView["wheel"]> {
    let of = wheels.get(d);
    if (!of) wheels.set(d, (of = new Map()));
    if (!of.has(item)) {
      const pin = await readPin(d, item);
      of.set(item, pin?.wheel && pin.functionHash === placedHash(d, item) ? pin.wheel : undefined);
    }
    return of.get(item);
  }

  function findAssembly(d: NiulangData, s: string) {
    const a = d.assemblies.get(s) ?? [...d.assemblies.values()].find((x) => x.value.id === s || d.items.get(x.item!)?.value.title.toLowerCase() === s.toLowerCase());
    if (!a) throw new NotFound(`no assembly "${s}" (assemblies: ${[...d.assemblies.keys()].join(", ") || "none"})`);
    return a;
  }

  async function assemblyView(s: string): Promise<AssemblyView & { _dir: string }> {
    await freshBoards([findAssembly((await open()).data, s).item!]);
    const { kb, data: d } = await open();
    const a = findAssembly(d, s);
    const owner = d.items.get(a.item!)!;
    const instances: AssemblyView["instances"] = [];
    for (const inst of a.value.instances) {
      const view = await itemView(d, kb.index, inst.item);
      // One of the assembly cell's own bodies (Niulang 0229): only that body of it is placed here.
      if (inst.body) {
        const own = view.bodies.filter((b) => b.body.id === inst.body);
        // Once: `d` is the kept knowledge base, and every assembly.get would add the same line again (batch 41 n1).
        const problem = `${a.file}: instance ${inst.id} places body ${inst.body}, which ${view.item.title} hasn't (its bodies: ${view.bodies.map((b) => b.body.id).join(", ") || "none"})`;
        if (!own.length && !d.problems.includes(problem)) d.problems.push(problem);
        view.bodies = own;
      }
      instances.push({ id: inst.id, alias: inst.alias, transform: inst.transform, view, ...(inst.body ? { body: inst.body } : {}), ...(inst.supplied ? { supplied: true } : {}) });
    }
    const ids = new Set(instances.map((i) => i.view.item.id));
    const interfaces = [...d.interfaces.values()].map((x) => x.value).filter((x) => x.sides.every((side) => ids.has(side.item))).sort((x, y) => x.id.localeCompare(y.id));
    const exploded = readExploded(root, owner.dir); // Niulang D0172 (additive)
    const bom = bomOf(owner.value.id, a.value.instances, (c) => { const v = d.items.get(c)?.value; return v && { ...v, cuts: cutsOf(d, c).cuts }; });
    return { assembly: a.value, item: owner.value, instances, ...(bom.lines.length || bom.supplied.length ? { bom } : {}), interfaces, ...(exploded.length ? { exploded } : {}), ...(existsSync(join(root, cellFilePath(owner.dir, MOTION_FILE))) ? { motion: true as const } : {}), _dir: owner.dir };
  }

  /**
   * Whether items.list lists a cell. A library cell (Niulang 0229) is listed once it has something of Niulang's: bodies
   * or an assembly view. The rest of a library (symbols, footprints) is Zhinü's Library view's, not Niulang's Items.
   */
  const isListed = (d: NiulangData, i: { value: { id: string }; library?: string }) => !i.library || d.assemblies.has(i.value.id) || [...d.bodies.values()].some((b) => b.item === i.value.id);

  /** One item's row as items.list has it (id, dir, title, cellKind), without listing every item (batch 41 n2). */
  async function itemRow(id: string) {
    const d = await openData();
    const i = d.items.get(id);
    return i && isListed(d, i) ? { id: i.value.id, dir: i.dir, title: i.value.title, cellKind: i.value.cellKind } : undefined;
  }

  const strip = ({ _dir, ...v }: AssemblyView & { _dir: string }): AssemblyView => v;

  /** The mates an assembly's cell has (its own file's). */
  const matesOf = async (item: string) => [...(await openData()).mates.values()].filter((m) => m.item === item).map((m) => m.value);
  /** An assembly with everything inside its sub-assemblies (0243, nested.ts), named in full. */
  const inside = { sub: async (cell: string) => strip(await assemblyView(cell)), mates: matesOf };
  /** The drive limits a cell keeps, as its own Drive means them. */
  const limitsOf = async (cell: string) => {
    const stored = readDriveLimits(root, (await openData()).items.get(cell)!.dir);
    if (!Object.keys(stored).some((k) => k.startsWith("free:"))) return { mates: Object.fromEntries(Object.entries(stored).map(([k, l]) => [k.slice("mate:".length), l])), free: [] };
    const n = await nestedAssembly(inside, await inside.sub(cell));
    return keptLimits(stored, n.view, [...standing(n.view, await matesOf(cell)).mates, ...n.mates]);
  };
  const nested = (view: AssemblyView) => nestedAssembly({ ...inside, limits: limitsOf }, view, { longNames: true });

  // Your own undo (Niulang D0107): every file a tracked command writes is kept as it was before.
  const journal = journalFor(root);

  async function write(path0: string, node: Record<string, unknown>, by: string) {
    forget();
    // A knowledge record goes to its kind's file (Qixi Q0042): the file the undo journal keeps is that one.
    const path = knowledgeWritePath(path0, node.kind);
    journal.touch(path);
    if (path.endsWith("3d.jsonl")) journal.touch(buildsPathOf(path)); // its trees' build results (derived), undone with it
    // A view file (3d.jsonl / assembly.jsonl, e18): put by id, header folded (view-store.ts); else the engine's writeNode.
    const r = isView3dFile(path) ? (await writeViewNodes(root, [{ path, node }], writerFor(by, opts)))[0]! : await writeNode(root, { path, node }, writerFor(by, opts));
    if (!r.written) throw new Error(r.message);
    if (r.id) journal.wrote(r.path ?? path, r.id); // a refused command later takes back only its own nodes (batch 34 k1)
    return r;
  }

  /** Store a body's re-matched refs and its STEP hash (after a STEP changed, on the next write to it). */
  async function storeRematch(d: NiulangData, bodyId: string, by: string) {
    const v = await bodyView(d, bodyId);
    const b = d.bodies.get(bodyId)!;
    if (v.changed) for (const r of v.refs) await write(d.refs.get(r.id)!.file, r as unknown as Record<string, unknown>, by);
    if (v.hash && b.value.stepHash !== v.hash) await write(b.file, { ...b.value, stepHash: v.hash } as unknown as Record<string, unknown>, by);
  }

  /** Several nodes at once (kb-host writeNodes, Niulang D0113): a rebuild's refs, sidecar and result. */
  async function writeMany(list0: { path: string; node: Record<string, unknown> }[], by: string) {
    forget();
    const list = list0.map((x) => ({ ...x, path: knowledgeWritePath(x.path, x.node.kind) })); // Qixi Q0042
    for (const x of list) {
      journal.touch(x.path);
      if (x.path.endsWith("3d.jsonl")) journal.touch(buildsPathOf(x.path));
    }
    const views = list.filter((x) => isView3dFile(x.path));
    const rs = [...(views.length ? await writeViewNodes(root, views, writerFor(by, opts)) : []), ...(await writeNodes(root, list.filter((x) => !isView3dFile(x.path)), writerFor(by, opts)))];
    for (const r of rs) if (r.written && r.id && r.path) journal.wrote(r.path, r.id);
    const bad = rs.find((r) => !r.written);
    if (bad) throw new Error(bad.message);
  }

  let engine = opts.engine;
  const getEngine = async () => (engine ??= (await import("@niulang/engine")).serverEngine());

  /** A collection file (a map of id → node) that doesn't exist yet starts empty, so writeNode adds entries to it. */
  const ensureCollection = (path: string) => {
    const abs = join(root, path);
    if (existsSync(abs) || isView3dFile(path) || path.endsWith(".jsonl")) return; // a .jsonl is made by its first write (view-store.ts, planWrite)
    journal.touch(path);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, "{}\n");
  };

  /**
   * Derived output rebuilt on open (e18, Niulang 0226): a body with a feature tree whose built STEP isn't there (a
   * fresh clone: `derived/` is git-ignored; a migrated knowledge base; someone deleted it) is built again, writing
   * only derived files. A body that can't be built (no engine, a failing feature) opens without its shape, as before.
   */
  async function rebuildMissing(items: string[]) {
    await freshBoards(items);
    if (!missingOf((await open()).data, items).length) return;
    // One at a time over a knowledge base: a breadboard asks for all its parts' shapes at once. Side by side
    // five cells took 237 s and 1370 MB, in line about 120 s and 1280 MB (batch 46 item 5).
    const mine = (rebuilds.get(root) ?? Promise.resolve()).then(() => rebuildNow(items));
    const last = mine.catch(() => undefined).then(() => { if (rebuilds.get(root) === last) rebuilds.delete(root); });
    rebuilds.set(root, last);
    return mine;
  }

  /**
   * A board laid out in Qixi has its parts' own shapes in an assembly (Qixi Q0593): `derived/board.step`, made again when
   * the layout, the schematic or a shape changed since it was last looked at. A board that came with a body keeps that; one
   * that can't be made (no closed edge yet) opens without, as before.
   */
  const boardsSeen = new Map<string, string>();
  async function freshBoards(items: string[]) {
    const { data: d } = await open();
    // Down through the assemblies in assemblies.
    const all = new Set<string>(), into = (id: string) => {
      if (all.has(id)) return;
      all.add(id);
      for (const i of d.assemblies.get(id)?.value.instances ?? []) into(i.item);
    };
    items.forEach(into);
    const found = [...all].flatMap((id) => {
      const it = d.items.get(id);
      return it?.value.cellKind === "board" && ![...d.bodies.values()].some((b) => b.item === id && b.value.id !== `${id}-board`) ? [{ id, title: it.value.title, dir: it.dir }] : [];
    });
    if (!found.length) return;
    // Loaded for the first board only: it brings the layout and the part libraries, which a first read needn't wait for.
    const { boardBodyFile, hasOwnLayout, refreshBoardBody } = await import("@zhinu/server/board-models");
    const boards = found.filter((b) => hasOwnLayout(root, b.dir));
    if (!boards.length) return;
    const { sig } = treeStamp(root, true);
    for (const b of boards) {
      if (boardsSeen.get(b.id) === sig && existsSync(join(root, boardBodyFile(b.dir)))) continue;
      await refreshBoardBody(root, b.dir, b).catch((e: Error) => console.warn(`[niulang] ${b.title}: its board isn't drawn in 3D: ${e.message}`));
      boardsSeen.set(b.id, sig);
    }
  }

  /** The items' bodies with a feature tree and no built file. */
  function missingOf(d: NiulangData, items: string[]): string[] {
    const want = new Set(items);
    return [...d.trees.values()].filter((t) => t.stored && t.item && want.has(t.item) && !existsSync(join(root, builtStepOfTree(viewDirOf(dirOf(t.file)), t.value, d.bodies.get(t.value.body)?.step)))).map((t) => t.value.body);
  }

  async function rebuildNow(items: string[]) {
    const { data: d } = await open();
    // Each body writes derived files only, and each would make the next one read the whole knowledge base again (15 reads
    // for a Nano). What was read stays good until a file that isn't derived changes, or a body is built from one just built.
    let kept: { sig: string; racy: Map<string, string>; at: ReturnType<typeof open> } | undefined;
    const sources = () => {
      const { sig, racy } = treeStamp(root, true);
      if (kept?.sig !== sig || !racyStill(kept.racy)) kept = { sig, racy: racyHashes(racy), at: open() };
      return kept.at;
    };
    const built: string[] = [];
    for (const body of missingOf(d, items)) {
      if (built.some((b) => bodiesUsing(d, b).includes(body))) (kept = undefined), (built.length = 0);
      await bodies.rebuildDerived(body, sources).catch(() => undefined);
      built.push(body);
    }
  }

  // Bodies with history and the pad (Niulang D0031–D0034): body.ts.
  const bodies = bodyCommands({ root, open, write, writeMany, ensureCollection, engine: getEngine, writer: (by) => writerFor(by, opts), proposes: (by) => proposesFor(by, opts), touch: (rel) => journal.touch(rel), generation: () => generation, openData: () => openData() });

  /** Solve for a view; a malformed sketch still shows, with the reason as its report. */
  function safeSolve(sk: Sketch): ReturnType<typeof solveSketch> {
    try {
      return solveSketch(sk);
    } catch (e) {
      return { sketch: sk, report: { status: "failed", dof: 0, unknowns: 0, equations: 0, error: Infinity, conflicting: [], redundant: [], rigid: [], free: [], text: `Can't solve: ${(e as Error).message}` } };
    }
  }

  /**
   * How sketch.edit's `external` ops find their geometry (D0094, D0095): another sketch's element, checked and
   * projected here; a body edge, projected by the engine on the body as it is just before the first feature that
   * uses this sketch (the whole body if none does yet). Edge refs may be given by name; they're stored by id.
   */
  async function externalResolver(d: NiulangData, sketchId: string, item: string | undefined, sk: Sketch, ops: readonly { op: string; source?: ExternalSource }[], by: string): Promise<(s: ExternalSource) => ExternalGeometry> {
    const all = new Map([...d.sketches].map(([k, v]) => [k, { sketch: v.value, ...(v.item ? { item: v.item } : {}) }] as const));
    const own = item ? [...d.bodies.values()].filter((b) => b.item === item).map((b) => b.value.id) : [];
    const refId = (x: string) => ((own.length ? refNamed(d, x, own) : undefined) ?? refNamed(d, x))?.id;
    const edges = new Map<string, ExternalGeometry | Error>();
    for (const op of ops) {
      if (op.op !== "external" || op.source?.kind !== "edge") continue;
      const pick = op.source.edge;
      ownFaces(d, item, undefined, { edges: [pick] }); // the sketch's own part, as `checkSketchSource` asks of a sketch's
      const ids = ("between" in pick ? pick.between : [pick.of]).map((x) => refId(x) ?? x);
      // Stored by id (names change, D0003).
      if ("between" in pick) pick.between = [ids[0]!, ids[1]!]; else pick.of = ids[0]!;
      const ref = d.refs.get(ids[0]!)?.value;
      if (!ref) { edges.set(JSON.stringify(pick), new BodyNotFound(`no ref "${ids[0]}": name the faces the edge is between (niulang_body lists a body's refs)`)); continue; }
      const t = d.trees.get(ref.body);
      if (!t) { edges.set(JSON.stringify(pick), new Error(`${ref.name} is on ${ref.body}, which has no features to take an edge from`)); continue; }
      const before = usersOf(d, sketchId).find((f) => f.value.body === ref.body)?.value.id;
      const { steps } = stepsOf(root, d, ref.body, t.value);
      const e = await getEngine();
      const r = await e.call("build", { steps, project: { edges: [pick], plane: sk.plane, ...(before ? { before } : {}) } }, { by, label: `edge for ${sketchId}` });
      if (r.shape) await e.call("release", { shapes: [r.shape] }).catch(() => undefined);
      const got = r.projected?.[0];
      edges.set(JSON.stringify(pick), !got ? new Error("the engine didn't project the edge") : "error" in got ? new Error(got.error) : got.geometry);
    }
    return (src) => {
      if (src.kind === "sketch") return projectSketchElement(checkSketchSource(all, { id: sketchId, ...(item ? { item } : {}) }, src), src.element, sk.plane);
      const g = edges.get(JSON.stringify(src.edge));
      if (!g) throw new Error("that edge wasn't projected");
      if (g instanceof Error) throw g;
      return g;
    };
  }

  /** The features (pads, pockets) that extrude a sketch. */
  const usersOf = (d: NiulangData, sketchId: string) => [...d.features.values()].filter((f) => sketchesUsed(f.value).includes(sketchId));

  /**
   * Sketches that use this one's geometry (D0094), brought up to date and solved, nearest first; their ids. Run
   * after a sketch is written (a sketch edit, or a parameter change that moved a bound dimension, D0196).
   */
  async function followSketch(sketchId: string, by: string): Promise<string[]> {
    let d = (await open()).data;
    const followed: string[] = [];
    for (const id of followers(new Map([...d.sketches].map(([k, v]) => [k, v.value] as const)), sketchId)) {
      const x = d.sketches.get(id)!;
      const fresh = refreshExternal(x.value, (s) => d.sketches.get(s)?.value);
      if (!fresh.changed) continue;
      const solved = safeSolve(fresh.sketch);
      const next = solved.report.status === "over" || solved.report.status === "failed" ? fresh.sketch : solved.sketch;
      await write(x.file, { ...next, provenance: undefined } as unknown as Record<string, unknown>, by);
      followed.push(id);
      d = (await open()).data;
    }
    return followed;
  }

  /** Where a sketch goes: a datum plane, or a picked planar face's plane (origin at the face's centroid, x along the world axis least along the normal). */
  function planeOfSupport(d: NiulangData, sup: NonNullable<Sketch["support"]>): SketchPlane {
    return datumPlane(basePlaneOfSupport(d, sup), sup); // offset / angle (Niulang D0151)
  }
  function basePlaneOfSupport(d: NiulangData, sup: NonNullable<Sketch["support"]>): SketchPlane {
    if (sup.kind === "datum") return DATUM_PLANES[sup.plane];
    const ref = d.refs.get(sup.ref)?.value ?? [...d.refs.values()].find((r) => r.value.name === sup.ref)?.value;
    if (!ref) throw new NotFound(`no named ref "${sup.ref}" to sketch on`);
    if (ref.geometry.type !== "plane") throw new Error(`${ref.name} isn't a flat face (it's ${ref.geometry.type}): a sketch needs a plane`);
    const n = ref.geometry.normal;
    const axes: [number, number, number][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const a = axes.sort((p, q) => Math.abs(p[0] * n[0] + p[1] * n[1] + p[2] * n[2]) - Math.abs(q[0] * n[0] + q[1] * n[1] + q[2] * n[2]))[0]!;
    const k = a[0] * n[0] + a[1] * n[1] + a[2] * n[2];
    const x: [number, number, number] = [a[0] - k * n[0], a[1] - k * n[1], a[2] - k * n[2]];
    const l = Math.hypot(...x);
    return { origin: ref.geometry.origin, normal: n, xDir: [x[0] / l, x[1] / l, x[2] / l] };
  }

  // Parameters, configurations, mass and exports (Niulang D0164–D0167): outputs.ts.
  const partsOf = async (item: string) => {
    const { data: d } = await open();
    const it = d.items.get(item)!.value;
    const own = cutsOf(d, item);
    const listed = d.assemblies.has(item) ? (await assemblyView(item)).bom ?? { lines: [], supplied: [] } : undefined;
    const self: BomLine = { cell: item, title: it.title, qty: 1, ...(it.partNumber ? { partNumber: it.partNumber } : {}), ...(own.cuts.length ? { cuts: own.cuts } : {}) };
    // A part is its one line; an assembly's own bodies are no lines (Niulang 0229), unless one is a frame that has to be sawn.
    const lines = [...(!listed || own.cuts.length ? [self] : []), ...(listed?.lines ?? [])];
    const nested = (listed?.lines ?? []).filter((l) => d.assemblies.has(l.cell)).map((l) => `${l.title} is an assembly: what it is made of is in its own parts list.`);
    return { bom: { lines, supplied: listed?.supplied ?? [] }, notes: [...[item, ...(listed?.lines ?? []).map((l) => l.cell)].flatMap((c) => cutsOf(d, c).notes), ...nested] };
  };
  const { handlers: outputs, forSlicer, sliceMark, keepSlice } = outputsCommands({ root, parts: partsOf, checkMaking: (m) => checkMaking(root, m), open, write, isAgent: (by) => writerFor(by, opts).kind === "agent", ensureCollection, engine: getEngine, recompute: (body, by) => handlers["body.recompute"]({ body, by }).then((a) => ({ ...(a.tree.result ? { result: a.tree.result } : {}), text: a.text })), assembly: (item) => handlers["assembly.get"]({ item }), touch: (rel) => journal.touch(rel),
    // A parameter moved bound sketch dimensions (D0196): the sketches that follow them, and the bodies built on any of them.
    sketchesMoved: async (ids, by) => {
      const followed: string[] = [];
      for (const id of ids) followed.push(...await followSketch(id, by)); // one at a time: each writes files
      const { data: d } = await open();
      return new Set([...ids, ...followed].flatMap((id) => usersOf(d, id).map((f) => f.value.body)));
    },
  });

  // Colours on faces, features, bodies and parts (Niulang D0227): colours.ts.
  const colours = colourCommands({ open, write, setPartColour: (item, colour, by) => handlers["params.set"]({ item, colour, by }) });

  // Tolerances on sizes (Niulang 0246): tolerances.ts.
  const tolerances = toleranceCommands({
    open, write,
    isAgent: (by) => writerFor(by, opts).kind === "agent",
    view: (body) => handlers["body.get"]({ body }),
    faces: async (body) => { const b = (await open()).data.bodies.get(body); return b ? (await readStep(join(root, b.step))).faces : []; },
  });

  /** What cells.ts needs (Niulang D0216): the knowledge base, writes, and the commands placing uses. */
  const cellContext = (): CellContext => ({
    root,
    open: async () => (await open()).data,
    writer: (by) => writerFor(by, opts),
    newItem: async (id, title, project, by) => {
      const { data: d } = await open();
      const dir = newItemDir(root, d, id, { ...(project ? { project } : {}), title, by });
      await write(cellReadmePath(dir), newCellNode({ id, title }), by);
      return dir;
    },
    ensureCollection,
    writeMany,
    paramsGet: (item) => handlers["params.get"]({ item }),
    paramsSet: (p) => handlers["params.set"](p),
    recompute: async (body, by) => { const a = await handlers["body.recompute"]({ body, by }); return { ...(a.tree.result?.status ? { status: a.tree.result.status } : {}), text: a.text }; },
    stepImport: (p) => handlers["step.import"](p),
    assemblyAdd: (x) => handlers["assembly.add"](x),
    assemblyCreate: (x) => handlers["assembly.create"](x),
    exportStep: async (item, out, by) => ({ file: (await handlers["export.mesh"]({ item, format: "step", out, by })).file }),
    writePin: async (item, pin, by) => {
      const dir = (await open()).data.items.get(item)?.dir;
      if (dir === undefined) throw new Error(`no item ${item} to pin`);
      await write(cellFilePath(dir, "library.json"), { id: `library-${item}`, kind: "library-pin", schemaVersion: 1, ...pin }, by);
    },
    readPin: async (item) => readPin((await open()).data, item),
  });

  const clash = clashTools({ root, open, assemblyView, nested, engine: getEngine, write, touch: (rel) => journal.touch(rel), isAgent: (by) => writerFor(by, opts).kind === "agent" });
  /** The folders of these cells, for an undo that stays in what a window shows (Qixi Q0089). */
  const foldersOf = async (cells: readonly string[] | undefined): Promise<string[] | undefined> =>
    journal.foldersOf(cells, [...(await openData()).items].map(([id, i]) => [id, i.dir] as const));
  const handlers: Handlers = {
    ...outputs,
    ...colours,
    ...tolerances,
    // Can it be made? (Niulang 0250): make.ts.
    ...makeCommands({ root, open, refs: async (body) => (await bodyView((await open()).data, body)).refs }),
    // Sheet metal's flat pattern (batch 21 item G, Niulang D0186): kb-niulang/src/sheet.ts.
    ...sheetCommands({ root, open, engine: getEngine, touch: (rel) => journal.touch(rel) }),
    // Measuring (Niulang D0101, D0102): kb-niulang/src/measure.ts.
    ...measureHandlers({ root, items: (p) => handlers["items.list"](p), row: itemRow, item: (p) => handlers["item.get"](p), assembly: (p) => handlers["assembly.get"](p), write, writer: (by) => writerFor(by, opts), faceWords, rolledBack: async (body) => !!(await handlers["body.get"]({ body })).tree.tip, nameFaces: async (body, faces, name, by) => (await handlers["ref.name"]({ body, name, role: "other", faces, by })).id, touch: (rel) => journal.touch(rel) }),
    // Your own changes, with what it undid (Niulang D0107): undo.ts.
    async undo({ by, anyway, cells }) {
      await journal.settled(by); // your change still on its way is the one to undo (undo.ts settled)
      const within = await foldersOf(cells);
      return replyOf(() => journal.undo(by, anyway === true, within));
    },
    async redo({ by, anyway, cells }) {
      await journal.settled(by);
      const within = await foldersOf(cells);
      return replyOf(() => journal.redo(by, anyway === true, within));
    },
    // Mates (Niulang D0039–D0042): kb-niulang/src/mates.ts.
    ...mateHandlers({ root, open, assemblyView, nested, write, writer: (by) => writerFor(by, opts), proposes: (by) => proposesFor(by, opts), fitOn: () => methodOn("fit.check", on), touch: (rel) => journal.touch(rel) }),
    // Cable routes (Qixi Q0025, batch 33 n1): kb-niulang/src/routes.ts. The cable cell's conductors are read with zhinu-link on.
    ...routeHandlers({ root, open, assemblyView, write, engine: getEngine, linkOn: () => methodOn("fit.check", on), touch: (rel) => journal.touch(rel), writer: (by) => writerFor(by, opts), proposes: (by) => proposesFor(by, opts), ...(opts.editCell ? { editCell: opts.editCell } : {}) }),
    // Making assemblies and driving joints (Niulang D0086–D0089): kb-niulang/src/assembly.ts.
    ...assemblyHandlers({ root, open, assemblyView, nested, write, writer: (by) => writerFor(by, opts), proposes: (by) => proposesFor(by, opts), mateEdit: (p) => handlers["mate.edit"](p), featureAdd: (p) => handlers["feature.add"](p), ...(methodOn("motion.set", on) ? { motionSet: (p) => handlers["motion.set"](p) } : {}), touch: (rel, created) => journal.touch(rel, created) }),
    async "engine.get"() {
      const problem = await (await getEngine()).checkNative?.();
      return problem ? { problem } : {};
    },
    async "items.list"() {
      const d = await openData(); // no index and no Zhinü designs (batch 41 n2)
      // `project` (Niulang D0115): the project folder the item is in, and that project's title.
      const titles = new Map(listProjects(root).map((p) => [p.folder, p.title]));
      return [...d.items.values()].filter((i) => isListed(d, i)).map((i) => {
        const p = projectFolderOfItem(i.dir);
        // A board with no board file read (a Zhinü schematic) has no body to show (batch 30 e3, Niulang 0228).
        const noBody = i.value.cellKind === "board" && !d.boards.has(i.value.id);
        return { id: i.value.id, title: i.value.title, cellKind: i.value.cellKind, dir: i.dir, ...(i.value.children.length ? { children: i.value.children.map((c) => c.cell) } : {}), folders: itemFolders(root, i.dir, i.value.board), views: cellViewFolders(root, i.dir), ...(p ? { project: { folder: p, title: titles.get(p) ?? p } } : {}), ...(noBody ? { noBody: true as const } : {}) };
      }).sort((a, b) => a.id.localeCompare(b.id));
    },
    async "projects.list"() {
      return listProjects(root).map(({ folder, title, main, items, dirs, lone }) => ({ folder, title, ...(main ? { main } : {}), items, dirs, ...(lone ? { lone } : {}) }));
    },
    async "item.get"({ item }) {
      await rebuildMissing([item]);
      const { kb, data } = await open();
      return meshesLater(await itemView(data, kb.index, item));
    },
    async "assembly.get"({ item, row }) {
      {
        const { data } = await open();
        await rebuildMissing([item, ...(data.assemblies.get(item)?.value.instances.map((i) => i.item) ?? [])]);
      }
      const raw = await assemblyView(item);
      for (const i of raw.instances) meshesLater(i.view);
      const v0 = strip(raw);
      // Its cable routes (Qixi Q0025): geometry in plain code, cheap; left out when it has none (additive).
      const v = await (async () => {
        const { data } = await open();
        const file = data.assemblies.get(raw.item.id)?.file;
        const rs = file ? readRoutes(root, file) : [], index = cellIndexOnce(root);
        return rs.length ? { ...v0, routes: rs.map((r) => routeAnswer(root, data, v0, r, methodOn("fit.check", on), index)) } : v0;
      })();
      // A configurable cell (Qixi Q0007): the row's choice fills each option (an instance by alias or id), or leaves it out.
      const text = readCellTableText(root, raw._dir);
      if (text === undefined) return v;
      // A broken table or an unknown row never stops the assembly opening: as drawn, with the reason.
      let table: ReturnType<typeof parseCellTable>, r: ReturnType<typeof pickRow>;
      try {
        table = parseCellTable(text);
        r = pickRow(table, row);
      } catch (e) {
        return { ...v, rowError: (e as Error).message };
      }
      if (!r) return v;
      const choices = rowChoices(table, r);
      const { kb, data } = await open();
      const applied: string[] = [];
      const instances: AssemblyView["instances"] = [];
      // BOM & configs (Qixi Q0022): the config's per-part changes too, by the instance's alias or id (as a designator):
      // not fitted → left out; replaced by another cell, or none; the part's own config ("bracket: short").
      const keyed = <T,>(m: Record<string, T> | undefined, inst: { id: string; alias: string }): T | undefined => {
        if (!m) return undefined;
        const k = Object.keys(m).find((x) => x === inst.id || x.toLowerCase() === inst.alias.toLowerCase());
        return k === undefined ? undefined : m[k];
      };
      const off = new Set((r.notFitted ?? []).map((x) => x.toLowerCase()));
      for (const inst0 of v.instances) {
        let inst: AssemblyView["instances"][number] = inst0;
        if (off.has(inst.alias.toLowerCase()) || off.has(inst.id.toLowerCase())) {
          applied.push(`${inst.alias} not fitted`);
          continue;
        }
        const ch = keyed(r.changes, inst);
        if (ch?.replace === null) {
          applied.push(`${inst.alias} none`);
          continue;
        }
        if (typeof ch?.replace === "string" && ch.replace !== inst.view.item.id) {
          try {
            inst = { ...inst, view: await itemView(data, kb.index, ch.replace) };
            applied.push(`${inst.alias} ← ${ch.replace}`);
          } catch {
            applied.push(`${inst.alias} ← ${ch.replace} (no 3D view: shown as drawn)`);
          }
        }
        const own = ch?.config && ownConfig(table, r.row, (k) => k === inst0.id || k.toLowerCase() === inst0.alias.toLowerCase(), inst0.view.item.id);
        if (own) {
          inst = { ...inst, config: own };
          applied.push(`${inst.alias} config ${own}`);
        }
        const opt = table.options.find((o) => o.part && (o.part === inst.id || o.part.toLowerCase() === inst.alias.toLowerCase()));
        if (!opt) {
          instances.push(inst);
          continue;
        }
        const cell = choices.get(opt.id) ?? null;
        if (cell === null) {
          applied.push(`${inst.alias} (${opt.id}) empty`);
          continue;
        }
        if (cell === inst.view.item.id) {
          instances.push(inst);
          continue;
        }
        instances.push({ ...inst, view: await itemView(data, kb.index, cell) });
        applied.push(`${inst.alias} (${opt.id}) ← ${cell}`);
      }
      return { ...v, instances, row: { row: r.row, rows: table.rows.map((x) => x.row), ...(r.partNumber ? { partNumber: r.partNumber } : {}), applied } };
    },
    // One call for the first drawing (batch 41 v1, kb-niulang/src/open.ts): the handlers here (timed), run in the server.
    open: openHandler({
      root,
      kindOf: async (item) => (await open()).data.items.get(item)?.value.cellKind,
      hasTree: async (body) => (await open()).data.trees.has(body),
      itemGet: (p) => handlers["item.get"](p),
      assemblyGet: (p) => handlers["assembly.get"](p),
      mates: matesOf,
      bodyGet: (p) => handlers["body.get"](p),
      mesh: (step) => ensureStepMesh(join(root, step), { kbRoot: root }),
    }),
    async "mesh.look"({ body, hole = 0, join: near }) {
      const { data: d } = await open();
      const b = d.bodies.get(body);
      if (!b) throw new NotFound(`no body "${body}" (bodies: ${[...d.bodies.keys()].join(", ") || "none"})`);
      if (!b.value.mesh) throw new Error(`${b.value.title} is an exact body, not a mesh: there is nothing to mend`);
      if (!existsSync(join(root, b.step))) throw new NotFound(`${b.value.title} isn't built yet`);
      return meshLook(body, b.value.title, await readStep(join(root, b.step)), hole, near);
    },
    async "body.faces"({ body, limit = 30 }) {
      const { data: d } = await open();
      const b = d.bodies.get(body);
      if (!b) throw new NotFound(`no body "${body}" (bodies: ${[...d.bodies.keys()].join(", ") || "none"})`);
      if (!existsSync(join(root, b.step))) throw new NotFound(`${b.value.title} isn't built yet`);
      const step = await readStep(join(root, b.step));
      const names = new Map<number, string>();
      for (const r of (await bodyView(d, body)).refs) if (!r.lost) for (const f of matchFaces(r.faces, step.faces) ?? []) if (!names.has(f.index)) names.set(f.index, r.name);
      const v3 = (v: Vec3 | undefined) => (v ? `(${v.map((x) => +x.toFixed(3) + 0).join(", ")})` : "");
      const faces = [...step.faces].sort((x, y) => y.area - x.area).slice(0, limit).map((f): FaceRow => ({
        face: f.index, surface: f.surface, area: +f.area.toFixed(4), at: f.surface === "cylinder" ? f.axisPoint! : f.centroid,
        ...(f.normal ? { dir: f.normal } : f.axis ? { dir: f.axis } : {}), ...(f.radius !== undefined ? { radius: f.radius } : {}), ...(f.hollow !== undefined ? { hollow: f.hollow } : {}), ...(f.fit ? { fit: f.fit } : {}), ...(names.has(f.index) ? { ref: names.get(f.index)! } : {}),
      }));
      const lines = faces.map((f) => `${f.face}: ${f.surface === "plane" ? `flat, facing ${v3(f.dir)}, middle ${v3(f.at)}` : f.surface === "cylinder" ? `round${f.hollow === undefined ? "" : f.hollow ? " (a hole)" : " (a shaft)"}, Ø${+(2 * f.radius!).toFixed(4)}, axis ${v3(f.dir)} through ${v3(f.at)}` : `neither flat nor round, middle ${v3(f.at)}`}, ${+f.area.toFixed(2)} mm²${f.fit ? `, ${fitWords(f)}` : ""}${f.ref ? `, named ${f.ref}` : ""}`);
      return { body, total: step.faces.length, faces, shape: step.hash, text: [`${b.value.title}${b.value.mesh ? ` (${meshWords(b.value)})` : ""}: ${step.faces.length} face${step.faces.length === 1 ? "" : "s"}${faces.length < step.faces.length ? `, the ${faces.length} largest` : ""}. Millimetres.`, ...lines].join("\n") };
    },
    async "ref.name"({ body, name, role, faces, shape, corner, by }) {
      if (!name.trim()) throw new Error("a ref needs a name");
      if (!faces.length) throw new Error("pick at least one face");
      if (corner && faces.length < 2) throw new Error("a corner is where two or more faces meet: give them all");
      const { data: d } = await open();
      const b = d.bodies.get(body);
      if (!b) throw new NotFound(`no body "${body}" (bodies: ${[...d.bodies.keys()].join(", ") || "none"})`);
      await sameShape(b, shape);
      await storeRematch(d, body, by);
      const step = await readStep(join(root, b.step));
      const picked = faces.map((i) => {
        const f = step.faces[i];
        if (!Number.isInteger(i) || !f) throw new Error(`face ${i} isn't a face of ${b.step} (it has ${step.faces.length})`);
        return f;
      });
      const clash = [...d.refs.values()].find((r) => r.value.body === body && r.value.name.toLowerCase() === name.trim().toLowerCase());
      const id = clash?.value.id ?? `ref-${slug(b.item ?? body)}-${slug(name)}`;
      if (!clash && d.refs.has(id)) throw new Error(`ref id ${id} is taken by another body's ref; pick another name`);
      const node = {
        id,
        kind: "named-ref",
        is: { ref: id },
        name: name.trim(),
        aliases: clash?.value.aliases ?? [],
        body,
        role: role ?? clash?.value.role ?? "other",
        geometry: corner ? { type: "point" as const, at: cornerPoint(picked) ?? corner } : geometryOf(picked),
        faces: picked.map(fingerprintOf),
        about: [{ subject: `body:${body}` }],
      };
      const path = clash?.file ?? viewFileIn(root, viewDirOf(dirOf(b.file)), "refs.json");
      // A body's first ref (an imported STEP never named before): refs.json is a map of id → ref, not one node.
      ensureCollection(path);
      await write(path, node, by);
      if (b.value.stepHash !== step.hash) await write(b.file, { ...b.value, stepHash: step.hash } as unknown as Record<string, unknown>, by);
      const after = (await open()).data.refs.get(id);
      return NamedRef.parse(after?.value ?? node);
    },
    async "ref.rename"({ ref, name, by }) {
      const { data: d } = await open();
      const r = d.refs.get(refNamed(d, ref)?.id ?? "");
      if (!r) throw new NotFound(`no ref "${ref}"`);
      if (!name.trim()) throw new Error("a ref needs a name");
      const old = r.value.name;
      // The old name stays an alias, so links and words that used it still find the ref (Niulang D0003).
      const node = { ...r.value, name: name.trim(), aliases: [...new Set([...r.value.aliases, old])].filter((a) => a !== name.trim()) };
      await write(r.file, node as unknown as Record<string, unknown>, by);
      return NamedRef.parse((await open()).data.refs.get(r.value.id)!.value);
    },
    async "interface.add"({ assembly, interface: x, by }) {
      const view = await assemblyView(assembly);
      const { data: d } = await open();
      const board = x.sides.find((s) => s.side === "board");
      const id = board && x.interface === "mounting" ? `if-${slug(view.item.id)}-${slug(board.ref)}` : `if-${slug(view.item.id)}-${slug(x.title)}`;
      const node = { id, kind: "interface", ...x, about: x.sides.flatMap((s) => sideAbout(d, s)) };
      const parsed = Interface.parse({ ...node, provenance: { by, at: new Date().toISOString() } });
      // The cell's knowledge.jsonl (Qixi Q0012): an interface spans the cells' views; an old interfaces.json is written in place.
      const kept = [...d.interfaces.values()].find((i) => i.item === view.item.id)?.file;
      await write(kept ?? `${view._dir ? `${view._dir}/` : ""}knowledge/knowledge.jsonl`, { ...node, tolerance: parsed.tolerance }, by);
      return Interface.parse((await open()).data.interfaces.get(id)!.value);
    },
    async "interface.propose"({ assembly }) {
      return proposeInterfaces(strip(await assemblyView(assembly)));
    },
    async "fit.check"({ assembly }) {
      return fitCheck(strip(await assemblyView(assembly)));
    },
    async across({ assembly, subject }) {
      return across(strip(await assemblyView(assembly)), subject);
    },
    ...bodies,
    // Clash check (Niulang D0090–D0092): kb-niulang/src/clash.ts.
    ...clash.handlers,
    // The review lens (Niulang D0192–D0194): what an agent just did, from the undo journal; kb-niulang/src/review.ts.
    ...reviewHandlers({ root, journal, open, bodyGet: (body) => handlers["body.get"]({ body }), assemblyView: async (item) => strip(await assemblyView(item)) }),
    // Drawings (add-on `drawings`, Niulang D0174–D0178): kb-niulang/src/drawing.ts.
    ...drawingHandlers({ root, madeExact: async () => madeExact((await open()).data), tolerances: async (item) => partTolerances((await open()).data, item), items: () => handlers["items.list"]({}), item: (item) => handlers["item.get"]({ item }), engine: getEngine, write, ensureCollection, touch: (rel, created) => journal.touch(rel, created), faceWords, nameFaces: async (body, faces, name, by) => (await handlers["ref.name"]({ body, name, role: "other", faces, by })).id, harness: (assembly, route) => harnessSource({ root, open, routeGet: (p) => handlers["route.get"](p), assemblyTitle: async (asm) => (await assemblyView(asm)).item.title, linkOn: () => methodOn("fit.check", on) }, assembly, route) }),
    // The person's own slicer (add-on `slicer`, Qixi Q0094): kb-niulang/src/slicer.ts.
    ...slicerHandlers({ mesh: forSlicer, mark: sliceMark, keep: keepSlice, isAgent: (by) => writerFor(by, opts).kind === "agent" }),
    // Strength simulation (add-on `checks`, Niulang 0251): kb-niulang/src/strength.ts.
    // A part's natural frequencies and steady heat are the same add-on's (Niulang 0261): vibration.ts, heat.ts.
    ...((c: StrengthContext) => ({ ...strengthHandlers(c), ...vibrationHandlers(c), ...heatHandlers(c) }))({ root, open, write, ensureCollection, item: (item) => handlers["item.get"]({ item }), faceWords, nameFaces: async (body, faces, name, by) => (await handlers["ref.name"]({ body, name, role: "other", faces, by })).id }),
    // Motion of an assembly (add-on `motion`, Niulang 0258): kb-niulang/src/motion.ts.
    ...motionHandlers({ root, open, write, ensureCollection, assemblyView, nested, matesOf, engine: getEngine, touch: (rel, created) => journal.touch(rel, created) }),
    // Worlds from other programs' files (the same add-on, Niulang 0270): kb-niulang/src/world-import.ts.
    ...worldImport({ root, open, write, ensureCollection, call: (m, p) => (handlers[m] as unknown as (p: never) => Promise<never>)(p as never) }),
    // Exploded views (Niulang D0172): kb-niulang/src/explode.ts.
    ...explodeHandlers({ root, assemblyView, write, touch: (rel, created) => journal.touch(rel, created) }),
    // Walkthroughs of an assembly (Niulang 0260): kb-niulang/src/walkthrough.ts.
    ...walkthroughHandlers({ root, assemblyView, nested, mates: matesOf, ways: clash.ways, write, writer: (by) => writerFor(by, opts), touch: (rel, created) => journal.touch(rel, created) }),
    // Draw to model (Niulang D0043–D0046): kb-niulang/src/draw.ts; keeping a reading is feature.add.
    ...drawHandlers({ root, open, featureAdd: (p) => handlers["feature.add"](p), refName: (p) => handlers["ref.name"](p) }),
    ...intentHandlers({ open, write, writer: (by) => writerFor(by, opts), ensureCollection }),
    // Library cells into assemblies (Niulang D0131): kb-niulang/src/library.ts.
    async "library.place"(p0) {
      // Before the part is built: the new assembly's name may be somebody's cell (Qixi Q0101).
      const { there } = !p0.assembly && p0.assemblyTitle?.trim() ? cellsOfName(root, p0.assemblyTitle, { project: p0.project, as: "assembly" }) : {};
      if (there) throw new CellTaken(there);
      // A part for an assembly goes in the assembly's project (Niulang D0115).
      const project = p0.project ?? (p0.assembly ? projectOfItemDir((await assemblyView(p0.assembly))._dir) : undefined);
      const p = { ...p0, ...(project ? { project } : {}) };
      // The knowledge base's own cells (Niulang D0216): a library named that isn't the standard hardware, or a cell it doesn't have.
      // The knowledge base's own cells are looked at first (review 6: an own cell named "Washer" isn't the ISO washer).
      const own = p.library ? p.library !== STANDARD_HARDWARE_LIBRARY : (() => { try { return !!findCell(root, undefined, p.cell); } catch { return false; } })();
      if (own) return placeOwnCell(cellContext(), p);
      return libraryPlace({
        hasItem: async (id) => (await open()).data.items.has(id),
        refsOf: async (id) => {
          const { data: d } = await open();
          const dir = d.items.get(id)?.dir;
          return Object.fromEntries([...d.refs.values()].filter((r) => dir && r.file.startsWith(`${dir}/`)).map((r) => [r.value.name, r.value.id]));
        },
        featureAdd: (x) => handlers["feature.add"](x),
        refRename: (x) => handlers["ref.rename"](x),
        assemblyAdd: (x) => handlers["assembly.add"](x),
        assemblyCreate: (x) => handlers["assembly.create"](x),
        writePin: async (item, pin, by) => {
          const { data: d } = await open();
          const dir = d.items.get(item)?.dir;
          if (dir === undefined) throw new Error(`no item ${item} to pin`);
          // A part with teeth says what it was made as, so a coupling trusts its teeth only while it still is (0244).
          await write(cellFilePath(dir, "library.json"), { id: `library-${item}`, kind: "library-pin", schemaVersion: 1, ...pin, ...(pin.wheel ? { functionHash: placedHash(d, item) } : {}) }, by);
        },
        nameAxis: async (item, name, origin, dir, by) => {
          const { data: d } = await open();
          const b = [...d.bodies.values()].find((x) => x.item === item);
          if (!b) throw new Error(`no body of ${item} to name an axis on`);
          const id = `ref-${slug(item)}-${slug(name)}`, path = viewFileIn(root, viewDirOf(dirOf(b.file)), "refs.json");
          ensureCollection(path);
          await write(path, { id, kind: "named-ref", is: { ref: id }, name, aliases: [], body: b.value.id, role: "datum", geometry: { type: "axis", origin, dir }, faces: [], about: [{ subject: `body:${b.value.id}` }] }, by);
        },
      }, p);
    },
    // A part as a library cell, its uses and the libraries' 3D cells in words (Niulang D0216): kb-niulang/src/cells.ts.
    async "library.add"(p) {
      return libraryAdd(cellContext(), p);
    },
    async "library.uses"(p) {
      return libraryUses(cellContext(), p);
    },
    async "library.find"({ text }) {
      const own = ownCellsText(root, text);
      return { text: [libraryFindText(text), own].filter(Boolean).join("\n") };
    },
    async "sketch.list"({ item }) {
      const { data: d } = await open();
      if (!d.items.has(item)) throw new NotFound(`no item "${item}" in this knowledge base`);
      return [...d.sketches.values()].filter((x) => x.item === item).map(({ value: sk }) => {
        const r = safeSolve(sk);
        return { id: sk.id, title: sk.title, status: r.report.status, dof: r.report.dof, elements: sk.elements.length, constraints: sk.constraints.length, proposed: sk.constraints.filter((c) => c.proposed).length, text: r.report.text };
      });
    },
    async "sketch.get"({ sketch }) {
      const { data: d } = await open();
      const x = d.sketches.get(sketch);
      if (!x) throw new NotFound(`no sketch "${sketch}" (sketches: ${[...d.sketches.keys()].join(", ") || "none"})`);
      const r = safeSolve(refreshExternal(x.value, (id) => d.sketches.get(id)?.value).sketch);
      return { sketch: r.sketch, report: r.report, ...(x.item ? { item: x.item } : {}), made: [], usedBy: usersOf(d, sketch).map((f) => ({ feature: f.value.id, title: f.value.title })) };
    },
    async "sketch.solve"({ sketch, ops }) {
      const sk = parseSketch({ id: "dry-run", ...(sketch as object) });
      const r = editSketch(sk, ops ?? [], { font: loadFont });
      return { sketch: r.sketch, report: r.report, made: r.made, ...(r.did ? { did: r.did } : {}), usedBy: [] };
    },
    async "sketch.edit"({ sketch: sketchId, item, itemTitle, project, title, support, ops, repad, by }) {
      let { data: d } = await open();
      const old = d.sketches.get(sketchId);
      let itemId = old?.item ?? item;
      let base: Sketch;
      if (old) base = old.value;
      else {
        if (!itemId) throw new Error(`there is no sketch "${sketchId}" yet: say which item a new one belongs to`);
        if (!d.items.has(itemId)) {
          // Like pad: a new item id makes a mechanical part to sketch on.
          if (!/^[a-z0-9][a-z0-9-]*$/.test(itemId)) throw new Error(`a new item's id is lowercase letters, digits and dashes ("${itemId}" isn't)`);
          const made = newNamedDir(root, d, itemId, { ...(project ? { project } : {}), title: itemTitle?.trim() || itemId, by, as: "part" });
          try {
            await write(cellReadmePath(made.dir), newCellNode({ id: made.id, title: itemTitle?.trim() || itemId }), by);
          } finally {
            made.end();
          }
          itemId = made.id;
          d = (await open()).data;
        }
        if (!/^[A-Za-z0-9_-]+$/.test(sketchId)) throw new Error(`a sketch id is letters, digits, - and _ ("${sketchId}" isn't)`);
        const sup = support ?? { kind: "datum" as const, plane: "XY" as const };
        base = newSketch({ id: sketchId, title: title?.trim() || "Sketch", support: sup, plane: planeOfSupport(d, sup) });
      }
      if (title?.trim()) base = { ...base, title: title.trim() };
      // Its geometry from other sketches, as they are now (D0094).
      base = refreshExternal(base, (id) => d.sketches.get(id)?.value).sketch;
      const writer = writerFor(by, opts).kind === "agent" ? "agent" : "human";
      const resolve = await externalResolver(d, sketchId, itemId, base, ops, by);
      // Dimensions written as expressions are worked out against the part's parameters (Niulang D0196).
      const r = editSketch(base, ops, { writer, propose: proposesFor(by, opts), resolve, font: loadFont, params: paramValues(d, itemId) });
      const it = d.items.get(itemId!)!;
      ensureCollection(cellFilePath(it.dir, "sketches.json"));
      await write(old?.file ?? cellFilePath(it.dir, "sketches.json"), { ...r.sketch, provenance: undefined } as unknown as Record<string, unknown>, by);
      // Sketches that use this one's geometry follow (D0094): each brought up to date and solved, nearest first.
      const followed = await followSketch(sketchId, by);
      d = (await open()).data;
      // The pads that use it follow (a changed dimension changes the part), unless asked not to or it doesn't solve.
      const usedBy: SketchAnswer["usedBy"] = [];
      const ok = r.report.status === "fully" || r.report.status === "under";
      // With feature trees (Niulang D0031) the bodies that use it are rebuilt, each once.
      const users = [sketchId, ...followed].flatMap((id) => usersOf(d, id));
      const rebuilt = new Map<string, Awaited<ReturnType<typeof bodies["body.recompute"]>> | Error>();
      for (const f of users) {
        if (repad === false || !ok) { usedBy.push({ feature: f.value.id, title: f.value.title, ...(ok ? {} : { error: "not redone: the sketch doesn't solve" }) }); continue; }
        const body = f.value.body;
        if (!rebuilt.has(body)) rebuilt.set(body, await bodies["body.recompute"]({ body, by }).catch((e: unknown) => e as Error));
        const a = rebuilt.get(body)!;
        if (a instanceof Error) { usedBy.push({ feature: f.value.id, title: f.value.title, error: a.message }); continue; }
        const row = a.features.find((x) => x.feature.id === f.value.id);
        if (row && row.status.status !== "ok") { usedBy.push({ feature: f.value.id, title: f.value.title, error: row.status.error ?? `${row.status.status}` }); continue; }
        const lost = a.refChanges.filter((c) => c.change === "lost").map((c) => c.ref);
        usedBy.push({ feature: f.value.id, title: f.value.title, result: `volume ${(a.tree.result?.volume ?? 0).toFixed(3)} mm³, ${a.tree.result?.faces ?? 0} faces${lost.length ? `; lost refs: ${lost.join(", ")}` : ""}` });
      }
      return { sketch: r.sketch, report: r.report, item: itemId!, made: r.made, ...(r.did ? { did: r.did } : {}), usedBy };
    },
    // A direct edit in one call (Niulang D0049, D0050): picked faces named first, then a direct feature.
    async direct({ op, body, item, faces, pick, shape, name, distance, move, axis, angle, axisRef, axisEdge, factor, about, plane, planeRef, hole, join: near, within, copy, title, reason, inferred, by }) {
      if (isBodyOp(op)) {
        // The whole body, in place or as a copy (Niulang 0240).
        if (faces?.length || pick?.length) throw new Error(`${op} takes the whole body, not faces (to move some faces, use ${op === "rotate-body" ? "rotate" : "move"})`);
        const params = op === "move-body" ? { by: move } : op === "rotate-body" ? { angle, ...(axisRef ? { axisRef } : axisEdge ? { axisEdge } : { axis }) } : op === "scale-body" ? { factor, ...(about ? { about } : {}) } : op === "mend-body" ? { hole, ...(near !== undefined ? { join: near } : {}) } : op === "thin-body" ? { within } : { ...(planeRef ? { planeRef } : { plane }) };
        return handlers["feature.add"]({ item: item ?? "", ...(body ? { body } : {}), feature: { feature: "direct", op, params, ...(copy ? { copy } : {}), ...(title?.trim() ? { title: title.trim() } : {}) }, ...(reason ? { reason } : {}), ...(inferred ? { inferred } : {}), by });
      }
      if (copy) throw new Error("only a whole body can be copied (move-body, rotate-body, scale-body, mirror-body)");
      const { data: d0 } = await open();
      // By name: on the body or part asked for; without either, a name several parts have is refused (batch 43 rn2).
      const on = body ? [body] : item ? [...d0.bodies.values()].filter((b) => b.item === item).map((b) => b.value.id) : undefined;
      ownBody(d0, item, body); // before a face is named below
      const refs = (faces ?? []).map((x) => refNamed(d0, x, on)?.id ?? x);
      ownFaces(d0, item, body, { faces: refs });
      if (pick?.length) {
        if (!body) throw new Error("say which body the picked faces are on");
        const { data: d } = await open();
        const b = d.bodies.get(body);
        if (!b) throw new NotFound(`no body "${body}" (bodies: ${[...d.bodies.keys()].join(", ") || "none"})`);
        await sameShape(b, shape);
        let label = name?.trim();
        if (!label) {
          const step = await readStep(join(root, b.step));
          label = faceWords(b.value.title, pick.map((i) => step.faces[i]).filter((f): f is FaceFit => !!f));
        }
        refs.push((await handlers["ref.name"]({ body, name: label, role: "other", faces: pick, ...(shape ? { shape } : {}), by })).id);
      }
      if (!refs.length) throw new Error("say which faces: refs by id or name (faces), or face numbers on a body (body + pick)");
      let turn = axis;
      if (op === "rotate" && axis && !axis.origin) {
        // Through the middle of the faces: their area-weighted centre (D0050), from the refs as they are now.
        const { data: d } = await open();
        const fs = refs.flatMap((x) => d.refs.get(x)?.value.faces ?? []);
        const area = fs.reduce((a, f) => a + f.area, 0) || 1;
        turn = { ...axis, origin: [0, 1, 2].map((i) => fs.reduce((a, f) => a + f.centroid[i]! * f.area, 0) / area) as [number, number, number] };
      }
      const params = op === "push-pull" ? { distance } : op === "move" ? { by: move } : op === "rotate" ? { axis: turn, angle } : {};
      return handlers["feature.add"]({ item: "", ...(body ? { body } : {}), feature: { feature: "direct", op, faces: refs, params, ...(title?.trim() ? { title: title.trim() } : {}) }, ...(reason ? { reason } : {}), ...(inferred ? { inferred } : {}), by });
    },
  };

  // Sheet metal's feature kinds belong to its add-on (Niulang D0188): stored ones still build, new ones need it on.
  {
    const add = handlers["feature.add"];
    handlers["feature.add"] = async (p) => {
      if ((p.feature.feature === "base-flange" || p.feature.feature === "edge-flange" || p.feature.feature === "hem" || p.feature.feature === "jog") && !on.has("sheet-metal")) throw new Error("base and edge flanges, hems and jogs belong to the sheet-metal add-on (Sheet metal), which is off here: turn it on in Settings → Add-ons (or `zhinu features on all`), or with NIULANG_FEATURES=sheet-metal (or all) when Niulang runs on its own");
      return add(p);
    };
  }
  // Add-ons that are off have no handlers (D0006): say which add-on to turn on.
  // Checked on each call (Niulang D0048): inside Zhinü's session the set follows the workspace's add-ons.
  for (const m of Object.keys(handlers) as Method[]) {
    const mod = moduleOf(m);
    if (!mod || mod.core) continue;
    const run = (handlers as Record<string, (p: unknown) => Promise<unknown>>)[m]!;
    (handlers as Record<string, unknown>)[m] = async (p: unknown) => {
      if (!methodOn(m, on)) throw new Error(`${m} belongs to the ${mod.id} add-on (${mod.title}), which is off here: turn it on in Settings → Add-ons (or \`zhinu features on all\`), or with NIULANG_FEATURES=${mod.id} (or all) when Niulang runs on its own`);
      return run(p);
    };
  }
  trackHandlers(handlers, journal, (by) => writerFor(by, opts).kind === "agent");
  // Only these read without writing; anything else may write files directly (undo, imports, the engine's STEPs),
  // perhaps inside one tick of the file system's clock, so the kept knowledge base is dropped before and after it.
  // Opening an item, timed (batch 19 item 8): `timings` on the answer, and a line in the server log over 2 s.
  for (const name of ["item.get", "assembly.get"] as const) {
    const f = handlers[name] as (p: { item: string }) => Promise<object>;
    (handlers as Record<string, unknown>)[name] = async (p: { item: string }) => {
      const t0 = performance.now();
      lastOpen = "kept";
      const r = await f(p);
      const ms = Math.round(performance.now() - t0);
      const kb = lastOpen as "kept" | "read"; // set by open() meanwhile
      if (ms > 2000) console.warn(`[niulang] slow open: ${name} ${p.item} took ${ms} ms (knowledge base ${kb === "read" ? "read again" : "kept"})`);
      return { ...r, timings: { ms, kb } };
    };
  }
  // Writers drop the kept knowledge base before and after they run; reads leave it kept (kept.ts, batch 41 n1, Niulang
  // 0237). Before, every handler not on a short list of reads dropped it, and the page's sketch.list, measurements.get
  // and mates.get made each page load and each edit read the whole knowledge base again.
  for (const [name, f] of Object.entries(handlers) as [string, (...a: unknown[]) => Promise<unknown>][]) {
    if (typeof f !== "function" || (NIULANG_READS.has(name) && !(name in NIULANG_WRITERS))) continue;
    (handlers as Record<string, unknown>)[name] = async (...a: unknown[]) => {
      if (!writes(name, a[0])) return f(...a);
      // Not dropped around a writer any more (batch 41 n3): the kept copy is handed out only while the tree signature
      // is the same and every file written in the last 2 s holds the very bytes it held (`racyStill`), so a write
      // inside one tick of the file system's clock is seen too. Writes through `write` / `writeMany` still drop it.
      // Before, each feature edit read the whole knowledge base once more at its start for this.
      // The index is saved once, after the command (kb-host holdIndexSaves): its opens (before and after each write,
      // Niulang's own with its plugins) each saved the whole index before.
      const release = holdIndexSaves();
      try {
        return await f(...a);
      } finally {
        release();
      }
    };
  }
  // Whose call it is, for what waits its turn further down (mesh work, turns.ts, Niulang 0253): an agent's is its person's.
  // Any name of a cell becomes its id here, for the session, the CLI, the MCP and HTTP servers alike (Qixi Q0084).
  for (const [name, f] of Object.entries(handlers) as [string, (...x: unknown[]) => Promise<unknown>][]) {
    if (typeof f === "function") (handlers as Record<string, unknown>)[name] = (...x: unknown[]) => asPerson(opts.onBehalfOf ?? String((x[0] as { by?: unknown } | undefined)?.by ?? ""), async () => f(cellNamesNow(root, `niulang.${name}`, x[0]), ...x.slice(1)));
  }
  Object.defineProperty(handlers, "keptStats", { enumerable: false, value: () => ({ ...stats }) });
  // Not a method: the session warms the engine for the item a page shows (batch 41 n3, body.ts warmItem).
  Object.defineProperty(handlers, "warmItem", { enumerable: false, value: (item: string) => bodies.warmItem(item) });
  return handlers;
}

/**
 * A name for faces someone picked without naming them (D0050): the body's short name and where the face points,
 * "Lid top face", "Base Ø6 cylinder". From the fitted faces (occt-import-js), so a guess a person can rename.
 */
export function faceWords(bodyTitle: string, faces: readonly FaceFit[]): string {
  const short = (bodyTitle.includes(":") ? bodyTitle.slice(bodyTitle.lastIndexOf(":") + 1) : bodyTitle).trim();
  const who = short ? short[0]!.toUpperCase() + short.slice(1) : "Body";
  if (faces.length !== 1) return `${who} ${faces.length} faces`;
  const f = faces[0]!;
  if (f.surface === "cylinder") return `${who} Ø${+((f.radius ?? 0) * 2).toFixed(2)} cylinder`;
  if (f.surface === "plane" && f.normal) {
    const dirs: [number, number, number, string][] = [[0, 0, 1, "top"], [0, 0, -1, "bottom"], [1, 0, 0, "right"], [-1, 0, 0, "left"], [0, 1, 0, "back"], [0, -1, 0, "front"]];
    const d = dirs.find(([x, y, z]) => x * f.normal![0] + y * f.normal![1] + z * f.normal![2] > 0.99);
    if (d) return `${who} ${d[3]} face`;
  }
  return `${who} face`;
}

/** Call one method by name with untyped params (for the HTTP and MCP hosts). */
export async function call(h: Handlers, method: string, params: unknown): Promise<unknown> {
  if (!Object.hasOwn(h, method)) throw new Error(`unknown method "${method}" (methods: ${Object.keys(h).join(", ")})`);
  return (h[method as Method] as (p: unknown) => Promise<unknown>)(params ?? {});
}

export { NotFound };
