/**
 * Zhinü's own layout editor on the session (D0236 step 2, D0260, D0261): the design's layout database
 * as its board, changed only through placement ops (D0004, `@zhinu/board` placement.ts), each call one
 * undo step, every change with provenance (D0016). Agents' edits become proposals (ghosts with Keep /
 * Drop, D0041) unless their person allows direct edits (prefs.agentEdits).
 *
 * On disk (layout-store.ts, D0483): the cell's `views/layout/layout.jsonl` (+ `technology.json`, `history/`, `derived/`),
 * pending proposals in the person's `chat/proposals/layout/<cell id>.json`. The undo history is kept while the server
 * runs (not on disk yet).
 *
 * While a design has its own board, `layout.file` serves `boardFromLayout` of it (`from: "layout"`), so the
 * board view, probes, the layout review and the 3D view read Zhinü's own board.
 */
import { runKicadCli } from "./kicad-cli.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Board, BLOCK_CELL, footprintLibId, blocksOf, type Cell, cellNets, flatCell, type Instance, alreadyRouted, carryLabels, applyCommands, applyPlaceOps, autoplace, newShorts, opTargets, rebaseOps, removesRoute, routedNets, unrouteOps, type AutoplaceHints, boardFromLayout, boxGeom, cellBox, DEFAULT_DECOUPLING_NM, ensureLayoutIds, GF180MCU, instanceBox, JLC_2LAYER, type Layout, PCB_BY_LAYERS, stackupSettings, type Technology,
  type LayoutCommand, type LayoutProvenance, LAYOUT_JSONL, LAYOUT_SCHEMA_VERSION, layoutFromBoard, migrateLayout, outlineBox, type PlaceOp, resolveRules, type RuleSet, ratsnest, ratsnestLength, TECHNOLOGIES, timeIdBase, topCell, validateLayout,
} from "@zhinu/board";
import { type Actor, actorKey, type CellLayoutPart, type LayoutEditResult, type LayoutHistoryEntry, type LayoutProposal, type LayoutProposalPart, type LayoutState, type Methods, type NetlistResult, type Project, isPartFootprint, sketchParts, boardSketches, boardSketchMm } from "@zhinu/core";
import { druWithTechnology, importKicadLayout, layoutRuleFiles, technologyKicadRules, writeKicadPcb, writeStarterPcb, type StarterConnector } from "@zhinu/kicad-io";
import { type BoardFile, importBoardFiles } from "@zhinu/kicad-io/board-files";
import { exportsDirOf, layoutDirOf } from "./cell-views.ts";
import { asBoardModels, type BoardStep, type PlacedModel, shapesForKicad } from "./board-models.ts";
import { type PartFootprintFinder, writePartFootprints } from "./part-footprints.ts";
import { appendLayoutHistory, defaultCellSource, readLayoutHistory, readLayoutProposals, readLayoutView, writeLayoutProposals, writeLayoutView, writePourStates } from "./layout-store.ts";
import { blockNets, blockOps, cellLayoutParts, cellLayoutsText, cellParts, type OtherCells, sameNets, goneWhy, NO_PART } from "./layout-blocks.ts";
import { pourProblems, poursRead, poursText, pourStates } from "./pour-state.ts";
import { isInside } from "@zhinu/kb-host";

export const LAYOUT_FOLDER = "layout";
/** The layout's history (D0318): one JSON line per edit, proposal, keep, drop or refusal; `cell_history` reads it. Month files since layout format v8 (D0483). */
export const LAYOUT_HISTORY_FILE = "history/YYYY-MM.jsonl";

interface Batch {
  /** Who made it (`actorKey`), and its number among the changes: what an agent in a shared room may take back (Qixi Q0572). */
  by: string;
  n: number;
  label: string;
  forward: LayoutCommand[];
  inverse: LayoutCommand[];
  /**
   * A whole-board step (D0327): starting over with `replace`, or removing the board. Undo and redo swap the
   * board with this one. `trash`: the trash entry holding the other board's files; `files`: they are its
   * folders themselves (a removal: undo puts them back), not a copy (a replace: undo marks the copy restored).
   */
  swap?: { db: Layout | null; proposals: LayoutProposal[]; trash?: string; files?: boolean };
}

interface DesignLayout {
  db: Layout | null;
  proposals: LayoutProposal[];
  history: LayoutHistoryEntry[];
  undo: Batch[];
  redo: Batch[];
  /** The newest change of each who changed the board, undoing too: its number. */
  last: Map<string, number>;
  rev: number;
  boardText?: { rev: number; text: string };
  /** What reading an older file corrected or doubts (`LayoutState.flips`), until the next save. */
  flips?: string | undefined;
  /** The layout view it was read from (to reload it when a file there changes on disk, D0483). */
  dir?: string;
}

export interface LayoutEditHost {
  designId(): string | undefined;
  /** The design's folder (where layout/ goes); undefined without a workspace. */
  folder(): string | undefined;
  /** The same, only if it is there already: reading must never make a cell's folder (Q0062). Default: `folder`. */
  folderIfAny?(): string | undefined;
  project(): Project | undefined;
  netlist(): NetlistResult;
  /** The design's attached or KiCad board files. */
  boardFiles(): BoardFile[] | undefined;
  /** `.kicad_mod` text of a KiCad library footprint ("Lib:Name"). */
  footprint(libId: string): string | undefined;
  /** A library part's own footprint (D0556), for the KiCad export. */
  partFootprint?: PartFootprintFinder;
  /** The 3D models the parts show that KiCad hasn't by its own libraries (Q0593). */
  models?(parts: Board["footprints"]): Promise<{ models: (PlacedModel[] | undefined)[] }>;
  /** The board as a STEP assembly, ready to write (Q0593). */
  step?(board: Board, name: string): Promise<BoardStep>;
  /** Whether this agent may edit directly (its person's agentEdits = "direct"); people always may. */
  direct(actor: Actor): boolean;
  /** Asked right before the board is changed: throws when whoever asked may not any more (an answer in a shared room that was stopped). */
  still?(): void;
  /** The design's board changed: `board` when it now is (or stops being) Zhinü's own board. */
  changed(designId: string, rev: number, board: boolean): void;
  /**
   * The open design's board folders (layout/, and board/ unless `layoutOnly`) into the trash (D0327): returns the
   * trash entry's id. `copy`: copies, the folders stay (a replace writes over them).
   */
  trashBoard?(actor: Actor, why: string, opts?: { layoutOnly?: boolean; copy?: boolean }): string | undefined;
  /** Put a trash entry back (`files`: move its files back; else only mark it restored, by undo). */
  untrashBoard?(id: string, actor: Actor, files: boolean): void;
  newId(): string;
  now(): string;
  /** The rules the design check uses for this layout (drc-host.ts): for teardrops made again after an edit (D0551) and a drag. Default: the layout's own. */
  rules?(db: Layout): RuleSet;
  /**
   * The board's technology changed (D0322): write what it says about the stackup (layer count, inner copper,
   * dielectric to the plane) into the design's layout settings, off the undo stack, as `actor`. Optional (tests).
   */
  stackup?(set: Record<string, number>, actor: Actor, why: string): void;
  /** The technologies here (D0410): the workspace's files in place of shipped ones with their id. Default: the shipped ones. */
  technologies?(): readonly Technology[];
  /** The knowledge base's other cells, for parts that are cells (D0541). Without it no part is one. */
  cells?(): OtherCells;
}

type Made = (db: Layout) => void;

/** Only the session says so of an actor (`askedBy`, session.ts). */
const askedInRoom = (a: Actor) => a.kind === "agent" && a.askedBy !== undefined;
const who = (a: Actor) => (a.kind === "human" ? a.id : a.model);
/** An edit's lines (placement.ts text) as one history line. */
const summarize = (lines: string[]) => (lines.length <= 2 ? lines.join(" ") : `${lines.slice(0, 2).join(" ")} … ${lines.length - 2} more`);

/** Teardrops or stitching vias, put on or taken off as one change (D0551), in words. */
function touchup(ops: PlaceOp[] | undefined): string | undefined {
  const cmds = (ops ?? []).flatMap((o) => (o.op === "command" ? [o.command] : []));
  const drops = cmds.filter((c) => c.op === "add_zone" && c.zone.teardrop).length, vias = cmds.reduce((n, c) => n + (c.op === "add_vias" ? c.vias.length : 0), 0);
  if (drops) return `${drops} teardrop${drops === 1 ? "" : "s"}`;
  return vias ? `${vias} stitching via${vias === 1 ? "" : "s"}` : undefined;
}

/** A proposal in words for the history: "a route of +5V, GND (12 tracks, 3 vias)", "R1, C3 moved", "4 edits". */
export function describeProposal(p: LayoutProposal): string {
  const tracks = p.ops?.filter((o) => o.op === "add_shape" && o.shape.purpose === "track").length ?? 0;
  const vias = p.ops?.filter((o) => o.op === "add_via").length ?? 0;
  const removed = p.ops?.filter((o) => o.op === "remove_via" || o.op === "remove_shape" || (o.op === "command" && o.command.op === "remove_shape_at")).length ?? 0;
  const bits: string[] = [];
  if (p.parts.length) bits.push(`placement of ${p.parts.map((x) => x.name).slice(0, 8).join(", ")}${p.parts.length > 8 ? ` +${p.parts.length - 8}` : ""}`);
  if (tracks || vias) bits.push(`a route of ${(p.nets ?? []).join(", ") || "no net"} (${tracks} track${tracks === 1 ? "" : "s"}, ${vias} via${vias === 1 ? "" : "s"}${removed ? `, ${removed} old taken off` : ""})`);
  else if (touchup(p.ops)) bits.push(touchup(p.ops)!);
  else if (p.ops?.length) bits.push(`${p.ops.length} edit${p.ops.length === 1 ? "" : "s"}`);
  return `${bits.join(" and ") || "a proposal"} [${p.id.slice(0, 8)}]`;
}
const prov = (a: Actor, at: string, why?: string): LayoutProvenance => ({ by: who(a), origin: a.kind === "human" ? "human" : "ai", at, ...(why ? { why } : {}) });
const mmToNm = (v: number) => Math.round(v * 1e6);
const PLACEMENT_OPS = new Set(["move", "move_to", "rotate", "flip", "mirror"]);

/** A technology by id (or id prefix, "gf180") among `all`, else undefined. */
function findTechnology(name: string, all: readonly Technology[] = TECHNOLOGIES): Technology | undefined {
  return all.find((t) => t.id === name) ?? all.find((t) => t.id.startsWith(name)) ?? (name.toLowerCase().includes("gf180") ? (all.find((t) => t.id === GF180MCU.id) ?? GF180MCU) : undefined);
}

export class LayoutEditor {
  private designs = new Map<string, DesignLayout>();
  private host: LayoutEditHost;
  constructor(host: LayoutEditHost) {
    this.host = host;
  }
  /** The technologies here (D0410). */
  private techs(): readonly Technology[] {
    return this.host.technologies?.() ?? TECHNOLOGIES;
  }

  private rules = (db: Layout): RuleSet => this.host.rules?.(db) ?? resolveRules(db);

  /**
   * Take hold of the open cell's layout before long work on it: what comes back says, when asked, why its result doesn't
   * fit any more (another cell is open now, or this one's layout changed), or nothing. The layout itself is compared, not
   * only its counter: each cell's starts at 0.
   */
  pin(): () => { cell: boolean; text: string } | undefined {
    const s = this.state(), rev = s?.rev, db = s?.db;
    return () => {
      this.host.still?.();
      const now = this.state();
      if (now !== s) return { cell: true, text: "Another cell is open now" };
      return now?.rev !== rev || now?.db !== db ? { cell: false, text: "The layout changed meanwhile" } : undefined;
    };
  }

