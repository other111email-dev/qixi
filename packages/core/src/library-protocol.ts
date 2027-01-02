/**
 * Session methods for part libraries (D0206, D0207), merged into protocol.ts
 * `Methods`. Additive in zhinu/v3. Reading goes through these methods; changes
 * to the design (its stack, a part's binding) are engine commands run with
 * `dispatch` (`libraries.setStack`, `libraries.bind`, `libraries.unbind`), so
 * they're on the undo stack and in the history like any edit (D0004).
 *
 * Names: `libraries.*` are Zhinü's part libraries (folders of cells);
 * `library.*` (protocol.ts) are KiCad's symbol libraries, which stay readable
 * as sources for building parts (D0206 rule 2).
 */
import type { FootprintChoice, CellDatasheetFile, CellPackage, CellSourcing, DomainSummary, LibraryCell, LibraryPolicy, PartBinding, PartKind, PartMatch, PartQuery, StackEntry } from "./library.ts";
import type { LibSymbol, Rotation } from "./model.ts";
import type { Actor } from "./provenance.ts";
import type { SymbolEditCheck } from "./symbol-edit.ts";
import type { DomainCheck } from "./cell-domain.ts";
import type { SolidRecipe } from "./fasteners.ts";
import type { CellTableRow } from "./library.ts";
import type { Footprint } from "./footprints.ts";
import type { PointDatum } from "./cell-family.ts";
import type { LibraryTagField } from "./library.ts";

export interface LibraryInfo {
  name: string;
  title: string;
  description: string;
  /** Shipped with Zhinü (read-only). */
  builtin: boolean;
  cells: number;
  /** Where it is: "builtin", or the folder relative to the workspace (`libraries/<name>`). */
  location: string;
  /** Its policy in the open design's stack; absent = not in the stack. */
  policy?: LibraryPolicy;
  /** A folder that couldn't be read (the message). */
  error?: string;
  /** The fields of its part numbers it offers as tags (Qixi Q0580; additive). */
  tagFields?: LibraryTagField[];
  /** Cells left out because this Qixi doesn't know their kind: name → why (additive). */
  leftOut?: Record<string, string>;
  /**
   * Has 3D parts (additive): the standard hardware (Zhinü D0377), or a workspace library with a cell that has a 3D
   * view (Niulang D0216). Niulang's library view shows only these; Zhinü's leaves out the built-in one and shows a
   * workspace one (its 3D cells with a 3D view and no symbol).
   */
  mechanical?: boolean;
}

export interface CellSummary {
  library: string;
  name: string;
  kind: PartKind;
  description: string;
  pins: number;
  packages: Record<string, CellPackage>;
  defaultPackage?: string;
  mpn?: string;
  lcsc?: string;
  verification: string;
  /** Proposed by an agent, not kept yet (v3, D0386): shown marked, not offered for placing. */
  proposed?: boolean;
  /** Off the board (library format v9, Qixi Q0023): no footprint; placed with Exclude from board. */
  offBoard?: boolean;
  /** Its symbol, when asked for (`libraries.cells` with `symbols: true`): the library view's cell icons (D0216). */
  symbol?: LibraryCell["symbol"];
  /** Its library's tags, each with how many of its part numbers have it (Qixi Q0580). */
  tags?: Record<string, number>;
  /** Its category when the library has its own (KiCad's library: the KiCad library name, D0335). */
  category?: string;
  /** Where it stands in the library (Q0580, categories.ts `cellCategories`): its kind, its categories and the wider ones. KiCad's cells have none. */
  categories?: string[];
  /** Library format v2 (D0368; additive in zhinu/v3): a family or a spec, its revision, its domain. */
  role?: "family" | "spec";
  revision?: number;
  domain?: DomainSummary;
}

