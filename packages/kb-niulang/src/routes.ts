/**
 * Cable routes in an assembly (Qixi Q0025, batch 33 n1): `route.get`, `route.set`, `route.remove` over a knowledge
 * base folder, mixed into `makeHandlers` like the mates (so the CLI, MCP and Zhinü's session run the same code,
 * Zhinü D0004).
 *
 * A route is a `kind: "route"` line of the assembly cell's `views/assembly/assembly.jsonl` (assembly format v3,
 * written through `writeViewNodes` with the caller's provenance, Zhinü D0016). Its geometry is plain code
 * (`routeGeometry`, @niulang/core); the swept solid is the engine's (`routeSweep`), built on request and written to
 * `views/assembly/derived/routes/<route>.step` (derived, git-ignored). The cable cell's conductors come from its own
 * schematic (the nets between its connectors) when the zhinu-link add-on is on (Zhinü D0127: reading a Zhinü cell);
 * otherwise from the route's profile.
 *
 * Writing a route into a v2 `assembly.jsonl` upgrades the file first (`upgradeAssemblyFile`: a backup in
 * `_kb/local/backups/assembly-v<current>/` (v4 since Niulang 0229), then the header bumped, atomically; a second run does nothing).
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix } from "node:path";
import { oneMesh, type AssemblyView, type CableSpec, checkTree, driveStep, endWorld, type Engine, fastOverlap, IDENTITY, infoKey, type LengthNeed, type LengthProposalRecord, makeDriver, type Mate, MeshBvh, parseLength, parseStockLengths, proposeCableLength, Route, ROUTE_LIMITS, type RouteDraft, type RouteDriveStep, type RouteGeometry, routeDriveReport, routeGeometry, routeLineId, routeText, runsOf, type Methods, type Mesh, type Transform, tubeMesh, DEFAULT_LEAD_FACTOR } from "@niulang/core";
import { type Actor, ASSEMBLY_VIEW_FILE, ASSEMBLY_VIEW_SCHEMA_VERSION, blockFields, CABLE_FIELDS, computeNetlist, isCableDesign, loadProject, systemBlocks } from "@zhinu/core";
import { cellNameOf, type Writer } from "@zhinu/kb";
import { type CellEntry, cellIndex, cellIndexOnce, findCellByRef, readCellDesignFiles, uniqueCellId } from "@zhinu/kb-host";
import { findDesigns, loadDesignAt } from "@zhinu/kb-zhinu";
// The subpath, not the package: the read worker loads routes.ts, and the package index is the whole server, its chat
// agent and the Anthropic SDK (batch 41 fx5: 1,123 modules, ~3 CPU-s before the worker's first read).
import { actorOf } from "./actor.ts";
import { readDriveLimits } from "./drive-limits.ts";
import { hashBytes, readStep } from "./step.ts";
import type { NiulangData } from "./kb.ts";
import { assemblyBackupPath, isView3dFile, readNodeMap, removeNodes, upgradeAssemblyFile } from "./view-store.ts";

export { assemblyBackupPath, upgradeAssemblyFile };

export type RouteMethod = "route.get" | "route.set" | "route.remove" | "route.decide" | "route.length" | "route.lengthDecide" | "route.drive" | "route.cables";
type RouteHandlers = { [M in RouteMethod]: (params: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export interface RouteContext {
  root: string;
  open(): Promise<{ data: NiulangData }>;
  assemblyView(s: string): Promise<AssemblyView & { _dir: string }>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  engine(): Promise<Engine>;
  /** Is the zhinu-link add-on on (reading a Zhinü cable cell's schematic)? Asked each time (Niulang D0048). */
  linkOn(): boolean;
  /** Before writing a file outside `write`: undo keeps its bytes (Niulang D0107). */
  touch(rel: string): void;
  /** Who `by` is (a person or an agent), and whether an agent's change waits as a proposal (Manual mode, Zhinü D0380). Batch 33 n2. */
  writer?(by: string): Writer;
  proposes?(by: string): boolean;
  /** Zhinü commands on a cell (a cable's `Cable_Length`): the session's, else on the files. Batch 33 n2. */
  editCell?(designDir: string, commands: { type: string; args: unknown }[], actor: Actor, why: string): Promise<{ open: boolean }>;
}

/** A knowledge-base writer as a Zhinü actor (D0016): an agent's provider "not reported" when the writer has none. */
export { actorOf };

/** A cable part on a system sheet: which system cell, its schematic folder, the part, its fields. */
export interface CablePart {
  system: string;
  systemTitle: string;
  designDir: string;
  ref: string;
  uuid: string;
  fields: Record<string, string>;
}

/**
 * Where a cable cell is placed as a part (a W part on a system sheet, Zhinü D0126 / D0508): every Zhinü design in the
 * knowledge base whose parts name the cell's folder. Read only (loadDesignAt is cached by file stamps).
 */
export function cablePartsOf(root: string, cableDir: string): CablePart[] {
  const want = cableDir.replace(/\/+$/, "");
  const out: CablePart[] = [];
  let dirs: string[];
  try {
    dirs = findDesigns(root);
  } catch {
    return out;
  }
  for (const d of dirs) {
    const project = loadDesignAt(root, d);
    if (!project) continue;
    const fields = blockFields(project);
    for (const b of systemBlocks(project)) {
      const item = b.item.replace(/\/+$/, "").replace(/\/views\/schematic$/, "");
      if (item !== want) continue;
      const cell = d.replace(/\/views\/schematic$/, "");
      out.push({ system: cell, systemTitle: project.name || cellNameOf(cell) || cell, designDir: d, ref: b.ref, uuid: b.uuid, fields: fields.get(b.uuid) ?? {} });
    }
  }
  return out;
}

