/**
 * Part libraries on disk (D0206, D0207): the generic library shipped with
 * Zhinü plus the knowledge base's library folders, `libraries/<name>/` (since library format v5, Qixi Q0009: a
 * README.md and a folder per cell, like a project; v4's library.json + cells/<name>.json still read and written
 * forward on the first change, library.ts), and the `libraries.*` session methods.
 * The design's stack and bindings live in the design (libraries.json) and
 * change through engine commands.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  type Actor, type AddPartParams, boundPinPoints, nportPinMap, NPORT_CELL, pointKey, type ReconfigureResult, cellFromSources, type CellSummary, cellFile, cellPinCount, type DesignLibraries, findParts, GENERIC_LIBRARY, genericLibrary, genericVariant, type Library,
  LibraryCell, type LibraryInfo, librariesOf, loadLibrary, type Methods, normalizeStack, nportCell, nportFromParameters, portsText, originOf, type PartResult, parsePorts, PIN_TYPES, type PinType, placeCell, placedPartSources,
  type PortSpec, type Project, isOffBoard, saveLibrary, saveLibraryCell, cellFolder, libraryCellId, cellPackages, cellDefaultPackage, withPackages, upgradeCellJson, reviseCell, actorLabel, nportGenerated, generatedVariant, parametricCell, parametricGenerated, domainSummary, styleFor, type SymbolStyle, type LibraryCellEdit, type LibraryFootprintOutcome, type LibraryViewRead, type LibraryViewRow, genericSimWords, KICAD_LIBRARY, KICAD_LIBRARY_TITLE, kindOf, type PartKind, withInstalled, type LibSymbol, type Provenance, checkSymbol, pinMapByNumber,
} from "@zhinu/core";
import { type CellPlacement, type ComparePad, compareFootprints, isPartFootprint, makerFootprint, type PadsUsed, type PlaceCellOptions, updatedPart } from "@zhinu/core";
import { cellHome, JLC_PARTS, LIBRARY_LINKS_FILE, LIBRARY_LINKS_VERSION, libraryTitle, publicLibrary, samePart, tagCounts, withJlcParts } from "@zhinu/core";
import { type Footprint, libSymbolKicad, parseFootprint, parseSymbolLibrary, writeFootprint } from "@zhinu/kicad-io";
import { footprintText } from "./export.ts";
import { expandSymbol, hasPartQuery, PartKind as PartKindSchema, partQueryScore, partQueryWords, type PartMatch, type PartQuery, searchKindOfCell, type StackEntry } from "@zhinu/core";
import { type BuiltinGenerator, CATEGORIES, categoryWords, cellCategories, cellCategory, STANDARD_HARDWARE_LIBRARY, standardHardwareLibrary, hardwareModel, MACHINE_PART_GENERATOR_ID, MemoryGeneratorCache, type SolidRecipe, type CellOutput, cellPoint, footprintLandInput, footprintSource, IPC_FOOTPRINT_GENERATOR, PACKAGE_PARAM, runGenerator, symbolSource } from "@zhinu/core";
import { generatorCache } from "./generator-cache.ts";
import { testbenchesOf } from "./sim/testbench.ts";
import { cellNameOf, isTestbench, libraryCellViews, viewWord, RESERVED_LIBRARY_NAMES, testbenchTests } from "@zhinu/kb";
import { readKnowledgeDir, viewFolders } from "@zhinu/kb-host";
import { adoptReading, isLibraryFolder, libraryCellRel, libraryFilePath, keepMachinePathsLocal, libraryFolderStamp, localLibraryPaths, readLibraryFolderFiles, removeLibraryCellFiles, writeLibraryCells } from "@zhinu/kb-host";
import { upgradeLibraryFolder } from "./library-migrate.ts";
import { moveToTrash, whoOf as trashWho } from "./trash.ts";
import { cellNameFrom, connectorCell } from "@zhinu/core";
import type { SharedMethod } from "./shared-library/host.ts";
import { readRecord } from "./shared-library/plan.ts";
import { standNote } from "./part-footprints.ts";
import { cellFor, keepVersion, versionsInDesign } from "./shared-library/versions.ts";

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** This machine's paths for library cells (`_kb/local/libraries.json`, Q0005, Q0009): a datasheet outside the knowledge base, laid over the cell here only. */
function withLocalPaths(lib: Library, kb: string): Library {
  const local = localLibraryPaths(kb);
  if (!Object.keys(local).length) return lib;
  const cells = Object.fromEntries(Object.entries(lib.cells).map(([n, c]) => {
    const p = local[c.id ?? libraryCellId(lib.name, c.name)];
    return [n, p?.datasheet && !c.datasheet ? { ...c, datasheet: p.datasheet } : c];
  }));
  return { ...lib, cells };
}

/** A library's `links.json` (Qixi Q0009 point 3): by name, for the cells of other libraries it lists. One that can't be read says so. */
function readLinks(dir: string): Library["links"] {
  const file = join(dir, LIBRARY_LINKS_FILE);
  if (!existsSync(file)) return undefined;
  const d = JSON.parse(readFileSync(file, "utf8")) as { schemaVersion?: number; cells?: { name?: unknown; id?: unknown; library?: unknown }[] };
  if (d.schemaVersion !== LIBRARY_LINKS_VERSION || !Array.isArray(d.cells)) throw new Error(`${LIBRARY_LINKS_FILE} is version ${String(d.schemaVersion)}; this Qixi reads ${LIBRARY_LINKS_VERSION}`);
  return Object.fromEntries(d.cells.flatMap((c) => (typeof c.name === "string" && typeof c.id === "string" && typeof c.library === "string" ? [[c.name, { id: c.id, library: c.library }]] : [])));
}

export class PartLibraries {
  private readonly root: () => string | undefined;
  private cache = new Map<string, { mtime: number; lib?: Library; error?: string }>();

  /** `workspace`: the workspace folder, if there is one (libraries live in its `libraries/`). */
  constructor(workspace: () => string | undefined) {
    this.root = workspace;
  }

  /** The knowledge base folder, if there is one (a library part's benches are found there, D0514). */
  kbRoot(): string | undefined {
    return this.root();
  }

  private dir(): string | undefined {
    const w = this.root();
    return w ? join(w, "libraries") : undefined;
  }

  /** Newest change in a library folder's format files, to reload when it changes. */
  private stamp(dir: string): number {
    return libraryFolderStamp(dir);
  }

  /** Read a library again next time: its files were written, or one removed, outside this class (the shared parts, Q0057). */
  forget(name: string): void {
    this.cache.delete(name);
  }

  private read(name: string): { lib?: Library; error?: string } {
    const dir = join(this.dir()!, name);
    const mtime = this.stamp(dir);
    const hit = this.cache.get(name);
    if (hit && hit.mtime === mtime) return hit;
    const files = readLibraryFolderFiles(dir);
    let out: { mtime: number; lib?: Library; error?: string };
    try {
      const links = readLinks(dir), lib = { ...withLocalPaths(loadLibrary(files), this.root()!), ...(links ? { links } : {}) };
      out = lib.name === name ? { mtime, lib } : { mtime, error: `its README names it ${lib.name}, but its folder is ${name}` };
    } catch (e) {
      out = { mtime, error: (e as Error).message };
    }
    this.cache.set(name, out);
    return out;
  }