/** One part of the shared parts library, against what is in the knowledge base (Qixi Q0057, batch 43 l2). */
export interface SharedPartChange {
  name: string;
  /**
   * `new`: would be added; `changed`: would be replaced (not edited here); `same`: nothing to do, or only to note that it
   * is the library's (`adopt`); `yours`: edited here, so never replaced; `deleted`: deleted here, brought back only when
   * asked for by name; `gone`: no longer in the shared library, stays here; `refused`: failed the checks, never taken.
   */
  change: "new" | "changed" | "same" | "yours" | "deleted" | "gone" | "refused";
  /** `gone`: it is in this library now. */
  movedTo?: string;
  adopt?: boolean;
  description?: string;
  /** `changed`: what in it differs, in words. */
  what?: string[];
  /** `yours`, `refused`: why. */
  why?: string;
  /** What the library's own checks say about it, such as failing ones. */
  notes?: string[];
  /** `changed`: the library's version, the one here, each newer version's line, and what is wrong with the one here (Q0573). */
  version?: number;
  from?: number;
  changes?: SharedVersionNote[];
  mistake?: string;
}
export interface SharedVersionNote { version: number; note?: string }

/** A shared part in the open design: the version it was made with, and the library's (Q0573). */
export interface SharedPartVersions {
  library: string;
  cell: string;
  /** The design's parts from it ("D1"). */
  parts: string[];
  uses: number;
  newest: number;
  /** The version in use is here. Else the design's symbol stays as drawn, and models and 3D come from the library's. */
  kept: boolean;
  /** The known mistake of the version in use, and of the newest. */
  mistake?: string;
  newestMistake?: string;
  changes: SharedVersionNote[];
  /** What differs, in words ("symbol", "simulation model"). */
  what?: string[];
  /** Before and after, when there is a newer one. `footprint`: its name in KiCad's libraries, or the id of the maker's own (D0556). */
  before?: { symbol: LibraryCell["symbol"]; footprint?: string };
  after?: { symbol: LibraryCell["symbol"]; footprint?: string };
}
/** A download that was checked and waits for the person to take it: nothing of it is in the knowledge base yet. */
export interface SharedLibraryOffer {
  commit: string;
  bytes: number;
  at: string;
  parts: SharedPartChange[];
  /** How many parts taking it adds, replaces or adopts. */
  takes: number;
}
/** One library that can be got and updated as a whole (Qixi Q0577). */
export interface PublicLibraryState {
  library: string;
  title: string;
  about: string;
  folder: string;
  installed?: { commit: string; at: string; by: string; parts: number };
  offer?: SharedLibraryOffer;
  /** Looked for, and not in the download: it isn't published yet. */
  missing?: boolean;
}
/** `folder`, `installed` and `offer` are the shared parts'; `libraries` has every one, the shared parts too. One download holds them all. */
export interface SharedLibraryState {
  libraries: PublicLibraryState[];
  /** Where it goes, relative to the knowledge base. */
  folder: string;
  /** Its page, and the one address a download asks. */
  source: { page: string; url: string };
  installed?: { commit: string; at: string; by: string; parts: number };
  offer?: SharedLibraryOffer;
  /** Agents waiting for the person to get the shared parts, or say no. */
  asks: { id: string; by: Actor; why?: string; at: string }[];
  /** Downloading or checking now. */
  busy: boolean;
}

