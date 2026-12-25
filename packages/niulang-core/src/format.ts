/**
 * Niulang's file formats for Phase 0 (knowledge first, no modelling): the
 * contract both batch-8 sessions build on (docs/batch-8.md). Portable (Zhinü
 * D0019): zod only, no Node APIs.
 *
 * Everything is a plain file in a Zhinü knowledge base (Zhinü D0108), so the
 * knowledge base engine (`@zhinu/kb`) reads it without knowing Niulang:
 *
 *   <cell>/README.md                          the cell: identity in the front matter (id, kind: cell, title, part
 *                                             number, revision; Qixi Q0008, kbSchemaVersion 6; cell.json before)
 *   <cell>/views/3d/imported/<body>.step      geometry brought in from any CAD tool, source (+ <body>.step.json, its
 *                                             sidecar: the body node, kind "mechanical-body"; Niulang 0226)
 *   <cell>/views/3d/derived/<body>.step       a body built from the cell's feature tree (rebuilt, git-ignored; its
 *                                             trees' last build results in derived/builds.json)
 *   <cell>/views/3d/3d.jsonl                  parameters and body trees (header), sketches, features, named references
 *                                             on the cell's bodies (Niulang D0003) — one per line (Niulang 0226, Q0011)
 *   <cell>/views/3d/strength.json             what holds and loads each body in its strength simulation (Niulang 0251); the
 *                                             last answer's numbers in views/3d/derived/strength-<body>.json
 *   <cell>/views/assembly/motion.json         how an assembly moves by itself: gravity, motors, springs, what touches (Niulang
 *                                             0258); the last run in views/assembly/derived/motion-<cell>.json
 *   <cell>/views/3d/vibration.json            each body's natural frequencies (Niulang 0261): the setup; answers as strength's
 *   <cell>/views/3d/heat.json                 what heats and cools each body (Niulang 0261); answers as strength's
 *   <cell>/views/assembly/assembly.jsonl      where the cells inside sit, for an assembly (its parts list, e11), its
 *                                             mates and drive limits (Niulang 0226)
 *   <cell>/views/drawing/drawings.json        the cell's drawings, each naming the view it draws (3d or assembly;
 *                                             Niulang 0231, kbSchemaVersion 15); written out in views/drawing/derived/
 *   <cell>/knowledge/roles.jsonl              interface nodes about both sides (D0108 §3b), with the cell's other roles
 *                                             (one file per kind, Qixi Q0042; interfaces.json before)
 *
 * No code spells a cell's folder: `cellFilePath`, `builtStepPath`, `importedStepPath`, `drawingExportPath` and
 * `cellReadmePath` say where each file goes (the same table as the migration, `legacyCellTarget`).
 *
 * Anchors are stable ids a person or a tool chose, never face numbers
 * (Niulang D0003). Bump NIULANG_SCHEMA_VERSION with a migration for any change
 * (Zhinü D0013).
 */
import { CELL_README, CELL_README_SCHEMA_VERSION, cellFacts, cellPaths, DERIVED_DIR, IMPORTED_DIR, KNOWLEDGE_DIR, legacyCellTarget, THREE_D_FILE, view3dFileFor, VIEWS_DIR } from "@zhinu/core";
import { z } from "zod";

export const NIULANG_SCHEMA_VERSION = 1;

const Vec3 = z.tuple([z.number(), z.number(), z.number()]);
export type Vec3 = z.infer<typeof Vec3>;

/** Who made a thing and whether a human checked it (Zhinü D0016, same shape as Zhinü's product provenance). */
export const Provenance = z.looseObject({
  by: z.string(),
  /** When; `writeNode` (@zhinu/kb-host, Zhinü D0111) writes `date` instead, so either is accepted (S1, batch 8). */
  at: z.string().optional(),
  date: z.string().optional(),
  origin: z.enum(["human", "ai", "joint", "tool"]).default("human"),
  verified: z.boolean().default(false),
  /** As `writeNode` writes it: `{ level: "unverified" | … }` (Zhinü D0016). */
  verification: z.object({ level: z.string() }).loose().optional(),
  model: z.string().optional(),
  on_behalf_of: z.string().optional(),
  note: z.string().optional(),
});
export type Provenance = z.infer<typeof Provenance>;