  /** Folder names under libraries/ that hold a library (v5 README.md, or an older library.json). */
  private folders(): string[] {
    const d = this.dir();
    if (!d || !existsSync(d)) return [];
    // libraries/testbenches/ is never a library of parts (Qixi Q0045), whatever its README says (fixT review: a README
    // there saying `format: zhinu-library` would otherwise offer its cells without testbench metadata as parts).
    return readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && NAME_RE.test(e.name) && !RESERVED_LIBRARY_NAMES.has(e.name.toLowerCase()) && isLibraryFolder(join(d, e.name))).map((e) => e.name).sort();
  }

  /** Every readable library by name, the generic one included. */
  all(): Map<string, Library> {
    const m = new Map<string, Library>([[GENERIC_LIBRARY, genericLibrary()], [STANDARD_HARDWARE_LIBRARY, standardHardwareLibrary()]]);
    for (const f of this.folders()) {
      if (f === GENERIC_LIBRARY || f === STANDARD_HARDWARE_LIBRARY) continue;
      const r = this.read(f);
      if (r.lib) m.set(f, r.lib);
    }
    return m;
  }

  has(name: string): boolean {
    return this.folders().includes(name);
  }

  get(name: string): Library {
    if (name === GENERIC_LIBRARY) return genericLibrary();
    if (name === STANDARD_HARDWARE_LIBRARY) return standardHardwareLibrary();
    if (!this.folders().includes(name)) throw new Error(`No library ${name}${this.dir() ? "" : " (no knowledge base is open)"}`);
    const r = this.read(name);
    if (!r.lib) throw new Error(`Library ${name} can't be read: ${r.error}`);
    return r.lib;
  }

  /** A cell where it is: in this library, or in the one it is listed from or moved to (Qixi Q0577, Q0009). */
  find(library: string, name: string): { lib: Library; cell: LibraryCell } | undefined {
    return cellHome((n) => this.get(n), library, name);
  }

  /** A cell's views: the folders it has now (Qixi Q0598); one that isn't in a folder, from what it holds, by the same rule. */
  viewsOf(library: string, cell: LibraryCell): { views: string[]; dir?: string } {
    const kb = library === KICAD_LIBRARY || library === GENERIC_LIBRARY || library === STANDARD_HARDWARE_LIBRARY ? undefined : this.root();
    const dir = kb && libraryCellRel(kb, library, cellFolder(cell.name));
    return dir && existsSync(join(kb, dir)) ? { views: libraryCellViews(library, cell, viewFolders(join(kb, dir))), dir } : { views: libraryCellViews(library, cell) };
  }

  /** The cells a library lists by link, each where it is; one that isn't here is left out. */
  linked(lib: Library): { library: string; cell: LibraryCell }[] {
    return Object.keys(lib.links ?? {}).filter((n) => !lib.cells[n]).flatMap((n) => {
      const at = this.find(lib.name, n);
      return at ? [{ library: at.lib.name, cell: at.cell }] : [];
    });
  }

  /** List another library's cell in this one, or no longer: one line in `links.json`, never a copy. */
  link(library: string, from: string, name: string, remove = false): string {
    const lib = this.get(library);
    if (lib.builtin) throw new Error(`${libraryTitle(library, lib.title)} is built in and can't be changed`);
    const links = { ...lib.links };
    if (remove) {
      if (!links[name]) throw new Error(`${library} doesn't list ${name} by link`);
      delete links[name];
    } else {
      const cell = this.get(from).cells[name];
      if (!cell) throw new Error(noCell(this, from, name));
      if (from === library || lib.cells[name]) throw new Error(`${library} has a ${name} of its own`);
      links[name] = { id: cell.id ?? libraryCellId(from, name), library: from };
    }
    const file = join(this.dir()!, library, LIBRARY_LINKS_FILE), tmp = `${file}.qixi-tmp-${process.pid}`;
    const cells = Object.entries(links).sort(([a], [b]) => a.localeCompare(b)).map(([n, l]) => ({ name: n, ...l }));
    if (cells.length) {
      writeFileSync(tmp, `${JSON.stringify({ schemaVersion: LIBRARY_LINKS_VERSION, kind: "library-links", cells }, null, 2)}\n`);
      renameSync(tmp, file);
    } else rmSync(file, { force: true });
    this.cache.delete(library);
    return remove ? `${library} no longer lists ${name}; it is still in ${lib.links![name]!.library}.` : `${library} lists ${name}, which stays in ${from}.`;
  }

  info(stack: readonly { library: string; policy: LibraryInfo["policy"] }[]): LibraryInfo[] {
    const policy = (n: string) => stack.find((e) => e.library === n)?.policy;
    const g = genericLibrary();
    const out: LibraryInfo[] = [{ name: g.name, title: g.title, description: g.description, builtin: true, cells: Object.keys(g.cells).length, location: "builtin", ...(policy(g.name) ? { policy: policy(g.name)! } : {}) }];
    // The standard hardware (Zhinü D0377): built in, mechanical only.
    const sh = standardHardwareLibrary();
    out.push({ name: sh.name, title: sh.title, description: sh.description, builtin: true, cells: Object.keys(sh.cells).length, location: "builtin", mechanical: true });
    for (const f of this.folders()) {
      if (f === GENERIC_LIBRARY || f === STANDARD_HARDWARE_LIBRARY) continue;
      const r = this.read(f);
      const p = policy(f);
      out.push(r.lib
        ? { name: f, title: libraryTitle(f, r.lib.title), ...(r.lib.tagFields ? { tagFields: r.lib.tagFields } : {}), description: r.lib.description, builtin: false, cells: Object.keys(r.lib.cells).length + this.linked(r.lib).length, location: `libraries/${f}`, ...(p ? { policy: p } : {}), ...(Object.values(r.lib.cells).some((c) => c.views.model3d) ? { mechanical: true } : {}), ...(r.lib.leftOut ? { leftOut: r.lib.leftOut } : {}) }
        : { name: f, title: f, description: "", builtin: false, cells: 0, location: `libraries/${f}`, error: r.error!, ...(p ? { policy: p } : {}) });
    }
    return out;
  }

  create(name: string, title = "", description = ""): LibraryInfo {
    if (!NAME_RE.test(name)) throw new Error(`A library name is letters, digits, ".", "_" and "-" (got "${name}")`);
    if (name === GENERIC_LIBRARY || name === STANDARD_HARDWARE_LIBRARY) throw new Error(`The ${name} library is built in; pick another name`);
    if (RESERVED_LIBRARY_NAMES.has(name.toLowerCase())) throw new Error(`"${name}" is reserved: libraries/${name}/ holds the testbenches that test library parts (Qixi Q0045), not a library; pick another name`);
    const d = this.dir();
    if (!d) throw new Error("No knowledge base is open: libraries are kept in it");
    if (isLibraryFolder(join(d, name))) throw new Error(`There is already a library ${name}`);
    this.write(name, { name, title, description, cells: {} });
    return this.info([]).find((x) => x.name === name)!;
  }

  /**
   * Write a library (library format v5, Qixi Q0009): `only` the files of the named cells (and the README). A folder
   * still at v4 or older is written forward whole first (every cell to its folder, library.json and cells/ to
   * `_kb/local/backups/`), so it is never half one format and half the other.
   */
  private write(name: string, lib: Library, onlyCells?: string[]): void {
    const base = join(this.dir()!, name);
    upgradeLibraryFolder(this.root()!, `libraries/${name}`);
    // A shared part edited here for the first time: designs made with the library's version go on with it (Q0573).
    if (publicLibrary(name)) this.keepShared(name, onlyCells ?? []);
    // A path on this computer (a datasheet in ~/Downloads) stays in _kb/local/, never in the shared files (Q0005).
    const cells = keepMachinePathsLocal(this.root()!, lib.cells, (c) => c.id ?? libraryCellId(name, c.name), onlyCells ?? []);
    const files = saveLibrary({ ...lib, cells });
    const only = onlyCells ? ["README.md", ...onlyCells.flatMap((c) => Object.keys(saveLibraryCell(name, cells[c]!)))] : undefined;
    // Views, knowledge or a table a cell no longer has are removed, so they don't come back on load.
    writeLibraryCells(base, files, (onlyCells ?? Object.keys(cells)).map((c) => cellFolder(c)), only);
    this.cache.delete(name);
    // The datasheet view (Q0023): a kept cell whose datasheet is still a reading in common/datasheets/<slug>/ takes it into
    // its views/datasheet/ (the PDF kept in git; its README's paths follow). A proposal doesn't: it may be dropped.
    for (const n of onlyCells ?? []) {
      const c = cells[n];
      const path = c && !c.proposal ? (c.datasheetFile?.path ?? c.datasheet) : undefined;
      const slug = path ? /^common\/datasheets\/([^/]+)\//.exec(path)?.[1] : undefined;
      if (!slug) continue;
      try {
        if (adoptReading(this.root()!, slug, libraryCellRel(this.root()!, name, cellFolder(n))).moved.length) this.cache.delete(name);
      } catch (e) {
        console.warn(`Zhinü: couldn't move the reading ${slug} into ${name}/${n}'s datasheet view: ${(e as Error).message}`);
      }
    }
  }

  private keepShared(library: string, cells: string[]): void {
    try {
      const parts = readRecord(this.root()!, library)?.parts ?? {};
      for (const c of cells) if (Object.hasOwn(parts, c)) keepVersion(this.root()!, c, parts[c]!.files, library);
    } catch (e) {
      console.warn(`Zhinü: couldn't keep the shared version of ${cells.join(", ")}: ${(e as Error).message}`);
    }
  }

  /** Add or replace a cell. A cell an agent made is unverified, whatever it says (D0016). */
  putCell(library: string, raw: unknown, actor: Actor, now: string): LibraryCell {
    if (library === GENERIC_LIBRARY) throw new Error("The generic library can't be changed; put the part in a library of your own");
    if (library === STANDARD_HARDWARE_LIBRARY) throw new Error("The standard hardware library is built in and can't be changed; put the part in a library of your own");
    const lib = this.get(library);
    // A cell written the v1 way (`packages`, `defaultPackage`, untyped parameters) is read as v2 (D0368).
    const given = (upgradeCellJson(raw ?? {}) ?? {}) as Record<string, unknown>;
    const provenance = (given["provenance"] as LibraryCell["provenance"] | undefined) ?? { origin: originOf(actor), createdBy: actor, createdAt: now, verification: { level: "unverified", stale: false, history: [] } };
    const r = LibraryCell.safeParse({ ...given, provenance: actor.kind === "agent" ? { ...provenance, verification: { level: "unverified", stale: false, history: [] } } : provenance });
    if (!r.success) throw new Error(`Not a library cell: ${r.error.message}`);
    // A cell of this name is there, only not read: writing would take its files' place.
    if (lib.leftOut?.[r.data.name]) throw new Error(`${library} already has a ${r.data.name} that this Qixi left out: ${lib.leftOut[r.data.name]}. Its files were kept as they are; put that right, or use another name`);
    // An agent can change a proposed cell but not keep it: only a person keeps (libraries.decide, D0386).
    const prev = lib.cells[r.data.name];
    if (actor.kind === "agent" && prev?.proposal && !r.data.proposal) r.data.proposal = prev.proposal;
    // Changing a cell's function makes its next revision (D0347 point 5); the same content keeps it.
    const cell = reviseCell(lib.cells[r.data.name], r.data, actorLabel(actor), typeof given["why"] === "string" ? given["why"] : undefined, now);
    this.write(library, { ...lib, cells: { ...lib.cells, [cell.name]: cell } }, [cell.name]);
    return this.get(library).cells[cell.name] ?? cell; // as saved (a datasheet moved into its view, Q0023)
  }

  /** Keep or drop a proposed cell (D0386): people only (D0016). Keeping clears the proposal and says so in its revisions. */
  decide(library: string, name: string, keep: boolean, actor: Actor, now: string, note?: string): { cell?: LibraryCell; dropped: boolean } {
    if (actor.kind !== "human") throw new Error("Only a person can keep or drop a proposed library cell (D0016); an agent can propose one");
    const lib = this.get(library);
    const c = lib.cells[name];
    if (!c) throw new Error(noCell(this, library, name));
    if (!c.proposal) throw new Error(`${name} isn't a proposal: it is already in the library`);
    if (!keep) {
      upgradeLibraryFolder(this.root()!, `libraries/${library}`);
      // Dropped, not deleted (D0515): the proposal's folder goes to the Qixi trash (Restore brings it back).
      const rel = libraryCellRel(this.root()!, library, cellFolder(name));
      if (existsSync(join(this.root()!, rel))) moveToTrash(this.root()!, [rel], { who: trashWho(actor), at: now, why: `dropped the proposed library cell ${library}:${name}${note ? `: ${note}` : ""}` });
      else removeLibraryCellFiles(join(this.dir()!, library), cellFolder(name));
      this.cache.delete(library);
      return { dropped: true };
    }
    const { proposal, ...rest } = c;
    const by = actorLabel(actor);
    const cell: LibraryCell = { ...rest, revisions: [...c.revisions, { revision: c.revision, at: now, by, note: `kept the proposal by ${proposal.by}${note ? `: ${note}` : ""}` }] };
    this.write(library, { ...lib, cells: { ...lib.cells, [name]: cell } }, [name]);
    return { cell: this.get(library).cells[name] ?? cell, dropped: false };
  }
}

/** Why a library has no such cell: it isn't there, or it was left out (a part kind this Qixi doesn't know). */
function noCell(libs: PartLibraries, library: string, name: string): string {
  let why: string | undefined;
  try {
    why = libs.get(library).leftOut?.[name];
  } catch {
    // KiCad's own libraries aren't a folder of cells.
  }
  return why ? `${library}:${name} was left out: ${why}` : `No cell ${name} in library ${library}`;
}

export const cellSummary = (library: string, c: LibraryCell, tags?: Record<string, number>): CellSummary => ({
  library, name: c.name, kind: c.kind, categories: cellCategories(c), description: c.description, pins: cellPinCount(c), packages: cellPackages(c),
  ...(cellDefaultPackage(c) ? { defaultPackage: cellDefaultPackage(c)! } : {}),
  role: c.role, revision: c.revision, domain: domainSummary(c),
  ...(c.sourcing?.mpn ? { mpn: c.sourcing.mpn } : {}), ...(c.sourcing?.lcsc ? { lcsc: c.sourcing.lcsc } : {}),
  verification: c.provenance.verification.level,
  ...(c.proposal ? { proposed: true } : {}),
  ...(isOffBoard(c) ? { offBoard: true } : {}),
  ...(tags ? { tags } : {}),
  ...(cellCategory(c) ? { category: cellCategory(c)! } : {}),
});

/**
 * A placed n-port block with other ports (D0232): its new symbol from the parameters (nportFromParameters,
 * as libraries.place builds it), the pin map from the editor's rows (or names), and libraries.updatePart.
 */
