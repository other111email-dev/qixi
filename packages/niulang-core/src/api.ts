/**
 * Niulang's one command API (Zhinü hard rule 3, D0004: the UI never changes
 * files directly; agents, the CLI and the app call the same commands). The
 * contract between batch-8's S1 (server, `@niulang/kb`) and S2 (the app):
 * docs/batch-8.md.
 *
 * Transport (S1): `POST /rpc` with `{ method, params }` → `{ result }` or
 * `{ error: { message } }`; files under the knowledge base root (STEP) by
 * `GET /kb-file/<path relative to the root>`. The CLI and the MCP server call
 * the same handlers in-process.
 */
import type { CellThere, Wheel } from "@zhinu/core";
import type { FlatBend } from "./sheet-metal.ts";
import type { SheetDfmFinding } from "./sheet-metal-tech.ts";
import type { BuildTimings, EngineProblem, ShapeProps } from "./engine.ts";
import type { BodyColours } from "./colour.ts";
import type { BodyTree, EdgePick, Feature, PadFeature, RefChange, SnapCatchFeature, SnapClipFeature, StepResult } from "./features.ts";
import type { FrameCorner, FrameCut } from "./frame.ts";
import type { SnapEstimate } from "./snap.ts";
import type { Assembly, Body, FitReport, Interface, Cell, NamedRef, Provenance, Transform, Vec3 } from "./format.ts";
import type { ClashReport, SweepReport, SweepStep } from "./clash.ts";
import type { StrengthField, StrengthView } from "./strength.ts";
import type { MotionCourse, MotionDrive, MotionFrames, MotionScene, MotionView } from "./motion.ts";
import type { ShapeMade } from "./shapes.ts";
import type { VibrationField, VibrationView } from "./vibration.ts";
import type { HeatField, HeatPlaceTime, HeatView } from "./heat.ts";
import type { ExplodedView, ExplodeStepDraft } from "./explode.ts";
import type { WalkStepDraft, WalkthroughView } from "./walkthrough.ts";
import type { CableSpec, LengthProposalRecord, Route, RouteDraft, RouteGeometry } from "./route.ts";
import type { LengthProposal, RouteDriveReport } from "./route-plan.ts";
import type { Mesh } from "./engine.ts";
import type { SliceLayers } from "./slice-layers.ts";
import type { HitAnswer, Mate, MateDraft, MateEnd, MateProposal, MateSolveReport, MateSuggestion, MateType, NestedMate } from "./mates.ts";
import type { Sketch, SketchDraft, SketchSupport } from "./sketch.ts";
import type { SketchOp } from "./sketch-edit.ts";
import type { SolveReport } from "./sketch-solve.ts";
import type { DrawAnswer, DrawCamera, DrawReading, Px } from "./draw.ts";
import type { DriveInfo, DriveStep } from "./drive.ts";
import type { Measurement } from "./measure.ts";
import type { IntentAbout, IntentAdded, IntentKind } from "./intent.ts";
import type { Configuration, ParamTable } from "./params.ts";
import type { MassProps } from "./outputs.ts";
import type { MakeCheckRow, MakeFinding } from "./make-check.ts";
import type { Making, Process } from "./making-tech.ts";
import type { MeshAbout } from "./mesh-body.ts";
import type { SizeSide } from "./tolerance.ts";
import type { DimAnchor, DimAnswer, DrawingAnswer, DrawingDim, SheetSize, TitleBlock, ViewKind, ViewPick } from "./drawing.ts";

/** "Can it be made?" (Niulang 0250): the one number of one feature that gives a finding the size asked for (`feature.edit`). */
export interface MakeFix { feature: string; title: string; field: string; from: number; to: number; words: string }
export interface BodyMakeReport {
  body: string;
  title: string;
  /** Every check of this way of making, those without a limit too. */
  checks: MakeCheckRow[];
  /** `names`: the named faces among `faces`. */
  findings: (MakeFinding & { names: string[]; fix?: MakeFix })[];
  /** What the check doesn't see. */
  notes: string[];
  /** Why this body couldn't be checked. */
  error?: string;
}
export interface MakeReport {
  item: string;
  title: string;
  making: Making;
  words: string;
  technology?: { id: string; name: string };
  bodies: BodyMakeReport[];
  /** Bodies left out (a mesh with an exact body made from it), in words. */
  left: string[];
  /** What it was judged by (the part, how it is made, the limits), as `make.get` gives it: another one, and this answer no longer holds. */
  stamp: string;
  text: string;
}

/** What `mesh.look` answers (Niulang 0249). */
export interface MeshLook {
  body: string;
  triangles: number;
  /** Closed and facing out already, so there is nothing to mend. */
  sound: boolean;
  /** Whether a mend with these numbers closes it. */
  closes: boolean;
  /** What the mend would do, each in words. */
  would: string[];
  /** The 200 largest. */
  holes: { /** Largest distance across, mm. */ size: number; sides: number; at: [number, number, number]; filled: boolean; why?: string }[];
  /** What would still keep it open, and where (mm). */
  left: { what: string; at: [number, number, number] }[];
  text: string;
}

/** What `body.exact` answers (Niulang 0248). Lengths in mm. */
export interface ExactAnswer {
  ok: boolean;
  /** All of it in words. */
  text: string;
  /** Which of the mesh's faces aren't flat, round, a cone or a ball: how many areas, and their share of the surface (0 to 1). */
  areas?: { faces: number[]; count: number; share: number };
  max?: number;
  usual?: number;
  within?: number;
  /** Where the largest distance is. */
  at?: Vec3;
  faces?: { flat: number; round: number; cone: number; ball: number };
  /** What isn't recognised and stays the mesh's flat triangles (Niulang 0256), not among `faces`; also said in `text`. `areas` says which of the mesh's faces hold them. */
  kept?: { triangles: number; areas: number; share: number; beside?: number; joins: number };
  volume?: number;
  meshVolume?: number;
  /** What to look at before keeping it, in words (also in `text`): rounds the mesh draws with so few flat sides that they may be meant flat. */
  careful?: string;
  /** With `try`: the shape, to look at before keeping it. */
  mesh?: Mesh;
  /** With `try`: which of `mesh`'s faces (from 0) are the triangles in `kept`, to colour them. */
  keptFaces?: number[];
  /** Kept: the new body, as body.get gives it. */
  made?: BodyAnswer;
}

/** One face as `body.faces` lists it. */
export interface FaceRow {
  face: number;
  surface: "plane" | "cylinder" | "other";
  area: number;
  /** A flat face's outward normal; a round one's axis. */
  dir?: Vec3;
  /** A flat face's middle; a point on a round one's axis. */
  at: Vec3;
  radius?: number;
  /** A round face: true for a hole, false for a shaft. */
  hollow?: boolean;
  fit?: { max: number; rms: number; triangles: number; rough?: true };
  /** Its named reference, when it has one. */
  ref?: string;
}

/** A body ready to draw: its node, where the STEP is, and its refs. */
export interface BodyView {
  body: Body;
  /** Path of the STEP relative to the knowledge base root, for `GET /kb-file/…`. */
  step: string;
  refs: NamedRef[];
  /**
   * What points at each ref from elsewhere in the knowledge base (an interface, a mate, a feature, a knowledge
   * fact), by ref id; refs nobody uses are left out. Details lists only refs that matter (Niulang D0079; added in
   * batch 15, optional: an older session doesn't send it).
   */
  refUsers?: Record<string, RefUser[]>;
  /** Its colours resolved (Niulang D0227; additive, optional: an older session doesn't send it), for the 3D and assembly views. */
  colours?: BodyColours;
}

/** A size of a part and its tolerance (Niulang 0246), as `tolerance.get` answers it. */
export interface SizeAnswer {
  /** The feature it is kept with, and under which size ("diameter", "length", "ref:…", "between:…": features.ts `tolerances`). */
  feature: string;
  title: string;
  key: string;
  /** Ø (a round one) or a length, mm. */
  round: boolean;
  nominal: number;
  /** A hole (or slot), a shaft (or width), or a step (a depth, a height: no fit). Absent: not known. */
  side?: SizeSide;
  /** What it is in words ("Hole 1 Ø8"), and as a drawing shows it ("Ø8 H7"). */
  words: string;
  label: string;
  /** Its tolerance now, an agent's proposal included (`proposed`); `limits` in mm, or `why` there are none. */
  tolerance?: { text: string; limits?: string; why?: string; by: string; at: string; reason?: string; proposed?: boolean };
}

/** What `colour.set` did (Niulang D0227). */
export interface ColourAnswer {
  /** What was coloured: a face (ref id), a feature, a body or a part (item id). */
  target: { kind: "face" | "feature" | "body" | "part"; id: string; title: string };
  /** "#rrggbb", or absent when cleared. */
  colour?: string;
  /** The body (bodies, for a part) whose colours changed, resolved again. */
  bodies: { body: string; colours: BodyColours }[];
  text: string;
}

/** Something that uses a ref (Niulang D0079): the node that points at it, its kind, and its title if it has one. */
export interface RefUser { id: string; kind: string; title?: string }

/** An item with what the viewer needs to draw it. */
/** How long opening took on the server (batch 19 item 8, Niulang D0142): total ms, and whether the knowledge base was kept or read again. */
export interface OpenTimings {
  ms: number;
  kb: "kept" | "read";
}

export interface ItemView {
  /** item.get's own answer only (additive). */
  timings?: OpenTimings;
  item: Cell;
  /** Folder of the item relative to the knowledge base root. */
  dir: string;
  bodies: BodyView[];
  /** A generated part with teeth (0244), while its shape is still the one that was made: what a coupling needs to mesh it. */
  wheel?: Wheel;
  /** For a board item: holes and outline read from its board (Zhinü's board model), in board mm, y down as KiCad. */
  board?: {
    holes: { ref: string; part?: string; at: [number, number]; diameter: number }[];
    outline: [number, number][][];
    thickness: number;
    /** Tallest thing per footprint, for clearance (height in mm above the top face; FITTED where the board doesn't say). */
    heights: { ref: string; part?: string; /** Footprint centre, board mm (added by S1, optional). */ at?: [number, number]; height: number; source: "claim" | "model" | "fitted" }[];
    /** Every drilled hole by kind and size, as KiCad's drill files count them (Niulang D0026; added in session API v2, optional). */
    drills?: DrillCounts;
  };
}

/** A hole kind on a board: mounting holes (the footprints Niulang calls mounting holes), plated pad holes, non-plated holes, through vias, blind/buried vias. */
export type DrillKind = "mounting" | "plated-pad" | "non-plated" | "via" | "via-blind-buried";

/** Holes of one kind and size. `diameter` is the narrower side for a slot (KiCad's tool size), `slot` its w × h. */
export interface DrillSize { diameter: number; slot?: [number, number]; plated: boolean; count: number }

export interface DrillCounts {
  /** All drilled holes: equals the hits in `kicad-cli pcb export drill` (PTH + NPTH files, every layer pair). */
  total: number;
  kinds: { kind: DrillKind; count: number; sizes: DrillSize[] }[];
}

export interface AssemblyView {
  /** assembly.get's own answer only (additive). */
  timings?: OpenTimings;
  assembly: Assembly;
  item: Cell;
  /** `config`: the part's own config in the assembly's config (BOM & configs, Qixi Q0022: "bracket: short"), additive. */
  /**
   * `body` (Niulang 0229, additive): the instance places this one of the assembly cell's own bodies (`view` then holds
   * only it); `supplied`: it comes with the cell (no parts-list line).
   */
  instances: { id: string; alias: string; transform: Transform; view: ItemView; config?: string; body?: string; supplied?: boolean; /** The sub-assembly's instance it sits in (0243, additive; only where the nesting is asked for): `id` is then `<in>/<its id there>`, its place in this assembly. */ in?: string }[];
  /**
   * The parts list (Niulang 0229, additive): one line per cell bought on its own, with how many. The cell's own bodies
   * and instances supplied with it are no lines; `supplied` lists those cells (they come inside it).
   */
  bom?: { lines: BomLine[]; supplied: BomLine[] };
  interfaces: Interface[];
  /** Its exploded views (Niulang D0172, additive): views/assembly/explode.json. */
  exploded?: ExplodedView[];
  /** It comes with a motion setup (Niulang 0258, additive): views/assembly/motion.json is there. */
  motion?: true;
  /**
   * The row of its cell's table shown (Qixi Q0007, additive): an option's instance holds the row's cell, or is left
   * out (none). `rows`: every row's id, the first the default. Absent: the cell has no table.
   */
  row?: { row: string; rows: string[]; partNumber?: string; applied: string[] };
  /** Its table didn't read, or the row asked for isn't in it: shown as drawn (no row), and why. */
  rowError?: string;
  /** Its cable routes with their geometry (Qixi Q0025, additive; assembly.get only, left out when there are none). */
  routes?: { route: Route; geometry: RouteGeometry; cable?: CableSpec }[];
}

/**
 * What `open` answers (batch 41 v1): everything the first frame of a cell needs, the nesting resolved on the server.
 * `assembly.instances` holds a sub-assembly's parts after it, as `<instance>/<sub-instance>` with `in` (the instance
 * they sit in) and their transform in the top assembly; `depth` is how many levels were followed (1: no sub-assembly).
 */