  private state(): DesignLayout | undefined {
    const id = this.host.designId();
    if (!id) return undefined;
    let s = this.designs.get(id);
    if (!s) {
      s = { db: null, proposals: [], history: [], undo: [], redo: [], last: new Map(), rev: 0 };
      const f = (this.host.folderIfAny ?? this.host.folder)();
      const dir = f ? layoutDirOf(f) : undefined;
      if (dir) {
        s.dir = dir;
        s.history = readLayoutHistory<LayoutHistoryEntry>(dir);
        const r = readLayoutView(dir, { source: defaultCellSource(dir, (libId) => this.host.footprint(libId)) });
        s.db = r.db;
        s.flips = r.flips;
        if (r.db) poursRead(id, r.db, r.pours, true);
        if (s.db) s.proposals = readLayoutProposals<LayoutProposal>(dir);
      }
      this.designs.set(id, s);
    }
    return s;
  }
  /**
   * A file in a layout view was rewritten on disk by the session (a merge conflict decided, Qixi Q0011): forget that
   * design's layout so the next call reads it again (its undo history goes: it may not fit the file any more).
   */
  fileChanged(path: string): void {
    for (const [id, s] of this.designs) {
      if (!s.dir || !isInside(path, s.dir, { orSame: true })) continue;
      this.designs.delete(id);
      this.host.changed(id, s.rev + 1, true);
    }
  }
  private dir(): string | undefined {
    const f = this.host.folder();
    return f ? layoutDirOf(f) : undefined;
  }
  private need(): DesignLayout & { db: Layout } {
    const s = this.state();
    if (!s) throw new Error("Open a cell first");
    if (!s.db) throw new Error("The cell has no layout of its own yet: start one (layout.start from the board, the schematic, or blank; in the layout view: / place by schematic)");
    return s as DesignLayout & { db: Layout };
  }
  private save(s: DesignLayout, board = false, actor?: Actor) {
    if (actor && s.db) this.syncStackup(s.db, actor);
    s.rev++;
    s.boardText = undefined;
    const dir = this.dir();
    if (dir && s.db) {
      s.dir ??= dir;
      s.db = writeLayoutView(dir, s.db, { source: defaultCellSource(dir, (libId) => this.host.footprint(libId)), pours: (db) => pourStates(db, this.host.designId()!) });
      writeLayoutProposals(dir, s.proposals);
      // The file has the corrected footprints now, and what was done among its warnings.
      s.flips = undefined;
    }
    this.host.changed(this.host.designId()!, s.rev, board);
  }

  /** The design's layout settings follow its board's technology (D0322): one source for the layer count. */
  private syncStackup(db: Layout, actor: Actor) {
    if (!this.host.stackup) return;
    const want = stackupSettings(db.technology);
    const have = (this.host.project()?.layout?.settings ?? {}) as Record<string, number | undefined>;
    const defaults: Record<string, number> = { layers: 2, innerCopperOz: 0.5, dielectric: 1.51, er: 4.5 };
    const diff = Object.fromEntries(Object.entries(want).filter(([k, v]) => v !== undefined && (have[k] ?? defaults[k]) !== v)) as Record<string, number>;
    if (Object.keys(diff).length) this.host.stackup(diff, actor, `from the board's technology ${db.technology.name}`);
  }

  /**
   * Change the board's technology (D0322): one undo step, an agent's a proposal. By id or by copper layer count
   * (the same fab's board: JLC 2 / 4 / 6 layers).
   */
  setTechnology(actor: Actor, opts: { technology?: string; layers?: number; why?: string }): LayoutEditResult {
    const s = this.need();
    const cur = s.db.technology;
    let next: Technology | undefined;
    if (opts.technology) {
      next = findTechnology(opts.technology, this.techs());
      if (!next) throw new Error(`No technology "${opts.technology}": ${this.techs().map((t) => t.id).join(", ")}`);
    } else if (opts.layers !== undefined) {
      if (cur.kind !== "pcb") throw new Error(`${cur.name} isn't a board: name the technology instead of a layer count`);
      const shipped = PCB_BY_LAYERS[opts.layers];
      next = shipped && (this.techs().find((t) => t.id === shipped.id) ?? shipped);
      if (!next) throw new Error(`No ${opts.layers}-layer board technology; there are ${Object.keys(PCB_BY_LAYERS).join(", ")} layers (${Object.values(PCB_BY_LAYERS).map((t) => t.id).join(", ")})`);
    } else throw new Error("Say which technology (technology: id) or how many copper layers (layers: 4)");
    if (next.id === cur.id) {
      // The board keeps its own copy of the technology; Zhinü's may have grown since (batch 21 item H: JLC's new rule
      // kinds, D0408). The same id brings the copy up to date, saying which rules changed.
      const key = (r: Technology["rules"][number]) => JSON.stringify(r);
      const was = new Map(cur.rules.map((r) => [r.id, key(r)])), now = new Map(next.rules.map((r) => [r.id, key(r)]));
      const added = [...now.keys()].filter((k) => !was.has(k)), removed = [...was.keys()].filter((k) => !now.has(k)), changed = [...now.keys()].filter((k) => was.has(k) && was.get(k) !== now.get(k));
      if (!added.length && !removed.length && !changed.length && JSON.stringify(cur.layers) === JSON.stringify(next.layers)) return { rev: s.rev, text: `The board is ${cur.name} already (its rules as Zhinü's).` };
      const what = [added.length ? `added ${added.join(", ")}` : "", changed.length ? `changed ${changed.join(", ")}` : "", removed.length ? `removed ${removed.join(", ")}` : ""].filter(Boolean).join("; ");
      const r = this.edit([{ op: "command", command: { op: "set_technology", technology: next } }], actor, opts.why ?? `${cur.id}'s rules brought up to date with Zhinü's (${what || "layers"})`);
      return { ...r, text: `${r.proposal ? "Proposed: bring" : "Brought"} the board's copy of ${cur.name} up to date with Zhinü's: ${what || "its layers"}.\n${r.text}` };
    }
    const ops: PlaceOp[] = [{ op: "command", command: { op: "set_technology", technology: next } }];
    return this.edit(ops, actor, opts.why ?? `technology ${cur.id} → ${next.id}`);
  }

  technologies(): Methods["layout.technologies"]["result"] {
    return { technologies: this.techs().map((t) => ({ id: t.id, name: t.name, kind: t.kind, copper: t.layers.filter((l) => l.role === "conductor").length, ...(t.stackup?.name ? { stackup: t.stackup.name } : {}) })) };
  }

  /**
   * Record one layout change in the design's history (D0318, D0016: who, when, what, why), in memory and as a
   * line of `layout/history.jsonl` (appended, never rewritten).
   */
  private log(s: DesignLayout, actor: Actor, kind: LayoutHistoryEntry["kind"], text: string, extra: { why?: string; proposal?: string; quote?: string } = {}): void {
    const e: LayoutHistoryEntry = { n: (s.history.at(-1)?.n ?? 0) + 1, at: this.host.now(), actor, kind, text: text.slice(0, 400), ...(extra.why && extra.why !== text ? { why: extra.why.slice(0, 300) } : {}), ...(extra.proposal ? { proposal: extra.proposal } : {}), ...(extra.quote ? { quote: extra.quote } : {}) };
    s.history.push(e);
    const dir = this.dir();
    if (dir) {
      const { n: _n, ...line } = e;
      appendLayoutHistory(dir, line);
    }
  }
  /** The open design's layout history, oldest first. */
  history(): LayoutHistoryEntry[] {
    return this.state()?.history ?? [];
  }

  /** Whether the open design has its own board. */
  has(): boolean {
    return !!this.state()?.db;
  }
  /** The board view's board (D0071 DesignBoard) as JSON text, or undefined without one. */
  boardText(): string | undefined {
    const s = this.state();
    if (!s?.db) return undefined;
    if (s.boardText?.rev !== s.rev) s.boardText = { rev: s.rev, text: JSON.stringify({ designId: this.host.designId(), board: boardFromLayout(s.db), from: "layout", files: [`${LAYOUT_FOLDER}/${LAYOUT_JSONL}`] }) };
    return s.boardText.text;
  }
  /** The database itself (for other session code: review, export). */
  layout(): Layout | undefined {
    return this.state()?.db ?? undefined;
  }

  get(): LayoutState {
    const s = this.state();
    if (!s) throw new Error("Open a cell first");
    const id = this.host.designId()!, pours = s.db ? poursText(s.db, pourStates(s.db, id)) : undefined;
    const cells = this.cellParts(), cellsOld = cellLayoutsText(cells);
    return { designId: id, layout: s.db, proposals: s.proposals, rev: s.rev, ...(pours ? { pours } : {}), ...(cells.length ? { cells } : {}), ...(cellsOld ? { cellsOld } : {}), ...(s.flips ? { flips: s.flips } : {}), ...(s.undo.length ? { undo: s.undo.at(-1)!.label } : {}), ...(s.redo.length ? { redo: s.redo.at(-1)!.label } : {}) };
  }

  /** The parts that are cells, and how the layout of each stands on the board (D0541). */
  private cellParts(): CellLayoutPart[] {
    const s = this.state(), cells = this.host.cells?.();
    return s && cells ? cellLayoutParts(s.db, this.host.project(), () => this.host.netlist(), cells) : [];
  }
  /** In words, the cells' layouts on the board that are out of date (said with the fab files); undefined when none is. */
  cellsOld(): string | undefined {
    return cellLayoutsText(this.cellParts());
  }

  /** Copies of cells' layouts nothing places any more (after an update, or a deleted block), and the footprints only they used; not one a pending proposal places. */
  private unusedCopies(after: Layout): PlaceOp[] {
    const out: PlaceOp[] = [];
    const asked = (this.state()?.proposals ?? []).filter((q) => q.opsStatus === "pending").flatMap((q) => q.ops ?? []).flatMap((o) => (o.op === "command" && "instance" in o.command ? [(o.command.instance as Instance).cell] : []));
    for (let cells = after.cells; ; ) {
      const used = new Set([...asked, ...cells.flatMap((c) => c.instances.map((i) => i.cell))]);
      const gone = cells.filter((c) => c.name !== after.top && BLOCK_CELL.test(c.name) && !used.has(c.name));
      if (!gone.length) return out;
      out.push(...gone.map((c): PlaceOp => ({ op: "command", command: { op: "remove_cell", name: c.name } })));
      cells = cells.filter((c) => !gone.includes(c));
    }
  }

