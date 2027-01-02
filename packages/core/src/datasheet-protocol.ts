/**
 * Session methods for reading datasheets (D0135) and fitting models to them
 * (D0136), merged into protocol.ts `Methods`. Additive in zhinu/v1.
 */
import type { DatasheetDoc, DatasheetOp } from "./datasheet.ts";
import type { FitStep, ModelTemplate } from "./model-fit.ts";
import type { LibSymbol } from "./model.ts";
import type { SimCheck, SimCheckResult, SimModelForm, SimValidation } from "./sim-models.ts";
import type { SimModelInfo } from "./sim-protocol.ts";
import type { BoxPinSpec, DrawnShape, GenPin, SymbolCheck } from "./symbol-gen.ts";
import type { DerivedState, FootprintProposal } from "./datasheet-derived.ts";
import type { LandDensity } from "./land-pattern.ts";
import type { PartsPolicy, PartsPolicyChange } from "./parts-policy.ts";
import type { LibraryCell } from "./library.ts";
import type { DsHeader, DsRecord, DsSource } from "@zhinu/kb";
import type { ClaimInput, DatasheetFinding, FigureInput, InventoryInput, IssueInput, MisfitInput, TableInput } from "./datasheet-records.ts";

/** A footprint a person brought for the cross-check (exported from JLC/EasyEDA or a distributor by them, D0244): its .kicad_mod text. */
export interface OtherFootprint { source: string; name: string; text: string }

/** A symbol or footprint made from a reading, and whether it is still current (D0245). */
export interface DerivedItem { kind: "symbol" | "footprint"; name: string; mpn: string; status: string; path?: string; state: DerivedState }

export interface PartsPolicyState {
  policy: PartsPolicy;
  /** "kb": the knowledge base's `_kb/parts-policy.json` ("workspace" before D0467). */
  source: "kb" | "default";
  file?: string;
  problem?: string;
  agentsNote: string;
}

/** Where the PDF is: a file id as the PDF tab has it ("disk:design:docs/x.pdf", "folder:<dir>:x.pdf"), a URL, or the bytes (a file on this device). */
export interface DatasheetSource {
  fileId?: string;
  url?: string;
  base64?: string;
  /** File name, for bytes. */
  name?: string;
}

export interface DatasheetSummary {
  mpn: string;
  id: string;
  path: string;
  partClass: string;
  packages: string[];
  pins: number;
  characteristics: number;
  figures: number;
  source: DatasheetDoc["source"];
}

/** A symbol drawn from a datasheet, waiting for a person to keep or drop it (D0135; kept in the design's folder). */
export interface SymbolProposal {
  name: string;
  libId: string;
  mpn: string;
  package: string;
  status: "proposed" | "kept" | "dropped";
  units: number;
  unitNames: string[];
  /** Each pin with the datasheet row it came from and that row's place in the PDF. */
  pins: (GenPin & { ref?: { page: number; x: number; y: number; w: number; h: number } })[];
  checks: SymbolCheck[];
  footprint: string;
  /** The symbol block (KiCad 9 library text). */
  kicad: string;
  /** The reading it was drawn from (its node id, path and PDF). */
  datasheet: { reading: string; path?: string; source: DatasheetDoc["source"] };
  proposedBy: string;
  at: string;
  decided?: { by: string; at: string; keep: boolean; note?: string };
  /** Verification (D0016): verified only when a person kept it, for this text. */
  verification: "unverified" | "verified";
  /** Path of this proposal in the design's folder. */
  path?: string;
}

export interface FitReport {
  mpn: string;
  form: SimModelForm;
  template: Pick<ModelTemplate, "name" | "ports" | "pins" | "method" | "limits"> & { params: ModelTemplate["params"] };
  values: Record<string, number>;
  start: Record<string, number>;
  checks: SimCheck[];
  results: SimCheckResult[];
  pass: boolean;
  evaluations: number;
  steps: FitStep[];
  stopped: string;
  used: { row: string; check: string }[];
  skipped: { row: string; why: string }[];
  seconds: number;
}

/** A datasheet view for the window, the CLI and the agent (Q0036). */
export interface DatasheetViewResult {
  path: string;
  /** The view's folder (knowledge-base-relative): a source's file is `${dir}/${file}`. */
  dir: string;
  header: DsHeader;
  records: DsRecord[];
  /** Data files (view-relative) → CSV text. */
  files: Record<string, string>;
  findings: DatasheetFinding[];
}

