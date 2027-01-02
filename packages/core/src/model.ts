/**
 * Zhinü native design model (schema version: `SCHEMA_VERSION` below).
 *
 * The zod schemas are the single source of truth: TypeScript types are
 * inferred from them, and the same schemas validate files and API payloads
 * (D0007, D0013). Coordinates are millimetres in sheet space (y grows
 * downward). Library symbol coordinates are millimetres with y growing
 * upward, as in KiCad.
 *
 * Provenance (D0016) is kept in `Project.provenance`, keyed by object uuid,
 * so design objects stay clean. Changes go through the command engine
 * (engine.ts), which records who did what in the transaction log.
 *
 * Every format change bumps `SCHEMA_VERSION` and comes with a migration
 * (D0013): the versions are listed above `SCHEMA_VERSION`, the migrations are
 * in storage.ts.
 */
import { z } from "zod";
import { Overlay, Walkthrough } from "./overlays.ts";
import { Fact, KnowledgeGroup, OtherKnowledgeNode, ReleaseRules } from "./knowledge.ts";
import { Interconnect } from "./interconnect-model.ts";
import { Proposal } from "./proposals.ts";
import { Comment } from "./review.ts";
import { Provenance } from "./provenance.ts";
import { Sketch } from "./sketch.ts";
import { DebugKnowledge } from "./debug.ts";
import { SimFile, SimKnowledge } from "./sim.ts";
import { LayoutKnowledge } from "./layout.ts";
import { DesignLibraries } from "./library-stack.ts";
import { NetProps } from "./power-nets.ts";