  /** Place the layouts of parts that are cells, each as one block (D0541). */
  placeCells(actor: Actor, opts: { parts?: string[]; at?: { x: number; y: number }; rotation?: number; why?: string }): LayoutEditResult {
    const s = this.need(), project = this.host.project(), cells = this.host.cells?.();
    if (!project || !cells) throw new Error("A cell's layout is placed from the knowledge base, and there is none here");
    const all = this.cellParts(), refs = cellParts(project, cells);
    if (opts.parts) for (const n of opts.parts) {
      if (all.find((p) => p.part === n && p.state !== "not placed" && p.state !== "cannot")) throw new Error(`${n}'s layout is on the board already: move it as any part, or update it`);
      if (!all.some((p) => p.part === n)) throw new Error(topCell(s.db).instances.some((i) => i.name === n) ? `${n} is on the board as a footprint` : `${n} isn't a part that is a cell${all.length ? `: ${all.map((p) => p.part).join(", ")} ${all.length === 1 ? "is" : "are"}` : " (a system block, or a part whose Design field names a cell)"}`);
    }
    const want = opts.parts ?? all.filter((p) => p.state === "not placed").map((p) => p.part);
    const cannot = all.filter((p) => p.state === "cannot").map((p) => `${p.part}: ${p.why}`);
    if (!want.length) {
      if (cannot.length) throw new Error(`No layout placed. ${cannot.join("; ")}`);
      return { rev: s.rev, text: all.length ? "The layout of every part that is a cell is on the board already." : "No part of the schematic is a cell (a system block, or a part whose Design field names a cell)." };
    }
    if (opts.at && want.length > 1) throw new Error("A place is for one part: name it in parts");
    const nl = this.host.netlist(), ob = outlineBox(s.db);
    const ops: PlaceOp[] = [], lines: string[] = [], added: Cell[] = [];
    const x = (ob ? ob.x1 : 0) + 5_000_000;
    let y = ob ? ob.y0 : 0;
    for (const n of want) {
      const r = blockOps(s.db, refs.find((q) => q.part === n)!, nl, cells, undefined, added);
      added.push(...r.cells);
      const db = { ...s.db, cells: [...s.db.cells, ...added] };
      const b = instanceBox(db, { ...r.instance, rotation: opts.rotation ?? 0 }) ?? { x0: 0, y0: 0, x1: 0, y1: 0 };
      const at = opts.at ? { x: mmToNm(opts.at.x), y: mmToNm(opts.at.y) } : { x: Math.round(x - b.x0), y: Math.round(y - b.y0) };
      y += b.y1 - b.y0 + 2_000_000;
      const i: Instance = { ...r.instance, at, rotation: opts.rotation ?? 0 };
      ops.push(...r.ops.map((o): PlaceOp => (o.op === "command" && o.command.op === "place_instance" ? { op: "command", command: { ...o.command, instance: i } } : o)));
      const parts = r.parts;
      lines.push(`${n}: ${r.instance.block!.name}'s layout, one block of ${parts} part${parts === 1 ? "" : "s"} at (${at.x / 1e6}, ${at.y / 1e6}) mm${opts.at ? "" : ", beside the outline"}.${r.notes.length ? ` ${r.notes.join(" ")}` : ""}`);
    }
    if (!opts.parts && cannot.length) lines.push(`Not placed: ${cannot.join("; ")}.`);
    const r = this.edit(ops, actor, opts.why ?? `the layout${want.length === 1 ? "" : "s"} of ${want.join(", ")} placed as ${want.length === 1 ? "a block" : "blocks"}`);
    return { ...r, text: `${r.proposal ? "Proposed" : "Placed"} the layout${want.length === 1 ? "" : "s"} of ${want.join(", ")}: ${lines.join("\n")}${r.proposal ? `\n${r.text.split("\n")[0]}` : ""}` };
  }

  /** Bring placed layouts of cells up to date, in place (D0541). */
  updateCells(actor: Actor, opts: { parts?: string[]; why?: string }): LayoutEditResult {
    const s = this.need(), project = this.host.project(), cells = this.host.cells?.();
    if (!project || !cells) throw new Error("A cell's layout is updated from the knowledge base, and there is none here");
    const all = this.cellParts(), refs = cellParts(project, cells);
    for (const n of opts.parts ?? []) if (!blocksOf(s.db).some((b) => b.name === n)) throw new Error(`No cell's layout ${n} on the board`);
    // Placed before the symbols of its parts were kept (fab-fitting.ts needs them): that alone is worth an update.
    const bare = (p: CellLayoutPart) => p.state === "current" && blocksOf(s.db).some((b) => b.name === p.part && !b.block!.parts);
    const want = all.filter((p) => (opts.parts ? opts.parts.includes(p.part) && p.state !== "current" : p.state === "old" || p.state === "unknown") || (bare(p) && (!opts.parts || opts.parts.includes(p.part))));
    if (!want.length) return { rev: s.rev, text: "The cells' layouts on this board are as their originals." };
    const nl = this.host.netlist();
    const ops: PlaceOp[] = [], lines: string[] = [], not: string[] = [], done: string[] = [], added: Cell[] = [];
    for (const p of want) {
      const ref = refs.find((q) => q.part === p.part);
      if (!ref) {
        not.push(`${p.part}: ${p.why}`);
        continue;
      }
      let r: ReturnType<typeof blockOps>;
      try {
        r = blockOps(s.db, ref, nl, cells, blocksOf(s.db).find((b) => b.name === p.part)!, added);
      } catch (e) {
        not.push(`${p.part}: ${(e as Error).message}`);
        continue;
      }
      // As its original is: what has changed is a cell inside that one, which is updated there first.
      if (p.inside) {
        not.push(`${p.part}: ${p.why}`);
        continue;
      }
      done.push(p.part);
      added.push(...r.cells);
      ops.push(...r.ops);
      lines.push(`${p.part}: ${r.instance.block!.name}'s layout as it is now, same place and turn${r.instance.mirror ? ", on the bottom" : ""} (${p.why ?? "it now says which part of the schematic each one is"}).${r.notes.length ? ` ${r.notes.join(" ")}` : ""}`);
    }
    if (!done.length) throw new Error(`No layout updated. ${not.join("; ")}`);
    if (not.length) lines.push(`Not updated: ${not.join("; ")}.`);
    const r = this.edit(ops, actor, opts.why ?? `the layout${done.length === 1 ? "" : "s"} of ${done.join(", ")} brought up to date`);
    return { ...r, text: `${r.proposal ? "Proposed: update" : "Updated"} ${lines.join("\n")}\nTracks that ended on ${done.length === 1 ? "it" : "them"} stay where they were, and pours may need a refill: run the design check.${r.proposal ? `\n${r.text.split("\n")[0]}` : ""}` };
  }

  /**
   * Derived changes (a zone refill, D0287): one undo step, applied for people and agents alike: the result
   * follows from the zones, the parts and the rules, so it is not a design choice to propose.
   */
  applyDerived(ops: PlaceOp[], actor: Actor, why: string): LayoutEditResult {
    const s = this.need();
    const n = s.undo.length;
    const r = this.apply(s, ops, prov(actor, this.host.now(), why), false, { actor, kind: "derived" });
    if (s.undo.length > n) s.undo.at(-1)!.label = why;
    return { ...r, text: why };
  }

  /** A refill changed what is known of the pours but not the layout (none could be filled): keep that on disk too. */
  poursChanged(): void {
    const s = this.state();
    if (s?.db && s.dir) writePourStates(s.dir, pourStates(s.db, this.host.designId()!));
  }

  /** Apply ops as one undo step (no proposal check: callers decide). */
  private apply(s: DesignLayout & { db: Layout }, ops: PlaceOp[], p: LayoutProvenance, force = false, logAs?: { actor: Actor; kind?: LayoutHistoryEntry["kind"]; made?: Made | undefined }): LayoutEditResult {
    let r = applyPlaceOps(s.db, ops, p, { force, rules: this.rules });
    const unused = this.unusedCopies(r.db);
    if (unused.length) r = applyPlaceOps(s.db, [...ops, ...unused], p, { force, rules: this.rules });
    const problems = validateLayout(r.db);
    if (problems.length) throw new Error(`That would leave the layout broken: ${problems.slice(0, 3).join("; ")}`);
    logAs?.made?.(r.db);
    const mark = r.commands.length ? this.change(s, logAs?.actor) : undefined;
    s.db = r.db;
    if (mark) {
      s.undo.push({ ...mark, label: r.text.join(" ").slice(0, 120), forward: r.commands, inverse: r.inverse });
      s.redo = [];
      if (logAs?.kind) this.log(s, logAs.actor, logAs.kind, summarize(r.text), p.why ? { why: p.why } : {});
    }
    this.save(s, false, logAs?.actor);
    return { rev: s.rev, text: r.text.join("\n"), ...(r.shapeIds.length ? { shapeIds: r.shapeIds } : {}) };
  }

  start(from: "board" | "schematic" | "blank", actor: Actor, opts: { technology?: string; size?: { w: number; h: number }; replace?: boolean }): LayoutEditResult {
    const s = this.state();
    if (!s) throw new Error("Open a cell first");
    if (s.db && !opts.replace) throw new Error("The design has its own board already (replace: true starts over; Undo brings the old one back, and a copy goes to the trash)");
    const at = this.host.now();
    const warnings: string[] = [];
    let db: Layout;
    if (from === "board") {
      const files = this.host.boardFiles();
      if (!files?.length) throw new Error("The cell has no board to start from: attach a .kicad_pcb (Layout window → Open…), or start from the schematic");
      const pcb = files.filter((f) => /\.kicad_pcb$/i.test(f.name)).pop();
      if (pcb) db = importKicadLayout(new TextDecoder().decode(pcb.data), pcb.name);
      else {
        const b = importBoardFiles(files).board;
        if (!b) throw new Error("None of the cell's board files is a board");
        db = layoutFromBoard(b);
      }
    } else if (from === "blank") {
      const tech = findTechnology(opts.technology ?? JLC_2LAYER.id, this.techs());
      if (!tech) throw new Error(`No technology "${opts.technology}": ${this.techs().map((t) => t.id).join(", ")}`);
      db = { layoutSchemaVersion: LAYOUT_SCHEMA_VERSION, technology: tech, top: tech.kind === "pcb" ? "board" : "top", cells: [{ name: tech.kind === "pcb" ? "board" : "top", shapes: [], instances: [], ...(tech.kind === "pcb" ? { vias: [], zones: [] } : {}) }], source: { format: "zhinu", files: [] }, warnings: [] };
      if (tech.kind === "pcb" && opts.size) {
        const outline = tech.layers.find((l) => l.role === "outline")!.id;
        db.cells[0]!.shapes.push({ id: "s1", layer: outline, purpose: "outline", geom: { ...boxGeom({ x: 0, y: 0 }, { x: mmToNm(opts.size.w), y: mmToNm(opts.size.h) }), filled: false, width: 100_000 } });
      }
    } else {
      const r = this.fromSchematic(opts.size);
      db = r.db;
      warnings.push(...r.warnings);
    }
    // Ids now, not at the first save: what is known of a pour is kept by its id.
    db = ensureLayoutIds({ ...db, warnings: [...db.warnings, ...warnings] }, timeIdBase());
    const problems = validateLayout(db);
    if (problems.length) throw new Error(`The new board isn't valid: ${problems.slice(0, 3).join("; ")}`);
    const dropped = s.proposals.filter((p) => p.opsStatus === "pending" || p.parts.some((x) => x.status === "pending"));
    // Starting over keeps the old board (D0327): one undo step swaps it back, and a copy of its files goes to the trash.
    const old = s.db ? { db: s.db, proposals: s.proposals } : undefined;
    const oldParts = old ? topCell(old.db).instances.length : 0;
    const trash = old ? this.host.trashBoard?.(actor, `replaced by layout.start from ${from}`, { layoutOnly: true, copy: true }) : undefined;
    const mark = this.change(s, actor);
    s.db = db;
    // A board just read in: whether its pours are newer than its last change isn't known.
    poursRead(this.host.designId()!, db);
    s.proposals = [];
    if (old) {
      s.undo.push({ ...mark, label: `start the board over from ${from} (replaced one with ${oldParts} parts)`, forward: [], inverse: [], swap: { ...old, ...(trash ? { trash } : {}) } });
    } else s.undo = [];
    s.redo = [];
    for (const p of dropped) this.log(s, actor, "dropped", `Dropped ${describeProposal(p)} (${who(p.by)}'s): the board was started over`, { proposal: p.id });
    this.log(s, actor, "start", `Started the cell's own layout from ${from === "board" ? "its board file" : from === "blank" ? `nothing (${db.technology.name})` : "the schematic"}${opts.replace ? " (replacing the old one)" : ""}`);
    this.save(s, true, actor);
    let text = `Started the cell's own layout from ${from === "board" ? "its board file" : from === "blank" ? `nothing (${db.technology.name})` : "the schematic"} by ${who(actor)} at ${at}: ${topCell(db).instances.length} parts, ${db.technology.name}.`;
    if (old) text += ` It replaced a board with ${oldParts} parts: Undo (layout.undo) brings that one back${trash ? `; a copy is in the trash (${trash})` : ""}.`;
    if (from === "schematic") text += `\n${this.placeBySchematic(actor).text}`;
    if (warnings.length) text += `\nWarnings: ${warnings.slice(0, 12).join("; ")}${warnings.length > 12 ? ` … ${warnings.length - 12} more` : ""}`;
    return { rev: s.rev, text };
  }