export interface OpenAnswer {
  kind: "item" | "assembly";
  /** A part (or board): as item.get answers it. */
  item?: ItemView;
  /** An assembly: as assembly.get answers it, with its sub-assemblies' parts too. */
  assembly?: AssemblyView;
  /** The feature tree of each body that has one, by body id (as body.get); an imported STEP has none. */
  trees: Record<string, BodyTreeView>;
  /**
   * Each STEP the first frame draws, and whether its `.mesh` (Niulang D0113) is beside it. `hash` (batch 41 m1, Niulang
   * 0238; additive): the STEP hash the mesh was made from; the page fetches `/kb-file/<step>.mesh?v=<hash>`, which the
   * browser may keep (a changed STEP has another hash, so another address).
   */
  meshes: { step: string; mesh: boolean; hash?: string }[];
  depth?: number;
  /** Where following the nesting stopped (a cell containing itself, a sub-assembly that didn't read). */
  nestProblems?: string[];
  timings: { ms: number };
}

/** One line of an assembly's parts list (Niulang 0229): a cell and how many of it. */
export interface BomLine { cell: string; title: string; qty: number; partNumber?: string; /** The pieces to saw for one of it, when it has frames (0254, additive). */ cuts?: BomCut[] }
/** Pieces of a frame sawn alike (Niulang 0254): tip to tip in mm, each end's angle off square in degrees (0: square). `frame`: the feature's title. */
export interface BomCut { frame: string; profile: string; length: number; angles: [number, number]; count: number; /** What those leave open, in words (frame.ts). */ note?: string }

/** One cable route with its geometry (Qixi Q0025): what route.get / route.set answer. */
export interface RouteAnswer {
  route: Route;
  geometry: RouteGeometry;
  /** The cable cell's conductors, when they were read (zhinu-link on, the cell has a schematic). */
  cable?: CableSpec;
  /** The swept solid (route.get with `sweep`): where its STEP went, its size, its mesh, how long it took. */
  sweep?: { volume: number; area: number; step: string; mesh: Mesh; ms: number };
}

/** The other side(s) of a subject's interfaces: the answer to "what's on the other side of P5?". */
export interface AcrossAnswer {
  subject: string;
  /** Readable sentence, with no model (Zhinü D0009). */
  text: string;
  matches: { interface: Interface; other: Interface["sides"][number]; otherName: string }[];
}

/** An assembly after assembly.create / add / remove: the item, its instances and where each new one went. */
/** Where a placed library part came from (written next to its body). */
export interface LibraryPin {
  library: string;
  cell: string;
  revision: number;
  inputs: Record<string, string>;
  generator: string;
  version: number;
  inputsHash: string;
  /** v2 (Niulang D0135, additive): the grade in words ("A2-70", "steel 12.9, black oxide"); a v1 pin has none: "material not set". */
  grade?: string;
  /**
   * A knowledge base cell's part (Niulang D0216, additive): a hash of the part's function as placed. Placing the same
   * point again reuses the part only while it still matches (not after it was edited by hand).
   */
  functionHash?: string;
  /** A generated part with teeth (0244, additive): module and teeth, or the belt it takes. */
  wheel?: Wheel;
}

/** A pin's grade as shown: its own, else from its inputs, else "material not set" (a v1 pin: never guessed). */
export const pinGrade = (p: Pick<LibraryPin, "grade" | "inputs">): string => p.grade ?? (p.inputs["material"] ? [p.inputs["class"] && p.inputs["class"] !== "none" ? p.inputs["class"] : p.inputs["material"], p.inputs["finish"] && p.inputs["finish"] !== "plain" ? p.inputs["finish"] : ""].filter(Boolean).join(", ") : "material not set");

export interface LibraryPlaceAnswer {
  item: string;
  title: string;
  /** The part was built now (false: it was in the project already, reused). */
  built: boolean;
  /** Named references on the part: name → ref id (`ref:<id>` in a mate). */
  refs: Record<string, string>;
  /** The assembly it went into, and its new instance. */
  assembly?: AssemblyAnswer;
  instance?: string;
  pin: LibraryPin;
  text: string;
}

/**
 * One exposed input of a part saved as a library cell (Niulang D0216): a parameter of the part (niulang_params),
 * as a free number with a range (`min` / `max`, mm), a list of `choices`, or a column of the cell's table (`rows`).
 * Absent type: `choice` with choices, `range` with min or max, `table` when the rows name it, else `free`.
 */
export interface CellInput { name: string; type?: "free" | "range" | "choice" | "table"; min?: string; max?: string; choices?: string[]; default?: string; description?: string }

/** Save a part (its feature tree) as a library cell, or its next revision (Niulang D0216). */
export type LibraryAddParams = {
  item: string;
  /** Library folder name under libraries/ (default "my-parts", made when missing). */
  library?: string;
  libraryTitle?: string;
  /** The cell's name (default from the part's title). */
  cell?: string;
  description?: string;
  inputs?: CellInput[];
  /** The table (each row: input → value), for inputs of type table. */
  rows?: Record<string, string>[];
  /** Why (the revision's note). */
  note?: string;
  /**
   * A library cell with the maker's STEP (`<cell>/views/3d/imported/<cell>.step`, brought in with `add_model_file`):
   * what is wrong with it (units, orientation, broken solids, …). Only then does Niulang write a STEP of its own; the
   * maker's is kept and its record marked rejected with this reason (batch 37 s4, Niulang 0236). Additive.
   */
  makerStepBad?: string;
  by: string;
};

/** A part placed from a library cell (Niulang D0216): its pinned revision and inputs, and where it is used. */
export interface LibraryUse {
  item: string;
  title: string;
  revision: number;
  inputs: Record<string, string>;
  assemblies: { id: string; title: string }[];
  /** Pinned to an older revision whose function differs from the newest: taking the newest would change it. */
  wouldChange: boolean;
}

export interface LibraryUsesAnswer {
  library: string;
  cell: string;
  revision: number;
  uses: LibraryUse[];
  /** The source part's tree differs from the newest revision (saved again, it would be the next revision). */
  sourceChanged?: boolean;
  text: string;
}

export interface LibraryAddAnswer extends LibraryUsesAnswer {
  /** The cell is new (revision 1). */
  created: boolean;
  /** A new revision was made (false: nothing changed, the same revision). */
  revised: boolean;
  /** The function's snapshot and the preview, relative to the knowledge base. */
  files: string[];
}

/** Place a library cell (Niulang D0131): which cell, its inputs, and the assembly it goes into (or a new one's title). */
export type LibraryPlaceParams = { library?: string; cell: string; inputs?: Record<string, string>; assembly?: string; assemblyTitle?: string; project?: string; by: string };

export interface AssemblyAnswer {
  /** Made new, and another project has a cell of this name too (Qixi Q0101). */
  also?: CellThere;
  item: Cell;
  assembly: Assembly;
  /** Instances this call added, with where they were put (assembly mm). */
  placed: { instance: string; alias: string; item: string; at: Vec3 }[];
  /** Instances and mates this call took out. */
  removed: { instances: string[]; mates: string[] };
  text: string;
}

/** A drive's answer: the value and its limits, the frames (positions per step), and the sweep in words. */
export interface DriveAnswer {
  drive: DriveInfo;
  frames: { value: number; transforms: Record<string, Transform>; holds: boolean; misses: string[]; ms: number }[];
  steps: DriveStep[];
  /** Set when `keep` stored the value. */
  kept?: { mate?: string; value: number };
  text: string;
}

