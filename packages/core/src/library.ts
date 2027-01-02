/**
 * Part libraries (D0206 rules 1–4 and 10, D0207): every part is a library
 * cell (D0060) with everything tied to it, libraries are folders of cells, and
 * a design keeps a stack of libraries in priority order with a policy per
 * library for agents. Lookup walks the stack.
 *
 * A **cell** (`LibraryCell`) holds: a name (an MPN for something bought, a cell
 * name for something designed), its kind (resistor … n-port), the symbol view
 * (Zhinü's `LibSymbol`, y up, as in KiCad's library files), parameters (value,
 * tolerance, …) with defaults and choices, the model view (KiCad's `Sim.*`
 * fields, which spice.ts already reads, plus an optional `.subckt` text), one
 * footprint per package choice (a KiCad footprint id, with an optional pin →
 * pad map), the datasheet, sourcing (manufacturer, MPN, alternates,
 * distributor and LCSC / JLC numbers, basic / extended) and provenance with a
 * verification level (D0016).
 *
 * A **library folder** (format `LIBRARY_SCHEMA_VERSION`, its own contract, D0013). Since v5 (Qixi Q0009, batch 27
 * e12) it looks like a project: the library's README and one ordinary cell folder per cell (Q0008's layout):
 *
 *   README.md                               front matter { format: "zhinu-library", schemaVersion, id, kind: library,
 *                                           name, title, owner?, version?, pin? }; the body is the description
 *   <cell>/README.md                        the cell's identity (front matter: id, kind: cell, library, name, partKind,
 *                                           role, sourcing, revisions, provenance, …); the body is its description
 *   <cell>/views/symbol/symbol.json         the symbol view (symbol, styles, its generator)
 *   <cell>/views/layout/footprint.json      the footprint (a footprint is the cell's layout view)
 *   <cell>/views/3d/model3d.json            the 3D view (generated and / or stored)
 *   <cell>/views/models/<entry>/            the model view (v7, Qixi Q0020): entry.json (metadata, pin map, checks) and
 *                                           the model file; KiCad's Sim.* fields (+ a .subckt) are the `kicad` entry
 *   <cell>/knowledge/family.json            the domain from the datasheet: parameters, constraints, MPN template, data
 *   <cell>/table.jsonl                      a LIBRARY cell's ordering-code table (M5): a header line { kind: "table",
 *                                           columns }, then one row per line. Not a project cell's configs: those were
 *                                           Q0007's table.jsonl until kbSchemaVersion 10 and are now the config view,
 *                                           <cell>/views/config/config.jsonl (Qixi Q0021); a project cell has no table.jsonl
 *   <cell>/views/3d/imported/<cell>.step    a stored STEP brought in (`add_model_file`; kbSchemaVersion 16, Niulang 0234)
 *   models/  functions/                     Niulang's feature-tree previews and saved 3D, and its snapshots (as in v4)
 *
 * v4 and older (still read, `migrateLibraryFiles`): `library.json` + `cells/<name>.json`, one cell per file.
 *
 * The **library stack** and **part bindings** are part of the design (design
 * format v20, `libraries.json`): which libraries the design may use, in
 * priority order, each `prefer` / `fallback` / `never`; and which cell each
 * placed part is (by symbol uuid), including a generic part later bound to a
 * real one (`from`). The generic library is always in the stack, last unless
 * placed otherwise (Ben: "default lib always there").
 *
 * Portable (D0019): no file access; the host reads and writes library folders
 * as path → text maps.
 */
import { z } from "zod";
import { LibGraphic, LibSymbol } from "./model.ts";
import type { Project } from "./model.ts";
import { Provenance } from "./provenance.ts";
import { parseValue } from "./debug-sim.ts";
import { styledSymbol } from "./symbol-style.ts";
import { defaultFieldAt } from "./symbol-edit.ts";
import { hasPartQuery, partQueryScore, partQueryWords, searchKindOfCell } from "./part-query.ts";
import { ratingOf, sameWritten } from "./bought-as.ts";
import { checkDomain, parameterProblem } from "./cell-domain.ts";
import { cellMpn } from "./cell-family.ts";
import { categoryWords } from "./categories.ts";
import { type DesignLibraries, type LibraryPolicy, type PartBinding, type StackEntry, defaultLibraries, normalizeStack } from "./library-stack.ts";
import { makerFootprint } from "./maker-footprint.ts";
import type { PartFootprint } from "./part-footprint.ts";
import { isTestbench, KICAD_MODEL_ENTRY, kicadModelEntry, libraryCellDirs, libraryCellFiles, libraryCellFolder, libraryCellFromFiles, libraryCellId, libraryCellToFiles, libraryFilesV4toV5, LibraryLayoutError, libraryReadmeText, LIBRARY_RESERVED, OLD_OWN_PARTS_LIBRARY, OWN_PARTS_LIBRARY, parseFrontMatter, readLibraryReadmeMeta } from "@zhinu/kb";

export * from "./library-stack.ts";

/**
 * 3 (batch 18 item 9, Zhinü D0386): families from datasheets: choice `labels`, a range's `series`, the `mpn`
 * template, the per-point `data` table, constraint and data `ref`s into the datasheet reading, the kept
 * datasheet copy (`datasheetFile`) and the `proposal` a cell is while a person hasn't kept it. All optional;
 * v2 → v3 changes no cell (an older Zhinü would drop the new fields on save, hence the bump).
 *
 * 4 (batch 24 item 7, Niulang D0216): a cell's 3D view may be **stored** (`views.model3d.stored`: a STEP file in
 * the library folder, a bought part's model or a feature-tree cell's preview at its defaults) and its generator
 * may be a Niulang feature tree (`niulang.feature-tree`, the function's snapshot per revision in the folder's
 * `functions/`). `model3d.generator` is optional now, so an older Zhinü would refuse such a cell: hence the bump;
 * v3 → v4 changes no cell.
 *
 * 5 (batch 27 e12, Qixi Q0009): the folder looks like a project: README.md + a cell folder per cell (README, views,
 * knowledge, table.jsonl), see the head of this file. The cells' content is unchanged, only split across files; a
 * library may say its `owner`, `version` and `pin` (a PDK at a version and hash); a cell keeps an `id`.
 */
/*
 * 6 (batch 32 g3, Zhinü D0507): a symbol keeps where its fields are drawn (`symbol.fieldAt`: Reference and Name moved
 * in the symbol window stay where they were put; the `.kicad_sym` writer writes them). v5 → v6 writes, into each
 * cell's views/symbol/symbol.json that has none, the places the writer has always used (`defaultFieldAt`), so
 * nothing moves; an older Zhinü would drop them on save, hence the bump.
 *
 * 7 (batch 32 g8, Qixi Q0020): the model view is `<cell>/views/models/<entry>/` (entry.json + the model file), several
 * entries per cell; the cell's `model` (KiCad's Sim.* fields, a .subckt) is its `kicad` entry, and `models` lists every
 * entry. v6 → v7 moves each `views/spice/model.json` into `views/models/kicad/`; v5 / v6 folders' `views/spice/model.json`
 * is still read for one version.
 *
 * 8 (batch 32 g6, Zhinü D0508): a symbol's pins may be connector pins (`members`, one square for a connector's
 * contacts, a range `D<0:7>` or a list) and each closed shape may have its own fill colour (`fillColor`, KiCad's
 * `(fill (type color) (color r g b a))`). Both are additive; v7 → v8 only bumps the README, so an older Zhinü, which
 * would drop them on save, refuses the folder instead.
 */
/*
 * 9 (batch 33 m1, Qixi Q0023): a cell may be **off-board** (`board: off`, with `plugsInto`: the connector its lead ends in
 * and the board-side mate's cell) and a cell may be a **testbench** kept beside its part (`testbench_for`, never placeable);
 * a cell's datasheet is its `views/datasheet/` view (the reading and the PDF, written by the datasheet tools, not by the
 * library format; `datasheetFile.path` points into it). All additive; v8 → v9 only bumps the README (an older Zhinü would
 * drop the new fields on save, hence the bump); the knowledge base's v11 migration moves the datasheets.
 *
 * 10 (Qixi Q0580): a cell may list `categories` (categories.ts). Additive; v9 → v10 only bumps the README, as before.
 *
 * 11 (Qixi Q0583): a cell's datasheet view is at schema 6, which the view's own reader brings older ones to. v10 → v11 only bumps
 * the README, so an older Zhinü refuses the folder instead of a view in it.
 */