export function reconfigure(host: PartLibraryHost, p: Methods["libraries.reconfigure"]["params"], client: { actor: Actor }): ReconfigureResult {
  const project = host.project();
  if (!project) throw new Error("No cell is open");
  let found: { sheet: Project["sheets"][string]; sym: Project["sheets"][string]["symbols"][number] } | undefined;
  for (const sheet of Object.values(project.sheets))
    for (const sym of sheet.symbols)
      if (sym.uuid === p.part || sym.fields["Reference"] === p.part || sym.annotations.some((a) => a.reference === p.part)) found ??= { sheet, sym };
  if (!found) throw new Error(`No part ${p.part}`);
  const { sheet, sym } = found;
  const reference = sym.annotations[0]?.reference ?? sym.fields["Reference"] ?? p.part;
  const binding = librariesOf(project).bindings[sym.uuid];
  if (!binding || binding.library !== GENERIC_LIBRARY || binding.cell !== NPORT_CELL) throw new Error(`${reference} isn't an n-port block (only generic:NPort blocks are configured this way; edit a library cell's symbol in the symbol editor)`);
  const oldLib = sheet.libSymbols[sym.libId];
  if (!oldLib) throw new Error(`${reference}: its library symbol ${sym.libId} is missing`);
  const parameters = { ...binding.parameters, ...p.parameters };
  if (p.rows?.length) parameters["ports"] = portsText(portsFromList(p.rows as NonNullable<AddPartParams["pins"]>));
  const lib = libs(host).get(GENERIC_LIBRARY);
  const next = nportFromParameters(parameters);
  const placed = placeCell(lib, next, { parameters: { ports: parameters["ports"] ?? next.parameters["ports"]!.default!, value: parameters["value"] ?? next.parameters["value"]!.default!, ...(parameters["subckt"]?.trim() ? { subckt: parameters["subckt"] } : {}) } }, genericVariant);
  const rows = p.rows?.length ? p.rows : parsePorts(placed.binding.parameters["ports"]!);
  const { map, removed, added } = nportPinMap(oldLib.pins, rows);
  // Which removed pins had a wire end on them (those wires stay, dangling), and new pins landing on such an end.
  const before = boundPinPoints(sym, oldLib), after = boundPinPoints(sym, placed.symbol);
  const ends = new Set(sheet.wires.flatMap((w) => [pointKey(w.a), pointKey(w.b)]));
  const removedOut = removed.map((r) => ({ ...r, wired: ends.has(pointKey(before.get(r.number) ?? { x: NaN, y: NaN })) }));
  const left = new Set(removedOut.filter((r) => r.wired).map((r) => pointKey(before.get(r.number)!)));
  const warnings: string[] = [];
  for (const [n, at] of after) if (left.has(pointKey(at)) && !Object.values(map).includes(n)) warnings.push(`New pin ${n} sits where a removed pin's wire ends: it is connected to that wire`);
  for (const r of removedOut) if (r.wired) warnings.push(`Pin ${r.number} (${r.name}) is gone; its wire is left where it was, not connected`);
  const SIM = Object.keys(sym.fields).filter((k) => /^Sim\./.test(k) && !(k in placed.fields));
  const base: ReconfigureResult = { uuid: sym.uuid, reference, pinMap: map, removed: removedOut, added, warnings, applied: false };
  if (p.check) return base;
  const r = host.dispatch([{
    type: "libraries.updatePart",
    args: { uuid: sym.uuid, libSymbol: placed.symbol, kicad: libSymbolKicad(placed.symbol), fields: placed.fields, drop: SIM, pinMap: map, binding: { ...placed.binding, ...(binding.why ? { why: binding.why } : {}) } },
  }], p.why ?? `change ${reference}'s ports`, client);
  return { ...base, applied: true, seq: r.seq };
}

const libs = (host: PartLibraryHost) => host.libraries;

/** The open design's parts bound to a cell, by designator. */
function boundTo(project: Project | undefined, library: string, cell: string): { uuid: string; reference: string }[] {
  if (!project) return [];
  const b = librariesOf(project).bindings;
  const out: { uuid: string; reference: string }[] = [];
  for (const d of Object.values(project.sheets))
    for (const s of d.symbols) if (b[s.uuid] && samePart(b[s.uuid]!, { library, cell })) out.push({ uuid: s.uuid, reference: s.annotations[0]?.reference ?? s.fields["Reference"] ?? "?" });
  return out.sort((a, c) => a.reference.localeCompare(c.reference, undefined, { numeric: true }));
}

/** KiCad's reader on what Zhinü writes for the symbol (as datasheet.symbol.make checks, D0166): its pins come back. */
function kicadReads(sym: LibSymbol): { ok: boolean; message: string } {
  const name = sym.libId.split(":").pop() ?? "Symbol";
  try {
    const text = `(kicad_symbol_lib\n\t(version 20241209)\n\t(generator "zhinu")\n\t(generator_version "9.0")\n${libSymbolKicad({ ...sym, libId: name })}\n)\n`;
    const back = parseSymbolLibrary(text, "check").get(name);
    if (!back) return { ok: false, message: "KiCad's library format doesn't read it back" };
    const n = back.symbol.pins.length;
    // A connector pin is written as one KiCad pin per contact (D0508).
    const want = expandSymbol(sym).pins.length;
    return n === want ? { ok: true, message: `KiCad's library format reads it back (${n} pins)` } : { ok: false, message: `Read back with ${n} pins, not ${want}` };
  } catch (e) {
    return { ok: false, message: `KiCad's library format doesn't read it back: ${(e as Error).message}` };
  }
}

/** The symbol editor's Save (D0233): a new cell, or a new symbol for an existing one. */
export function saveSymbol(host: PartLibraryHost, p: Methods["libraries.saveSymbol"]["params"], actor: Actor): Methods["libraries.saveSymbol"]["result"] {
  if (p.library === GENERIC_LIBRARY) throw new Error("The generic library can't be changed; save into a library of your own");
  const lib = host.libraries.get(p.library);
  const old = lib.cells[p.cell];
  const name = p.cell.trim();
  if (!NAME_RE.test(name.replace(/[^A-Za-z0-9._-]/g, "_"))) throw new Error(`"${p.cell}" can't be a cell name`);
  const symbol: LibSymbol = { ...p.symbol, libId: `${p.library}:${name.replace(/[^A-Za-z0-9._-]+/g, "_")}` };
  const checks: Methods["libraries.saveSymbol"]["result"]["checks"] = [...checkSymbol(symbol), { id: "kicad", level: "error", ...kicadReads(symbol) }];
  const parts = boundTo(host.project(), p.library, name);
  const errors = checks.filter((c) => !c.ok && c.level === "error");
  if (p.check || errors.length) return { saved: false, isNew: !old, checks, parts };
  const now = host.now();
  const cell: LibraryCell = old
    ? {
        ...old,
        symbol: { ...symbol, fields: { ...old.symbol.fields, ...symbol.fields } },
        ...(p.description ? { description: p.description } : {}),
        // A changed symbol is changed substance: unverified again (D0016, AGENTS.md provenance rule 5).
        provenance: { ...old.provenance, ...(p.why ? { why: p.why } : {}), verification: { ...old.provenance.verification, level: "unverified", stale: false } },
      }
    : LibraryCell.parse(cellFromSources({
        name, symbol, kicadLib: p.library, kind: p.kind ?? "ic", ...(p.description ? { description: p.description } : {}),
        provenance: { origin: originOf(actor), createdBy: actor, createdAt: now, ...(p.why ? { why: p.why } : {}), verification: { level: "unverified", stale: false, history: [] } },
      }));
  return { cell: host.libraries.putCell(p.library, { ...cell, ...(p.why ? { why: p.why } : {}) }, actor, now), saved: true, isNew: !old, checks, parts };
}

/** Update placed parts to their cell's current symbol and fields (D0233): libraries.updatePart each, one step. */
export function updateParts(host: PartLibraryHost, p: Methods["libraries.updateParts"]["params"], client: { actor: Actor }): Methods["libraries.updateParts"]["result"] {
  const project = host.project();
  if (!project) throw new Error("No cell is open");
  const at = host.libraries.find(p.library, p.cell);
  if (!at) throw new Error(noCell(host.libraries, p.library, p.cell));
  const { lib, cell } = at, isPublic = !!publicLibrary(lib.name);
  const all = boundTo(project, p.library, p.cell);
  const want = p.parts?.length ? all.filter((x) => p.parts!.includes(x.uuid) || p.parts!.includes(x.reference)) : all;
  // Two versions of its simulation model in one design would have the same name.
  if (isPublic && want.length < all.length && all.some((x) => !want.includes(x) && (librariesOf(project).bindings[x.uuid]?.revision ?? 1) !== cell.revision)) throw new Error(`A cell uses one version of a shared part: take the new one for all of them (${all.map((x) => x.reference).join(", ")}), without naming parts`);
  if (p.parts?.length && want.length < p.parts.length) throw new Error(`Not bound to ${p.library}:${p.cell}: ${p.parts.filter((x) => !want.some((w) => w.uuid === x || w.reference === x)).join(", ")}`);
  const bindings = librariesOf(project).bindings;
  const commands: unknown[] = [];
  const updated: Methods["libraries.updateParts"]["result"]["updated"] = [], notes: string[] = [];
  for (const w of want) {
    const b = bindings[w.uuid]!;
    const sheet = Object.values(project.sheets).find((d) => d.symbols.some((s) => s.uuid === w.uuid))!;
    const sym = sheet.symbols.find((s) => s.uuid === w.uuid)!;
    const oldLib = sheet.libSymbols[sym.libId];
    if (!oldLib) throw new Error(`${w.reference}: its library symbol ${sym.libId} is missing`);
    // What a person typed on the part stays, with words where the new version doesn't have it (D0557).
    const made = isPublic ? cellFor(host.libraries, project, p.library, p.cell).cell : undefined;
    const to = updatedPart({ reference: w.reference, library: lib.name, cell, ...(made && made.revision === (b.revision ?? 1) ? { old: made } : {}), binding: b, fields: sym.fields, footprints: project.libraries?.footprints });
    const values = to.point?.parameters ?? b.parameters;
    const shaped = p.library === GENERIC_LIBRARY ? parametricCell(cell, values) : cell; // drawn for its inputs (D0511)
    // KiCad's pads chosen over the maker's stay chosen (D0556).
    const hadMaker = Object.values(project.libraries?.footprints ?? {}).some((f) => f.from.library === b.library && f.from.cell === b.cell && f.from.package === b.package);
    const kicads = hadMaker && !isPartFootprint(sym.fields["Footprint"]);
    const pkg = to.package && cellPackages(shaped)[to.package] ? { package: to.package } : {}, pads = kicads ? { footprint: "kicad" as const } : {}, keep = { ...to.keep };
    const at = (o: PlaceCellOptions) => placeCell(lib, shaped, { ...pads, ...o }, genericVariant);
    let placed: CellPlacement;
    if (to.point) placed = at({ ...pkg, parameters: Object.fromEntries(Object.entries(values).filter(([k]) => shaped.parameters[k] && !shaped.parameters[k]!.fixed)) });
    else try {
      placed = at(pkg);
    } catch {
      placed = at({}); // the cell has nothing in this package: its symbol, and the part's own footprint
      if (sym.fields["Footprint"]) keep["Footprint"] = sym.fields["Footprint"];
    }
    const fields = { ...placed.fields, ...keep };
    for (const f of to.drop) delete fields[f];
    const { gave, ...bound } = placed.binding;
    const binding = to.point ? { ...bound, ...(gave ? { gave } : {}) } : { ...bound, parameters: b.parameters, ...pkg };
    for (const n of to.notes) if (!notes.includes(n)) notes.push(n); // a part of several units says it once
    const map = pinMapByNumber(oldLib.pins, placed.symbol.pins);
    const removed = [...new Set(oldLib.pins.map((x) => x.number))].filter((n) => !(n in map));
    const added = [...new Set(placed.symbol.pins.map((x) => x.number))].filter((n) => !Object.values(map).includes(n));
    updated.push({ uuid: w.uuid, reference: w.reference, removed, added });
    commands.push({ type: "libraries.updatePart", args: { uuid: w.uuid, libSymbol: placed.symbol, kicad: libSymbolKicad(placed.symbol), fields, drop: to.drop, pinMap: map, binding: { ...binding, ...(b.why ? { why: b.why } : {}) }, ...(placed.footprint ? { footprint: placed.footprint } : {}) } });
  }
  const said = notes.length ? { notes } : {};
  if (p.check || !commands.length) return { updated, applied: false, ...said };
  // A dropped proposal puts the parts back, not which version they are (D0041): the person takes it themselves (Q0573).
  if (isPublic && host.proposes?.(client.actor)) throw new Error(`Your edits wait for the person, and a part's version can't wait as a proposal. Ask them to click "Use version ${cell.revision} in this cell" on ${p.cell}'s card in the Library view`);
  const r = host.dispatch(commands, [p.why ?? `update ${updated.map((u) => u.reference).join(", ")} from ${p.library}:${p.cell}`, ...notes].join(" · "), client);
  return { updated, applied: true, seq: r.seq, ...said };
}