export interface Methods {
  /** Cells in the knowledge base (found by their README's `kind: cell` front matter, never by path: D0108, Q0008). */
  /** `children`: the cells an assembly is made of (its assembly view's instances, ids, e11), for the dropdown's related items (Niulang D0077; added in batch 15, optional). */
  /** `folders`: where the item lives, absolute (its folder; a board's design and KiCad folders), for Zhinü's This project (Niulang D0106; session API 11). */
  /** `project`: the project it is in (folder under projects/ and title), for both apps' This project and All (Niulang D0115, D0116; session API 19). */
  /**
   * `noBody` (session API 38, batch 30 e3, Niulang 0228): a board cell with no board file to read as a body (a Zhinü
   * schematic): Niulang can't open it, so its Workspace and Find a cell… leave it out. Additive.
   */
  "items.list": { params: Record<string, never>; result: { id: string; title: string; cellKind: Cell["cellKind"]; dir: string; children?: string[]; folders?: string[]; project?: { folder: string; title: string }; noBody?: true; views?: string[] }[] };
  /** The knowledge base's projects (Zhinü D0364), by title, with their items' folder names (session API 19). */
  "projects.list": { params: Record<string, never>; result: { folder: string; title: string; main?: string; items: string[] }[] };
  "item.get": { params: { item: string }; result: ItemView };
  "assembly.get": { params: { item: string; /** A row of its cell's table (Q0007); default the first. */ row?: string }; result: AssemblyView };
  /**
   * Open a cell in one round trip (batch 41 v1, session API 45): a part with its bodies' feature trees, or an assembly with
   * every sub-assembly followed to any depth, and the STEPs the first frame draws (kb-niulang/src/open.ts). Reads only.
   */
  "open": { params: { item: string; /** An assembly's row of its cell's table (Q0007); default the first. */ row?: string }; result: OpenAnswer };
  // ── Making assemblies (Niulang D0086, D0087; batch 16 item 1) ──
  /**
   * A new assembly cell from parts: its `README.md` (identity) and `views/assembly/assembly.json` with one
   * instance per part (qty of them), each set off to the side of the ones
   * before it (not on top). Its id is from the title unless given. Written with the caller's provenance.
   */
  /** `project` (Niulang D0115): the project folder it goes in; without it, the project its parts share, else its own. */
  /**
   * Niulang 0229 (additive): `id` may name an existing cell that has no assembly view yet (a library cell, a part with
   * bodies): its assembly view is made in its own folder, and `parts` may name its own bodies (`body`, item left out or
   * the cell itself) and mark parts `supplied` (they come with the cell: no parts-list line).
   */
  "assembly.create": { params: { title: string; id?: string; parts: { item?: string; qty?: number; body?: string; supplied?: boolean }[]; project?: string; by: string }; result: AssemblyAnswer };
  /**
   * Add a part (qty instances, default 1) to an assembly, beside what's there. Niulang 0229 (additive): `body` places
   * one of the assembly cell's own bodies (item left out, or the assembly's own cell); `supplied` marks the part as
   * supplied with the cell.
   */
  "assembly.add": { params: { assembly: string; item?: string; qty?: number; body?: string; supplied?: boolean; by: string }; result: AssemblyAnswer };
  /** Mark an instance supplied with the cell, or not (Niulang 0229): a supplied part is no line of the parts list. */
  "assembly.supplied": { params: { assembly: string; instance: string; supplied: boolean; by: string }; result: AssemblyAnswer };
  /** Take one instance out (by instance id or alias, or an item id: its last instance), and the mates that use it. */
  "assembly.remove": { params: { assembly: string; instance: string; by: string }; result: AssemblyAnswer };
  /** Put a placed part where it is told (Niulang 0270): its zero at `at` (mm), turned about fixed x, y, z (°). Mates aren't asked: one that holds it wins at the next solve. */
  "assembly.place": { params: { assembly: string; instance: string; at?: Vec3; turn?: Vec3; by: string }; result: AssemblyAnswer };
  /**
   * Put a simple shape into an assembly in one go (Niulang 0270): a part of its own, made as a pad like any other, placed,
   * and set in the assembly's Motion: held still, or loose with a mass, with a friction if one is given. `title` of an assembly
   * that isn't there yet with `create`: makes it. A shape's zero is the middle of its underside; a ramp rises along x.
   */
  "assembly.shape": { params: { assembly: string; create?: boolean; project?: string; shape: ShapeMade; title?: string; at?: Vec3; turn?: Vec3; grams?: number; friction?: number; from?: string; by: string }; result: AssemblyAnswer };
  /**
   * Mirror parts of an assembly across a plane (Niulang 0240, additive): each named instance gets a second one at its
   * mirrored place. `plane`: assembly mm, or a flat face of an instance (`ref`, id or name). `copy` "opposite" places the
   * part's opposite hand, a cell of its own whose bodies are mirrored copies that follow the part (made once per part);
   * "same" places the part itself, turned to its mirrored place. Default: "opposite" for a part, "same" for library cells,
   * boards and assemblies (which can't be made as an opposite hand).
   */
  "assembly.mirror": { params: { assembly: string; instances: string[]; plane: { origin?: Vec3; normal: Vec3 } | { instance: string; ref: string }; copy?: "opposite" | "same"; by: string }; result: AssemblyAnswer };
  // ── Library cells into assemblies (Niulang D0131, Zhinü D0377; batch 17 item 15) ──
  /**
   * A standard hardware cell with its inputs (size, length) as a part: built once per cell and inputs (its id is the
   * recipe's, "iso4762-m3x10"; reused after), its refs named ("head underside", "shank axis", "tip"), and an
   * instance added to `assembly` (or a new assembly `assemblyTitle`), beside the others. Inputs off the domain are refused in words.
   */
  "library.place": { params: LibraryPlaceParams; result: LibraryPlaceAnswer };
  /**
   * Save a part as a library cell (Niulang D0216, D0347 rules 4–6): its feature tree is the function, the chosen
   * parameters are the inputs (range, choices or a table), kept in the knowledge base's `libraries/<library>/` (the
   * folder Zhinü's Library view lists) with a preview STEP at the defaults. Again on the same cell: the next revision
   * when the tree or the inputs changed, and which placed parts would change.
   */
  "library.add": { params: LibraryAddParams; result: LibraryAddAnswer };
  /** The parts placed from a cell, the revision each is pinned to, and which would change with the newest (Niulang D0216). */
  "library.uses": { params: { library?: string; cell: string }; result: LibraryUsesAnswer };
  /** The libraries' 3D cells in words: the standard hardware and the knowledge base's own (Niulang D0216). */
  "library.find": { params: { text?: string }; result: { text: string } };
  // ── Driving a joint (Niulang D0088, D0089; batch 16 item 2) ──
  /**
   * Drive one value: an angle / distance mate (`mate`), or an instance's free movement (`instance`, `motion` its
   * index in the solve's free list). With `value`: the frame there. With `from` / `to` / `steps`: a sweep, step by
   * step, each from the last (what moved, what stopped holding, the frame time). Nothing is written, unless `keep`
   * with `value` (a person only): a mate's angle or gap is set to it (mate.edit), a free movement's positions are
   * stored in assembly.json. `min` / `max`: the limits (default 0–180° for an angle mate, ±180° for a turn, ±50 mm),
   * stored on the joint when given (`views/assembly/drives.json`, D0119; with `by`), used when not given.
   */
  "drive": { params: { assembly: string; mate?: string; instance?: string; motion?: number; value?: number; from?: number; to?: number; steps?: number; min?: number; max?: number; keep?: boolean; by?: string }; result: DriveAnswer };
  /**
   * Name a reference from faces picked in the viewer. `faces` are B-rep face
   * indices of the body's STEP as occt-import-js reads it now: transient,
   * turned into fingerprints and geometry by the server, never stored
   * (Niulang D0003).
   */
  /** `corner` (batch 18 item 5, Niulang D0137): name the corner where `faces` meet, at this point (body mm); the ref is a point. */
  "ref.name": { params: { body: string; name: string; role?: NamedRef["role"]; faces: number[]; /** The body's shape the numbers are of (`body.faces`' `shape`, a body's `stepHash`): refused when it has another now (Qixi Q0105). */ shape?: string; corner?: Vec3; by: string }; result: NamedRef };
  "ref.rename": { params: { ref: string; name: string; by: string }; result: NamedRef };
  "interface.add": { params: { assembly: string; interface: Omit<Interface, "id" | "kind" | "about" | "provenance">; by: string }; result: Interface };
  /** Pair every board hole with the nearest mount ref (within a few mm), as proposals the person keeps or drops. */
  "interface.propose": { params: { assembly: string }; result: Omit<Interface, "id">[] };
  "fit.check": { params: { assembly: string }; result: FitReport };
  /** `subject`: a designator ("P5"), a ref name ("Standoff 2") or a subject key (`ref:<id>`, `part:<uuid>`). */
  across: { params: { assembly: string; subject: string }; result: AcrossAnswer };
  /**
   * Pad a sketch into a solid (Niulang D0029; FreeCAD's PartDesign::Pad, Length type): writes the sketch, the
   * feature, the body's STEP and the named refs of its faces (D0030), all with the caller's provenance. With
   * `feature`, re-pads that feature (refs keep their ids). An `item` that doesn't exist yet is made, as a
   * mechanical part titled `itemTitle`. The engine runs in a worker (D0023).
   */
  pad: { params: PadCommand & { by: string }; result: PadAnswer };
  /** A body's feature tree as it stands (Niulang D0031): features in order, each with its last build, what it uses and what uses it. Give `body`, or `item` for its first body. */
  "body.get": { params: { body?: string; item?: string }; result: BodyTreeView };
  /**
   * The faces of a body by the numbers `ref.name` takes (Niulang 0242), largest first: what each is, where, and on a mesh
   * how well it fits. For naming a face without the 3D view. At most `limit` (30); `total` says how many there are.
   */
  /** What mending a mesh would find and do (Niulang 0249); changes nothing. `hole`: the widest hole to close, mm (none given: 0, so each is listed with its size). */
  "mesh.look": { params: { body: string; hole?: number; join?: number }; result: MeshLook };
  "body.faces": { params: { body: string; limit?: number }; result: { body: string; total: number; faces: FaceRow[]; /** The shape the numbers are of, for `ref.name` and `direct` (Qixi Q0105). */ shape: string; text: string } };
  /**
   * An exact body from a mesh body (Niulang 0248): its flat, round, cone and ball faces as exact surfaces, meeting in exact
   * edges, as one closed solid beside the mesh, which stays as it is. Checked first: valid, and no further from the mesh than
   * `within` (mm; what the mesh's own points and triangles allow when left out), both ways over the whole surface. Sizes stay
   * as measured. `try`: only work it out and say how close it is, nothing is kept; a mesh that can't be made exact answers
   * `ok: false` with why, and the mesh's faces (by number, as body.faces lists them) that weren't recognised. Without `try`
   * that is an error. An agent's is a proposal, as its other changes.
   */
  "body.exact": { params: { body: string; within?: number; try?: boolean; title?: string; reason?: string; by: string }; result: ExactAnswer };
  /**
   * Add a feature to a body (D0031): after the rollback mark (or `after`), then the body is rebuilt. `item`'s
   * first body by default; `newBody` starts another; an `item` that doesn't exist yet is made (a mechanical
   * part titled `itemTitle`). An agent's add is a proposal the person keeps or drops (D0033).
   */
  "feature.add": { params: { item: string; itemTitle?: string; /** It makes a new part: refused, with the cell that is there, when one has the name (Qixi Q0101). */ newPart?: boolean; /** Its title may be another cell's: a library's part, an opposite hand. */ named?: boolean; project?: string; body?: string; newBody?: boolean; after?: string; feature: FeatureDraft; reason?: string; inferred?: string[]; by: string }; result: BodyAnswer };
  /** Change a feature's parameters (`set`: length, radius, edges, sketch, …) and rebuild. An agent's edit is a proposal. */
  "feature.edit": { params: { feature: string; set: Record<string, unknown>; reason?: string; inferred?: string[]; by: string }; result: BodyAnswer };
  "feature.rename": { params: { feature: string; title: string; by: string }; result: BodyAnswer };
  /** Suppress (skip; the shape before passes through, FreeCAD's Suppressed) or unsuppress. */
  "feature.suppress": { params: { feature: string; suppressed: boolean; reason?: string; by: string }; result: BodyAnswer };
  /** Delete a feature. Refused, naming them, when others use its faces, unless `withDependents` (they go too). Deleted features are kept, out of the order (D0016). */
  "feature.delete": { params: { feature: string; withDependents?: boolean; reason?: string; by: string }; result: BodyAnswer };
  /** Move a feature to just after `after` (null: first). Refused with the reason when it would break a dependency. */
  "feature.move": { params: { feature: string; after: string | null; by: string }; result: BodyAnswer };
  /** Move the rollback mark (FreeCAD's Tip) to just after `to`; no `to`: the end. Features after it aren't built. */
  "body.rollback": { params: { body: string; to?: string; by: string }; result: BodyAnswer };
  /** Keep or drop an agent's proposed feature change (one `feature`, or every one in `body`). People decide; an agent may record a person's `words`. */
  /**
   * Keep or drop an agent's proposal (`feature`), or all of a body's (`body`). Keeping one also keeps the proposed
   * features it sits on; dropping a proposed add also drops the proposals on it, only with `withDependents`
   * (refused otherwise, naming them). `decided` says what was done (Niulang D0083).
   */
  "feature.decide": { params: { feature?: string; body?: string; keep: boolean; words?: string; withDependents?: boolean; by: string }; result: BodyAnswer & { decided: DecideAnswer } };
  /**
   * Record design intent in the knowledge base (Niulang D0099): a fact of kind "intent" (why something is there,
   * as the person said it: `words` quoted, origin human) or "decision" (a choice; an agent's own is proposed), about
   * features, refs, sketches, bodies or items (ids, titles, names or `kind:id` subjects). Unverified: only a
   * person verifies (Zhinü D0016).
   */
  /** One statement, one node (Qixi Q0013): `parts` what it says per subject when that differs; `amends` a fact id whose parts this changes (the person's words only). */
  "intent.add": { params: { about: string[]; kind: IntentKind; text: string; words?: string; saidBy?: string; parts?: { about: string; value: string }[]; amends?: string; by: string }; result: IntentAdded };
  /** What the knowledge base says about one feature, ref, sketch, body or item: its intent and decision facts, and other nodes about it (D0099). */
  "intent.about": { params: { about: string }; result: IntentAbout };
  /**
   * Drawings of a part (add-on `drawings`, Niulang D0174–D0178): views by hidden-line removal on a sheet with a
   * title block, dimensions kept against named refs, SVG / PDF / DXF out. Stored in the item's
   * `views/drawing/drawings.json` (the cell's Drawing view, Niulang 0231); the lines are made again from the part as it is now, so a drawing follows it.
   * With `route` (Niulang 0235, drawing format v4): `item` is an assembly and the drawing is that cable route laid flat
   * at true lengths (a nail-board harness drawing: connector faces, the wire list from the cable cell's schematic
   * through Zhinü, lengths dimensioned), `angles` straight (default) or kept; stored with the assembly.
   */
  "drawing.create": { params: { item: string; route?: string; angles?: "straight" | "kept"; id?: string; title?: string; views?: ViewKind[]; sheet?: SheetSize; projection?: "third" | "first"; scale?: number; titleBlock?: Partial<TitleBlock>; notes?: string[]; by: string }; result: DrawingAnswer };
  /** A drawing as it is now (the part rebuilt into it): the sheet's SVG, its dimensions (ok or lost), in words. */
  "drawing.get": { params: { drawing: string; hidden?: boolean }; result: DrawingAnswer };
  /** The drawings kept with an item (or every item). */
  "drawing.list": { params: { item?: string }; result: { id: string; title: string; item: string; views: string[]; dimensions: number; route?: string }[] };
  /** Change a drawing's title, sheet, projection, scale (null: fit), views or title block; `remove: true` deletes it. */
  "drawing.edit": { params: { drawing: string; set?: { title?: string; sheet?: SheetSize; projection?: "third" | "first"; scale?: number | null; views?: ViewKind[]; titleBlock?: Partial<TitleBlock>; notes?: string[]; angles?: "straight" | "kept" }; addNote?: string; remove?: boolean; by: string }; result: DrawingAnswer | { removed: string } };
  /**
   * Add a dimension to a view (linear, diameter, radius) between named refs, or between lines of the view picked
   * on the sheet (`{line}`: a line's index in that view, as the SVG's data-line says; faces without a name are
   * named quietly); `remove` takes one off by id.
   */
  "drawing.dimension": { params: { drawing: string; view?: string; type?: DrawingDim["type"]; a?: DimAnchor | { line: number }; b?: DimAnchor | { line: number }; orient?: DrawingDim["orient"]; offset?: number; remove?: string; by: string }; result: DrawingAnswer & { added?: DimAnswer } };
  /**
   * Views made from another view (Niulang 0245, drawing format v5). `add` one on the view `of`:
   * - `section`: cut `through` something seen in that view (upright, or `line: "horizontal"`; along a shaft's axis seen
   *   from the side; or a line through `through` and `to`), looked at from the right or from above, `flip` for the other side;
   * - `detail`: a circle `around` something, `radius` in model mm, drawn larger (`scale`, default twice, the next standard one);
   * - `breakout`: cut away inside `outline` (model mm in the view's 2D) or the circle `around` / `radius`, down to
   *   `depth` (default the part's middle).
   * Or change `view` (any view's `scale`, null = its default; a section's or detail's letter, place, flip), or `remove`
   * a section, a detail (with what was made from it) or a broken-out section by id.
   */
  "drawing.view": {
    params: {
      drawing: string; add?: "section" | "detail" | "breakout"; of?: string; view?: string;
      through?: ViewPick; to?: ViewPick; line?: "vertical" | "horizontal"; flip?: boolean;
      around?: ViewPick; radius?: number; outline?: [number, number][]; depth?: ViewPick;
      scale?: number | null; letter?: string; remove?: string; by: string;
    };
    result: DrawingAnswer & { added?: string };
  };
  /** Write the drawing out (svg, pdf, dxf) next to the part (`<cell>/views/drawing/derived/<id>.<ext>`); returns the path and the text (PDF: base64). */
  "drawing.export": { params: { drawing: string; format: "svg" | "pdf" | "dxf"; by: string }; result: { path: string; bytes: number; format: string; content: string; text: string } };
  /**
   * Draw to model (Niulang D0043–D0046): read strokes drawn on the 3D view of a part (px of the view, with the
   * camera they were drawn from) by code, no model: the face they're on, the shapes, the arrow, up to three
   * readings (pad / pocket / push-pull) with every number the code chose marked inferred. Nothing is written.
   */
  "draw.read": { params: DrawParams; result: DrawAnswerView };
  /**
   * Keep a reading (default the first): read the strokes again and add its feature to the body drawn on, with
   * `set` overriding numbers (length, distance, type: "through-all" | "length"). A person's is kept; an
   * agent's is a proposal (D0033). A push/pull on a face with no ref names the face first.
   */
  "draw.keep": { params: DrawParams & { reading?: number; set?: { length?: number; distance?: number; type?: "length" | "through-all" }; title?: string; reason?: string; by: string }; result: BodyAnswer & { reading: DrawReadingView } };
  /** An agent's candidates for a drawing, checked by code against the strokes (Zhinü D0134): best first. Nothing is written. */
  "draw.check": { params: DrawParams & { candidates: FeatureDraft[] }; result: { results: { candidate: number; ok: boolean; score: number; checks: { name: string; ok: boolean; text: string }[] }[]; answer: DrawAnswerView; text: string } };
  /** Rebuild a body from its features (after the engine restarted, or to check). */
  "body.recompute": { params: { body: string; by: string }; result: BodyAnswer };
  // ── Mates (Niulang D0039–D0042; batch 12 item 11) ──
  /** The assembly's mates and how they solve now: placed / under- (what's free, in words) / over-constrained (which miss, by how much). */
  "mates.get": { params: { assembly: string }; result: MatesAnswer };
  /** Which named ends are at a point (an arrow's end, assembly mm) on one instance or any: code, never a guess (D0041). */
  "mate.hit": { params: { assembly: string; at: Vec3; instance?: string }; result: HitAnswer };
  /**
   * A dry run: the mate type from the two ends' geometry, the other readings, a question only when it's ambiguous,
   * the assembly solved with it, and the fit check after (zhinu-link on). Ends by name, or by a point (an arrow's
   * tail and tip), hit-tested first. Nothing is written.
   */
  "mate.propose": { params: { assembly: string; from: MateEndInput; to: MateEndInput; /** Second ends (0243): width's other tab face (from2) and wall (to2), a slot's other rounded end (to2). */ from2?: MateEndInput; to2?: MateEndInput; mate?: MateType; flip?: boolean; offset?: number; angle?: number; /** gear, belt: teeth or pitch diameters of from's and to's wheel. */ ratio?: [number, number]; /** rack, screw: mm per turn. */ lead?: number }; result: MateProposalAnswer };
  /** Keep a mate: a person's is kept and solved into the assembly's transforms; an agent's is stored as a proposal for a person to keep or drop (Zhinü D0041). */
  "mate.add": { params: { assembly: string; mate: MateDraft; by: string }; result: MateAnswer };
  /** Change a mate (flip, gap, angle, type, suppress, tolerance); a kept one re-solves. */
  "mate.edit": { params: { assembly: string; mate: string; flip?: boolean; offset?: number; angle?: number; /** gear, belt: teeth or pitch diameters of a's and b's wheel (0243). */ ratio?: [number, number]; /** rack, screw: mm per turn (0243). */ lead?: number; /** How the teeth meet, 0–1 of a tooth or turn; left out: as the parts stand (0243). */ phase?: number; type?: MateType; suppressed?: boolean; tolerance?: number; title?: string; by: string }; result: MateAnswer };
  /** A person keeps (solves it in) or drops an agent's proposed mate. */
  "mate.decide": { params: { assembly: string; mate: string; keep: boolean; by: string }; result: MatesAnswer };
  "mate.remove": { params: { assembly: string; mate: string; by: string }; result: MatesAnswer };
  /** Mates for what's still free, each with its reason (code; a dry run). */
  "mate.suggest": { params: { assembly: string }; result: { suggestions: MateSuggestion[]; text: string } };
  // ── Cable routes (Qixi Q0025, batch 33 n1; assembly format v3) ──
  /**
   * The assembly's cable routes (or one, by id, title or ref), each with its geometry: the centreline with round
   * corners, each branch's bundle diameter, findings, and its lengths (`geometry.length.length`: route + slack, the
   * number to compare with the cable's `Cable_Length`). `sweep`: also build the swept solid on the engine (its STEP in
   * `views/assembly/derived/routes/`, its mesh, volume and area). Nothing is written but that derived STEP.
   */
  "route.get": { params: { assembly: string; route?: string; sweep?: boolean; by?: string }; result: { routes: RouteAnswer[]; text: string } };
  /** Add or replace a route (by its id, else a new one from its ref or title): checked as a tree, written to the assembly view (upgraded to v3 first, backed up). */
  "route.set": { params: { assembly: string; route: RouteDraft & { id?: string }; by: string }; result: RouteAnswer & { text: string } };
  "route.remove": { params: { assembly: string; route: string; by: string }; result: { removed: string; text: string } };
  /**
   * Keep or drop an agent's route that waits as a proposal (Manual mode; batch 33 n2). People only. Drop removes it;
   * Keep makes it the person's to keep.
   */
  "route.decide": { params: { assembly: string; route: string; keep: boolean; by: string }; result: RouteAnswer & { text: string } };
  /**
   * The cable's length against its `Cable_Length` (Qixi Q0025, batch 33 n2; Ben's answer 2): the route + slack of every
   * assembly it's routed in, the longest (named), rounded up or to the next stock length of a bought cable; too short a
   * warning, too long a note. When it differs, the proposal is kept on the route that needs the most (`lengthProposal`):
   * a person's call (`apply`) writes it into the cable part's `Cable_Length` on the system sheet at once; an agent's in
   * Auto (Zhinü D0380) writes it too, marked unverified, waiting for a person to approve (route.lengthDecide); an
   * agent's in Manual mode waits as a proposal. `apply: false` only answers.
   */
  "route.length": { params: { assembly: string; route: string; apply?: boolean; stock?: number[]; by: string }; result: { proposal: LengthProposal; record?: LengthProposalRecord; system?: { cell: string; title: string; ref: string }; text: string } };
  /** A person keeps (approves, and writes if not yet written) or drops (undoes, if an agent wrote it) a length proposal. */
  "route.lengthDecide": { params: { assembly: string; route: string; keep: boolean; by: string }; result: { record: LengthProposalRecord; text: string } };
  /**
   * The drive sweep (Qixi Q0025, batch 33 n2; Ben's answer 4): drive an angle or distance mate (mate), or a part's
   * free movement (instance, motion), from / to in count steps (default the joint's stored limits, 21 steps); the
   * route re-fits at each step. Answers the tightest slack (the cut length less the run), the smallest bend radius,
   * and what the cable runs into over the travel (`clash`, default on: a mesh check of the cable's tube against the
   * bodies, on Niulang D0092's clash sweep; the leads out of the connectors are left out). Writes nothing.
   */
  /**
   * The cable cells a route can name (batch 34 e2, k5): every cell whose kind is cable, whether or not it has a README
   * of its own (a Zhinü cell made by `cell.create` has only `views/`). A cell is a cable when Niulang's kind says so, or
   * (zhinu-link on) its schematic is a cable's: connectors only, wired to each other (`isCableDesign`). `id` is what a
   * route's `cable` takes (the cell id, else its folder when two cells share the id). Reads only.
   */
  "route.cables": { params: { by?: string }; result: { cables: { id: string; title: string; dir: string }[]; text: string } };
  "route.drive": { params: { assembly: string; route: string; mate?: string; instance?: string; motion?: number; from?: number; to?: number; count?: number; clash?: boolean; by?: string }; result: RouteDriveReport };
  // ── Clash check (Niulang D0090–D0092; batch 16 item 3) ──
  /**
   * Where the assembly's bodies overlap, now (or with `transforms` for some instances: a drive's frame). Exact
   * (OCCT common volume) unless `fast`: the mesh check only, for a frame of Play (pairs that cross, no
   * volumes). Touching (within the tolerance, the assembly's or `tolerance`) is listed apart, not a clash.
   * `mesh`: each clash's overlap as triangles in assembly mm (default true), to draw it red.
   */
  "clash.check": { params: { assembly: string; transforms?: Record<string, Transform>; tolerance?: number; fast?: boolean; mesh?: boolean; /** Who asked (the session fills it in): an agent's answer is kept for the review lens (Niulang D0193). */ by?: string }; result: ClashReport };
  /**
   * Clashes over a motion: `steps` (positions per step, from a drive), or an angle / distance `mate` driven
   * `from` → `to` in `count` steps (solved from the last step's positions), or a part's free movement
   * (`instance`, `motion` as in `drive`, Niulang D0119). Without from / to: the joint's stored limits, else the
   * drive's defaults. The fast mesh check on every step, the exact overlap where it sees crossing; first contact
   * found by halving to `resolution`. Nothing is written.
   */
  "clash.sweep": { params: { assembly: string; steps?: SweepStep[]; mate?: string; instance?: string; motion?: number; from?: number; to?: number; count?: number; label?: string; unit?: string; tolerance?: number; resolution?: number; /** Who asked (the session fills it in): an agent's answer is kept for the review lens (Niulang D0193). */ by?: string }; result: SweepReport };
  // ── The review lens (Niulang D0192–D0194; batch 22 item B) ──
  /**
   * What an agent just did to an item (a part, or an assembly and its parts): its run of changes since a person last
   * changed it (or only the newest `count`), from the server's undo journal (D0107): the features it added, changed or
   * deleted, the named faces those features made now (to tint), the bodies whose shape changed (with or without their
   * shape before), the parts it added or moved in an assembly, and for an assembly the last clash check or sweep an
   * agent ran on it while it still holds. Nothing is written. In memory: a server restart forgets it.
   */
  "review.last": { params: { item: string; count?: number; by?: string }; result: ReviewAnswer };
  /** One body's STEP as it was before the agent's run (base64), for the lens's Before; `none`: why there's none. */
  "review.before": { params: { item: string; body: string; count?: number; by?: string }; result: { body: string; step?: string; none?: string } };
  /** The assembly's clash tolerance (mm): faces closer than this, or overlapping less, are touching. */
  "clash.settings": { params: { assembly: string; tolerance?: number; by: string }; result: { tolerance: number; text: string } };
  /**
   * An assembly's exploded views (Niulang D0172): read (no `steps`, `auto` or `remove`), or set one (`view`, default the
   * first, made when there's none): `steps` replace its steps, `addStep` adds one, `auto` (mm) makes them from the parts'
   * places, `remove` deletes the view. Instances by id or alias.
   */
  "explode": { params: { assembly: string; view?: string; title?: string; steps?: ExplodeStepDraft[]; addStep?: ExplodeStepDraft; auto?: number; remove?: boolean; by: string }; result: { views: ExplodedView[]; view?: ExplodedView; text: string } };
  /**
   * An assembly's walkthroughs (Niulang 0260), each step with what changed since it was written (`issues`) and the parts
   * no step is about. `newer`: ones a newer Qixi made, which this one leaves alone.
   */
  "walkthrough.get": { params: { item: string }; result: WalkthroughAnswer };
  /**
   * Make or change one (`walkthrough`: id or title; left out: the only one there is, or a new one for `draft`, `steps` or a
   * title alone). `draft`: first steps from the mates and parts, proposed. `steps` replaces them all; `add` (at the end, or
   * as step `at`), `edit` (null takes a value away), `move` and `drop` one, by its id or number (1 = the first).
   * `order`: build (every new one): each part lies beside the assembly until its step, then goes in, the finished thing last;
   * explain: the finished assembly. In `build` the answer's `order` says by step what can't be built so, and an agent's
   * whole new list that can't is refused; which side a part can come from is found with the clash check where none is given.
   * People only: `keep` (no longer proposed; whose words they are stays) and `recheck` (a step's id or number, or true for all: what changed since is
   * all right). `remove` the walkthrough; an agent only one no person wrote in or kept. A change names it by its id or whole title. Nothing here moves a part.
   */
  "walkthrough.set": {
    params: { item: string; walkthrough?: string; title?: string; order?: "build" | "explain"; draft?: boolean; steps?: WalkStepDraft[]; add?: WalkStepDraft & { at?: number }; edit?: WalkStepDraft & { step: string | number }; move?: { step: string | number; to: number }; drop?: string | number; keep?: boolean; recheck?: string | number | true; remove?: boolean; by: string };
    result: WalkthroughAnswer & { walkthrough?: WalkthroughView };
  };
  /** Play one in a window that shows the assembly: the asker's own, one window. `delivered` 0: nobody has it open. */
  "walkthrough.play": { params: { item: string; walkthrough?: string; step?: number; by: string }; result: { delivered: number; item: string; walkthrough: string; step: number; text: string } };
  /** The sketches of an item (Niulang D0037), each with its solve status in words. */
  "sketch.list": { params: { item: string }; result: SketchSummary[] };
  /** One sketch, solved, with what uses it. */
  "sketch.get": { params: { sketch: string }; result: SketchAnswer };
  /**
   * Change a sketch by ops (sketch-edit.ts: add, box, constrain, set, remove, drag, accept, construction,
   * rename), solve it (D0036) and write it with the caller's provenance. A new `sketch` id makes a sketch on
   * `item`, on a datum plane or a picked face (`support`). An agent's dimensions are written as proposals.
   * The pads that use the sketch are redone (`repad`, default true), so a changed dimension changes the part.
   */
  "sketch.edit": { params: SketchEditCommand & { by: string }; result: SketchAnswer };
  /** A dry run: solve a sketch (and ops on it) without writing anything. For trying a change first. */
  "sketch.solve": { params: { sketch: SketchDraft; ops?: SketchOp[] }; result: SketchAnswer };
  /**
   * Start a feature tree on a body that came as a STEP (Niulang D0049): its first feature is "Imported STEP" (the
   * original kept as `<name>.imported.step`), its refs found again on it by geometry. A body that has a tree: its
   * tree as it is. `feature.add` of a direct edit on such a body does this by itself.
   */
  "body.import": { params: { body: string; by: string }; result: BodyAnswer };
  /**
   * A STEP file as a new part (batch 17 item 4, Niulang D0120): a new mechanical item (id from `title` or the
   * file name unless given; in `project`, else a project of its own) whose body is the file as it is. `data`: the
   * file's bytes, base64; or `path` (Niulang D0216, the agent's way): a .step / .stp file on this computer, absolute or
   * relative to the knowledge base. Refused when it isn't a STEP file (no ISO-10303-21 header).
   * An STL, OBJ or 3MF file too (Niulang 0242), as a body that is a mesh, kept as it came: an STL or OBJ needs `unit` (what
   * its numbers are in; without it the answer is an error that gives its size in both), a 3MF says its own. `mesh` in the
   * answer: its size in mm, what was found on it, whether it is closed.
   */
  "step.import": { params: { item?: string; title?: string; project?: string; file: string; data?: string; path?: string; unit?: "mm" | "inch"; /** A part of its own though the file is here already (Qixi Q0101); its name must be free. */ another?: boolean; /** A person typed the title: a file that is here already is said (`error.there`, why "file") and not answered with. */ named?: boolean; by: string }; result: { item: string; body: string; step: string; title: string; mesh?: MeshAbout; /** The file was imported before: this is that cell, and nothing was made. */ there?: CellThere; /** Another project has a cell of this name too. */ also?: CellThere } };
  /** One direct edit in one call (D0049, D0050): faces by ref, or picked by number on the body's STEP and named first. */
  direct: { params: DirectCommand; result: BodyAnswer };
  /**
   * Undo / redo the caller's own newest change (Niulang D0107, Zhinü D0362): a feature change, direct edit, pad
   * or sketch edit; and (D0117) an assembly made or changed, a mate, Keep this angle, drive limits, an intent note,
   * a kept measurement, the clash tolerance. Its files put back as they were (files it made are removed). `text` says what it undid ("Undid: push/pull Lid top 2 mm
   * (you)"). `refused`: someone's later change sits on it (the agent padded the same part), in words, with
   * `blocking`; again with `anyway` takes those too, in one step. null: nothing of yours to undo.
   * `cells` (Qixi Q0089): only a change that wrote in one of these cells counts, the newest of them; a window undoes
   * what was done in what it shows, never a change in a cell that isn't on screen.
   */
  undo: { params: { anyway?: boolean; cells?: string[]; by: string }; result: UndoReply | null };
  redo: { params: { anyway?: boolean; cells?: string[]; by: string }; result: UndoReply | null };
  /**
   * Measure in 3D (Niulang D0101, D0102): one thing (a hole's Ø, an edge's length, a body's size) or between two
   * (the gap of parallel faces, between two axes, an angle, the shortest distance), in item / assembly mm. Changes
   * nothing in the part. `show`: keep the dimension on the item's 3D view (its `views/3d/measurements.json`,
   * with who measured it), listed and drawn until cleared. With `c` too: the angle at `b` (the vertex) between
   * `a` and `c` (batch 17 item 9.2).
   */
  measure: { params: { item: string; a: MeasureAt; b?: MeasureAt; c?: MeasureAt; show?: boolean; label?: string; by: string }; result: MeasureAnswer };
  /**
   * The measurements kept with an item (`measure` with `show`; Niulang D0123): each re-measured now from what it
   * is kept against (refs, the edge between two refs, a body, another measurement), `state` ok / lost (a ref or
   * the measurement it uses is gone; the last value stays) / unavailable (rolled back past what it uses).
   */
  "measurements.get": { params: { item: string }; result: KeptMeasurement[] };
  /** Take one measurement (`id`), or every one, off the item; measurements that used it are lost. */
  "measurements.clear": { params: { item: string; id?: string; by: string }; result: KeptMeasurement[] };
  /** Show or hide a kept measurement, or rename it (Niulang D0123). Hidden ones stay in Items › Measurements. */
  "measurements.set": { params: { item: string; id: string; hidden?: boolean; name?: string; by: string }; result: KeptMeasurement[] };
  /** A part's parameters, configurations and material (Niulang D0164, D0165), each worked out, and which features use each. */
  "params.get": { params: { item: string }; result: ParamsView };
  /**
   * Change a part's parameters (Niulang D0164, D0165): set (name → expression, added if new; while a configuration
   * is active and has its own value for it, its value is set), remove, rename, notes, material / density, a
   * configuration made / changed / removed, and which one is active (null: the parameters' own values). The features
   * whose expressions now give other numbers are written and their bodies rebuilt; so are sketches whose dimensions
   * are bound to the parameters (Niulang D0196), re-solved first. Refused, in words, when a feature's or a sketch
   * dimension's expression would fail, or a sketch wouldn't solve.
   */
  "params.set": { params: ParamsSetParams; result: ParamsAnswer };
  /** The sizes a face (`refs`: one round one, or two flat parallel ones) or a feature has, or every size of a part (`item`) with a tolerance (Niulang 0246). */
  "tolerance.get": { params: { refs?: string[]; feature?: string; item?: string }; result: { sizes: SizeAnswer[]; general?: string; text: string } };
  /**
   * Set or clear (null) the tolerance of one size: "H7" (ISO 286), "±0.1", "+0.2/-0.1". An agent's is always a proposal,
   * and it must say in `reason` where the number comes from. Doesn't rebuild the part.
   */
  "tolerance.set": { params: { refs?: string[]; feature?: string; size?: string; tolerance: string | null; reason?: string; by: string }; result: BodyAnswer & { size: SizeAnswer } };
  /**
   * Colour a face (a named ref), a feature, a body or a part (Niulang D0227): exactly one of `ref`, `feature`, `body`,
   * `item`; `colour` a name or #rrggbb, null clears it. A face's own colour wins over its feature's, then the body's,
   * then the part's (set, else its material's). No rebuild: the geometry doesn't change.
   */
  "colour.set": { params: { ref?: string; feature?: string; body?: string; item?: string; colour: string | null; reason?: string; by: string }; result: ColourAnswer };
  /** Mass properties of a part (its bodies), one body, or an assembly (its placed parts) (Niulang D0166). */
  /** How a part is made and whose limits there are to choose from (Niulang 0250); set it with `params.set` `making`. */
  "make.get": { params: { item: string }; result: { item: string; making?: Making; technologies: { id: string; name: string; process: Process; source: string }[]; broken: string[]; stamp: string; text: string } };
  /** Can the finished shape be made that way? `making`: another way, for this answer only. Writes nothing. */
  "make.check": { params: { item: string; making?: Making }; result: MakeReport };
  "mass.get": { params: { item?: string; body?: string; material?: string; density?: number }; result: MassAnswer };
  /** STL or 3MF of a part or an assembly (its placed parts) for printing (Niulang D0167), written into the knowledge base. */
  "export.mesh": { params: { item: string; format: "stl" | "3mf" | "step"; out?: string; deflection?: number; by: string }; result: ExportAnswer };
  /**
   * The parts list as CSV (Niulang 0254), written into the knowledge base: an assembly's lines, or a part as one line, each
   * with the pieces to saw for its frames under it. `write` false: only the answer.
   */
  "export.parts": { params: { item: string; out?: string; write?: boolean; by: string }; result: { item: string; title: string; lines: BomLine[]; supplied: BomLine[]; /** Relative to the knowledge base root. */ file?: string; csv: string; text: string } };
  /** The person's own slicer (Qixi Q0094, add-on `slicer`): the one found, its printers, and their materials and qualities. */
  "slicer.get": { params: Record<string, never>; result: SlicerView };
  /** Where the slicer is, when it isn't found by itself; null: look for it again. People only. Kept in Qixi's settings folder. */
  "slicer.set": { params: { path: string | null; by: string }; result: SlicerView };
  /**
   * Slice a part without the slicer's window. Printer, material and quality: names from the slicer's own lists, what is
   * chosen there now when left out. `up`: the part's direction that points up (default how it is made, else +Z).
   * `paths`: its layers too, for the 3D window; `why` says when they are too many to draw.
   */
  "slicer.slice": { params: { item: string; printer?: string; material?: string; quality?: string; up?: Vec3; paths?: boolean; by: string }; result: SliceAnswer };
  /** Stops the slices this person or agent has asked for, of `item` or all: from the call on, also before the engine runs. How many it stopped. */
  "slicer.stop": { params: { item?: string; by: string }; result: { stopped: number } };
  /**
   * For a window that shows a slice. `shape`: a mark of what a slice is of (the bodies' files and the way up), asked for
   * with `mark`; another mark, another shape. `waiting`: this person's slice of the part waits for another one to end.
   */
  "slicer.now": { params: { item: string; mark?: boolean; by: string }; result: { shape?: string; waiting: boolean } };
  /**
   * The G-code of a slice (`gcode` of its answer) as a file in the part's 3D view, `derived/exports/`, for the person to
   * download; an older one of the same name is replaced. Refused when the part changed since. Nothing goes to a printer.
   */
  "slicer.save": { params: { item: string; gcode: string; by: string }; result: { /** Relative to the knowledge base root. */ file: string; name: string; bytes: number; text: string } };
  /** Opens the slicer's own window with the part in it, on the computer Qixi runs on. People only. */
  "slicer.open": { params: { item: string; up?: Vec3; by: string }; result: { file: string; text: string } };
  /** DXF of one flat face (a ref, by id or name) for laser cutting (Niulang D0167), written into the knowledge base. */
  "export.dxf": { params: { ref: string; out?: string; by: string }; result: ExportAnswer };
  /**
   * A sheet metal body's flat pattern (batch 21 item G, Niulang D0186, D0187): unfolded with each bend's K-factor, its
   * outline and bend lines; with `write` (the default) its DXF written into the knowledge base (views/3d/derived/exports/<cell>-flat.dxf
   * unless `out`). The body: `body`, else the item's first body that starts with a base flange.
   */
  "sheet.flat": { params: { item?: string; body?: string; out?: string; write?: boolean; by: string }; result: SheetFlatAnswer };
  /**
   * Whether something is wrong with the engine that works out the shapes (Niulang 0239): `problem` when the native one
   * is there but out of date, doesn't start or stopped, so the WebAssembly one is used. None: nothing to say.
   */
  "engine.get": { params: Record<string, never>; result: { problem?: EngineProblem } };
  /**
   * Strength simulation of one exact body (add-on `checks`, Niulang 0251). `strength.get`: what holds and loads it, the
   * material's values, what stands in the way, the last answer and whether it is out of date, and a run in progress.
   */
  "strength.get": { params: { item: string; body?: string }; result: StrengthView };
  /** The last answer's coloured surface; `why` when it isn't kept on this computer. */
  "strength.field": { params: { item: string; body?: string }; result: { field?: StrengthField; why?: string } };
  /**
   * Changes the setup. Faces by name (`refs`) or by number on the part now (`faces`, which are named). A force is N in
   * the part's directions over all its faces together; a pressure is MPa into the faces. `gravity` is the way down.
   * null takes a value away.
   */
  "strength.set": {
    params: {
      item: string; body?: string;
      hold?: { faces?: number[]; refs?: string[]; how?: "fixed" | "slide" };
      load?: { faces?: number[]; refs?: string[]; force?: Vec3; pressure?: number };
      change?: { id: string; how?: "fixed" | "slide"; force?: Vec3; pressure?: number };
      remove?: string[];
      gravity?: Vec3 | null;
      material?: { youngs?: number | null; poisson?: number | null; yield?: number | null; from?: string | null } | null;
      size?: number | null;
      by: string;
    };
    result: StrengthView;
  };
  /** Starts a run and answers at once (its `job` says how it goes); one at a time on this computer. */
  "strength.run": { params: { item: string; body?: string; by: string }; result: StrengthView };
  /**
   * Natural frequencies of one exact body (add-on `checks`, Niulang 0261), held where `strength.set` holds it, with its
   * material values and mesh size. `vibration.get`: the setup, what stands in the way, the last answer, a run in progress.
   */
  "vibration.get": { params: { item: string; body?: string }; result: VibrationView };
  /** The last answer's shapes on the part's surface; `why` when they aren't kept on this computer. */
  "vibration.field": { params: { item: string; body?: string }; result: { field?: VibrationField; why?: string } };
  /** `free`: held by nothing all the same. `speed`: turns per minute a person gave, to compare with; null takes it away. */
  "vibration.set": { params: { item: string; body?: string; free?: boolean; speed?: { rpm: number; what?: string } | null; by: string }; result: VibrationView };
  /** Starts a run and answers at once, like `strength.run`; `strength.stop` stops it. */
  "vibration.run": { params: { item: string; body?: string; by: string }; result: VibrationView };
  /**
   * Steady temperatures of one exact body (add-on `checks`, Niulang 0261), with `strength.set`'s mesh size. `heat.get`: the
   * setup, what stands in the way, the last answer, a run in progress.
   */
  "heat.get": { params: { item: string; body?: string }; result: HeatView };
  /** The last answer's temperatures on the part's surface; `why` when they aren't kept on this computer. */
  "heat.field": { params: { item: string; body?: string }; result: { field?: HeatField; why?: string } };
  /** How the place of the surface nearest to `at` (mm; without, the hottest) warms up: each source's K per watt over time, as a small network and as CalculiX gave it. Says why not in words. */
  "heat.time": { params: { item: string; body?: string; at?: number[] }; result: HeatPlaceTime };
  /** `source`: W into faces, or all through the body without them. `temperature`: °C faces are kept at. `air`: W/(m²·K) and °C, on faces, or every one without heat, a temperature or air of its own. `conductivity`: W/(m·K); null: the material's. `capacity`: J/(kg·K), the same way. `time`: work out how it warms up as well, all of it from `start` °C (without: what cools it); null: only the settled end. */
  "heat.set": {
    params: {
      item: string; body?: string;
      source?: { faces?: number[]; refs?: string[]; watts: number };
      temperature?: { faces?: number[]; refs?: string[]; celsius: number };
      air?: { faces?: number[]; refs?: string[]; h: number; celsius: number; from?: string };
      change?: { id: string; watts?: number; celsius?: number; h?: number; from?: string };
      remove?: string[];
      conductivity?: { value: number; from?: string } | null;
      capacity?: { value: number; from?: string } | null;
      time?: { start?: number } | null;
      by: string;
    };
    result: HeatView;
  };
  /** Starts a run and answers at once, like `strength.run`; `strength.stop` stops it. */
  "heat.run": { params: { item: string; body?: string; by: string }; result: HeatView };
  /** Stops the run (strength, natural frequencies or heat), whoever started it, and waits until its programs are gone. */
  "strength.stop": { params: { by?: string }; result: { stopped: boolean; text: string } };
  /**
   * Motion of an assembly (add-on `motion`, Niulang 0258). `motion.get`: what moves and how, what is set, what stands in
   * the way or is left out, the last answer and whether it is out of date, and a run in progress.
   */
  "motion.get": { params: { item: string }; result: MotionView };
  /** The last run's frames: each moving group's displacement, and every track's values. */
  "motion.frames": { params: { item: string }; result: { frames?: MotionFrames; why?: string } };
  /**
   * Changes the setup. Units: ° (or mm on a sliding joint), s, N·mm (or N), g. A joint, spring or motor is named by its id.
   * `release`/`keep`: mates let go and taken back; `hold`/`free`: parts held still and let go; null takes a value away.
   */
  "motion.set": {
    params: {
      item: string;
      gravity?: Vec3 | null;
      seconds?: number;
      step?: number | null;
      motor?: { joint: string; drive: "angle" | "speed" | "torque"; value: MotionCourse; limit?: number; /** An angle: the most it turns at. */ top?: number; from?: string };
      spring?: { joint: string; stiffness: number; rest?: number; from?: string };
      damper?: { joint: string; damping?: number; friction?: number; from?: string };
      touch?: { a: string; b: string; friction?: number; from?: string };
      /** null for both ends: no limits set here. */
      limit?: { joint: string; min: number | null; max: number | null };
      mass?: { part: string; grams: number | null; from?: string };
      release?: string[]; keep?: string[]; hold?: string[]; free?: string[];
      /** The assembly it moves in (Niulang 0270); what is left out stays; null: none. */
      world?: { assembly?: string; at?: Vec3; turn?: number; front?: Vec3 } | null;
      /** An endless floor (for a world's own setup); a null friction: not given. */
      floor?: { height?: number; friction?: number | null; from?: string } | null;
      /** A part that touches everything, and its friction; `friction` null: not given; `off`: no longer one. */
      surface?: { part: string; friction?: number | null; from?: string; off?: boolean };
      camera?: { part: string; at: Vec3; look: Vec3; angle?: number; from?: string } | null;
      change?: { id: string; drive?: "angle" | "speed" | "torque"; value?: MotionCourse; limit?: number | null; top?: number | null; stiffness?: number; rest?: number; damping?: number | null; friction?: number | null; from?: string | null };
      /** Motors, springs, dampers and touching pairs, by id. */
      remove?: string[];
      by: string;
    };
    result: MotionView;
  };
  /** Starts a run and answers at once (its `job` says how it goes); one at a time on this computer. */
  "motion.run": { params: { item: string; by: string }; result: MotionView };
  "motion.stop": { params: { by?: string }; result: { stopped: boolean; text: string } };
  /**
   * The assembly, with its world if it is in one, as other simulators read it (Niulang 0270): bodies, shapes, masses,
   * friction, joints, motors, camera; written into the knowledge base's exports. `format`: MJCF is the first.
   */
  "motion.export": { params: { item: string; format?: "mjcf"; by: string }; result: { /** Relative to the knowledge base root. */ file: string; bytes: number; text: string } };
  /**
   * A world from another program's file as an ordinary assembly: a part for each thing, what stands still, is loose, weighs
   * and rubs in its Motion. Give the file and all it names (`files`, names with folders; `data` base64) and which is `main`;
   * or `path`, a file on this computer: only that file's folder is read. What isn't taken is said in `notes`.
   */
  "motion.import": { params: { title?: string; project?: string; main?: string; files?: { name: string; data: string }[]; path?: string; by: string }; result: { item: string; title: string; parts: number; notes: string[]; text: string } };
  /** What is around the assembly in its world, to draw (Niulang 0270). */
  "motion.scene": { params: { item: string }; result: { scene?: MotionScene; why?: string } };
  /** Starts a drive by hand in its world and answers when it stands there; one at a time on this computer. `who`: said by the host, never by a client; only the same one steers. */
  "motion.drive": { params: { item: string; by: string; who?: { id: string; name: string } }; result: MotionDrive };
  /**
   * Steers: `forward` and `turn` from −1 to 1 (turn above 0: right), for so many seconds of the simulation (at most 10;
   * default 0.5, so a person's is sent again while they hold on), then the motors stop. `wait`: answer when it has gone.
   */
  "motion.steer": { params: { item: string; forward: number; turn: number; seconds?: number; wait?: boolean; by: string; who?: { id: string; name: string } }; result: MotionDrive };
  /** Where it is now. Who asks keeps it going: it ends when nobody asked for half a minute, or nobody steered for five. */
  "motion.driving": { params: { item?: string }; result: MotionDrive };
  /** Ends it, also while it is being made ready. */
  "motion.park": { params: { by?: string }; result: MotionDrive };
}

