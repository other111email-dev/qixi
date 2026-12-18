/**
 * What Find matches (D0082, D0339): parts by designator, value (100n = 100nF), footprint, library or
 * sheet; pins in any common form (Y1.1, Y1 pin 1, Y1pin1, Y1-1, Y1 OUT); nets by name with or without
 * the sheet path. The reading is core's (find-query.ts, shared with resolveTarget and the agent); this
 * only words the hits. Plain code, no AI.
 */
import { buildFindIndex, findMatches, type FindIndex, type NetlistResult, pinNet, type Project } from "@zhinu/core";

export interface Hit {
  /** What resolveTarget understands: "Q25", "Q25.1", "net:GND". */
  target: string;
  kind: "part" | "pin" | "net";
  label: string;
  detail: string;
}

const MAX = 40;

/** Build once per design change (FindBar memoises it); `hitsIn` then answers each keystroke from it. */
export const findIndexOf = (project: Project, netlist: NetlistResult | undefined, sheetName: (path: string) => string) => buildFindIndex(project, netlist, sheetName);

/** The hits for a query, from an index, best first. */
export function hitsIn(idx: FindIndex, query: string, sheetName: (path: string) => string): Hit[] {
  return findMatches(idx, query, MAX).map((m): Hit => {
    if (m.kind === "net") {
      const n = idx.netlist?.nets.find((x) => x.name === m.net);
      return { target: m.target, kind: "net", label: m.net!, detail: `net${n ? ` · ${n.nodes.length} connection${n.nodes.length === 1 ? "" : "s"}${n.power ? " · power" : ""}` : ""}` };
    }
    const p = m.part!;
    const sheets = p.paths.map(sheetName).filter(Boolean).join(", ");
    if (m.kind === "pin") {
      const net = pinNet(idx, p, m.pin!.number);
      return { target: m.target, kind: "pin", label: `${p.ref} pin ${m.pin!.number}`, detail: [m.pin!.name, net ? `net ${net}` : "", sheets].filter(Boolean).join(" · ") };
    }
    return { target: m.target, kind: "part", label: p.ref, detail: [p.value, sheets].filter(Boolean).join(" · ") };
  });
}

/** Everything findable that matches the query (one call: builds the index; for tests and one-off use). */
export function findHits(project: Project, netlist: NetlistResult | undefined, query: string, sheetName: (path: string) => string): Hit[] {
  return hitsIn(findIndexOf(project, netlist, sheetName), query, sheetName);
}
