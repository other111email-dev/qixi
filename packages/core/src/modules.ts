/**
 * Modules (D0127): Zhinü ships a bare core, and add-ons are turned on by
 * choice, per workspace. This file is the one registry: every module's
 * manifest says what it owns (session methods, CLI subcommands, web panels and
 * tabs, knowledge kinds and the workspace folders its data lives in). Hosts
 * contribute the implementations keyed by module id (the server's handler
 * factories, the agent's tool lists, the web app's panels) and consult this
 * registry to leave out what is off.
 *
 * Portable (D0019): pure data and functions, no Node.
 *
 * Off never deletes data: a module's files stay where they are, the file
 * listing marks them as belonging to an add-on that is off, and they come back
 * when it is on again. Knowledge kinds stay known to the knowledge base engine
 * either way, so `kb check` never flags an add-on's nodes as unknown.
 */
import { cellDirOfPath } from "@zhinu/kb";

import type { Actor } from "./provenance.ts";

export interface ModuleManifest {
  id: string;
  name: string;
  description: string;
  /** Always on (the bare core). Core entries are listed for the Features page; nothing gates them. */
  core?: true;
  /** Add-ons that must be on for this one to work. */
  depends: string[];
  /** Decision records behind it. */
  decisions: string[];
  /** Why it is core or an add-on (D0127). */
  why: string;
  /** Session methods it owns: exact names, or prefixes ending in ".". */
  methods: string[];
  /** Methods of this module that also need another add-on at call time (e.g. reading a meter needs the lab). */
  needs?: Record<string, string[]>;
  /** Session events only it sends. */
  events: string[];
  /** `zhinu <cmd>` subcommands. */
  cli: string[];
  /** Web panels, tabs and header buttons (ids the web app uses). */
  panels: string[];
  /** Knowledge it writes: node kinds, and workspace-relative paths (`*` = one folder name). */
  knowledge: { kinds: string[]; paths: string[] };
  /**
   * The tool it belongs to, when not Zhinü: "niulang" for Niulang's add-ons (Niulang D0048), so Settings in each
   * tool lists its own first. Optional and only additive (old clients ignore it).
   */
  app?: string;
}

const core = (m: Omit<ModuleManifest, "core" | "depends" | "methods" | "events" | "cli" | "panels" | "knowledge"> & Partial<ModuleManifest>): ModuleManifest => ({
  core: true, depends: [], methods: [], events: [], cli: [], panels: [], knowledge: { kinds: [], paths: [] }, ...m,
});

