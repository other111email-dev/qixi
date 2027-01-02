/**
 * Deleting files, folders and a design's board, for people and agents (batch 14 item 10, D0327): the
 * session methods and the trash records (`zhinu-trash/1`, new in batch 14, D0013). Paths are relative to
 * the workspace unless `root: "design"` says relative to the open design's folder.
 */

/** What was deleted in a private knowledge base of a server with sign-in is erased this many days later (Qixi Q0590). Ben's number. */
export const TRASH_DAYS = 30;

/** Who did it (D0016): a person by handle, an agent by model id for its person. */
export interface TrashWho {
  by: string;
  origin: "human" | "ai";
  agent?: string;
  provider?: string;
  onBehalfOf?: string;
}

/** One file that points at something being deleted. */
export interface DeleteLink {
  /** The file that links (relative to the workspace). */
  from: string;
  title?: string;
  /** "link": breaks; "mention": a name in text, stays as text. */
  via: "link" | "mention";
  rel: string;
  /** What it points at, among the deleted paths. */
  to: string;
}

/** What a delete would touch, shown before it happens. */
export interface DeleteReport {
  paths: string[];
  /** Every path can be made again (exports, derived/, index, caches; not simulation runs, which are records since Q0016). */
  derived: boolean;
  links: DeleteLink[];
  /** Units built from a design being deleted (D0115): their records stay, pointing at the trash. Warns (D0108's warn-vs-block is open). */
  units: string[];
  /** Nodes of an owned kind (`_kb/ownership.md`, D0111) among what goes. */
  owned: { path: string; kind: string; owner?: string }[];
  mode: "warn" | "block";
  /** Designs open now that close. */
  open: string[];
  /** What goes, counted (batch 31 f10, Q0017; additive): files, bytes, cells (folders holding `views/` or `cell.json`). */
  files?: number;
  bytes?: number;
  cells?: number;
  /** Big enough that the person types its name before Delete is enabled: more than one cell, or more than 50 files. */
  needsName?: boolean;
  /** The report in words. */
  text: string;
}

export interface TrashEntry extends TrashWho {
  format: "zhinu-trash/1";
  id: string;
  paths: string[];
  at: string;
  why?: string;
  derived: boolean;
  bytes: number;
  links?: DeleteLink[];
  units?: string[];
  /** A design's board removed by layout.remove (its design id). */
  board?: string;
  /** The agent proposal this came from, and who kept it. */
  proposal?: string;
  decidedBy?: { by: string; at: string; quote?: string };
  restored?: { by: string; origin: "human" | "ai"; at: string; how?: "undo" };
}

export interface DeleteProposal extends TrashWho {
  format: "zhinu-trash/1";
  id: string;
  status: "pending" | "accepted" | "rejected";
  paths: string[];
  at: string;
  why?: string;
  report: DeleteReport;
  /** layout.remove proposed: the design whose board goes. */
  board?: string;
  decision?: { by: string; at: string; quote?: string; trash?: string };
}

export type DeleteResult =
  /** A person's delete of record files: nothing moved yet; call again with `confirm: true`. */
  | { status: "confirm"; report: DeleteReport }
  /** In the trash (restore with files.restore). */
  | { status: "trashed"; trash: TrashEntry; report: DeleteReport; proposal?: DeleteProposal }
  /** An agent's delete: waiting for its person's Keep / Drop. Derived files among them already went to `trash`. */
  | { status: "proposed"; proposal: DeleteProposal; report: DeleteReport; trash?: TrashEntry };

export interface TrashMethods {
  /**
   * Delete files or folders (D0327): the link report first. Derived files (exports, derived/, index, caches; not simulation runs, which are records since Q0016) go
   * straight to the trash. A person's delete of record files needs `confirm: true` (without it: the report,
   * nothing moved). An agent's delete of record files is a proposal its person keeps or drops (D0041).
   */
  "files.delete": { params: { paths: string[]; root?: "kb" | "workspace" | "design"; why?: string; confirm?: boolean; /** The folder's own name, typed, when the report says `needsName` (batch 31 f10; additive). */ name?: string }; result: DeleteResult };
  /** The trash and the agents' proposed deletes waiting. `all`: restored and decided ones too. */
  "files.trash": { params: { all?: boolean }; result: { entries: TrashEntry[]; proposals: DeleteProposal[]; /** Each is erased this many days after its deletion, unless something here still uses it (Qixi Q0590). Absent: nothing goes by itself. Additive. */ erasedAfterDays?: number } };
  /** Put a trash entry's files back where they were (refuses if something is there now). */
  "files.restore": { params: { id: string }; result: { entry: TrashEntry } };
  /** Keep (to the trash) or drop an agent's proposed delete. People only; an agent records its person's decision only with their words in `quote`. */
  "files.decideDelete": { params: { id: string; decision: "accepted" | "rejected"; quote?: string }; result: { proposal: DeleteProposal; trash?: TrashEntry } };
  /**
   * Remove the open design's board (D0327): its own layout (layout/) and attached board files (board/) go to
   * the trash; the schematic stays. Undoable (layout.undo) while the server runs, restorable from the trash
   * after. An agent's removal is a proposal. A KiCad original's .kicad_pcb isn't Zhinü's and stays.
   */
  "layout.remove": { params: { why?: string; confirm?: boolean }; result: DeleteResult & { text: string } };
  /**
   * Remove the open cell's schematic (batch 28 e5, D0489): everything drawn on every page goes, and the extra pages,
   * in one undo step; the cell, its layout, its other views, knowledge and history stay. A person confirms first
   * (`confirm`); an agent's removal is an edit like any other (a proposal in Manual mode, D0380). The schematic's
   * file stays as an empty first page: a cell is found by it (workspace.ts), so it isn't moved to the trash.
   */
  "schematic.remove": { params: { why?: string; confirm?: boolean }; result: { status: "confirm" | "removed" | "empty"; text: string; parts: number; pages: number } };
}

export interface TrashEvents {
  /** Files went to the trash or came back, whoever did it; to everyone. Windows showing them close or say they're gone. */
  deleted: { paths: string[]; designs: string[]; restored: boolean; by: string };
  /** An agent proposed a delete, or one was decided; to everyone. */
  deleteProposals: { pending: number };
}
