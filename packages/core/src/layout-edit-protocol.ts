/**
 * Session methods of Zhinü's own layout editor (D0236 step 2, D0260, D0261): the layout database
 * (`@zhinu/board` layout/model.ts) as the design's board, edited by commands (D0004) that people,
 * the GUI and agents call alike. Agents' edits are proposals (ghosts with Keep / Drop, D0041) unless
 * the person lets their agent edit directly (prefs.agentEdits, D0041).
 *
 * Stored in the design's folder: `layout/layout.json` (the database) and `layout/proposals.json`.
 */
import type { Layout, NmPoint, PlaceOp, RefreshFinding, Technology, TechProposal } from "@zhinu/board";
import type { Actor } from "./provenance.ts";

/** One part of an agent's placement proposal: where it would go. */
export interface LayoutProposalPart {
  name: string;
  at: NmPoint;
  rotation: number;
  /** PCB: the side it would be on (a flip). */
  side?: "top" | "bottom";
  /** The rule and the reason, in words (D0016: why is part of provenance). */
  rule?: string;
  why: string;
  /** Knowledge it rests on (fact or group uuids). */
  from?: string[];
  status: "pending" | "accepted" | "rejected";
  decidedBy?: string;
  /** The person's words, when an agent recorded their decision. */
  quote?: string;
}

export interface LayoutProposal {
  id: string;
  by: Actor;
  at: string;
  why: string;
  /** Placement: per-part ghosts with Keep / Drop each. */
  parts: LayoutProposalPart[];
  /** Anything else (shapes, vias, locks): kept or dropped as a whole. */
  ops?: PlaceOp[];
  opsStatus?: "pending" | "accepted" | "rejected";
  /** Ratsnest length (mm) before and after, when the proposal is a placement. */
  ratsnest?: { before: number; after: number };
  /** Nets its tracks and vias route (batch 14 item 2, D0318): what a later route proposal replaces or stacks on. */
  nets?: string[];
  /** Per op, a fingerprint of what an index-based removal takes off (`@zhinu/board` opTargets), so a later keep finds it by content. */
  targets?: (string | null)[];
  /** Pending proposals this one was made on top of, for the same nets (it stacks on them rather than replacing them). */
  stacksOn?: string[];
}

/** One layout change in the design's history (batch 14 item 2, D0318): `layout/history.jsonl`, one JSON line each. */
export interface LayoutHistoryEntry {
  /** 1, 2, 3… in the design's layout history. */
  n: number;
  at: string;
  actor: Actor;
  kind: "edit" | "start" | "undo" | "redo" | "derived" | "proposed" | "replaced" | "kept" | "dropped" | "refused";
  text: string;
  why?: string;
  proposal?: string;
  /** The person's words, when an agent recorded their decision. */
  quote?: string;
}

/** Two nets' copper touching: why a keep was refused. */
export interface LayoutShortInfo {
  nets: [string, string];
  layer: string;
  at: NmPoint;
  text: string;
}

export interface LayoutState {
  designId: string;
  /** null: the design has no board of its own yet (layout.start makes one). */
  layout: Layout | null;
  proposals: LayoutProposal[];
  /** Goes up with every change. */
  rev: number;
  /** What Undo / Redo would do, in words; absent when there's nothing. */
  undo?: string;
  redo?: string;
  /** Pours whose copper is older than the layout, missing, or can't be told, in words (batch 47): fab files are refused with the first two. Absent: all are as they should be. */
  pours?: string;
  /** The parts that are cells of their own, and how the layout of each stands on this board (D0541). Absent: none. */
  cells?: CellLayoutPart[];
  /** In words, the placed ones that aren't what their originals hold any more. Absent: all are. */
  cellsOld?: string;
  /** In words, the parts an older version flipped with wrong pads: corrected as the layout was read, or to be looked at. Until the next save. */
  flips?: string;
}

/** A part of the schematic that is a cell, whose layout can be placed in this one as a block (D0541). */
export interface CellLayoutPart {
  part: string;
  /** The cell's name. */
  cell: string;
  /** `cannot`: not placed, and `why` it can't be. `old`: placed, and `why` it is out of date. `unknown`: placed, its original can't be read. */
  state: "not placed" | "cannot" | "current" | "old" | "unknown";
  why?: string;
  /** With `old`: it is as its original, and a cell's layout inside that one has changed since: it is updated there first. */
  inside?: boolean;
}