/** The bare core: always on (listed so people see what Zhinü is without add-ons). */
export const CORE_MODULES: ModuleManifest[] = [
  core({ id: "schematic", name: "Schematic editor", description: "Draw and edit schematics; KiCad import and export (checked against kicad-cli); netlists to and from other tools.", decisions: ["0004", "0014", "0023", "0054"], why: "What Zhinü is." }),
  core({ id: "knowledge", name: "Knowledge base", description: "Facts, notes and decisions with provenance; the explorer and the knowledge base engine.", decisions: ["0016", "0108", "0109"], why: "The knowledge layer is the product's reason to exist." }),
  core({ id: "release", name: "ERC and release check", description: "Electrical rules and what blocks a release.", decisions: ["0087"], why: "Every schematic needs checking before it is released." }),
  core({ id: "parts", name: "BOM and parts", description: "Bill of materials, part search with your own keys, the browser and datasheets; part libraries (the generic library and your own) and the design's library stack; masks over them (policy, inventory, availability) that grey what can't be used now.", decisions: ["0088", "0092", "0101", "0206", "0207", "0208", "0389"], why: "Every design ends in a BOM; agents need a library to place parts from, with no network or model (D0009). Masks are how the library view and the release check say what can be used now (D0389).", methods: ["libraries.", "masks."] }),
  core({ id: "datasheets", name: "Datasheets to symbols and footprints", description: "Read a datasheet's pin table, electrical characteristics and package drawing by plain code (the workspace keeps a copy of the PDF); draw a KiCad symbol and generate a footprint (IPC-7351B) as proposals you keep or drop; an agent proposes a part family from a datasheet it reads; the parts policy says which source comes first; 3D models with their source and checks, KiCad's fetched when KiCad isn't installed.", decisions: ["0135", "0238", "0242", "0243", "0244", "0245", "0386", "0387", "0425", "0426", "0427", "0428", "0430", "0431", "0432"], why: "Parts missing from KiCad's libraries are otherwise a dead end, and this needs no model or network: plain code, fixed by hand.", methods: ["datasheet.", "partsPolicy.", "models3d."], events: ["datasheets", "partsPolicy", "models3d"], cli: ["datasheet", "parts", "models"], panels: ["datasheet", "parts-policy"], knowledge: { kinds: ["datasheet-reading"], paths: ["common/datasheets/", "_kb/parts-policy.json", "common/models3d/"] } }),
  core({ id: "simulation", name: "Simulation", description: "ngspice runs, sweeps, stand-in models and the waveform viewer.", decisions: ["0098", "0123", "0124", "0464"], why: "Ben asked for it in the core; the waveform viewer is how results are read (its extras are not split out)." }),
  core({ id: "chat", name: "Chat and agents", description: "Agents in the session (MCP, built-in chat); works with no model at all.", decisions: ["0009", "0035"], why: "AI-native, but optional at runtime: with no model configured nothing needs one." }),
  core({ id: "board", name: "Board viewer", description: "2D/3D view of a KiCad board or fab package linked to the schematic, and the board sketch.", decisions: ["0064", "0071", "0085"], why: "Seeing the board next to the schematic is basic; the board sketch is part of the design file." }),
  core({ id: "draw", name: "Draw anywhere", description: "Ink on any window, shown to the chat.", decisions: ["0073", "0074", "0107"], why: "Ink is part of the design file and of chat attachments; splitting it out would mean splitting the schematic view (kept in core for now)." }),
];