/** v1 (2026-11-13): SymbolInstance.fieldsAutoplaced (D0048). v2: Project.comments (D0056). v3 (2026-11-14): probe overlays and board anchors (D0067), Project.debug / knowledge/debug/ (D0068), actors carry a role (D0069). v4 (2026-11-16): Project.sketches, ink overlays (D0073). v5 (2026-11-17): Sketch.sheet, sketches drawn on the sheet itself; sketch.create takes id/sheet/mmPerUnit (D0077). v6: ink shapes and text (D0084). v7 (2026-11-18): knowledge inheritance fields and knowledge/release.json (D0086, D0087). v8 (2026-11-18): SheetDoc.busEntries, buses editable (D0089). v9: KnowledgeGroup.parent, nested groups (D0106). v10: ink anywhere in the app: ink spaces pdf / panel / screen, anchors page / screen (D0107). v11 (2026-11-19): Project.simulation, sim/ (stand-ins and runs, D0097–D0099), "value" overlays (v9 on its branch, renumbered at merge). v13 (2026-11-19): Project.interconnect, interconnect.json (D0126). v12 (2026-11-19): Project.layout, layout.json: PCB layout rule settings and placement proposals (D0093, D0094; v9 on its branch, renumbered at merge). v14 (2026-11-20): simulation runs may name models from the model library (source "library", D0122); Project.sims (sims/<name>.cir, D0124); stand-ins are Zhinu.Sim.* fields on the part; runs are folders sims/<sim>/runs/<time>/ outside the saved design. v15 (2026-11-20): every stroke says who drew it (`by`, human or agent) and may be anchored to a part, pin or net (`anchor`); scratch pages (Sketch kind "scratch", ink space and anchor `scratch`) (D0128). v16 (2026-11-20): whiteboards instead of typed sketches: no `kind`, stored as whiteboards/<name>.json, `board` marks the board's, new shapes sticky / image / ref; ink space `file` (a text file's lines) (D0142). v17 (2026-11-21, merged after v16): ink on web pages in the desktop browser tile (D0146, new kinds only). v18 (2026-11-21): proposals may hold sheet boxes (D0163). v19 (2026-11-21): a symbol's Zhinu_Schematic field puts a sheet behind it (D0166). v20 (2026-11-24): Project.libraries, libraries.json: the design's library stack and part bindings (D0206, D0207); older designs get the generic library only. v21 (2026-11-27): Project.nets, nets.json: net properties, "powered from outside" instead of PWR_FLAG symbols (D0332; a design's PWR_FLAGs become the property, the symbols stay but aren't drawn); libraries.json may hold the design's symbol style (D0331). v22 (2026-11-28): part bindings pin the cell revision they use and say which generator made a generated symbol (library format v2, D0368, D0369). v23 (2026-12-03): multi-page cells (D0461): a sheet file may be an extra page of another sheet file's cell (`SheetDoc.pageOf`, `page`, `pageName`); labels join across the pages of one cell, per instance; existing designs are one page per cell, unchanged. v24 (2026-12-04): sheet boxes carry a designator `SheetRef.ref` (A1, A2…, D0469), proposed by the migration for every box without one and said in the design's warnings. v25 (2026-12-06, batch 27 e16, D0482): the schematic view's files become one `schematic.jsonl` (one object per line sorted by id, integer coordinates in KiCad's 100 nm unit, pages as a field, provenance and library bindings on each line, net properties keyed by a pin), `kicad/<page>.kicad` copies and `history/YYYY-MM.jsonl` (schematic-jsonl.ts); the model in memory is unchanged except `KicadSheetExtras.order`. v26 (2026-12-08, batch 28 e9, D0493): step cards: a walkthrough may say its `kind` (debug, probe, explain; `flavour` in knowledge.jsonl) and its steps carry `bullets` and `marks` (probe pairs, arrows, circles, highlights, each end with its cell, page and board side); additive, older walkthroughs have none. v27 (2026-12-11, batch 32 g6, D0508): connector pins (`LibPin.members`), a fill colour per closed shape (`LibGraphic.fillColor`) and Show contacts per placed part (`SymbolInstance.expanded`); a wire between two connector pins joins member i to member i (connectivity.ts). The migration turns a system sheet's blocks (one pin per contact) into one connector pin per connector and their link buses into one line each (bundles.ts collapseSystemSheets); anything that doesn't map cleanly stays and is reported. v28: reserved in batch 33 for g1 (D0511), not needed; skipped. v29 (2026-12-12, batch 33 m2, Qixi Q0024): ink saved with the cell leaves overlays.json for `ink/<place>.json`, one file per place (cell-ink.ts; the host keeps them in the knowledge base's chat/ink/, D0460); review comments leave comments.json for knowledge.jsonl as `question` nodes (state open / resolved) and `reply` nodes (knowledge-jsonl.ts). The model in memory is unchanged (Project.overlays, Project.comments); the old files are still read. v30 (batch 33 m3, Qixi Q0026): sheet text leaves the pages for `note` knowledge nodes shown on them (sheet-notes.ts; the migration in storage.ts). v31 (D0556): footprints the design carries itself (`DesignLibraries.footprints`, `footprint` lines in schematic.jsonl): a library part's pads from its maker; older designs have none; a part binding says which order numbers and footprint its library gave (`PartBinding.gave`, D0557), and a part whose value changed under an order number says which value the number was for (`DesignLibraries.orderFor`, `orderFor` on its line, D0557). */
export const SCHEMA_VERSION = 31;

export const Point = z.object({ x: z.number(), y: z.number() });
export type Point = z.infer<typeof Point>;

export const PinType = z.enum([
  "input",
  "output",
  "bidirectional",
  "tri_state",
  "passive",
  "free",
  "unspecified",
  "power_in",
  "power_out",
  "open_collector",
  "open_emitter",
  "no_connect",
]);
export type PinType = z.infer<typeof PinType>;

