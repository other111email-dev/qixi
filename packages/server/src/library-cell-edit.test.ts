/**
 * Library tools of batch 34 k3 (Zhinü D0514), proven on a made-up part in a throwaway knowledge base: a library cell
 * changed in place (`libraries.editCell`, `edit_library_cell`: board off, plugsInto, mate; everything else kept, never
 * built again), what the Library view shows read by an agent (`libraries.view`, `library_view`), a cell made inside a
 * library (`cell.create` `library`, `create_cell`), and `make_testbench` for a library part making its bench in
 * `libraries/testbenches/<kind>-<test>` (Qixi Q0045, was beside it, Q0023 b17): `tests:` set, never listed or placed,
 * listed under the part's Benches, opens.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Actor, connectSession, LIBRARY_SCHEMA_VERSION } from "@zhinu/core";
import { newKbFiles, readCellReadme } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
initKb(WS, newKbFiles("library cell tools"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_AGENT_EDITS = "direct";

const put = (rel: string, text: string) => {
  mkdirSync(dirname(join(WS, rel)), { recursive: true });
  writeFileSync(join(WS, rel), text);
};
put("libraries/parts/README.md", `---\nformat: zhinu-library\nschemaVersion: ${LIBRARY_SCHEMA_VERSION}\nid: library-parts\nkind: library\nname: parts\ntitle: Parts\n---\n# Parts\n`);

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "k3-agent", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
let url = "";
let close: () => void;
const connect = (actor: Actor) => connectSession(url, actor, WebSocket as never);
const toolCtx = (c: Awaited<ReturnType<typeof connect>>): ToolContext => ({ call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project });
const PH = "Connector_JST:JST_PH_B2B-PH-K_1x02_P2.00mm_Vertical";

beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
  // A made-up solenoid, added the way a person would (wrongly on the board: its PH header as its footprint, as the
  // pilot's ZHO-0420S was), with keywords, sourcing and a datasheet that an edit must keep; and its board-side mate.
  const b = await connect(ben);
  await b.call("libraries.addPart", { library: "parts", name: "MU-SOL-12", kind: "other", pins: [{ name: "A" }, { name: "B" }], footprint: PH, package: "PH-2", keywords: ["solenoid", "made-up"], description: "a made-up 12 V push solenoid", datasheet: "https://example.invalid/mu-sol-12.pdf", sourcing: { manufacturer: "Made Up Co", mpn: "MU-SOL-12" } });
  await b.call("libraries.addPart", { library: "parts", name: "MU-HDR-2", kind: "connector", pins: [{ name: "1" }, { name: "2" }], footprint: PH, sourcing: { mpn: "MU-HDR-2" } });
  b.close();
});
afterAll(() => close());

describe("categories are tags (Q0580)", () => {
  it("a cell with several is listed and searched under each, keeps its kind and the rest, and reads back from its README", async () => {
    const a = await connect(agent), before = (await a.call("libraries.cell", { library: "parts", cell: "MU-HDR-2" })).cell;
    await expect(a.call("libraries.editCell", { library: "parts", cell: "MU-HDR-2", categories: ["op-amps"] })).rejects.toThrow(/No category op-amps/);
    expect(await runTool("edit_library_cell", { library: "parts", cell: "MU-HDR-2", categories: ["opamp", "sensor"] }, toolCtx(a))).toMatchObject({ text: expect.stringMatching(/categories opamp, sensor/) });
    const { categories, revision, revisions: _r, provenance: _p, ...rest } = (await a.call("libraries.cell", { library: "parts", cell: "MU-HDR-2" })).cell;
    const { revision: was, revisions: _r0, provenance: _p0, ...old } = before;
    expect([categories, revision, rest]).toEqual([["opamp", "sensor"], was + 1, old]);
    expect(readFileSync(join(WS, "libraries/parts/MU-HDR-2/README.md"), "utf8")).toMatch(/categories:/);
    const names = async (q: { category?: string; text?: string; kind?: "connector" | "opamp" }) => (await a.call("libraries.cells", { library: "parts", ...q })).cells.map((c) => c.name);
    expect((await a.call("libraries.cells", { library: "parts", category: "ic" })).cells[0]).toMatchObject({ kind: "connector", categories: ["connector", "opamp", "ic", "sensor"] });
    for (const category of ["connector", "opamp", "ic", "sensor"]) expect(await names({ category })).toContain("MU-HDR-2");
    expect(await names({ text: "op amp" })).toEqual(["MU-HDR-2"]);
    expect(await names({ kind: "opamp" })).toEqual([]);
    await a.call("libraries.editCell", { library: "parts", cell: "MU-HDR-2", categories: [] });
    expect((await a.call("libraries.cells", { library: "parts", text: "MU-HDR-2" })).cells[0]!.categories).toEqual(["connector"]);
    a.close();
  });
});

describe("a library cell changed in place (libraries.editCell, edit_library_cell)", () => {
  it("check: says what would change and saves nothing", async () => {
    const a = await connect(agent);
    const r = await a.call("libraries.editCell", { library: "parts", cell: "MU-SOL-12", board: "off", check: true });
    expect(r.saved).toBe(false);
    // No mate given: the PH footprint would become its own cell, the part's mate (D0515); check makes nothing.
    expect(r.changed).toEqual(["board off", "mate parts:JST_PH_B2B-PH-K_1x02_P2.00mm_Vertical"]);
    expect(r.footprint).toMatchObject({ outcome: "cell", cell: "JST_PH_B2B-PH-K_1x02_P2.00mm_Vertical" });
    expect(r.removed[0]).toMatch(/footprint \(PH-2 → Connector_JST:JST_PH/);
    await expect(a.call("libraries.cell", { library: "parts", cell: "JST_PH_B2B-PH-K_1x02_P2.00mm_Vertical" })).rejects.toThrow();
    const { cell } = await a.call("libraries.cell", { library: "parts", cell: "MU-SOL-12" });
    expect(cell.board).toBeUndefined();
    expect(cell.views.footprint).toBeTruthy();
    a.close();
  });

  it("refuses what it can't do: a mate that isn't a cell, plugsInto on a part on the board, a built-in library, nothing to change", async () => {
    const a = await connect(agent);
    const ctx = toolCtx(a);
    expect((await runTool("edit_library_cell", { library: "parts", cell: "MU-SOL-12", board: "off", plugs_into: "JST PH", mate: "parts:NOPE" }, ctx)).text).toMatch(/isn't a cell/);
    expect((await runTool("edit_library_cell", { library: "parts", cell: "MU-SOL-12", plugs_into: "JST PH" }, ctx)).text).toMatch(/on the board/);
    expect((await runTool("edit_library_cell", { library: "generic", cell: "R", board: "off" }, ctx)).text).toMatch(/built in/);
    expect((await runTool("edit_library_cell", { library: "parts", cell: "MU-SOL-12" }, ctx)).text).toMatch(/Say what to change/);
    expect((await runTool("edit_library_cell", { library: "parts", cell: "MU-SOL-12", board: "off", mate: "parts:MU-SOL-12" }, ctx)).text).toMatch(/own board-side mate/);
    const { cell } = await a.call("libraries.cell", { library: "parts", cell: "MU-SOL-12" });
    expect(cell.board).toBeUndefined();
    a.close();
  });

  it("an agent marks it off-board with what it plugs into and its mate: only those change, the rest kept", async () => {
    const a = await connect(agent);
    const before = (await a.call("libraries.cell", { library: "parts", cell: "MU-SOL-12" })).cell;
    const t = await runTool("edit_library_cell", { library: "parts", cell: "MU-SOL-12", board: "off", plugs_into: "JST PH 2-pin housing", mate: "parts:MU-HDR-2", why: "it's a solenoid on leads" }, toolCtx(a));
    expect(t.isError).toBeFalsy();
    expect(t.text).toMatch(/Changed parts:MU-SOL-12 in place \(revision 2\)/);
    expect(t.text).toMatch(/removed footprint/);
    expect(t.text).toMatch(/unverified/);
    const { cell } = await a.call("libraries.cell", { library: "parts", cell: "MU-SOL-12" });
    expect(cell.board).toBe("off");
    expect(cell.plugsInto).toEqual({ connector: "JST PH 2-pin housing", mate: { library: "parts", cell: "MU-HDR-2" } });
    expect(cell.views.footprint).toBeUndefined();
    expect(cell.parameters["package"]).toBeUndefined();
    // Kept: who it is, its symbol, words, sourcing, datasheet.
    expect(cell.id).toBe(before.id);
    expect(cell.symbol).toEqual(before.symbol);
    expect(cell.keywords).toEqual(before.keywords);
    expect(cell.keywords).toContain("solenoid");
    expect(cell.description).toBe("a made-up 12 V push solenoid");
    expect(cell.sourcing).toEqual(before.sourcing);
    expect(cell.datasheet).toBe(before.datasheet);
    expect(cell.revision).toBe(2);
    expect(cell.revisions.at(-1)?.note).toMatch(/it's a solenoid on leads · edited in place: board off; plugs into JST PH 2-pin housing \(mate parts:MU-HDR-2\); removed footprint \(PH-2 → Connector_JST/);
    expect(cell.provenance.verification.level).toBe("unverified");
    // The same again: nothing changes, no new revision.
    expect((await runTool("edit_library_cell", { library: "parts", cell: "MU-SOL-12", board: "off", plugs_into: "JST PH 2-pin housing", mate: "parts:MU-HDR-2" }, toolCtx(a))).text).toMatch(/nothing changed/);
    expect((await a.call("libraries.cell", { library: "parts", cell: "MU-SOL-12" })).cell.revision).toBe(2);
    // The README on disk says it (Q0023's front matter).
    const readme = readFileSync(join(WS, "libraries/parts/MU-SOL-12/README.md"), "utf8");
    expect(readme).toMatch(/board: "?off"?/);
    expect(existsSync(join(WS, "libraries/parts/MU-SOL-12/views/layout/footprint.json"))).toBe(false);
    // The same footprint as its mate MU-HDR-2's: the part's copy is in the Qixi trash, not deleted (D0515).
    expect(t.text).toMatch(/same as the mate parts:MU-HDR-2's: the part's copy went to the Qixi trash/);
    expect(existsSync(join(WS, "_kb/local/trash"))).toBe(true);
    a.close();
  });

  it("the Library view, read by an agent, says off-board under Footprint (libraries.view, library_view)", async () => {
    const a = await connect(agent);
    const v = await a.call("libraries.view", { library: "parts", cell: "MU-SOL-12" });
    expect(v.listed).toBe(true);
    expect(v.offBoard).toEqual({ plugsInto: "JST PH 2-pin housing", mate: { library: "parts", cell: "MU-HDR-2" } });
    const fp = v.views.find((r) => r.id === "footprint")!;
    expect(fp.has).toBe(true);
    expect(fp.shows).toMatch(/^Off-board: plugs into JST PH 2-pin housing; Open MU-HDR-2/);
    expect(v.views.find((r) => r.id === "sourcing")!.shows).toMatch(/MPN MU-SOL-12/);
    expect(v.views.map((r) => r.label)).toEqual(["Symbol", "Footprint", "Model", "Datasheet", "Sourcing", "3D model", "Benches", "Knowledge"]);
    const t = await runTool("library_view", { library: "parts", cell: "MU-HDR-2" }, toolCtx(a));
    expect(t.text).toMatch(/✓ Footprint: PH-2 → Connector_JST|✓ Footprint: .*JST_PH/);
    expect(t.text).toMatch(/✓ 3D model: From the footprint/);
    expect(t.text).toMatch(/✓ Benches: No benches yet/);
    a.close();
  });

  it("back on the board: board on, plugsInto removed (the footprint isn't made up again)", async () => {
    const a = await connect(agent);
    await a.call("libraries.addPart", { library: "parts", name: "MU-FAN", kind: "other", pins: [{ name: "+" }, { name: "-" }] });
    await a.call("libraries.editCell", { library: "parts", cell: "MU-FAN", board: "off", plugsInto: { connector: "2-pin fan plug" } });
    const r = await a.call("libraries.editCell", { library: "parts", cell: "MU-FAN", board: "on", plugsInto: null });
    expect(r.changed).toEqual(["board on", "plugsInto removed"]);
    expect(r.cell.board).toBeUndefined();
    expect(r.cell.plugsInto).toBeUndefined();
    a.close();
  });
});

describe("library benches in libraries/testbenches/ (make_testbench, Qixi Q0045) and cells in a library (cell.create library)", () => {
  it("make_testbench for the made-up part makes libraries/testbenches/<kind>-<test>, tests: set, never listed or placed", async () => {
    const a = await connect(agent);
    const id = (await a.call("libraries.cell", { library: "parts", cell: "MU-SOL-12" })).cell.id!;
    const t = await runTool("make_testbench", { dut: id, test: "Pull in" }, toolCtx(a));
    expect(t.isError, t.text).toBeFalsy();
    expect(t.text).toMatch(/libraries\/testbenches\/solenoid-pull-in/);
    expect(t.text).toMatch(/place_library_part \(library parts, cell MU-SOL-12\)/);
    const dir = join(WS, "libraries/testbenches/solenoid-pull-in");
    const meta = readCellReadme(readFileSync(join(dir, "README.md"), "utf8"))!.meta as Record<string, unknown>;
    expect(meta["tests"]).toEqual([id]);
    expect(meta["testbench_for"]).toBeUndefined();
    expect(readFileSync(join(WS, "libraries/testbenches/README.md"), "utf8")).toMatch(/Nothing here is placeable/);
    expect(existsSync(join(WS, "libraries/parts/MU-SOL-12-tb-pull-in"))).toBe(false);
    expect(existsSync(join(dir, "views/simulation/setup.json")) || existsSync(join(dir, "views/simulation"))).toBe(true);
    // The part itself wasn't touched (its revision, its folder).
    expect((await a.call("libraries.cell", { library: "parts", cell: "MU-SOL-12" })).cell.revision).toBe(2);
    // Never a part: not in any library's cell list (testbenches/ isn't a library); listed under the part's Benches.
    expect((await a.call("libraries.cells", { library: "parts" })).cells.map((c) => c.name)).not.toContain("solenoid-pull-in");
    expect((await a.call("libraries.list", {})).libraries.map((l) => l.name)).not.toContain("testbenches");
    const v = await a.call("libraries.view", { library: "parts", cell: "MU-SOL-12" });
    expect(v.benches).toEqual([{ id: meta["id"], path: "libraries/testbenches/solenoid-pull-in", test: "solenoid-pull-in", how: "tests", runs: 0 }]);
    expect(v.views.find((r) => r.id === "benches")!.shows).toBe("solenoid-pull-in (libraries/testbenches/solenoid-pull-in; names it in tests:; no runs with this part yet)");
    expect((await a.call("sim.testbench.list", { cell: id })).testbenches.map((b) => b.path)).toEqual(["libraries/testbenches/solenoid-pull-in"]);
    // The same test again: refused, nothing renamed behind the agent's back.
    expect((await runTool("make_testbench", { dut: id, test: "pull-in" }, toolCtx(a))).text).toMatch(/already exists/);
    // A library bench names only library parts in tests: (a library never points into projects).
    await a.call("cell.create", { name: "proj amp", project: "pilot", open: false });
    expect((await runTool("make_testbench", { dut: id, test: "x", tests: ["proj-amp"] }, toolCtx(a))).text).toMatch(/only library parts/);
    // testbenches is reserved: no library of that name, no plain cell made in it.
    await expect(a.call("libraries.create", { name: "testbenches" })).rejects.toThrow(/reserved/);
    await expect(a.call("cell.create", { name: "x", library: "testbenches" })).rejects.toThrow(/reserved for testbenches/);
    a.close();
  });

  it("the bench opens like any cell (its schematic in the library folder) and can place its part", async () => {
    const b = await connect(ben);
    const r = await b.call("cell.open", { id: "my/solenoid-pull-in" });
    expect(r.designId).toBe("solenoid-pull-in"); // opened by its old name (Q0084)
    await b.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: "parts", policy: "prefer" }] } } });
    const placed = await b.call("libraries.place", { library: "parts", cell: "MU-SOL-12", at: { x: 50, y: 50 } });
    expect(placed.offBoard?.plugsInto).toBe("JST PH 2-pin housing");
    // Saved where it lives: the bench's schematic view, in the library.
    await new Promise((res) => setTimeout(res, 50));
    expect(existsSync(join(WS, "libraries/testbenches/solenoid-pull-in/views/schematic"))).toBe(true);
    expect(existsSync(join(WS, "projects/solenoid-pull-in"))).toBe(false);
    b.close();
  });

  it("create_cell with a library makes the cell inside it; a library that isn't there or a path is refused", async () => {
    const a = await connect(agent);
    const t = await runTool("create_cell", { name: "Coil driver", library: "parts" }, toolCtx(a));
    expect(t.isError, t.text).toBeFalsy();
    expect(t.text).toMatch(/in library parts/);
    expect(existsSync(join(WS, "libraries/parts/coil-driver/views/schematic"))).toBe(true);
    expect((await a.call("state.get", {}))?.designId).toBe("coil-driver");
    expect((await a.call("cell.open", { id: "my/coil-driver" })).designId).toBe("coil-driver"); // its old name
    for (const library of ["nope", "../projects", "..", "_kb"]) {
      await expect(a.call("cell.create", { name: "x", library })).rejects.toThrow(/No library|can't be/);
    }
    await expect(a.call("cell.create", { name: "x", library: "parts", project: "p" })).rejects.toThrow(/not both/);
    expect(existsSync(join(WS, "projects/x"))).toBe(false);
    // Not a part: a designed cell in a library isn't in the cell list (no partKind).
    expect((await a.call("libraries.cells", { library: "parts" })).cells.map((c) => c.name)).not.toContain("coil-driver");
    a.close();
  });

  it("move_cell moves a project bench into libraries/testbenches/: renamed, tests: set; never into a library of parts (Q0045)", async () => {
    const a = await connect(agent);
    const ctx = toolCtx(a);
    await a.call("cell.create", { name: "hdr bench", project: "pilot" });
    await a.call("cell.create", { name: "other", project: "pilot" }); // the bench isn't open now
    const hdr = (await a.call("libraries.cell", { library: "parts", cell: "MU-HDR-2" })).cell.id!;
    // Refused: no such library, a path as folder, a part that isn't a cell, both or neither of project / library, beside the part.
    expect((await runTool("move_cell", { cell: "hdr-bench", library: "nope" }, ctx)).text).toMatch(/No library/);
    expect((await runTool("move_cell", { cell: "hdr-bench", library: "testbenches", folder: "../x", testbench_for: hdr }, ctx)).text).toMatch(/can't be a cell folder/);
    expect((await runTool("move_cell", { cell: "hdr-bench", library: "testbenches", testbench_for: "nope" }, ctx)).text).toMatch(/No cell "nope"/);
    expect((await runTool("move_cell", { cell: "hdr-bench" }, ctx)).text).toMatch(/project or library/);
    expect((await runTool("move_cell", { cell: "hdr-bench", library: "parts", folder: "MU-HDR-2-tb-mate-fit", testbench_for: hdr }, ctx)).text).toMatch(/not beside its part/);
    expect((await runTool("move_cell", { cell: "hdr-bench", library: "testbenches" }, ctx)).text).toMatch(/isn't a testbench/);
    expect(existsSync(join(WS, "projects/pilot/hdr-bench"))).toBe(true);
    const t = await runTool("move_cell", { cell: "hdr-bench", library: "testbenches", folder: "header-mate-fit", testbench_for: hdr }, ctx);
    expect(t.isError, t.text).toBeFalsy();
    expect(t.text).toMatch(/projects\/pilot\/hdr-bench → libraries\/testbenches\/header-mate-fit/);
    const meta = readCellReadme(readFileSync(join(WS, "libraries/testbenches/header-mate-fit/README.md"), "utf8"))!.meta as Record<string, unknown>;
    expect(meta["tests"]).toEqual([hdr]);
    expect(meta["formerPaths"]).toEqual(["projects/pilot/hdr-bench"]);
    expect(existsSync(join(WS, "projects/pilot/hdr-bench"))).toBe(false);
    expect((await a.call("libraries.view", { library: "parts", cell: "MU-HDR-2" })).benches.map((b) => b.test)).toEqual(["header-mate-fit"]);
    // Its id stays (Q0084); its new folder's name and the names it had before still open it.
    for (const id of ["hdr-bench", "my/header-mate-fit", "my/hdr-bench"]) expect((await a.call("cell.open", { id })).designId).toBe("hdr-bench");
    expect((await a.call("sim.testbench.list", { cell: "projects/pilot/hdr-bench" })).bench?.tests).toEqual([hdr]);
    // The open cell isn't renamed under its window.
    await a.call("cell.create", { name: "open one", project: "pilot" });
    expect((await runTool("move_cell", { cell: "open-one", library: "parts", folder: "renamed" }, ctx)).text).toMatch(/is open/);
    a.close();
  });
});