// ---------- Session handlers (core: parts, D0127) ----------

export interface PartLibraryHost {
  libraries: PartLibraries;
  /** The open design, if any. */
  project(): Project | undefined;
  now(): string;
  /** Run commands as the client's actor through the session's dispatch (proposals for agents, D0041). */
  dispatch(commands: unknown[], why: string | undefined, client: { actor: Actor }): { created: string[]; seq: number };
  /** Whether this agent's changes wait as proposals (its person's Manual mode, D0380). */
  proposes?(actor: Actor): boolean;
  /** A distributor result from a recent search (parts.get), for libraries.addPart. */
  part?(key: string): PartResult | null;
  /** A KiCad library symbol by libId (library.get), for libraries.addPart. */
  kicadSymbol?(libId: string): LibSymbol | undefined;
  /** A library was written (made, a cell added or its symbol saved): open Library views reload. */
  changed?(library: string): void;
  /** The symbol style of the person placing (an agent: the person it acts for, D0035), D0331. */
  personStyle?(actor: Actor): SymbolStyle | undefined;
  /** KiCad's symbol libraries (D0335): the index (no symbol read), where they are, and whether that is Qixi's own copy (D0523); absent = none here. */
  kicadInstalled?(): { path: string; shipped?: boolean; hits: readonly { libId: string; description: string; keywords: string; reference?: string; pins?: number }[] } | undefined;
  /** Its `hits` are there: true, or a promise while they are read a little at a time (SymbolLibraries.ready). Without it they are read at once. */
  kicadReady?(): true | Promise<void>;
  /** A KiCad library symbol with its original text, for placing it from "KiCad 9". */
  kicadEntry?(libId: string): { symbol: LibSymbol; kicad: string } | undefined;
}

const KICAD_PROVENANCE: Provenance = {
  origin: "human", createdBy: { kind: "human", id: "KiCad libraries" }, createdAt: "2026-11-27T00:00:00.000Z",
  why: "KiCad 9's symbol library, from a KiCad install or the copy shipped with Qixi (D0335, D0523); read-only in Zhinü",
  verification: { level: "unverified", stale: false, history: [] },
};

/** A KiCad search kind (part-kind.ts) as a library kind. */
const KICAD_KINDS: Partial<Record<string, PartKind>> = { resistor: "resistor", capacitor: "capacitor", inductor: "inductor", diode: "diode", led: "led", connector: "connector", switch: "switch", fuse: "fuse", crystal: "crystal", power: "power", ic: "ic" };
const kicadKind = (h: { libId: string; reference?: string }): PartKind => KICAD_KINDS[kindOf({ libId: h.libId, ...(h.reference ? { reference: h.reference } : {}) }) ?? ""] ?? "other";

/** A KiCad symbol as a read-only library cell (D0335): its own footprint as the one package. */
export function kicadCell(libId: string, symbol: LibSymbol, description = ""): LibraryCell {
  const fp = symbol.fields["Footprint"]?.trim();
  return LibraryCell.parse(withPackages({
    name: libId, kind: kicadKind({ libId, ...(symbol.fields["Reference"] ? { reference: symbol.fields["Reference"] } : {}) }), description: description || symbol.fields["Description"] || "",
    source: { kind: "other", ref: `KiCad 9 symbol ${libId}` },
    keywords: [], symbol, parameters: { value: { type: "free", default: symbol.fields["Value"] ?? libId.split(":")[1] ?? libId, field: "Value", description: "Value" } },
    ...(symbol.fields["Datasheet"] && symbol.fields["Datasheet"] !== "~" ? { datasheet: symbol.fields["Datasheet"] } : {}),
    provenance: KICAD_PROVENANCE,
  }, fp ? { [fp]: { footprint: fp } } : {}, fp || undefined));
}

/** Same pins (numbers and places): a placed part really is that library symbol. */
const samePinsAs = (a: LibSymbol, b: LibSymbol) =>
  a.pins.length === b.pins.length && a.pins.every((p) => b.pins.some((q) => q.number === p.number && Math.abs(q.at.x - p.at.x) < 1e-6 && Math.abs(q.at.y - p.at.y) < 1e-6));

const isGround = (n: string) => /^(A|D|P)?GND\w*$|^VSS\w*$/i.test(n);
const isSupply = (n: string) => /^(A|D)?V(CC|DD|IN|BAT|BUS)\w*$|^\+\d/i.test(n);

/** A pin list as an n-port layout: sides given, else power on top, ground at the bottom, outputs right, the rest left (as place_nport). */
export function portsFromList(pins: NonNullable<AddPartParams["pins"]>): PortSpec[] {
  if (typeof pins === "string") return parsePorts(pins);
  return pins.map((p) => {
    if (p.type && !PIN_TYPES.includes(p.type as PinType)) throw new Error(`Pin ${p.name}: type "${p.type}" isn't one of ${PIN_TYPES.join(", ")}`);
    const t = p.type as PinType | undefined;
    const side = p.side ?? (isGround(p.name) ? "bottom" : isSupply(p.name) || t === "power_in" ? "top" : t === "output" || t === "power_out" || t === "open_collector" ? "right" : "left");
    return { name: p.name, side, ...(t ? { type: t } : {}) };
  });
}

/**
 * A box symbol's pins (numbered 1…n in list order) with the pad numbers the list gives (G44, D0409): "A9", "B12"
 * as a USB-C footprint's pads are named, so the cell's pins match its footprint. Numbers must be unique.
 */
export function withPadNumbers(pins: LibSymbol["pins"], list: NonNullable<AddPartParams["pins"]>): LibSymbol["pins"] {
  if (typeof list === "string" || !list.some((x) => x.number)) return pins;
  const numbers = list.map((x, i) => x.number?.trim() || String(i + 1));
  const dup = numbers.find((n, i) => numbers.indexOf(n) !== i);
  if (dup) throw new Error(`Pin number ${dup} is given twice: each pin of a box symbol has its own pad number`);
  return pins.map((pin) => ({ ...pin, number: numbers[Number(pin.number) - 1] ?? pin.number }));
}

/**
 * A cell from a distributor result, a KiCad symbol, a pin list or a placed part (D0231): the pieces are looked
 * up here, put together by core's cellFromSources, and saved with putCell (an agent's cell unverified).
 */
export function addPart(host: PartLibraryHost, p: AddPartParams, actor: Actor): { cell: LibraryCell; saved: boolean; warnings: string[]; footprint?: LibraryFootprintOutcome } {
  const libs = host.libraries;
  if (p.library === GENERIC_LIBRARY) throw new Error("The generic library can't be changed; make a library of your own (create_library / ＋ New library)");
  const lib = libs.get(p.library);
  const warnings: string[] = [];
  const part = p.key ? host.part?.(p.key) ?? undefined : undefined;
  if (p.key && !part) throw new Error(`No part with key ${p.key} in a recent search: search distributors again`);
  if (part && part.sources.every((x) => x === "library")) throw new Error(`${part.mpn} is a library symbol, not a buyable part`);
  const placed = p.part ? placedPartSources((() => { const pr = host.project(); if (!pr) throw new Error("No cell is open"); return pr; })(), p.part) : undefined;
  let symbol: LibSymbol | undefined;
  if (p.symbol) {
    symbol = host.kicadSymbol?.(p.symbol);
    if (!symbol) throw new Error(`No KiCad symbol ${p.symbol} (search_parts lists the installed ones)`);
  } else if (p.pins) {
    // With pad numbers, two pins may share a name (A9 and B9 both VBUS, as KiCad's USB-C symbols): drawn with
    // unique names, then named as given (G44).
    const numbered = typeof p.pins !== "string" && p.pins.some((x) => x.number);
    const list = numbered && typeof p.pins !== "string" ? p.pins.map((x, i) => ({ ...x, name: `${x.name}__${i}` })) : p.pins;
    const ports = portsFromList(list);
    const name = p.name ?? part?.mpn ?? "Part";
    const box = nportCell(ports, { name }).symbol;
    const pins = withPadNumbers(box.pins, p.pins).map((x) => (numbered ? { ...x, name: x.name.replace(/__\d+$/, "") } : x));
    symbol = { ...box, fields: { ...box.fields, Description: "" }, pins };
  } else if (placed) symbol = placed.lib;
  if (!symbol) throw new Error("Say where the symbol comes from: symbol (a KiCad libId), pins (a pin list) or part (a placed part)");
  const footprint = p.footprint ?? placed?.footprint;
  if (!footprint) warnings.push("No footprint: the cell is a symbol only until one is added");
  const sourcing = { ...(placed?.sourcing ?? {}), ...(p.sourcing ?? {}) };
  if (!part && !sourcing.mpn) warnings.push("No MPN: it isn't a buyable part yet (add one from a distributor search)");
  const provenance: Provenance = { origin: originOf(actor), createdBy: actor, createdAt: host.now(), ...(p.why ? { why: p.why } : {}), verification: { level: "unverified", stale: false, history: [] } };
  const built = cellFromSources({
    ...(p.name ? { name: p.name } : {}), ...(p.kind ? { kind: p.kind } : {}), ...(p.description ? { description: p.description } : {}), ...(p.keywords ? { keywords: p.keywords } : {}),
    symbol, kicadLib: p.library,
    ...(footprint ? { footprint } : {}), ...(p.package ?? placed?.package ? { package: (p.package ?? placed?.package)! } : {}),
    ...(part ? { part } : {}), ...(Object.keys(sourcing).length ? { sourcing } : {}),
    ...(p.datasheet ?? placed?.datasheet ? { datasheet: (p.datasheet ?? placed?.datasheet)! } : {}),
    ...(p.datasheetFile ? { datasheetFile: p.datasheetFile } : {}),
    ...(p.value ?? placed?.value ? { value: (p.value ?? placed?.value)! } : {}),
    ...(placed && Object.keys(placed.model.fields).length ? { model: placed.model } : {}),
    provenance,
  });
  const cell = LibraryCell.parse({ ...built, ...(p.board ? { board: p.board } : {}), ...(p.plugsInto ? { plugsInto: p.plugsInto } : {}) });
  if (lib.cells[cell.name] && !p.replace) throw new Error(`${p.library} already has a cell ${cell.name}; give another name, or replace: true`);
  // Off the board (Q0023, b6): no footprint on the part (its board-side mate is its own part). The footprint given is
  // never thrown away (D0515): the mate's own is not kept twice, else it becomes its own cell (a proposal), and one
  // that isn't a connector's is refused with the person's choice.
  let fp: OffBoardFootprint | undefined;
  if (isOffBoard(cell)) {
    if (cell.views.footprint) {
      // Replacing a cell whose footprint is on disk: that file is the one kept or trashed.
      const onDisk = !!(p.replace && lib.cells[cell.name]?.views.footprint);
      fp = offBoardFootprint(host, p.library, cell, cell.plugsInto?.mate, p.offBoardFootprint, actor, onDisk);
      if (fp.mate) cell.plugsInto = { connector: cell.plugsInto?.connector ?? fp.mate.cell.replace(/_/g, " "), mate: fp.mate };
      if (fp.outcome !== "none") warnings.push(`${cell.name} is off the board, so its footprint isn't on it: ${fp.note}`);
    }
    const { footprint: _fp, ...views } = cell.views;
    cell.views = views;
    cell.parameters = Object.fromEntries(Object.entries(cell.parameters).filter(([k]) => k !== PACKAGE_PARAM));
  }
  const footprintOut = fp && fp.outcome !== "none" ? { outcome: fp.outcome, note: fp.note, ...(fp.cell ? { cell: fp.cell.name } : {}) } : undefined;
  if (p.check) return { cell, saved: false, warnings, ...(footprintOut ? { footprint: footprintOut } : {}) };
  keepFootprint(host, p.library, cell.name, fp, actor);
  // What became of the footprint is in the cell's revision note too (as editCell's).
  const why = footprintOut ? [p.why, footprintOut.note].filter(Boolean).join(" · ") : undefined;
  return { cell: libs.putCell(p.library, why ? { ...cell, why } : cell, actor, host.now()), saved: true, warnings, ...(footprintOut ? { footprint: footprintOut } : {}) };
}

