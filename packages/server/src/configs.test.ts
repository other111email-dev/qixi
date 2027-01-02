/**
 * The config view (Qixi Q0021, batch 32 g9), through the command API on a copy of the workstation fixture
 * (fixtures/cards/kb-v6, kbSchemaVersion 6, kept as it was for the migration tests with `table.jsonl` files): it migrates and its configs build the same; a config
 * based on another follows its base; a config's note is in the knowledge tools; a Simulation only config's models rule
 * picks a part's electrical entry.
 */
import { bareCellPath } from "@zhinu/kb";
import { knowledgeTextAt } from "@zhinu/kb-host";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { type Actor, applyRow, bomRows, connectSession, type Methods, parseCellTable, pickRow } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { findNgspice } from "./sim/ngspice.ts";

const ngspice = await findNgspice(true);

const REPO = join(import.meta.dirname, "../../..");
const KB = mkdtempSync(join(tmpdir(), "zhinu-configs-"));
cpSync(join(REPO, "fixtures/cards/kb-v6"), KB, { recursive: true });
const tmp = [KB];
process.env.ZHINU_KB = KB;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
tmp.push(process.env.ZHINU_CONFIG_DIR, process.env.ZHINU_CACHE_DIR);
process.env.ZHINU_FEATURES = "units,system";

const WS = "projects/workstation/workstation.cell";
const B1 = "projects/board-1/board-1.cell";
// The tables as they were before the migration.
const before = { ws: parseCellTable(readFileSync(join(KB, bareCellPath(WS), "table.jsonl"), "utf8")), b1: parseCellTable(readFileSync(join(KB, bareCellPath(B1), "table.jsonl"), "utf8")) };
const ben: Actor = { kind: "human", id: "Ben" };
const put = (rel: string, text: string) => {
  mkdirSync(dirname(join(KB, rel)), { recursive: true });
  writeFileSync(join(KB, rel), text);
};

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => {
  close();
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});