/**
 * The cable's part a route writes to and reads from (review fix 5, one rule for route.length and route.drive): with a
 * ref, the parts with that ref; without one, the only part there is. Several that match: none (`ambiguous` says so,
 * the caller says which in words); none: none.
 */
export function cablePartFor(parts: readonly CablePart[], ref: string | undefined): { part?: CablePart; ambiguous?: readonly CablePart[] } {
  const hits = ref ? parts.filter((p) => p.ref === ref) : parts;
  if (hits.length === 1) return { part: hits[0]! };
  return hits.length > 1 ? { ambiguous: hits } : {};
}

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "route";

/** A route id's own part (after `.route-`): a slug, nothing that walks out of a folder (review fix 1). */
const ROUTE_SUFFIX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The id route.set gives a draft (review fix 1): a draft's id of this assembly (`<asm>.route-<slug>`) is kept only
 * when its suffix is a slug; any other id is refused in words, and a draft without one gets `<asm>.route-<slug of its
 * ref or title>`. Never a `..` or a `/`: the id names the sweep's STEP file.
 */
export function routeIdFor(asmId: string, draft: { id?: string; ref?: string; title: string }): string {
  const given = draft.id;
  if (given !== undefined && given.startsWith(`${asmId}.route-`)) {
    const suffix = given.slice(`${asmId}.route-`.length);
    if (!ROUTE_SUFFIX.test(suffix)) throw new Error(`route id "${given}": after ".route-" only lower-case letters, digits and single hyphens (e.g. ${routeLineId(asmId, slug(suffix))})`);
    return given;
  }
  return routeLineId(asmId, slug(given ?? draft.ref ?? draft.title));
}

/**
 * Where a route's swept STEP goes: `<cell>/views/assembly/derived/routes/<suffix>.step`. Throws when the id's suffix
 * isn't a slug or the path would leave that folder (a route line written by hand, or before review fix 1).
 */
export function sweepStepPath(cellDir: string, routeId: string): string {
  const suffix = routeId.split(".route-").pop() ?? "";
  // A knowledge-base key, "/"-separated on every system (batch 40 q6: join gave "\\" on Windows).
  const base = posix.join(cellDir.replace(/\\/g, "/"), "views", "assembly", "derived", "routes");
  const rel = posix.join(base, `${suffix}.step`);
  if (!ROUTE_SUFFIX.test(suffix) || posix.dirname(rel) !== base) throw new Error(`route ${routeId}: its id isn't a plain slug after ".route-", so its sweep isn't written (route.set it again under a plain id)`);
  return rel;
}

function writeAtomic(abs: string, text: string) {
  mkdirSync(dirname(abs), { recursive: true });
  // pid + a random part: two writers in one process (two sweeps at once) never share a temp file.
  const tmp = join(dirname(abs), `.${basename(abs)}.niulang-tmp-${process.pid}-${randomUUID().slice(0, 8)}`);
  writeFileSync(tmp, text);
  renameSync(tmp, abs);
}

/** Every `assembly.jsonl` in the knowledge base to v3; the files it changed (the migration, run by `niulang migrate`). */
export function upgradeAssemblyFiles(root: string, files: readonly string[]): { file: string; from: number; backup?: string }[] {
  const out: { file: string; from: number; backup?: string }[] = [];
  for (const f of files.filter((p) => p === ASSEMBLY_VIEW_FILE || p.endsWith(`/${ASSEMBLY_VIEW_FILE}`))) {
    const r = upgradeAssemblyFile(root, f);
    if (r.changed) out.push({ file: f, from: r.from, ...(r.backup ? { backup: r.backup } : {}) });
  }
  return out;
}

/**
 * A cable cell's conductors from its schematic (Zhinü's cells: `views/schematic/`): each net that reaches one of its
 * parts is a conductor, the parts it reaches its connectors (power symbols left out). Undefined when the cell has no
 * schematic or it doesn't read.
 */
export function cableSpecOf(root: string, cellDir: string): CableSpec | undefined {
  let files: ReturnType<typeof readCellDesignFiles>;
  try {
    files = readCellDesignFiles(root, cellDir);
  } catch {
    return undefined;
  }
  if (!Object.keys(files).length) return undefined;
  try {
    const { project } = loadProject(files);
    const nets = computeNetlist(project).nets;
    const conductors = nets
      // A root-sheet net reads "/vin" (KiCad's path prefix): the conductor is "vin".
      .map((n) => ({ name: n.name.replace(/^\/(?=[^/]*$)/, ""), connectors: [...new Set(n.nodes.map((x) => x.ref).filter((r) => !r.startsWith("#")))].sort() }))
      .filter((c) => c.connectors.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name));
    return { conductors, source: `the cable cell's schematic (${conductors.length} net${conductors.length === 1 ? "" : "s"})` };
  } catch {
    return undefined;
  }
}