  /** Every schematic part with a footprint as a cell instance, nets from the schematic (D0260 place by schematic). */
  private fromSchematic(size?: { w: number; h: number }): { db: Layout; warnings: string[] } {
    const project = this.host.project();
    if (!project) throw new Error("Open a cell first");
    const parts = sketchParts(project);
    if (!parts.length) throw new Error("The schematic has no parts for the board");
    const sketch = boardSketches(project)[0];
    const mm = sketch ? boardSketchMm(sketch) : undefined;
    const w = size?.w ?? mm?.size.w ?? 100, h = size?.h ?? mm?.size.h ?? 80;
    const outline = mm?.outline.length ? mm.outline : [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
    // Every part at the outline's corner for now; placeBySchematic lays them out beside it.
    const cs: StarterConnector[] = parts.map((p) => ({ ref: p.ref, label: p.ref, at: { x: 0, y: 0 }, rotation: 0, anchor: "center", path: p.path, sheetName: p.sheetName, sheetFile: p.sheetFile, value: p.value, ...(p.footprint ? { footprint: p.footprint } : {}) }));
    const { text, warnings } = writeStarterPcb({ name: project.rootFile.replace(/\.kicad_sch$/, ""), outline, holes: [], connectors: [], keepouts: [], regions: [], notes: [], parts: cs }, { footprint: (id) => this.host.footprint(id), origin: { x: 0, y: 0 } });
    // The board is made for JLC's 2-layer process (D0248's first PCB technology); its layer ids are KiCad's, as the starter file's.
    let db = importKicadLayout(text, `${project.rootFile.replace(/\.kicad_sch$/, "")}.kicad_pcb`, { technology: this.techs().find((t) => t.id === JLC_2LAYER.id) ?? JLC_2LAYER });
    db = { ...db, source: { format: "zhinu", files: [] } };
    // Nets from the schematic, by pad number = pin number (KiCad's Update PCB from Schematic does the same: board_netlist_updater.cpp).
    const pinNet = new Map<string, string>();
    for (const n of this.host.netlist().nets) for (const node of n.nodes) pinNet.set(`${node.ref}.${node.pin}`, n.name);
    const top = topCell(db);
    const cells = new Map(db.cells.map((c) => [c.name, c]));
    const missing: string[] = [];
    top.instances = top.instances.map((i) => {
      const pads = cells.get(i.cell)?.pads ?? [];
      if (!i.pcb) return i;
      const nets = pads.map((p) => pinNet.get(`${i.name}.${p.number}`) ?? null);
      if (pads.length && nets.every((n) => n === null)) missing.push(i.name);
      // Which sheet it's from, for grouping (KiCad's Sheetname field).
      const sheet = parts.find((p) => p.ref === i.name)?.sheetName ?? "/";
      return { ...i, pcb: { ...i.pcb, nets, fields: { ...(i.pcb.fields ?? {}), Sheetname: sheet } } };
    });
    const extra = [...warnings, ...(missing.length ? [`No schematic nets on the pads of ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? "…" : ""} (pin numbers don't match pad numbers?)`] : [])];
    return { db, warnings: extra };
  }

  /**
   * Update PCB from Schematic (layout.syncNets, D0409, D0420): the board follows the schematic's nets, values, footprints and
   * parts. Reimplemented from KiCad 9.0.8 `pcbnew/netlist_reader/board_netlist_updater.cpp` (read, not copied):
   * - new part → `addNewFootprint`: loaded from the library, placed at the board edges' centre x, 10 mm below the board
   *   (`estimateFootprintInsertionPosition`); no footprint / not found → an error line, nothing added.
   * - footprint changed → `replaceFootprint` (ExchangeFootprint): the new one takes the old one's place, turn and side;
   *   a locked footprint isn't changed (a warning).
   * - value changed → `updateFootprintParameters`: the value (and a value text that showed it) follows.
   * - part gone from the schematic → "Removed unused footprint" (a locked one stays, a warning). KiCad's updater defaults
   *   `m_deleteUnusedFootprints` to false and its dialog offers it; here it is on, and `keepRemoved` turns it off.
   * - tracks and vias are never touched (KiCad only re-nets pads and zones): FITTED here, they are said in words.
   * Deviation: several new parts land in a row from that point (KiCad stacks them at one point for the user to drag).
   */
  syncNets(actor: Actor, why?: string, keepRemoved = false): LayoutEditResult {
    const s = this.need();
    const project = this.host.project();
    const pinNet = new Map<string, string>();
    for (const n of this.host.netlist().nets) for (const node of n.nodes) pinNet.set(`${node.ref}.${node.pin}`, n.name);
    const schParts = project ? sketchParts(project) : [];
    const byRef = new Map(schParts.map((p) => [p.ref, p]));
    const other = this.host.cells?.(), cellRefs = new Map(project && other ? cellParts(project, other).map((c) => [c.part, c]) : []);
    const refs = new Set(this.host.netlist().nets.flatMap((n) => n.nodes.map((x) => x.ref)));
    const db = s.db;
    const top = topCell(db);
    const ops: PlaceOp[] = [];
    const lines: string[] = [];
    const warn: string[] = [];
    const netLines: string[] = [];
    const cellOf = (name: string) => db.cells.find((c) => c.name === name);
    const libOf = (i: { cell: string }) => cellOf(i.cell)?.libId;
    const netsFor = (name: string, pads: { number: string }[]) => pads.map((p) => pinNet.get(`${name}.${p.number}`) ?? null);

    // Footprints to build (new parts, changed footprints) from the library, as the starter board does.
    const want = new Map<string, (typeof schParts)[number]>();
    for (const i of top.instances) {
      const p = byRef.get(i.name);
      if (!p || !i.pcb) continue;
      if (p.footprint && libOf(i) !== p.footprint) want.set(i.name, p);
    }
    for (const p of schParts) if (!top.instances.some((i) => i.name === p.ref)) want.set(p.ref, p);
    const built = new Map<string, { cells: Cell[]; inst: Instance }>();
    if (want.size) {
      const list = [...want.values()].filter((p) => {
        // A part that is a cell has a layout instead of a footprint (D0541).
        if (!p.footprint && cellRefs.has(p.ref)) {
          if (!blocksOf(db).some((b) => b.name === p.ref)) warn.push(`${p.ref} is the cell ${cellRefs.get(p.ref)!.cell?.name ?? "it names"}: place its layout as a block (Place the layouts of cells).`);
          return false;
        }
        if (!p.footprint) {
          warn.push(`Cannot add ${p.ref} (no footprint assigned in the schematic).`);
          return false;
        }
        if (!this.host.footprint(p.footprint)) {
          warn.push(`Cannot ${top.instances.some((i) => i.name === p.ref) ? "change" : "add"} ${p.ref} (footprint '${p.footprint}' not found).`);
          return false;
        }
        return true;
      });
      if (list.length) {
        const cs: StarterConnector[] = list.map((p) => ({ ref: p.ref, label: p.ref, at: { x: 0, y: 0 }, rotation: 0, anchor: "center", path: p.path, sheetName: p.sheetName, sheetFile: p.sheetFile, value: p.value, footprint: p.footprint! }));
        const { text } = writeStarterPcb({ name: "update", outline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], holes: [], connectors: [], keepouts: [], regions: [], notes: [], parts: cs }, { footprint: (id) => this.host.footprint(id), origin: { x: 0, y: 0 } });
        const tmp = importKicadLayout(text, "update.kicad_pcb", { technology: db.technology });
        for (const i of topCell(tmp).instances) built.set(i.name, { cells: tmp.cells, inst: i });
      }
    }
    // The cell for a built instance: the board's own copy of that footprint when it has one, else added.
    const addedCells = new Set<string>();
    const useCell = (b: { cells: Cell[]; inst: Instance }): string => {
      const c = b.cells.find((x) => x.name === b.inst.cell)!;
      const have = cellOf(c.name);
      if (!have && !addedCells.has(c.name)) {
        ops.push({ op: "command", command: { op: "add_cell", cell: { ...c, instances: [], shapes: c.shapes } } });
        addedCells.add(c.name);
      }
      return c.name;
    };
    const padsOf = (cellName: string, b?: { cells: Cell[] }) => (cellOf(cellName) ?? b?.cells.find((c) => c.name === cellName))?.pads ?? [];

    // Existing parts: footprint, value, nets.
    for (const i of top.instances) {
      if (!i.pcb) continue;
      const p = byRef.get(i.name);
      if (!p) continue;
      const b = built.get(i.name);
      const fpChange = !!b && !!p.footprint && libOf(i) !== p.footprint;
      if (fpChange) {
        if (i.locked) {
          warn.push(`Could not change ${i.name} footprint from '${libOf(i) ?? "?"}' to '${p.footprint}' (footprint is locked).`);
        } else {
          const cname = useCell(b!);
          const pads = padsOf(cname, b);
          const nets = netsFor(i.name, pads);
          const pcb = { ...b!.inst.pcb!, side: "top" as const, value: p.value, nets, dnp: i.pcb.dnp, testPoint: i.pcb.testPoint, ...(i.pcb.excludeFromBom !== undefined ? { excludeFromBom: i.pcb.excludeFromBom } : {}), ...(i.pcb.excludeFromPos !== undefined ? { excludeFromPos: i.pcb.excludeFromPos } : {}), fields: { ...(b!.inst.pcb!.fields ?? {}), ...(i.pcb.fields ?? {}) } };
          const bottom = i.pcb.side === "bottom";
          // Its texts are in board coordinates where the new footprint was built: carried to the old one's place
          // (review b22-review-zhinu: they were left at the build spot, far from the part).
          const there = carryLabels(b!.inst, { ...b!.inst, at: i.at, rotation: 0, mirror: false });
          ops.push({ op: "command", command: { op: "set_instance", cell: top.name, name: i.name, instance: { ...there, cell: cname, ...(i.sourceId ? { sourceId: i.sourceId } : {}), pcb: { ...pcb, labels: there.pcb!.labels } } } });
          ops.push({ op: "move_to", name: i.name, at: i.at, rotation: bottom ? -(i.rotation ?? 0) : i.rotation ?? 0 });
          if (bottom) ops.push({ op: "flip", names: [i.name] });
          lines.push(`${i.name}: footprint ${libOf(i) ?? "?"} → ${p.footprint}${bottom ? " (kept on the bottom side)" : ""}, same place and turn.`);
          const had = i.pcb.models.length;
          lines.push(`  3D model: ${i.name} now takes the new footprint's own model${b!.inst.pcb!.models.length ? "" : " (it has none in its footprint file)"}; a model chosen for ${libOf(i) ?? "the old footprint"} (models3d) stays with that footprint and does not carry over${had ? "" : ""}: choose one for ${p.footprint} if it needs one.`);
          const changedNets = i.pcb.nets.filter((n) => n).length;
          if (changedNets) lines.push(`  Its pads were re-netted by pad number; check tracks that ended on the old pads (run_drc).`);
          if (i.pcb.value !== p.value) lines.push(`  Value ${i.pcb.value || "(none)"} → ${p.value}.`);
          continue;
        }
      }
      // Value.
      let next: Instance = i;
      if (p.value !== i.pcb.value) {
        const labels = i.pcb.labels.map((l) => (l.geom.type === "text" && !l.geom.template && l.geom.text === i.pcb!.value ? { ...l, geom: { ...l.geom, text: p.value } } : l));
        next = { ...next, pcb: { ...next.pcb!, value: p.value, labels } };
        lines.push(`${i.name}: value ${i.pcb.value || "(none)"} → ${p.value || "(none)"}.`);
      }
      // Nets.
      const pads = cellOf(i.cell)?.pads ?? [];
      if (refs.has(i.name)) {
        const nets = netsFor(i.name, pads);
        const changed = new Map<string, { from: string | null; to: string | null; n: number }>();
        pads.forEach((pd, k) => {
          const was = i.pcb!.nets[k] ?? null;
          if (was === nets[k]) return;
          const c = changed.get(pd.number) ?? { from: was, to: nets[k] ?? null, n: 0 };
          c.n++;
          changed.set(pd.number, c);
        });
        if (changed.size) {
          next = { ...next, pcb: { ...next.pcb!, nets } };
          for (const [pad, c] of changed) netLines.push(`${i.name} pad ${pad}: ${c.from ?? "no net"} → ${c.to ?? "no net"}${c.n > 1 ? ` (${c.n} pads)` : ""}`);
        }
      }
      if (next !== i) ops.push({ op: "command", command: { op: "set_instance", cell: top.name, name: i.name, instance: next } });
    }

    // Cells' layouts placed as blocks (D0541): the nets on their pins follow; what is inside waits for its own update.
    for (const b of blocksOf(db)) {
      const ref = cellRefs.get(b.name);
      if (!ref) {
        if (!schParts.length) continue;
        const why = goneWhy(project!, b.name, b.block!.name);
        if (why !== NO_PART || refs.has(b.name)) {
          warn.push(`${b.name} (${b.block!.name}'s layout) kept as it is: ${why}.`);
          continue;
        }
        if (keepRemoved || b.locked) warn.push(`${b.name} (${b.block!.name}'s layout) isn't in the schematic any more, kept${b.locked ? " (locked)" : ""}.`);
        else {
          ops.push({ op: "command", command: { op: "remove_instance", cell: top.name, name: b.name } });
          lines.push(`${b.name}: ${b.block!.name}'s layout removed (no longer in the schematic).`);
        }
        continue;
      }
      if (!ref.cell) {
        warn.push(`${b.name} (${b.block!.name}'s layout) kept as it is: ${ref.why}.`);
        continue;
      }
      let n: ReturnType<typeof blockNets>;
      try {
        n = blockNets(ref, new Set(cellNets(flatCell(db, b.cell))), this.host.netlist());
      } catch (e) {
        warn.push(`${b.name} (${b.block!.name}'s layout) kept as it is: ${(e as Error).message}.`);
        continue;
      }
      if (sameNets(n, b.block!)) continue;
      ops.push({ op: "command", command: { op: "set_instance", cell: top.name, name: b.name, instance: { ...b, block: { ...b.block!, pins: n.pins, nets: n.nets } } } });
      for (const k of new Set([...Object.keys(n.nets), ...Object.keys(b.block!.nets)])) if (n.nets[k] !== b.block!.nets[k]) netLines.push(`${b.name} (${b.block!.name}) ${k}: ${b.block!.nets[k] ?? "its own net"} → ${n.nets[k] ?? "its own net"}`);
    }

    // Removed parts (only when the schematic has parts at all, so a board with no schematic isn't emptied).
    const removed: string[] = [];
    // Board-only footprints (mounting holes, logos, fiducials) aren't in the schematic and are never removed: KiCad 9.0.8
    // board_netlist_updater.cpp, BOARD_NETLIST_UPDATER::deleteUnusedFootprints skips FP_BOARD_ONLY (review b22-review-zhinu).
    const boardOnly = (i: Instance) => !!cellOf(i.cell)?.fp?.boardOnly;
    if (schParts.length && !keepRemoved) {
      for (const i of top.instances) {
        if (!i.pcb || byRef.has(i.name) || refs.has(i.name) || boardOnly(i)) continue;
        if (i.locked) {
          warn.push(`Could not remove unused footprint ${i.name} (footprint is locked).`);
          continue;
        }
        removed.push(i.name);
        ops.push({ op: "command", command: { op: "remove_instance", cell: top.name, name: i.name } });
        const nets = new Set(i.pcb.nets.filter((n): n is string => !!n));
        const tracks = top.shapes.filter((x) => x.purpose === "track" && x.net && nets.has(x.net)).length;
        const vias = (top.vias ?? []).filter((v) => v.net && nets.has(v.net)).length;
        lines.push(`${i.name}: removed (no longer in the schematic).${nets.size ? ` Its nets ${[...nets].join(", ")} keep their ${tracks} track${tracks === 1 ? "" : "s"} and ${vias} via${vias === 1 ? "" : "s"}: they now end where it was (the pads that touched them are gone); remove or re-route them, run_drc after.` : ""}`);
      }
    } else if (schParts.length) {
      const stay = top.instances.filter((i) => i.pcb && !byRef.has(i.name) && !refs.has(i.name) && !boardOnly(i)).map((i) => i.name);
      if (stay.length) warn.push(`Not in the schematic, kept (keepRemoved): ${stay.join(", ")}.`);
    }

    // New parts: below the board, in a row from the edges' centre x (KiCad: estimateFootprintInsertionPosition).
    const added = [...built.keys()].filter((n) => !top.instances.some((i) => i.name === n) && want.has(n));
    if (added.length) {
      const ob = outlineBox(db);
      const gap = 1_000_000;
      let x = ob ? Math.round((ob.x0 + ob.x1) / 2) : 0;
      const y = ob ? ob.y1 + 10_000_000 : 0;
      for (const name of added) {
        const b = built.get(name)!;
        const cname = useCell(b);
        const pads = padsOf(cname, b);
        const box = (cellOf(cname) ? cellBox(db, cellOf(cname)!) : cellBox({ ...db, cells: [...db.cells, ...b.cells] }, b.cells.find((c) => c.name === cname)!)) ?? { x0: -500_000, y0: -500_000, x1: 500_000, y1: 500_000 };
        const part = byRef.get(name)!;
        const sheet = part.sheetName ?? "/";
        const home = carryLabels(b.inst, { ...b.inst, at: { x: 0, y: 0 }, rotation: 0, mirror: false }); // texts with it (review b22-review-zhinu)
        const inst: Instance = { ...home, cell: cname, pcb: { ...home.pcb!, nets: netsFor(name, pads), value: part.value, fields: { ...(b.inst.pcb!.fields ?? {}), Sheetname: sheet } } };
        ops.push({ op: "command", command: { op: "place_instance", cell: top.name, instance: inst } });
        ops.push({ op: "move_to", name, at: { x: Math.round(x - box.x0), y: Math.round(y - box.y0) }, rotation: 0 });
        x += box.x1 - box.x0 + gap;
        lines.push(`${name}: added (footprint ${part.footprint}), placed below the board edge at the bottom (off the board; drag it in or ask for a placement).`);
      }
    }

    const missing = [...refs].filter((r) => !r.startsWith("#") && !top.instances.some((i) => i.name === r) && !built.has(r));
    const note = [...warn, ...(missing.length ? [`In the schematic but not on the board: ${missing.join(", ")}.`] : [])].map((w) => `\n${w}`).join("");
    if (!ops.length) return { rev: s.rev, text: `The board already matches the schematic (nets, values, footprints, parts).${note}` };
    const r = this.edit(ops, actor, why ?? "board from the schematic (update PCB from schematic)");
    const body = [lines.join("\n"), netLines.length ? `Nets:\n${netLines.join("\n")}` : "", ...warn.map((w) => w), ...(missing.length ? [`In the schematic but not on the board: ${missing.join(", ")}.`] : [])].filter(Boolean).join("\n");
    return { ...r, text: `${r.proposal ? "Proposed" : "Updated"} the board from the schematic:\n${body}\n${r.text.split("\n")[0]}` };
  }