export const LIBRARY_SCHEMA_VERSION = 11;
/** A cell that is off the board (v9, Q0023). */
export const isOffBoard = (c: { board?: string | undefined } | undefined) => c?.board === "off";
/** The last library format with `library.json` + `cells/<name>.json` (still read). */
export const LIBRARY_FLAT_FILES_VERSION = 4;
/** The library shipped with Zhinü (generic-library.ts). */
/** KiCad library nickname of the generic library's symbols in exported schematics. */
export const GENERIC_KICAD_LIB = "Zhinu_Generic";

/**
 * What a part is. Lookup by kind never offers a part of another kind (D0206
 * rule 9). `nport` is the parameterised block (its pin generator: D0212, S4);
 * `ic` / `module` / `other` are for real parts that aren't one of the generic
 * kinds.
 */
export const PartKind = z.enum([
  "resistor", "potentiometer", "capacitor", "inductor", "diode", "led", "zener",
  "bjt-npn", "bjt-pnp", "mosfet-n", "mosfet-p",
  "opamp", "comparator", "crystal", "switch", "fuse", "connector", "power",
  // Batch 33 g1 (D0511): the generic sources (V, I, E / G / F / H) and the battery.
  "source", "battery",
  "nport", "ic", "module", "other",
]);
export type PartKind = z.infer<typeof PartKind>;

/**
 * How a parameter's domain is given (library format v2, D0347 point 3, D0368): `free` (any value), `range`
 * (between `min` and `max`, read as values: "1", "10M"), `choice` (one of `choices`), `table` (one of the
 * values in the cell's table column of that name; a set of table parameters must be one row together).
 */
export const ParameterType = z.enum(["free", "range", "choice", "table"]);
export type ParameterType = z.infer<typeof ParameterType>;

export const CellParameter = z.object({
  /**
   * How its domain is given (v2). v1 parameters migrate to `choice` when they had choices, else `free`;
   * absent reads the same way (`parameterType`).
   */
  type: ParameterType.optional(),
  /** Default value as written on a schematic ("10k", "0603"). */
  default: z.string().optional(),
  /** Allowed values (`choice`); none = any. */
  choices: z.array(z.string()).optional(),
  /** A `range`'s ends, as values ("1", "10M"); either may be missing. */
  min: z.string().optional(),
  max: z.string().optional(),
  /** Unit for reading values ("Ω", "F", "H", "V", "A", "Hz"). */
  unit: z.string().optional(),
  /** The value is fixed by the part (a real part's 330 Ω): the domain is that one point. A generic part's parameters are free. */
  fixed: z.boolean().optional(),
  /** Symbol field it is written to when placed ("Value"); none = not written. */
  field: z.string().optional(),
  description: z.string().optional(),
  /**
   * What a choice is shown as (v3, D0386): value → label ("2" → "double (7W/3W)", "J" → "5 %"). The value is
   * what constraints, the MPN template and placed parts use; the label is only for people.
   */
  labels: z.record(z.string(), z.string()).optional(),
  /** A range's preferred-number series (v3, D0386): its values must be in it (E6 … E192, IEC 60063). Constraints can say more (`value in E24`). */
  series: z.enum(["E3", "E6", "E12", "E24", "E48", "E96", "E192"]).optional(),
});
export type CellParameter = z.infer<typeof CellParameter>;
/** A parameter's type: as given, else `choice` when it has choices, else `free`. */
export const parameterType = (p: Pick<CellParameter, "type" | "choices">): ParameterType => p.type ?? (p.choices ? "choice" : "free");

export const CellPackage = z.object({
  /** KiCad footprint id ("Resistor_SMD:R_0603_1608Metric"). */
  footprint: z.string(),
  /** Symbol pin number → footprint pad number, when they differ; none = same numbers. */
  pinMap: z.record(z.string(), z.string()).optional(),
  description: z.string().optional(),
});
export type CellPackage = z.infer<typeof CellPackage>;

/** The model view: KiCad's simulation fields (spice.ts reads them, D0097), and a subcircuit's text when it has one. */
export const CellModel = z.object({
  /** `Sim.Device`, `Sim.Type`, `Sim.Pins`, `Sim.Params`, `Sim.Name`, … written on the placed part. */
  fields: z.record(z.string(), z.string()).default({}),
  /** `.subckt … .ends` text, for parts modelled by a subcircuit. */
  subckt: z.string().optional(),
  note: z.string().optional(),
});
export type CellModel = z.infer<typeof CellModel>;

export const JlcClass = z.enum(["basic", "preferred", "extended"]);
export const CellSourcing = z.object({
  manufacturer: z.string().optional(),
  mpn: z.string().optional(),
  /** Approved alternates. */
  alternates: z.array(z.object({ manufacturer: z.string(), mpn: z.string(), note: z.string().optional() })).default([]),
  /** Distributor part numbers by distributor id ("digikey", "mouser", "lcsc", …). */
  distributors: z.record(z.string(), z.string()).default({}),
  /** LCSC / JLC number ("C25804") and JLC's library class. */
  lcsc: z.string().optional(),
  jlc: JlcClass.optional(),
});
export type CellSourcing = z.infer<typeof CellSourcing>;

/** The parameter that picks the footprint (D0207's `packages` map became this choice parameter in v2, D0368). */
export const PACKAGE_PARAM = "package";

/** Where a cell's number came from (v3, D0386): the datasheet reading (by part number / family key), its rows, the page. */
export const CellRef = z.object({ reading: z.string().optional(), rows: z.array(z.string()).optional(), page: z.number().int().min(1).optional(), note: z.string().optional() });
export type CellRef = z.infer<typeof CellRef>;

/** A constraint across parameters (D0347 point 3): an expression over their values that must hold ("W / nf >= 0.22u"). */
export const CellConstraint = z.object({
  expr: z.string().min(1),
  /** Said when it fails, short and to the point ("0402 at 1 %: 1 Ω – 10 MΩ"); the expression is shown only on hover. */
  message: z.string().optional(),
  /** Where it comes from (v3, D0386): rows of the datasheet reading ("characteristics/c3"), and the page. */
  ref: CellRef.optional(),
});
export type CellConstraint = z.infer<typeof CellConstraint>;

/**
 * A row's identity (D0347 point 3): what this point of the domain is when bought or stocked. A vendor
 * family's table is its ordering code, one row per valid MPN.
 */
export const RowIdentity = z.object({
  mpn: z.string().optional(),
  manufacturer: z.string().optional(),
  /** A company part number. */
  companyPn: z.string().optional(),
  lcsc: z.string().optional(),
  /** JLC's class of this row (D0556); the cell's when none. A word we don't know is none, not a library that can't be read. */
  jlc: JlcClass.optional().catch(undefined),
  /** The library's own tags for this part number, "|" between several ("Basic", "Approved|Long-lived"; Qixi Q0580). For people browsing; nothing else reads them. */
  tags: z.string().optional(),
});
export const CellTableRow = z.object({ values: z.record(z.string(), z.string()), identity: RowIdentity.optional() });
export type CellTableRow = z.infer<typeof CellTableRow>;
/** A table narrowing the domain: its columns are `table` parameters (or data, like a rating per row). */
export const CellTable = z.object({ columns: z.array(z.string()), rows: z.array(CellTableRow).default([]) });
export type CellTable = z.infer<typeof CellTable>;

/**
 * The MPN template (v3, D0386; lesson 2 of the RC_L experiment: "the ordering code is the family"): the part
 * number for a point of the domain, built from its inputs. `template` names fields in braces,
 * `RC{package}{tolerance}{packing}-{reel}{value}L`; a field is a parameter's value or an entry of `fields`:
 * - `from`: the parameters it follows (one or more: "packing" from package; "reel" from power and reel);
 * - `codes`: their values (joined with "," when several, in `from`'s order) → the code ("1" → "F"; "2,7" → "7W");
 *   `*` stands for any value in a key ("*,7" → "07"), the key with fewest `*` winning; no code = no MPN (said why);
 * - `format`: "rkm" writes the value as IEC 60062 RKM code (4.7 kΩ → 4K7, 100 kΩ → 100K, 10 Ω → 10R).
 * A field that is a bare parameter name is written as its value (or `format`ted). Portable (D0019).
 */