/** A pin in a library symbol. `at` is the connection point (library coordinates). */
export const LibPin = z.object({
  number: z.string(),
  name: z.string(),
  type: PinType,
  at: Point,
  /** Direction the pin points from its connection point, degrees. */
  angle: z.number(),
  length: z.number(),
  hidden: z.boolean(),
  nameSize: z.number().default(1.27),
  numberSize: z.number().default(1.27),
  /** 0 = shared by all units. */
  unit: z.number().int(),
  /** 0 = shared by all body styles (De Morgan). */
  bodyStyle: z.number().int(),
  /**
   * A connector pin (a bundle, batch 32 g6, D0508; library format v8, design format v27): one square that stands for
   * an ordered list of contacts, Virtuoso's bus pin. Each member is a contact as KiCad would have it as its own pin
   * (`number`, `name`). The netlist, the system check and the interconnect table see the members, never the bundle;
   * KiCad export writes one pin per member (bundles.ts expandSymbol). Absent or empty: an ordinary pin.
   */
  members: z.array(z.object({ number: z.string(), name: z.string() })).optional(),
});
export type LibPin = z.infer<typeof LibPin>;

export const PowerKind = z.enum(["none", "global", "local"]);

/** Text style used for fields, pin names/numbers, labels and symbol text. */
export const TextStyle = z.object({
  size: z.number(),
  /** Degrees; 0 or 90 for fields and labels. */
  angle: z.number().default(0),
  h: z.enum(["left", "center", "right"]).default("center"),
  v: z.enum(["top", "center", "bottom"]).default("center"),
  hidden: z.boolean().default(false),
  bold: z.boolean().default(false),
  italic: z.boolean().default(false),
});
export type TextStyle = z.infer<typeof TextStyle>;

export const Fill = z.enum(["none", "outline", "background", "color"]);

/** Drawing primitives of a library symbol, in library coordinates (mm, y up). */
const GraphicBase = {
  unit: z.number().int(), bodyStyle: z.number().int(), width: z.number(), fill: Fill.default("none"),
  /**
   * The shape's own fill colour, "#rrggbb" or "#rrggbbaa", with `fill: "color"` (batch 32 g6, D0508; library format v8):
   * KiCad's `(fill (type color) (color r g b a))` (sch_io_kicad_sexpr_parser.cpp parseFill, formatFill in
   * sch_io_kicad_sexpr_common.cpp). Absent with "color": KiCad's unspecified colour, drawn as the body fill.
   */
  fillColor: z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/).optional(),
};
export const LibGraphic = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("polyline"), pts: z.array(Point), ...GraphicBase }),
  z.object({ kind: z.literal("rect"), a: Point, b: Point, ...GraphicBase }),
  z.object({ kind: z.literal("circle"), center: Point, radius: z.number(), ...GraphicBase }),
  z.object({ kind: z.literal("arc"), start: Point, mid: Point, end: Point, ...GraphicBase }),
  z.object({ kind: z.literal("bezier"), pts: z.array(Point), ...GraphicBase }),
  z.object({ kind: z.literal("text"), at: Point, text: z.string(), style: TextStyle, ...GraphicBase }),
]);
export type LibGraphic = z.infer<typeof LibGraphic>;

export const LibSymbol = z.object({
  libId: z.string(),
  /** Default field values from the library (Reference prefix like "R", Value, Footprint, …). */
  fields: z.record(z.string(), z.string()).default({}),
  power: PowerKind,
  unitCount: z.number().int(),
  pins: z.array(LibPin),
  graphics: z.array(LibGraphic).default([]),
  /** Pin name placement: offset > 0 puts names inside the body (KiCad pin_names offset). */
  pinNames: z.object({ offset: z.number(), hidden: z.boolean() }).default({ offset: 0.508, hidden: false }),
  pinNumbersHidden: z.boolean().default(false),
  /**
   * Where the symbol's fields are drawn (library mm, y up), as KiCad's `.kicad_sym` property `(at x y angle)` and its
   * justification (batch 32 g3, D0507; library format v6). Missing: the writer's default place (Reference and Value
   * beside the body). A placed part keeps its own field positions (`SymbolInstance.fieldStyles`), as in KiCad.
   */
  fieldAt: z.record(z.string(), z.object({ at: Point, angle: z.number().default(0), h: z.enum(["left", "center", "right"]).default("left"), hidden: z.boolean().optional() })).optional(),
});
export type LibSymbol = z.infer<typeof LibSymbol>;

