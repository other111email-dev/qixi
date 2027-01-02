/**
 * Testbench cells are never placeable parts (Qixi Q0023, batch 33 m1, b17; Q0045: nor anything in libraries/testbenches/; Ben, 2026-12-11: "a bit concerned then a
 * testbench could come up as a selectable part you can place in the library window"). One test per path that offers or
 * places a part, all through the one `isTestbench` (packages/kb): the Library view's cell list and its search
 * (`libraries.cells`), lookup (`libraries.find`: the part chooser's real parts, `find_library_part`, `place_part`'s
 * stack lookup), placing (`libraries.place`, `place_library_part`), and a project cell placed as a block (Add a part…'s
 * cells and `system_cells` through `system.items`; `place_board` through `system.placeBlock`). `search_parts` and
 * `use_part` never list cells (KiCad's symbols, distributor results): nothing to filter there.
 *
 * Off-board parts (Q0023, b6): placed with KiCad's Exclude from board, on the BOM marked off-board, the board-side mate
 * offered.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Actor, bomRows, connectSession, genericLibrary, LIBRARY_SCHEMA_VERSION } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
// In block mode (batch 34 k2, Qixi Q0027): the shipped rules give library cells their homes, so nothing here is refused.
const KB_FILES = newKbFiles("testbench pickers");
KB_FILES["_kb/ownership.md"] = KB_FILES["_kb/ownership.md"]!.replace(/^mode: warn$/m, "mode: block");
if (!/^mode: block$/m.test(KB_FILES["_kb/ownership.md"]!)) throw new Error("the ownership file isn't in block mode");
initKb(WS, KB_FILES);
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_AGENT_EDITS = "direct";
process.env.ZHINU_FEATURES = "system"; // system.items / placeBlock (the block path); simulation is core

const put = (rel: string, text: string) => {
  mkdirSync(dirname(join(WS, rel)), { recursive: true });
  writeFileSync(join(WS, rel), text);
};
const PROV = "provenance:\n  origin: human\n  createdBy:\n    kind: human\n    id: Ben\n  createdAt: \"2026-12-11T00:00:00Z\"\n  verification:\n    level: unverified\n    stale: false\n    history: []\n";
const cell = (id: string, name: string, kind: string, extra = "") => `---\nid: ${id}\nkind: cell\nschemaVersion: 3\ntitle: ${name}\nlibrary: parts\nname: ${name}\npartKind: ${kind}\nkeywords:\n  - LDR\n${extra}${PROV}---\n# ${name}\n\nlight dependent resistor\n`;
// A valid symbol (the generic resistor's), under each cell's own library id.
const sym = (name: string) => JSON.stringify({ symbol: { ...genericLibrary().cells["R"]!.symbol, libId: `Zhinu_Parts:${name}`, fields: { ...genericLibrary().cells["R"]!.symbol.fields, Value: name } } });

// libraries/parts: a part, a testbench beside it written as a library cell (the worst case: it has a partKind and a
// symbol, so only its testbench_for keeps it out), an off-board solenoid and its board-side mate.
put("libraries/parts/README.md", `---\nformat: zhinu-library\nschemaVersion: ${LIBRARY_SCHEMA_VERSION}\nid: library-parts\nkind: library\nname: parts\ntitle: Parts\n---\n# Parts\n`);
put("libraries/parts/GL55-GL56.cell/README.md", cell("parts-gl55-gl56", "GL55-GL56", "resistor"));
put("libraries/parts/GL55-GL56.cell/views/symbol/symbol.json", sym("GL55-GL56"));
put("libraries/parts/GL55-GL56-tb-r-vs-lux.cell/README.md", cell("parts-gl55-gl56-tb-r-vs-lux", "GL55-GL56-tb-r-vs-lux", "resistor", "testbench_for: parts-gl55-gl56\n"));
put("libraries/parts/GL55-GL56-tb-r-vs-lux.cell/views/symbol/symbol.json", sym("GL55-GL56-tb-r-vs-lux"));
put("libraries/parts/ZHO-0420S.cell/README.md", cell("parts-zho-0420s", "ZHO-0420S", "other", "board: \"off\"\nplugsInto:\n  connector: JST PH 2-pin header\n  mate:\n    library: parts\n    cell: B2B-PH-K-S\n"));
put("libraries/parts/ZHO-0420S.cell/views/symbol/symbol.json", sym("ZHO-0420S"));
put("libraries/parts/B2B-PH-K-S.cell/README.md", cell("parts-b2b-ph-k-s", "B2B-PH-K-S", "connector"));
put("libraries/parts/B2B-PH-K-S.cell/views/symbol/symbol.json", sym("B2B-PH-K-S"));
// libraries/testbenches/ (Q0045): the reserved folder; a cell there written as a library cell with a partKind and a
// symbol and no testbench metadata (the worst case: the folder alone keeps it out), and a library README that isn't one.
// fixT review: its README even claims to be a library (`format: zhinu-library`): the reserved name alone keeps it out.
put("libraries/testbenches/README.md", `---\nformat: zhinu-library\nschemaVersion: ${LIBRARY_SCHEMA_VERSION}\nid: library-testbenches\nkind: library\nname: testbenches\ntitle: Testbenches\n---\n# Testbenches\n`);
put("libraries/testbenches/ldr-dark.cell/README.md", cell("ldr-dark", "ldr-dark", "resistor"));
put("libraries/testbenches/ldr-dark.cell/views/symbol/symbol.json", sym("ldr-dark"));

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "tb-agent", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());
const connect = (actor: Actor) => connectSession(url, actor, WebSocket as never);
const toolCtx = (c: Awaited<ReturnType<typeof connect>>): ToolContext => ({ call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project });
const STACK = [{ library: "parts", policy: "prefer" as const }];

describe("a testbench cell is never a placeable part (Q0023, b17)", () => {
  it("the Library view's cell list and its search leave it out (libraries.cells)", async () => {
    const b = await connect(ben);
    await b.call("cell.create", { name: "tb pickers" });
    const all = (await b.call("libraries.cells", { library: "parts", symbols: true })).cells.map((c) => c.name);
    expect(all).toContain("GL55-GL56");
    expect(all).not.toContain("GL55-GL56-tb-r-vs-lux");
    const found = (await b.call("libraries.cells", { library: "parts", text: "GL55" })).cells.map((c) => c.name);
    expect(found).toEqual(["GL55-GL56"]);
    b.close();
  });

  it("libraries/testbenches/ is no library.cell: not listed, its cells never found or placed (Q0045)", async () => {
    const b = await connect(ben);
    expect(readFileSync(join(WS, "libraries/testbenches/README.md"), "utf8")).toMatch(/format: zhinu-library/); // still the crafted one
    expect((await b.call("libraries.list", {})).libraries.map((l) => l.name)).not.toContain("testbenches");
    await expect(b.call("libraries.cells", { library: "testbenches" })).rejects.toThrow(/No library testbenches/);
    await expect(b.call("libraries.place", { library: "testbenches", cell: "ldr-dark", at: { x: 50.8, y: 50.8 } })).rejects.toThrow(/No library testbenches/);
    // A stack naming it finds nothing there (or refuses the name): either way never its cells.
    const m = (await b.call("libraries.find", { kind: "resistor", text: "ldr", stack: [...STACK, { library: "testbenches", policy: "prefer" as const }] }).catch(() => ({ matches: [] as { cell: string }[] }))).matches.map((x) => x.cell);
    expect(m).not.toContain("ldr-dark");
    b.close();
  });

  it("lookup never offers it (libraries.find: the part chooser, place_part's stack lookup)", async () => {
    const b = await connect(ben);
    const m = (await b.call("libraries.find", { kind: "resistor", text: "LDR", stack: STACK })).matches.map((x) => x.cell);
    expect(m).toContain("GL55-GL56");
    expect(m).not.toContain("GL55-GL56-tb-r-vs-lux");
    b.close();
  });

  it("placing it is refused (libraries.place)", async () => {
    const b = await connect(ben);
    await expect(b.call("libraries.place", { library: "parts", cell: "GL55-GL56-tb-r-vs-lux", at: { x: 50.8, y: 50.8 } })).rejects.toThrow(/is a testbench/);
    b.close();
  });

  it("binding a part to it is refused (part.bind, bind_part; M review fix 4)", async () => {
    const b = await connect(ben);
    await b.call("cell.create", { name: "tb bind" });
    await b.call("libraries.place", { library: "generic", cell: "R", at: { x: 50.8, y: 50.8 } });
    await expect(b.call("part.bind", { part: "R1", library: "parts", cell: "GL55-GL56-tb-r-vs-lux" })).rejects.toThrow(/is a testbench/);
    // The part itself still binds.
    await expect(b.call("part.bind", { part: "R1", library: "parts", cell: "GL55-GL56", check: true })).resolves.toBeTruthy();
    b.close();
  });

  it("the agent's find_library_part and place_library_part leave it out and refuse it", async () => {
    const a = await connect(agent);
    await a.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: STACK } } });
    const ctx = toolCtx(a);
    const f = await runTool("find_library_part", { text: "GL55" }, ctx);
    expect(f.text).toContain("parts:GL55-GL56 ");
    expect(f.text).not.toContain("tb-r-vs-lux");
    const p = await runTool("place_library_part", { library: "parts", cell: "GL55-GL56-tb-r-vs-lux" }, ctx);
    expect(p.isError).toBe(true);
    expect(p.text).toMatch(/is a testbench/);
    a.close();
  });

  it("a project testbench isn't offered as a block or placed as one (system.items, system.placeBlock: Add a part…, system_cells, place_board)", async () => {
    const b = await connect(ben);
    const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
    const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;
    await b.call("cell.importNetlist", { name: "board-a", text: part("J1", "Conn") + part("R1", "10k") + net("SIG", "J1-1", "R1-1") + net("GND", "J1-2", "R1-2") });
    const tb = await b.call("sim.testbench.create", { dut: "board-a", name: "board-a-tb-load", why: "test it" });
    const items = (await b.call("system.items", {})).map((i) => i.item);
    expect(items.some((i) => i.includes("board-a") && !i.includes("-tb-"))).toBe(true);
    expect(items.some((i) => i.startsWith(tb.path))).toBe(false);
    await b.call("cell.create", { name: "a system" });
    await expect(b.call("system.placeBlock", { item: `${tb.path}/views/schematic`, at: { x: 50.8, y: 50.8 } })).rejects.toThrow(/is a testbench/);
    const ctx = toolCtx(b);
    expect((await runTool("system_cells", {}, ctx)).text).not.toContain("board-a-tb-load");
    b.close();
  });
});

describe("an off-board part (Q0023, b6)", () => {
  it("is placed with Exclude from board, stays on the BOM marked off-board, and offers its board-side mate", async () => {
    const b = await connect(ben);
    await b.call("cell.create", { name: "solenoid driver" });
    await b.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: STACK } } });
    const r = await b.call("libraries.place", { library: "parts", cell: "ZHO-0420S", at: { x: 50.8, y: 50.8 } });
    expect(r.offBoard).toEqual({ plugsInto: "JST PH 2-pin header", mate: { library: "parts", cell: "B2B-PH-K-S" } });
    await b.call("libraries.place", { library: "parts", cell: "B2B-PH-K-S", at: { x: 76.2, y: 50.8 } });
    const project = (await b.call("state.get", {}))!.project;
    const placed = Object.values(project.sheets).flatMap((s) => s.symbols);
    expect(placed.find((s) => s.uuid === r.uuid)?.onBoard).toBe(false);
    expect(placed.filter((s) => s.uuid !== r.uuid).every((s) => s.onBoard)).toBe(true);
    const bom = bomRows(project);
    expect(bom).toHaveLength(2);
    expect(bom.find((x) => x.value === "ZHO-0420S")?.offBoard).toBe(true);
    expect(bom.find((x) => x.value === "B2B-PH-K-S")?.offBoard).toBeUndefined();
    // The library lists it as off-board.
    expect((await b.call("libraries.cells", { library: "parts", text: "ZHO" })).cells[0]?.offBoard).toBe(true);
    b.close();
  });

  it("the agent's place_library_part says what it plugs into and which mate to place", async () => {
    const a = await connect(agent);
    await a.call("cell.create", { name: "solenoid driver 2" });
    await a.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: STACK } } });
    const t = await runTool("place_library_part", { library: "parts", cell: "ZHO-0420S" }, toolCtx(a));
    expect(t.isError).toBeFalsy();
    expect(t.text).toMatch(/Off-board .*plugs into JST PH 2-pin header.*parts:B2B-PH-K-S/);
    a.close();
  });

  it("add_library_cell can make one: no footprint kept, plugsInto saved", async () => {
    const a = await connect(agent);
    const t = await runTool("add_library_cell", { library: "parts", name: "FAN-40", kind: "other", pins: [{ name: "+" }, { name: "-" }], footprint: "Connector_JST:JST_PH_B2B-PH-K_1x02_P2.00mm_Vertical", off_board: true, plugs_into: "JST PH 2-pin header", mate: "parts:B2B-PH-K-S" }, toolCtx(a));
    expect(t.isError).toBeFalsy();
    expect(t.text).toMatch(/off the board/);
    const { cell: c } = await a.call("libraries.cell", { library: "parts", cell: "FAN-40" });
    expect(c.board).toBe("off");
    expect(c.plugsInto).toEqual({ connector: "JST PH 2-pin header", mate: { library: "parts", cell: "B2B-PH-K-S" } });
    expect(c.views.footprint).toBeUndefined();
    a.close();
  });
});
