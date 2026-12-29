/**
 * Model entries are views, the same in every cell (Qixi Q0020, batch 32 g8; amends D0122, Q0008, Q0016).
 *
 * Every cell, in a library or a project, may hold several **model entries** in its model view:
 *
 *   <cell>/views/models/<entry>/entry.json   the sidecar (sim-models.ts `SimModelDoc`, v2): level, language, source,
 *                                            validation and checks, corners, limits, simulators, the pin map
 *   <cell>/views/models/<entry>/<file>       the model file (a .subckt, a Verilog-A module), when it has one
 *
 * - A library cell's KiCad Sim.* fields (library format v5's `views/spice/model.json`) are its `kicad` entry.
 * - D0122's `common/sim-models/<slug>/` records moved into the cell their part number belongs to (kbSchemaVersion 9).
 * - The cell's own schematic counts as a `structural` entry: listed (`schematicEntry`), never written.
 * - A model borrowed from another cell is a `link` (cell id + entry id), never a copy (Q0007).
 *
 * Which entry a part uses is resolved as before (KiCad Sim.* fields, then the per-part pick, then the auto match by
 * part number); each run records what every part used (`PartModelUse`, `run.json`'s `partModels`).
 *
 * Portable (D0019): names, shapes and pure helpers; the host reads and writes the files.
 */
import { kicadModelEntry, KICAD_MODEL_ENTRY, MODELS_VIEW, MODEL_ENTRY_FILE, modelEntryDocId, modelOfKicadEntry } from "@zhinu/kb";
import { LibSymbol } from "./model.ts";
import { MODEL_ENTRY_ID, SCHEMATIC_ENTRY, SIM_MODEL_KIND, SIM_MODEL_SCHEMA_VERSION, type ModelLevel, type ModelOriginKind, type SimModelDoc } from "./sim-models.ts";

export { kicadModelEntry, KICAD_MODEL_ENTRY, MODELS_VIEW, MODEL_ENTRY_FILE, modelEntryDocId, modelOfKicadEntry };

/** `<cell>/views/models/<entry>` (relative to the cell's folder). */
export const modelEntryDir = (entry: string) => `views/${MODELS_VIEW}/${entry}`;

/** A folder-safe entry id from a wish ("Vendor PSpice" → "vendor-pspice"); "" when nothing is left. */
export const entryIdOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-._]+|[-._]+$/g, "").slice(0, 48);

/** `base`, else `base-2`, `base-3`… not in `taken`. */
export function uniqueEntryId(base: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((t) => t.toLowerCase()));
  const b = entryIdOf(base) || "model";
  if (!used.has(b) && b !== SCHEMATIC_ENTRY) return b;
  for (let i = 2; ; i++) if (!used.has(`${b}-${i}`)) return `${b}-${i}`;
}

export const isEntryId = (s: string) => MODEL_ENTRY_ID.test(s) && !s.includes("..") && s !== SCHEMATIC_ENTRY;