/** Add-ons: off unless turned on for the workspace. */
export const ADDON_MODULES: ModuleManifest[] = [
  {
    id: "system", name: "System level", description: "Boards as blocks on a system schematic, the netlist one layer up, moving between layers, and the interconnect table.",
    depends: [], decisions: ["0114", "0120", "0125", "0126"],
    why: "Only multi-board projects need it; a single board works without. Its session methods, tools and the interconnect tab are separate; blocks themselves are ordinary symbols in the design file, so they stay visible when it is off.",
    methods: ["system.", "interconnect."], events: [], cli: ["system"], panels: ["interconnect", "system-bar", "system-inspector"],
    knowledge: { kinds: ["cable-part"], paths: ["parts/cables/"] },
  },
  {
    id: "units", name: "Units and travelers", description: "A record per board and assembly by serial number: what is installed where, rework, as-built overlay, traveler sheets and scans.",
    depends: [], decisions: ["0115", "0119", "0148"],
    why: "For people building and repairing hardware, not for drawing schematics. Lives in its own folder (production/units/) and namespace (units.*).",
    // No window of its own (D0148): `/unit` and `/units` in the chat, and the as-built overlay.
    methods: ["units."], events: ["units"], cli: ["unit"], panels: ["as-built", "chat:unit"],
    knowledge: { kinds: ["unit", "unit-event"], paths: ["production/units/"] },
  },
  {
    id: "lab", name: "Lab bench", description: "The Lab console: devices (simulated or real) on a bar, one terminal of everything sent and received, readings and captures, power supplies with limits, and the serial DUT console.",
    depends: [], decisions: ["0116", "0118", "0463"],
    why: "Talks to hardware and serial ports; nobody drawing a schematic needs it. Its state (connections, consoles, simulated instruments) only starts when it is on.",
    methods: ["lab."], events: ["lab", "labPending", "labConsole", "labSupply", "labTerminal", "labShared", "labAsk"], cli: ["lab"], panels: ["lab"],
    knowledge: { kinds: ["instrument", "reading", "capture", "console-log"], paths: ["lab/", "production/units/*/captures/", "production/units/*/console/", "production/units/*/console.json"] },
  },
  {
    id: "faults", name: "Fault library (FMEA)", description: "What each part failing would do: generated fault library, FMEA report and CSV, coverage gaps, reasoned rows.",
    depends: [], decisions: ["0117"],
    why: "An analysis on top of the design, with its own files (derived/faults/) and namespace (faults.*).",
    methods: ["faults."], events: ["faults"], cli: ["faults"], panels: ["faults"],
    // e19 (Qixi Q0012): the generated library in the schematic view's derived/faults/. Batch 37 H3 (Q0039): FMEA rows are
    // `failure-mode` nodes in the cell's knowledge (fault-notes folded in); reports in knowledge/derived/fmea/.
    knowledge: { kinds: ["fault", "fault-note", "failure-mode"], paths: ["projects/*/*/knowledge/derived/fmea/", "projects/*/*/knowledge/faults/", "projects/*/*/views/schematic/knowledge/faults/", "projects/*/*/views/schematic/derived/faults/"] },
  },
  {
    id: "parasitics", name: "Board parasitics", description: "The resistance and capacitance of the layout's copper, seen in a net's card on the schematic. A simulation can have the capacitance. Inductance is still being checked.",
    depends: ["layout"], decisions: ["0535"],
    why: "An analysis on top of the layout, with its own files (derived/parasitics/) and namespace (parasitics.*); it runs a free program a person installs (FasterCap).",
    methods: ["parasitics."], events: ["parasitics"], cli: [], panels: [],
    knowledge: { kinds: [], paths: ["projects/*/*/views/layout/derived/parasitics/"] },
  },
  {
    id: "answers", name: "Technician answers", description: "Answer templates for technicians' questions (\"no output at {stage}\"): rendered by code from the signal chain, expected readings and FMEA rows, with Show buttons for where to probe; a question log in production/.",
    depends: ["faults"], decisions: ["Q0039"],
    why: "Layer 7 of the knowledge ladder: built on the FMEA rows (faults) and chains; for production and repair, not needed to draw or check a design.",
    methods: ["answers."], events: ["answers"], cli: [], panels: ["faults:answers"],
    // Templates and corrected answers are knowledge; rendered answers and model translations are a cache in
    // knowledge/derived/answers/ (Q0037); the question log is evidence of use in production/.
    knowledge: { kinds: ["answer-template", "answer-override"], paths: ["projects/*/*/knowledge/derived/answers/", "projects/*/*/production/questions.jsonl"] },
  },
  {
    id: "bringup", name: "Bring-up and diagnosis", description: "Bring-up checklists from the design, run on a unit, and differential diagnosis when a step fails.",
    depends: ["units", "faults"], decisions: ["0121", "0148"],
    why: "Runs on units and ranks the fault library's rows, so it needs both. Measuring with an instrument also needs the lab bench; recording by hand doesn't.",
    methods: ["bringup.", "diagnosis."],
    needs: { "bringup.run.read": ["lab"], "bringup.supply": ["lab"], "diagnosis.measure": ["lab"] },
    // The step card in the chat (`/bringup`, D0148) instead of a window.
    events: ["diagnosis"], cli: ["bringup", "diagnose"], panels: ["chat:bringup"],
    knowledge: { kinds: ["bringup-run", "diagnosis"], paths: ["production/units/*/bringup/", "production/units/*/diagnoses/"] },
  },
  {
    id: "layout", name: "Layout editor", description: "Zhinü's own layout editor for boards and chips (D0260): place parts by schematic, move / rotate / flip / lock, general shapes on layers, agents' placement proposals as ghosts, the placement rule set (D0261); plus layout rules from knowledge and a review of the board.",
    depends: [], decisions: ["0093", "0094", "0095", "0260", "0261"],
    why: "Layout used to happen only in KiCad (D0002); Zhinü's own editor (D0236) is new and grows each batch, so it stays an add-on for now (D0260): the board view still shows any board without it, and KiCad export stays.",
    methods: ["layout."], events: ["layout"], cli: ["tech"], panels: ["layout-editor"],
    knowledge: { kinds: ["technology"], paths: ["technologies/", "common/technologies/"] }, // common/: before D0449, still read
  },
  {
    id: "fab", name: "Fab package for JLCPCB", description: "From the design's layout or routed .kicad_pcb: Gerbers and drill files (Zhinü's own writers, or kicad-cli), and the assembly BOM and pick-and-place file in JLC's layout with its rotation corrections, as one zip and two CSVs.",
    depends: [], decisions: ["0180", "0181", "0276"],
    why: "Manufacturing outputs need a routed board; Zhinü's own Gerber and drill writers need no KiCad (the kicad-cli writer is optional). LCSC numbers and basic / extended stay in core part search (D0179), since every BOM needs them.",
    methods: ["fab."], events: [], cli: ["fab"], panels: ["fab-jlc"],
    knowledge: { kinds: [], paths: [] },
  },
  {
    id: "sim-models", name: "Agent-written and fitted models", description: "Agents write SPICE / Verilog-A models from datasheets, or Zhinü fits a template to the datasheet's points; with checks, review and defaults.",
    depends: [], decisions: ["0122", "0136"],
    why: "Writing models into the library (by an agent, or fitted to a datasheet's points, D0136) with checks, review and defaults is its own workflow; simulation itself works without it. Models already in the library stay readable (sim.model.list) and keep simulating when it is off.",
    methods: ["sim.model.write", "sim.model.validate", "sim.model.review", "sim.model.default", "sim.model.fit", "sim.model.link"], events: [], cli: ["fit"], panels: ["sim-models", "datasheet-fit"],
    knowledge: { kinds: ["sim-model"], paths: [] },
  },
  {
    id: "interop", name: "Altium, OrCAD and PADS import", description: "Read Altium .SchDoc, OrCAD Capture .DSN and PADS Logic ASCII schematics.",
    depends: [], decisions: ["0059", "0062"],
    why: "Only for people moving designs from those tools; KiCad and netlists stay in core.",
    methods: ["cell.importAltium", "cell.importOrcad", "cell.importPads"], events: [], cli: [], panels: ["import-altium", "import-orcad", "import-pads"],
    knowledge: { kinds: [], paths: [] },
  },
  {
    id: "session-map", name: "Session map", description: "Who is connected, which models, what leaves this computer.",
    depends: [], decisions: ["0078"],
    why: "A diagnostic view of the session; the editor works without it.",
    methods: ["session.map"], events: ["sessionMap", "sessionActivity"], cli: [], panels: ["session"],
    knowledge: { kinds: [], paths: [] },
  },
  {
    id: "rooms", name: "Shared rooms", description: "In the Chat window, beside your own chats: a room for everybody on this server and threads in the knowledge base, where people and their own agents write to each other and pass files on; and the knowledge base's list of tasks, for both.",
    depends: [], decisions: ["Q0122", "Q0125", "Q0340"],
    why: "For Qixis with several people, or people with agents of their own; somebody alone needs none of it, and sees none of it until somebody writes.",
    methods: ["rooms.", "tasks."], events: ["rooms", "tasks"], cli: [], panels: ["chat:rooms"],
    knowledge: { kinds: [], paths: ["chat/rooms/", "chat/tasks/"] },
  },
  {
    id: "companion", name: "Companion", description: "An 8-bit Zhinü with her magpie who lives in the whole app: she walks, hops and flies over it, goes to what Zhinü points at, suggests breaks and sleeps at night, under a sky behind the app that follows the time of day, the weather and the seasons.",
    depends: [], decisions: ["0131", "0147"],
    why: "For fun and for breaks, not for designing circuits. Plain code in the page: no server methods, nothing on the network; settings are per person (prefs). She and her sky stay off the drawing (D0032, D0147).",
    methods: [], events: [], cli: [], panels: [],
    knowledge: { kinds: [], paths: [] },
  },
];

