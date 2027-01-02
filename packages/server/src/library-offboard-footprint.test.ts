/**
 * An off-board part's footprint is never deleted (Zhinü D0515, batch 35 r1; amends D0514 and Qixi Q0023's off-board
 * point), proven on made-up parts in a throwaway knowledge base: a header footprint becomes its own bought-part cell (a
 * proposal the part's mate points at), a duplicate of the mate's goes to the Qixi trash (restorable), a part with PCB
 * pins is refused with the person's choice and nothing changes; and a dropped proposal goes to the trash too.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Actor, connectSession, LIBRARY_SCHEMA_VERSION } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { listTrash, restoreTrash } from "./trash.ts";

// The env as it was, put back (and the temp folders removed) after the file (batch 35 review E #6).
const ENV_KEYS = ["ZHINU_KB", "ZHINU_CONFIG_DIR", "ZHINU_CACHE_DIR", "ZHINU_AGENT_EDITS"] as const;
const envBefore = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
const CFG = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
const CACHE = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
initKb(WS, newKbFiles("off-board footprints"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = CFG;
process.env.ZHINU_CACHE_DIR = CACHE;
process.env.ZHINU_AGENT_EDITS = "direct";

const put = (rel: string, text: string) => {
  mkdirSync(dirname(join(WS, rel)), { recursive: true });
  writeFileSync(join(WS, rel), text);
};
put("libraries/parts/README.md", `---\nformat: zhinu-library\nschemaVersion: ${LIBRARY_SCHEMA_VERSION}\nid: library-parts\nkind: library\nname: parts\ntitle: Parts\n---\n# Parts\n`);

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "r1-agent", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
let url = "";
let close: () => void;
const connect = (actor: Actor) => connectSession(url, actor, WebSocket as never);
const toolCtx = (c: Awaited<ReturnType<typeof connect>>): ToolContext => ({ call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project });
const PH2 = "Connector_JST:JST_PH_B2B-PH-K_1x02_P2.00mm_Vertical";
const PH3 = "Connector_JST:JST_PH_B3B-PH-K_1x03_P2.00mm_Vertical";
const TO220 = "Package_TO_SOT_THT:TO-220-3_Vertical";
const fpFile = (cell: string) => join(WS, "libraries/parts", `${cell}.cell`, "views/layout/footprint.json");

beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
  // Made-up parts added the way a person would, wrongly on the board: a pump on a 3-pin PH lead (no mate yet), a
  // solenoid on a 2-pin PH lead with its header MU-HDR-2 (the same footprint), and a regulator module with PCB pins.
  const b = await connect(ben);
  await b.call("libraries.addPart", { library: "parts", name: "MU-PUMP", kind: "other", pins: [{ name: "+" }, { name: "-" }, { name: "TACH" }], footprint: PH3, package: "PH-3", sourcing: { mpn: "MU-PUMP" } });
  await b.call("libraries.addPart", { library: "parts", name: "MU-SOL", kind: "other", pins: [{ name: "A" }, { name: "B" }], footprint: PH2, package: "PH-2", sourcing: { mpn: "MU-SOL" } });
  await b.call("libraries.addPart", { library: "parts", name: "MU-HDR-2", kind: "connector", pins: [{ name: "1" }, { name: "2" }], footprint: PH2, package: "PH-2", sourcing: { mpn: "MU-HDR-2" } });
  await b.call("libraries.addPart", { library: "parts", name: "MU-REG", kind: "other", pins: [{ name: "IN" }, { name: "GND" }, { name: "OUT" }], footprint: TO220, package: "TO-220", sourcing: { mpn: "MU-REG" } });
  b.close();
});
afterAll(() => {
  close();
  for (const k of ENV_KEYS) {
    if (envBefore[k] === undefined) delete process.env[k];
    else process.env[k] = envBefore[k];
  }
  for (const d of [WS, CFG, CACHE]) rmSync(d, { recursive: true, force: true });
});

describe("an off-board part's footprint is never deleted (D0515)", () => {
  it("a header footprint becomes its own bought-part cell: a proposal, unverified, no MPN, the part's mate", async () => {
    const a = await connect(agent);
    const before = readFileSync(fpFile("MU-PUMP"), "utf8");
    const t = await runTool("edit_library_cell", { library: "parts", cell: "MU-PUMP", board: "off", plugs_into: "JST PH 3-pin housing" }, toolCtx(a));
    expect(t.isError, t.text).toBeFalsy();
    const name = "JST_PH_B3B-PH-K_1x03_P2.00mm_Vertical";
    expect(t.text).toMatch(new RegExp(`kept as its own cell parts:${name} \\(a proposal`));
    const part = (await a.call("libraries.cell", { library: "parts", cell: "MU-PUMP" })).cell;
    expect(part.board).toBe("off");
    expect(part.views.footprint).toBeUndefined();
    expect(part.plugsInto).toEqual({ connector: "JST PH 3-pin housing", mate: { library: "parts", cell: name } });
    expect(part.revisions.at(-1)?.note).toMatch(/kept as its own cell/);
    const mate = (await a.call("libraries.cell", { library: "parts", cell: name })).cell;
    expect(mate).toMatchObject({ kind: "connector", proposal: { status: "proposed", via: "off-board footprint (D0515)" } });
    expect(mate.provenance.verification.level).toBe("unverified");
    expect(mate.sourcing?.mpn).toBeFalsy();
    expect(mate.symbol.pins.map((p) => p.number)).toEqual(["1", "2", "3"]);
    expect(mate.views.footprint?.byPackage).toEqual({ "PH-3": { footprint: PH3 } });
    expect(mate.parameters["package"]).toBeTruthy();
    // The same footprint, now in the new cell's folder; nothing went to the trash.
    expect(JSON.parse(readFileSync(fpFile(name), "utf8")).byPackage).toEqual(JSON.parse(before).byPackage ?? { "PH-3": { footprint: PH3 } });
    expect(existsSync(fpFile("MU-PUMP"))).toBe(false);
    expect(listTrash(WS).filter((e) => e.paths.some((p) => p.includes("MU-PUMP")))).toEqual([]);
    // Shown as a proposal in the Library view; an agent can't keep it, a person can.
    const v = await a.call("libraries.view", { library: "parts", cell: name });
    expect(v.proposal).toBeTruthy();
    await expect(a.call("libraries.decide", { library: "parts", cell: name, keep: true })).rejects.toThrow(/Only a person/);
    a.close();
  });

  it("a duplicate of the mate's footprint goes to the Qixi trash, restorable", async () => {
    const a = await connect(agent);
    const before = readFileSync(fpFile("MU-SOL"), "utf8");
    const r = await a.call("libraries.editCell", { library: "parts", cell: "MU-SOL", board: "off", plugsInto: { connector: "JST PH 2-pin housing", mate: { library: "parts", cell: "MU-HDR-2" } } });
    expect(r.footprint).toMatchObject({ outcome: "duplicate" });
    expect(r.footprint!.note).toMatch(/same as the mate parts:MU-HDR-2's: the part's copy went to the Qixi trash/);
    expect(r.cell.revisions.at(-1)?.note).toMatch(/Qixi trash/);
    expect(r.cell.plugsInto?.mate).toEqual({ library: "parts", cell: "MU-HDR-2" });
    expect(existsSync(fpFile("MU-SOL"))).toBe(false);
    const entry = listTrash(WS).find((e) => e.paths.includes("libraries/parts/MU-SOL.cell/views/layout/footprint.json"))!;
    expect(entry).toBeTruthy();
    expect(entry.why).toMatch(/parts:MU-SOL went off the board/);
    expect(readFileSync(join(WS, "_kb/local/trash", entry.id, "files/libraries/parts/MU-SOL.cell/views/layout/footprint.json"), "utf8")).toBe(before);
    // No new cell was made for it.
    expect((await a.call("libraries.cells", { library: "parts" })).cells.map((c) => c.name)).not.toContain("JST_PH_B2B-PH-K_1x02_P2.00mm_Vertical");
    // Restore puts the file back where it was.
    restoreTrash(WS, entry.id, { who: { origin: "human", by: "Ben" }, at: "2026-12-13T00:00:00Z" });
    expect(readFileSync(fpFile("MU-SOL"), "utf8")).toBe(before);
    a.close();
  });

  it("a part with PCB pins is refused with the person's choice, and nothing changes", async () => {
    const a = await connect(agent);
    const before = (await a.call("libraries.cell", { library: "parts", cell: "MU-REG" })).cell;
    const file = readFileSync(fpFile("MU-REG"), "utf8");
    const t = await runTool("edit_library_cell", { library: "parts", cell: "MU-REG", board: "off" }, toolCtx(a));
    expect(t.text).toMatch(/doesn't look like a connector/);
    expect(t.text).toMatch(/keep it on the board/);
    expect(t.text).toMatch(/nothing was changed/);
    const after = (await a.call("libraries.cell", { library: "parts", cell: "MU-REG" })).cell;
    expect(after.revision).toBe(before.revision);
    expect(after.board).toBeUndefined();
    expect(readFileSync(fpFile("MU-REG"), "utf8")).toBe(file);
    // add_library_cell off_board with it: refused too, nothing saved.
    expect((await runTool("add_library_cell", { library: "parts", name: "MU-REG-2", pins: [{ name: "IN" }, { name: "OUT" }], footprint: TO220, off_board: true }, toolCtx(a))).text).toMatch(/doesn't look like a connector/);
    await expect(a.call("libraries.cell", { library: "parts", cell: "MU-REG-2" })).rejects.toThrow();
    // The person chose: the trash. It goes there, restorable; the part is off the board.
    const r = await a.call("libraries.editCell", { library: "parts", cell: "MU-REG", board: "off", offBoardFootprint: "trash" });
    expect(r.footprint).toMatchObject({ outcome: "trash" });
    expect(listTrash(WS).some((e) => e.paths.includes("libraries/parts/MU-REG.cell/views/layout/footprint.json"))).toBe(true);
    // An agent passed the choice: the answer and the revision note say so (batch 35 review E #5).
    expect(r.footprint!.note).toMatch(/chosen by the agent claude-opus-5-5 via anthropic \(r1-agent\), offBoardFootprint "trash", not by a person/);
    expect(r.cell.revisions.at(-1)?.note).toMatch(/chosen by the agent .*not by a person/);
    a.close();
  });

  it("add_library_cell off_board with \"trash\" and nothing on disk doesn't say it went to the trash; an agent's choice is said, a person's isn't (review E #5)", async () => {
    const a = await connect(agent);
    const trashBefore = listTrash(WS).length;
    const r = await a.call("libraries.addPart", { library: "parts", name: "MU-REG-3", pins: [{ name: "IN" }, { name: "OUT" }], footprint: TO220, board: "off", offBoardFootprint: "trash" });
    expect(r.footprint).toMatchObject({ outcome: "trash" });
    expect(r.footprint!.note).not.toMatch(/moved to the Qixi trash/);
    expect(r.footprint!.note).toMatch(/not kept, as asked \(nothing was saved yet, so nothing went to the Qixi trash\)/);
    expect(r.footprint!.note).toMatch(/chosen by the agent .*not by a person/);
    expect(r.cell.revisions.at(-1)?.note).toMatch(/chosen by the agent .*not by a person/);
    expect(listTrash(WS).length).toBe(trashBefore);
    // An agent's "cell" for a part with PCB pins: the proposal's check says who chose it.
    const c = await a.call("libraries.addPart", { library: "parts", name: "MU-REG-4", pins: [{ name: "IN" }, { name: "OUT" }], footprint: "Package_TO_SOT_THT:TO-92_Inline", board: "off", offBoardFootprint: "cell" });
    expect(c.footprint).toMatchObject({ outcome: "cell" });
    expect(c.footprint!.note).toMatch(/chosen by the agent .*"cell", not by a person/);
    const made = (await a.call("libraries.cell", { library: "parts", cell: c.footprint!.cell! })).cell;
    expect(made.proposal?.checks?.map((x) => x.message).join("\n")).toMatch(/because the agent .* said so/);
    a.close();
    const b = await connect(ben);
    const h = await b.call("libraries.addPart", { library: "parts", name: "MU-REG-5", pins: [{ name: "IN" }, { name: "OUT" }], footprint: TO220, board: "off", offBoardFootprint: "trash" });
    expect(h.footprint!.note).not.toMatch(/chosen by the agent/);
    b.close();
  });

  it("add_library_cell off_board: a header footprint becomes the mate's cell; the mate's own isn't kept twice", async () => {
    const a = await connect(agent);
    const t = await runTool("add_library_cell", { library: "parts", name: "MU-FAN", pins: [{ name: "+" }, { name: "-" }], footprint: "Connector_Molex:Molex_KK-254_AE-6410-02A_1x02_P2.54mm_Vertical", off_board: true, plugs_into: "KK 2-pin housing" }, toolCtx(a));
    expect(t.isError, t.text).toBeFalsy();
    expect(t.text).toMatch(/kept as its own cell parts:Molex_KK-254_AE-6410-02A_1x02_P2.54mm_Vertical/);
    const fan = (await a.call("libraries.cell", { library: "parts", cell: "MU-FAN" })).cell;
    expect(fan.views.footprint).toBeUndefined();
    expect(fan.plugsInto?.mate).toEqual({ library: "parts", cell: "Molex_KK-254_AE-6410-02A_1x02_P2.54mm_Vertical" });
    expect((await a.call("libraries.cell", { library: "parts", cell: "Molex_KK-254_AE-6410-02A_1x02_P2.54mm_Vertical" })).cell.proposal).toBeTruthy();
    // A second part with the same footprint: the cell made for it is its mate; nothing is made again.
    const r = await a.call("libraries.addPart", { library: "parts", name: "MU-FAN-B", pins: [{ name: "+" }, { name: "-" }], footprint: "Connector_Molex:Molex_KK-254_AE-6410-02A_1x02_P2.54mm_Vertical", board: "off" });
    expect(r.footprint).toMatchObject({ outcome: "duplicate" });
    expect(r.cell.plugsInto?.mate).toEqual({ library: "parts", cell: "Molex_KK-254_AE-6410-02A_1x02_P2.54mm_Vertical" });
    expect(existsSync(join(WS, "libraries/parts/Molex_KK-254_AE-6410-02A_1x02_P2.54mm_Vertical-2.cell"))).toBe(false);
    a.close();
  });

  it("a dropped proposal goes to the Qixi trash, not deleted", async () => {
    const b = await connect(ben);
    const name = "Molex_KK-254_AE-6410-02A_1x02_P2.54mm_Vertical";
    expect((await b.call("libraries.decide", { library: "parts", cell: name, keep: false })).dropped).toBe(true);
    expect(existsSync(join(WS, "libraries/parts", `${name}.cell`))).toBe(false);
    const entry = listTrash(WS).find((e) => e.paths.includes(`libraries/parts/${name}.cell`))!;
    expect(entry.why).toMatch(/dropped the proposed library cell/);
    expect(existsSync(join(WS, "_kb/local/trash", entry.id, "files/libraries/parts", `${name}.cell`, "views/layout/footprint.json"))).toBe(true);
    b.close();
  });
});