export interface LibraryMethods {
  /** The shared parts library here: where it comes from, what was taken, what waits. No network. */
  "libraries.shared": { params: Record<string, never>; result: SharedLibraryState };
  /**
   * Get or update the shared parts (Qixi Q0057, batch 43 l2; additive in zhinu/v5). A person's call without `take`
   * downloads and checks the library and gives the list (`look`, or `current` when there is nothing to take); with `take`
   * (the listed commit) it writes the listed parts, and those of `bringBack` they had deleted. Parts edited here are
   * never replaced. `library`: which one to take (default the shared parts); a part that moved there from another of them
   * leaves that one, its version kept (Qixi Q0577). An agent's call waits until its person has done both in the Library view, or said no.
   */
  "libraries.getShared": { params: { library?: string; take?: string; bringBack?: string[]; why?: string }; result: { status: "look" | "current" | "taken"; text: string; state: SharedLibraryState } };
  /** Say no: to an agent's request (`ask`), or to the waiting list (dropped from memory). People only. */
  "libraries.declineShared": { params: { ask?: string }; result: SharedLibraryState };
  /**
   * The shared parts of the open design with their versions (Q0573; additive). A newer one is taken for the whole design
   * with `libraries.updateParts`, by a person or their agent (one whose edits wait as proposals asks them); nothing takes it by itself.
   */
  "libraries.versions": { params: { cell?: string }; result: { parts: SharedPartVersions[] } };
  /** Every library this workspace has (the generic one first), with each one's place in the open design's stack. */
  "libraries.list": { params: Record<string, never>; result: { libraries: LibraryInfo[]; stack: StackEntry[] } };
  /** A library's cells, optionally of one kind or matching words; `symbols: true` adds each one's symbol (for drawing them, D0216). */
  "libraries.cells": { params: { library: string; kind?: PartKind; text?: string; symbols?: boolean; category?: string }; result: { cells: CellSummary[] } };
  /**
   * A library's categories with counts (batch 14 item 22, D0335; additive in zhinu/v3): KiCad's installed
   * library's are its KiCad libraries (Device, Oscillator, …), listed without reading every symbol.
   */
  "libraries.categories": { params: { library: string }; result: { categories: { name: string; count: number }[] } };
  /**
   * Bind already-placed parts to where they came from (D0335; additive in zhinu/v3): each unbound part whose
   * libId is a symbol of KiCad's libraries with the same pins (numbers and places) is bound to
   * "KiCad 9", marked inferred. `check: true` lists them without binding. One undo step.
   */
  "libraries.inferSources": { params: { check?: boolean; why?: string }; result: { found: { uuid: string; reference: string; library: string; cell: string }[]; seq?: number } };
  /** One cell in full: symbol, parameters, model, packages, datasheet, sourcing, provenance. */
  "libraries.cell": { params: { library: string; cell: string }; result: { cell: LibraryCell; /** Its views, by their folders under `views/`, in order (Qixi Q0598): what a window lists. A built-in or KiCad cell's from what it holds. */ views: string[]; /** Its folder in the knowledge base; none: built in, or KiCad's. */ dir?: string; /** Where it is, when that is another library: listed by link, or moved (Qixi Q0577). */ library?: string } };
  /** List another library's cell in this one by link, never as a copy (Qixi Q0009 point 3); `remove`: no longer. */
  "libraries.link": { params: { library: string; from: string; cell: string; remove?: boolean }; result: { text: string } };
  /**
   * A cell's output for a set of inputs (the library view's inputs → output → card, Zhinü D0376; additive in
   * zhinu/v3): the inputs as they'd be placed (given over defaults), whether they are a point of the domain
   * (each problem in words), the table row they pick with its identity, and each view's source for them:
   * the footprint stored (its KiCad name) or generated (by which generator and version, from the cache or
   * not, and the footprint itself to draw); the symbol stored or generated. Reads only; nothing is placed.
   */
  "libraries.output": { params: { library: string; cell: string; inputs?: Record<string, string> }; result: CellOutput };
  /** Parts matching a query through the open design's stack (or `stack`, to try another), in stack order. */
  "libraries.find": { params: PartQuery & { stack?: StackEntry[] }; result: { matches: PartMatch[]; stack: StackEntry[] } };
  /** The open design's stack and bindings (the generic library only when it doesn't say). */
  "libraries.stack": { params: Record<string, never>; result: { stack: StackEntry[]; bindings: Record<string, PartBinding> } };
  /**
   * Place a library cell on a sheet: its symbol, fields (value, footprint, sourcing, model) and its binding, in
   * one command (`libraries.place`). An agent's placement follows its edit setting (a proposal, D0041).
   * `wires` (batch 17 item 7; additive in zhinu/v3): short wires on that sheet to add with it, in the same
   * undo step: the stub to the pin end it would have landed on (D0359).
   */
  "libraries.place": {
    params: { sheet?: string; library: string; cell: string; package?: string; parameters?: Record<string, string>; pins?: number; at: { x: number; y: number }; rotation?: Rotation; reference?: string; why?: string; style?: string; /** Whose pads (D0556): the maker's where the cell has them complete (default), or KiCad's. */ footprint?: FootprintChoice; wires?: { a: { x: number; y: number }; b: { x: number; y: number } }[] };
    /** `offBoard` (Q0023, additive): the part is off the board (placed with Exclude from board); what it plugs into and the board-side mate to place. */
    result: { uuid?: string; reference?: string; library: string; cell: string; fallback: boolean; seq: number; offBoard?: { plugsInto?: string; mate?: { library: string; cell: string } }; /** Whose pads it got, when the cell has the maker's for this package (D0556): `why` is why they weren't used. */ pads?: PadsUsed };
  };
  /** Make a library folder in the workspace (`libraries/<name>/`). */
  "libraries.create": { params: { name: string; title?: string; description?: string }; result: LibraryInfo };
  /** Add or replace a cell in a workspace library (not the generic one). An agent's cell is saved unverified. */
  "libraries.putCell": { params: { library: string; cell: unknown }; result: { cell: LibraryCell } };
  /**
   * Keep or drop a proposed cell (D0386; people only, D0016): keeping clears its proposal (it can then be found
   * and placed; a revision entry says who kept it), dropping removes the cell. Only for proposed cells.
   */
  "libraries.decide": { params: { library: string; cell: string; keep: boolean; note?: string }; result: { cell?: LibraryCell; dropped: boolean } };
  /**
   * Make a cell from what's at hand and save it (batch 10 item 6, D0231; additive in zhinu/v3): a distributor
   * result (`key` from `parts.search`), a KiCad symbol (`symbol`: a libId like "Amplifier_Operational:AD817"),
   * a pin list (`pins`: a box drawn like the n-port's, D0212), or a part on the open design (`part`: "R4" or a
   * uuid, its symbol, footprint, sourcing and model), plus a footprint and fields. One of `symbol`, `pins`,
   * `part` gives the symbol. `check: true` builds it without saving (the UI's preview). An agent's cell is
   * saved unverified (D0016).
   */
  "libraries.addPart": { params: AddPartParams; result: { cell: LibraryCell; saved: boolean; warnings: string[]; footprint?: LibraryFootprintOutcome } };
  /**
   * Change a placed n-port block's ports, name or model (batch 10 item 7, D0232; additive in zhinu/v3): the
   * symbol is redrawn from `parameters` (`ports`, `value`, `subckt`, as libraries.place takes them) and swapped
   * in with `libraries.updatePart`, one undo step: reference and place stay, wires on kept pins follow them,
   * a removed pin's wires stay where they were (listed in `removed`). `rows` (the editor's table, each with
   * the pin number it `was`) keeps a renamed pin's wires; without it pins are matched by name.
   * `check: true` says what would change. An agent's edit follows its edit setting (a proposal, D0041).
   */
  /**
   * Save a symbol from the symbol editor into a workspace library (batch 10 item 8, D0233; additive in zhinu/v3):
   * a new cell (`kind`, `description`) or the symbol of an existing one (everything else kept; its verification
   * goes back to unverified, D0016). Checked first (core checkSymbol, and KiCad's reader reading back what
   * Zhinü writes); errors stop it. `parts` lists the open design's parts bound to the cell, for "update parts".
   */
  "libraries.saveSymbol": {
    params: { library: string; cell: string; symbol: LibSymbol; kind?: PartKind; description?: string; check?: boolean; why?: string };
    result: { cell?: LibraryCell; saved: boolean; isNew: boolean; checks: (SymbolEditCheck | { id: "kicad"; level: "error" | "warning"; ok: boolean; message: string })[]; parts: { uuid: string; reference: string }[] };
  };
  /**
   * Update placed parts to their cell's current symbol and fields (like Altium's "update from library", D0233):
   * `parts` (designators or uuids), default every part bound to the cell. Pins are kept by number; a pin the
   * cell no longer has leaves its wires where they were. What a person typed (value, footprint, order number) stays,
   * and `notes` say what became of the order numbers (D0557). One `libraries.updatePart` per part, one undo step.
   */
  "libraries.updateParts": {
    params: { library: string; cell: string; parts?: string[]; check?: boolean; why?: string };
    result: { updated: { uuid: string; reference: string; removed: string[]; added: string[] }[]; applied: boolean; seq?: number; notes?: string[] };
  };
  "libraries.reconfigure": {
    params: { part: string; parameters: Record<string, string>; rows?: { name: string; side: "left" | "right" | "top" | "bottom"; type?: string; was?: string }[]; check?: boolean; why?: string };
    result: ReconfigureResult;
  };
  /**
   * Change an existing cell in place (Zhinü D0514, batch 34 k3; additive in zhinu/v3): only what is given, everything
   * else kept (symbol, family rows, models, keywords, sourcing, datasheet, 3D). `board: "off"` makes it an off-board
   * part (Qixi Q0023): its footprint and package parameter come off it (named in the revision note and in `removed`),
   * as add_library_cell's off_board does, and the footprint is never deleted (Zhinü D0515, `footprint` says where it went); `plugsInto: null` removes what it plugs into. Never builds the cell again.
   * An agent's edit leaves the cell unverified (D0016); a proposal stays a proposal. `check: true` says what would change.
   */
  "libraries.editCell": { params: LibraryCellEdit; result: { cell: LibraryCell; saved: boolean; changed: string[]; removed: string[]; footprint?: LibraryFootprintOutcome } };
  /**
   * What the Library view shows for a cell (Zhinü D0514; additive in zhinu/v3), for agents that can't see it: its
   * views (Symbol, Layout, Models, Datasheet, 3D) and Knowledge, Sourcing, Benches, whether it has each and a line for what
   * each pane shows, the proposal and its checks, off-board, and its benches. Reads only.
   */
  "libraries.view": { params: { library: string; cell: string; inputs?: Record<string, string> }; result: LibraryViewRead };
}