export const MODULES: ModuleManifest[] = [...CORE_MODULES, ...ADDON_MODULES];
export const ADDON_IDS = ADDON_MODULES.map((m) => m.id);

/** Host add-ons that a source checkout leaves off (`HostAddon.onFromSource: false`, D0138). */
export const OFF_FROM_SOURCE = new Set<string>();
/**
 * Add-ons inside a host's add-on (D0297, Niulang D0048), by id → the add-on they are inside ("niulang-zhinu-link"
 * → "niulang"). In a stored list they follow the one they are inside unless turned off (`off`), so a list
 * written before one existed still has it on, like a later Niulang add-on.
 */
export const INNER_ADDONS = new Map<string, string>();

/**
 * Register an add-on a host passes to the session (D0224 §1, D0225), so it is gated, listed and turned on and
 * off exactly like the built-in ones. Once per process; registering the same manifest again is a no-op.
 * Refused: a core module, an id that is taken, or a method another module already owns.
 */
export function registerAddonModule(m: ModuleManifest, opts: { onFromSource?: boolean; /** The add-on it is inside (D0297). */ inside?: string } = {}): void {
  const same = MODULES.find((x) => x.id === m.id);
  if (same) {
    if (JSON.stringify(same) === JSON.stringify(m)) return;
    throw new Error(`Add-on id "${m.id}" is taken (${same.name})`);
  }
  if (m.core) throw new Error(`A host's add-on can't be core (${m.id})`);
  if (!/^[a-z][a-z0-9-]*$/.test(m.id) || m.id === "all" || m.id === "core" || m.id === "none") throw new Error(`Add-on id "${m.id}": lower-case letters, digits and -, and not all, core or none`);
  for (const p of m.methods) {
    const clash = ADDON_MODULES.find((x) => x.methods.some((q) => owns(q, p) || owns(p, q)));
    if (clash) throw new Error(`Add-on ${m.id}: method ${p} overlaps the ${clash.id} add-on's`);
  }
  for (const d of m.depends) if (!moduleById(d)) throw new Error(`Add-on ${m.id} depends on unknown ${d}`);
  ADDON_MODULES.push(m);
  MODULES.push(m);
  ADDON_IDS.push(m.id);
  if (opts.onFromSource === false) OFF_FROM_SOURCE.add(m.id);
  if (opts.inside) INNER_ADDONS.set(m.id, opts.inside);
}

