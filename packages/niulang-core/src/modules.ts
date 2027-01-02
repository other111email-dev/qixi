/**
 * Niulang's module registry (Niulang D0006, after Zhinü D0127): what each
 * module owns, so the server builds an add-on's handlers only while it is on,
 * and the CLI and MCP leave out what is off. Portable.
 *
 * Phase 0 has one add-on with code: `zhinu-link` (PLAN §5.1). The others of
 * D0006 §3 are listed so their ids are taken, with nothing to own yet.
 *
 * Which add-ons are on: `NIULANG_FEATURES` in the host ("all", "core", or
 * comma-separated ids). From a source checkout the default is "all" (D0006
 * §2, Zhinü D0138). Per-knowledge-base settings are still open (D0006 §5).
 */
import type { Method } from "./api.ts";

export interface ModuleManifest {
  id: string;
  title: string;
  core: boolean;
  why: string;
  methods: Method[];
  cli: string[];
  /** Data paths it reads or writes, relative to an item folder. */
  paths: string[];
  needs?: string[];
}

export const MODULES: readonly ModuleManifest[] = [
  {
    id: "core",
    title: "Items, bodies and named references",
    core: true,
    why: "every knowledge base with 3D or assembly cells needs them",
    methods: ["items.list", "item.get", "assembly.get", "open", "ref.name", "ref.rename", "pad", "sketch.list", "sketch.get", "sketch.edit", "sketch.solve", "body.get", "body.faces", "mesh.look", "body.exact", "make.get", "make.check", "feature.add", "feature.edit", "feature.rename", "feature.suppress", "feature.delete", "feature.move", "body.rollback", "feature.decide", "body.recompute", "mates.get", "mate.hit", "mate.propose", "mate.add", "mate.edit", "mate.decide", "mate.remove", "mate.suggest", "draw.read", "draw.keep", "draw.check", "body.import", "step.import", "direct", "assembly.create", "assembly.add", "assembly.remove", "assembly.supplied", "assembly.mirror", "assembly.place", "assembly.shape", "drive", "clash.check", "clash.sweep", "clash.settings", "walkthrough.get", "walkthrough.set", "walkthrough.play", "review.last", "review.before", "measure", "measurements.get", "measurements.clear", "measurements.set", "intent.add", "intent.about", "params.get", "params.set", "colour.set", "tolerance.get", "tolerance.set", "library.add", "library.uses", "library.find", "mass.get", "export.mesh", "export.dxf", "export.parts", "explode", "route.get", "route.set", "route.remove", "route.decide", "route.length", "route.lengthDecide", "route.drive", "route.cables", "engine.get"],
    cli: ["items", "show", "make", "ref name", "ref rename", "pad", "sketch", "body", "feature add", "feature edit", "feature suppress", "feature delete", "feature move", "rollback", "feature keep", "feature drop", "recompute", "mates", "routes", "assembly upgrade", "mate propose", "mate add", "mate edit", "mate keep", "mate drop", "mate remove", "mate suggest", "draw read", "draw keep", "import", "direct", "assembly create", "assembly add", "assembly remove", "assembly supplied", "assembly mirror", "drive", "clash", "kb check", "kb search", "why", "note", "params", "mass", "export"],
    paths: ["views/3d/*.step", "views/3d/*.step.json", "views/3d/imported/*.stl", "views/3d/imported/*.obj", "views/3d/imported/*.3mf", "views/3d/derived/*.step", "views/3d/derived/*.step.json", "views/3d/refs.json", "views/3d/sketches.json", "views/3d/features.json", "views/assembly/assembly.json", "views/assembly/mates.json", "views/assembly/clash.json", "views/assembly/derived/routes/*.step", "views/layout/derived/*.step", "knowledge/intent.json", "knowledge/answers.jsonl"],
  },
  {
    id: "zhinu-link",
    title: "Board in enclosure (Zhinü link)",
    core: false,
    why: "only for projects with electronics; uses Zhinü's boards and knowledge kinds",
    methods: ["interface.add", "interface.propose", "fit.check", "across"],
    cli: ["fit", "across", "interface add", "interface propose"],
    paths: ["knowledge/interfaces.json", "knowledge/knowledge.jsonl"],
  },
  {
    id: "drawings",
    title: "Drawings",
    core: false,
    why: "2D drawings of parts for shops that work from paper or PDF (Niulang D0174–D0178)",
    methods: ["drawing.create", "drawing.get", "drawing.list", "drawing.edit", "drawing.dimension", "drawing.view", "drawing.export"],
    cli: ["drawing"],
    paths: ["views/drawing/drawings.json", "views/drawing/derived/*.svg", "views/drawing/derived/*.pdf", "views/drawing/derived/*.dxf"], // the Drawing view (Niulang 0231)
  },
  {
    id: "sheet-metal",
    title: "Sheet metal",
    core: false,
    why: "bent sheet parts and their flat patterns, for shops that cut and fold (Niulang D0184–D0188)",
    methods: ["sheet.flat"],
    cli: ["flat"],
    paths: ["exports/*-flat.dxf"],
  },
  {
    id: "checks",
    title: "Strength simulation",
    core: false,
    why: "whether a part holds its load, for parts that carry one; needs Gmsh and CalculiX on the computer (Niulang 0251)",
    methods: ["strength.get", "strength.field", "strength.set", "strength.run", "strength.stop", "vibration.get", "vibration.field", "vibration.set", "vibration.run", "heat.get", "heat.field", "heat.time", "heat.set", "heat.run"],
    cli: ["strength", "vibration", "heat"],
    paths: ["views/3d/strength.json", "views/3d/derived/strength-*.json", "views/3d/vibration.json", "views/3d/derived/vibration-*.json", "views/3d/heat.json", "views/3d/derived/heat-*.json"],
  },
  {
    id: "motion",
    title: "Motion",
    core: false,
    why: "whether a mechanism moves as meant, and what its motors need, for assemblies that move (Niulang 0258)",
    methods: ["motion.get", "motion.frames", "motion.set", "motion.run", "motion.stop", "motion.export", "motion.import", "motion.scene", "motion.drive", "motion.steer", "motion.driving", "motion.park"],
    cli: ["motion", "shape", "world"],
    paths: ["views/assembly/motion.json", "views/assembly/derived/motion-*.json"],
  },
  {
    id: "slicer",
    title: "Your slicer",
    core: false,
    why: "print time and filament from the person's own slicer, for those with a 3D printer; needs Cura on the computer (Qixi Q0094)",
    methods: ["slicer.get", "slicer.set", "slicer.slice", "slicer.open", "slicer.stop", "slicer.now", "slicer.save"],
    cli: [],
    paths: ["views/3d/derived/exports/*.gcode"],
  },
  ...(["mesh", "reverse", "naming-assist", "redline", "paper", "parts", "instructions"] as const).map((id) => ({ id, title: id, core: false, why: "planned (Niulang D0006 §3); nothing built yet", methods: [] as Method[], cli: [] as string[], paths: [] as string[] })),
];

export const moduleOf = (method: Method): ModuleManifest | undefined => MODULES.find((m) => m.methods.includes(method));

/** The add-ons that are on, from a features setting ("all" from source by default). */
export function featuresOn(setting: string | undefined = "all"): Set<string> {
  const ids = MODULES.filter((m) => !m.core).map((m) => m.id);
  const s = (setting ?? "all").trim();
  if (s === "" || s === "all") return new Set(ids);
  if (s === "core" || s === "none") return new Set();
  return new Set(s.split(",").map((x) => x.trim()).filter((x) => ids.includes(x) || x === "all").flatMap((x) => (x === "all" ? ids : [x])));
}

/** Is this method available with these add-ons on? */
export function methodOn(method: Method, on: Pick<ReadonlySet<string>, "has">): boolean {
  const m = moduleOf(method);
  return !m || m.core || on.has(m.id);
}