  /** Parts outside the outline (or `names`) in rows beside it, grouped by sheet, biggest first in each. */
  placeBySchematic(actor: Actor, names?: string[]): LayoutEditResult {
    const s = this.need();
    const db = s.db;
    const top = topCell(db);
    const ob = outlineBox(db);
    const inside = (n: string) => {
      const i = top.instances.find((x) => x.name === n)!;
      const b = instanceBox(db, i);
      return !!ob && !!b && b.x0 >= ob.x0 && b.x1 <= ob.x1 && b.y0 >= ob.y0 && b.y1 <= ob.y1;
    };
    const list = (names ?? top.instances.map((i) => i.name)).filter((n) => {
      const i = top.instances.find((x) => x.name === n);
      return i && !i.locked && (names ? true : !inside(n));
    });
    if (!list.length) return { rev: s.rev, text: "Every part is on the board already." };
    const bySheet = new Map<string, string[]>();
    for (const n of list) {
      const i = top.instances.find((x) => x.name === n)!;
      const sheet = i.pcb?.fields?.Sheetname ?? "/";
      bySheet.set(sheet, [...(bySheet.get(sheet) ?? []), n]);
    }
    const gap = 1_000_000;
    let y = ob ? ob.y0 : 0;
    const x0 = (ob ? ob.x1 : 0) + 5_000_000;
    const rowW = Math.max(60_000_000, ob ? ob.x1 - ob.x0 : 0);
    const ops: PlaceOp[] = [];
    for (const [, names2] of [...bySheet].sort(([a], [b]) => a.localeCompare(b))) {
      const items = names2.map((n) => {
        const i = top.instances.find((x) => x.name === n)!;
        const cell = db.cells.find((c) => c.name === i.cell)!;
        const b = cellBox(db, cell) ?? { x0: -500_000, y0: -500_000, x1: 500_000, y1: 500_000 };
        return { n, b };
      }).sort((a, b) => (b.b.x1 - b.b.x0) * (b.b.y1 - b.b.y0) - (a.b.x1 - a.b.x0) * (a.b.y1 - a.b.y0) || a.n.localeCompare(b.n, undefined, { numeric: true }));
      let x = x0, rowH = 0;
      for (const { n, b } of items) {
        const w = b.x1 - b.x0, h = b.y1 - b.y0;
        if (x > x0 && x + w > x0 + rowW) (x = x0, y += rowH + gap, rowH = 0);
        ops.push({ op: "move_to", name: n, at: { x: Math.round(x - b.x0), y: Math.round(y - b.y0) }, rotation: 0 });
        x += w + gap;
        rowH = Math.max(rowH, h);
      }
      y += rowH + 3 * gap;
    }
    // Texts travel with their parts (D0326); any left over pads or other texts are put by their parts.
    if (db.technology.kind === "pcb") ops.push({ op: "place_labels", names: list, only: "misplaced" });
    const r = this.apply(s, ops, prov(actor, this.host.now(), "place by schematic: unplaced parts beside the outline, grouped by sheet"), false, { actor, kind: "edit" });
    return { rev: r.rev, text: `Placed ${list.length} part${list.length === 1 ? "" : "s"} beside the outline in rows, grouped by sheet (${[...bySheet.keys()].join(", ")}). Drag them in, or ask for a placement proposal (propose_placement).` };
  }

  /** `made`: told the layout the ops give, before it is saved or proposed (which pours are filled for it, say). */
  edit(ops: PlaceOp[], actor: Actor, why?: string, force = false, made?: Made): LayoutEditResult {
    const s = this.need();
    if (actor.kind === "agent" && !this.host.direct(actor)) return this.proposeOps(s, ops, actor, why ?? "", made);
    return this.apply(s, ops, prov(actor, this.host.now(), why), force && actor.kind === "human", { actor, kind: "edit", made });
  }