/** Where a model written before Q0020 came from, from its sidecar: fitted (D0136) or agent-written (D0122). */
export function sourceKindOfV1(doc: { method?: unknown; provenance?: unknown }): ModelOriginKind {
  const m = typeof doc.method === "string" ? doc.method : "";
  if (/(?:Qixi|Zhinü)'s fitter|\(D0136\)/i.test(m)) return "fitted"; // fitToWrite's mark (D0136)
  const p = (doc.provenance ?? {}) as Record<string, unknown>;
  return p["origin"] === "human" ? "datasheet" : "agent";
}

/**
 * A version 1 sidecar (`common/sim-models/<slug>/<slug>.lib.json`) as the entry `entry` of the cell `cellId` (v2): its
 * new id (the old one kept in `formerIds`), level electrical, its language, its source. Everything else is kept.
 */
export function upgradeSidecarV1(doc: Record<string, unknown>, cellId: string, entry: string): Record<string, unknown> {
  const form = String(doc["form"] ?? "subckt");
  const ds = (doc["datasheet"] ?? {}) as Record<string, unknown>;
  const kind = sourceKindOfV1(doc);
  const former = [...(Array.isArray(doc["formerIds"]) ? (doc["formerIds"] as string[]) : []), ...(typeof doc["id"] === "string" ? [doc["id"]] : [])];
  const v = doc["validation"] as { simulator?: string } | undefined;
  return {
    ...doc,
    id: modelEntryDocId(cellId, entry),
    kind: SIM_MODEL_KIND,
    simModelSchemaVersion: SIM_MODEL_SCHEMA_VERSION,
    entry,
    cell: cellId,
    level: doc["level"] ?? ("electrical" satisfies ModelLevel),
    language: doc["language"] ?? (form === "verilog-a" ? "verilog-a" : "spice"),
    source: doc["source"] ?? { kind, ...(typeof ds["source"] === "string" ? { datasheet: ds["source"] } : {}), ...(typeof ds["revision"] === "string" ? { revision: ds["revision"] } : {}) },
    ...(doc["sims"] ? {} : v?.simulator ? { sims: ["ngspice"] } : {}),
    formerIds: [...new Set(former)],
  };
}

/** A plain box symbol for a cell made only to hold a model (its ports as pins, left side; FITTED drawing). */
export function modelCellSymbol(name: string, ports: string[], lib = "Zhinu_Parts"): LibSymbol {
  const n = Math.max(1, ports.length);
  const pitch = 2.54;
  const top = ((n - 1) * pitch) / 2 + pitch;
  return LibSymbol.parse({
    libId: `${lib}:${name.replace(/[^\w.+-]+/g, "_")}`,
    fields: { Reference: "U", Value: name },
    power: "none",
    unitCount: 1,
    pins: (ports.length ? ports : ["1"]).map((p, i) => ({ number: String(i + 1), name: p, type: "passive", at: { x: -7.62, y: top - pitch - i * pitch }, angle: 0, length: 2.54, hidden: false, unit: 1, bodyStyle: 1 })),
    graphics: [{ kind: "rect", a: { x: -5.08, y: top }, b: { x: 5.08, y: -top }, unit: 1, bodyStyle: 1, width: 0.254, fill: "background" }],
  });
}

/** One entry of a cell's model view, as the tools and windows list it. */
export interface ModelEntrySummary {
  /** The entry's id in its cell (`schematic` for the structural entry). */
  entry: string;
  /** Its knowledge base id (`model:<cell>:<entry>`; none for the schematic). */
  id?: string;
  cell?: string;
  title?: string;
  level?: string;
  language?: string;
  form?: string;
  source?: string;
  /** "validated", "checks fail", "not validated", "linked", "schematic". */
  status: string;
  default: boolean;
  /** Linked to another cell's entry (Q0007). */
  link?: { cell: string; entry: string };
  corners?: string[];
  sims?: string[];
  limits?: string;
  /** Symbol pin → port. */
  pins?: Record<string, string>;
  ports?: string[];
  path?: string;
}

/** The structural entry of a cell with a schematic (listed, never written). */
export const schematicEntry = (cell?: string): ModelEntrySummary => ({ entry: SCHEMATIC_ENTRY, ...(cell ? { cell } : {}), title: "The cell's schematic", level: "structural", language: "schematic", status: "schematic", default: false });

/** A sidecar in short, for lists. `usable`: its checks pass for this text (sim-models.ts checksPass). */
export function entrySummary(doc: Partial<SimModelDoc> & Record<string, unknown>, opts: { usable?: boolean; validated?: boolean; path?: string } = {}): ModelEntrySummary {
  const link = doc.link as { cell: string; entry: string } | undefined;
  const status = link ? "linked" : doc.form === "kicad" ? "KiCad fields" : opts.validated ? "validated" : doc.validation ? "checks fail" : "not validated";
  return {
    entry: String(doc.entry ?? ""),
    ...(typeof doc.id === "string" ? { id: doc.id } : {}),
    ...(typeof doc.cell === "string" ? { cell: doc.cell } : {}),
    ...(typeof doc.title === "string" ? { title: doc.title } : {}),
    ...(doc.level ? { level: String(doc.level) } : {}),
    ...(doc.language ? { language: String(doc.language) } : {}),
    ...(doc.form ? { form: String(doc.form) } : {}),
    ...(doc.source && typeof doc.source === "object" ? { source: String((doc.source as { kind?: string }).kind ?? "") } : {}),
    status,
    default: !!doc.default,
    ...(link ? { link } : {}),
    ...(Array.isArray(doc.corners) ? { corners: doc.corners as string[] } : {}),
    ...(Array.isArray(doc.sims) ? { sims: doc.sims as string[] } : {}),
    ...(typeof doc.limits === "string" ? { limits: doc.limits } : {}),
    ...(doc.pins && Object.keys(doc.pins).length ? { pins: doc.pins as Record<string, string> } : {}),
    ...(Array.isArray(doc.ports) ? { ports: doc.ports as string[] } : {}),
    ...(opts.path ? { path: opts.path } : {}),
  };
}

/**
 * What one part used in a run (Qixi Q0020): the per-part model list of `run.json` (`partModels`). `source`:
 * - `entry`: a model entry (its cell, entry id and hash);
 * - `kicad-fields`: the part's own KiCad Sim.* fields (with a library or a built-in device);
 * - `stand-in`: a stand-in (a fallback: `why`);
 * - `schematic`: the cell's schematic (a netlist binding);
 * - `missing` / `disabled` / `inert`: left out, and why.
 */
export interface PartModelUse {
  ref: string;
  /** The placed part's symbol uuid. */
  symbol?: string;
  source: "entry" | "kicad-fields" | "stand-in" | "schematic" | "missing" | "disabled" | "inert" | "firmware" | "verilog";
  cell?: string;
  entry?: string;
  /** The entry's knowledge base id. */
  id?: string;
  level?: string;
  /** What it used, in short ("SUBCKT AD8051 (ad8051.lib)", "R 10k"). */
  model?: string;
  /** fnv1a64 of what went into the deck for it: a changed model shows as another hash. */
  hash?: string;
  /** A fallback (a stand-in, an entry that isn't the cell's default and nobody chose, …). */
  fallback?: boolean;
  /** How a deliberately chosen entry was picked (D0510 review): a config's rule, or the part's Zhinu.Sim.Model field. Never a fallback. */
  via?: "config" | "field";
  why?: string;
  verification?: string;
}

/** The run's model list in words, one line a part ("U1: ad8051 (entry agent of lib-ad8051, unverified)"). */
export function partModelLines(list: PartModelUse[]): string[] {
  return list.map((u) => {
    const what = u.source === "entry" ? `entry ${u.entry ?? "?"}${u.cell ? ` of ${u.cell}` : ""}${u.level ? `, ${u.level}` : ""}${u.verification ? `, ${u.verification}` : ""}` : u.source === "kicad-fields" ? `KiCad fields: ${u.model ?? ""}` : u.source === "stand-in" ? `stand-in ${u.model ?? ""}` : u.source === "firmware" || u.source === "verilog" ? `${u.source === "verilog" ? "Verilog" : "firmware"} ${u.model ?? ""}` : u.source;
    return `${u.ref}: ${what}${u.fallback ? " (fallback)" : ""}${u.why ? `: ${u.why}` : ""}`;
  });
}

/** A library cell's model (KiCad fields) ↔ its `kicad` entry, typed. */
export const kicadEntryOf = (o: { cellId: string; name: string; mpn?: string; datasheet?: string; model: { fields: Record<string, string>; subckt?: string; note?: string } }) => kicadModelEntry(o);