export const moduleById = (id: string): ModuleManifest | undefined => MODULES.find((m) => m.id === id);

const owns = (pattern: string, method: string) => (pattern.endsWith(".") ? method.startsWith(pattern) : method === pattern);

/** The add-on that owns a session method (undefined: core). */
/**
 * The layout view's file (an attached board or the KiCad project's .kicad_pcb, D0071) is the core's, though its
 * methods are named `layout.*` since D0472 (they were `board.*`); the rest of `layout.` is the Layout editor's.
 */
const CORE_LAYOUT_METHODS = new Set(["layout.file", "layout.fills", "layout.step", "layout.attach"]);

export function moduleOfMethod(method: string): ModuleManifest | undefined {
  if (CORE_LAYOUT_METHODS.has(method)) return undefined;
  return ADDON_MODULES.find((m) => m.methods.some((p) => owns(p, method)));
}

/** The add-on that owns a CLI subcommand. */
export const moduleOfCli = (cmd: string): ModuleManifest | undefined => ADDON_MODULES.find((m) => m.cli.includes(cmd));

/** The add-on that owns a web panel or tab id. */
export const moduleOfPanel = (panel: string): ModuleManifest | undefined => ADDON_MODULES.find((m) => m.panels.includes(panel));

const pathMatches = (pattern: string, path: string): boolean => {
  const pp = pattern.split("/"), sp = path.split("/");
  const dir = pattern.endsWith("/");
  if (dir) pp.pop();
  if (sp.length < pp.length || (!dir && sp.length !== pp.length)) return false;
  return pp.every((p, i) => p === "*" || p === sp[i]);
};