it("the workstation fixture migrates to the config view; its configs build the same BOM, netlist and DNP", { timeout: 120_000 }, async () => {
  // Migrated through v10 (the config view) to the current version (12 after batch 33 m1 / m2; later ones go on from there).
  expect(JSON.parse(readFileSync(join(KB, "_kb/kb.json"), "utf8")).kbSchemaVersion).toBeGreaterThanOrEqual(10);
  for (const c of [WS, B1]) {
    expect(existsSync(join(KB, c, "table.jsonl"))).toBe(false);
    expect(existsSync(join(KB, "_kb/local/backups/kb-v10", bareCellPath(c), "table.jsonl"))).toBe(true);
    expect(readFileSync(join(KB, c, "views/config/config.jsonl"), "utf8")).toMatch(/^\{"kind":"config","schemaVersion":2/);
  }
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.open", { id: "my/workstation" });
  const ws = await s.call("cell.table", {});
  expect(ws.findings).toEqual([]);
  expect(ws.table!.options).toEqual(before.ws.options);
  for (const r of before.ws.rows) expect(pickRow(ws.table!, r.row)).toEqual(pickRow(before.ws, r.row));
  expect((await s.call("system.netlist", { row: "WS-B" })).netlist.instances.map((i) => i.name).sort()).toEqual(["board-1", "card-b", "workstation"]);

  await s.call("cell.open", { id: "my/board-1" });
  const b1 = await s.call("cell.table", {});
  for (const r of before.b1.rows) expect(pickRow(b1.table!, r.row)).toEqual(pickRow(before.b1, r.row));
  const state = (await s.call("state.get", {}))!.project;
  const bom = (t: typeof b1.table, row: string) => bomRows(applyRow(state, t!, row).project, {}).map((r) => `${r.refs.join(",")}=${r.value}${r.dnp ? " DNP" : ""}`);
  for (const row of ["full", "low-cost"]) expect(bom(b1.table, row)).toEqual(bom(before.b1, row));
  expect(bom(b1.table, "low-cost")).toEqual(expect.arrayContaining(["C3=22uF"]));
  // The layout and the KiCad export: R7 stays, marked DNP.
  const low = applyRow(state, b1.table!, "low-cost").project;
  expect(Object.values(low.sheets).flatMap((d) => d.symbols).find((x) => x.fields.Reference === "R7")!.dnp).toBe(true);
  expect((await s.call("cell.exportNetlist", { format: "orcadpcb2", row: "low-cost" })).text).toMatch(/\bR7\b/);
  expect((await s.call("sim.netlist", { row: "low-cost" })).text).not.toMatch(/^R7\b/m);
  s.close();
});

it("a based-on config follows its base; a note is knowledge; a Simulation only config picks the electrical entry", { timeout: 120_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const call = <M extends keyof Methods>(m: M, p: Methods[M]["params"]) => s.call(m, p);
  await call("cell.open", { id: "my/board-1" });
  // Two model entries for the 10k resistors (a library cell, Q0020): functional (the default) and electrical.
  const lib = "libraries/parts/res-10k";
  put(`${lib}/README.md`, "---\nid: res-10k\nkind: cell\nschemaVersion: 3\ntitle: 10k\nlibrary: parts\nname: res-10k\n---\n# 10k\n");
  const entry = (e: string, level: string, sub: string, def: boolean) => {
    put(`${lib}/views/models/${e}/${e}.lib`, `.subckt ${sub} 1 2\nR1 1 2 10k\n.ends\n`);
    put(`${lib}/views/models/${e}/entry.json`, JSON.stringify({ id: `res-10k:${e}`, kind: "sim-model", title: `10k ${level}`, simModelSchemaVersion: 2, entry: e, cell: "res-10k", level, part: { mpn: "10k", aliases: [] }, form: "subckt", file: `${e}.lib`, name: sub, ports: ["1", "2"], pins: {}, method: "test", numbers: [], checks: [], default: def }));
  };
  entry("fn", "functional", "R10K_FN", true);
  entry("el", "electrical", "R10K_EL", false);
  const w = await call("cell.setRow", { row: { row: "post-layout", kind: "simulation", basedOn: "low-cost", models: { rule: ["schematic", "electrical", "functional"], mustRunIn: "ngspice" } }, note: "Ben: to check the low-cost board with real resistor models" });
  expect(w.findings).toEqual([]);
  expect(w.notes).toEqual([expect.objectContaining({ config: "post-layout", text: "Ben: to check the low-cost board with real resistor models", by: "Ben" })]);
  expect(knowledgeTextAt(join(KB, B1, "knowledge/knowledge.jsonl"))).toMatch(/config:board-1\/post-layout/);
  const about = await call("kb.about", { ref: "config:board-1/post-layout" });
  expect(about.groups.flatMap((g) => g.items.map((i) => i.path))).toContain(`${B1}/knowledge/behaviour.jsonl`); // a config note is a decision (Qixi Q0042)
  // Simulation, with the setup naming the config: R6 uses the electrical entry; R7 is out (low-cost leaves it off).
  await call("sim.setup.edit", { ops: [{ op: "config.set", config: "post-layout" }] });
  const n = await call("sim.netlist", {});
  expect(n.text).toMatch(/^XR6 .* R10K_EL$/m);
  expect(n.text).not.toMatch(/^X?R7\b/m);
  expect(n.elements.find((e) => e.ref === "R6")!.library?.id).toBe("res-10k:el");
  // g8's per-part list (Q0020): chosen for this part by the config, not the part's default.
  expect(n.partModels!.find((u) => u.ref === "R6")).toMatchObject({ source: "entry", id: "res-10k:el", level: "electrical", why: "chosen for this part" });
  if (ngspice.available) {
    // A run keeps its config and what each part used.
    await call("sim.run", { text: "V1 VCC 0 5\n.op", why: "g9: a Simulation only config" });
    const runs: Record<string, unknown>[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(d, e.name));
        else if (e.name === "run.json") runs.push(JSON.parse(readFileSync(join(d, e.name), "utf8")) as Record<string, unknown>);
      }
    };
    walk(join(KB, B1, "views/simulation"));
    const rec = runs.find((r) => r.why === "g9: a Simulation only config")!;
    expect(rec.config).toBe("post-layout");
    expect((rec.partModels as { ref: string; id?: string }[]).find((u) => u.ref === "R6")!.id).toBe("res-10k:el");
  }
  // Without the setup's config: the default ("full"), with no rule: R6 is netlisted as before configs (its entries'
  // checks haven't passed, so neither is used on its own), and R7 is in.
  await call("sim.setup.edit", { ops: [{ op: "config.set", config: null }] });
  const d = await call("sim.netlist", {});
  expect(d.text).toMatch(/^R6 /m);
  expect(d.text).toMatch(/^R7 /m);
  // A change to the base reaches the config based on it.
  const t = (await call("cell.table", {})).table!;
  await call("cell.setRow", { row: { ...t.rows.find((r) => r.row === "low-cost")!, changes: { C3: { fields: { Value: "47uF" } } } } });
  const after = (await call("cell.table", {})).table!;
  expect(pickRow(after, "post-layout")!.changes!.C3).toEqual({ fields: { Value: "47uF" } });
  expect(pickRow(after, "post-layout")!.kind).toBe("simulation");
  // Another cell in R6's place while the model picked for the drawn part stays: the netlist says it simulates as the drawn part,
  // asked for by name and by the setup's config.
  const r6 = Object.values((await call("state.get", {}))!.project.sheets).flatMap((x) => x.symbols).find((x) => x.fields["Reference"] === "R6")!;
  await call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: r6.uuid, name: "Zhinu.Sim.Model", value: "res-10k:fn" } }], why: "test" });
  await call("cell.setRow", { row: { row: "swapped", changes: { R6: { replace: "workstation" } } } });
  const said = expect.stringMatching(/^R6: workstation is in its place, but the model picked for the drawn part \(res-10k:fn\)/);
  expect((await call("sim.netlist", { row: "swapped" })).warnings).toContainEqual(said);
  await call("sim.setup.edit", { ops: [{ op: "config.set", config: "swapped" }] });
  expect((await call("sim.netlist", {})).warnings).toContainEqual(said);
  await call("sim.setup.edit", { ops: [{ op: "config.set", config: null }] });
  expect((await call("sim.netlist", {})).warnings).not.toContainEqual(said);
  // A base can't go while a config is based on it.
  await expect(call("cell.removeRow", { row: "low-cost" })).rejects.toThrow(/post-layout is based on "low-cost"/);
  s.close();
});
