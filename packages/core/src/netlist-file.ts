/**
 * The cell's plain netlist (batch 31 f8, D0506, superseding D0028's `enriched-netlist.json`): parts with their value,
 * library id and footprint, their pins with name and net, and the nets with the pins on them. Written on every save
 * as `views/schematic/derived/netlist.json`, like `circuit.cir`: derived, rebuildable, for outside tools, diffs and
 * agents that read files.
 *
 * Ben, 2026-12-09: "we would still need to derive a netlist. but then it'd just be a plain netlist. the stuff in
 * knowledge folder would then refer to it and elaborate."
 *
 * No copy of the knowledge in it. The join of netlist and knowledge is made on demand (`enrichedNetlist` in
 * enrich.ts: the app's Netlist view, the agent tools, `zhinu netlist <cell> --knowledge`). Knowledge points at the
 * schematic's ids (`ids` here: each part's symbol uuids), never at net names, which are derived and change on a rename.
 *
 * schemaVersion 1. A reader of a later version reads what it knows and ignores new keys.
 */
import { computeNetlist, type NetlistResult } from "./connectivity.ts";
import type { Project } from "./model.ts";

/** The file's name in the design's derived folder (`views/schematic/derived/`). */
export const NETLIST_FILE = "netlist.json";
/** The old file D0028 wrote on every save (in `derived/exports/`), removed by D0506's cleanup. */
export const OLD_ENRICHED_NETLIST_FILE = "enriched-netlist.json";
export const NETLIST_FORMAT = "zhinu-netlist";
export const NETLIST_SCHEMA_VERSION = 1;

export interface PlainNetlist {
  format: typeof NETLIST_FORMAT;
  schemaVersion: 1;
  /** The cell's name. */
  cell: string;
  /** One per designator (a multi-unit part's units together), by designator. */
  parts: {
    ref: string;
    value: string;
    libId: string;
    footprint?: string;
    /** The part's symbols' uuids in the schematic: what knowledge points at (`pin:<uuid>.1`). */
    ids: string[];
    /** By number; `net` is "" for a pin on no net. */
    pins: { pin: string; name: string; net: string }[];
  }[];
  /** As the schematic's connectivity names them; `pins` as `R1.2`. */
  nets: { name: string; power: boolean; pins: string[] }[];
}

/** The plain netlist of a cell (no knowledge in it). */
export function plainNetlist(project: Project, netlist: NetlistResult = computeNetlist(project)): PlainNetlist {
  const netOf = new Map<string, string>();
  for (const n of netlist.nets) for (const x of n.nodes) netOf.set(`${x.ref}.${x.pin}`, n.name);
  type Unit = { sym: Project["sheets"][string]["symbols"][number]; lib: Project["sheets"][string]["libSymbols"][string] | undefined; unit: number };
  const byRef = new Map<string, Unit[]>();
  for (const doc of Object.values(project.sheets)) {
    for (const s of doc.symbols) {
      const lib = doc.libSymbols[s.libId];
      if (lib?.power !== "none") continue;
      for (const ann of s.annotations) {
        const list = byRef.get(ann.reference) ?? [];
        if (!list.some((x) => x.sym.uuid === s.uuid && x.unit === ann.unit)) list.push({ sym: s, lib, unit: ann.unit });
        byRef.set(ann.reference, list);
      }
    }
  }
  const parts: PlainNetlist["parts"] = [];
  for (const [ref, units] of byRef) {
    const first = units[0]!.sym;
    const pins = new Map<string, PlainNetlist["parts"][number]["pins"][number]>();
    for (const u of units) {
      for (const p of u.lib?.pins ?? []) {
        if ((p.unit !== 0 && p.unit !== u.unit) || pins.has(p.number)) continue;
        pins.set(p.number, { pin: p.number, name: p.name, net: netOf.get(`${ref}.${p.number}`) ?? "" });
      }
    }
    parts.push({
      ref,
      value: first.fields["Value"] ?? "",
      libId: first.libId,
      ...(first.fields["Footprint"] ? { footprint: first.fields["Footprint"] } : {}),
      ids: [...new Set(units.map((u) => u.sym.uuid))],
      pins: [...pins.values()].sort((a, b) => a.pin.localeCompare(b.pin, "en", { numeric: true })),
    });
  }
  parts.sort((a, b) => a.ref.localeCompare(b.ref, "en", { numeric: true }));
  const nets = netlist.nets.map((n) => ({ name: n.name, power: n.power, pins: n.nodes.map((x) => `${x.ref}.${x.pin}`) }));
  return { format: NETLIST_FORMAT, schemaVersion: NETLIST_SCHEMA_VERSION, cell: project.name, parts, nets };
}

/** The file's text (stable: same cell, same bytes). */
export const plainNetlistText = (project: Project, netlist?: NetlistResult): string => `${JSON.stringify(plainNetlist(project, netlist), null, 2)}\n`;

/** A netlist.json read back (any version from 1 on), or undefined when it isn't one. */
export function readPlainNetlist(text: string): PlainNetlist | undefined {
  try {
    const v = JSON.parse(text) as Partial<PlainNetlist>;
    return v && v.format === NETLIST_FORMAT && typeof v.schemaVersion === "number" && Array.isArray(v.parts) && Array.isArray(v.nets) ? (v as PlainNetlist) : undefined;
  } catch {
    return undefined;
  }
}