export const MpnField = z.object({
  from: z.array(z.string()).min(1),
  codes: z.record(z.string(), z.string()).optional(),
  format: z.enum(["rkm", "as-is"]).optional(),
  description: z.string().optional(),
});
export type MpnField = z.infer<typeof MpnField>;
export const CellMpn = z.object({
  template: z.string().min(1),
  fields: z.record(z.string(), MpnField).default({}),
  /** The datasheet's own example(s): inputs → MPN, checked when the family is proposed. */
  examples: z.array(z.object({ inputs: z.record(z.string(), z.string()), mpn: z.string() })).default([]),
  ref: CellRef.optional(),
});
export type CellMpn = z.infer<typeof CellMpn>;

/**
 * Data per point (v3, D0386; lesson 5): numbers that hold for some points (rated power and working voltage
 * per size, TCR per range), each row for the points whose inputs match `when` (a value or a list per input;
 * an input it doesn't name matches any). For a point, every matching row applies, the more specific later.
 * The card shows them for the picked point; the release check and derating can read them.
 */
export const CellDataRow = z.object({
  when: z.record(z.string(), z.union([z.string(), z.array(z.string())])).default({}),
  values: z.record(z.string(), z.string()),
  ref: CellRef.optional(),
});
export type CellDataRow = z.infer<typeof CellDataRow>;
export const CellData = z.object({
  /** The quantities, in the order the card shows them, with a label and unit for people. */
  columns: z.array(z.object({ name: z.string(), label: z.string().optional(), unit: z.string().optional() })).default([]),
  rows: z.array(CellDataRow).default([]),
});
export type CellData = z.infer<typeof CellData>;

/** The workspace's copy of a family's datasheet PDF (v3, D0387): where it is kept, its hash and the maker's address. */
export const CellDatasheetFile = z.object({
  /** Workspace-relative path ("common/datasheets/zrc_l/ZRC_L.pdf"). */
  path: z.string().min(1),
  sha256: z.string().min(1),
  /** The maker's address for it, where the person or agent gave one (the copy can be fetched again or compared). */
  url: z.string().optional(),
  /** The file's name when it was read ("PYU-RC_GROUP_51_ROHS_L.pdf"). */
  name: z.string().optional(),
  /** The reading in common/datasheets/ this family's numbers come from (its key). */
  reading: z.string().optional(),
});
export type CellDatasheetFile = z.infer<typeof CellDatasheetFile>;

/**
 * A cell an agent proposed (v3, D0386; like a datasheet symbol, D0135): in the library so it can be looked at
 * with every input, but not offered for placing by lookup and not placeable until a person keeps it. Keeping
 * removes this; dropping removes the cell.
 */
export const CellProposal = z.object({
  status: z.literal("proposed"),
  by: z.string(),
  at: z.string(),
  /** The tool or method that made it ("datasheet_propose_family"). */
  via: z.string().optional(),
  /** What the agent checked before proposing (examples, footprints vs KiCad's), as lines. */
  checks: z.array(z.object({ ok: z.boolean(), message: z.string() })).default([]),
  why: z.string().optional(),
});
export type CellProposal = z.infer<typeof CellProposal>;

/** A generator that makes a view (generators.ts, D0369): its id and the version this cell was made with. */
export const GeneratorRef = z.object({ id: z.string().min(1), version: z.number().int().positive(), settings: z.record(z.string(), z.unknown()).optional() });
export type GeneratorRef = z.infer<typeof GeneratorRef>;

/**
 * A view of the cell (D0347 point 4): stored (drawn by hand) or generated. The footprint view is stored per
 * value of the `package` parameter (`byPackage`) or generated; the symbol view is `symbol` itself unless a
 * generator makes it from the inputs (the n-port, the connector).
 */
export const CellViews = z.object({
  footprint: z.object({ byPackage: z.record(z.string(), CellPackage).default({}), generator: GeneratorRef.optional() }).optional(),
  symbol: z.object({ generator: GeneratorRef }).optional(),
  /**
   * A 3D model made by a generator (the standard hardware's qixi.fasteners, Zhinü D0377; a Niulang feature tree,
   * `niulang.feature-tree`, Niulang D0216), and / or stored (v4): a STEP file in the library folder (relative to it:
   * `<cell>/views/3d/imported/<cell>.step` for one brought in, Niulang 0234; `models/…` for Niulang's): the model itself
   * when there is no generator (a bought part's STEP), else a preview of the generator's output at `inputs` (the
   * defaults when the cell was saved).
   */
  model3d: z.object({
    generator: GeneratorRef.optional(),
    stored: z.object({ file: z.string().min(1), hash: z.string().optional(), inputs: z.record(z.string(), z.string()).optional() }).optional(),
  }).refine((m) => !!m.generator || !!m.stored, "a 3D view is generated, stored or both").optional(),
});
export type CellViews = z.infer<typeof CellViews>;

/** What a cell is a family of (D0347 point 2): one source document. */
export const CellSource = z.object({
  kind: z.enum(["datasheet", "standard", "pdk", "drawing", "design", "part", "spec", "other"]),
  /** The document (a datasheet's title or URL, "ISO 4762", a PDK device). */
  ref: z.string().optional(),
});

/** One revision's entry (D0347 points 5–6): who changed the function, when and why. */
export const CellRevision = z.object({ revision: z.number().int().positive(), at: z.string(), by: z.string(), note: z.string().optional(), /** Found wrong later: one line on what (Q0573). Designs on this version are warned. */ mistake: z.string().optional() });
export type CellRevision = z.infer<typeof CellRevision>;

export const LibraryCell = z.object({
  /** Unique within its library: an MPN for something bought, a cell name for something designed. */
  name: z.string().min(1),
  /** The cell's id in the knowledge base (v5, Qixi Q0009: a library cell is an ordinary cell); given when it is first saved in a folder. */
  id: z.string().optional(),
  kind: PartKind,
  /**
   * A `family` (the default: a datasheet's family, a standard, a design) or a `spec`: a generic part that
   * family cells implement (D0347 point 9, D0368). The generic library's cells are specs.
   */
  role: z.enum(["family", "spec"]).default("family"),
  /** The specs this family implements ("generic:R"): binding a generic part to it is choosing an implementation. */
  implements: z.array(z.object({ library: z.string(), cell: z.string() })).default([]),
  source: CellSource.optional(),
  description: z.string().default(""),
  keywords: z.array(z.string()).default([]),
  /** Where it is found when browsing (v10, Q0580): names of categories.ts beside `kind`, which alone part lookup compares. */
  categories: z.array(z.string()).optional(),
  /** The symbol view (D0060). Its libId is `<KiCad lib>:<cell>` as exported. */
  symbol: LibSymbol,
  /**
   * Other drawings of the same symbol (batch 14 item 19, D0331): "iec" (a box resistor) beside the
   * ANSI drawing in `symbol`, or "bar" beside a rail's arrow. Same pins in the same places, so a placed
   * part changes style without re-binding or moving a wire (symbol-style.ts). Additive: an older Zhinü
   * reading a library with styles draws the default.
   */
  styles: z.record(z.string(), z.object({ graphics: z.array(LibGraphic) })).optional(),
  /** The domain (v2): each parameter typed (free, range, choice, table). `package` picks the footprint. */
  parameters: z.record(z.string(), CellParameter).default({}),
  constraints: z.array(CellConstraint).default([]),
  table: CellTable.optional(),
  /** The views as functions of the parameters (stored or generated). */
  views: CellViews.default({}),
  model: CellModel.optional(),
  /**
   * The model view's entries (library format v7, Qixi Q0020): each its sidecar (sim-models.ts `SimModelDoc`, v2) and
   * `text`, the model file. The `kicad` entry is `model` (written from it on save).
   */
  models: z.array(z.record(z.string(), z.unknown())).optional(),
  /** The datasheet: a URL, or a workspace path (v3: `datasheetFile` keeps the copy's hash; never a path outside the workspace). */
  datasheet: z.string().optional(),
  datasheetFile: CellDatasheetFile.optional(),
  sourcing: CellSourcing.optional(),
  /** The MPN for a point (v3, D0386). */
  mpn: CellMpn.optional(),
  /** Data per point (v3, D0386). */
  data: CellData.optional(),
  /** Proposed by an agent, not kept yet (v3, D0386). */
  proposal: CellProposal.optional(),
  /**
   * Off the board (v9, Qixi Q0023, b6): a bought part that isn't soldered to a board (a solenoid, a solar panel, a fan)
   * has no footprint; placed on a schematic it is kept off the layout and the pick-and-place (KiCad 9's "Exclude from
   * board", `(on_board no)`) and stays on the BOM, marked off-board.
   */
  board: z.enum(["on", "off"]).optional(),
  /**
   * What an off-board part's lead plugs into (v9, Q0023, b6): said in words ("JST PH 2-pin header") and, when the library
   * has it, the board-side mate as its own cell (B2B-PH-K-S), offered for placing beside it.
   */
  plugsInto: z.object({ connector: z.string().min(1), mate: z.object({ library: z.string().min(1), cell: z.string().min(1) }).optional() }).optional(),
  /**
   * A testbench cell (Q0016: `testbench_for: <cell id>` in its README), kept in a library beside its part (v9, Q0023,
   * b17): never offered or placed as a part (`isTestbench`, packages/kb). Front matter spelling kept as Q0016 wrote it.
   */
  testbench_for: z.string().optional(),
  /**
   * A testbench's README fields (Qixi Q0045): what it tests, what may fill its slot, the slot's designators. A cell in a
   * library of parts carrying them is still never placeable (`isTestbench`), and `zhinu kb check` errors: it belongs in
   * `libraries/testbenches/`.
   */
  tests: z.array(z.string()).optional(),
  fits: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
  slot: z.union([z.string(), z.array(z.string())]).optional(),
  /** The revision of the function (v2, D0347 point 5): editing it makes the next one; placed parts pin theirs. */
  revision: z.number().int().positive().default(1),
  revisions: z.array(CellRevision).default([]),
  provenance: Provenance,
});
export type LibraryCell = z.infer<typeof LibraryCell>;
export type LibraryCellInput = z.input<typeof LibraryCell>;