  /**
   * Remove the open design's board (D0327): the layout database goes (and with it the board view's board),
   * the schematic stays. `moveFiles` moves its folders to the trash and returns the entry's id. One undo step.
   */
  remove(actor: Actor, moveFiles: () => string | undefined): LayoutEditResult {
    const s = this.state();
    if (!s) throw new Error("Open a cell first");
    const old = { db: s.db, proposals: s.proposals };
    const parts = s.db ? topCell(s.db).instances.length : 0, mark = this.change(s, actor);
    s.db = null;
    s.proposals = [];
    s.boardText = undefined;
    const trash = moveFiles();
    if (old.db) {
      s.undo.push({ ...mark, label: `remove the board (${parts} parts)`, forward: [], inverse: [], swap: { ...old, ...(trash ? { trash, files: true } : {}) } });
      s.redo = [];
    }
    s.rev++;
    this.host.changed(this.host.designId()!, s.rev, true);
    return { rev: s.rev, text: `Removed the board${old.db ? ` (${parts} parts)` : ""} by ${who(actor)}; the schematic stays.` };
  }

  /** The cell is called otherwise now (Qixi Q0084): its open layout goes on under that name. */
  rename(from: string, to: string): void {
    const s = this.designs.get(from);
    if (!s) return;
    this.designs.delete(from);
    this.designs.set(to, s);
    s.boardText = undefined; // the id is inside it
  }
  /** Forget what's held for a design (its files went to the trash or came back): read again from disk. */
  forget(designId: string): void {
    this.designs.delete(designId);
  }

  /** Undo or redo a whole-board step: swap the board with the one it replaced (D0327). */
  private unswap(s: DesignLayout, actor: Actor, redo: boolean): LayoutEditResult {
    this.change(s, actor);
    const b = (redo ? s.redo : s.undo).pop()!;
    const back = b.swap!;
    const cur = { db: s.db, proposals: s.proposals };
    if (back.trash) this.host.untrashBoard?.(back.trash, actor, !!back.files);
    s.db = back.db;
    s.proposals = back.proposals;
    s.boardText = undefined;
    // Back to no board (redo of a removal): its files go to the trash again.
    const trash = !s.db && cur.db ? this.host.trashBoard?.(actor, `${redo ? "redo" : "undo"}: ${b.label}`) : undefined;
    b.swap = { ...cur, ...(trash ? { trash, files: true } : {}) };
    (redo ? s.undo : s.redo).push(b);
    if (s.db) this.save(s, true);
    else {
      s.rev++;
      this.host.changed(this.host.designId()!, s.rev, true);
    }
    return { rev: s.rev, text: `${redo ? "Redid" : "Undid"}: ${b.label}` };
  }

  /** A change of the board by this actor begins: its number, for whoever takes it back. */
  private change(s: DesignLayout, actor: Actor | undefined): Pick<Batch, "by" | "n"> {
    this.host.still?.();
    const by = actor ? actorKey(actor) : "", n = Math.max(0, ...s.last.values()) + 1;
    s.last.set(by, n);
    return { by, n };
  }

  /** `own`: only a change of this very actor with nobody else's after it (an agent in a shared room, Qixi Q0572): the steps are everybody's. */
  undo(actor: Actor, redo = false, own = false): LayoutEditResult {
    const s0 = this.state();
    if (!s0) throw new Error("Open a cell first");
    const top = (redo ? s0.redo : s0.undo).at(-1);
    if (own) {
      const me = actorKey(actor), word = redo ? "redo" : "undo";
      if (!top) throw new Error(`There is nothing of yours to ${word} in this layout`);
      if (top.by !== me) throw new Error(`The last change to this layout isn't yours to ${word}: ${top.label}. Somebody else made it. Nothing was changed`);
      if ([...s0.last].some(([by, n]) => by !== me && n > top.n)) throw new Error(`Somebody else has changed this layout since your change (${top.label}), so it can't be ${redo ? "done again" : "taken back"} from here. Nothing was changed`);
    }
    if (top?.swap) return this.unswap(s0, actor, redo);
    const s = this.need();
    const b = (redo ? s.redo : s.undo).at(-1);
    if (!b) return { rev: s.rev, text: `Nothing to ${redo ? "redo" : "undo"}.` };
    const r = applyCommands(s.db, redo ? b.forward : b.inverse, prov(actor, this.host.now(), `${redo ? "redo" : "undo"}: ${b.label}`));
    this.change(s, actor);
    (redo ? s.redo : s.undo).pop();
    s.db = r.db;
    (redo ? s.undo : s.redo).push(b);
    this.log(s, actor, redo ? "redo" : "undo", `${redo ? "Redid" : "Undid"}: ${b.label}`);
    this.save(s, false, actor);
    return { rev: s.rev, text: `${redo ? "Redid" : "Undid"}: ${b.label}` };
  }

  /**
   * Ops as one proposal, kept or dropped whole, whoever asked: the autorouter's result and a Freerouting session
   * (D0282, D0284) are proposals for a person to look at, even when a person started them (D0041).
   */
  proposeWhole(ops: PlaceOp[], actor: Actor, why: string, opts: { stack?: boolean } = {}): LayoutEditResult {
    const s = this.need();
    // An agent in Auto (D0380, D0407): its route is kept as made, labelled AI and unverified; undoable.
    if (this.keeps(actor)) return this.keepAgent(s, ops, actor, why);
    const r = applyPlaceOps(s.db, ops, prov(actor, this.host.now(), why), { rules: this.rules });
    const problems = validateLayout(r.db);
    if (problems.length) throw new Error(`That would leave the layout broken: ${problems.slice(0, 3).join("; ")}`);
    // A whole route (the autorouter's, a Specctra session) replaces pending routes of its nets unless asked to stack (D0318).
    return this.addProposal(s, { id: this.host.newId(), by: actor, at: this.host.now(), why, parts: [], ops, opsStatus: "pending" }, why, opts.stack ? "stack" : "replace");
  }
  /**
   * Whether this actor's whole-board results (a route, a placement proposal, autoplace) are kept as made: an agent
   * whose person chose Auto (D0380, D0407). People's autoroute stays a proposal to look at (D0282).
   */
  keeps(actor: Actor): boolean {
    return actor.kind === "agent" && this.host.direct(actor);
  }

  /** An agent's ops kept as one undo step (Auto): AI-made, unverified until a person checks it (D0016). */
  private keepAgent(s: DesignLayout & { db: Layout }, ops: PlaceOp[], actor: Actor, why: string): LayoutEditResult {
    // Pending route proposals of the same nets are replaced by the kept route (one route per net, D0318).
    const nets = routedNets(ops);
    const replaced = nets.length ? s.proposals.filter((q) => q.opsStatus === "pending" && q.nets?.some((n) => nets.includes(n))) : [];
    for (const q of replaced) {
      q.opsStatus = "rejected";
      this.log(s, actor, "replaced", `Replaced ${describeProposal(q)} (${who(q.by)}'s, ${q.at.slice(0, 16)}) by a kept route of ${nets.join(", ")}`, { proposal: q.id, why: "superseded by a kept route (Auto)" });
    }
    const r = this.apply(s, ops, prov(actor, this.host.now(), why), false, { actor, kind: "edit" });
    const note = replaced.length ? `\nIt replaces the pending route proposal${replaced.length === 1 ? "" : "s"} ${replaced.map((q) => q.id.slice(0, 8)).join(", ")} (one route per net, D0318).` : "";
    return { ...r, kept: true, ...(replaced.length ? { replaced: replaced.map((q) => q.id) } : {}), text: `Kept (Agent changes: Auto): ${why}. AI-made, unverified until a person checks it; layout_undo takes it back.${note}\n${r.text}` };
  }

  /** Goes up with every change of the open design's board (callers cache by it). */
  rev(): number {
    return this.state()?.rev ?? 0;
  }

  /** An agent's ops as a proposal: placement ops become per-part ghosts, anything else is kept or dropped whole. */
  private proposeOps(s: DesignLayout & { db: Layout }, ops: PlaceOp[], actor: Actor, why: string, made?: Made): LayoutEditResult {
    const r = applyPlaceOps(s.db, ops, prov(actor, this.host.now(), why), { rules: this.rules });
    made?.(r.db);
    const placement = ops.every((o) => PLACEMENT_OPS.has(o.op));
    const id = this.host.newId();
    const at = this.host.now();
    if (placement) {
      const before = topCell(s.db), after = topCell(r.db);
      const parts: LayoutProposalPart[] = after.instances.flatMap((i) => {
        const o = before.instances.find((x) => x.name === i.name)!;
        if (o.at.x === i.at.x && o.at.y === i.at.y && o.rotation === i.rotation && o.pcb?.side === i.pcb?.side && o.mirror === i.mirror) return [];
        return [{ name: i.name, at: i.at, rotation: i.rotation, ...(i.pcb && i.pcb.side !== o.pcb?.side ? { side: i.pcb.side } : {}), why, status: "pending" as const }];
      });
      return this.addProposal(s, { id, by: actor, at, why, parts }, r.text.join("\n"));
    }
    return this.addProposal(s, { id, by: actor, at, why, parts: [], ops, opsStatus: "pending" }, r.text.join("\n"));
  }

  private addProposal(s: DesignLayout & { db: Layout }, p: LayoutProposal, text: string, sameNets: "replace" | "stack" = "stack"): LayoutEditResult {
    // Routes (D0318): the nets it routes, and its index-based removals by content (kept later, they still find their targets).
    const notes: string[] = [];
    const replaced: string[] = [];
    if (p.ops?.length) {
      const nets = routedNets(p.ops);
      if (nets.length) p.nets = nets;
      const t = opTargets(s.db, p.ops);
      if (t.some((x) => x)) p.targets = t;
      const overlap = nets.length ? s.proposals.filter((q) => q.opsStatus === "pending" && q.nets?.some((n) => nets.includes(n))) : [];
      if (overlap.length && sameNets === "replace") {
        for (const q of overlap) {
          q.opsStatus = "rejected";
          replaced.push(q.id);
          this.log(s, p.by, "replaced", `Replaced ${describeProposal(q)} (${who(q.by)}'s, ${q.at.slice(0, 16)}) by a new route of ${nets.join(", ")}`, { proposal: q.id, why: `superseded by proposal ${p.id}` });
        }
        notes.push(`It replaces the pending route proposal${overlap.length === 1 ? "" : "s"} ${overlap.map((q) => `${q.id.slice(0, 8)} (${q.nets!.join(", ")})`).join(", ")}: one route per net (D0318; stack: true keeps both).`);
      } else if (overlap.length) {
        p.stacksOn = overlap.map((q) => q.id);
        notes.push(`It stacks on the pending proposal${overlap.length === 1 ? "" : "s"} ${overlap.map((q) => `${q.id.slice(0, 8)} (${q.nets!.filter((n) => nets.includes(n)).join(", ")})`).join(", ")} for the same nets: keeping both is checked for shorts and asks before routing a net twice.`);
      }
    }
    if (p.parts.length) {
      const after = new Map(p.parts.map((x) => [x.name, { ...topCell(s.db).instances.find((i) => i.name === x.name)!, at: x.at, rotation: x.rotation }]));
      p.ratsnest = { before: ratsnestLength(ratsnest(s.db)) / 1e6, after: ratsnestLength(ratsnest(s.db, { override: after })) / 1e6 };
    }
    // A part in a new proposal replaces its pending ghost in older ones.
    const named = new Set(p.parts.map((x) => x.name));
    for (const q of s.proposals) {
      const gone = q.parts.filter((x) => x.status === "pending" && named.has(x.name)).map((x) => x.name);
      if (gone.length) this.log(s, p.by, "replaced", `Replaced the pending placement of ${gone.join(", ")} (${who(q.by)}'s) by a new one`, { proposal: q.id, why: `superseded by proposal ${p.id}` });
      q.parts = q.parts.filter((x) => x.status !== "pending" || !named.has(x.name));
    }
    s.proposals = [...s.proposals.filter((q) => q.parts.some((x) => x.status === "pending") || q.opsStatus === "pending"), p];
    this.log(s, p.by, "proposed", `Proposed ${describeProposal(p)}`, { why: p.why, proposal: p.id });
    this.save(s);
    const n = p.parts.length;
    return { rev: s.rev, proposal: p.id, ...(replaced.length ? { replaced } : {}), text: `Proposed (pending until a person keeps it: Ctrl+Enter keeps all, Ctrl+⌫ drops all, or per part in the board view): ${n ? `${n} part${n === 1 ? "" : "s"}` : "the change"}.${p.ratsnest ? ` Ratsnest ${p.ratsnest.before.toFixed(1)} → ${p.ratsnest.after.toFixed(1)} mm.` : ""}${notes.length ? `\n${notes.join("\n")}` : ""}\n${text}` };
  }