/** The add-on whose data a workspace-relative path is (the most specific pattern wins). */
export function moduleOfPath(path: string): ModuleManifest | undefined {
  // Production lives with its cell from kbSchemaVersion 6 (batch 27 e10): `projects/<p>/<cell>/production/units/…`
  // is the add-ons' `production/units/…` (units, lab captures, bring-up).
  // A cell in folders of one's own, or straight under projects/ (Qixi Q0577), reads as `projects/<p>/<cell>/…`.
  const cell = path.startsWith("projects/") ? cellDirOfPath(path) : undefined;
  const rel = (cell ? `projects/p/c${path.slice(cell.length)}` : path).replace(/^projects\/p\/c\/(?=production\/)/, "");
  let best: { m: ModuleManifest; len: number } | undefined;
  for (const m of ADDON_MODULES)
    for (const p of m.knowledge.paths) if (pathMatches(p, rel) && (!best || p.length > best.len)) best = { m, len: p.length };
  return best?.m;
}

/** An add-on's id with everything it depends on (transitively). */
export function withDependencies(ids: Iterable<string>): string[] {
  const out = new Set<string>();
  const add = (id: string) => {
    if (out.has(id)) return;
    const m = moduleById(id);
    if (!m || m.core) return;
    out.add(id);
    for (const d of m.depends) add(d);
  };
  for (const id of ids) add(id);
  return ADDON_IDS.filter((x) => out.has(x));
}

/** Add-ons that are on, depend (directly or not) on `id` and aren't inside it: those inside go off with it. */
export function dependentsOf(id: string, on: Iterable<string>): string[] {
  const set = new Set(on);
  return ADDON_MODULES.filter((m) => m.id !== id && INNER_ADDONS.get(m.id) !== id && set.has(m.id) && withDependencies([m.id]).includes(id)).map((m) => m.id);
}

/** Turn an add-on on (with its dependencies) or off, with what is inside it (refused while others that are on need it). */
export function toggleFeature(on: readonly string[], id: string, enable: boolean): { on: string[]; changed: string[] } {
  const m = moduleById(id);
  if (!m) throw new Error(`No feature "${id}". Features: ${ADDON_IDS.join(", ")}`);
  if (m.core) throw new Error(`${m.name} is part of the core and is always on`);
  const cur = new Set(on);
  if (enable) {
    const next = withDependencies([...cur, id]);
    return { on: next, changed: next.filter((x) => !cur.has(x)) };
  }
  if (!cur.has(id)) return { on: ADDON_IDS.filter((x) => cur.has(x)), changed: [] };
  const deps = dependentsOf(id, cur);
  if (deps.length) throw new Error(`${m.name} is needed by ${deps.map((d) => moduleById(d)!.name).join(", ")}: turn ${deps.length > 1 ? "those" : "that"} off first`);
  const off = ADDON_IDS.filter((x) => cur.has(x) && (x === id || INNER_ADDONS.get(x) === id));
  return { on: ADDON_IDS.filter((x) => cur.has(x) && !off.includes(x)), changed: off };
}