/** The routes in an assembly view file (none in an old assembly.json), sorted by id. */
export function readRoutes(root: string, file: string): Route[] {
  if (!isView3dFile(file)) return [];
  return Object.values(readNodeMap(root, file)).filter((n) => n.kind === "route").map((n) => Route.parse(n)).sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * A route's cable cell (trial fix, batch 33): Niulang's own item by README id first, else Zhinü's cell index (Qixi
 * Q0007: a cell id, a path to or inside the cell, a folder name), so a Zhinü cell without a README of its own (every
 * cell `cell.create` makes, the Y harness's cable) is still found and its conductors read.
 */
export function cableCellOf(root: string, data: NiulangData, ref: string, index: () => CellEntry[] = cellIndexOnce(root)): { dir: string; title: string } | undefined {
  const it = data.items.get(ref);
  if (it) return { dir: it.dir, title: it.value.title };
  const c = findCellByRef(root, ref, index());
  return c ? { dir: c.dir, title: c.title } : undefined;
}

/** What a cell's schematic files are, by stat only (names, sizes, times): the cable check is redone when they change. */
function schematicStamp(root: string, dir: string): { stamp: string; bytes: number } | undefined {
  const parts: string[] = [];
  let bytes = 0;
  const walk = (rel: string) => {
    let names: string[];
    try {
      names = readdirSync(join(root, dir, rel));
    } catch {
      return;
    }
    for (const n of names.sort()) {
      if (n.startsWith(".")) continue;
      const r = `${rel}/${n}`;
      try {
        const st = statSync(join(root, dir, r));
        if (st.isDirectory()) walk(r);
        else {
          parts.push(`${r}:${st.size}:${st.mtimeMs}`);
          // The schematic's own files: its history and derived exports grow with every edit, not with the design.
          if (!/^views\/schematic\/(history|derived)\//.test(r)) bytes += st.size;
        }
      } catch {
        /* gone meanwhile */
      }
    }
  };
  walk("views/schematic");
  return parts.length ? { stamp: parts.join("|"), bytes } : undefined;
}
const cableDesignCache = new Map<string, { stamp: string; cable: boolean }>();
/** Cells remembered (batch 35 r1, B #5): the least recently asked goes first, instead of forgetting them all at once. */
const CABLE_CACHE_MAX = 512;
/**
 * A schematic this big isn't a cable's (batch 35 r1, B #5): a cable is a few connectors wired to each other. Not parsed,
 * so the first `route.cables` in a big knowledge base doesn't read every board. FITTED, measured 2026-12-12 on Ben's
 * knowledge base (read only): the Y harness cable's schematic files (without history/ and derived/) are 31 kB, its
 * boards 6–14 kB; 512 kB leaves room for a harness many times bigger.
 */
const CABLE_SCHEMATIC_MAX_BYTES = 512 * 1024;

/** Is this cell's schematic a cable's (connectors only, wired to each other; `isCableDesign`)? Cached by its files' stats. */
export function isCableSchematic(root: string, dir: string): boolean {
  const st = schematicStamp(root, dir);
  if (!st) return false;
  const key = join(root, dir);
  const hit = cableDesignCache.get(key);
  if (hit?.stamp === st.stamp) {
    cableDesignCache.delete(key);
    cableDesignCache.set(key, hit);
    return hit.cable;
  }
  let cable = false;
  if (st.bytes <= CABLE_SCHEMATIC_MAX_BYTES)
    try {
      const files = readCellDesignFiles(root, dir);
      cable = Object.keys(files).length > 0 && isCableDesign(loadProject(files).project);
    } catch {
      cable = false; // a schematic that can't be read isn't offered as a cable
    }
  cableDesignCache.delete(key);
  cableDesignCache.set(key, { stamp: st.stamp, cable });
  while (cableDesignCache.size > CABLE_CACHE_MAX) cableDesignCache.delete(cableDesignCache.keys().next().value!);
  return cable;
}

/** A bench (`testbench_for` in its README, Qixi Q0023 b17): never a part, so never a cable (batch 35 r1, B #6). */
function isBench(root: string, dir: string): boolean {
  try {
    const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(join(root, dir, "README.md"), "utf8"))?.[1] ?? "";
    // Q0045: in libraries/testbenches/, or marked (testbench_for, tests:, fits:).
    return dir.replace(/\\/g, "/").startsWith("libraries/testbenches/") || /^(testbench_for|tests|fits):\s*\S/m.test(fm) || /^(tests|fits):\s*$/m.test(fm);
  } catch {
    return dir.replace(/\\/g, "/").startsWith("libraries/testbenches/");
  }
}

/** Kinds that are never a cable, whatever their schematic: a Niulang part, assembly, system or software cell. */
const NOT_CABLE = new Set(["assembly", "mechanical", "system", "software"]);

/**
 * The cable cells of the knowledge base (batch 34 e2, k5): the cell's kind decides, not whether it has a README. Every
 * cell of the cell index (projects and libraries, README or not, Q0007): a cable when Niulang's kind for it is
 * `cable`; else, unless that kind is a part, assembly, system or software, when its schematic is a cable's (read only
 * with zhinu-link on, Zhinü D0127). Sorted by title.
 */
export function cableCells(root: string, data: NiulangData, linkOn: boolean): { id: string; title: string; dir: string }[] {
  const index = cellIndex(root);
  const out: { id: string; title: string; dir: string }[] = [];
  for (const c of index) {
    const it = data.items.get(c.id);
    const kind = it && it.dir === c.dir ? it.value.cellKind : undefined;
    const cable = kind === "cable" || (!NOT_CABLE.has(kind ?? "") && linkOn && !isBench(root, c.dir) && isCableSchematic(root, c.dir));
    if (!cable) continue;
    out.push({ id: uniqueCellId(root, c.id, index) ?? c.dir, title: it && it.dir === c.dir ? it.value.title : c.title, dir: c.dir });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title) || a.dir.localeCompare(b.dir));
}