  /** An agent's (or the rule set's) own positions, in mm. */
  propose(parts: { name: string; at: { x: number; y: number }; rotation?: number; side?: "top" | "bottom"; why: string; rule?: string; from?: string[] }[], actor: Actor, why: string): LayoutEditResult {
    const s = this.need();
    const top = topCell(s.db);
    const list: LayoutProposalPart[] = parts.map((x) => {
      const i = top.instances.find((y) => y.name === x.name);
      if (!i) throw new Error(`No part "${x.name}" on the board`);
      if (i.locked) throw new Error(`${x.name} is locked`);
      if (x.side && !i.pcb) throw new Error(`${x.name} has no side (not a PCB footprint)`);
      return { name: x.name, at: { x: mmToNm(x.at.x), y: mmToNm(x.at.y) }, rotation: x.rotation ?? i.rotation ?? 0, ...(x.side && x.side !== i.pcb?.side ? { side: x.side } : {}), why: x.why, ...(x.rule ? { rule: x.rule } : {}), ...(x.from?.length ? { from: x.from } : {}), status: "pending" };
    });
    if (this.keeps(actor)) {
      // Auto (D0407): the positions are kept, each part's reason in the history line.
      const ops: PlaceOp[] = list.flatMap((x) => [{ op: "move_to" as const, name: x.name, at: x.at, rotation: x.rotation }, ...(x.side ? [{ op: "flip" as const, names: [x.name] }] : [])]);
      const r = this.keepAgent(s, ops, actor, `${why} (${list.map((x) => `${x.name}: ${x.why}`).join("; ")})`);
      return { ...r, text: `${r.text.split("\n")[0]}\n${list.map((x) => `${x.name} → (${x.at.x / 1e6}, ${x.at.y / 1e6}) mm, ${x.rotation}°${x.side ? `, ${x.side} side` : ""}: ${x.why}`).join("\n")}` };
    }
    return this.addProposal(s, { id: this.host.newId(), by: actor, at: this.host.now(), why, parts: list }, list.map((x) => `${x.name} → (${x.at.x / 1e6}, ${x.at.y / 1e6}) mm, ${x.rotation}°${x.side ? `, ${x.side} side` : ""}: ${x.why}`).join("\n"));
  }

  autoplace(actor: Actor, names?: string[], why?: string): LayoutEditResult {
    const s = this.need();
    const r = autoplace(s.db, this.hints(s.db), names ? { names } : {});
    if (!r.moves.length) return { rev: s.rev, text: r.text };
    const res = this.propose(r.moves.map((m) => ({ name: m.name, at: { x: m.at.x / 1e6, y: m.at.y / 1e6 }, rotation: m.rotation, why: m.why, rule: m.rule, ...(m.from ? { from: m.from } : {}) })), actor, why ?? "placement rule set (D0261): connectors to the edge, decoupling caps by their IC, short ratsnest");
    return { ...res, text: `${r.text}\n\n${res.text.split("\n")[0]}` };
  }

  /** What the rule set needs from the schematic and knowledge: connectors (and their Board Edge), decoupling caps (groups, else by nets). */
  private hints(db: Layout): AutoplaceHints {
    const project = this.host.project();
    const top = topCell(db);
    const names = new Set(top.instances.map((i) => i.name));
    const hints: Required<AutoplaceHints> = { connectors: [], decoupling: [] };
    const parts = project ? sketchParts(project) : [];
    for (const i of top.instances) {
      const part = parts.find((p) => p.ref === i.name);
      const edgeField = part && ["Board Edge", "Board edge", "Edge"].map((k) => part.symbol.fields[k]).find((v) => v?.trim())?.trim().toLowerCase();
      const edge = edgeField === "left" || edgeField === "right" || edgeField === "top" || edgeField === "bottom" ? edgeField : undefined;
      const lib = db.cells.find((c) => c.name === i.cell)?.libId ?? "";
      if (edge || /^Connector/i.test(lib) || /^(J|P|CN)\d/i.test(i.name)) hints.connectors.push({ name: i.name, ...(edge ? { edge } : {}), why: edge ? `its Board Edge field says ${edge}` : /^Connector/i.test(lib) ? `a connector footprint (${lib})` : "a connector designator" });
    }
    // Decoupling groups from knowledge (D0030); their distance from a fact on the group or the cap (quantity "distance").
    const refOf = (uuid: string) => {
      for (const doc of Object.values(project?.sheets ?? {})) for (const sym of doc.symbols) if (sym.uuid === uuid) return sym.annotations[0]?.reference ?? sym.fields.Reference;
      return undefined;
    };
    const facts = Object.values(project?.knowledge ?? {});
    const distanceFact = (ids: string[]) => facts.find((f) => f.expected && /distance|spacing|placement/i.test(f.expected.quantity) && f.expected.max !== undefined && "id" in f.target && ids.includes((f.target as { id: string }).id));
    const grouped = new Set<string>();
    for (const g of Object.values(project?.groups ?? {})) {
      if (!/decoupl|bypass/i.test(g.kind)) continue;
      const refs = [...new Set(g.members.flatMap((m) => ("id" in m && (m.type === "symbol" || m.type === "pin") ? [refOf(m.id)] : [])))].filter((r): r is string => !!r && names.has(r));
      const chip = refs.find((r) => /^(U|IC)\d/i.test(r));
      if (!chip) continue;
      for (const c of refs.filter((r) => /^C\d/i.test(r))) {
        const capUuid = g.members.find((m) => "id" in m && refOf(m.id) === c && m.type === "symbol");
        const f = distanceFact([g.uuid, ...(capUuid && "id" in capUuid ? [capUuid.id] : [])]);
        const max = f?.expected?.max;
        const nm = max !== undefined ? mmToNm(f!.expected!.unit === "cm" ? max * 10 : f!.expected!.unit === "mil" ? max * 0.0254 : max) : DEFAULT_DECOUPLING_NM;
        hints.decoupling.push({ cap: c, ic: chip, maxNm: nm, why: f ? `limit from the fact "${f.text.slice(0, 60)}"` : `limit (FITTED default: no distance fact on group "${g.name}")`, from: [g.uuid, ...(f ? [f.uuid] : [])] });
        grouped.add(c);
      }
    }
    // Caps with no group: one pad on ground, the other on a net an IC has (FITTED guess, said so).
    const netsOf = new Map(top.instances.map((i) => [i.name, new Set(i.pcb?.nets.filter((n): n is string => !!n))]));
    for (const i of top.instances) {
      if (!/^C\d/i.test(i.name) || grouped.has(i.name) || !i.pcb) continue;
      const nets = [...(netsOf.get(i.name) ?? [])];
      const gnd = nets.find((n) => /GND|VSS/i.test(n)), power = nets.find((n) => !/GND|VSS/i.test(n));
      if (!gnd || !power) continue;
      const ics = [...netsOf].filter(([n, ns]) => /^(U|IC|V)\d/i.test(n) && ns.has(power)).map(([n]) => n);
      if (ics.length === 1) hints.decoupling.push({ cap: i.name, ic: ics[0]!, maxNm: DEFAULT_DECOUPLING_NM, why: `limit (FITTED: no decoupling group; guessed from its nets ${power}/${gnd} and ${ics[0]}'s pin on ${power})` });
    }
    return hints;
  }

  /**
   * Keep or drop proposals (people; an agent only with the person's words). Keeping (D0318), in order: the
   * parts' moves, then each proposal's ops against the board as it is by then (index-based removals found by
   * content, `rebaseOps`). A route over nets the board already routes asks first (`ask`; again with `replace`
   * takes their old tracks and vias off, `stack` keeps both). A keep that shorts two nets is refused (`shorts`).
   * Every keep, drop and refusal goes in the layout history.
   */
  decide(actor: Actor, names: "all" | string[], decision: "accepted" | "rejected", opts: { proposal?: string; quote?: string; replace?: boolean; stack?: boolean }): LayoutEditResult {
    const s = this.need();
    if (actor.kind === "agent" && !opts.quote) throw new Error("Agents don't decide on proposals: only record the person's decision, with their words as quote");
    const person = actor.kind === "human" ? actor.id : (actor.onBehalfOf ?? "their person");
    // The decision is the person's; an agent only records it (D0016).
    const decider: Actor = actor.kind === "human" ? actor : { kind: "human", id: person };
    const recorded = actor.kind === "agent" ? ` (recorded by ${actor.model})` : "";
    const list = s.proposals.filter((p) => !opts.proposal || p.id === opts.proposal);
    if (!list.length) throw new Error(opts.proposal ? `No proposal ${opts.proposal}` : "No pending proposal");
    const parts = list.flatMap((p) => p.parts.filter((x) => x.status === "pending" && (names === "all" || names.includes(x.name))).map((x) => ({ p, x })));
    const whole = names === "all" ? list.filter((p) => p.opsStatus === "pending") : [];
    if (!parts.length && !whole.length) return { rev: s.rev, text: "Nothing pending to decide." };
    const touched = [...new Set([...parts.map((q) => q.p), ...whole])];
    const by = [...new Set(touched.map((p) => who(p.by)))];
    const why = `${by.join(", ")}'s proposal, ${decision === "accepted" ? "kept" : "dropped"} by ${person}${opts.quote ? ` ("${opts.quote}")` : ""}`;
    const decidedText = [...parts.map((q) => q.x.name), ...(whole.length ? ["the change"] : [])];
    const mark = () => {
      for (const { x } of parts) {
        x.status = decision;
        x.decidedBy = person;
        if (opts.quote) x.quote = opts.quote;
      }
      for (const p of whole) p.opsStatus = decision;
      s.proposals = s.proposals.filter((p) => p.parts.some((x) => x.status === "pending") || p.opsStatus === "pending");
    };
    const logAll = (kind: "kept" | "dropped", extra = "") => {
      for (const p of touched) {
        const mine = parts.filter((q) => q.p === p).map((q) => q.x.name);
        const what = whole.includes(p) ? describeProposal(p) : `${mine.join(", ")} of ${who(p.by)}'s placement`;
        this.log(s, decider, kind, `${kind === "kept" ? "Kept" : "Dropped"} ${what} (${who(p.by)}'s proposal)${extra}${recorded}`, { proposal: p.id, why: p.why, ...(opts.quote ? { quote: opts.quote } : {}) });
      }
    };
    if (decision === "rejected") {
      mark();
      logAll("dropped");
      this.save(s);
      return { rev: s.rev, text: `Dropped ${decidedText.join(", ")} (${why}).` };
    }

    // Keep: build the ops in order on a working copy, then check it.
    const p0 = prov(touched[0]!.by, this.host.now(), why);
    let cur = s.db;
    const all: PlaceOp[] = [];
    const step = (ops: PlaceOp[]) => {
      if (!ops.length) return;
      cur = applyPlaceOps(cur, ops, p0, { rules: this.rules }).db;
      all.push(...ops);
    };
    const moves: PlaceOp[] = [];
    for (const { x } of parts) {
      const i = topCell(cur).instances.find((q) => q.name === x.name);
      if (!i) continue;
      if (x.side && i.pcb && i.pcb.side !== x.side) moves.push({ op: "flip", names: [x.name] });
      moves.push({ op: "move_to", name: x.name, at: x.at, rotation: x.rotation });
    }
    step(moves);
    // Texts travel with their parts (D0326); any left over pads or other texts are put by their parts.
    const placed = moves.flatMap((o) => (o.op === "move_to" ? [o.name] : []));
    if (placed.length && cur.technology.kind === "pcb") step([{ op: "place_labels", names: placed, only: "misplaced" }]);
    const asks = new Set<string>();
    const notes: string[] = [];
    let missing = 0;
    for (const p of whole) {
      const nets = p.nets ?? routedNets(p.ops ?? []);
      let r = rebaseOps(cur, p.ops ?? [], p.targets);
      const over = alreadyRouted(cur, nets.filter((n) => !removesRoute(cur, r.ops, n)));
      if (over.length && !opts.replace && !opts.stack) {
        for (const n of over) asks.add(n);
        continue;
      }
      if (over.length && opts.replace) {
        const un = unrouteOps(cur, over);
        step(un);
        notes.push(`took the old route of ${over.join(", ")} off first (${un.length} tracks and vias)`);
        // Its own removals of those nets' old copper are done by now.
        r = rebaseOps(cur, p.ops ?? [], p.targets);
      } else {
        if (over.length) notes.push(`kept as a second route of ${over.join(", ")} (stack)`);
        missing += r.missing;
      }
      step(r.ops);
    }
    if (asks.size) {
      const nets = [...asks];
      const text = `Nothing kept yet: the board already routes ${nets.join(", ")}, so this would route ${nets.length === 1 ? "it" : "them"} a second time. Replace the existing route for ${nets.join(", ")}? (Decide again with replace: true to take the old tracks and vias off first, or stack: true to keep both.)`;
      return { rev: s.rev, text, ask: { nets, text } };
    }
    const shorts = newShorts(s.db, cur);
    if (shorts.length) {
      const words = shorts.slice(0, 4).map((x) => `${x.nets.join(" and ")} on ${x.layer} at (${(x.at.x / 1e6).toFixed(2)}, ${(x.at.y / 1e6).toFixed(2)}) mm`).join("; ");
      const text = `Not kept: it would short ${words}${shorts.length > 4 ? ` and ${shorts.length - 4} more` : ""}. Drop one of the routes, or route again (one route per net).`;
      for (const p of touched) this.log(s, decider, "refused", `Refused to keep ${describeProposal(p)} (${who(p.by)}'s): it would short ${words}${recorded}`, { proposal: p.id });
      this.save(s);
      return { rev: s.rev, text, shorts };
    }
    mark();
    // The change is the agent's (origin ai), the decision the person's (D0016).
    if (all.length) this.apply(s, all, p0, false, { actor: decider });
    else this.save(s);
    logAll("kept", notes.length ? `; ${notes.join("; ")}` : "");
    if (missing) notes.push(`${missing} of its removals were already gone`);
    return { rev: s.rev, text: `Kept ${decidedText.join(", ")} (${why}).${notes.length ? ` ${notes.join("; ")}.` : ""}` };
  }

