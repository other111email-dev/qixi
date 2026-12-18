/**
 * Batch 32 g5: the Y harness demo, rebuilt through the agent tools in a throwaway knowledge base.
 *
 * Ben asked the Zhinü chat on 2026-12-10: "make me a demo project where i have three boards that are connected with a
 * weird Y wiring cable harness…". Its answer reported four bugs: the cable came in as A2 (renamed by hand to W1),
 * describe_cable then couldn't find it ("No such block"), every cell went into a project of its own, and the system
 * check warned "8 pins vs 2" and "8 pins vs 6" on a correct Y harness. Here: one project, W1 placed as W1, a part
 * number set on W1 (also after a rename), and no system warnings. Needs KiCad's symbol libraries (the connectors).
 */
import { existsSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, SessionLink } from "@zhinu/agent";
import { type Actor, bundleMarks, computeNetlist, connectSession, expandBundles, type Project } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "system"; // the add-on under test (D0127)

const SYMBOLS = process.env.KICAD_SYMBOL_DIR ?? "/usr/share/kicad/symbols";
const have = existsSync(join(SYMBOLS, "Connector_Generic.kicad_sym"));
const ben: Actor = { kind: "human", id: "Ben" };
const TRUNK = ["v12", "gnd_pwr", "v3v3", "gnd", "sda", "scl", "int_n", "rst_n"];

let url = "";
let close = () => {};
let link: SessionLink;
const text = async (name: string, args: unknown) => {
  const r = await runTool(name, args, link);
  if (r.isError) throw new Error(`${name}: ${r.text}`);
  return r.text;
};
const fails = async (name: string, args: unknown) => {
  const r = await runTool(name, args, link);
  expect(r.isError).toBe(true);
  return r.text;
};

/** A cell with one connector per entry, each pin labelled with its net. */
async function drawCell(name: string, connectors: string[][], project?: string): Promise<string> {
  const made = await text("create_cell", { name, ...(project ? { project } : {}) });
  for (const [i, nets] of connectors.entries()) {
    const ref = /^Placed (\S+)/.exec(await text("place_part", { part: `Connector_Generic:Conn_01x0${nets.length}`, at: { x: 50.8 + i * 50.8, y: 50.8 } }))![1]!;
    for (const [k, n] of nets.entries()) await text("add_label", { pin: `${ref}.${k + 1}`, name: n });
  }
  return made;
}