/**
 * KiCad's symbols matching a query (G38, D0409), when the stack has the KiCad library: by text (its
 * name first, then description and keywords, as the part search ranks them; an exact name comes first), kind and
 * pin count. Without text nothing (a kind alone would list hundreds). Indexed on first use (SymbolLibraries).
 */
export function kicadMatches(host: Pick<PartLibraryHost, "kicadInstalled">, stack: readonly StackEntry[], q: PartQuery): PartMatch[] {
  if (!q.text?.trim()) return [];
  const rank = normalizeStack(stack).findIndex((e) => e.library === KICAD_LIBRARY);
  const entry = normalizeStack(stack)[rank];
  if (!entry || (entry.policy === "never" && !q.includeNever)) return [];
  const k = host.kicadInstalled?.();
  if (!k) return [];
  const words = partQueryWords(q.text);
  if (!hasPartQuery(words)) return [];
  const exact = q.text.trim().toLowerCase();
  const scored: [number, PartMatch][] = [];
  for (const h of k.hits) {
    const kind = kindOf({ libId: h.libId, ...(h.reference ? { reference: h.reference } : {}) });
    if (q.kind && kind !== searchKindOfCell(q.kind)) continue;
    if (typeof q.pins === "number" && h.pins !== q.pins) continue;
    const name = h.libId.split(":")[1] ?? h.libId;
    const isExact = name.toLowerCase() === exact || h.libId.toLowerCase() === exact;
    const score = isExact ? 1e6 : partQueryScore(words, { kind, name: h.libId, text: `${h.description} ${h.keywords}` });
    if (!score) continue;
    scored.push([score - name.length * 0.01, {
      library: KICAD_LIBRARY, cell: h.libId, kind: PartKindSchema.safeParse(kind).success ? (kind as PartKind) : "other", description: h.description, rank, policy: entry.policy,
      fallback: entry.policy === "fallback", generic: true, allowed: entry.policy !== "never", pinCount: h.pins ?? 0, verification: "KiCad library",
    }]);
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, 20).map(([, m]) => m);
}