/** A flat pattern (Niulang D0186): its size, area, bends and (written) file; `svg` to show it, `text` in words. */
export interface SheetFlatAnswer {
  item: string;
  body: string;
  /** Width × height of its box, mm (as laid out: the base panel in its own frame). */
  size: [number, number];
  area: number;
  thickness: number;
  bends: FlatBend[];
  /** Features after the sheet ones (holes, pockets…). Since D0207 what they cut through the sheet is in the flat pattern (`cutouts`); what they add outside it isn't. */
  outside: string[];
  /** True when the flat pattern was read from the finished body, so `outside`'s cut-outs are in it (D0207). */
  cutouts?: boolean;
  file?: string;
  dxfBytes?: number;
  svg: string;
  text: string;
  /** The sheet metal technology the base flange names (Niulang D0225), and the DFM check against it on this flat pattern (Qixi Q0010). */
  technology?: string;
  dfm?: SheetDfmFinding[];
}

/** One parameter as worked out now (Niulang D0164). */
export interface ParamView {
  name: string;
  /** Its own expression. */
  expr: string;
  /** The expression in use: the active configuration's, or its own. */
  using: string;
  /** Its value in mm, degrees, g or plain, and its unit words ("mm", "deg", ""). */
  value?: number;
  unit?: string;
  text: string;
  error?: string;
  note?: string;
  /** Features whose expressions use it, and sketches whose dimensions do (Niulang D0196), by id. */
  usedBy: string[];
}