export interface LayoutEditResult {
  rev: number;
  /** One line per op (mm), or the proposal made. */
  text: string;
  /** Set when the edit became a proposal (an agent's, D0041). */
  proposal?: string;
  /** An agent's whole-board result (route, placement) kept as made: its person chose Auto (D0380, D0407). */
  kept?: boolean;
  shapeIds?: string[];
  /** Pending proposals the new one replaced (same nets, D0318). */
  replaced?: string[];
  /** Nothing was kept: the route would go over copper that already routes these nets. Ask the person, then decide again with `replace` (take the old route off) or `stack` (keep both). */
  ask?: { nets: string[]; text: string };
  /** Nothing was kept: keeping would short these nets (D0318). */
  shorts?: LayoutShortInfo[];
}

/** A technology in a list (D0410). */
export interface TechnologySummary {
  id: string;
  name: string;
  kind: string;
  copper: number;
  stackup?: string;
  /** "kb": a file in the knowledge base's technologies/ ("workspace" before D0467). */
  where: "shipped" | "kb";
  /** A workspace copy that takes the place of a shipped technology with the same id. */
  replacesShipped?: boolean;
  /**
   * A copy of a shipped file (a knowledge base is seeded with them, D0449): the shipped id and version it was copied
   * from, whether its rules were edited since, the version Zhinü ships now when that is newer, and `differs` when
   * Zhinü's file now differs from what was copied (review it: `technology_get`).
   */
  shipped?: { id: string; version: number; edited: boolean; newer?: number; differs?: boolean };
  rules: number;
  /** When the rules were last checked against their sources (oldest source), days ago, and the line fab exports print. */
  checked: { date?: string; days?: number; stale: boolean; line: string };
  openProposals: number;
  /** A full PDK it is pinned to (Qixi Q0010: pinned, not copied) and whether this machine has it, else where to get it. */
  pin?: { name: string; version: string; url?: string };
  pdk?: { installed: boolean; path?: string; where: string };
}

/** A technology of a kind the layout doesn't read (Qixi Q0010): read by the tool that knows its kind (Niulang: sheet-metal). */
export interface OtherTechnologySummary {
  id: string;
  name: string;
  kind: string;
  where: "shipped" | "kb";
  version?: number;
  path?: string;
}

/** One difference between a seeded copy and the technology Zhinü ships now (D0466): a rule, a layer, or a setting (name, stackup, sources, …). */
export interface TechnologyChange {
  part: "rule" | "layer" | "setting";
  id: string;
  change: "added" | "removed" | "changed";
  /** In words, lengths in the technology's unit: "rule via-drill: min 0.3 mm → 0.2 mm". */
  text: string;
}

/** A seeded copy against the version Zhinü ships now, and whether it was taken (D0466). */
export interface TechnologyUpdateAnswer {
  id: string;
  /** The shipped version the copy was made from, and the version Zhinü ships now. */
  from: number;
  to: number;
  /** The copy's rules were changed in this knowledge base since it was copied (taking the new version replaces those changes). */
  edited: boolean;
  /** The copy against the shipped file now: what taking it would change (empty: nothing to take). */
  changes: TechnologyChange[];
  taken: boolean;
  /** The workspace file (relative), when taken. */
  path?: string;
  text: string;
}