/** Cell files from before kbSchemaVersion 6 (as @zhinu/kb names them; core doesn't re-export these). */
const LEGACY_CELL_JSON = "cell.json";
const LEGACY_ITEM_JSON = "item.json";
const LEGACY_MECHANICAL_DIR = "mechanical";

/** A cell's identity (Qixi Q0008, kbSchemaVersion 6): the front matter of its `README.md`. */
export const CELL_README_FILE = CELL_README;
/** Before kbSchemaVersion 6 (D0467): read for one version when a cell folder has no README cell. */
export const CELL_FILE = LEGACY_CELL_JSON;
/** The name before D0467: read when a cell folder has neither a README cell nor a `cell.json`. */
export const LEGACY_CELL_FILE = LEGACY_ITEM_JSON;
/** The README front matter's own version (D0013): 3 since kbSchemaVersion 6; `cell.json` was 2, `item.json` 1. */
export const CELL_SCHEMA_VERSION = CELL_README_SCHEMA_VERSION;

export const CellKind = z.enum(["system", "assembly", "board", "cable", "mechanical", "software"]);
export type CellKind = z.infer<typeof CellKind>;

/**
 * A cell file before D0467 (`item.json`, schemaVersion 1: `kind: "item"`, `is: { item }`, `itemKind`,
 * `children: [{ item }]`) → today's fields. Anything else is returned as it is, for the schema to check.
 */
export function upgradeCell(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const { itemKind: oldKind, ...o } = raw as Record<string, unknown>;
  const is = o.is && typeof o.is === "object" ? (o.is as Record<string, unknown>) : undefined;
  return {
    ...o,
    ...(o.kind === "item" ? { kind: "cell" } : {}),
    ...(o.schemaVersion === 1 ? { schemaVersion: 2 } : {}),
    ...(is && "item" in is && !("cell" in is) ? { is: { cell: is.item } } : {}),
    ...(o.cellKind === undefined && oldKind !== undefined ? { cellKind: oldKind } : {}),
    ...(Array.isArray(o.children)
      ? {
          children: o.children.map((c) => {
            if (!c || typeof c !== "object" || !("item" in c) || "cell" in c) return c;
            const { item, ...cr } = c as Record<string, unknown>;
            return { cell: item, ...cr };
          }),
        }
      : {}),
  };
}

/** `supplied` (Niulang 0229): every instance of it is supplied with the cell, so it is no line of the parts list. */
const CellChild = z.object({ cell: z.string(), qty: z.number().int().positive().default(1), revision: z.string().optional(), supplied: z.boolean().optional() });
const CellBoard = z.object({ design: z.string().optional(), kicadPcb: z.string().optional() });

/**
 * A cell as it is on disk: the README's front matter (schemaVersion 3, kbSchemaVersion 6: no `cellKind`, `children`
 * or `is`; the kind comes from the cell's views, its parts list from its assembly view, Qixi Q0006 / e11), or a
 * `cell.json` (v2, D0467) / `item.json` (v1, through `upgradeCell`) from before. A `cellKind` the migration kept
 * (the views disagreed) and `children` it kept are read as hints.
 */
export const CellFile = z.preprocess(
  upgradeCell,
  z.looseObject({
    id: z.string(),
    kind: z.literal("cell"),
    schemaVersion: z.union([z.literal(2), z.literal(CELL_README_SCHEMA_VERSION)]),
    is: z.object({ cell: z.string() }).optional(),
    title: z.string().optional(),
    cellKind: CellKind.optional(),
    partNumber: z.string().optional(),
    revision: z.string().optional(),
    children: z.array(CellChild).optional(),
    /** For a board cell: its KiCad board, relative to the cell's folder (a machine path is in `_kb/local/cells.json`). */
    board: CellBoard.optional(),
  }),
);
export type CellFile = z.infer<typeof CellFile>;

/**
 * A cell as Niulang works with it: what is on disk plus what is derived from its views (`cellOf`). `cellKind` (the
 * word the UI and tools use, Q0006's `cellFacts`) and `children` (the assembly view's instances) are never written.
 * `Cell.parse` takes the full value (tests and old callers); `cellOf` makes it from a `CellFile`.
 */
export const Cell = z.preprocess(
  upgradeCell,
  z.object({
    id: z.string(),
    kind: z.literal("cell"),
    schemaVersion: z.number().int(),
    is: z.object({ cell: z.string() }),
    title: z.string(),
    cellKind: CellKind,
    partNumber: z.string().optional(),
    revision: z.string().optional(),
    /** Cells inside by id (from the assembly view; folders nest for browsing, these links are the structure). */
    children: z.array(CellChild).default([]),
    board: CellBoard.optional(),
  }),
);
export type Cell = z.infer<typeof Cell>;