/** `libraries.editCell`'s params: what to change; anything left out stays as it is. */
export interface LibraryCellEdit {
  library: string;
  cell: string;
  board?: "on" | "off";
  /** What an off-board part's lead ends in, and its board-side mate's cell; null removes it. */
  plugsInto?: { connector: string; mate?: { library: string; cell: string } } | null;
  /**
   * Going off-board with a footprint that doesn't look like a connector's (Zhinü D0515): the person's choice, "cell"
   * (its own bought-part cell, a proposal) or "trash" (the Qixi trash, restorable). Without it such a footprint is
   * refused and nothing changes. Additive in zhinu/v3.
   */
  offBoardFootprint?: "cell" | "trash";
  /** Where it is found when browsing (Q0580): names of categories.ts, all of them (replaces the list; [] removes it). */
  categories?: string[];
  check?: boolean;
  why?: string;
}

/** What became of an off-board part's footprint (Zhinü D0515): never deleted. */
export interface LibraryFootprintOutcome {
  /** duplicate: the mate has the same one (the part's copy in the Qixi trash); cell: its own cell (a proposal); trash: the person's choice. */
  outcome: "duplicate" | "cell" | "trash";
  note: string;
  /** The new cell's name (outcome cell). */
  cell?: string;
}

/** One row of the Library view's View column, and what its pane shows (in words). */
export interface LibraryViewRow {
  /** The view's folder (Qixi Q0598). */
  id: string;
  label: string;
  /** Always true: a view the cell doesn't have isn't listed. Kept for agents' tools from before. */
  has: boolean;
  shows: string;
}

