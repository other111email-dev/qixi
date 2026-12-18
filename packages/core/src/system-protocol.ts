/**
 * Session methods for the system level (D0114), merged into protocol.ts
 * `Methods`. The server loads the items' designs from the workspace.
 */
import type { InterconnectTable, Progress, RowState } from "./interconnect.ts";
import type { Point } from "./model.ts";
import type { SystemNet, SystemNetlist, SystemTraceResult } from "./system.ts";
import type { TraceOptions } from "./trace.ts";

export interface SystemItemInfo {
  /** The design's id in the session (`cell.open`), so a block can open its board. */
  id?: string;
  /** The design folder, relative to the workspace (what `Zhinu_Item` held before cell ids). */
  item: string;
  /** What a block placed from it links by (`Zhinu_Item`): the cell's id when no other cell carries it, else `item` (Qixi Q0007). */
  link?: string;
  name: string;
  connectors: number;
  pins: number;
  /** It places blocks itself (a sub-assembly). */
  system: boolean;
  /** The open design. */
  open: boolean;
}

/** A system the open design is placed in (D0120). */
export interface SystemRef {
  /** The system's design folder (relative to the workspace). */
  item: string;
  id?: string;
  name: string;
  /** Where the open design sits in it: "A2", "A1/A3"; several when the board is used more than once. */
  paths: string[];
}

export interface SystemMethods {
  /** Designs in the workspace that can be placed as blocks (boards, cables, sub-assemblies). */
  "system.items": { params: Record<string, never>; result: SystemItemInfo[] };
  /** Place an item as a block on the open design (its connector pins become the block's pins). */
  /** `contacts`: the block with one pin per contact (D0114 before D0508), for wiring single contacts on the sheet; default one connector pin per connector. */
  "system.placeBlock": { params: { item: string; at?: Point; sheet?: string; contacts?: boolean }; result: { uuid: string; ref: string } };
  /** Rebuild blocks whose board's connectors changed (all, or one item). */
  "system.updateBlocks": { params: { item?: string }; result: { updated: string[] } };
  /** The open design's system netlist: every block's nets joined through its connectors. */
  "system.netlist": { params: { /** A row of the open cell's table (Qixi Q0007): options filled as the row says. Default the first, when it has one. */ row?: string }; result: { netlist: SystemNetlist; text: string; row?: string } };
  /** What's on the other end of a board net or connector pin (`path`: block path like "A1"; "" for the open design). */
  "system.otherEnd": { params: { path: string; what: string }; result: { nets: SystemNet[]; text: string } };
  /**
   * What a board net or connector pin of the open design is joined to one layer
   * up (D0120). The system is the open design when it places blocks itself;
   * otherwise the one system in the workspace that places this design (`system`
   * picks when there are several; the answer lists them all).
   */
  "system.upstream": { params: { what: string; system?: string }; result: { systems: SystemRef[]; chosen?: SystemRef; nets: SystemNet[]; text: string } };
  /**
   * A signal path that continues across boards (D0120). Unqualified endpoints
   * are in the open design; "A2:U9", "A2:U9.1", "A2:VIN" name something on
   * another board of the same system. Same rules as `query.trace`.
   */
  /** The interconnect table (D0126): boards, cables, connections and pins, with each pin row's verification state and the progress. */
  "interconnect.get": { params: Record<string, never>; result: { table: InterconnectTable; states: Record<string, RowState>; progress: Progress } };
  /**
   * Describe a cable: sets the part number and description on its block and, once a part number and
   * description are known, writes the part's one knowledge-base entry (`parts/cables/<number>.md`,
   * shared by every cable with that part number). Returns the node's path when written.
   */
  "interconnect.setCable": { params: { uuid: string; partNumber?: string; description?: string; /** `Cable_Length` ("320 mm"; batch 33 n2, additive) */ length?: string; /** `Cable_Stock_Lengths` ("150, 300, 500 mm"; batch 33 n2, additive) */ stock?: string }; result: { node?: string; note?: string } };
  /** The table as CSV (formula-injection guarded), for a spreadsheet. */
  "interconnect.csv": { params: Record<string, never>; result: { csv: string } };
  "system.trace": { params: { from: string; to: string; system?: string; options?: TraceOptions }; result: { systems: SystemRef[]; chosen?: SystemRef; trace: SystemTraceResult | null; text: string } };
}
