/**
 * Session methods for masks (Zhinü D0389; additive in zhinu/v3), merged into protocol.ts `Methods`. Masks live
 * in the workspace (`_kb/masks/`) and a design's folder (`masks.json`), not in the design document, so they are
 * files changed by these methods (like the parts policy, D0243), not engine commands.
 */
import type { InventoryItem, Mask, MaskCandidate, MaskHit, MaskInput, MaskMatch, MaskVerdict } from "./masks.ts";

export interface MaskInfo extends Mask {
  on: boolean;
  /** Where its on / off comes from: the open design's choice, the knowledge base's ("kb"; "workspace" before D0467), or nobody's yet. */
  choice: "design" | "kb" | "default";
}

/** A short verdict for a chip, an option or a matrix cell. */
export interface MaskMark {
  masked: boolean;
  /** "extended: setup fee (JLC assembly · basic only)", "100 in drawer", "clear". */
  text: string;
  count?: number;
}

export interface MaskEvaluation {
  /** The masks that are on (none: everything is clear). */
  on: { id: string; name: string; kind: Mask["kind"] }[];
  point: MaskVerdict;
  /** Each choice / table option of each input, with the other inputs as they are. */
  options: Record<string, Record<string, MaskMark>>;
  /** A two-column table's cells ("M3\u0000" + "10"). */
  matrix?: Record<string, MaskMark>;
  /** A generic spec's values that the data on this computer has (the JLC list rows fitting kind and package). */
  values?: { value: string; mark: MaskMark }[];
  /** What the data is and how old: "JLC parts list from 2026-11-20 (1203 parts)", "12 parts in the distributor cache". */
  data: string[];
}

export interface MaskedPart {
  uuid: string;
  reference: string;
  /** "library:cell" and inputs. */
  what: string;
  hits: MaskHit[];
  text: string;
}

export interface MasksMethods {
  /** Every mask (workspace files, the built-in ones not changed yet, the design's own), which are on, and what data they can read. */
  "masks.list": { params: Record<string, never>; result: { masks: MaskInfo[]; design?: string; data: string[] } };
  /** Turn a mask on or off for the open design (default) or the knowledge base (`scope` "kb"; "workspace" still accepted, D0467). */
  "masks.set": { params: { id: string; on: boolean; scope?: "design" | "kb" | "workspace" }; result: { masks: MaskInfo[] } };
  /** Turn every mask off for the open design (the chips' "none"). */
  "masks.none": { params: { scope?: "design" | "kb" | "workspace" }; result: { masks: MaskInfo[] } };
  /** Add or replace a workspace mask. Policy masks: people only (D0243: policy decides what agents do). */
  "masks.put": { params: { mask: MaskInput }; result: { mask: Mask } };
  /** Set one inventory line's count (`count: null` removes it); the drawer by default. */
  "masks.inventory.set": { params: { mask?: string; match: MaskMatch; count: number | null; note?: string }; result: { mask: Mask; item?: InventoryItem } };
  /** Import inventory lines from CSV (columns found by name: MPN, LCSC, Manufacturer, Cell, Library, Count / Qty, and any input names). */
  "masks.inventory.import": { params: { mask?: string; text: string; name?: string; replace?: boolean }; result: { mask: Mask; added: number; updated: number; warnings: string[] } };
  /** A cell's point (and its options, matrix cells, a spec's known values) under the masks that are on. Reads only. */
  "masks.evaluate": { params: { library: string; cell: string; inputs?: Record<string, string> }; result: MaskEvaluation };
  /** The points of a cell no mask that is on masks (table rows, a spec's known values, a family's choices), best first. */
  "masks.unmasked": { params: { library: string; cell: string; limit?: number }; result: { points: { inputs: Record<string, string>; text: string; best?: MaskCandidate }[]; total: number; masked: number; on: string[] } };
  /** Placed parts of the open design on masked points, with the reasons (the release check's "masked part" items). */
  "masks.check": { params: Record<string, never>; result: { parts: MaskedPart[]; on: string[] } };
  /**
   * Bind a placed generic part to the best unmasked point (D0347 point 13): a family implementing its spec (bound
   * with part.bind), else a JLC list row (its MPN, maker, LCSC and class set on the part). Says which mask decided.
   * `check: true` only says what it would pick.
   */
  "masks.bindBest": { params: { part: string; check?: boolean; why?: string }; result: { part: string; choice?: MaskCandidate; text: string; decided?: string[]; applied: boolean; proposal?: boolean } };
  /** Search the distributors for a cell's part numbers (people only, keys needed): what availability masks read next. */
  "masks.refresh": { params: { library: string; cell: string; limit?: number }; result: { searched: number; found: number; message: string } };
}