/**
 * The in-memory cell from its file and its views (Q0006, e9): `views` are the folders under `views/` (for an old
 * cell, the views its old folders map to, `legacyViews`); `instances` the cell ids of its assembly view's instances
 * (qty = count). A kept `cellKind` in the file wins; a cell whose views say nothing is a part ("mechanical").
 */
export function cellOf(file: CellFile, views: Iterable<string>, instances: readonly (string | { cell: string; supplied?: boolean | undefined; body?: string | undefined })[] = []): Cell {
  const facts = cellFacts(views, { cellKind: file.cellKind });
  const kind = CellKind.safeParse(facts.kind);
  const counts = new Map<string, number>();
  /** Cells every instance of which is supplied with this one (Niulang 0229). */
  const supplied = new Map<string, boolean>();
  for (const x of instances) {
    const c = typeof x === "string" ? x : x.cell;
    // The cell's own bodies (Niulang 0229) are part of it, not children of it.
    if (c === file.id || (typeof x !== "string" && x.body)) continue;
    counts.set(c, (counts.get(c) ?? 0) + 1);
    supplied.set(c, (supplied.get(c) ?? true) && typeof x !== "string" && !!x.supplied);
  }
  const listed = new Map((file.children ?? []).map((c) => [c.cell, c] as const));
  const children = [...[...counts].map(([cell, qty]) => ({ ...listed.get(cell), cell, qty, ...(supplied.get(cell) ? { supplied: true } : {}) })), ...[...listed.values()].filter((c) => !counts.has(c.cell))];
  return {
    id: file.id,
    kind: "cell",
    schemaVersion: file.schemaVersion,
    is: { cell: file.id },
    title: file.title ?? file.id,
    cellKind: kind.success ? kind.data : "mechanical",
    ...(file.partNumber ? { partNumber: file.partNumber } : {}),
    ...(file.revision ? { revision: file.revision } : {}),
    children,
    ...(file.board ? { board: file.board } : {}),
  };
}

/**
 * A new cell's README front matter (kbSchemaVersion 6): identity only. Written through `writeNode` to
 * `cellReadmePath(dir)`, which keeps an existing README's body.
 */
export const newCellNode = (c: { id: string; title: string; partNumber?: string; revision?: string }): Record<string, unknown> => ({
  id: c.id,
  kind: "cell",
  schemaVersion: CELL_README_SCHEMA_VERSION,
  title: c.title,
  ...(c.partNumber ? { partNumber: c.partNumber } : {}),
  ...(c.revision ? { revision: c.revision } : {}),
});

// ---------------------------------------------------------------------------------------------------------------------
// Where a cell's Niulang files go (Qixi Q0008, e11): one place, the migration's table.

const cellDir = (dir: string) => dir.replace(/\\/g, "/").replace(/\/+$/, "");
const under = (dir: string, rel: string) => (cellDir(dir) ? `${cellDir(dir)}/${rel}` : rel);

/** The cell's README (its identity in the front matter): `<cell>/README.md`. */
export const cellReadmePath = (dir: string): string => cellPaths(cellDir(dir)).readme;

/**
 * A Niulang file of a cell by name (`features.json`, `refs.json`, `assembly.json`, `mates.json`, …): the view it
 * belongs to, `<cell>/views/3d/<file>` or `<cell>/views/assembly/<file>` (`legacyCellTarget`'s table).
 */
export function cellFilePath(dir: string, file: string): string {
  // kbSchemaVersion 15 (batch 34 d2, Niulang 0231): a cell's drawings are its own Drawing view.
  if (file === DRAWINGS_FILE) return under(dir, `${VIEWS_DIR}/${DRAWING_VIEW}/${DRAWINGS_FILE}`);
  // kbSchemaVersion 7 (e18, Niulang 0226): the map files are one `.jsonl` per view; kept measurements are knowledge.
  const view = view3dFileFor(file);
  if (view) return under(dir, `${VIEWS_DIR}/${view === THREE_D_FILE ? "3d" : "assembly"}/${view}`);
  // Kept measurements are knowledge: the cell's one knowledge home since kbSchemaVersion 19 (Qixi Q0037; was views/3d/knowledge/).
  if (file === MEASUREMENTS_FILE) return under(dir, `${KNOWLEDGE_DIR}/${file}`);
  return cellFilePathV6(dir, file);
}

