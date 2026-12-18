/**
 * The harness drawing's host side (batch 36 Y, Niulang 0235): what @niulang/core's `renderHarness` is drawn from. The
 * route and its geometry as route.get answers them; the wire list and the connector faces from the cable cell's
 * schematic through Zhinü (its netlist, grouped as the Netlist window's Connector / board, This cell: core
 * `connectorRows`), read only with the zhinu-link add-on on (Niulang D0048); with it off, or no cable cell, the
 * drawing says why it has no wire list.
 */
import { harnessWires, type HarnessConnector, type HarnessSource, type Methods } from "@niulang/core";
import { computeNetlist, connectorRows, loadProject } from "@zhinu/core";
import { readCellDesignFiles } from "@zhinu/kb-host";
import { cableCellOf } from "./routes.ts";
import type { NiulangData } from "./kb.ts";

/** A cable cell's connectors with each contact's net (net names without KiCad's root-sheet "/"), or why not. */
export function cableConnectors(root: string, cellDir: string): HarnessConnector[] | string {
  let files: ReturnType<typeof readCellDesignFiles>;
  try {
    files = readCellDesignFiles(root, cellDir);
  } catch (e) {
    return `the cable cell's schematic doesn't read (${(e as Error).message})`;
  }
  if (!Object.keys(files).length) return "the cable cell has no schematic";
  try {
    const { project } = loadProject(files);
    const rows = connectorRows(project, computeNetlist(project));
    // A cable's connectors are its parts (J1, P2): a board's or cable's contacts placed inside it would be a system, not a cable.
    return rows.map((r) => ({ id: r.block ? `${r.ref}.${r.connector}` : r.ref, contacts: r.contacts.map((c) => ({ pin: c.pin, net: c.net.replace(/^\/(?=[^/]*$)/, "") })) }));
  } catch (e) {
    return `the cable cell's schematic doesn't read (${(e as Error).message})`;
  }
}

export interface HarnessHost {
  root: string;
  open(): Promise<{ data: NiulangData }>;
  routeGet(p: Methods["route.get"]["params"]): Promise<Methods["route.get"]["result"]>;
  assemblyTitle(assembly: string): Promise<string>;
  linkOn(): boolean;
}

/** What the harness drawing of `route` in `assembly` is drawn from (see the top of the file). */
export async function harnessSource(h: HarnessHost, assembly: string, route: string): Promise<HarnessSource> {
  const got = (await h.routeGet({ assembly, route })).routes[0];
  if (!got) throw new Error(`no route "${route}" in ${assembly}`);
  const base: HarnessSource = { route: got.route, geometry: got.geometry, assemblyTitle: await h.assemblyTitle(assembly) };
  const cable = got.route.cable;
  if (!cable) return { ...base, wiresMissing: "the route is loose leads with no cable cell, so there is no schematic to read wires from" };
  if (!h.linkOn()) return { ...base, wiresMissing: "the zhinu-link add-on is off, so the cable cell's schematic wasn't read (turn it on for the wire list)" };
  const { data } = await h.open();
  const cell = cableCellOf(h.root, data, cable);
  if (!cell) return { ...base, wiresMissing: `there's no cell "${cable}" in the knowledge base` };
  const c = cableConnectors(h.root, cell.dir);
  if (typeof c === "string") return { ...base, wiresMissing: c };
  // Ends the schematic doesn't name still get a face (no contacts), so every end of the route has one.
  const ids = new Set(c.map((x) => x.id));
  const connectors = [...c, ...got.route.ends.filter((e) => !ids.has(e.id)).map((e) => ({ id: e.id, contacts: [] }))];
  return { ...base, wiring: { connectors, wires: harnessWires(c, got.geometry.length.conductors), source: `${cell.title}'s schematic (${c.length} connectors)` } };
}