/** A pinned outside source of a library (v5, Qixi Q0009, Q0010): a PDK or vendor download at a version and hash; its install path per machine is in `_kb/local/`. */
export const LibrarySourcePin = z.object({ name: z.string(), version: z.string(), hash: z.string().optional(), url: z.string().optional(), note: z.string().optional() });
export type LibrarySourcePin = z.infer<typeof LibrarySourcePin>;

/**
 * A field of its part numbers that a library offers as tags (Qixi Q0580): the field's name as a part number has it
 * (a row's identity, else the cell's sourcing), and how its values are shown; a value without a word is shown as it is.
 */
export const LibraryTagField = z.object({ field: z.string().min(1), show: z.record(z.string(), z.string()).optional() });
export type LibraryTagField = z.infer<typeof LibraryTagField>;

export const LibraryMeta = z.object({
  format: z.literal("zhinu-library"),
  schemaVersion: z.number().int(),
  name: z.string().min(1),
  title: z.string().default(""),
  description: z.string().default(""),
  id: z.string().optional(),
  owner: z.string().optional(),
  version: z.string().optional(),
  pin: LibrarySourcePin.optional(),
  tagFields: z.array(LibraryTagField).optional().catch(undefined),
});

export interface Library {
  name: string;
  title: string;
  description: string;
  /** v5 (Qixi Q0009): the library's id, who owns it, its version, and the outside source it is pinned to. */
  id?: string;
  owner?: string;
  version?: string;
  pin?: LibrarySourcePin;
  /** Which fields of its part numbers it offers as tags (Qixi Q0580). */
  tagFields?: LibraryTagField[];
  /** Shipped with Zhinü (the generic library); not saved to a folder. */
  builtin?: boolean;
  cells: Record<string, LibraryCell>;
  /** Cells of other libraries listed here by link, never copied (Qixi Q0009 point 3): name → where it is. From the folder's `links.json`; not saved with the cells. */
  links?: Record<string, { id: string; library: string }>;
  /** Cells in the folder that this Qixi doesn't know the kind of: left out of `cells`, each with why. Their files stay as they are. */
  leftOut?: Record<string, string>;
}

// ---------- Library folders ----------

export type LibraryFiles = Record<string, string>;

const stable = (v: unknown): string => JSON.stringify(sortKeys(v), null, 2) + "\n";
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  return v;
}

/** File name of a cell in library format v4 and older: its name with anything but letters, digits, `.`, `_` and `-` replaced. */
export const cellFile = (name: string) => `cells/${cellFolder(name)}.json`;

/** A cell's folder in a v5 library (Qixi Q0009; `@zhinu/kb` library-layout.ts). */
export const cellFolder = libraryCellFolder;
export { libraryCellFiles, libraryCellId, LIBRARY_RESERVED, OWN_PARTS_LIBRARY, OLD_OWN_PARTS_LIBRARY };

export class LibraryFormatError extends Error {}

/** One cell as the files of its folder (v5). */
export const saveLibraryCell = (library: string, c: LibraryCell): LibraryFiles => libraryCellToFiles(library, JSON.parse(JSON.stringify(c)) as Record<string, unknown>);

/** The library folder's files (v5): its README and every cell's folder. Stored models and functions are the host's. */
export function saveLibrary(lib: Library): LibraryFiles {
  const files: LibraryFiles = { "README.md": libraryReadmeText({ name: lib.name, title: lib.title, description: lib.description, ...(lib.id ? { id: lib.id } : {}), ...(lib.owner ? { owner: lib.owner } : {}), ...(lib.version ? { version: lib.version } : {}), ...(lib.pin ? { pin: lib.pin } : {}), ...(lib.tagFields ? { tagFields: lib.tagFields } : {}), schemaVersion: LIBRARY_SCHEMA_VERSION }) };
  for (const c of Object.values(lib.cells)) Object.assign(files, saveLibraryCell(lib.name, c));
  return files;
}

/** A v5 library's metadata from its README (undefined: not a library README). */
export function readLibraryReadme(text: string): z.infer<typeof LibraryMeta> | undefined {
  const raw = readLibraryReadmeMeta(text);
  if (!raw) return undefined;
  const r = LibraryMeta.safeParse(raw);
  return r.success ? r.data : undefined;
}

/** Is this file map a v5 library (README.md with library front matter)? */
export const isV5LibraryFiles = (files: LibraryFiles) => files["README.md"] !== undefined && !!readLibraryReadme(files["README.md"]);

// ---------- Format v2 (D0368) ----------

/** The footprint per package: the footprint view, stored by the `package` parameter's value. */
export const cellPackages = (c: Pick<LibraryCell, "views">): Record<string, CellPackage> => c.views.footprint?.byPackage ?? {};
/** The package a cell is placed with when none is asked: the `package` parameter's default. */
export const cellDefaultPackage = (c: Pick<LibraryCell, "parameters">): string | undefined => c.parameters[PACKAGE_PARAM]?.default;

/**
 * The `package` parameter and the footprint view for a footprint per package (what v1's `packages` and
 * `defaultPackage` said), for code that builds cells: spread into the cell, merging `parameters`.
 */
export function packageDomain(packages: Record<string, CellPackage>, defaultPackage?: string): { parameter?: CellParameter; views: CellViews } {
  const names = Object.keys(packages);
  if (!names.length) return { views: {} };
  return {
    parameter: { type: "choice", choices: names, ...(defaultPackage ? { default: defaultPackage } : {}), description: "Package: picks the footprint" },
    views: { footprint: { byPackage: packages } },
  };
}

/** A cell built the v1 way (`packages`, `defaultPackage`), as v2 input. */
export function withPackages<T extends { parameters?: Record<string, CellParameter | z.input<typeof CellParameter>>; views?: z.input<typeof CellViews> }>(cell: T, packages: Record<string, CellPackage>, defaultPackage?: string): T {
  const d = packageDomain(packages, defaultPackage);
  return {
    ...cell,
    parameters: { ...(cell.parameters ?? {}), ...(d.parameter ? { [PACKAGE_PARAM]: d.parameter } : {}) },
    // The footprint view keeps a generator the cell names (Zhinü D0376): stored packages and the generator side by side.
    views: { ...(cell.views ?? {}), ...d.views, ...(cell.views?.footprint && d.views.footprint ? { footprint: { ...cell.views.footprint, ...d.views.footprint } } : {}) },
  };
}

/**
 * One cell's JSON from library format v1 to v2 (D0368): `packages` + `defaultPackage` become the `package`
 * choice parameter and the stored footprint view; each parameter gets its type (`choice` when it had
 * choices, else `free`); the cell starts at revision 1, a family unless it's in the generic library (a spec).
 * Anything already v2 is left as it is, so running it twice changes nothing.
 */
