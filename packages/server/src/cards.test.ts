/**
 * Projects are homes, products are cells (Qixi Q0007, batch 27 e10), through the command API: the cards / workstation /
 * server-line knowledge base; the workstation's BOM per row, card-a linked from two projects, a WS-A unit with an
 * installed card-a unit, moving card-a to another project; board-1's rows "full" and "low-cost" give two BOMs, two
 * netlists, and a KiCad export with R7 DNP.
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, applyRow, bomRows, connectSession, type Methods } from "@zhinu/core";
import { cellNameOf } from "@zhinu/kb";
import { cellIndex, findCellByRef } from "@zhinu/kb-host";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { buildCardsKb, CARDS_CELLS, schematicOf } from "./cards-fixture.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-cards-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "units,system"; // the add-ons under test (D0127): rows themselves are core
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("cards, board-1, workstation, server-line: rows, links by id, units, moving a cell", { timeout: 120_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const call = <M extends keyof Methods>(m: M, p: Methods[M]["params"]) => s.call(m, p);
  await buildCardsKb(call);
  const kb = process.env.ZHINU_KB!;
  expect(cellIndex(kb).map((c) => `${c.id}@${c.dir}`)).toEqual(expect.arrayContaining([`card-a@${CARDS_CELLS.cardA}`, `card-b@${CARDS_CELLS.cardB}`, `board-1@${CARDS_CELLS.board1}`, `workstation@${CARDS_CELLS.workstation}`, `server@${CARDS_CELLS.server}`]));

  // Blocks link their cell by id: card-a from two projects.
  // The cell's schematic (v25, D0482: one schematic.jsonl; a v24 fixture's sheets/<cell>.json before it's saved).
  const sheetText = (cell: string) => {
    const v25 = join(kb, schematicOf(cell), "schematic.jsonl");
    return existsSync(v25) ? readFileSync(v25, "utf8") : readFileSync(join(kb, schematicOf(cell), "sheets", `${cellNameOf(cell)}.json`), "utf8");
  };
  expect(sheetText(CARDS_CELLS.workstation)).toMatch(/"Zhinu_Item": ?"card-a"/);
  expect(sheetText(CARDS_CELLS.server)).toMatch(/"Zhinu_Item": ?"card-a"/);

  // The table: options and rows; the workstation's BOM and system netlist per row.
  const t = await s.call("cell.table", {});
  expect(t.cell).toBe("workstation");
  expect(t.table?.rows.map((r) => r.row)).toEqual(["WS-A", "WS-B", "WS-0"]);
  expect(t.findings).toEqual([]);
  // Written to the config view (Qixi Q0021): the slot is a part whose replacement is limited to a list.
  expect(readFileSync(join(kb, CARDS_CELLS.workstation, "views/config/config.jsonl"), "utf8").split("\n")[0]).toContain('"limits":{"A2"');
  const sysA = await s.call("system.netlist", { row: "WS-A" });
  const sysB = await s.call("system.netlist", { row: "WS-B" });
  const sys0 = await s.call("system.netlist", { row: "WS-0" });
  const names = (r: typeof sysA) => r.netlist.instances.map((i) => i.name).sort();
  expect(names(sysA)).toEqual(["board-1", "card-a", "workstation"]);
  expect(names(sysB)).toEqual(["board-1", "card-b", "workstation"]);
  expect(names(sys0)).toEqual(["board-1", "workstation"]);
  expect(sysA.row).toBe("WS-A");
  expect((await s.call("system.netlist", {})).row).toBe("WS-A"); // the first row is the default

  // A WS-A unit with an installed card-a unit; a WS-B unit's slot takes card-b, not card-a.
  await expect(s.call("units.create", { type: "assembly", serial: "WS-0001" })).rejects.toThrow(/has a table: say which row/);
  await s.call("units.create", { type: "assembly", serial: "WS-0001", row: "WS-A" });
  await s.call("units.create", { type: "assembly", serial: "WS-0002", row: "WS-B" });
  await s.call("units.create", { type: "board", serial: "CA-0001", item: schematicOf(CARDS_CELLS.cardA) });
  await s.call("units.install", { parent: "WS-0001", slot: "A2", child: "CA-0001" });
  await expect(s.call("units.install", { parent: "WS-0002", slot: "A2", child: "CA-0001", move: true })).rejects.toThrow(/takes .*card-b/);
  // WS-0 leaves the slot empty: nothing goes in it.
  await s.call("units.create", { type: "assembly", serial: "WS-0003", row: "WS-0" });
  await expect(s.call("units.install", { parent: "WS-0003", slot: "A2", child: "CA-0001", move: true })).rejects.toThrow(/row WS-0, which leaves slot A2 \(slot\) empty/);
  const wsUnit = await s.call("units.get", { serial: "WS-0001" });
  expect(wsUnit.record.row).toBe("WS-A");
  expect(wsUnit.slots.map((x) => `${x.slot}=${x.name}${x.occupant ? `:${x.occupant}` : ""}`)).toEqual(["A1=board-1", "A2=card-a:CA-0001"]);
  expect(readFileSync(join(kb, CARDS_CELLS.workstation, "production/units/WS-0001/record.md"), "utf8")).toMatch(/row: WS-A/);

  // Move card-a to another project: links by id keep working, its unit goes with it.
  const moved = await s.call("cell.move", { cell: "card-a", project: "spares" });
  expect(moved.to).toBe("projects/spares/card-a.cell");
  expect(findCellByRef(kb, "card-a")?.dir).toBe("projects/spares/card-a.cell");
  expect(existsSync(join(kb, "projects/spares/card-a.cell/production/units/CA-0001/record.md"))).toBe(true);
  expect(names(await s.call("system.netlist", { row: "WS-A" }))).toEqual(["board-1", "card-a", "workstation"]);
  expect((await s.call("units.get", { serial: "WS-0001" })).slots.find((x) => x.slot === "A2")).toMatchObject({ name: "card-a", occupant: "CA-0001" });

  // board-1: "full" and "low-cost" give two BOMs and two netlists; the KiCad export marks R7 DNP for "low-cost".
  await s.call("cell.open", { id: "my/board-1" });
  const b = await s.call("cell.table", {});
  expect(b.table?.rows.map((r) => r.row)).toEqual(["full", "low-cost"]);
  const state = await s.call("state.get", {});
  const bom = (row: string) => bomRows(applyRow(state!.project, b.table!, row).project, { excludeDnp: true }).map((r) => `${r.refs.join(",")}=${r.value}`);
  expect(bom("full")).toEqual(expect.arrayContaining(["R6,R7=10k", "C3=10uF"]));
  expect(bom("low-cost")).toEqual(expect.arrayContaining(["R6=10k", "C3=22uF"]));
  expect(bom("low-cost").join(" ")).not.toMatch(/R7/);
  const full = await s.call("cell.exportNetlist", { format: "orcadpcb2", row: "full" });
  const low = await s.call("cell.exportNetlist", { format: "orcadpcb2", row: "low-cost" });
  // PCB netlists keep an unfitted part (as KiCad 9 does), so designators stay the same across rows; the
  // simulation of the row leaves it out.
  expect(full.text).toMatch(/R7/);
  expect(low.text).toMatch(/\bR7\b/);
  const simFull = await s.call("sim.netlist", {});
  const simLow = await s.call("sim.netlist", { row: "low-cost" });
  expect(simFull.text).toMatch(/^R7\b/m);
  expect(simLow.text).not.toMatch(/^R7\b/m);
  expect(low.file).toMatch(/-low-cost\.net$/);
  const ex = await s.call("cell.export", { row: "low-cost" });
  expect(ex.dir).toMatch(/kicad-low-cost$/);
  const sch = readFileSync(join(ex.dir, ex.files.find((f) => f.endsWith(".kicad_sch"))!), "utf8");
  const symbolOf = (ref: string) => sch.split("\n\t(symbol\n").find((x) => x.includes(`"Reference" "${ref}"`)) ?? "";
  expect(symbolOf("R7")).toMatch(/\(dnp yes\)/);
  expect(symbolOf("R6")).toMatch(/\(dnp no\)/);
  expect(symbolOf("C3")).toContain('"Value" "22uF"');
  const exFull = await s.call("cell.export", {});
  expect(readFileSync(join(exFull.dir, exFull.files.find((f) => f.endsWith(".kicad_sch"))!), "utf8").split("\n\t(symbol\n").find((x) => x.includes('"Reference" "R7"'))).toMatch(/\(dnp no\)/);

  // A row naming a part the board doesn't have is refused; the release check reads the table.
  await expect(s.call("cell.setRow", { row: { row: "bad", notFitted: ["R99"] } })).rejects.toThrow(/no R99/);
  s.close();
});
