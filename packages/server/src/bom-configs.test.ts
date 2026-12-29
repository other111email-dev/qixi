/**
 * BOM & configs (Qixi Q0022, batch 32 g10) through the command API: the workstation's config tree as the mockup draws
 * it (As drawn; WS-A with WS-B, WS-0 and low-cost under it; post-layout), low-cost's changes from WS-A, its screws'
 * own configs, Export BOM…'s CSV (the same as today's BOM for WS-A; refused for post-layout), the Uses column, the
 * config tools' old names, and Also run: two configs of board-1 run as one group, each run keeping its config (ngspice).
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, applyRow, AS_DRAWN, bomCsv, bomCsvOf, changesFrom, configChecks, configParts, configTree, connectSession, lineRefs, type Methods, resolveToolName } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { buildCardsKb, buildConfigsDemo } from "./cards-fixture.ts";
import { findNgspice } from "./sim/ngspice.ts";

const tmp = [mkdtempSync(join(tmpdir(), "zhinu-bomcfg-")), mkdtempSync(join(tmpdir(), "zhinu-cfg-")), mkdtempSync(join(tmpdir(), "zhinu-cache-"))];
process.env.ZHINU_KB = tmp[0];
process.env.ZHINU_CONFIG_DIR = tmp[1];
process.env.ZHINU_CACHE_DIR = tmp[2];
process.env.ZHINU_FEATURES = "units,system,fab";
const ngspice = await findNgspice(true);
const ben: Actor = { kind: "human", id: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => {
  close();
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});

it("a test design or KiCad demo that is open has no configs, which is an answer; with nothing open it says so (batch 46)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await expect(s.call("cell.table", {})).rejects.toThrow(/No cell is open/);
  await s.call("cell.open", { id: "fixture/rc_filter" });
  expect(await s.call("cell.table", {})).toEqual({ cell: "fixture/rc_filter", dir: "", table: null, findings: [] });
  // Writing one still needs a cell of the knowledge base.
  await expect(s.call("cell.setRow", { row: { row: "A" } })).rejects.toThrow(/No cell is open/);
  s.close();
});

it("the workstation's BOM & configs: the tree, Changes from WS-A, the screws' configs, Export BOM…, Uses", { timeout: 180_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const call = <M extends keyof Methods>(m: M, p: Methods[M]["params"]) => s.call(m, p);
  await buildCardsKb(call);
  await buildConfigsDemo(call);
  const info = await s.call("cell.table", {});
  expect(info.cell).toBe("workstation");
  expect(info.findings.filter((f) => f.level === "error")).toEqual([]);
  const t = info.table!;
  // The mockup's tree: As drawn at the root, WS-B and low-cost under WS-A, post-layout on its own.
  expect(configTree(t).map((r) => `${"  ".repeat(r.depth)}${r.name}${r.kind === "simulation" ? " (Simulation only)" : ""}`)).toEqual([
    AS_DRAWN, "  WS-A", "    WS-B", "    WS-0", "    low-cost", "  post-layout (Simulation only)",
  ]);
  // Its note is in the config view's knowledge.
  expect(info.notes?.find((n) => n.config === "low-cost")?.text).toMatch(/brass screws/);

  const p = (await s.call("state.get", {}))!.project;
  const wsA = configParts(p, t, "WS-A");
  const low = configParts(p, t, "low-cost");
  const ch = changesFrom(wsA, low);
  expect(ch.map((l) => `${lineRefs(l)}: ${l.change!.join("; ")}`)).toEqual(["A1: config as drawn → low-cost", "H1–H4: config as drawn → brass"]);
  // WS-B changes the slot's card from WS-A.
  expect(changesFrom(wsA, configParts(p, t, "WS-B")).map((l) => `${lineRefs(l)}: ${l.change!.join("; ")}`)).toEqual(["A2: card-a → card-b"]);

  // The screw's own configs: what the part card's Replace chips offer.
  const screw = await s.call("cell.table", { cell: "screw-m3x8" });
  expect(screw.table!.rows.map((r) => r.row)).toEqual(["stainless", "brass", "nylon"]);

  // Export BOM… CSV: today's BOM for WS-A (unfitted parts out, its values), and refused for post-layout.
  expect(bomCsvOf(p, t, "WS-A")).toBe(bomCsv(applyRow(p, t, "WS-A").project, { excludeDnp: true }));
  expect(bomCsvOf(p, t, "WS-A")).toMatch(/"H1-H4","M3x8","MountingHole:MountingHole_3.2mm_M3","4",""/);
  expect(() => bomCsvOf(p, t, "post-layout")).toThrow(/Simulation only/);
  // The screws' own config is in the file, and a KiCad export says what to check like every other list; WS-A has nothing.
  expect(bomCsvOf(p, t, "low-cost")).toContain('"H1-H4","M3x8 · brass"');
  const kicad = await s.call("cell.export", { row: "low-cost" });
  expect(kicad.checks).toEqual(configChecks(p, t, "low-cost"));
  expect(kicad.checks!.join("\n")).toContain("A1,H1-H4: another part than drawn, and no part number");
  expect((await s.call("cell.export", { row: "WS-A" })).checks).toBeUndefined();
  // A JLC package for a Simulation only config is refused.
  await expect(s.call("fab.jlc", { row: "post-layout" })).rejects.toThrow(/Simulation only/);
  // So is a KiCad export of it (review of g10).
  await expect(s.call("cell.export", { row: "post-layout" })).rejects.toThrow(/Simulation only/);

  // The Uses column (no model entries here: nothing listed, no error).
  const uses = await s.call("cell.configUses", { config: "post-layout" });
  expect(uses).toMatchObject({ config: "post-layout", uses: [] });

  // The config tools' old names answer for one version.
  expect(resolveToolName("cell_table")).toEqual({ name: "cell_configs", old: "cell_table" });
  expect(resolveToolName("set_cell_row")).toEqual({ name: "set_config", old: "set_cell_row" });
  s.close();
});

it.skipIf(!ngspice.available)("Also run: board-1's full and low-cost as one group, each run keeping its config", { timeout: 180_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.open", { id: "my/board-1" });
  await s.call("dispatch", { commands: { type: "sim.file.write", args: { name: "op", text: "Board 1\n.include ../schematic/derived/circuit.cir\n.op\n.end\n" } } });
  await s.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "op" } }, { op: "config.set", config: "full" }] });
  const a = await s.call("sim.setup.run", { why: "g10: also run", group: "g10-group", wait: true });
  // board-1's circuit.cir (the schematic view's derived/): the setup's config's circuit, and still that after Also run (review of g10).
  const circuitFile = (readdirSync(tmp[0]!, { recursive: true }) as string[]).map((f) => join(tmp[0]!, f)).find((f) => f.endsWith("circuit.cir") && f.includes("board-1"))!;
  const before = readFileSync(circuitFile, "utf8");
  const b = await s.call("sim.setup.run", { why: "g10: also run low-cost", config: "low-cost", group: "g10-group", wait: true });
  expect(readFileSync(circuitFile, "utf8")).toBe(before);
  const runs = (await s.call("sim.runs.list", {})).runs.filter((r) => r.record.group === "g10-group");
  expect(runs.map((r) => r.record.config).sort()).toEqual(["full", "low-cost"]);
  const ra = await s.call("sim.runs.get", { dir: a.dir });
  const rb = await s.call("sim.runs.get", { dir: b.dir });
  expect(ra.summary.record.state).toBe("done");
  expect(rb.summary.record.state).toBe("done");
  // low-cost leaves R7 out: its run's model list says so; full's has R7.
  const refs = (r: typeof ra) => (r.summary.record.partModels ?? []).map((u) => `${u.ref}:${u.source}`);
  expect(refs(ra).some((x) => x.startsWith("R7:") && !/left|out/.test(x))).toBe(true);
  expect(refs(rb).filter((x) => x.startsWith("R7:")).every((x) => /left|out|unfitted|dnp/i.test(x))).toBe(true);
  // The setup still runs its own config.
  expect((await s.call("sim.setup.get", {})).setup.config).toBe("full");
  await s.call("sim.setup.edit", { ops: [{ op: "config.set", config: null }] });
  s.close();
});