export function upgradeCellJson(raw: unknown, opts: { spec?: boolean } = {}): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const c = { ...(raw as Record<string, unknown>) };
  const params: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries((c["parameters"] as Record<string, Record<string, unknown>> | undefined) ?? {})) {
    params[k] = v && typeof v === "object" && v["type"] === undefined ? { type: Array.isArray(v["choices"]) ? "choice" : "free", ...v } : v;
  }
  if ("packages" in c || "defaultPackage" in c) {
    const packages = (c["packages"] as Record<string, CellPackage> | undefined) ?? {};
    const d = packageDomain(packages, c["defaultPackage"] as string | undefined);
    // A v1 cell with its own `package` parameter keeps it, as long as it doesn't disagree with its packages.
    if (d.parameter) params[PACKAGE_PARAM] = { ...d.parameter, ...(params[PACKAGE_PARAM]?.["description"] ? { description: params[PACKAGE_PARAM]!["description"] } : {}) };
    const views = { ...((c["views"] as Record<string, unknown> | undefined) ?? {}), ...d.views };
    delete c["packages"];
    delete c["defaultPackage"];
    if (Object.keys(views).length) c["views"] = views;
  }
  c["parameters"] = params;
  if (c["revision"] === undefined) c["revision"] = 1;
  if (opts.spec && c["role"] === undefined) c["role"] = "spec";
  return c;
}

/**
 * The cell after a library author changed its function (D0347 point 5, D0368): the next revision, with an
 * entry saying who, when and why. Nothing changed (same content) = the same cell, same revision.
 */
export function reviseCell(prev: LibraryCell | undefined, next0: LibraryCell, by: string, note?: string, at = new Date().toISOString()): LibraryCell {
  if (!prev) return { ...next0, revision: 1, revisions: next0.revisions.length ? next0.revisions : [{ revision: 1, at, by, ...(note ? { note } : {}) }] };
  // The cell's id (library format v5, Q0009) is who it is, not its function: kept, and not a change.
  const next: LibraryCell = { ...next0, ...(next0.id ?? prev.id ? { id: next0.id ?? prev.id } : {}) };
  const body = (c: LibraryCell) => stable({ ...c, id: null, description: c.description.trim(), revision: 0, revisions: [], provenance: null });
  if (body(prev) === body(next)) return { ...next, revision: prev.revision, revisions: prev.revisions };
  const revision = prev.revision + 1;
  return { ...next, revision, revisions: [...prev.revisions, { revision, at, by, ...(note ? { note } : {}) }] };
}

/** A v5+ library's README with its format version set to `to`. */
function bumpLibraryReadme(files: LibraryFiles, to: number): LibraryFiles {
  const out: LibraryFiles = { ...files };
  const readme = files["README.md"]!;
  out["README.md"] = readme.replace(/^(schemaVersion:\s*)\d+\s*$/m, `$1${to}`);
  if (libraryFilesVersion(out) !== to) out["README.md"] = libraryReadmeText({ ...(readLibraryReadmeMeta(readme) as Parameters<typeof libraryReadmeText>[0]), schemaVersion: to });
  return out;
}

/** Library folder migrations, version N → N+1 (D0013). */
const libraryMigrations: Record<number, (files: LibraryFiles) => LibraryFiles> = {
  /** v1 → v2 (D0368): typed domains, `packages` → the `package` choice parameter + footprint view, revision 1. */
  1: (files) => {
    const out: LibraryFiles = {};
    for (const [p, text] of Object.entries(files)) {
      if (p === "library.json") out[p] = stable({ ...(JSON.parse(text) as object), schemaVersion: 2 });
      else if (/^cells\/[^/]+\.json$/.test(p)) {
        let j: unknown;
        try {
          j = JSON.parse(text);
        } catch {
          out[p] = text; // loadLibrary says which file isn't JSON
          continue;
        }
        out[p] = stable(upgradeCellJson(j));
      } else out[p] = text;
    }
    return out;
  },
  /** v2 → v3 (D0386): only new optional fields; the cells stay as they are. */
  2: (files) => ({ ...files, "library.json": stable({ ...(JSON.parse(files["library.json"]!) as object), schemaVersion: 3 }) }),
  /** v3 → v4 (Niulang D0216): a stored 3D view, the generator optional; the cells stay as they are. */
  3: (files) => ({ ...files, "library.json": stable({ ...(JSON.parse(files["library.json"]!) as object), schemaVersion: 4 }) }),
  /**
   * v4 → v5 (Qixi Q0009): `library.json` → README.md, each `cells/<name>.json` → its cell folder (README, views,
   * knowledge, table.jsonl). Content unchanged. Other files (models/, functions/) stay where they are.
   */
  4: (files) => {
    // Check every cell first, so a bad cell is said by name, then split each into its folder (content unchanged).
    for (const [p, text] of Object.entries(files)) {
      if (!/^cells\/[^/]+\.json$/.test(p)) continue;
      let j: unknown;
      try {
        j = JSON.parse(text);
      } catch (e) {
        throw new LibraryFormatError(`${p}: invalid JSON (${(e as Error).message})`);
      }
      const r = LibraryCell.safeParse(j);
      if (!r.success) throw new LibraryFormatError(`${p}: ${r.error.message}`);
    }
    try {
      return libraryFilesV4toV5(files);
    } catch (e) {
      throw e instanceof LibraryLayoutError ? new LibraryFormatError(e.message) : e;
    }
  },
  /**
   * v5 → v6 (D0507): each cell's symbol gets its fields' places (where the writer put them before), the README its
   * new version. Idempotent: a symbol that has `fieldAt` is left alone. A symbol file that isn't JSON is left as it is
   * (loadLibrary says which).
   */
  5: (files) => {
    const out: LibraryFiles = { ...files };
    for (const d of libraryCellDirs(files)) {
      const p = `${d}/views/symbol/symbol.json`;
      const text = files[p];
      if (text === undefined) continue;
      let j: { symbol?: { fields?: Record<string, string>; power?: string; fieldAt?: unknown } } & Record<string, unknown>;
      try {
        j = JSON.parse(text) as typeof j;
      } catch {
        continue;
      }
      if (!j.symbol || j.symbol.fieldAt) continue;
      out[p] = stable({ ...j, symbol: { ...j.symbol, fieldAt: defaultFieldAt({ fields: j.symbol.fields ?? {}, power: (j.symbol.power ?? "none") as LibSymbol["power"] }) } });
    }
    return bumpLibraryReadme(out, 6);
  },
  /**
   * v6 → v7 (batch 32 g8, Qixi Q0020): each cell's `views/spice/model.json` becomes its `kicad` model entry,
   * `views/models/kicad/entry.json` (+ `kicad.lib` for a .subckt). Idempotent: a cell that has the entry keeps it and
   * its old file is dropped from the map (the host moves the file on disk to the backups). A model.json that isn't
   * JSON is left as it is (loadLibrary still reads views/spice for one version and says which file is broken).
   */
  6: (files) => {
    const out: LibraryFiles = { ...files };
    const lib = readLibraryReadmeMeta(files["README.md"] ?? "");
    for (const d of libraryCellDirs(files)) {
      const old = `${d}/views/spice/model.json`;
      if (files[old] === undefined) continue;
      if (files[`${d}/views/models/${KICAD_MODEL_ENTRY}/entry.json`] !== undefined) {
        delete out[old];
        continue;
      }
      let model: Record<string, unknown>;
      try {
        model = JSON.parse(files[old]!) as Record<string, unknown>;
      } catch {
        continue;
      }
      let fm: Record<string, unknown> = {};
      try {
        fm = parseFrontMatter(files[`${d}/README.md`] ?? "").fm as Record<string, unknown>;
      } catch {
        // its README is said by loadLibrary
      }
      const name = typeof fm.name === "string" ? fm.name : d;
      const sourcing = (fm.sourcing ?? {}) as Record<string, unknown>;
      const k = kicadModelEntry({ cellId: typeof fm.id === "string" ? fm.id : libraryCellId(String(lib?.name ?? ""), name), name, ...(typeof sourcing.mpn === "string" ? { mpn: sourcing.mpn } : {}), ...(typeof fm.datasheet === "string" ? { datasheet: fm.datasheet } : {}), model });
      out[`${d}/views/models/${KICAD_MODEL_ENTRY}/entry.json`] = stable(k.doc);
      if (k.text !== undefined) out[`${d}/views/models/${KICAD_MODEL_ENTRY}/${String(k.doc.file)}`] = k.text;
      delete out[old];
    }
    return bumpLibraryReadme(out, 7);
  },
  /** v7 → v8 (D0508): connector pins and fill colours are additive: the README's version only. Idempotent. */
  7: (files) => bumpLibraryReadme({ ...files }, 8),
  /** v8 → v9 (Q0023): off-board, plugsInto and testbench_for are additive: the README's version only. Idempotent. */
  8: (files) => bumpLibraryReadme({ ...files }, 9),
  /** v9 → v10 (Q0580): categories are additive: the README's version only. Idempotent. */
  9: (files) => bumpLibraryReadme({ ...files }, 10),
  /** v10 → v11 (Q0583): the datasheet view's schema 6, which its own reader brings older ones to: the README's version only. Idempotent. */
  10: (files) => bumpLibraryReadme({ ...files }, 11),
};