/** Where a Niulang file was at kbSchemaVersion 6 (night A: moved as it was, `legacyCellTarget`'s table): read while a knowledge base isn't migrated. */
export function cellFilePathV6(dir: string, file: string): string {
  return under(dir, legacyCellTarget(`${LEGACY_MECHANICAL_DIR}/${file}`) ?? `${VIEWS_DIR}/3d/${file}`);
}

/** Kept measurements (Niulang D0057): knowledge (e18), in the cell's knowledge/ since kbSchemaVersion 19 (Q0037). */
export const MEASUREMENTS_FILE = "measurements.json";

/** The 3D view's folder of a cell: `<cell>/views/3d` (where its sketches, features and refs are). */
export const cell3dDir = (dir: string): string => cellPaths(cellDir(dir)).view("3d").dir;

/** A body built from the cell's feature tree: `<cell>/views/3d/derived/<body>.step` (+ `.step.json`). */
export const builtStepPath = (dir: string, body: string): string => `${cellPaths(cellDir(dir)).view("3d").derived}/${body}.step`;

/** A STEP brought in from outside (source, kept as it came): `<cell>/views/3d/imported/<name>.step` (e18; in the view itself before kbSchemaVersion 7). */
export const importedStepPath = (dir: string, name: string): string => `${cellPaths(cellDir(dir)).view("3d").imported}/${name}.step`;

/** A board's STEP made from its layout: `<cell>/views/layout/derived/<name>.step`. */
export const layoutStepPath = (dir: string, name = "board"): string => `${cellPaths(cellDir(dir)).view("layout").derived}/${name}.step`;

/** A file exported from a cell (STEP, STL, 3MF, DXF): `<cell>/views/<3d | assembly>/derived/exports/<file>`. */
export const cellExportPath = (dir: string, view: "3d" | "assembly", file: string): string => `${cellPaths(cellDir(dir)).view(view).derived}/exports/${file}`;

/** The Drawing view (Niulang 0231, kbSchemaVersion 15): `<cell>/views/drawing/`, the cell's drawings of its 3D or assembly view. */
export const DRAWING_VIEW = "drawing";
/** Its one file of the cell's drawings (a map id → drawing node; in `views/3d/` before kbSchemaVersion 15). */
export const DRAWINGS_FILE = "drawings.json";

/** A drawing written out: `<cell>/views/drawing/derived/<id>.<ext>` (`views/3d/derived/drawings/` before kbSchemaVersion 15). */
export const drawingExportPath = (dir: string, id: string, ext: string): string => `${cellPaths(cellDir(dir)).view(DRAWING_VIEW).derived}/${id}.${ext}`;

/**
 * Where a body built from a feature tree goes, from the folder its tree file is in: `views/3d` → `views/3d/derived/
 * <body>.step`; an old `mechanical/` folder (not migrated yet) keeps it beside the tree, as before.
 */
export function builtStepFor(viewDir: string, body: string): string {
  const v = viewDirOf(viewDir);
  return new RegExp(`(^|/)${VIEWS_DIR}/3d$`).test(v) ? `${v}/${DERIVED_DIR}/${body}.step` : `${v ? `${v}/` : ""}${body}.step`;
}

/** Where a tree's body is built: its sidecar's STEP when there is one, else the name the tree keeps (`built`), else by body id. */
export function builtStepOfTree(viewDir: string, tree: { body: string; built?: string | undefined }, sidecarStep?: string): string {
  if (sidecarStep) return sidecarStep;
  const v = viewDirOf(viewDir);
  return tree.built && new RegExp(`(^|/)${VIEWS_DIR}/3d$`).test(v) ? `${v}/${DERIVED_DIR}/${tree.built}` : builtStepFor(v, tree.body);
}

/**
 * A file's place in the cell's 3D view, relative to where the view's own files are: a file in
 * `views/3d/derived/` (a built body) or `views/3d/imported/` (a STEP brought in, e18) → `views/3d`. Old folders (`mechanical/`) are returned as they are.
 */
export function viewDirOf(fileDir: string): string {
  return fileDir.replace(/\\/g, "/").replace(new RegExp(`/(${DERIVED_DIR}|${IMPORTED_DIR})(/.*)?$`), "");
}