beforeAll(async () => {
  if (!have) return;
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  link = new SessionLink(() => connectSession(url, { kind: "agent", id: "t", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" }, WebSocket as never));
  close = () => (link.close(), http.close());
});
afterAll(() => close());

describe.skipIf(!have)("the Y harness demo, rebuilt through the agent tools (batch 32 g5)", () => {
  it("one project, W1 placed as W1, a part number on W1, no system warnings", { timeout: 240_000 }, async () => {
    // Cells for one task go in one project: named on the first cell, then the open cell's project by default.
    const first = await drawCell("Y demo board A", [TRUNK], "Y harness demo");
    expect(first).toMatch(/in a new project y-harness-demo; give project "y-harness-demo" to the next cells/);
    const harness = await drawCell("Y demo harness", [TRUNK, TRUNK.slice(0, 2), TRUNK.slice(2)]);
    expect(harness).toMatch(/in project y-harness-demo \(Y harness demo\), the open cell's project/);
    await drawCell("Y demo board B", [TRUNK.slice(0, 2)], "Y harness demo"); // by its title: the same project
    await drawCell("Y demo board C", [TRUNK.slice(2)], "y-harness-demo"); // by its folder
    expect(await text("create_cell", { name: "Y harness demo system" })).toContain("in project y-harness-demo");
    const s = await connectSession(url, ben, WebSocket as never);
    const projects = await s.call("projects.list", {});
    expect(projects.map((p) => p.folder)).toEqual(["y-harness-demo"]); // no one-cell projects
    expect([...projects[0]!.items].sort()).toEqual(["y-demo-board-a", "y-demo-board-b", "y-demo-board-c", "y-demo-harness", "y-harness-demo-system"]);
    expect(await text("list_cells", {})).toMatch(/Open now: my\/y-harness-demo-system \(project y-harness-demo\)[\s\S]*Projects: y-harness-demo \(Y harness demo\)/);

    // The boards get A refs, the cable a W ref, whatever order they are placed in.
    const items = await s.call("system.items", {});
    const at = (n: string) => items.find((i) => i.name === n)!.item;
    expect(await text("place_board", { cell: at("Y demo board A"), x: 50.8, y: 101.6 })).toMatch(/as A1\.$/);
    expect(await text("place_board", { cell: at("Y demo harness"), x: 152.4, y: 101.6 })).toMatch(/as W1 \(a cable: describe it with describe_cable, cable "W1"\)\./);
    expect(await text("place_board", { cell: at("Y demo board B"), x: 279.4, y: 50.8 })).toMatch(/as A2\.$/);
    expect(await text("place_board", { cell: at("Y demo board C"), x: 279.4, y: 152.4 })).toMatch(/as A3\.$/);

    // Each board connector to the cable end it plugs into; mating connectors have the same pin count, so no warning.
    for (const [from, to] of [["A1.J1", "W1.J1"], ["W1.J2", "A2.J1"], ["W1.J3", "A3.J1"]] as const) {
      expect(await text("link_connectors", { from, to, source: "batch 32 g5 test, drawn" })).not.toContain("Warning");
    }
    // The two links leaving W1's right side don't share a line (their labels were drawn on top of each other).
    await s.call("cell.open", { id: "my/y-harness-demo-system" });
    const project = (await s.call("state.get", {}))!.project as Project;
    const sheet = Object.values(project.sheets)[0]!;
    const verticals = sheet.wires.filter((w) => Math.abs(w.a.x - w.b.x) < 0.01);
    for (const [i, v] of verticals.entries()) for (const o of verticals.slice(i + 1)) {
      const overlap = Math.abs(v.a.x - o.a.x) < 0.01 && Math.max(Math.min(v.a.y, v.b.y), Math.min(o.a.y, o.b.y)) < Math.min(Math.max(v.a.y, v.b.y), Math.max(o.a.y, o.b.y));
      expect(overlap).toBe(false);
    }
    const labelSpots = sheet.labels.map((l) => `${l.at.x},${l.at.y}`);
    expect(new Set(labelSpots).size).toBe(labelSpots.length);

    // Batch 32 g6 (D0508): collapsed, as in the mockup: one square per connector, one line per link marked 8, 2, 6, no
    // buses; W1 small and filled in a wire colour.
    expect(sheet.buses).toEqual([]);
    expect(sheet.busEntries).toEqual([]);
    expect(bundleMarks(sheet).map((m) => [m.width, m.problem ?? ""]).sort()).toEqual([[2, ""], [6, ""], [8, ""]]);
    const w1 = sheet.symbols.find((x) => x.annotations[0]!.reference === "W1")!;
    const w1Lib = sheet.libSymbols[w1.libId]!;
    expect(w1Lib.pins.map((p) => [p.number, p.members!.length])).toEqual([["J1", 8], ["J2", 2], ["J3", 6]]);
    expect(w1Lib.graphics.find((g) => g.kind === "rect")).toMatchObject({ fill: "color", fillColor: "#1f3fbf33" });
    // Show contacts on W1 (a view: the nets don't change), then Collapse contacts.
    const before = computeNetlist(project).nets.map((n) => `${n.name}:${n.nodes.map((x) => `${x.ref}.${x.pin}`).join(",")}`).sort();
    await s.call("dispatch", { commands: { type: "symbol.setExpanded", args: { uuids: [w1.uuid], expanded: true } } as never });
    const shown = (await s.call("state.get", {}))!.project as Project;
    expect(Object.values(shown.sheets)[0]!.symbols.find((x) => x.uuid === w1.uuid)!.expanded).toBe(true);
    const view = Object.values(expandBundles(shown, { which: (x) => !!x.expanded, newIds: true, keepBroken: true }).sheets)[0]!;
    expect(view.busEntries).toHaveLength(16); // W1's contacts, one entry each
    expect(view.libSymbols[`${w1.libId}~contacts`]!.pins).toHaveLength(16);
    expect(computeNetlist(shown).nets.map((n) => `${n.name}:${n.nodes.map((x) => `${x.ref}.${x.pin}`).join(",")}`).sort()).toEqual(before);
    await s.call("dispatch", { commands: { type: "symbol.setExpanded", args: { uuids: [w1.uuid], expanded: false } } as never });
    expect(Object.values(((await s.call("state.get", {}))!.project as Project).sheets)[0]!.symbols.find((x) => x.uuid === w1.uuid)!.expanded).toBeUndefined();

    // A part number on W1, named the way interconnect_table names it.
    expect(await text("describe_cable", { cable: "W1", partNumber: "YH-8-2-6", description: "Y harness, 8 to 2 + 6, 300 mm" })).toBe("W1 described; knowledge entry parts/cables/YH-8-2-6.md.");
    const ic = await s.call("interconnect.get", {});
    expect(ic.table.cables).toMatchObject([{ ref: "W1", partNumber: "YH-8-2-6" }]);
    expect(ic.table.connections.map((c) => [c.key, c.pins.length])).toEqual([["A1.J1>A2.J1~W1", 2], ["A1.J1>A3.J1~W1", 6]]);
    expect(ic.table.connections.flatMap((c) => c.pins).every((p) => p.match === "exact")).toBe(true);
    const ends = ic.table.cableTables[0]!.ends;
    expect(ends.map((e) => [e.connector, e.pinCount, e.mates, e.matePinCounts])).toEqual([["J1", 8, ["A1 J1"], [8]], ["J2", 2, ["A2 J1"], [2]], ["J3", 6, ["A3 J1"], [6]]]);

    // The system check: nothing to warn about on a correct Y harness ("8 pins vs 2" was the bug).
    const sn = await s.call("system.netlist", {});
    expect(sn.netlist.problems.filter((p) => p.severity !== "info")).toEqual([]);
    // Per contact still (D0508): sda on board A runs through W1 J1.5 and W1 J3.3 to board C's sda.
    const sda = sn.netlist.nets.find((n) => n.pins.some((p) => p.path === "A1" && p.pin === "J1.5"))!;
    expect(sda.pins.map((p) => `${p.path}:${p.pin}`)).toEqual(expect.arrayContaining(["A1:J1.5", "W1:J1.5", "W1:J3.3", "A3:J1.3"]));
    expect(sda.members.map((m) => m.net.replace(/^\//, ""))).toContain("sda");
    expect(await text("system_netlist", {})).not.toMatch(/pins, J1 has|8 pins/);
    s.close();
  });

  it("describe_cable finds a cable by its ref after a rename, and says what's there when it can't", { timeout: 60_000 }, async () => {
    // As the chat did: renamed by hand (set_field Reference).
    await text("set_field", { ref: "W1", field: "Reference", value: "W7" });
    expect(await text("describe_cable", { cable: "W7", description: "Y harness, renamed" })).toBe("W7 described; knowledge entry parts/cables/YH-8-2-6.md.");
    expect(await fails("describe_cable", { cable: "W1", partNumber: "X" })).toMatch(/No cable W1 on the open cell\. Cables: W7 \(Y demo harness\); boards: A1, A2, A3/);
    expect(await fails("describe_cable", { cable: "A2", partNumber: "X" })).toMatch(/A2 \(Y demo board B\) is a board, not a cable/);
    const s = await connectSession(url, ben, WebSocket as never);
    await s.call("cell.open", { id: "my/y-harness-demo-system" });
    expect((await s.call("interconnect.get", {})).table.cables[0]).toMatchObject({ ref: "W7", partNumber: "YH-8-2-6", description: "Y harness, renamed" });
    s.close();
    await text("set_field", { ref: "W7", field: "Reference", value: "W1" });
  });

  it("linking a board's connector straight to a branch warns at link time and is an error in the system check", { timeout: 120_000 }, async () => {
    expect(await text("create_cell", { name: "Y wrong link" })).toContain("in project y-harness-demo");
    const s = await connectSession(url, ben, WebSocket as never);
    const items = await s.call("system.items", {});
    const at = (n: string) => items.find((i) => i.name === n)!.item;
    await text("place_board", { cell: at("Y demo board A"), x: 50.8, y: 101.6 });
    await text("place_board", { cell: at("Y demo harness"), x: 152.4, y: 101.6 });
    const linked = await text("link_connectors", { from: "A1.J1", to: "W1.J2" });
    expect(linked).toContain("Warning: A1.J1 has 8 pins but W1.J2 has 2.");
    await s.call("cell.open", { id: "my/y-wrong-link" });
    // Batch 32 g6 (D0508): a line between connector pins of different widths joins nothing and is an error.
    const err = (await s.call("system.netlist", {})).netlist.problems.filter((p) => p.code === "bundle-width");
    expect(err.map((p) => p.message)).toEqual([expect.stringMatching(/different widths are joined: A1\.J1 \(8\), W1\.J2 \(2\)/)]);
    s.close();
  });

  it("a new project name that is an existing project's folder joins it and says so; a name leading out of projects/ is refused (batch 32 review)", { timeout: 60_000 }, async () => {
    expect(await text("create_cell", { name: "Y spare", project: "Y-Harness Demo" })).toMatch(/in project y-harness-demo[\s\S]*"Y-Harness Demo" names the existing project y-harness-demo, so the cell joined it/);
    expect(await fails("create_cell", { name: "evil", project: "../../outside" })).toMatch(/project folder name/);
  });
});