export interface ParamsView {
  item: string;
  table: ParamTable;
  parameters: ParamView[];
  configurations: Configuration[];
  active?: string;
  material?: { key: string; words: string; density: number; source: string };
  /** What exports paint the part (Niulang D0212): "#rrggbb", its own or its material's usual one. */
  colour?: { hex: string; from: "set" | "material" };
  /** Feature expressions that fail now: feature id → words. */
  featureErrors: Record<string, string>;
  text: string;
}

export interface ParamsSetParams {
  item: string;
  set?: Record<string, string>;
  remove?: string[];
  rename?: Record<string, string>;
  notes?: Record<string, string>;
  /** A MATERIALS key or its words ("PLA", "aluminium"); null clears it. */
  material?: string | null;
  /** g/cm³ (a custom material, or to override); null clears it. */
  density?: number | null;
  /** A name (red, black, silver…) or #rrggbb the part is exported in (STEP, 3MF); null: back to its material's colour. */
  colour?: string | null;
  /** The general tolerance its drawings print: a class of ISO 2768-1 (f, m, c, v) or words; null clears it (Niulang 0246). An agent gives the person's words in `reason`. */
  generalTolerance?: string | null;
  /** How it is made and by whose limits (Niulang 0250); replaces all of it, null clears it. */
  making?: Making | null;
  configuration?: { name: string; values?: Record<string, string>; unset?: string[]; note?: string; remove?: boolean; rename?: string };
  /** The configuration to make active; null: none (the parameters' own values). */
  active?: string | null;
  reason?: string;
  by: string;
}