/** The shared parts' own methods are in shared-library/host.ts (Q0057). */
type LibMethod = Exclude<Extract<keyof Methods, `libraries.${string}`>, SharedMethod>;
type LibHandlers = { [M in LibMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Methods[M]["result"] | Promise<Methods[M]["result"]> };

export function partLibraryHandlers(host: PartLibraryHost): LibHandlers {
  const libs = host.libraries;
  const design = (): DesignLibraries => librariesOf(host.project() ?? {});
  const needDesign = () => {
    const p = host.project();
    if (!p) throw new Error("No cell is open");
    return p;
  };
  /**
   * For the calls that look through KiCad's symbols: the first one waits while they are read, and others are served. The
   * open cell's libraries are read before the wait: another cell may be open after it.
   */
  const withKicad = <P, T>(needs: (params: P) => boolean, handler: (params: P, own: DesignLibraries) => T) => (params: P): T | Promise<T> => {
    const own = design(), ready = !needs(params) || (host.kicadReady?.() ?? true);
    return ready === true ? handler(params, own) : ready.then(() => handler(params, own));
  };
  /** The design's stack as it is looked through: with KiCad's libraries, and JLC parts beside the shared parts they came from. */
  const stackOf = (own: DesignLibraries["stack"]) => withJlcParts(withInstalled(own, !!host.kicadInstalled?.()), libs.has(JLC_PARTS));
  const wrote = <T,>(library: string, r: T): T => (host.changed?.(library), r);
  return {
    "libraries.list": withKicad(() => true, (_p: Methods["libraries.list"]["params"], own) => {
      const k = host.kicadInstalled?.();
      const stack = stackOf(own.stack);
      const policy = stack.find((e) => e.library === KICAD_LIBRARY)?.policy;
      const kicad: LibraryInfo[] = k ? [{ name: KICAD_LIBRARY, title: KICAD_LIBRARY_TITLE, description: k.shipped ? "KiCad's own symbol libraries, shipped with Qixi (read-only; CC-BY-SA 4.0 with KiCad's exception for designs). Its categories are KiCad's libraries." : "KiCad's own symbol libraries, installed on this computer (read-only). Its categories are KiCad's libraries.", builtin: true, cells: k.hits.length, location: k.path, ...(policy ? { policy } : {}) }] : [];
      return { libraries: [...libs.info(stack), ...kicad], stack };
    }),
    "libraries.categories": withKicad((p) => p.library === KICAD_LIBRARY, ({ library }: Methods["libraries.categories"]["params"]) => {
      const counts = new Map<string, number>();
      if (library === KICAD_LIBRARY) {
        for (const h of host.kicadInstalled?.()?.hits ?? []) {
          const lib = h.libId.slice(0, h.libId.indexOf(":"));
          counts.set(lib, (counts.get(lib) ?? 0) + 1);
        }
      } else {
        const lib = libs.get(library);
        for (const c of [...Object.values(lib.cells), ...libs.linked(lib).map((l) => l.cell)]) for (const k of cellCategories(c)) counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      return { categories: [...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count })) };
    }),
    "libraries.inferSources": ({ check, why }, client) => {
      const project = needDesign();
      const found: { uuid: string; reference: string; library: string; cell: string }[] = [];
      if (!host.kicadInstalled?.()) return { found };
      const bound = librariesOf(project).bindings;
      for (const doc of Object.values(project.sheets))
        for (const sym of doc.symbols) {
          const lib = doc.libSymbols[sym.libId];
          if (bound[sym.uuid] || !lib || lib.power !== "none" || !/^[\w.+-]+:[^:]+$/.test(sym.libId)) continue;
          const k = host.kicadEntry?.(sym.libId);
          if (!k || !samePinsAs(lib, k.symbol)) continue;
          found.push({ uuid: sym.uuid, reference: sym.annotations[0]?.reference ?? sym.fields["Reference"] ?? "?", library: KICAD_LIBRARY, cell: sym.libId });
        }
      if (check || !found.length) return { found };
      const r = host.dispatch(found.map((f) => ({ type: "libraries.bind", args: { uuid: f.uuid, binding: { library: KICAD_LIBRARY, cell: f.cell, parameters: {}, why: `Inferred: ${f.reference}'s symbol ${f.cell} is the one in KiCad's libraries (same pins)` } } })), why ?? "bound parts to the KiCad library they came from (inferred)", client);
      return { found, seq: r.seq };
    },
    "libraries.cells": withKicad((p) => p.library === KICAD_LIBRARY, ({ library, kind, text, symbols, category }: Methods["libraries.cells"]["params"]) => {
      if (library === KICAD_LIBRARY) {
        const words = (text ?? "").toLowerCase().split(/\s+/).filter(Boolean);
        const hits = (host.kicadInstalled?.()?.hits ?? [])
          .filter((h) => !category || h.libId.startsWith(`${category}:`))
          .filter((h) => !kind || kicadKind(h) === kind)
          .filter((h) => words.every((w) => `${h.libId} ${h.description} ${h.keywords}`.toLowerCase().includes(w)))
          .slice(0, category ? 2000 : 300);
        // Symbols only for a category or a search (reading every KiCad symbol would be slow).
        const draw = symbols && (category || words.length) && hits.length <= 600;
        return {
          cells: hits.map((h) => {
            const sym = draw ? host.kicadEntry?.(h.libId)?.symbol : undefined;
            return { library, name: h.libId, kind: kicadKind(h), description: h.description, pins: h.pins ?? 0, packages: {}, verification: "unverified", category: h.libId.slice(0, h.libId.indexOf(":")), ...(sym ? { symbol: sym } : {}) };
          }),
        };
      }
      const lib = libs.get(library);
      const words = (text ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const cells = [...Object.values(lib.cells).map((cell) => ({ library, cell })), ...libs.linked(lib)]
        // Testbench cells are never offered as parts (Q0023, b17): they show under their part's Benches.
        .filter(({ cell: c }) => !isTestbench(c))
        .filter(({ cell: c }) => !kind || c.kind === kind)
        .filter(({ cell: c }) => !category || cellCategories(c).includes(category))
        .filter(({ cell: c }) => words.every((w) => `${c.name} ${c.description} ${c.keywords.join(" ")} ${categoryWords(c)} ${c.sourcing?.mpn ?? ""}`.toLowerCase().includes(w)));
      return { cells: cells.map(({ library, cell: c }) => ({ ...cellSummary(library, c, tagCounts(c, library === KICAD_LIBRARY ? [] : libs.get(library).tagFields)), ...(symbols ? { symbol: c.symbol } : {}) })) };
    }),
    "libraries.cell": ({ library, cell }) => {
      if (library === KICAD_LIBRARY) {
        const k = host.kicadEntry?.(cell);
        if (!k) throw new Error(`No symbol ${cell} in KiCad's libraries`);
        const c = kicadCell(cell, k.symbol);
        return { cell: c, ...libs.viewsOf(library, c) };
      }
      const at = libs.find(library, cell);
      if (!at) throw new Error(noCell(libs, library, cell));
      return { cell: at.cell, ...libs.viewsOf(at.lib.name, at.cell), ...(at.lib.name !== library ? { library: at.lib.name } : {}) };
    },
    "libraries.link": ({ library, from, cell, remove }) => wrote(library, { text: libs.link(library, from, cell, remove) }),
    "libraries.output": ({ library, cell, inputs }) => {
      const c = library === KICAD_LIBRARY ? undefined : libs.find(library, cell)?.cell;
      if (!c) throw new Error(noCell(libs, library, cell));
      // A generic switch, controlled source or battery: its views for these inputs (D0511).
      return onDisk(libs.kbRoot(), cellOutput(library === GENERIC_LIBRARY ? parametricCell(c, inputs ?? {}) : c, inputs ?? {}, `libraries/${libs.find(library, cell)!.lib.name}`));
    },
    "libraries.find": withKicad((p) => !!p.text?.trim(), ({ stack, ...q }: Methods["libraries.find"]["params"], here) => {
      const s = stack ? withInstalled(stack, !!host.kicadInstalled?.()) : stackOf(here.stack);
      const own = findParts(libs.all(), s, q);
      // KiCad's symbols by name and words too (G38, D0409): "USB_C_Receptacle_USB2.0" is found.
      const kicad = kicadMatches(host, s, q);
      const matches = [...own, ...kicad].sort((a, b) => a.rank - b.rank);
      return { matches: q.limit ? matches.slice(0, q.limit) : matches, stack: s };
    }),
    "libraries.stack": () => {
      const d = design();
      return { stack: stackOf(d.stack), bindings: d.bindings };
    },
    "libraries.place": (p, client) => {
      const project = needDesign();
      const kicad = p.library === KICAD_LIBRARY ? host.kicadEntry?.(p.cell) : undefined;
      if (p.library === KICAD_LIBRARY && !kicad) throw new Error(`No symbol ${p.cell} in KiCad's libraries`);
      const lib: Pick<Library, "name"> & { cells: Record<string, LibraryCell> } = kicad ? { name: KICAD_LIBRARY, cells: { [p.cell]: kicadCell(p.cell, kicad.symbol) } } : cellFor(libs, project, p.library, p.cell).lib;
      const cell = lib.cells[p.cell];
      if (!cell) throw new Error(noCell(libs, p.library, p.cell));
      if (cell.proposal) throw new Error(`${p.cell} is a proposal by ${cell.proposal.by}: keep it in the library view first (only a person can, D0386)`);
      if (isTestbench(cell)) throw new Error(`${p.cell} is a testbench (it tests ${testbenchTests(cell).join(", ") || "what fits its slot"}), not a part: it can't be placed (Q0045). Open it to run it`);
      // A mechanical cell (a Niulang part, Niulang D0216) has no schematic symbol: an empty "M?" would land on the sheet.
      if (cell.views.model3d && !cell.symbol.pins.length && !cell.symbol.graphics.length) throw new Error(`${p.cell} is a mechanical part with no schematic symbol: Niulang places it in an assembly (niulang_library_place)`);
      const entry = stackOf(librariesOf(project).stack).find((e) => e.library === lib.name);
      if (client.actor.kind === "agent" && (!entry || entry.policy === "never")) throw new Error(`This design's library stack ${entry ? "says never to use" : "doesn't include"} ${p.library}; agents only place parts from its libraries`);
      // A generated symbol view (D0369): the n-port from its port layout (or pin count), a connector for its
      // pin count, through their generators (cached), and the binding says which generator made it.
      // The generic switch, controlled source and battery are drawn for their inputs, a source's value follows its waveform (D0511).
      const gen = cell.kind === "nport" ? nportGenerated(p.parameters, p.pins) : p.pins !== undefined && cell.views.symbol?.generator && cellPinCount(cell) !== p.pins ? generatedVariant(cell, p.pins) : p.library === GENERIC_LIBRARY ? parametricGenerated(cell, p.parameters) : undefined;
      const base = gen?.output ?? (p.library === GENERIC_LIBRARY ? parametricCell(cell, p.parameters) : cell);
      // The drawing: as asked, else the design's style, else the person's (batch 14 item 19, D0331).
      const style = p.style ?? styleFor(base, librariesOf(project).style, host.personStyle?.(client.actor));
      const placed = placeCell(lib, base, { ...(p.package ? { package: p.package } : {}), ...(p.parameters ? { parameters: p.parameters } : {}), ...(p.pins !== undefined ? { pins: p.pins } : {}), ...(p.footprint ? { footprint: p.footprint } : {}), style }, genericVariant);
      const sheet = p.sheet ?? project.rootFile;
      const r = host.dispatch([{
        type: "libraries.place",
        args: {
          sheet, libSymbol: placed.symbol, kicad: kicad?.kicad ?? libSymbolKicad(placed.symbol), at: p.at, ...(p.rotation !== undefined ? { rotation: p.rotation } : {}),
          ...(p.reference ? { reference: p.reference } : {}), fields: placed.fields, ...(isOffBoard(cell) ? { onBoard: false } : {}),
          binding: { ...placed.binding, ...(gen ? { generated: { view: "symbol", generator: gen.provenance.generator, version: gen.provenance.version, inputs: gen.provenance.inputs } } : {}), ...(p.why ? { why: p.why } : {}) },
          ...(placed.footprint ? { footprint: placed.footprint } : {}),
        },
      }, ...(p.wires ?? []).map((w) => ({ type: "wire.add" as const, args: { sheet, a: w.a, b: w.b } }))], p.why, client);
      const uuid = r.created[0];
      const reference = uuid ? Object.values(host.project()!.sheets).flatMap((d) => d.symbols).find((s) => s.uuid === uuid)?.fields["Reference"] : undefined;
      // Off-board (Q0023, b6): kept off the layout; what it plugs into, and the board-side mate to place beside it.
      const offBoard = isOffBoard(cell) ? { ...(cell.plugsInto ? { plugsInto: cell.plugsInto.connector, ...(cell.plugsInto.mate ? { mate: cell.plugsInto.mate } : {}) } : {}) } : undefined;
      return { ...(uuid ? { uuid } : {}), ...(reference ? { reference } : {}), library: p.library, cell: p.cell, fallback: entry?.policy === "fallback", seq: r.seq, ...(offBoard ? { offBoard } : {}), ...padsUsed(placed) };
    },
    "libraries.create": ({ name, title, description }) => wrote(name, libs.create(name, title, description)),
    "libraries.putCell": ({ library, cell }, client) => wrote(library, { cell: libs.putCell(library, cell, client.actor, host.now()) }),
    "libraries.decide": ({ library, cell, keep, note }, client) => wrote(library, libs.decide(library, cell, keep, client.actor, host.now(), note)),
    "libraries.addPart": (p, client) => wrote(p.library, addPart(host, p, client.actor)),
    "libraries.reconfigure": (p, client) => reconfigure(host, p, client),
    "libraries.saveSymbol": (p, client) => wrote(p.library, saveSymbol(host, p, client.actor)),
    "libraries.updateParts": (p, client) => updateParts(host, p, client),
    "libraries.editCell": (p, client) => {
      const r = editCell(host, p, client.actor);
      return r.saved ? wrote(p.library, r) : r;
    },
    "libraries.versions": ({ cell }) => {
      const r = versionsInDesign(libs, host.project());
      return cell === undefined ? r : { parts: r.parts.filter((x) => x.cell === cell) };
    },
    "libraries.view": (p) => libraryView(host, p.library, p.cell, p.inputs ?? {}),
  };
}

/** Whose pads a placed part got, for a cell that has the maker's (D0556). */
export function padsUsed(placed: Pick<CellPlacement, "fields" | "footprint" | "footprintWhy" | "footprintNotes">): { pads?: PadsUsed } {
  if (placed.footprintWhy) return { pads: { by: "kicad", why: placed.footprintWhy } };
  if (!placed.footprint) return {};
  const maker = isPartFootprint(placed.fields["Footprint"]), stand = standNote(placed.footprint), notes = [...(placed.footprintNotes ?? []), ...(stand ? [stand] : [])];
  return { pads: { by: maker ? "maker" : "kicad", page: placed.footprint.from.page, ...(maker ? (notes.length ? { notes } : {}) : { why: "KiCad's were asked for" }) } };
}

/** A package's maker's pads as the library view shows them, against KiCad's own footprint (D0556); undefined when the cell has none. */
function makerPads(c: LibraryCell, pkg: string | undefined): { pads: NonNullable<CellOutput["pads"]>; footprint?: CellOutput["footprint"] } | undefined {
  const r = makerFootprint("", c, pkg);
  if (!r.asked) return undefined;
  if (r.why !== undefined) return { pads: { by: "kicad", why: r.why } };
  const { footprint: f } = r, stand = standNote(f), notes = [...r.notes, ...(stand ? [stand] : [])], fp = parseFootprint(writeFootprint(f)), kicad = f.from.kicad, text = kicad ? footprintText(kicad) : undefined;
  if (!fp) return { pads: { by: "kicad", why: "the maker's footprint didn't read back" } };
  const pads = (x: Footprint): ComparePad[] => x.pads.filter((p) => p.copper).map((p) => ({ number: p.number, x: p.x, y: p.y, w: p.w, h: p.h, angle: p.angle }));
  const theirs = text ? parseFootprint(text) : undefined;
  const side = theirs && compareFootprints(pads(fp), pads(theirs), { source: "kicad", name: kicad! }, 0.01);
  return {
    pads: { by: "maker", page: f.from.page, ...(notes.length ? { notes } : {}), ...(side ? { kicad: { libId: kicad!, differ: side.differences.length ? side.differences.map((d) => d.message).join("; ") : "the same pads" } } : {}) },
    footprint: { source: "generated", generator: "qixi.maker-pads", version: 1, cached: false, inputsHash: f.name.slice(-8), name: f.name, footprint: fp, ...(kicad ? { libId: kicad } : {}), checks: notes.map((message) => ({ level: "warning", ok: false, message })) },
  };
}

/** Its stored 3D file's place as it is on the disk: a library names it without the ending of the cell's folder (Qixi Q0578). */
function onDisk(kb: string | undefined, out: CellOutput): CellOutput {
  const m = out.model3d, [, library, ...rest] = m?.source === "stored" ? m.file.split("/") : [];
  if (!kb || m?.source !== "stored" || !library || !rest.length) return out;
  const lib = join(kb, "libraries", library);
  return { ...out, model3d: { ...m, file: `libraries/${library}/${relative(lib, libraryFilePath(lib, rest.join("/"))).replaceAll("\\", "/")}` } };
}

/**
 * A cell's output for inputs (Zhinü D0376): the point, and the footprint stored or generated for its package
 * (through the IPC generator and the disk cache, D0369; drawn from the same KiCad text export writes, so the
 * preview is what would be baked), the symbol's source.
 */
export function cellOutput(c: LibraryCell, given: Record<string, string>, folder?: string): CellOutput {
  const point = cellPoint(c, given);
  const pkg = point.inputs[PACKAGE_PARAM];
  const src = footprintSource(c, pkg);
  const maker = makerPads(c, pkg);
  let footprint: CellOutput["footprint"] = maker?.footprint ?? (src.source === "stored" ? { source: "stored", libId: src.stored! } : { source: "none" });
  const input = !maker?.footprint && src.source === "generated" ? footprintLandInput(c, pkg) : undefined;
  if (input) {
    try {
      const gen = runGenerator(IPC_FOOTPRINT_GENERATOR, input, { cache: generatorCache() });
      const fp = parseFootprint(writeFootprint(gen.output));
      if (!fp) throw new Error("the generated footprint didn't read back");
      footprint = {
        source: "generated", generator: gen.provenance.generator, version: gen.provenance.version, cached: gen.provenance.cached, inputsHash: gen.provenance.inputs, name: gen.output.name, footprint: fp,
        ...(src.stored ? { libId: src.stored } : {}), checks: gen.output.checks.map((x) => ({ level: x.level, ok: x.ok, message: x.message })),
      };
    } catch (e) {
      footprint = { source: "error", generator: src.generator ?? "", error: (e as Error).message, ...(src.stored ? { libId: src.stored } : {}) };
    }
  }
  const sym = symbolSource(c);
  // A generated 3D model (the standard hardware's fasteners, D0377; connector housings, Niulang D0230): the recipe Niulang builds and previews.
  // Machine parts (Niulang 0244) aren't kept on disk: any number is an input there and a gear's outline is tens of kB, made in a few ms.
  let model3d: CellOutput["model3d"];
  const hw = point.check.ok ? hardwareModel(c, point.inputs) : undefined;
  if (hw) {
    try {
      const g = runGenerator(hw.generator as BuiltinGenerator<unknown, SolidRecipe>, hw.inputs, { cache: hw.generator.id === MACHINE_PART_GENERATOR_ID ? new MemoryGeneratorCache(1) : generatorCache() });
      model3d = { source: "generated", generator: g.provenance.generator, version: g.provenance.version, cached: g.provenance.cached, inputsHash: g.provenance.inputs, recipe: g.output };
    } catch (e) {
      model3d = { source: "error", generator: hw.generator.id, error: (e as Error).message };
    }
  }
  // A stored STEP (library format v4, Niulang D0216): the model itself, or a feature tree's preview at its defaults.
  const st = c.views.model3d?.stored;
  // Inside its library folder only (review 9): no absolute path, no "..".
  if (!model3d && st && folder && !/^[\\/]|^[A-Za-z]:|(^|[\\/])\.\.([\\/]|$)/.test(st.file)) {
    const g = c.views.model3d?.generator;
    model3d = { source: "stored", file: `${folder}/${st.file}`, preview: !!g, ...(st.inputs ? { at: st.inputs } : {}), ...(g ? { generator: `${g.id} v${g.version}` } : {}), revision: c.revision };
  }
  return {
    ...(model3d ? { model3d } : {}), inputs: point.inputs, check: point.check, ...(point.row ? { row: point.row } : {}), ...(point.mpn ? { mpn: point.mpn } : {}), ...(point.data ? { data: point.data } : {}), footprint, ...(maker ? { pads: maker.pads } : {}), symbol: { source: sym.source === "generated" ? "generated" : "stored", ...(sym.generator ? { generator: sym.generator } : {}) } };
}

/**
 * What happens to an off-board part's footprint (Zhinü D0515, amends D0514 and Qixi Q0023's off-board point; Ben,
 * 2026-12-12: "since it already went through the work to make the board layout and header, maybe can save it as
 * another bought part cell"). Never deleted:
 * (a) the named mate already has the same footprint: the part's copy is a duplicate, moved to the Qixi trash (restorable);
 * (b) else it becomes its own bought-part library cell, named for the footprint, a plain connector symbol, MPN and
 *     sourcing blank, a **proposal** (unverified, shown as one in the Library view until a person keeps it); the part's
 *     mate points at it (when no mate was given);
 * (c) a footprint that doesn't look like a connector (a part with PCB pins): refused with the person's choice (keep it
 *     on the board, make it its own cell: `offBoardFootprint: "cell"`, or trash it: `"trash"`), nothing changed.
 */
export interface OffBoardFootprint {
  /** What became of the footprint. */
  outcome: "none" | "duplicate" | "cell" | "trash";
  /** In words, for the answer and the revision note. */
  note: string;
  /** (b): the new cell, to save (a proposal). */
  cell?: LibraryCell;
  /** The mate the part should point at (b, or an existing cell with the same footprint). */
  mate?: { library: string; cell: string };
  /** The view file to move to the trash before saving (a, or the person's "trash"), relative to the knowledge base. */
  trash?: string;
}

/** A KiCad footprint id that reads as a connector (header, socket, terminal, JST, Molex…), FITTED from KiCad 9's library names. */
const CONNECTOR_FP = /(^|[:_ -])(connector|conn|pinheader|pinsocket|header|socket|terminal|terminalblock|jst|molex|te|wago|phoenix|usb|barrel|jack|plug|receptacle|idc|ffc|fpc|dsub|rj\d*)([:_ -]|$)/i;
export const looksLikeConnector = (ids: readonly string[]) => ids.length > 0 && ids.every((id) => /^connector/i.test(id) || CONNECTOR_FP.test(id));

/** Contacts of a footprint from its KiCad name (`1x02` → 2, `2x05` → 10); else the symbol's pin count. */
function contactsOf(id: string, fallback: number): number {
  const m = /(\d+)x(\d+)/i.exec(id.split(":").pop() ?? "");
  const n = m ? Number(m[1]) * Number(m[2]) : fallback;
  return Math.max(1, Math.min(n || 2, 200));
}

const fpKey = (c: Pick<LibraryCell, "views">) => JSON.stringify({ ids: [...new Set(Object.values(cellPackages(c)).map((v) => v.footprint))].sort(), gen: c.views.footprint?.generator ?? null });

export function offBoardFootprint(
  host: Pick<PartLibraryHost, "libraries" | "now" | "kicadEntry">,
  library: string,
  part: LibraryCell,
  mate: { library: string; cell: string } | undefined,
  choice: "cell" | "trash" | undefined,
  actor: Actor,
  onDisk: boolean,
): OffBoardFootprint {
  const fp = part.views.footprint;
  if (!fp) return { outcome: "none", note: "" };
  const ids = [...new Set(Object.values(cellPackages(part)).map((v) => v.footprint))];
  const shown = ids.length ? ids.join(", ") : "its generated footprint";
  const libs = host.libraries, kb = libs.kbRoot();
  const trash = onDisk && kb ? `${libraryCellRel(kb, library, cellFolder(part.name))}/views/layout/footprint.json` : undefined;
  const cellOf = (l: string, n: string) => {
    try {
      return libs.get(l).cells[n];
    } catch {
      return undefined;
    }
  };
  // (a) The mate already has it: a duplicate.
  if (mate) {
    const m = mate.library === KICAD_LIBRARY ? undefined : cellOf(mate.library, mate.cell);
    const kicadFp = mate.library === KICAD_LIBRARY ? host.kicadEntry?.(mate.cell)?.symbol.fields["Footprint"] : undefined;
    const same = m ? fpKey(m) === fpKey(part) : !!kicadFp && ids.length === 1 && ids[0] === kicadFp;
    if (same) return { outcome: "duplicate", note: `footprint ${shown} is the same as the mate ${mate.library}:${mate.cell}'s: ${onDisk ? "the part's copy went to the Qixi trash (Restore brings it back)" : "not kept twice"}`, ...(trash ? { trash } : {}) };
  }
  // The choice is the person's (D0515); an agent can still pass it. Not refused (it is bounded: a restorable trash copy,
  // or a proposal only a person can keep), but said in the answer and the revision note (batch 35 review E #5).
  const byAgent = choice && actor.kind !== "human" ? ` (chosen by the agent ${actorLabel(actor)}, offBoardFootprint "${choice}", not by a person)` : "";
  if (choice === "trash")
    return {
      outcome: "trash",
      // Nothing on disk (add_library_cell off_board): nothing went to the trash, so the note doesn't say it did.
      note: `${onDisk ? `footprint ${shown} moved to the Qixi trash as asked (Restore brings it back)` : `footprint ${shown} not kept, as asked (nothing was saved yet, so nothing went to the Qixi trash)`}${byAgent}`,
      ...(trash ? { trash } : {}),
    };
  // (c) Not a connector: the tool doesn't guess.
  if (choice !== "cell" && !looksLikeConnector(ids))
    throw new Error(
      `${part.name}'s footprint (${shown}) doesn't look like a connector, so going off-board can't tell what to do with it, and nothing was changed. ` +
        `The person chooses: keep it on the board (leave board on), make the footprint its own bought-part cell (offBoardFootprint "cell"; edit_library_cell / add_library_cell off_board_footprint "cell"), ` +
        `or move it to the Qixi trash, restorable (offBoardFootprint "trash"). Nothing is deleted either way.`,
    );
  // (b) Its own cell: named for the footprint; one that already holds the same footprint is used, not made again.
  const base = cellNameFrom((ids[0] ?? `${part.name}-footprint`).split(":").pop()!) || `${part.name}-footprint`;
  const lib = libs.get(library);
  let name = base;
  for (let i = 2; lib.cells[name] || name === part.name; i++) {
    const c = lib.cells[name];
    if (c && c.name !== part.name && fpKey(c) === fpKey(part))
      return { outcome: "duplicate", note: `footprint ${shown} is already the cell ${library}:${c.name}'s: ${onDisk ? "the part's copy went to the Qixi trash (Restore brings it back)" : "not kept twice"}; the part's mate is that cell`, mate: { library, cell: c.name }, ...(trash ? { trash } : {}) };
    name = `${base}-${i}`;
  }
  // Kept as a cell only because of the choice (not a connector): who chose it is said.
  const chosen = choice === "cell" && !looksLikeConnector(ids) ? byAgent : "";
  const n = contactsOf(ids[0] ?? "", cellPinCount(part));
  const sym = connectorCell(n).symbol;
  const firstPkg = Object.keys(fp.byPackage ?? {})[0];
  const now = host.now();
  const words = part.plugsInto?.connector;
  const built = cellFromSources({
    name, kind: "connector",
    description: `Board-side footprint kept from ${library}:${part.name} when it went off the board (D0515)${words ? `: ${words}` : ""}. A plain ${n}-pin connector symbol; no MPN yet.`,
    keywords: ["connector", "board-side", "mate"],
    symbol: { ...sym, libId: `${library}:${name}`, fields: { ...sym.fields, Value: name, Reference: "J" } },
    kicadLib: library,
    ...(ids[0] ? { footprint: ids[0] } : {}),
    ...(firstPkg ? { package: firstPkg } : {}),
    provenance: { origin: originOf(actor), createdBy: actor, createdAt: now, why: `kept the footprint ${shown} of ${library}:${part.name} going off-board, instead of deleting it (D0515)`, verification: { level: "unverified", stale: false, history: [] } },
  });
  // The footprint view as the part had it (every package, its generator), without the part's pin map (the symbol is new).
  const byPackage = Object.fromEntries(Object.entries(fp.byPackage ?? {}).map(([k, v]) => [k, { footprint: v.footprint }]));
  const cell = LibraryCell.parse({
    ...built,
    views: { ...built.views, footprint: { ...fp, byPackage } },
    parameters: { ...built.parameters, ...(part.parameters[PACKAGE_PARAM] ? { [PACKAGE_PARAM]: part.parameters[PACKAGE_PARAM] } : {}) },
    proposal: { status: "proposed", by: actorLabel(actor), at: now, via: "off-board footprint (D0515)", checks: [{ ok: looksLikeConnector(ids), message: looksLikeConnector(ids) ? `footprint ${shown} reads as a connector` : `footprint ${shown} doesn't read as a connector: kept as its own cell because ${actor.kind === "human" ? "the person" : `the agent ${actorLabel(actor)}`} said so` }, { ok: false, message: "no MPN or sourcing yet: fill them in before it is bought" }], why: `${library}:${part.name} went off the board; its footprint is kept here instead of deleted` },
  });
  return { outcome: "cell", note: `footprint ${shown} kept as its own cell ${library}:${name} (a proposal: Keep or Drop in the Library view; no MPN yet)${chosen}`, cell, ...(mate ? {} : { mate: { library, cell: name } }) };
}

/**
 * Change an existing library cell in place (Zhinü D0514, batch 34 k3; from p1 of batch 33: "no tool sets `board: off`
 * on an existing cell", and add_library_cell's `replace: true` rebuilds the whole cell, dropping its family rows, model
 * binding, keywords and sourcing). Only `board` and `plugsInto` (with its `mate`) are taken; everything else of the
 * cell is kept as saved. Going off the board takes the footprint and the package parameter off the part (Qixi Q0023:
 * an off-board part has none; its board-side mate is its own part), as addPart does, never deleting it (D0515,
 * offBoardFootprint), and says what became of it in the revision note. Saved through putCell: the next revision, an agent's edit unverified (D0016), a proposal kept a proposal.
 */
export function editCell(host: Pick<PartLibraryHost, "libraries" | "now" | "kicadEntry">, p: LibraryCellEdit, actor: Actor): { cell: LibraryCell; saved: boolean; changed: string[]; removed: string[]; footprint?: LibraryFootprintOutcome } {
  const libs = host.libraries;
  if (p.library === GENERIC_LIBRARY || p.library === STANDARD_HARDWARE_LIBRARY || p.library === KICAD_LIBRARY) throw new Error(`${p.library} is built in and can't be changed; edit a cell of a library of your own`);
  const prev = libs.get(p.library).cells[p.cell];
  if (!prev) throw new Error(noCell(host.libraries, p.library, p.cell));
  if (p.board === undefined && p.plugsInto === undefined && p.categories === undefined) throw new Error("Say what to change: board (on / off), plugsInto (or null to remove it) or categories");
  if (isTestbench(prev)) throw new Error(`${p.cell} is a testbench (it tests ${testbenchTests(prev).join(", ") || "what fits its slot"}), not a part: it is never on a board`);
  const next: LibraryCell = structuredClone(prev);
  const changed: string[] = [];
  const removed: string[] = [];
  if (p.board !== undefined && (prev.board ?? "on") !== p.board) {
    if (p.board === "off") next.board = "off";
    else delete next.board;
    changed.push(`board ${p.board}`);
  }
  if (p.categories !== undefined) {
    const cats = [...new Set(p.categories)], unknown = cats.filter((c) => !Object.hasOwn(CATEGORIES, c));
    if (unknown.length) throw new Error(`No category ${unknown.join(", ")}. The list: ${Object.keys(CATEGORIES).join(", ")}`);
    if (JSON.stringify(cats) !== JSON.stringify(prev.categories ?? [])) {
      if (cats.length) next.categories = cats;
      else delete next.categories;
      changed.push(`categories ${cats.join(", ") || "none"}`);
    }
  }
  if (p.plugsInto === null) {
    if (next.plugsInto) (delete next.plugsInto, changed.push("plugsInto removed"));
  } else if (p.plugsInto !== undefined) {
    const mate = p.plugsInto.mate;
    if (mate && mate.library === p.library && mate.cell === p.cell) throw new Error(`${p.cell} can't be its own board-side mate`);
    if (mate && mate.library !== KICAD_LIBRARY) {
      const m = (() => {
        try {
          return libs.get(mate.library).cells[mate.cell];
        } catch {
          return undefined;
        }
      })();
      if (!m) throw new Error(`The mate ${mate.library}:${mate.cell} isn't a cell (make it first, e.g. add_library_cell)`);
    }
    const plugsInto = { connector: p.plugsInto.connector.trim(), ...(mate ? { mate: { library: mate.library, cell: mate.cell } } : {}) };
    if (!plugsInto.connector) throw new Error("plugsInto.connector: say what the lead ends in, in words (\"JST PH 2-pin header\")");
    if (JSON.stringify(prev.plugsInto ?? null) !== JSON.stringify(plugsInto)) (next.plugsInto = plugsInto, changed.push(`plugs into ${plugsInto.connector}${mate ? ` (mate ${mate.library}:${mate.cell})` : ""}`));
  }
  if (next.plugsInto && !isOffBoard(next)) throw new Error(`${p.cell} is on the board: plugsInto is only for an off-board part (give board: "off" too)`);
  // Off the board (Q0023): no footprint and no package choice on the part. The footprint is never deleted (D0515): a
  // duplicate of the mate's goes to the Qixi trash, else it becomes its own bought-part cell (a proposal), and a
  // footprint that isn't a connector's is refused with the person's choice (offBoardFootprint) before anything changes.
  let fp: OffBoardFootprint | undefined;
  if (isOffBoard(next)) {
    const fps = Object.entries(cellPackages(prev)).map(([k, v]) => `${k} → ${v.footprint}`);
    if (next.views.footprint) {
      fp = offBoardFootprint(host, p.library, next, next.plugsInto?.mate, p.offBoardFootprint, actor, true);
      const { footprint: _fp, ...views } = next.views;
      next.views = views;
      removed.push(fps.length ? `footprint (${fps.join(", ")})` : "footprint");
      if (fp.mate && JSON.stringify(next.plugsInto?.mate ?? null) !== JSON.stringify(fp.mate)) {
        next.plugsInto = { connector: next.plugsInto?.connector ?? fp.mate.cell.replace(/_/g, " "), mate: fp.mate };
        changed.push(`mate ${fp.mate.library}:${fp.mate.cell}`);
      }
    }
    if (next.parameters[PACKAGE_PARAM]) {
      next.parameters = Object.fromEntries(Object.entries(next.parameters).filter(([k]) => k !== PACKAGE_PARAM));
      removed.push(`the ${PACKAGE_PARAM} parameter`);
    }
  }
  const footprint = fp && fp.outcome !== "none" ? { outcome: fp.outcome, note: fp.note, ...(fp.cell ? { cell: fp.cell.name } : {}) } : undefined;
  if (!changed.length && !removed.length) return { cell: prev, saved: false, changed, removed };
  const note = [p.why, `edited in place: ${[...changed, ...removed.map((r) => `removed ${r}`)].join("; ")}`, footprint?.note].filter(Boolean).join(" · ");
  const parsed = LibraryCell.safeParse(next);
  if (!parsed.success) throw new Error(`The edited cell isn't valid: ${parsed.error.message}`);
  if (p.check) return { cell: parsed.data, saved: false, changed, removed, ...(footprint ? { footprint } : {}) };
  keepFootprint(host, p.library, prev.name, fp, actor);
  // Kept as given (provenance too, for a person); putCell makes an agent's edit unverified and keeps a proposal.
  const cell = libs.putCell(p.library, { ...parsed.data, why: note }, actor, host.now());
  return { cell, saved: true, changed, removed, ...(footprint ? { footprint } : {}) };
}

/**
 * Before the part is saved without its footprint (D0515): the new cell is saved first (so the mate exists), and a
 * duplicate's view file is copied to the Qixi trash (the save then takes it off the part; a failed save leaves both).
 */
function keepFootprint(host: Pick<PartLibraryHost, "libraries" | "now">, library: string, part: string, fp: OffBoardFootprint | undefined, actor: Actor): void {
  if (!fp) return;
  if (fp.cell) host.libraries.putCell(library, fp.cell, actor, host.now());
  const kb = host.libraries.kbRoot();
  if (!fp.trash || !kb) return;
  if (!existsSync(join(kb, fp.trash))) upgradeLibraryFolder(kb, `libraries/${library}`);
  if (!existsSync(join(kb, fp.trash))) return;
  moveToTrash(kb, [fp.trash], { who: trashWho(actor), at: host.now(), why: `${library}:${part} went off the board: ${fp.note}`, copy: true });
}

/**
 * What the Library view shows for a cell (Zhinü D0514), in words, for an agent: the View column's rows (the cell's view
 * folders, Qixi Q0598), each pane's gist, the proposal, off-board, what the card links to. Reads only.
 */
export function libraryView(host: Pick<PartLibraryHost, "libraries" | "kicadEntry">, library: string, name: string, inputs: Record<string, string>): LibraryViewRead {
  const libs = host.libraries;
  const c = library === KICAD_LIBRARY ? (() => {
    const k = host.kicadEntry?.(name);
    return k ? kicadCell(name, k.symbol) : undefined;
  })() : libs.find(library, name)?.cell;
  if (!c) throw new Error(noCell(host.libraries, library, name));
  let out: CellOutput | undefined;
  try {
    out = library === KICAD_LIBRARY ? undefined : onDisk(libs.kbRoot(), cellOutput(library === GENERIC_LIBRARY ? parametricCell(c, inputs) : c, inputs, `libraries/${libs.find(library, name)!.lib.name}`));
  } catch {
    out = undefined;
  }
  const kb = libs.kbRoot();
  // Q0045: every bench that tests the part (tests:) or that it fits (fits:), wherever it lives, with its results on each.
  const benches = kb && c.id ? testbenchesOf(kb, c.id).map((b) => ({ id: b.id, path: b.path, test: cellNameOf(b.path) || b.id, ...(b.how ? { how: b.how } : {}), ...(b.fits ? { fits: b.fits } : {}), runs: b.results?.length ?? 0, ...(b.results?.[0] ? { last: b.results[0] } : {}) })) : [];
  const pkgs = Object.entries(cellPackages(c));
  const off = isOffBoard(c);
  const models = [...(c.models ?? []).map((m) => `${m.entry} (${m.form})`), ...(c.model ? ["the part's own model fields"] : [])];
  const inferred = genericSimWords(c);
  const fp = out?.footprint;
  const at = library === KICAD_LIBRARY ? library : libs.find(library, name)!.lib.name;
  const shows: Record<string, () => string> = {
    symbol: () => `${c.symbol.libId}, ${c.symbol.pins.length} pins${out?.symbol.source === "generated" ? ` · generated by ${out.symbol.generator ?? "its generator"}` : " · stored"}`,
    layout: () => `${pkgs.map(([k, v]) => `${k} → ${v.footprint}`).join(", ") || "no footprint"}${fp?.source === "generated" ? ` · shown: generated by ${fp.generator} v${fp.version}` : fp?.source === "error" ? ` · its generator failed: ${fp.error}` : ""}`,
    models: () => models.join(", ") || "no model entry",
    datasheet: () => (c.datasheetFile ? `${c.datasheetFile.path} (sha256 ${c.datasheetFile.sha256.slice(0, 12)}…)${c.datasheetFile.url ? `, the maker's copy ${c.datasheetFile.url}` : ""}` : c.datasheet ?? "its records (datasheet_get)"),
    "3d": () => (out?.model3d?.source === "stored" ? `stored ${out.model3d.file}${out.model3d.preview ? " (a feature tree's preview)" : ""}` : out?.model3d?.source === "generated" ? `generated by ${out.model3d.generator} v${out.model3d.version}` : out?.model3d?.source === "error" ? `its generator failed: ${out.model3d.error}` : "its files only"),
  };
  const rows: LibraryViewRow[] = libs.viewsOf(at, c).views.map((v) => ({ id: v, label: viewWord(v), has: true, shows: shows[v]?.() ?? `its files, in views/${v}/` }));
  // The part's Knowledge wiki (Qixi Q0043, batch 38 b6): what people learned using it (experience), its notes.
  const dir = kb ? join(kb, libraryCellRel(kb, at, cellFolder(c.name)), "knowledge") : undefined;
  let nodes: { kind: string }[] = [];
  try {
    nodes = dir && existsSync(dir) ? readKnowledgeDir(dir).nodes.filter((n) => n.kind !== "knowledge" && n.kind !== "conflict") : [];
  } catch {
    // a folder that won't read counts as none
  }
  const exp = nodes.filter((n) => n.kind === "experience").length, wiki = `its wiki (knowledge.wiki, cell lib:${at}/${c.name})`;
  const knowledge = nodes.length ? `${nodes.length} record${nodes.length === 1 ? "" : "s"}${exp ? `, ${exp} from experience` : ""}: ${wiki}` : `nothing recorded yet: ${wiki} opens empty; experience with the part goes there`;
  const sourcing = [c.sourcing?.manufacturer, c.sourcing?.mpn && `MPN ${c.sourcing.mpn}`, c.sourcing?.lcsc && `LCSC ${c.sourcing.lcsc}`].filter(Boolean).join(" · ") || "none";
  return {
    library, name: c.name, ...(c.id ? { id: c.id } : {}), kind: c.kind, description: c.description, revision: c.revision, verification: c.provenance.verification.level,
    ...(c.proposal ? { proposal: { by: c.proposal.by, checks: c.proposal.checks.map((x) => ({ ok: x.ok, message: x.message })) } } : {}),
    ...(off ? { offBoard: { ...(c.plugsInto ? { plugsInto: c.plugsInto.connector, ...(c.plugsInto.mate ? { mate: c.plugsInto.mate } : {}) } : {}) } } : {}),
    ...(testbenchTests(c)[0] ? { testbenchFor: testbenchTests(c)[0] } : {}),
    listed: !isTestbench(c),
    views: rows, knowledge, sourcing, ...(inferred ? { simulation: inferred } : {}), benches,
  };
}