/** A route's geometry in an assembly as it stands, with the cable cell's conductors when they can be read. `index`: the cells for one call, for a caller with several routes. */
export function routeAnswer(root: string, data: NiulangData, view: AssemblyView, route: Route, linkOn: boolean, index?: () => CellEntry[]): { route: Route; geometry: RouteGeometry; cable?: CableSpec } {
  let spec: CableSpec | undefined, note: string | undefined;
  if (!route.cable) note = undefined;
  else if (!linkOn) note = "the zhinu-link add-on is off, so the cable cell's schematic wasn't read";
  else {
    const cell = cableCellOf(root, data, route.cable, index);
    if (!cell) note = `there's no cell "${route.cable}" in the knowledge base`;
    else {
      spec = cableSpecOf(root, cell.dir);
      if (!spec) note = `${route.cable} has no schematic to read conductors from`;
    }
  }
  const geometry = routeGeometry(route, (on) => endWorld(view, on), spec);
  if (note) {
    const f = geometry.findings.find((x) => x.check === "conductors");
    if (f) {
      f.text = `${f.text.replace(/\.$/, "")} (${note}).`;
      geometry.text = routeText(route, geometry);
    }
  }
  return { route, geometry, ...(spec ? { cable: spec } : {}) };
}

/** Body meshes for the drive sweep's clash check, by STEP hash (shared by every assembly; at most 64 kept). */
const bvhCache = new Map<string, MeshBvh>();