export interface ParamsAnswer extends ParamsView {
  /** Features whose numbers changed, and the bodies rebuilt with how each went. */
  changedFeatures: string[];
  /** Sketches whose bound dimensions moved (Niulang D0196), re-solved before the bodies were rebuilt. */
  changedSketches?: string[];
  rebuilt: { body: string; status: string; volume?: number; text: string }[];
}

/** A number that can't be given honestly is left out, and `notes` says why (Niulang 0254). */
export interface MassAnswer extends Partial<MassProps> {
  item?: string;
  body?: string;
  material?: string;
  /** Bodies not counted, each with why: of a mesh and the exact body made from it only one is (Niulang 0248). */
  left?: string[];
  /** T-slot bars (Niulang 0254): where their mass comes from, or why they aren't counted. */
  notes?: string[];
  text: string;
}

/** A printer set up in the person's slicer, with the names it knows (Qixi Q0094). */
export interface SlicerPrinter {
  name: string;
  definition: string;
  nozzle?: string;
  extruders: number;
  /** What is chosen in the slicer now. */
  now: { material?: string; quality?: string; intent?: string; /** A quality profile of the person's own, on top of `quality`. */ profile?: string };
  /** Each with the qualities the slicer has for it. */
  materials: { name: string; qualities: string[] }[];
  /** The one last used there. */
  active: boolean;
  bed?: SlicerBed;
}
/** The space a printer prints in, mm. `middle`: its zero is in the bed's middle, not in a corner. */
export interface SlicerBed { x: number; y: number; z: number; round: boolean; middle: boolean }
export interface SlicerView {
  /** "Cura 5.8.1"; none when there is none, or it can't be used (`problem`). */
  program?: string;
  path?: string;
  /** The path the person gave. */
  given?: string;
  /** Qixi can't slice on this kind of computer yet: a path wouldn't help. */
  notHere?: boolean;
  printers: SlicerPrinter[];
  problem?: string;
  text: string;
}
export interface SliceResult {
  program: string; printer: string; material: string; quality: string; intent?: string;
  /** The person's own quality profile on top of `quality`, and what they changed there since, in words with its value. */
  profile?: string; changed?: string[];
  /** The slicer's estimate. */
  seconds: number;
  /** mm³. */
  filament: number;
  /** From the density and diameter in the slicer's material; left out when it has none. */
  grams?: number;
  metres?: number;
  layers: number;
  raft: number;
  /** mm above the bed. */
  top?: number;
  /** As it stands on the bed, mm. */
  size: Vec3;
  up?: Vec3;
  used: { layerHeight: number; infill: number; supports: boolean; bed: string; nozzleTemperature: number; bedTemperature: number };
  warnings: string[];
  /** Bodies of the part that aren't in the slice, and why. */
  left?: string[];
}
/** The result, or what the person has to choose first. */
export interface SliceAnswer { result?: SliceResult; ask?: { words: string; options: string[] }; paths?: SliceLayers; why?: string; /** The slice's G-code, for `slicer.save`; or why there is none to save. */ gcode?: string; noGcode?: string; text: string }
export interface ExportAnswer {
  /** Path relative to the knowledge base root (GET /kb-file/<file>). */
  file: string;
  format: "stl" | "3mf" | "step" | "dxf";
  bytes: number;
  triangles?: number;
  entities?: number;
  text: string;
}