/** A library folder's format version from its files (v5: README.md; older: library.json). */
export function libraryFilesVersion(files: LibraryFiles): number {
  if (files["README.md"] !== undefined) {
    const m = readLibraryReadme(files["README.md"]);
    if (m) return m.schemaVersion;
  }
  if (files["library.json"] !== undefined) return (JSON.parse(files["library.json"]) as { schemaVersion?: number }).schemaVersion ?? 0;
  return -1;
}

/** The generator id of a Niulang feature-tree cell (Niulang D0216): the part's tree is the function, its exposed parameters the domain. */
export const FEATURE_TREE_GENERATOR = "niulang.feature-tree";

/** A library folder's files at the current format (what `migrateLibraryFolder` on the host writes back). */
export function migrateLibraryFiles(filesIn: LibraryFiles): { files: LibraryFiles; from: number; to: number } {
  let files = filesIn;
  const from = libraryFilesVersion(files);
  if (from < 0) throw new LibraryFormatError("Not a Zhinü library: no README.md (kind: library) or library.json");
  let v = from;
  while (v < LIBRARY_SCHEMA_VERSION) {
    const m = libraryMigrations[v];
    if (!m) throw new LibraryFormatError(`No migration from library format v${v}`);
    files = m(files);
    const next = libraryFilesVersion(files);
    // A README and a library.json that say different versions: a step raises one and the other is read, for ever.
    if (next <= v) throw new LibraryFormatError(`This library says it is format v${v}, but its files aren't`);
    v = next;
  }
  return { files, from, to: v };
}

export function loadLibrary(filesIn: LibraryFiles): Library {
  let files = filesIn;
  const version = libraryFilesVersion(files);
  if (version < 0) throw new LibraryFormatError("Not a Zhinü library: no README.md (kind: library) or library.json");
  if (version > LIBRARY_SCHEMA_VERSION) {
    const name = files["README.md"] ? readLibraryReadme(files["README.md"])?.name : (JSON.parse(files["library.json"]!) as { name?: string }).name;
    throw new LibraryFormatError(`Library ${name ?? "?"} uses library format v${version}; this Zhinü reads up to v${LIBRARY_SCHEMA_VERSION}. Please update Zhinü.`);
  }
  if (version < LIBRARY_SCHEMA_VERSION) {
    // Older folders: their library.json (v4 and older) checked as before, then migrated in memory (D0013).
    if (version <= LIBRARY_FLAT_FILES_VERSION) {
      let meta: unknown;
      try {
        meta = JSON.parse(files["library.json"]!);
      } catch (e) {
        throw new LibraryFormatError(`library.json: invalid JSON (${(e as Error).message})`);
      }
      const m = LibraryMeta.safeParse(meta);
      if (!m.success) throw new LibraryFormatError(`library.json: ${m.error.message}`);
    }
    files = migrateLibraryFiles(files).files;
  }
  const meta = readLibraryReadme(files["README.md"]!);
  if (!meta) throw new LibraryFormatError("README.md: not a library's README (front matter format: zhinu-library, kind: library, name)");
  const cells: Record<string, LibraryCell> = {}, leftOut: Record<string, string> = {};
  for (const d of libraryCellDirs(files)) {
    let json: Record<string, unknown> | undefined;
    try {
      json = libraryCellFromFiles(files, d);
    } catch (e) {
      throw e instanceof LibraryLayoutError ? new LibraryFormatError(e.message) : e;
    }
    if (!json) continue; // a README that isn't a library cell (a notes folder)
    // A kind a newer Qixi knows, or a typing mistake: that one cell, not the library.
    const kind = json["kind"];
    if (typeof kind === "string" && !PartKind.safeParse(kind).success) {
      leftOut[String(json["name"])] = `its part kind "${kind.slice(0, 60)}" isn't one this Qixi knows (${PartKind.options.join(", ")})`;
      continue;
    }
    const r = LibraryCell.safeParse(json);
    if (!r.success) throw new LibraryFormatError(`${d}/: ${r.error.message}`);
    if (cells[r.data.name]) throw new LibraryFormatError(`${d}/: a second cell named ${r.data.name}`);
    cells[r.data.name] = r.data;
  }
  return { name: meta.name, title: meta.title, description: meta.description, ...(meta.id ? { id: meta.id } : {}), ...(meta.owner ? { owner: meta.owner } : {}), ...(meta.version ? { version: meta.version } : {}), ...(meta.pin ? { pin: meta.pin } : {}), ...(meta.tagFields ? { tagFields: meta.tagFields } : {}), cells, ...(Object.keys(leftOut).length ? { leftOut } : {}) };
}

/** A cell's domain in short (D0368): what the library view shows as its inputs. */
export interface DomainSummary {
  parameters: { name: string; type: ParameterType; default?: string; choices?: string[]; min?: string; max?: string; unit?: string; fixed?: boolean; description?: string }[];
  constraints: CellConstraint[];
  /** Table rows (the domain's points with identity, an ordering code). */
  rows: number;
  columns: string[];
  /** Views made by a generator: view → "id v<version>". */
  generated: Record<string, string>;
  implements: { library: string; cell: string }[];
}

export function domainSummary(c: LibraryCell): DomainSummary {
  const generated: Record<string, string> = {};
  if (c.views.symbol?.generator) generated["symbol"] = `${c.views.symbol.generator.id} v${c.views.symbol.generator.version}`;
  if (c.views.footprint?.generator) generated["footprint"] = `${c.views.footprint.generator.id} v${c.views.footprint.generator.version}`;
  return {
    parameters: Object.entries(c.parameters).map(([name, p]) => ({
      name, type: parameterType(p), ...(p.default !== undefined ? { default: p.default } : {}), ...(p.choices ? { choices: p.choices } : {}), ...(p.min !== undefined ? { min: p.min } : {}), ...(p.max !== undefined ? { max: p.max } : {}),
      ...(p.unit ? { unit: p.unit } : {}), ...(p.fixed ? { fixed: true } : {}), ...(p.description ? { description: p.description } : {}),
    })),
    constraints: c.constraints, rows: c.table?.rows.length ?? 0, columns: c.table?.columns ?? [], generated, implements: c.implements,
  };
}

export const librariesOf = (p: Pick<Project, "libraries">): DesignLibraries => p.libraries ?? defaultLibraries();

// ---------- Values ----------