export interface LibraryViewRead {
  library: string;
  name: string;
  id?: string;
  kind: PartKind;
  description: string;
  revision: number;
  verification: string;
  /** Its wiki, what it is bought as, and how it simulates without a model of its own, in words. */
  knowledge: string;
  sourcing: string;
  simulation?: string;
  /** Shown "Proposed by …" with Keep / Drop (people only, D0386). */
  proposal?: { by: string; checks: { ok: boolean; message: string }[] };
  offBoard?: { plugsInto?: string; mate?: { library: string; cell: string } };
  /** It is itself a testbench: never listed in the cell list (Q0023). */
  testbenchFor?: string;
  /** Listed in the cell list (and its search): not a testbench. */
  listed: boolean;
  views: LibraryViewRow[];
  /** Benches that test it (Qixi Q0045): named in `tests:` or matching `fits:`, with how many runs had it in the slot and the last. */
  benches: { id: string; path: string; test: string; how?: "tests" | "fits"; fits?: string; runs?: number; last?: { path: string; at: string; state: string; points: number; failed: number; name?: string; model?: string } }[];
}

/** Whose pads a part has, for a cell that has the maker's (D0556). */
export interface PadsUsed {
  by: FootprintChoice;
  /** The datasheet's page of the maker's pads. */
  page?: number;
  /** Why the maker's weren't used: incomplete in the cell, or KiCad's were asked for. */
  why?: string;
  /** Things to look at in the maker's. */
  notes?: string[];
}