export const Rotation = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]);
export type Rotation = z.infer<typeof Rotation>;

/** Per-sheet-instance annotation: a sheet used twice gives each copy its own designators. */
export const SymbolAnnotation = z.object({
  /** Hierarchical sheet path: "/<root uuid>/<sheet uuid>/…". */
  path: z.string(),
  reference: z.string(),
  unit: z.number().int(),
});
export type SymbolAnnotation = z.infer<typeof SymbolAnnotation>;

export const SymbolInstance = z.object({
  uuid: z.string(),
  libId: z.string(),
  at: Point,
  rotation: Rotation,
  mirror: z.enum(["x", "y"]).nullable(),
  unit: z.number().int(),
  bodyStyle: z.number().int(),
  fields: z.record(z.string(), z.string()),
  /** Where each field is drawn (sheet coordinates) and how. Missing = not drawn. */
  fieldStyles: z.record(z.string(), z.object({ at: Point, style: TextStyle })).default({}),
  inBom: z.boolean(),
  onBoard: z.boolean(),
  dnp: z.boolean(),
  /** KiCad's fields_autoplaced: fields are placed again after rotating or mirroring (D0048). */
  fieldsAutoplaced: z.boolean().default(false),
  annotations: z.array(SymbolAnnotation),
  /**
   * Its connector pins drawn as their contacts on this sheet (batch 32 g6, D0508; design format v27): Show contacts.
   * A view of the part only: what is connected never changes. Absent: collapsed, one square per connector.
   */
  expanded: z.boolean().optional(),
});
export type SymbolInstance = z.infer<typeof SymbolInstance>;

export const Wire = z.object({ uuid: z.string().optional(), a: Point, b: Point });
export type Wire = z.infer<typeof Wire>;

/**
 * A wire-to-bus entry: a 45° stub from `at` (on the bus) to `at + size` (where
 * a wire attaches), as KiCad's SCH_BUS_WIRE_ENTRY (sch_bus_entry.cpp:
 * GetEnd() = position + size; default size 100 mil both ways). Drawing that
 * joins a wire to a bus; the member a wire carries is named by its label.
 */
export const BusEntry = z.object({ uuid: z.string().optional(), at: Point, size: Point });
export type BusEntry = z.infer<typeof BusEntry>;

/** KiCad's DEFAULT_SCH_ENTRY_SIZE: 100 mil. */
export const BUS_ENTRY_SIZE = 2.54;

export const LabelKind = z.enum(["local", "global", "hierarchical"]);
export type LabelKind = z.infer<typeof LabelKind>;

export const Label = z.object({
  uuid: z.string().optional(),
  kind: LabelKind,
  text: z.string(),
  at: Point,
  /** Degrees (0, 90, 180, 270): direction the label text runs from its anchor. */
  angle: z.number().default(0),
  size: z.number().default(1.27),
  /** Global/hierarchical label shape: input, output, bidirectional, tri_state, passive. */
  shape: z.string().optional(),
});
export type Label = z.infer<typeof Label>;

export const SheetPin = z.object({ name: z.string(), at: Point, angle: z.number().default(0), shape: z.string().optional() });
/** Which edge of its box a sheet pin sits on. */
export type SheetSide = "left" | "right" | "top" | "bottom";
/**
 * A sheet pin's stored angle per edge, as KiCad 9.0.8 writes and reads it
 * (sch_io_kicad_sexpr_parser.cpp parseSchSheetPin: 0 right, 90 top, 180 left, 270 bottom).
 */