/** Whether a session method may run with these add-ons on; the refusal says how to turn it on. */
export function methodAllowed(method: string, on: ReadonlySet<string>): { ok: true } | { ok: false; module: string; message: string } {
  const m = moduleOfMethod(method);
  if (!m) return { ok: true };
  // Inside an add-on that is off (D0297): name that one, it's what to turn on first.
  const outer = INNER_ADDONS.get(m.id);
  if (outer && !on.has(outer)) return { ok: false, module: outer, message: featureOffMessage(moduleById(outer)!, method) };
  if (!on.has(m.id)) return { ok: false, module: m.id, message: featureOffMessage(m, method) };
  for (const need of m.needs?.[method] ?? []) {
    if (!on.has(need)) return { ok: false, module: need, message: featureOffMessage(moduleById(need)!, method) };
  }
  return { ok: true };
}

export function featureOffMessage(m: ModuleManifest, what: string): string {
  return `${what} belongs to the ${m.name} add-on, which is off in this workspace. Turn it on in Settings → Add-ons (or \`zhinu features on ${m.id}\`); its data is kept either way.`;
}

// ── The settings file ─────────────────────────────────────────────────────────

/**
 * v2 (D0138): `all`, every add-on on including ones added later. v1 files read as v2 without it.
 * v3 (D0297, Niulang D0048): `off`, add-ons inside another (Niulang's) that someone turned off; without it they
 * follow the one they are inside. v1 and v2 files read as v3 with no `off` (nothing to change).
 */
export const FEATURES_SCHEMA_VERSION = 3;
/** Per workspace (the knowledge base), next to the engine's own config. */
export const FEATURES_FILE = "_kb/features.json";

/** Which add-ons are on: in a workspace (`_kb/features.json`) or as a person's default (`~/.config/zhinu/features.json`). */
export interface FeatureSettings {
  schemaVersion: typeof FEATURES_SCHEMA_VERSION;
  /** Add-on ids that are on (dependencies included). Anything not listed is off, so new add-ons start off, unless `all`. */
  on: string[];
  /** Every add-on on, including ones a later Zhinü adds (D0138). `on` still lists the ones known when it was written. */
  all?: true;
  /** Add-ons inside another (INNER_ADDONS) turned off by someone (v3, D0297); unknown ids kept. */
  off?: string[];
  updatedAt?: string;
  /** Who changed it last (a person's handle, or an agent's model for its person). */
  updatedBy?: string;
  note?: string;
}

/**
 * Read a settings file of any version (D0013). v1 → v2: nothing to change
 * (v2 only adds the optional `all`). Unknown add-on ids (a newer Zhinü
 * wrote them) are kept, so an older one doesn't drop them on the next save.
 */
export function parseFeatureSettings(raw: unknown): FeatureSettings {
  if (!raw || typeof raw !== "object") throw new Error("features.json: not an object");
  const r = raw as Record<string, unknown>;
  const v = r.schemaVersion ?? 1;
  if (typeof v !== "number" || v < 1) throw new Error("features.json: bad schemaVersion");
  if (v > FEATURES_SCHEMA_VERSION) throw new Error(`features.json: schemaVersion ${v} is newer than this Zhinü understands (${FEATURES_SCHEMA_VERSION})`);
  const on = Array.isArray(r.on) ? r.on.filter((x): x is string => typeof x === "string") : [];
  return {
    schemaVersion: FEATURES_SCHEMA_VERSION,
    on: [...new Set(on)],
    ...(r.all === true ? { all: true as const } : {}),
    ...(Array.isArray(r.off) && r.off.some((x) => typeof x === "string") ? { off: [...new Set(r.off.filter((x): x is string => typeof x === "string"))] } : {}),
    ...(typeof r.updatedAt === "string" ? { updatedAt: r.updatedAt } : {}),
    ...(typeof r.updatedBy === "string" ? { updatedBy: r.updatedBy } : {}),
    ...(typeof r.note === "string" ? { note: r.note } : {}),
  };
}

/** Add-ons that are on, from a settings list: known ids, with dependencies. */
export const effectiveFeatures = (on: readonly string[]): string[] => withDependencies(on.filter((x) => ADDON_IDS.includes(x)));