/** Two parameter values are the same (debug-sim.ts parseValue reads "330", "4k7", "100nF", "1Meg"): numerically when both read as values, else case-insensitive text. */
export function sameValue(a: string, b: string): boolean {
  const x = parseValue(a), y = parseValue(b);
  if (x !== undefined && y !== undefined) return Math.abs(x - y) <= 1e-9 * Math.max(Math.abs(x), Math.abs(y));
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

// ---------- Lookup through the stack ----------

export interface PartQuery {
  kind?: PartKind;
  /** Wanted parameter values ("value": "330", "package": "0603"). */
  parameters?: Record<string, string>;
  /** Pin count wanted, or pin names that must all be there. */
  pins?: number | string[];
  /** Free text over name, description and keywords. */
  text?: string;
  /** Also list matches in `never` libraries (marked `allowed: false`), for people browsing. */
  includeNever?: boolean;
  limit?: number;
}

export interface PartMatch {
  library: string;
  cell: string;
  kind: PartKind;
  description: string;
  /** Position in the design's stack (0 = first). */
  rank: number;
  policy: LibraryPolicy;
  /** From a library the stack marks `fallback` (the release check flags these, D0206 rule 8). */
  fallback: boolean;
  /** Generic (not a buyable part: no MPN). */
  generic: boolean;
  /** The policy lets agents use it (not `never`). */
  allowed: boolean;
  /** The package chosen for the query (the asked one, else the default). */
  package?: string;
  footprint?: string;
  pinCount: number;
  mpn?: string;
  lcsc?: string;
  verification: string;
  /** Parameters that take only certain values (an LED's colours), with those values and the default. Additive. */
  choices?: Record<string, { values: string[]; default?: string }>;
}

/** Pin numbers of a symbol, each once (units share numbers only for stacked pins). */
/**
 * A cell's category in its library's own words (batch 18 item 2, Zhinü D0382): a `category:<name>` keyword
 * ("category:Screws"), for libraries whose cells share one part kind (the standard hardware: all `other`).
 * Undefined when the cell has none; the library view then groups by kind.
 */
export const cellCategory = (c: Pick<LibraryCell, "keywords">): string | undefined => c.keywords.find((k) => k.startsWith("category:"))?.slice("category:".length).trim() || undefined;

export const cellPinCount = (c: Pick<LibraryCell, "symbol">) => new Set(c.symbol.pins.map((p) => p.number)).size;

const packageParam = (q: PartQuery) => q.parameters?.["package"];

function matchesCell(c: LibraryCell, q: PartQuery): { ok: boolean; package?: string } {
  if (q.kind && c.kind !== q.kind) return { ok: false };
  if (q.pins !== undefined) {
    if (typeof q.pins === "number") {
      // A connector's pin count is a parameter (its cell is drawn for one count; placing makes the rest).
      const pc = c.parameters["pins"];
      const fits = cellPinCount(c) === q.pins || (pc && !pc.fixed && (!pc.choices || pc.choices.includes(String(q.pins))));
      if (!fits) return { ok: false };
    } else {
      const names = new Set(c.symbol.pins.map((p) => p.name.toUpperCase()));
      if (!q.pins.every((n) => names.has(n.toUpperCase()))) return { ok: false };
    }
  }
  let pkg = cellDefaultPackage(c);
  for (const [k, want] of Object.entries(q.parameters ?? {})) {
    if (k === PACKAGE_PARAM) {
      const hit = Object.keys(cellPackages(c)).find((p) => p.toLowerCase() === want.toLowerCase());
      if (!hit) return { ok: false };
      pkg = hit;
      continue;
    }
    const def = c.parameters[k];
    if (!def) return { ok: false };
    if (def.fixed) {
      if (def.default === undefined || !sameValue(def.default, want)) return { ok: false };
    } else if (parameterProblem(k, def, want, c.table)) return { ok: false };
  }
  if (q.text) {
    // Loose words (batch 7 item E, D0219): kind words select the kind, value words a fixed value, the rest rank.
    const words = partQueryWords(q.text);
    const value = c.parameters["value"];
    const score = partQueryScore(words, {
      kind: searchKindOfCell(c.kind), name: c.name, text: `${c.description} ${c.keywords.join(" ")} ${categoryWords(c)} ${c.sourcing?.mpn ?? ""}`,
      ...(value?.fixed && value.default ? { values: [value.default] } : {}), package: Object.keys(cellPackages(c)).join(" "),
    });
    if (hasPartQuery(words) && !score) return { ok: false };
  }
  return { ok: true, ...(pkg ? { package: pkg } : {}) };
}

/** What a cell's parameters may be, where only certain values are taken. Its package is said apart, and a fixed one isn't chosen. */
function choicesOf(c: LibraryCell): Pick<PartMatch, "choices"> {
  const list = Object.entries(c.parameters).filter(([k, p]) => k !== PACKAGE_PARAM && !p.fixed && p.choices?.length);
  return list.length ? { choices: Object.fromEntries(list.map(([k, p]) => [k, { values: [...p.choices!], ...(p.default !== undefined ? { default: p.default } : {}) }])) } : {};
}

/**
 * Parts matching a query, through the design's stack: libraries in stack
 * order, `never` libraries left out (unless `includeNever`), libraries not
 * in the stack left out. Within a library, parts with fixed parameters that
 * match (a real 330 Ω) come before free ones (a generic resistor).
 */
export function findParts(libraries: ReadonlyMap<string, Library> | Record<string, Library>, stack: readonly StackEntry[], q: PartQuery): PartMatch[] {
  const get = (n: string): Library | undefined => (libraries instanceof Map ? (libraries as ReadonlyMap<string, Library>).get(n) : (libraries as Record<string, Library>)[n]);
  const out: PartMatch[] = [];
  normalizeStack(stack).forEach((e, rank) => {
    if (e.policy === "never" && !q.includeNever) return;
    const lib = get(e.library);
    if (!lib) return;
    const hits: [number, PartMatch][] = [];
    const linked = Object.entries(lib.links ?? {}).flatMap(([n, l]) => { const from = get(l.library), cell = from?.cells[n]; return from && cell && !lib.cells[n] ? [{ c: cell, home: from.name }] : []; });
    for (const { c, home } of [...Object.values(lib.cells).map((c) => ({ c, home: lib.name })), ...linked]) {
      // A proposed cell isn't offered until a person keeps it (v3, D0386); a testbench never is (Q0023, b17).
      if (c.proposal || isTestbench(c)) continue;
      const m = matchesCell(c, q);
      if (!m.ok) continue;
      const fixedHits = Object.keys(q.parameters ?? {}).filter((k) => c.parameters[k]?.fixed).length;
      const pkg = m.package;
      hits.push([fixedHits, {
        library: home, cell: c.name, kind: c.kind, description: c.description, rank, policy: e.policy,
        fallback: e.policy === "fallback", generic: !c.sourcing?.mpn, allowed: e.policy !== "never",
        ...(pkg ? { package: pkg, footprint: cellPackages(c)[pkg]?.footprint } : {}),
        pinCount: cellPinCount(c),
        ...(c.sourcing?.mpn ? { mpn: c.sourcing.mpn } : {}),
        ...(c.sourcing?.lcsc ? { lcsc: c.sourcing.lcsc } : {}),
        verification: c.provenance.verification.level,
        ...choicesOf(c),
      }]);
    }
    hits.sort((a, b) => b[0] - a[0] || a[1].cell.localeCompare(b[1].cell));
    out.push(...hits.map((h) => h[1]));
  });
  return q.limit ? out.slice(0, q.limit) : out;
}

/** The first part an agent may use: the top of `findParts` that its policy allows. */
export const firstPart = (libraries: ReadonlyMap<string, Library> | Record<string, Library>, stack: readonly StackEntry[], q: PartQuery) =>
  findParts(libraries, stack, { ...q, includeNever: false }).find((m) => m.allowed);

// ---------- Placing a cell ----------

export interface PlaceCellOptions {
  package?: string;
  /** Parameter values ("value": "330"). */
  parameters?: Record<string, string>;
  /** Connector pin count, when the cell has a free `pins` parameter. */
  pins?: number;
  /** Which of the cell's drawings (symbol-style.ts, D0331): "iec", "bar", …; default the cell's own. */
  style?: string;
  /** Whose pads (D0556): the maker's where the cell has them complete (default), or KiCad's. */
  footprint?: FootprintChoice;
}
/** Whose pads a placed part gets: its maker's (from the datasheet, in the cell) or KiCad's library's. */
export type FootprintChoice = "maker" | "kicad";

export interface CellPlacement {
  /** The symbol to place (pins renumbered for the package's pin map; libId per variant). */
  symbol: LibSymbol;
  /** Field values for symbol.place: Value, Footprint, Datasheet, sourcing, Sim.* fields. */
  fields: Record<string, string>;
  binding: PartBinding;
  /** The maker's footprint, when the cell has a complete one: to keep with the design, also when KiCad's is used (D0556). */
  footprint?: PartFootprint;
  /** The cell has the maker's pads for this package, but not all of them: why KiCad's are used. */
  footprintWhy?: string;
  /** Things to look at in the maker's pads that it got. */
  footprintNotes?: string[];
}

/** Fields Zhinü writes for sourcing (the names the BOM and part search read, parts.ts). */
export const SOURCING_FIELDS = { manufacturer: "Manufacturer", mpn: "MPN", lcsc: "LCSC", jlc: "JLC Class" } as const;

/**
 * Is this the part the cell's own order number is for? One number is one part: what the cell is as it comes, its default
 * value, ratings, pin count and package. Another input (where a switch stands, a motor's measured current) doesn't say
 * which part it is. `label`: the part's Value where the cell has no value parameter: the cell's own, its name or its whole
 * part number. Part of a number isn't enough: AMS1117-5.0 isn't the AMS1117-3.3 that a cell AMS1117 may be bought as.
 */
function asItComes(c: LibraryCell, params: Record<string, string>, pkgName: string | undefined, label: string | undefined): boolean {
  const first = cellDefaultPackage(c);
  if (pkgName && first && pkgName !== first) return false;
  for (const [k, def] of Object.entries(c.parameters)) {
    if (k === PACKAGE_PARAM || params[k] === undefined || !(def.field === "Value" || k === "value" || k === "pins" || (!def.field && ratingOf(k)))) continue;
    if (def.default === undefined || !(sameValue(params[k]!, def.default) || sameWritten(params[k]!, def.default))) return false;
  }
  const written = (s: string | undefined) => s?.replace(/\s+/g, " ").trim().toLowerCase() ?? "", v = written(label);
  return !v || v === "~" || [c.symbol.fields["Value"], c.name, c.sourcing?.mpn].some((x) => written(x) === v);
}

/**
 * What a point of a cell is when bought, as a placed part's fields: the numbers of the table row its values pick, else
 * the cell's own where the point is what the cell is as it comes. Never another part's: no number is better (D0557).
 */
export function cellSourcing(c: LibraryCell, params: Record<string, string>, pkgName: string | undefined, rowAt: number | undefined, label?: string): Record<string, string> {
  const fields: Record<string, string> = {}, s = c.sourcing, own = asItComes(c, params, pkgName, label);
  const row = rowAt !== undefined ? c.table?.rows[rowAt]?.identity : undefined;
  const maker = row?.manufacturer ?? s?.manufacturer;
  if (maker) fields[SOURCING_FIELDS.manufacturer] = maker;
  // Where the rows have numbers of their own, a row without one has none: the cell's would order another part.
  const cells = (k: "mpn" | "lcsc" | "jlc", mine = own) => (mine && !c.table?.rows.some((r) => r.identity?.[k]) ? s?.[k] : undefined);
  const mpn = cells("mpn");
  if (mpn) fields[SOURCING_FIELDS.mpn] = mpn;
  // A family's MPN for this point, from its template (v3, D0386): what the part is when bought.
  if (c.mpn) {
    const m = cellMpn(c, { ...params, ...(pkgName ? { [PACKAGE_PARAM]: pkgName } : {}) });
    if (m.mpn) fields[SOURCING_FIELDS.mpn] = m.mpn;
  }
  if (row?.mpn) fields[SOURCING_FIELDS.mpn] = row.mpn;
  const lcsc = row?.lcsc ?? cells("lcsc");
  if (lcsc) fields[SOURCING_FIELDS.lcsc] = lcsc;
  // The class is no part's number: said once in the cell, it is for every row the cell has.
  const jlc = row?.jlc ?? cells("jlc", own || !!row);
  if (jlc) fields[SOURCING_FIELDS.jlc] = jlc;
  return fields;
}

/**
 * What placing a cell puts on the sheet: the symbol (for a package with a pin
 * map, its pins renumbered to the pads and the libId `<lib>:<cell>_<package>`),
 * the fields (parameters → their fields, the package's footprint, datasheet,
 * sourcing, model) and the binding to record. `variant` builds connectors of
 * another pin count; it's given by the generic library.
 */
export function placeCell(lib: Pick<Library, "name">, cell: LibraryCell, opts: PlaceCellOptions = {}, variant?: (cell: LibraryCell, pins: number) => LibraryCell): CellPlacement {
  let c = cell;
  if (opts.pins !== undefined && cellPinCount(c) !== opts.pins) {
    const pc = c.parameters["pins"];
    if (!pc || pc.fixed || !variant) throw new Error(`${lib.name}:${cell.name} has ${cellPinCount(c)} pins; it can't be placed with ${opts.pins}`);
    if (pc.choices && !pc.choices.includes(String(opts.pins))) throw new Error(`${lib.name}:${cell.name} comes with ${pc.choices.join(", ")} pins, not ${opts.pins}`);
    c = variant(c, opts.pins);
  }
  const packages = cellPackages(c);
  const askedPkg = opts.package ?? opts.parameters?.[PACKAGE_PARAM];
  const pkgName = askedPkg ? Object.keys(packages).find((p) => p.toLowerCase() === askedPkg.toLowerCase()) : cellDefaultPackage(c);
  if (askedPkg && !pkgName) throw new Error(`${lib.name}:${cell.name} has no package ${askedPkg} (it has ${Object.keys(packages).join(", ") || "none"})`);
  const pkg = pkgName ? packages[pkgName] : undefined;
  const params: Record<string, string> = {};
  for (const [k, def] of Object.entries(c.parameters)) {
    if (k === PACKAGE_PARAM) continue; // the binding's `package`
    const given = opts.parameters?.[k];
    if (given !== undefined && def.fixed && def.default !== undefined && !sameValue(def.default, given)) throw new Error(`${lib.name}:${cell.name} is ${k} ${def.default}, not ${given}`);
    if (given !== undefined && !(k === "pins" && opts.pins !== undefined)) {
      const why = parameterProblem(k, def, given, c.table);
      if (why) throw new Error(`${lib.name}:${cell.name}: ${why}`);
    }
    const v = given ?? def.default;
    if (v !== undefined) params[k] = v;
  }
  for (const k of Object.keys(opts.parameters ?? {})) if (!c.parameters[k] && k !== PACKAGE_PARAM) throw new Error(`${lib.name}:${cell.name} has no parameter ${k}`);
  if (opts.pins !== undefined) params["pins"] = String(opts.pins);
  // Across parameters (v2): the table parameters must be one row, the constraints must hold.
  const domain = checkDomain(c, { ...params, ...(pkgName ? { [PACKAGE_PARAM]: pkgName } : {}) }, { eachParameter: false });
  if (!domain.ok) throw new Error(`${lib.name}:${cell.name}: ${domain.problems.join("; ")}`);

  let symbol = opts.style ? styledSymbol(c, opts.style) : c.symbol;
  if (pkg?.pinMap) {
    const map = pkg.pinMap;
    symbol = { ...symbol, libId: `${symbol.libId}_${pkgName!.replace(/[^A-Za-z0-9.-]+/g, "_")}`, pins: symbol.pins.map((p) => ({ ...p, number: map[p.number] ?? p.number })) };
  }
  const fields: Record<string, string> = {};
  for (const [k, def] of Object.entries(c.parameters)) if (def.field && params[k] !== undefined) fields[def.field] = params[k]!;
  // The maker's pads where they are complete, else KiCad's (D0556).
  const pads = makerFootprint(lib.name, c, pkgName);
  const own = pads.asked && pads.why === undefined ? pads : undefined;
  const useOwn = own && (opts.footprint !== "kicad" || !pkg?.footprint);
  if (useOwn) fields["Footprint"] = own.libId;
  else if (pkg) fields["Footprint"] = pkg.footprint;
  if (c.datasheet) fields["Datasheet"] = c.datasheet;
  const sourcing = cellSourcing(c, params, pkgName, domain.row);
  Object.assign(fields, sourcing);
  for (const [k, v] of Object.entries(c.model?.fields ?? {})) {
    // The model's pins are named by symbol pin number: renumber them with the package's pin map too.
    fields[k] = k === "Sim.Pins" && pkg?.pinMap ? v.replace(/(^|\s)([^=\s]+)=/g, (_m, sp: string, n: string) => `${sp}${pkg.pinMap![n] ?? n}=`) : v;
  }
  const binding: PartBinding = { library: lib.name, cell: cell.name, ...(pkgName ? { package: pkgName } : {}), parameters: params, revision: cell.revision, ...(Object.keys(sourcing).length ? { gave: { ...sourcing, ...(fields["Footprint"] ? { Footprint: fields["Footprint"] } : {}) } } : {}) };
  return { symbol, fields, binding, ...(own ? { footprint: own.footprint } : {}), ...(useOwn && own.notes.length ? { footprintNotes: own.notes } : {}), ...(pads.asked && pads.why !== undefined ? { footprintWhy: pads.why } : {}) };
}

/** The binding of a placed part, if it has one. */
export const bindingOf = (p: Pick<Project, "libraries">, uuid: string): PartBinding | undefined => p.libraries?.bindings[uuid];