export const SHEET_PIN_ANGLE: Record<SheetSide, number> = { right: 0, top: 90, left: 180, bottom: 270 };
/** The edge a sheet pin is on, from its angle (anything else: left). */
export const sheetPinSide = (angle: number): SheetSide => (({ 0: "right", 90: "top", 180: "left", 270: "bottom" }) as Record<number, SheetSide>)[((Math.round(angle) % 360) + 360) % 360] ?? "left";

/** A hierarchical sheet placed on a parent sheet. */
export const SheetRef = z.object({
  uuid: z.string(),
  name: z.string(),
  /** Project-relative path of the child sheet file. */
  file: z.string(),
  pins: z.array(SheetPin),
  /**
   * The part's reference designator (A1, A2…: the assembly letter, D0452), unique among the sheet boxes and parts of
   * the sheet that places it; `name` is its description ("Power Distribution Board"). v24 (D0469): proposed for every
   * sheet box by the v23 → v24 migration and by `sheet.add`; not written to KiCad (a KiCad sheet has no designator).
   */
  ref: z.string().optional(),
  /** Box on the parent sheet (top-left corner and size). */
  at: Point.default({ x: 0, y: 0 }),
  size: Point.default({ x: 0, y: 0 }),
});
export type SheetRef = z.infer<typeof SheetRef>;

/**
 * KiCad compatibility data, kept so exports preserve everything Zhinü doesn't
 * model yet (graphics, text styles, title block, …). Raw S-expression text.
 * Only the KiCad importer/exporter reads this.
 */
export const KicadSheetExtras = z.object({
  /** Top-level items before lib_symbols (version, generator, paper, title_block, …). */
  head: z.array(z.string()),
  /** Embedded library symbols, by lib id. */
  libSymbols: z.record(z.string(), z.string()),
  /** Original text of modelled objects, by uuid (symbols, wires, labels, sheets). */
  items: z.record(z.string(), z.string()),
  /** Other top-level items Zhinü doesn't model yet, in original order. */
  passthrough: z.array(z.string()),
  /**
   * The KiCad file's object order (v25, D0482): each array's line ids (`symbols`, `wires`, `junctions`, …) as the
   * file had them, remembered once, so a page read back from `schematic.jsonl` (sorted by id) exports in the same order.
   */
  order: z.record(z.string(), z.array(z.string())).optional(),
});
export type KicadSheetExtras = z.infer<typeof KicadSheetExtras>;

/** One schematic sheet file. A file may be instantiated several times. */
export const SheetDoc = z.object({
  file: z.string(),
  uuid: z.string(),
  libSymbols: z.record(z.string(), LibSymbol),
  symbols: z.array(SymbolInstance),
  wires: z.array(Wire),
  junctions: z.array(Point),
  noConnects: z.array(Point),
  labels: z.array(Label),
  sheets: z.array(SheetRef),
  /** Bus wires. */
  buses: z.array(Wire).default([]),
  /** Wire-to-bus entries (v8, D0089). Wires join bus members by label name; entries are how they're drawn. */
  busEntries: z.array(BusEntry).default([]),
  /** Free text and drawings on the sheet (not electrical). */
  notes: z.array(z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("text"), at: Point, text: z.string(), style: TextStyle }),
    z.object({ kind: z.literal("polyline"), pts: z.array(Point), width: z.number() }),
  ])).default([]),
  /** Paper size in mm (KiCad page). */
  paper: Point.default({ x: 297, y: 210 }),
  /** Bus aliases defined in this sheet: name → members (e.g. "I2C" → ["I2C.SDA", "I2C.SCL"]). */
  busAliases: z.record(z.string(), z.array(z.string())).default({}),
  /**
   * Multi-page cells (v23, D0461). Absent: this file is a cell's first (often only) page, and sheet
   * boxes / symbols with a schematic behind them point at it. Set: this file is an extra page of the
   * cell whose first page is that file; nothing points at it directly, it comes with its cell. Local
   * and hierarchical labels with the same name on the pages of one cell are one net, per instance of
   * the cell; a hierarchical label (pin) on any page is a pin of the cell.
   */
  pageOf: z.string().optional(),
  /** An extra page's number in its cell (2, 3, …; the first page is 1). Only with `pageOf`. */
  page: z.number().int().min(2).optional(),
  /** A page's own title, shown with the cell's name ("Power, page 2: regulators"). Any page. */
  pageName: z.string().optional(),
  kicad: KicadSheetExtras.optional(),
});
export type SheetDoc = z.infer<typeof SheetDoc>;