  /** The board and its parts' 3D shapes as one STEP assembly (Q0593). */
  async exportStep(): Promise<Methods["layout.exportStep"]["result"]> {
    const s = this.need(), folder = this.host.folder();
    if (!folder || !this.host.step) throw new Error("No knowledge base folder to write into");
    if (s.db.technology.kind !== "pcb") throw new Error("Only a circuit board has a 3D shape to export");
    const name = (this.host.project()?.rootFile ?? "board.kicad_sch").replace(/\.kicad_sch$/, "").split("/").pop()!;
    const made = await this.host.step(boardFromLayout(s.db), name), file = join(exportsDirOf(folder, "layout"), `${name}.step`);
    made.write(file);
    const without = made.without, say = without.length ? ` Without a shape: ${without.slice(0, 8).map((w) => `${w.ref} (${w.why})`).join("; ")}${without.length > 8 ? ` and ${without.length - 8} more` : ""}.` : "";
    return { file, parts: made.parts, without, text: `Wrote ${file}: the board with ${made.parts} part${made.parts === 1 ? "" : "s"}, each under its designator.${say}${made.notes.length ? ` ${made.notes.join(". ")}.` : ""}` };
  }

  /** The database as `.kicad_pcb`, optionally checked by `kicad-cli pcb drc`. */
  async exportKicad(drc: boolean): Promise<Methods["layout.exportKicad"]["result"]> {
    const s = this.need();
    const folder = this.host.folder();
    if (!folder) throw new Error("No knowledge base folder to write into");
    const out = exportsDirOf(folder, "layout");
    mkdirSync(out, { recursive: true });
    const name = `${(this.host.project()?.rootFile ?? "board.kicad_sch").replace(/\.kicad_sch$/, "").split("/").pop()}.kicad_pcb`;
    // What each part shows in 3D goes with it, its file beside the project where KiCad hasn't it (Q0593).
    const fps = boardFromLayout(s.db).footprints, shown = shapesForKicad(out, (await this.host.models?.(fps))?.models ?? []), nth = new Map<string, number>();
    // Two parts may have one designator ("REF**"): the first of it on the board is the first in the file.
    const byName = new Map(fps.map((f, i) => { const k = (nth.get(f.refdes) ?? 0) + 1; nth.set(f.refdes, k); return [`${f.refdes}#${k}`, shown[i]] as const; }));
    const { text, warnings } = writeKicadPcb(s.db, { title: name, models: (ref, k) => asBoardModels(byName.get(`${ref}#${k}`)) });
    const file = join(out, name);
    writeFileSync(file, text);
    // Library parts' own footprints go beside the board, so KiCad finds them by their library (D0556).
    writePartFootprints(out, [...new Set(s.db.cells.flatMap((c) => footprintLibId(c) ?? []).filter(isPartFootprint))], (id) => this.host.partFootprint?.(id), (id) => shown.find((m, i) => m && fps[i]!.libId === id));
    // KiCad fills zones itself, but what it opens has the copper as it stands here.
    const { bad, unsure, changed, placed } = pourProblems(s.db, pourStates(s.db, this.host.designId()!));
    if (bad.length || unsure.length || changed.length) warnings.push([...bad, ...unsure, ...changed, "The file has the pours as they are: fill the zones in KiCad (B there), or refill them here and export again."].join(" "));
    if (placed.length) warnings.push(placed.join(" "));
    // The rules go with it (D0408): the design's layout rules (D0093) and the technology's fab minimums, so kicad-cli's
    // DRC checks what Zhinü's did. What KiCad can't express is said in the warnings.
    if (s.db.technology.kind === "pcb") {
      const project = this.host.project();
      const base = name.replace(/\.kicad_pcb$/, "");
      const layoutRules = project ? layoutRuleFiles(project, {}) : undefined;
      const tech = technologyKicadRules(s.db.technology);
      const pro = JSON.parse(layoutRules?.pro ?? "{}") as { board?: { design_settings?: { rules?: Record<string, number> } }; meta?: Record<string, unknown> };
      pro.board = { ...pro.board, design_settings: { ...pro.board?.design_settings, rules: { ...pro.board?.design_settings?.rules, ...tech.setup } } };
      pro.meta = { filename: `${base}.kicad_pro`, version: 3, ...pro.meta };
      writeFileSync(join(out, `${base}.kicad_pro`), `${JSON.stringify(pro, null, 2)}\n`);
      const dru = druWithTechnology(layoutRules?.dru, tech.dru);
      if (dru.trim() !== "(version 1)") writeFileSync(join(out, `${base}.kicad_dru`), dru);
      for (const n of tech.notCarried) warnings.push(`Technology rule not in the KiCad rules: ${n}`);
    }
    if (!drc) return { file, warnings };
    const report = join(out, `${name}.drc.json`);
    // A throwaway KiCad config (batch 41 f1); $ZHINU_KICAD_CLI as before.
    const ran = await runKicadCli(["pcb", "drc", "--format", "json", "--severity-all", "-o", report, file], { timeout: 120_000 }).then(() => true, () => existsSync(report));
    if (!ran || !existsSync(report)) return { file, warnings, drc: { ran: false, violations: 0, unconnected: 0, byType: {}, text: "kicad-cli isn't installed or didn't run" } };
    const d = JSON.parse(readFileSync(report, "utf8")) as { violations: { type: string; severity: string }[]; unconnected_items: unknown[] };
    const byType: Record<string, number> = {};
    for (const v of d.violations) byType[`${v.severity} ${v.type}`] = (byType[`${v.severity} ${v.type}`] ?? 0) + 1;
    return { file, warnings, drc: { ran: true, violations: d.violations.length, unconnected: d.unconnected_items.length, byType, text: `kicad-cli pcb drc: ${d.violations.length} violations (${Object.entries(byType).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}), ${d.unconnected_items.length} unconnected${d.unconnected_items.length ? " (not routed yet)" : ""}.` } };
  }
}

type LayoutMethod = Extract<keyof Methods, `layout.${"get" | "start" | "edit" | "placeBySchematic" | "syncNets" | "placeCells" | "updateCells" | "undo" | "redo" | "autoplace" | "propose" | "decide" | "exportKicad" | "history" | "setTechnology" | "technologies" | "exportStep"}`>;
type Handlers = { [M in LayoutMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

export function layoutEditHandlers(ed: LayoutEditor): Handlers {
  return {
    "layout.get": () => ed.get(),
    "layout.start": ({ from, technology, size, replace }, c) => ed.start(from, c.actor, { ...(technology ? { technology } : {}), ...(size ? { size } : {}), ...(replace ? { replace } : {}) }),
    "layout.edit": ({ ops, why, force }, c) => ed.edit(ops, c.actor, why, force),
    "layout.setTechnology": ({ technology, layers, why }, c) => ed.setTechnology(c.actor, { ...(technology ? { technology } : {}), ...(layers !== undefined ? { layers } : {}), ...(why ? { why } : {}) }),
    "layout.technologies": () => ed.technologies(),
    "layout.placeBySchematic": ({ names }, c) => ed.placeBySchematic(c.actor, names),
    "layout.syncNets": ({ why, keepRemoved }, c) => ed.syncNets(c.actor, why, keepRemoved),
    "layout.placeCells": (p, c) => ed.placeCells(c.actor, p),
    "layout.updateCells": (p, c) => ed.updateCells(c.actor, p),
    "layout.undo": (_p, c) => ed.undo(c.actor, false, askedInRoom(c.actor)),
    "layout.redo": (_p, c) => ed.undo(c.actor, true, askedInRoom(c.actor)),
    "layout.autoplace": ({ names, why }, c) => ed.autoplace(c.actor, names, why),
    "layout.propose": ({ parts, why }, c) => ed.propose(parts, c.actor, why),
    "layout.decide": ({ proposal, names, decision, quote, replace, stack }, c) => ed.decide(c.actor, names, decision, { ...(proposal ? { proposal } : {}), ...(quote ? { quote } : {}), ...(replace ? { replace } : {}), ...(stack ? { stack } : {}) }),
    "layout.history": () => ed.history(),
    "layout.exportKicad": ({ drc }) => ed.exportKicad(!!drc),
    "layout.exportStep": () => ed.exportStep(),
  };
}

/** Session methods that change the design (D0069). */
export const LAYOUT_EDIT_CAPABILITIES = ["layout.start", "layout.setTechnology", "layout.edit", "layout.placeBySchematic", "layout.syncNets", "layout.placeCells", "layout.updateCells", "layout.undo", "layout.redo", "layout.autoplace", "layout.propose", "layout.decide", "layout.exportKicad", "layout.exportStep"];