/**
 * Something to measure (Niulang D0101): a ref by id or name (its faces: a plane, a hole's cylinder), the edge
 * between two refs, a point (item / assembly mm), a face or an edge by number on a body's STEP now (the viewer's
 * pick), or a whole body (its size). `instance`: which part in an assembly, when the ref or body is in several.
 */
export type MeasureAt =
  | { ref: string; instance?: string }
  | { edge: [string, string]; instance?: string }
  | { point: Vec3 }
  | { body: string; face?: number; edgeFaces?: [number, number]; instance?: string }
  /** Another kept measurement, as geometry (Niulang D0123): a distance's line (from → to, its direction). */
  | { measure: string };

export interface MeasureAnswer extends Measurement {
  /** What was measured, in words ("Floss hole 1", "the edge between Cube top and Cube side right"). */
  between: string[];
  /** Kept on the view (`show`). */
  kept?: KeptMeasurement;
}

/**
 * A measurement kept with an item (Niulang D0123, superseding D0102's snapshot): kept against refs or other
 * measurements and re-measured on every read, so it follows the design; with who measured it.
 */
export interface KeptMeasurement extends Measurement {
  id: string;
  kind: Measurement["kind"];
  between: string[];
  label?: string;
  /** Its name in Items › Measurements ("Measurement 2", or its label). */
  name: string;
  /** What it is kept against: a, b (with c: b is the vertex). */
  uses: { a: MeasureAt; b?: MeasureAt; c?: MeasureAt };
  /** ok: measured now; lost: something it uses is gone (`why`; the numbers are the last ones); unavailable: rolled back past what it uses. */
  state: "ok" | "lost" | "unavailable";
  why?: string;
  /** Some of it is a picked point (a corner, a middle), which stays where it was: that end doesn't follow the design. */
  fixed?: boolean;
  /** Hidden on the 3D view (still in Items › Measurements). */
  hidden?: boolean;
  /** The measurements it uses (by id), for "lost when its source is removed". */
  measures?: string[];
  by: string;
  /** Who wrote it: an agent's are drawn in the agent colour and labelled AI. */
  writer: "human" | "agent";
  at: string;
}

/** What an undo or redo did, or why it didn't (Niulang D0107). */
export type UndoReply =
  | { text: string; undone: { by: string; label: string }[]; refused?: undefined }
  | { text?: undefined; refused: string; blocking: { by: string; label: string }[] };

/**
 * A direct edit as the app's keys and agents give it (D0050): E push/pull, M move, R rotate, Delete delete faces.
 * Faces: `faces` (ref ids or names), or `pick` (face numbers of `body`'s STEP now, as the viewer numbers them) named
 * `name` first (default: from the face, e.g. "Lid top face"). The numbers: `distance`, `move`, `axis` + `angle`.
 */
export interface DirectCommand {
  /** Those ending in -body (Niulang 0240, 0249) take the whole body, no faces: `move`, `axis` | `axisRef` | `axisEdge` + `angle`, `factor` (+ `about`), `plane` | `planeRef`. */
  op: "push-pull" | "move" | "rotate" | "delete-faces" | "move-body" | "rotate-body" | "scale-body" | "mirror-body" | "mend-body" | "thin-body";
  body?: string;
  /** Whole-body ones: the part, for its first body. */
  item?: string;
  faces?: string[];
  pick?: number[];
  /** The body's shape `pick`'s numbers are of (its `stepHash`, or `body.faces`' `shape`): refused when it has another now (Qixi Q0105). */
  shape?: string;
  name?: string;
  distance?: number;
  move?: [number, number, number];
  /** No origin: through the middle of the faces (their area-weighted centre). */
  axis?: { origin?: [number, number, number]; dir: [number, number, number] };
  angle?: number;
  /** Turn a body about a round face's axis (ref id or name), or about a picked edge. */
  axisRef?: string;
  axisEdge?: EdgePick;
  factor?: number;
  about?: [number, number, number];
  /** Mirror a body: a plane, or a flat face's (ref id or name). */
  plane?: { origin?: [number, number, number]; normal: [number, number, number] };
  planeRef?: string;
  /** On a mesh only (Niulang 0249), mm. mend-body: the widest hole to close, and how near open edges must be to be joined; thin-body: how far the surface may move. */
  hole?: number;
  join?: number;
  within?: number;
  /** Whole-body ones: leave the body as it is and make a new one, which follows it. */
  copy?: boolean;
  title?: string;
  /** Why (shown with an agent's proposal, D0033). */
  reason?: string;
  inferred?: string[];
  by: string;
}

export interface SketchEditCommand {
  sketch: string;
  /** Needed for a new sketch: the item it belongs to (a new id makes a mechanical part, titled `itemTitle`). */
  item?: string;
  itemTitle?: string;
  /** A new item's project (a folder under projects/, Niulang D0115); without it the new part is a project of its own. */
  project?: string;
  title?: string;
  /** For a new sketch: a datum plane (default XY) or a picked face (a named ref of a planar face). */
  support?: SketchSupport;
  ops: SketchOp[];
  /** Redo the pads that use this sketch (default true). */
  repad?: boolean;
}

export interface SketchSummary {
  id: string;
  title: string;
  status: SolveReport["status"];
  dof: number;
  elements: number;
  constraints: number;
  /** Agent values not yet kept. */
  proposed: number;
  text: string;
}

export interface SketchAnswer {
  sketch: Sketch;
  report: SolveReport;
  /** The item it belongs to (absent for a dry run). */
  item?: string;
  /** Ids the ops made, in order. */
  made: string[];
  /** What the editing tools and text did, in words (Niulang D0159, D0162). */
  did?: string[];
  /** Features that pad it, and what redoing them gave (one line each). */
  usedBy: { feature: string; title: string; result?: string; error?: string }[];
}

/** An end by name, or by where an arrow's end is (assembly mm), on the instance the view's ray hit. */
export type MateEndInput = MateEnd | { at: Vec3; instance?: string };

export interface MatesAnswer {
  mates: Mate[];
  /** The mates its sub-assemblies' own cells keep, ends named from here (0243, additive): changed in their own assembly. */
  nested?: NestedMate[];
  solve: MateSolveReport;
  /** The fit check on the solved positions (only with the zhinu-link add-on on). */
  fit?: FitReport;
  /** Drive limits stored on the joints (Niulang D0119), by `driveKey` ("mate:<id>", "free:<instance>:<motion>"). */
  limits?: Record<string, { min: number; max: number }>;
  text: string;
}
export interface MateAnswer extends MatesAnswer {
  mate: Mate;
}
export interface MateProposalAnswer extends MateProposal {
  /** How each point-given end was hit-tested. */
  hits?: { from?: HitAnswer; to?: HitAnswer };
  fit?: FitReport;
}

/** What a drawing is: strokes in px of the view as drawn, the camera then and the view's size (Niulang D0019's view ink). */
export interface DrawParams {
  item: string;
  strokes: Px[][];
  camera: DrawCamera;
  size: [number, number];
  /** What the person said with it: kept for the agent; the code reading doesn't use words (hard rule 1). */
  words?: string;
}
/** A reading as it is sent: without the strokes' points. */
export type DrawReadingView = DrawReading;
/** A drawing's answer as it is sent: the shapes without their points (a drawing can be many). */
export type DrawAnswerView = Omit<DrawAnswer, "shapes"> & { shapes: { kind: string; words: string; stroke: number }[] };

/** A curve for a surface as a command gives it (Niulang D0180): a sketch (inline or id), or a surface's open edges. */
export type CurveDraft = { sketch: SketchDraft | string } | { surface: string; near?: [number, number, number]; continuity?: "C0" | "G1" | "G2" };