/** The record of a body that is a triangle file (Niulang 0242). */
export const BODY_MESH_VERSION = 2;

/** The sidecar next to a STEP file: the body as a node, home of `body:<id>`. */
export const Body = z.object({
  id: z.string(),
  kind: z.literal("mechanical-body"),
  /** 2: a body that is a triangle file (`mesh`, Niulang 0242); a body that is a STEP stays 1. */
  schemaVersion: z.union([z.literal(NIULANG_SCHEMA_VERSION), z.literal(BODY_MESH_VERSION)]),
  is: z.object({ body: z.string() }),
  title: z.string(),
  /** The body's file is a mesh (STL, OBJ, 3MF): kept as it came, `unit` says what an STL's or OBJ's numbers are in (the person said so at the import). */
  mesh: z.object({ format: z.enum(["stl", "obj", "3mf"]), unit: z.enum(["mm", "inch"]).optional() }).optional(),
  /** Unit of the STEP's coordinates as read (occt-import-js gives millimetres). */
  units: z.literal("mm").default("mm"),
  /** Hash of the STEP file when the refs were last matched; a different hash means re-match (refs.json `fingerprint`). */
  stepHash: z.string().optional(),
  about: z.array(z.record(z.string(), z.unknown())).default([]),
  provenance: Provenance.optional(),
});
export type Body = z.infer<typeof Body>;

/**
 * What a named reference recognises on an imported STEP. Phase 0 has no
 * feature tree, so a reference is a set of B-rep faces found again by their
 * shape (FITTED; Niulang D0003 says how names must survive edits once Niulang
 * models parts itself).
 */
export const FaceFingerprint = z.object({
  surface: z.enum(["plane", "cylinder", "other"]),
  area: z.number(),
  centroid: Vec3,
  /** Plane: outward normal. */
  normal: Vec3.optional(),
  /** Cylinder: axis direction and radius. */
  axis: Vec3.optional(),
  radius: z.number().optional(),
  /** A face found on a mesh (Niulang 0242): how far its triangles' corners are from the plane or cylinder fitted to them, mm (the farthest; root mean square), and how many triangles. */
  fit: z.object({ max: z.number(), rms: z.number(), triangles: z.number(), /** Found within the roughness of a scanned surface: it may not really be there. */ rough: z.literal(true).optional() }).optional(),
});
export type FaceFingerprint = z.infer<typeof FaceFingerprint>;

/** The geometry a reference stands for, in the body's own coordinates. */
export const RefGeometry = z.discriminatedUnion("type", [
  z.object({ type: z.literal("axis"), origin: Vec3, dir: Vec3, radius: z.number().optional() }),
  z.object({ type: z.literal("plane"), origin: Vec3, normal: Vec3 }),
  z.object({ type: z.literal("point"), at: Vec3 }),
  z.object({ type: z.literal("faces") }),
]);
export type RefGeometry = z.infer<typeof RefGeometry>;

/** One entry of `refs.json` (a root-level map of id → entry, so each is a node): home of `ref:<id>`. */
export const NamedRef = z.object({
  id: z.string(),
  kind: z.literal("named-ref"),
  is: z.object({ ref: z.string() }),
  /** The readable alias beside the id (Niulang D0003), like a designator: "Standoff 2", "Lid inner face". */
  name: z.string(),
  aliases: z.array(z.string()).default([]),
  body: z.string(),
  /** What it is for, so checks can find it: a standoff to mount a board on, the lid's inside face, … */
  role: z.enum(["mount", "clearance-face", "cutout", "datum", "other"]).default("other"),
  geometry: RefGeometry,
  faces: z.array(FaceFingerprint).default([]),
  /** Set when the STEP changed and the faces could not be found again: the ref keeps its id and name, and says so. */
  lost: z.boolean().optional(),
  /** Its links (body, the feature that made it, …), as written; read since Niulang D0049 (they were on disk, the schema dropped them). */
  about: z.array(z.record(z.string(), z.unknown())).optional(),
  provenance: Provenance,
});
export type NamedRef = z.infer<typeof NamedRef>;

export const RefsFile = z.record(z.string(), NamedRef);
export type RefsFile = z.infer<typeof RefsFile>;

/** Rotation as a unit quaternion [x, y, z, w]; translation in mm. Applied rotate first, then translate. */
export const Transform = z.object({ translate: Vec3.default([0, 0, 0]), rotate: z.tuple([z.number(), z.number(), z.number(), z.number()]).default([0, 0, 0, 1]) });
export type Transform = z.infer<typeof Transform>;