export interface CellOutput {
  inputs: Record<string, string>;
  check: DomainCheck;
  row?: CellTableRow;
  /** The MPN for these inputs from the cell's template (v3, D0386), or why there is none. */
  mpn?: { mpn?: string; why?: string };
  /** The data that holds for these inputs (v3, D0386). */
  data?: PointDatum[];
  footprint:
    | { source: "none" }
    | { source: "stored"; libId: string }
    | { source: "generated"; generator: string; version: number; cached: boolean; inputsHash: string; name: string; footprint: Footprint; libId?: string; checks: { level: string; ok: boolean; message: string }[] }
    | { source: "error"; generator: string; error: string; libId?: string };
  /** For a package with the maker's pads in the cell (D0556): whether they are what `footprint` shows, and how KiCad's differ from them. */
  pads?: PadsUsed & { kicad?: { libId: string; differ: string } };
  symbol: { source: "stored" | "generated"; generator?: string };
  /** A generated 3D model (standard hardware, Zhinü D0377): the fastener recipe Niulang builds and previews. */
  model3d?: { source: "generated"; generator: string; version: number; cached: boolean; inputsHash: string; recipe: SolidRecipe } | { source: "error"; generator: string; error: string }
    /**
     * A stored STEP (library format v4, Niulang D0216): `file` relative to the workspace (`libraries/<lib>/<cell>/views/3d/imported/<cell>.step`, Niulang 0234, or Niulang's `libraries/<lib>/models/…`;
     * read with `footprint.model`); `preview` when a generator (a feature tree) makes the real part on placing and
     * this is its output at `at` (the defaults when the cell was saved), else the model itself.
     */
    | { source: "stored"; file: string; preview: boolean; at?: Record<string, string>; generator?: string; revision: number };
}

export interface ReconfigureResult {
  uuid: string;
  reference: string;
  /** Kept pins, old number → new number. */
  pinMap: Record<string, string>;
  /** Pins that are gone, with whether a wire was on them (left where it was). */
  removed: { number: string; name: string; wired: boolean }[];
  /** New pins' names. */
  added: string[];
  warnings: string[];
  applied: boolean;
  seq?: number;
}

export interface AddPartParams {
  library: string;
  name?: string;
  kind?: PartKind;
  description?: string;
  /** A `parts.search` result's key. */
  key?: string;
  /** A KiCad symbol libId. */
  symbol?: string;
  /** A pin list: the box is drawn as an n-port's (a port layout text, "left: IN; right: OUT", or the pins). */
  /** A box symbol's pins, pin 1 first; `number` gives a pin its pad number (A9, B12, …) instead of its place in the list (G44, D0409). */
  pins?: string | { name: string; side?: "left" | "right" | "top" | "bottom"; type?: string; number?: string }[];
  /** A placed part of the open design. */
  part?: string;
  footprint?: string;
  package?: string;
  value?: string;
  datasheet?: string;
  /** The workspace's copy of the datasheet PDF (G41, D0409): `datasheet.read` kept it; `datasheet` stays the part's page. */
  /** Off the board (library format v9, Qixi Q0023): no footprint; what its lead plugs into and the board-side mate's cell. Additive. */
  board?: "on" | "off";
  plugsInto?: { connector: string; mate?: { library: string; cell: string } };
  /** Off the board with a footprint that isn't a connector's: the person's choice (Zhinü D0515, as LibraryCellEdit's). */
  offBoardFootprint?: "cell" | "trash";
  datasheetFile?: CellDatasheetFile;
  sourcing?: Partial<CellSourcing>;
  keywords?: string[];
  /** Replace a cell of that name (default: refuse). */
  replace?: boolean;
  check?: boolean;
  why?: string;
}