export const Project = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  name: z.string(),
  rootFile: z.string(),
  sheets: z.record(z.string(), SheetDoc),
  /** Things the importer didn't understand or skipped (e.g. buses in Phase 0). */
  warnings: z.array(z.string()),
  /** Provenance per object uuid (symbols, wires, labels, overlays, walkthroughs, …). */
  provenance: z.record(z.string(), Provenance),
  /** Annotations drawn over the design (not part of the circuit). */
  overlays: z.record(z.string(), Overlay).default({}),
  walkthroughs: z.record(z.string(), Walkthrough).default({}),
  /** Knowledge facts about parts, pins and nets (D0028). Not part of the circuit. */
  knowledge: z.record(z.string(), Fact).default({}),
  /** Knowledge groups: parts, pins and nets that form one function (D0030). */
  groups: z.record(z.string(), KnowledgeGroup).default({}),
  /** Release rules: critical parts and groups, whether blockers stop exports (D0087). */
  release: ReleaseRules.optional(),
  /** Other knowledge nodes of the schematic view (observations, doubts, attempts, fault-notes, unknown kinds; e19, Qixi Q0012), by id. */
  knowledgeNodes: z.record(z.string(), OtherKnowledgeNode).optional(),
  /** Interconnect table: row checks and imported tables to compare against (D0126). The table itself is derived. */
  interconnect: Interconnect.optional(),
  /** Agent edits waiting for (or decided by) the person (D0041). */
  proposals: z.record(z.string(), Proposal).default({}),
  /** Review comment threads (D0056). */
  comments: z.record(z.string(), Comment).default({}),
  /** Cached debug trees and debugging runs (D0068). Knowledge, not circuit. */
  debug: DebugKnowledge.optional(),
  /** Whiteboards (D0142; once D0073's sketches): design intent, not circuit. Keyed by id. */
  sketches: z.record(z.string(), Sketch).default({}),
  /** Simulation stand-ins and results (D0097–D0099): knowledge, not circuit. */
  simulation: SimKnowledge.optional(),
  /** Simulation files sims/<name>.cir by name (D0124): each simulation's test setup, part of the design. */
  sims: z.record(z.string(), SimFile).optional(),
  /** PCB layout: rule settings and placement proposals (D0093, D0094). Knowledge, not circuit. */
  layout: LayoutKnowledge.optional(),
  /** The design's library stack and which library cell each placed part is (v20, D0206, D0207). Absent = the generic library only, nothing bound. */
  libraries: DesignLibraries.optional(),
  /** Properties of nets by name (v21, D0332): "powered from outside", who said so and why. Absent = none. */
  nets: z.record(z.string(), NetProps).optional(),
  /**
   * The pin each net's properties were last keyed by in `schematic.jsonl` (v25, D0482): net name → `<part uuid>.<pin>`.
   * Kept while that pin is on the net, so a part joining the net doesn't move the key. File bookkeeping, not design.
   */
  netAnchors: z.record(z.string(), z.string()).optional(),
  /**
   * Open merge conflict records of `schematic.jsonl` (Q0011 `kind: "conflict"` lines), carried unchanged through load
   * and save until decided (kb.conflicts.resolve); the objects hold "ours" meanwhile.
   */
  schematicConflicts: z.array(z.record(z.string(), z.unknown())).optional(),
});
export type Project = z.infer<typeof Project>;