export interface DatasheetMethods {
  /** Read the pin table and electrical characteristics of a PDF by plain code, and keep the reading per part number (common/datasheets/). `replace` starts over (edits are lost). */
  "datasheet.read": { params: DatasheetSource & { /** Any PDF on this computer the person names ("~/Downloads/x.pdf", D0386); the workspace keeps a copy (D0387). */ path?: string; /** The maker's address for this PDF, kept with the copy. */ makerUrl?: string; mpn?: string; manufacturer?: string; replace?: boolean; /** A newer revision of a part already read (D0245): the old PDF is kept in `revisions` with what changed. */ newRevision?: boolean }; result: { datasheet: DatasheetDoc; path?: string; message: string; isNew: boolean } };
  /** The page text of a reading's kept PDF, as lines of cells ("y120: TYPE | L (mm) | W (mm)"), for an agent reading the datasheet itself (D0386). */
  "datasheet.text": { params: { mpn: string; pages?: number[] }; result: { mpn: string; kept: string; pages: { page: number; lines: string[] }[]; total: number } };
  /**
   * Propose a family cell built from a reading (D0386): the agent reads the datasheet and gives the cell (inputs
   * from the ordering code, constraints and per-point data from the tables, footprints per package through the
   * generator, the MPN template). Checked (the template's examples, the points the agent gives, each generated
   * footprint against its stored KiCad one) and saved into `library` as a proposal: lookup doesn't offer it and it
   * can't be placed until a person keeps it in the library view (libraries.decide).
   */
  "datasheet.family.propose": { params: { mpn: string; library: string; cell: unknown; points?: { inputs: Record<string, string>; ok: boolean; why?: string }[]; why?: string }; result: { cell: LibraryCell; checks: { ok: boolean; message: string }[] } };
  "datasheet.get": { params: { mpn: string }; result: { datasheet?: DatasheetDoc; path?: string } };
  "datasheet.list": { params: Record<string, never>; result: { datasheets: DatasheetSummary[] } };
  /** Fix cells, add or remove rows, set the class, add figure points (clicked or read), mark rows checked (people only). */
  "datasheet.edit": { params: { mpn: string; ops: DatasheetOp[]; why?: string }; result: { datasheet: DatasheetDoc } };
  /** Draw a symbol from the pin table of one package; a proposal in the design's folder until a person keeps or drops it. */
  "datasheet.symbol.propose": { params: { mpn: string; package?: string; name?: string; units?: "auto" | "single" }; result: { proposal: SymbolProposal } };
  /**
   * A plain box symbol from a list of pins, no datasheet needed (make_symbol, item 23): same checks,
   * same store and the same keep/drop as a datasheet symbol (kept into the design's project library).
   */
  "datasheet.symbol.make": { params: { name: string; pins: BoxPinSpec[]; reference?: string; value?: string; description?: string; /** Drawn freely (the symbol editor, D0166): the body; pins then carry `at`. */ shapes?: DrawnShape[] }; result: { proposal: SymbolProposal } };
  "datasheet.symbol.list": { params: Record<string, never>; result: { proposals: SymbolProposal[] } };
  /** Keep (into the design's project library, Zhinu_Datasheet.kicad_sym) or drop. People only (D0016). Keeping returns the symbol for placing. */
  "datasheet.symbol.decide": { params: { name: string; keep: boolean; note?: string }; result: { proposal: SymbolProposal; entry?: { symbol: LibSymbol; kicad: string } } };
  /** Generate a footprint from a package drawing of the reading (IPC-7351B or the datasheet's land pattern, D0242), check it with kicad-cli and cross-check it (D0244); a proposal until a person keeps it. */
  "datasheet.footprint.propose": { params: { mpn: string; drawing?: string; density?: LandDensity; name?: string; others?: OtherFootprint[] }; result: { proposal: FootprintProposal } };
  "datasheet.footprint.list": { params: Record<string, never>; result: { proposals: FootprintProposal[] } };
  /** Compare a proposal again, with footprints a person brought (JLC's, EasyEDA's…). */
  "datasheet.footprint.crossCheck": { params: { name: string; others?: OtherFootprint[]; tolerance?: number }; result: { proposal: FootprintProposal } };
  /** Keep (into the design's Zhinu_Datasheet.pretty + fp-lib-table) or drop. People only (D0016). */
  "datasheet.footprint.decide": { params: { name: string; keep: boolean; note?: string }; result: { proposal: FootprintProposal; libId?: string } };
  /** Symbols and footprints made from readings, and which are out of date (a newer revision, an accepted dispute, D0245). */
  "datasheet.derived": { params: { mpn?: string }; result: { items: DerivedItem[] } };
  /** The workspace's parts policy (D0243), or D0238's default. */
  "partsPolicy.get": { params: Record<string, never>; result: PartsPolicyState };
  /** Change it (people only); also updates the workspace AGENTS.md's section. */
  "partsPolicy.set": { params: PartsPolicyChange; result: PartsPolicyState & { message: string } };
  /** The checks a model would get from this reading (no simulation). */
  "datasheet.checks": { params: { mpn: string; form?: SimModelForm }; result: { checks: SimCheck[]; used: { row: string; check: string }[]; skipped: { row: string; why: string }[]; template: FitReport["template"] } };
  /**
   * The datasheet view as records (Qixi Q0036): header (sources), records, the data files' text, findings (unknown
   * words, unreadable lines, missing data files) and, for a cell with a symbol, the symbol against the pin claims. By
   * part number, or by the records file's path (`datasheet.list` gives both).
   */
  "datasheet.view": { params: { mpn?: string; path?: string }; result: DatasheetViewResult };
  /** Claims for a quantity / variant / condition (each optional; a claim with no variants holds for all). */
  "datasheet.claims": { params: { mpn?: string; path?: string; quantity?: string; variant?: string; condition?: string }; result: { path: string; claims: DsRecord[] } };
  /** Add a claim (or replace one with the same id): what the agent reads goes into the reading (with page and box), never only into knowledge. */
  "datasheet.claim.add": { params: { mpn?: string; path?: string; claim: ClaimInput; how?: string; why?: string }; result: { path: string; claim: DsRecord } };
  "datasheet.claim.edit": { params: { mpn?: string; path?: string; id: string; set: Partial<ClaimInput>; why?: string }; result: { path: string; claim: DsRecord } };
  /** A figure from traced points (CSV, `data/<id>.csv`); a reading error only when code computed it (`error.method`). */
  "datasheet.figure.add": { params: { mpn?: string; path?: string; figure: FigureInput; why?: string }; result: { path: string; figure: DsRecord; file: string } };
  /** A table of the page that isn't rows of one quantity (a function table, commands, register bits): `data/<id>.csv` (Q0583). */
  "datasheet.table.add": { params: { mpn?: string; path?: string; table: TableInput; why?: string }; result: { path: string; table: DsRecord; file: string } };
  /** A fact the format has no place for yet: whole, in plain words, with its page (Q0583). */
  "datasheet.misfit.add": { params: { mpn?: string; path?: string; misfit: MisfitInput }; result: { path: string; misfit: DsRecord } };
  /** Someone who didn't take the datasheet has read the view against its pages; what wasn't read, in words. */
  "datasheet.reading.second": { params: { mpn?: string; path?: string; notRead?: string }; result: { path: string; readings: number } };
  /** Lines of the inventory (what is on which page, taken or not, and why), and what is still open. No lines: only says what is open. */
  "datasheet.inventory.set": { params: { mpn?: string; path?: string; lines: InventoryInput[] }; result: { path: string; lines: DsRecord[]; open: string[] } };
  /** An issue: contradicts, unreadable, missing, conflicting-sources; which side a model follows. */
  "datasheet.issue.raise": { params: { mpn?: string; path?: string; issue: IssueInput }; result: { path: string; issue: DsRecord } };
  /** Groups of a variants table: given, or one per distinct value of a column (`byColumn`, plain code). */
  "datasheet.groups.set": { params: { mpn?: string; path?: string; variants: string; groups?: { id: string; name?: string; variants: string[] }[]; byColumn?: string }; result: { path: string; groups: { id: string; name?: string; variants: string[] }[] } };
  /** Another source in the same view: a maker's revision, a second source, a distributor page. */
  "datasheet.source.add": { params: { mpn?: string; path?: string; source: { name: string; url?: string; rev?: string; date?: string; role?: string; kept?: string } }; result: { path: string; source: DsSource } };
  /** Fit the class's template model to the reading's points in ngspice and write it to the model library (sim-models add-on, D0136). */
  "sim.model.fit": { params: { mpn: string; form?: SimModelForm; maxIterations?: number; write?: boolean; cell?: string; entry?: string }; result: { fit: FitReport; model?: SimModelInfo; validation?: SimValidation; message: string } };
}

export interface DatasheetEvents {
  datasheets: { mpn?: string; at: string };
  partsPolicy: { at: string };
}