/** A feature as a command gives it: no id, kind, body or refs (the command fills them in). The sketch: inline (format v1) or an existing sketch's id. */
export type FeatureDraft =
  /** A pad; `type` (Niulang 0240) to the next face or up to one (`upTo`: ref id or name), `taper` degrees (positive: wider away from the sketch); `onto` (Niulang 0241) a curved face (ref id or name) it's laid on, `length` thick or deep. */
  | { feature: "pad"; title?: string; sketch: SketchDraft | string; type?: "length" | "to-next" | "up-to-face"; length?: number; length2?: number; sideType?: "one-side" | "two-sides" | "symmetric"; reversed?: boolean; upTo?: string; taper?: number; taper2?: number; onto?: string }
  | { feature: "pocket"; title?: string; sketch: SketchDraft | string; type?: "length" | "through-all" | "to-next" | "up-to-face"; length?: number; length2?: number; sideType?: "one-side" | "two-sides" | "symmetric"; reversed?: boolean; upTo?: string; taper?: number; taper2?: number; onto?: string }
  /** A fillet; `radius2` makes it variable (Niulang D0169): `radius` at the end nearer `from`, `radius2` at the other. */
  | { feature: "fillet"; title?: string; edges: EdgePick[]; radius: number; radius2?: number; from?: [number, number, number] }
  /** A face-to-face fillet (Niulang D0169): a round between two faces (ref ids), meeting or not (two flat faces). */
  | { feature: "face-fillet"; title?: string; faces: [string, string]; radius: number }
  /** A rib or web (Niulang D0170): an open sketch thickened in its plane and grown to the body. */
  | { feature: "rib"; title?: string; sketch: SketchDraft | string; thickness: number; side?: "both" | "first" | "second"; flip?: boolean }
  /** A thickened face (Niulang D0170): faces (ref ids) grown into a layer, joined (out) or cut (in); or a loose `surface` (id or title; Niulang 0241), and `result: "surface"` for its offset copy alone. */
  | { feature: "thicken"; title?: string; faces?: string[]; surface?: string; thickness: number; side?: "out" | "in" | "both"; result?: "solid" | "surface" }
  /** A base flange (Niulang D0185): a closed sketch is a plate, an open one walls with bends; thickness, bend radius, K-factor. */
  | { feature: "base-flange"; title?: string; sketch: SketchDraft | string; thickness: number; radius?: number; kFactor?: number; technology?: string; material?: string; length?: number; midplane?: boolean; reversed?: boolean; flip?: boolean; kFactorTable?: { standard?: "ansi" | "din"; rows: [number, number][]; name?: string; source?: string } }
  /** An edge flange (Niulang D0185) on the thin face along a straight edge of the sheet (ref id or name). */
  | { feature: "edge-flange"; title?: string; edge: string; length: number; lengthSpec?: "outer" | "inner" | "leg"; angle?: number; radius?: number; up?: boolean; gap1?: number; gap2?: number; relief?: "rect" | "round" | "none"; reliefWidth?: number; reliefDepth?: number; kFactor?: number; bendType?: "outside" | "inside" | "thickness-outside" | "offset"; offset?: number; mitre?: boolean; mitreGap?: number }
  /** A hem (Niulang D0210): the edge folded back 180°, flat (no radius) or open (radius = opening / 2). */
  | { feature: "hem"; title?: string; edge: string; hemType?: "flat" | "open"; width?: number; opening?: number; includeBend?: boolean; up?: boolean; gap1?: number; gap2?: number; relief?: "rect" | "round" | "none"; reliefWidth?: number; reliefDepth?: number; kFactor?: number; bendType?: "outside" | "inside" | "thickness-outside" | "offset"; offset?: number }
  /** A jog (Niulang D0210): the sheet stepped `offset` mm by two opposite bends, then `length` mm on. */
  | { feature: "jog"; title?: string; edge: string; offset: number; length: number; angle?: number; radius?: number; up?: boolean; gap1?: number; gap2?: number; relief?: "rect" | "round" | "none"; reliefWidth?: number; reliefDepth?: number; kFactor?: number }
  | { feature: "chamfer"; title?: string; edges: EdgePick[]; chamferType?: "equal" | "two-distances" | "distance-angle"; size: number; size2?: number; angle?: number; flip?: boolean }
  /** A direct edit (direct.ts). The whole-body ones (Niulang 0240) take no `faces`; `copy` leaves the body as it is and makes a new body of the result, which follows it. */
  | { feature: "direct"; title?: string; op: string; faces?: string[]; params?: Record<string, unknown>; copy?: boolean }
  /** A revolve or groove (Niulang D0143): the sketch turned about its H / V axis or one of its lines, `angle` degrees (360 by default). */
  /** A shell (Niulang D0144): hollow the body, `faces` (ref ids) open, wall `thickness` mm, inward unless `outward`. */
  | { feature: "shell"; title?: string; faces: string[]; thickness: number; outward?: boolean }
  /** A loft (Niulang D0145) through two or more sketches (inline or ids) in order; `subtractive` cuts; the first or last may be one point; `guides`, `squareStart` / `squareEnd` (Niulang 0241). */
  /** Holes (Niulang D0150) at a sketch's points (point elements, circle centres): size, kind, fit; through all unless `depth`. */
  | { feature: "hole"; title?: string; sketch: SketchDraft | string; size: "M2" | "M2.5" | "M3" | "M4" | "M5" | "M6" | "M8" | "M10"; hole?: "simple" | "counterbore" | "countersink" | "tapped" | "insert"; fit?: "fine" | "normal" | "coarse"; depth?: number; diameter?: number; counterbore?: { diameter: number; depth: number }; countersink?: { diameter: number; angle?: number } }
  /** A boolean with other bodies (Niulang D0149), by body id. */
  | { feature: "boolean"; title?: string; operation: "join" | "subtract" | "intersect"; bodies: string[] }
  /** A draft (Niulang D0148): faces (ref ids) tilted `angle`° (1.5 default) from a neutral plane, along `pull` (+z default). */
  | { feature: "draft"; title?: string; faces: string[]; angle?: number; pull?: [number, number, number]; neutral: { origin: [number, number, number]; normal: [number, number, number] } }
  /** A sweep (Niulang D0147): a closed profile sketch along a path sketch of lines and arcs joined end to end; more `paths` or `points` for one that isn't flat, `twist`, `endScale`, or a `guide` (Niulang 0241). */
  | { feature: "sweep"; title?: string; profile: SketchDraft | string; path?: SketchDraft | string; helix?: { pitch: number; height: number; radius: number; leftHanded?: boolean; axis?: { origin: [number, number, number]; dir: [number, number, number] }; xDir?: [number, number, number] }; subtractive?: boolean; paths?: (SketchDraft | string)[]; points?: [number, number, number][]; twist?: number; endScale?: number; guide?: SketchDraft | string }
  /** A pattern (Niulang D0146) of earlier features: linear (direction, length overall), polar (axis, angle), mirror (plane). */
  | { feature: "pattern"; title?: string; pattern: "linear" | "polar" | "mirror" | "curve" | "table"; features?: string[]; whole?: boolean; path?: SketchDraft | string; align?: boolean; positions?: [number, number, number][]; occurrences?: number; direction?: [number, number, number]; length?: number; axis?: { origin: [number, number, number]; dir: [number, number, number] }; axisRef?: string; axisEdge?: EdgePick; planeRef?: string; angle?: number; plane?: { origin: [number, number, number]; normal: [number, number, number] } }
  /**
   * A frame (Niulang 0254): a bar along every straight line of `sketches`. `profile`: a cell of the standard hardware
   * (SquareTube, RectangularTube, RoundTube, AngleBar, TSlotProfile) and a size of its table; corners mitred unless said.
   */
  | { feature: "frame"; title?: string; sketches: (SketchDraft | string)[]; profile: { cell: string; size?: string }; corner?: FrameCorner; turn?: number; swap?: boolean }
  /**
   * A snap fit (Niulang 0252): a clip on `face` (its body's) hooking into `wall` (another body of the part), and its catch
   * there, both made by this one command. `along` (mm along the wall) or a place `at`; neither: the wall's middle.
   */
  | { feature: "snap-clip"; title?: string; face: string; wall: string; along?: number; at?: [number, number, number]; length: number; thickness: number; width: number; hook: number; gap: number; leadIn: number; through?: boolean }
  /** The catch of a clip that has none (snap-clip makes its own). */
  | { feature: "snap-catch"; title?: string; clip: { body: string; feature: string }; wall: string; through?: boolean }
  /** A split (Niulang D0155): cut by a plane (or a flat face's, `offset` mm along it), `keep` one side; `otherSide` also makes a new body of the other side. */
  | { feature: "split"; title?: string; plane?: { origin: [number, number, number]; normal: [number, number, number] }; face?: string; offset?: number; keep?: "front" | "back"; otherSide?: boolean; of?: { body: string; feature: string } }
  | { feature: "loft"; title?: string; sections: (SketchDraft | string)[]; ruled?: boolean; closed?: boolean; subtractive?: boolean; guides?: (SketchDraft | string)[]; squareStart?: number; squareEnd?: number }
  /**
   * Surfaces (batch 21 item F, Niulang D0179–D0181). A curve: {sketch} (inline or an id) or {surface: a surface feature's
   * id or title, near?: [x,y,z] to pick one loop of its open edges}. Surfaces are named by feature id or title.
   */
  | { feature: "surface-extrude"; title?: string; sketch: SketchDraft | string; length: number; length2?: number; sideType?: "one-side" | "two-sides" | "symmetric"; reversed?: boolean }
  | { feature: "surface-revolve"; title?: string; sketch: SketchDraft | string; axis: { sketchAxis: "h" | "v" } | { element: string } | { ref: string } | { points: [[number, number, number], [number, number, number]] } | { edge: EdgePick }; angle?: number; angle2?: number; sideType?: "one-side" | "two-sides" | "symmetric"; reversed?: boolean }
  | { feature: "fill"; title?: string; edges: CurveDraft[] }
  | { feature: "ruled"; title?: string; curves: [CurveDraft, CurveDraft]; orientation?: "auto" | "forward" | "reversed" }
  /** A trim (Niulang D0181, D0205): by another surface (`by`, the piece nearest `at`), or by a body's solid (`byBody`: this body or another; `keep` inside / outside, or `at`). */
  | { feature: "trim"; title?: string; surface: string; by?: string; byBody?: string; at?: [number, number, number]; remove?: boolean; keep?: "inside" | "outside"; extend?: number }
  /** A boundary surface (Niulang D0203) from 3 or 4 curves meeting end to end; style coons (default), stretched or curved. */
  | { feature: "boundary"; title?: string; curves: CurveDraft[]; style?: "coons" | "stretched" | "curved" }
  | { feature: "knit"; title?: string; surfaces: string[]; tolerance?: number; solid?: boolean; operation?: "join" | "cut" }
  | { feature: "revolve" | "groove"; title?: string; sketch: SketchDraft | string; axis: { sketchAxis: "h" | "v" } | { element: string } | { ref: string } | { points: [[number, number, number], [number, number, number]] } | { edge: EdgePick }; angle?: number; angle2?: number; sideType?: "one-side" | "two-sides" | "symmetric"; reversed?: boolean };

/** One row of the tree (D0031): the feature, its last build, its words, and its links. */
export interface FeatureView {
  feature: Feature;
  /** 1-based position in the body. */
  index: number;
  status: StepResult;
  /** One line: "Pad 1 (pad) 6 mm, sketch base: ok, +14400 mm³". */
  text: string;
  /** The sketch it extrudes. */
  sketch?: Sketch;
  /** Features whose faces it uses, with which refs. */
  uses: { feature: string; refs: string[] }[];
  /** Features that use its faces ("Used by …" in Details). */
  usedBy: { feature: string; refs: string[] }[];
  /** Refs it made (their faces in 3D light the feature up). */
  refs: string[];
  /** A frame's pieces (Niulang 0254): the rows of its cut list, what to look at, and the drawn section's area (cm²) beside the published one. */
  frame?: { bars: number; cuts: FrameCut[]; total: number; notes: string[] };
  /** A snap fit's clip or catch (Niulang 0252): both halves and the clip's estimated strain; `problem`: they don't line up, in words. */
  snap?: { clip: SnapClipFeature; catch?: SnapCatchFeature; estimate: SnapEstimate; problem?: string };
}

export interface BodyTreeView {
  tree: BodyTree;
  body: Body;
  item: string;
  /** The body's STEP (the result at the rollback mark), relative to the knowledge base root. */
  step: string;
  features: FeatureView[];
  /** Agents' proposals waiting for a person (feature ids). */
  pending: string[];
  /** The tree in words, a line per feature, for agents and the CLI. */
  text: string;
  /** How long its last build took (Niulang D0113), while the server that built it runs (not stored: it changes every build). */
  timings?: BodyTimings;
}

/**
 * Where a rebuild's time went (Niulang D0113), in ms. `stages`: `plan` (reading the tree, solving sketches),
 * `engine` (the build in the engine; its own split in `engine`), `step` (STEP export and its file), `refs`
 * (refs written), `write` (the tree's result), `view` (the answer). `text`: "Built in 2.4 s (Fillet 1 1.7 s)",
 * naming the features over a third of the time when the build is slow (over 1 s); "Built in 0.3 s" otherwise.
 */
export interface BodyTimings {
  total: number;
  stages: Record<string, number>;
  engine?: BuildTimings;
  text: string;
}

/** What a keep or drop did (Niulang D0083). */
export interface DecideAnswer {
  keep: boolean;
  /** Every feature decided, in body order (the one asked for and `also`). */
  features: string[];
  /** Decided with it: what it sits on (keep) or what sits on it (drop). */
  also: string[];
  /** "Keeping Cube 20 also keeps Cube 30, which it sits on." Empty when nothing else was decided. */
  text: string;
}

export interface BodyAnswer extends BodyTreeView {
  /** Made new, and another project has a cell of this name too (Qixi Q0101). */
  also?: CellThere;
  /** Named as a new part (`itemTitle`), and it was there already: it went into this one (Qixi Q0101). */
  onto?: { cell: string; title: string };
  /** Refs that split, merged, went or came back in this build (D0032). */
  refChanges: RefChange[];
  /** The features the command changed. */
  changed: string[];
}

export interface PadCommand {
  item: string;
  itemTitle?: string;
  /** As `feature.add`'s (Qixi Q0101). */
  newPart?: boolean;
  /** A new item's project (Niulang D0115). */
  project?: string;
  /** The body to fuse it into (default the item's first body, Niulang D0031). */
  body?: string;
  /** Start another body instead (as every pad did before D0031). */
  newBody?: boolean;
  /** Why (shown with an agent's proposal, D0033). */
  reason?: string;
  /** An existing pad to redo; default a new one. */
  feature?: string;
  /** The feature's readable name (default "Pad N"). */
  title?: string;
  /**
   * A saved sketch by its id, padded as it is saved (session API 69), or a new one inline. An inline copy that names a
   * saved sketch and differs from it is refused: it may be older, and would undo somebody's change.
   */
  sketch: SketchDraft | string;
  /** Needed for `type` "length" (the default). */
  length?: number;
  length2?: number;
  sideType?: "one-side" | "two-sides" | "symmetric";
  reversed?: boolean;
  /** How it ends and leans (Niulang 0240), as `FeatureDraft`'s pad. */
  type?: "length" | "to-next" | "up-to-face";
  upTo?: string;
  taper?: number;
  taper2?: number;
  /** A curved face it's laid on (Niulang 0241), as `FeatureDraft`'s pad. */
  onto?: string;
}

export interface PadAnswer {
  /** Made new, and another project has a cell of this name too (Qixi Q0101). */
  also?: CellThere;
  /** Named as a new part (`itemTitle`), and it was there already: it went into this one (Qixi Q0101). */
  onto?: { cell: string; title: string };
  feature: PadFeature;
  /** The body's tree after the pad (Niulang D0031): pads now fuse into the item's body. */
  tree?: BodyTreeView;
  body: Body;
  /** Path of the STEP relative to the knowledge base root. */
  step: string;
  refs: NamedRef[];
  /** Refs an earlier pad made that this one no longer has a face for (kept, marked lost). */
  lost: string[];
  props: ShapeProps;
}

export type Method = keyof Methods;
export type RpcRequest<M extends Method = Method> = { method: M; params: Methods[M]["params"] };
export type RpcResponse<M extends Method = Method> = { result: Methods[M]["result"] } | { error: { message: string } };

/** Provenance for a command from a person or an agent (`by`: handle or model id). */
export function provenanceFor(by: string, origin: Provenance["origin"] = "human", at = new Date().toISOString()): Provenance {
  return { by, at, origin, verified: false };
}

/** What `walkthrough.get` and `walkthrough.set` answer (Niulang 0260). */
export interface WalkthroughAnswer { walkthroughs: WalkthroughView[]; newer?: { id: string; title: string }[]; /** Stored lines that can't be read: shown by name, a person can remove them. */ broken?: { id: string; title: string }[]; text: string }

/** One change in the review lens (Niulang D0192): who, what in words ("added Fillet 1"), when. */
export interface ReviewChange { seq: number; by: string; label: string; at: string }

/** The agent's last clash check or sweep on an assembly, while the assembly is as it was then (Niulang D0193). */
export interface ClashMemory {
  kind: "check" | "sweep";
  by: string;
  at: string;
  /** Pairs that clash (instances and aliases); for a sweep, anywhere in the motion. */
  clashes: { a: string; b: string; aAlias: string; bAlias: string }[];
  /** The check's or sweep's own words. */
  text: string;
}

/** What `review.last` answers (Niulang D0192). */
export interface ReviewAnswer {
  item: string;
  /** The agent's changes, oldest first; empty: nothing to review. */
  changes: ReviewChange[];
  features: { id: string; title: string; body: string; action: "added" | "changed" | "deleted" }[];
  /** Named refs the added and changed features made, as they are now: the faces the lens tints. */
  refs: string[];
  /** Bodies whose shape changed: `before` kept (review.before has it), none (the body is new), or forgotten. */
  bodies: { body: string; title: string; before: "kept" | "new" }[];
  /** Assembly: parts the agent added or moved, with where a moved one was before. */
  instances: { instance: string; alias: string; action: "added" | "moved" | "removed"; before?: Transform }[];
  clash?: ClashMemory;
  /** In words, as the 3D view's line says it. */
  text: string;
}