export interface LayoutEditMethods {
  "layout.get": { params: Record<string, never>; result: LayoutState };
  /**
   * Make the design's own board (D0260). "board": from its attached or KiCad board (the importer's database);
   * "schematic": every part with a footprint, placed in rows beside an outline (place by schematic), nets from the
   * schematic; "blank": an empty cell in a technology (`jlc-2layer-1.6mm`, `gf180mcu`). Refuses to replace one
   * unless `replace`.
   */
  "layout.start": { params: { from: "board" | "schematic" | "blank"; technology?: string; /** mm, for "schematic"/"blank" on a PCB: outline size. */ size?: { w: number; h: number }; replace?: boolean }; result: LayoutEditResult };
  /**
   * Change the board's technology (D0322): by id (`jlc-4layer-1.6mm`) or by copper layer count (`layers: 4`: the same
   * fab's board with that many). One undo step; an agent's is a proposal unless its person allows direct edits. Going
   * up adds empty inner layers; going down is refused while they have copper (the message says what's there). The
   * design's layout settings (layer count, dielectric to the plane, inner copper) follow the technology.
   */
  "layout.setTechnology": { params: { technology?: string; layers?: number; why?: string }; result: LayoutEditResult };
  /** The technologies a layout can be made in (id, name, kind, copper layers, stackup name). */
  "layout.technologies": { params: Record<string, never>; result: { technologies: { id: string; name: string; kind: string; copper: number; stackup?: string }[] } };
  /**
   * Technology files (D0410–D0413): Zhinü's shipped ones (JLC 2 / 4 / 6 layer, GF180MCU) and the workspace's own
   * (`technologies/<id>.tech.json`, D0449; before it `common/technologies/`; a copy with a shipped id used in its place), each with when its rules
   * were last checked against their sources and its open proposals.
   */
  /** `others` (Qixi Q0010): technologies of kinds the layout doesn't read (sheet-metal, …): listed, never offered to a layout. */
  "layout.technology.list": { params: Record<string, never>; result: { technologies: TechnologySummary[]; others?: OtherTechnologySummary[] } };
  /** One technology: its data, its file's text, where it is, its open and decided proposals. */
  "layout.technology.get": { params: { id: string }; result: { technology: Technology; text: string; where: "shipped" | "kb"; path?: string; proposals: TechProposal[]; checked: TechnologySummary["checked"] } };
  /**
   * Make a workspace technology (D0410): a copy of `from` (a shipped or workspace one) as `id` (default: the same id,
   * the workspace's copy then used in its place), or `text`, a whole technology file (people, and agents whose person
   * applies agent changes at once; otherwise propose rule changes with layout.technology.propose). Refuses to write
   * over a workspace technology unless `replace`.
   */
  "layout.technology.save": { params: { id?: string; from?: string; name?: string; text?: string; replace?: boolean; why?: string }; result: { technology: TechnologySummary; path: string; text: string } };
  /**
   * A technology from KiCad rules (D0411): a `.kicad_dru` and / or `.kicad_pro` (a path on this computer, or the text),
   * the layers from `base` (default jlc-2layer-1.6mm). Each rule cites its KiCad text; what can't be a record is
   * listed (it stays a KiCad rule). Saved in the workspace as `id`.
   */
  "layout.technology.importKicad": { params: { id: string; name: string; base?: string; dru?: { path?: string; text?: string; name?: string }; pro?: { path?: string; text?: string; name?: string }; url?: string; replace?: boolean }; result: { technology: TechnologySummary; path: string; notCarried: string[]; text: string } };
  /**
   * Propose rule changes to a technology (D0411): an agent reading a fab's capability page gives each change with the
   * line it quotes. Kept at once (labelled AI, unverified) when its person's Agent changes is "Auto"
   * (D0380); otherwise open until a person keeps or rejects them. A shipped technology gets a workspace copy first.
   */
  "layout.technology.propose": { params: { id: string; changes: { op: "set" | "add" | "remove"; rule: string; min?: number; max?: number; newRule?: unknown; quote?: string; source?: string; why: string }[] }; result: { proposals: TechProposal[]; kept: number; open: number; path: string; text: string } };
  /** Keep or reject an open proposal (people). */
  "layout.technology.decide": { params: { id: string; proposal: string; keep: boolean; note?: string }; result: { proposal: TechProposal; path: string; text: string } };
  /**
   * Refresh check (D0412): read the technology's source again (`text`: the page's text as the agent read it in the
   * browser, else fetched from the source's URL when online) and compare each cited rule's line. Differences become
   * proposals (kept per the Agent changes setting, as layout.technology.propose); the source's checked date moves
   * to today. A shipped technology gets a workspace copy to hold them.
   */
  "layout.technology.refresh": { params: { id: string; source?: string; text?: string }; result: { findings: RefreshFinding[]; proposals: TechProposal[]; checked: string; path: string; text: string } };
  /**
   * Record a fab's review of a real order against a rule (D0413, people only, D0016): passed (made at this value),
   * queried or failed, the order number, the tightest value the order had.
   */
  "layout.technology.review": { params: { id: string; rule: string; order: string; result: "passed" | "queried" | "failed"; at?: number; note?: string; date?: string }; result: { rule: string; reviews: number; path: string } };
  /**
   * A seeded copy (D0449) against the version Zhinü ships now (D0466, batch 25 c5): the differences, rule by rule.
   * With `take`, the copy becomes Zhinü's file, whole (its order reviews, D0413, kept on the rules that are still
   * there; its proposals kept as they were): people, and agents whose person applies agent changes at once. A copy
   * edited here is replaced only with `replaceEdits`. Boards keep their own copy (D0248): nothing on a board changes.
   */
  "layout.technology.update": { params: { id: string; take?: boolean; replaceEdits?: boolean }; result: TechnologyUpdateAnswer };
  /** Apply placement ops (`@zhinu/board` PlaceOp, nm) as one undo step. `direct`: an agent's edit applied now when its person allows direct edits. */
  "layout.edit": { params: { ops: PlaceOp[]; why?: string; force?: boolean }; result: LayoutEditResult };
  /** Place unplaced parts (those outside the outline) in rows beside it, grouped by sheet (place by schematic, D0260). */
  "layout.placeBySchematic": { params: { names?: string[] }; result: LayoutEditResult };
  /**
   * The board's pad nets from the schematic again (batch 21 item H, D0409; KiCad's Update PCB from Schematic, nets
   * only): each footprint's pads take the nets of the schematic pins of the same number. One undo step; an agent's
   * follows its person's Agent changes setting. Tracks keep their nets (the DRC then shows what no longer fits).
   */
  "layout.syncNets": { params: { why?: string; keepRemoved?: boolean }; result: LayoutEditResult };
  /**
   * Place the layouts of cells that are parts of the schematic, each as one block beside the outline or at `at` (mm, its
   * middle; one part only), turned by `rotation` (D0541). `parts`: default every one that isn't placed yet. One undo
   * step; an agent's follows its person's Agent changes setting. Refused, with the reason, when one can't be placed.
   */
  "layout.placeCells": { params: { parts?: string[]; at?: { x: number; y: number }; rotation?: number; why?: string }; result: LayoutEditResult };
  /** Bring placed layouts of cells up to date with their originals and the schematic, in place (D0541). `parts`: default every one that is out of date. */
  "layout.updateCells": { params: { parts?: string[]; why?: string }; result: LayoutEditResult };
  "layout.undo": { params: Record<string, never>; result: LayoutEditResult };
  "layout.redo": { params: Record<string, never>; result: LayoutEditResult };
  /** The placement rule set (D0261) as a proposal: connectors to the edge, decoupling caps by their IC's pin, short ratsnest. */
  "layout.autoplace": { params: { names?: string[]; why?: string }; result: LayoutEditResult };
  /** Propose part positions (mm, an agent's own placement): ghosts until a person keeps them. */
  "layout.propose": { params: { parts: { name: string; at: { x: number; y: number }; rotation?: number; side?: "top" | "bottom"; why: string }[]; why: string }; result: LayoutEditResult };
  /** Keep or drop proposed parts (people; an agent only with the person's words in `quote`). `names`: "all" or some parts; `proposal`: which (default: every pending one). */
  "layout.decide": { params: { proposal?: string; names: "all" | string[]; decision: "accepted" | "rejected"; quote?: string; /** Keeping a route over nets the board already routes: take their old tracks and vias off first. */ replace?: boolean; /** …or keep both routes (still refused if it shorts). */ stack?: boolean }; result: LayoutEditResult };
  /** The design's layout history (D0318): every layout edit, proposal, keep and drop, oldest first. */
  "layout.history": { params: Record<string, never>; result: LayoutHistoryEntry[] };
  /** Write the database as a `.kicad_pcb` (kicad-io writeKicadPcb) into the design's exports/, and optionally run `kicad-cli pcb drc` on it. */
  /** The board with its parts' 3D shapes as one STEP assembly, in exports/layout (Q0593). `without`: parts with no shape, and why. */
  "layout.exportStep": { params: Record<string, never>; result: { file: string; parts: number; without: { ref: string; why: string }[]; text: string } };
  "layout.exportKicad": { params: { drc?: boolean }; result: { file: string; warnings: string[]; drc?: { ran: boolean; violations: number; unconnected: number; byType: Record<string, number>; text: string } } };
}

export interface LayoutEditEvents {
  /** The design's own board changed (an edit, undo, a proposal). */
  layout: { designId: string; rev: number };
}