export function routeHandlers(ctx: RouteContext): RouteHandlers {
  async function load(assembly: string) {
    const v = await ctx.assemblyView(assembly);
    const { data } = await ctx.open();
    const owner = v.item.id;
    const asm = data.assemblies.get(owner)!;
    const file = asm.file;
    const routes = readRoutes(ctx.root, file);
    const { _dir, ...view } = v;
    return { v, view: view as AssemblyView, data, file, routes, owner };
  }

  function findRoute(routes: Route[], s: string, where: string): Route {
    const r = routes.find((x) => x.id === s) ?? routes.find((x) => x.id.endsWith(`.route-${slug(s)}`) || x.title.toLowerCase() === s.toLowerCase() || x.ref?.toLowerCase() === s.toLowerCase());
    if (!r) throw new Error(`no route "${s}" in ${where} (routes: ${routes.map((x) => `${x.id} (${x.title})`).join(", ") || "none"})`);
    return r;
  }

  const geometryOf = (view: AssemblyView, data: NiulangData, route: Route, index?: () => CellEntry[]) => {
    const { geometry, cable } = routeAnswer(ctx.root, data, view, route, ctx.linkOn(), index);
    return { geometry, ...(cable ? { cable } : {}) };
  };

  /** The swept solid: built by the engine, its STEP written to derived/routes/, its mesh and size answered. */
  async function sweep(dir: string, route: Route, g: RouteGeometry, by: string): Promise<{ volume: number; area: number; step: string; mesh: Mesh; ms: number }> {
    const e = await ctx.engine();
    const t0 = performance.now();
    const r = await e.call("routeSweep", { branches: g.branches.filter((b) => b.segments.length).map((b) => ({ id: b.id, segments: b.segments, diameter: b.diameter })), joints: g.joints }, { by, label: `sweep of ${route.title}` });
    try {
      const size = Math.max(...[0, 1, 2].map((k) => r.props.bbox[1][k]! - r.props.bbox[0][k]!));
      const mesh = await e.call("tessellate", { shape: r.shape, linearDeflection: Math.max(0.05, size * 0.002), angularDeflection: 0.3 }, { by, label: `mesh of ${route.title}` });
      const step = (await e.call("exportStep", { shape: r.shape }, { by, label: `STEP of ${route.title}` })).step;
      const rel = sweepStepPath(dir, route.id);
      ctx.touch(rel);
      writeAtomic(join(ctx.root, rel), step);
      return { volume: r.props.volume, area: r.props.area, step: rel, mesh, ms: Math.round(performance.now() - t0) };
    } finally {
      await e.call("release", { shapes: [r.shape] }).catch(() => undefined);
    }
  }

  return {
    async "route.cables"() {
      const { data } = await ctx.open();
      const cables = cableCells(ctx.root, data, ctx.linkOn());
      const text = cables.length
        ? `Cable cells: ${cables.map((c) => `${c.title} (\`${c.id}\`)`).join(", ")}.`
        : `No cable cells in the knowledge base${ctx.linkOn() ? "" : " (zhinu-link is off, so Zhinü schematics weren't read)"}.`;
      return { cables, text };
    },
    async "route.get"({ assembly, route, sweep: doSweep, by }) {
      const l = await load(assembly);
      const list = route ? [findRoute(l.routes, route, l.view.item.title)] : l.routes;
      const routes = [], index = cellIndexOnce(ctx.root);
      for (const r of list) {
        const { geometry, cable } = geometryOf(l.view, l.data, r, index);
        routes.push({ route: r, geometry, ...(cable ? { cable } : {}), ...(doSweep ? { sweep: await sweep(l.v._dir, r, geometry, by ?? "niulang") } : {}) });
      }
      const text = routes.length ? routes.map((x) => x.geometry.text).join("\n") : `${l.view.item.title} has no cable routes.`;
      return { routes, text };
    },

    async "route.set"({ assembly, route: draft, by }) {
      const l = await load(assembly);
      if (!isView3dFile(l.file)) throw new Error(`${l.view.item.title}'s assembly is in the old files (assembly.json): migrate the knowledge base first (kbSchemaVersion 7) to add routes`);
      const asmId = l.view.assembly.id;
      const id = routeIdFor(asmId, draft);
      const was = l.routes.find((x) => x.id === id);
      // Manual mode (Zhinü D0380, batch 33 n2): an agent's route waits as a proposal; it doesn't change a person's kept one.
      const proposes = ctx.proposes?.(by) ?? false;
      if (proposes && was && was.state === "kept") throw new Error(`${was.title} is kept (Manual mode): an agent proposes a route of its own (another id) and the person keeps that one.`);
      const big = ([["ends", draft.ends?.length ?? 0, ROUTE_LIMITS.ends], ["points", draft.points?.length ?? 0, ROUTE_LIMITS.points], ["branches", draft.branches?.length ?? 0, ROUTE_LIMITS.branches], ["one branch's path", Math.max(0, ...(draft.branches ?? []).map((b) => b.path?.length ?? 0)), ROUTE_LIMITS.path]] as const).find(([, n, max]) => n > max);
      if (big) throw new Error(`${draft.title}: ${big[1]} ${big[0]}, more than a route takes (${big[2]}); split the harness into routes`);
      const parsed = Route.parse({ ...(was ?? {}), ...draft, id, kind: "route", state: proposes ? "proposed" : "kept", about: [{ item: l.owner }, ...(draft.cable ? [{ item: draft.cable }] : [])], provenance: undefined });
      checkTree(parsed); // throws in words on a route that isn't a tree
      for (const e of parsed.ends) if (e.at && !l.view.instances.some((i) => i.id === e.at!.instance || i.alias.toLowerCase() === e.at!.instance.toLowerCase())) throw new Error(`end ${e.id}: no instance "${e.at.instance}" in ${l.view.item.title} (instances: ${l.view.instances.map((i) => `${i.id} (${i.alias})`).join(", ")})`);
      const up = upgradeAssemblyFile(ctx.root, l.file); // v2 → v3 first (backed up), so the route lands in a v3 file
      if (up.changed) ctx.touch(l.file);
      const { provenance: _p, ...node } = parsed;
      await ctx.write(l.file, node as unknown as Record<string, unknown>, by);
      const after = await load(assembly);
      const stored = after.routes.find((x) => x.id === id)!;
      const { geometry, cable } = geometryOf(after.view, after.data, stored);
      return { route: stored, geometry, ...(cable ? { cable } : {}), text: `${was ? "Updated" : "Added"} ${stored.title}${stored.state === "proposed" ? " as a proposal (Manual mode: a person keeps or drops it in Niulang's Routes, or route.decide)" : ""}. ${geometry.text}${up.changed ? ` (${l.file} upgraded to assembly format v${ASSEMBLY_VIEW_SCHEMA_VERSION}; the old file is kept in ${up.backup}.)` : ""}` };
    },

    async "route.remove"({ assembly, route, by }) {
      const l = await load(assembly);
      const r = findRoute(l.routes, route, l.view.item.title);
      if (ctx.proposes?.(by) && r.state === "kept") throw new Error(`${r.title} is kept (Manual mode): ask the person to remove it (an agent removes only its own proposals).`);
      // Only its own (review nit): another agent's proposal waits for the person.
      if (ctx.proposes?.(by) && r.provenance?.by && r.provenance.by !== by) throw new Error(`${r.title} is ${r.provenance.by}'s proposal (Manual mode): an agent removes only its own; the person keeps or drops it.`);
      ctx.touch(l.file);
      removeNodes(ctx.root, l.file, [r.id]);
      return { removed: r.id, text: `Removed ${r.title} from ${l.view.item.title}.` };
    },

    async "route.decide"({ assembly, route, keep, by }) {
      if ((ctx.writer?.(by).kind ?? "human") === "agent") throw new Error("Only a person keeps or drops a proposed route (Zhinü D0041): show it to them; they keep it in Niulang's Routes.");
      const l = await load(assembly);
      const r = findRoute(l.routes, route, l.view.item.title);
      if (r.state !== "proposed") throw new Error(`${r.title} isn't a proposal (it's kept)`);
      if (!keep) {
        ctx.touch(l.file);
        removeNodes(ctx.root, l.file, [r.id]);
        const { geometry } = geometryOf(l.view, l.data, r);
        return { route: r, geometry, text: `Dropped ${r.title}.` };
      }
      const { provenance: _p, ...node } = { ...r, state: "kept" as const };
      await ctx.write(l.file, node as unknown as Record<string, unknown>, by);
      const after = await load(assembly);
      const stored = after.routes.find((x) => x.id === r.id)!;
      const { geometry, cable } = geometryOf(after.view, after.data, stored);
      return { route: stored, geometry, ...(cable ? { cable } : {}), text: `Kept ${stored.title}. ${geometry.text}` };
    },

    async "route.length"({ assembly, route, apply, stock, by }) {
      const l = await load(assembly);
      const r = findRoute(l.routes, route, l.view.item.title);
      if (!r.cable) throw new Error(`${r.title} has no cable cell (loose leads): its length is ${geometryOf(l.view, l.data, r).geometry.length.length.toFixed(1)} mm, and there's no Cable_Length to propose it to`);
      const cell = cableCellOf(ctx.root, l.data, r.cable);
      if (!cell) throw new Error(`there's no cell "${r.cable}" in the knowledge base`);
      // Every assembly the cable is routed in (kept routes, and this one), its route + slack there.
      const needs: LengthNeed[] = [];
      const homes = new Map<string, { file: string; route: Route }>();
      for (const [key, a] of l.data.assemblies) {
        const file = a.file;
        for (const x of readRoutes(ctx.root, file)) {
          if (x.cable !== r.cable || (x.state !== "kept" && x.id !== r.id)) continue;
          const v = x.id === r.id ? l.view : (({ _dir, ...rest }) => rest as AssemblyView)(await ctx.assemblyView(a.item ?? key));
          const g = geometryOf(v, l.data, x).geometry;
          needs.push({ assembly: v.item.id, assemblyTitle: v.item.title, route: x.id, routeTitle: x.title, length: g.length.length });
          homes.set(x.id, { file, route: x });
        }
      }
      // The cable's part on a system sheet: the one with this route's ref, else the only one.
      const parts = cablePartsOf(ctx.root, cell.dir);
      const { part, ambiguous } = cablePartFor(parts, r.ref);
      const f = part?.fields ?? {};
      const bought = /purchas|bought|buy/i.test(f[CABLE_FIELDS.source] ?? "") || !!(f[CABLE_FIELDS.partNumber] ?? "").trim();
      const stockLengths = stock?.length ? stock : parseStockLengths(f[CABLE_FIELDS.stock]);
      const proposal = proposeCableLength(needs, { ...(part ? { current: f[CABLE_FIELDS.length] ?? "" } : {}), ...(stockLengths.length ? { stock: stockLengths } : {}), bought, cable: r.ref ?? r.title });
      const listed = (ps: readonly CablePart[]) => ps.map((p) => `${p.ref} in ${p.systemTitle}`).join(", ");
      const where = part ? ""
        : ambiguous ? (r.ref
          ? ` ${r.ref} is the cable's ref in ${ambiguous.length} systems (${listed(ambiguous)}), so it isn't clear which Cable_Length to write: give the cable a ref of its own in each system and the route that ref.`
          : ` The cable is a part in ${ambiguous.length} systems (${listed(ambiguous)}): give the route its ref to say which.`)
        : parts.length ? ` The route's ref ${r.ref} isn't the cable's ref on any system sheet (it is ${listed(parts)}): give the route that ref.`
        : ` ${cell.title} isn't placed as a part on any system sheet yet, so there's no Cable_Length to write (place it with place_board in Zhinü).`;
      const system = part ? { cell: part.system, title: part.systemTitle, ref: part.ref } : undefined;
      if (!proposal.differs || !part || proposal.proposed === undefined) return { proposal, ...(system ? { system } : {}), text: proposal.text + where };
      // Kept on the route that needs the most.
      const home = homes.get(proposal.from.route)!;
      const prev = home.route.lengthProposal;
      if (prev && Math.abs(prev.proposed - proposal.proposed) < 1e-6 && prev.state === "dropped") return { proposal, record: prev, system, text: `${proposal.text} ${prev.decidedBy} dropped this length on ${prev.decidedAt?.slice(0, 10)}, so it isn't proposed again.` };
      const writer = ctx.writer?.(by) ?? { kind: "human" as const, id: by };
      const agent = writer.kind === "agent";
      const waits = agent && (ctx.proposes?.(by) ?? false);
      const doApply = apply !== false && !waits;
      const at = new Date().toISOString();
      // What Drop puts back (review fix 3): the field as it is, except over an agent's own applied, undecided value
      // still standing there, where it is what that one would have put back (500 → 600 → 700: Drop gives 500).
      const current = f[CABLE_FIELDS.length];
      const over = prev && prev.state === "applied" && prev.part === part.uuid && current === prev.value;
      const was = over ? prev.was : current;
      let record: LengthProposalRecord = {
        cable: r.cable, system: part.system, ref: part.ref, part: part.uuid, proposed: proposal.proposed, value: proposal.value!, ...(was !== undefined ? { was } : {}),
        needed: proposal.needed, from: proposal.from.assembly, level: proposal.level, text: proposal.text,
        state: waits || apply === false ? "proposed" : agent ? "applied" : "kept", by, at, ...(!agent && doApply ? { decidedBy: by, decidedAt: at } : {}),
      };
      let note: string;
      if (doApply) {
        // The record first, as a proposal (review fix 6): if the write is refused, the card is there and says what was
        // proposed; the field is never changed without one.
        await saveRecord(home.file, home.route, { ...record, state: "proposed" }, by);
        const why = `${part.ref} Cable_Length ${record.was || "(none)"} → ${record.value}: ${proposal.text} (from Niulang's route ${proposal.from.routeTitle} in ${proposal.from.assemblyTitle})`;
        const r2 = await writeLength(part.designDir, part.uuid, record.value, writer, why);
        note = agent
          ? ` Applied: ${part.ref}'s Cable_Length in ${part.systemTitle} is now ${record.value}${r2.open ? " (on the open sheet)" : ""}, yours and unverified; it waits for a person to approve it (Keep) or undo it (Drop) in Niulang's Routes.`
          : ` Written: ${part.ref}'s Cable_Length in ${part.systemTitle} is now ${record.value}.`;
      } else {
        note = waits ? ` Proposed (Manual mode): a person keeps or drops it in Niulang's Routes (route.lengthDecide).` : " Not written (apply: false): kept as a proposal.";
        record = { ...record, state: "proposed" };
      }
      await saveRecord(home.file, readRoutes(ctx.root, home.file).find((x) => x.id === home.route.id) ?? home.route, record, by);
      return { proposal, record, system, text: proposal.text + note };
    },

    async "route.lengthDecide"({ assembly, route, keep, by }) {
      const writer = ctx.writer?.(by) ?? { kind: "human" as const, id: by };
      if (writer.kind === "agent") throw new Error("Only a person keeps or drops a length proposal (Zhinü D0041): show it to them; they decide in Niulang's Routes.");
      const l = await load(assembly);
      const r = findRoute(l.routes, route, l.view.item.title);
      const rec = r.lengthProposal;
      if (!rec) throw new Error(`${r.title} has no length proposal (route.length makes one)`);
      if (rec.state === "kept" || rec.state === "dropped") throw new Error(`${r.title}'s length proposal was already ${rec.state} by ${rec.decidedBy ?? rec.by}`);
      const at = new Date().toISOString();
      const placed = cablePartsOf(ctx.root, cableCellOf(ctx.root, l.data, rec.cable)?.dir ?? "").find((p) => p.uuid === rec.part);
      const designDir = placed?.designDir;
      let text: string;
      if (keep) {
        if (rec.state === "proposed") {
          if (!designDir) throw new Error(`${rec.ref} isn't on ${rec.system} any more: nothing to write the length to`);
          await writeLength(designDir, rec.part!, rec.value, writer, `${rec.ref} Cable_Length ${rec.was || "(none)"} → ${rec.value}, kept from ${rec.by}'s proposal: ${rec.text}`);
          text = `Kept: ${rec.ref}'s Cable_Length is now ${rec.value}.`;
        } else text = `Approved ${rec.by}'s ${rec.value} for ${rec.ref}'s Cable_Length.`;
      } else if (rec.state === "applied") {
        if (!designDir) throw new Error(`${rec.ref} isn't on ${rec.system} any more: nothing to put back`);
        // Only over the agent's value (review fix 4): someone changed the field since, so theirs stays.
        const now = placed.fields[CABLE_FIELDS.length];
        if (now !== rec.value) text = `Dropped ${rec.by}'s ${rec.value}; ${rec.ref}'s Cable_Length was changed since (it is ${now || "empty"}), so it's left as it is, not put back to ${rec.was || "nothing"}.`;
        else {
          await writeLength(designDir, rec.part!, rec.was ?? "", writer, `${rec.ref} Cable_Length back to ${rec.was || "(none)"}: ${by} dropped ${rec.by}'s ${rec.value}`);
          text = `Dropped: ${rec.ref}'s Cable_Length is back to ${rec.was || "nothing"}.`;
        }
      } else text = `Dropped the proposed ${rec.value} for ${rec.ref}.`;
      const record: LengthProposalRecord = { ...rec, state: keep ? "kept" : "dropped", decidedBy: by, decidedAt: at };
      await saveRecord(l.file, r, record, by);
      return { record, text };
    },

    async "route.drive"(p) {
      const l = await load(p.assembly);
      const r = findRoute(l.routes, p.route, l.view.item.title);
      if (!p.mate && !p.instance) throw new Error("give a mate (an angle or distance mate to drive) or an instance (its free movement, motion as in drive)");
      const mates = [...l.data.mates.values()].filter((m) => m.item === l.view.item.id).map((m) => m.value as Mate);
      let target: { mate: string } | { instance: string; motion?: number };
      let title: string | undefined;
      if (p.mate) {
        const mate = mates.find((m) => m.id === p.mate) ?? mates.find((m) => m.title.toLowerCase() === p.mate!.toLowerCase());
        if (!mate) throw new Error(`no mate "${p.mate}" in ${l.view.item.title} (mates: ${mates.map((m) => `${m.id} (${m.title})`).join(", ") || "none"})`);
        if (mate.mate !== "angle" && mate.mate !== "distance" && mate.mate !== "insert") throw new Error(`${mate.title} is a ${mate.mate} mate: only an angle, distance or insert mate can be driven`);
        target = { mate: mate.id };
        title = mate.title;
      } else {
        const inst = l.view.instances.find((i) => i.id === p.instance || i.alias.toLowerCase() === p.instance!.toLowerCase());
        if (!inst) throw new Error(`no instance "${p.instance}" in ${l.view.item.title}`);
        target = { instance: inst.id, ...(p.motion !== undefined ? { motion: p.motion } : {}) };
      }
      const probe = makeDriver(l.view, mates, target);
      const stored = readDriveLimits(ctx.root, l.v._dir)[infoKey(probe.info)];
      const driver = makeDriver(l.view, mates, target, stored);
      const from = p.from ?? driver.info.min, to = p.to ?? driver.info.max;
      const n = Math.max(2, Math.min(200, Math.round(p.count ?? 21)));
      const rest = geometryOf(l.view, l.data, r);
      // The cut length: the cable's Cable_Length when it reads, else the route's length where the parts are now.
      const cellDir = r.cable ? cableCellOf(ctx.root, l.data, r.cable)?.dir : undefined;
      const part = cellDir ? cablePartFor(cablePartsOf(ctx.root, cellDir), r.ref).part : undefined;
      const fieldLen = part ? parseLength(part.fields[CABLE_FIELDS.length]) : undefined;
      const cut = fieldLen ?? rest.geometry.length.length;
      const cutFrom = fieldLen !== undefined ? `${part!.ref}'s Cable_Length in ${part!.systemTitle}` : "the route's length where the parts are now, with its slack";
      const spec = rest.cable;
      const steps: RouteDriveStep[] = [];
      const frames: { value: number; transforms: Record<string, Transform>; g: RouteGeometry }[] = [];
      let frame = driver.start;
      for (let i = 0; i < n; i++) {
        const value = from + ((to - from) * i) / (n - 1);
        frame = driver.at(value, frame);
        const tr = frame.transforms;
        const g = routeGeometry(r, (on) => endWorld(l.view, on, tr), spec);
        steps.push(driveStep(+value.toFixed(9), g, cut, frame.holds));
        frames.push({ value: +value.toFixed(9), transforms: tr, g });
      }
      // Clashes over the travel: the cable's tube (leads left out) against every body, the fast mesh check of D0092.
      let clashChecked = false;
      const clashes: { with: string; alias: string; ranges: [number, number][] }[] = [];
      if (p.clash !== false) {
        try {
          const bodies = await bodyBvhs(l.view);
          if (bodies.length) {
            clashChecked = true;
            const lead = (end: string) => {
              const e = r.ends.find((x) => x.id === end);
              if (!e?.at) return 0;
              return (e.lead ?? DEFAULT_LEAD_FACTOR * rest.geometry.bendRadius.min) + 0.5;
            };
            const hits = new Map<string, boolean[]>();
            frames.forEach((fr, i) => {
              const tube = new MeshBvh(tubeMesh(fr.g, lead));
              for (const b of bodies) {
                const t = fr.transforms[b.instance] ?? l.view.instances.find((x) => x.id === b.instance)!.transform;
                const on = fastOverlap(tube, IDENTITY, b.bvh, t, 0.01) !== "none";
                const row = hits.get(b.instance) ?? hits.set(b.instance, new Array(frames.length).fill(false)).get(b.instance)!;
                row[i] = row[i]! || on;
              }
            });
            for (const [inst, on] of hits) if (on.some(Boolean)) clashes.push({ with: inst, alias: l.view.instances.find((x) => x.id === inst)?.alias ?? inst, ranges: runsOf(frames.map((f) => f.value), on) });
          }
        } catch {
          clashChecked = false;
        }
      }
      return routeDriveReport({ route: r.id, title: r.ref ? `${r.ref} (${r.title})` : r.title, label: title ?? driver.info.label, unit: driver.info.unit === "°" ? "°" : "mm", cut, cutFrom, minBend: rest.geometry.bendRadius.min, steps, clashes, clashChecked });
    },
  };

  /** `Cable_Length` on the cable's part: through the session when it runs this (the open sheet), else on the files. */
  async function writeLength(designDir: string, uuid: string, value: string, actor: Writer, why: string): Promise<{ open: boolean }> {
    const commands = [{ type: "symbol.setField", args: { uuid, name: CABLE_FIELDS.length, value } }];
    if (ctx.editCell) return ctx.editCell(designDir, commands, actorOf(actor), why);
    // Loaded here: only this needs the schematic's files and exports, and every start of the read worker waited for them (read-off-thread.test.ts).
    const { editCellHeadless } = await import("@zhinu/server/cell-edit");
    editCellHeadless(ctx.root, designDir, commands, actorOf(actor), why);
    return { open: false };
  }

  /** The route line with its length proposal, written as `by`'s. */
  async function saveRecord(file: string, route: Route, record: LengthProposalRecord, by: string) {
    const { provenance: _p, ...node } = { ...route, lengthProposal: record };
    await ctx.write(file, node as unknown as Record<string, unknown>, by);
  }

  /** Every body in the assembly as a BVH of its mesh (cached by its STEP's hash), for the drive sweep's clash check. */
  async function bodyBvhs(view: AssemblyView): Promise<{ instance: string; bvh: MeshBvh }[]> {
    const out: { instance: string; bvh: MeshBvh }[] = [];
    let e: Engine | undefined;
    for (const inst of view.instances) for (const b of inst.view.bodies) {
      const abs = join(ctx.root, b.step);
      if (!existsSync(abs)) continue;
      const bytes = new Uint8Array(readFileSync(abs));
      const key = hashBytes(bytes);
      let bvh = bvhCache.get(key);
      if (!bvh && b.body.mesh) {
        const r = await readStep(abs); // a mesh body (Niulang 0242): its own triangles
        bvh = new MeshBvh(oneMesh(r.meshes), !r.about?.closed, true);
      }
      if (!bvh) {
        e ??= await ctx.engine();
        const { shape } = await e.call("load", { step: new TextDecoder().decode(bytes) }, { label: "engine: load (cable drive sweep)" });
        try {
          bvh = new MeshBvh(await e.call("tessellate", { shape, linearDeflection: 0.05, angularDeflection: 0.3 }));
        } finally {
          await e.call("release", { shapes: [shape] }).catch(() => undefined);
        }
        bvhCache.set(key, bvh);
        if (bvhCache.size > 64) bvhCache.delete(bvhCache.keys().next().value!);
      }
      out.push({ instance: inst.id, bvh });
    }
    return out;
  }
}

export type { RouteDraft };