/** Add-ons that are on from a stored setting: all of them for `all`, else its list. */
export function settingsOn(s: Pick<FeatureSettings, "on" | "all" | "off">): string[] {
  if (s.all) return [...ADDON_IDS];
  const on = new Set(effectiveFeatures(s.on));
  // An add-on inside another follows it unless turned off (D0297).
  for (const [inner, outer] of INNER_ADDONS) if (on.has(outer) && !s.off?.includes(inner)) on.add(inner);
  return effectiveFeatures([...on]);
}

/**
 * `ZHINU_FEATURES`-style text: "all", "core"/"none", or ids separated by commas. An add-on inside another
 * (D0297: "niulang-zhinu-link" in "niulang") comes with it, as in a stored list; `-<id>` leaves one out.
 */
export function parseFeatureList(text: string): string[] {
  const t = text.trim().toLowerCase();
  if (t === "all") return [...ADDON_IDS];
  if (t === "" || t === "core" || t === "none") return [];
  const words = t.split(/[\s,]+/).filter(Boolean);
  const ids = words.filter((x) => !x.startsWith("-")), without = words.filter((x) => x.startsWith("-")).map((x) => x.slice(1));
  const bad = [...ids, ...without].filter((x) => !ADDON_IDS.includes(x));
  if (bad.length) throw new Error(`Unknown feature${bad.length > 1 ? "s" : ""} ${bad.join(", ")} (known: ${ADDON_IDS.join(", ")})`);
  return settingsOn({ on: ids, off: without }).filter((x) => !without.includes(x));
}

// ── What the session tells clients ───────────────────────────────────────────

export interface FeatureInfo {
  id: string;
  name: string;
  description: string;
  core: boolean;
  on: boolean;
  depends: string[];
  /** Add-ons that are on and need this one. */
  neededBy: string[];
  decisions: string[];
  why: string;
  /** Files of this add-on in the workspace (kept while it is off). */
  files: number;
  /** The tool it belongs to when not Zhinü ("niulang", Niulang D0048). */
  app?: string;
}

export interface FeaturePending {
  id: string;
  feature: string;
  on: boolean;
  by: Actor;
  why?: string;
  at: string;
}

export interface FeaturesState {
  modules: FeatureInfo[];
  on: string[];
  /** Where the setting came from: the workspace's file, $ZHINU_FEATURES, the person's default, a source checkout (all on, D0138), found data, or the bare default. */
  /** "kb": the knowledge base's own setting (`_kb/features.json`; "workspace" before D0467). */
  source: "kb" | "env" | "user" | "checkout" | "detected" | "default";
  /** The stored setting turns on every add-on, including later ones (D0138). */
  all?: boolean;
  /** The workspace's settings file, when there is a workspace. */
  file?: string;
  pending: FeaturePending[];
}

/** Lines for agents and the CLI. */
export function featuresText(s: Pick<FeaturesState, "modules" | "source" | "all">): string {
  const from = s.source === "kb" ? "this knowledge base's setting" : s.source === "env" ? "from $ZHINU_FEATURES" : s.source === "user" ? "your default" : s.source === "checkout" ? "running from a source checkout: all on" : s.source === "detected" ? "turned on because their data was found" : s.modules.some((m) => !m.core && m.on) ? "this installed Qixi's default" : "bare default: all off";
  const L = [`Core (always on): ${s.modules.filter((m) => m.core).map((m) => m.name).join(", ")}.`, `Add-ons (${from}${s.all ? "; all on, including add-ons added later" : ""}):`];
  for (const m of s.modules.filter((x) => !x.core)) {
    L.push(`  ${m.on ? "[on] " : "[off]"} ${m.id}: ${m.name}. ${m.description}${m.depends.length ? ` Needs ${m.depends.join(", ")}.` : ""}${m.files ? ` ${m.files} file${m.files > 1 ? "s" : ""} of its data in the workspace${m.on ? "" : " (kept)"}.` : ""}`);
  }
  return L.join("\n");
}