/** `views/assembly/assembly.json`: where each child cell sits in the assembly's coordinates. */
export const Assembly = z.object({
  id: z.string(),
  kind: z.literal("assembly"),
  schemaVersion: z.literal(NIULANG_SCHEMA_VERSION),
  instances: z.array(
    z.object({
      id: z.string(),
      item: z.string(),
      alias: z.string(),
      transform: Transform,
      /**
       * One of the assembly cell's **own bodies** (Niulang 0229, assembly format v4): `item` is then the assembly's own
       * cell and only this body of it is placed (a bought part's frame, coil and plunger beside the housing it comes with).
       */
      body: z.string().optional(),
      /** Supplied with the cell (Niulang 0229): it comes inside the bought part, so it is no line of the parts list. */
      supplied: z.boolean().optional(),
      /**
       * Where parts inside this sub-assembly stand in this assembly, when moved here (Niulang 0243, assembly format v5): by
       * their path under this instance ("gear-a", "stage/gear-b"), in the sub-assembly they sit in. The others stand
       * as their own assembly has them.
       */
      poses: z.record(z.string(), Transform).optional(),
    }),
  ),
  provenance: Provenance.optional(),
});
export type Assembly = z.infer<typeof Assembly>;
export type AssemblyInstance = Assembly["instances"][number];
/** An instance that places one of its own assembly cell's bodies (Niulang 0229). */
export const isOwnBody = (i: { body?: string | undefined }): boolean => typeof i.body === "string" && i.body.length > 0;

/**
 * One side of an interface. A board side names the footprint by designator
 * (and its board uuid when known: Zhinü's `part:` subject when the footprint
 * is linked to a schematic part); a mechanical side names a named reference.
 */
export const InterfaceSide = z.discriminatedUnion("side", [
  z.object({ side: z.literal("board"), item: z.string(), ref: z.string(), part: z.string().optional(), pad: z.string().optional() }),
  z.object({ side: z.literal("mechanical"), item: z.string(), namedRef: z.string() }),
]);
export type InterfaceSide = z.infer<typeof InterfaceSide>;

/**
 * One interface node (in the cell's `knowledge/roles.jsonl`, Qixi Q0042; `knowledge/interfaces.json` before): something that must line up
 * between two items (D0108 §3b), about both sides, so "what's on the other
 * side of P5?" is one lookup. `about` repeats the sides as knowledge base
 * subjects (`{item}`, `{part, alias}`, `{ref, alias}`) for the engine.
 */
export const Interface = z.object({
  id: z.string(),
  kind: z.literal("interface"),
  interface: z.enum(["mounting", "connector-cutout", "keep-out", "other"]),
  title: z.string(),
  sides: z.tuple([InterfaceSide, InterfaceSide]),
  /** Allowed misalignment in mm between the two sides' axes or points. */
  tolerance: z.number().nonnegative().default(0.2),
  about: z.array(z.record(z.string(), z.unknown())).default([]),
  provenance: Provenance,
});
export type Interface = z.infer<typeof Interface>;

export const InterfacesFile = z.record(z.string(), Interface);
export type InterfacesFile = z.infer<typeof InterfacesFile>;

/** One finding of a fit check: always says what, where and by how much, in words a person can read with no model (Zhinü D0009). */
export const FitFinding = z.object({
  level: z.enum(["ok", "warn", "fail"]),
  /** "unseen" (batch 19 item 4, additive): parts with no 3D model or height, which the check can't see. */
  check: z.enum(["mounting", "outline", "clearance", "interface-missing", "ref-lost", "unseen"]),
  text: z.string(),
  /** Subjects involved, for highlighting in the viewer and links: `ref:<id>`, `part:<uuid>`, `interface:<id>`. */
  subjects: z.array(z.string()).default([]),
  /** Signed margin in mm (negative: overlap or misalignment beyond tolerance). */
  margin: z.number().optional(),
  /** Where to show it, in assembly coordinates. */
  at: Vec3.optional(),
});
export type FitFinding = z.infer<typeof FitFinding>;

export const FitReport = z.object({
  assembly: z.string(),
  ok: z.boolean(),
  findings: z.array(FitFinding),
});
export type FitReport = z.infer<typeof FitReport>;
