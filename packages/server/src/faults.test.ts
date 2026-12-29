/**
 * The fault library in a session (D0117): generate through the session API,
 * stored next to the design as knowledge, kept across design saves, reports
 * and CSV, staleness after an edit, and reasoned rows from an agent stamped
 * with its model id.
 */
import { knowledgeTextAt } from "@zhinu/kb-host";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession, FaultLibrary, type Project } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { placeOf } from "./workspace.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "faults"; // the add-on(s) under test (D0127)
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
// No ngspice in tests: the built-in solver and rules only.
process.env.ZHINU_NGSPICE = "/nonexistent/ngspice";

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "faults-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;

it("generates, stores, reports, goes stale after an edit, and takes an agent's reasoned row", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.importNetlist", { another: true, name: "divider", text: part("J1", "Conn") + part("R1", "10k") + part("R2", "10k") + part("C1", "100n") + net("+12V", "J1-1", "R1-1") + net("VREF", "R1-2", "R2-1", "C1-1") + net("GND", "J1-2", "R2-2", "C1-2") });
  expect((await s.call("faults.stale", {})).generated).toBe(false);
  expect((await s.call("faults.report", {})).text).toMatch(/No fault library yet/);

  const g = await s.call("faults.generate", {});
  expect(g.rows).toBeGreaterThan(20);
  expect(g.stats.simulated).toBeGreaterThan(0);
  // With the design, generated: the schematic view's derived/faults/ (e19, Qixi Q0012; was its knowledge/ in v6).
  const dir = join(WS, "projects", "divider", "divider", "views", "schematic");
  const file = placeOf(dir, "derived/faults/library.json");
  expect(file).toBe(join(dir, "derived", "faults", "library.json"));
  expect(g.saved).toBe(file);
  const stored = FaultLibrary.parse(JSON.parse(readFileSync(file, "utf8")));
  expect(stored.item).toBe("projects/divider/divider/views/schematic");
  expect(stored.rows.find((r) => r.id === "R1.open")!.predictions.some((p) => p.observable.type === "dc_voltage" && "net" in p.observable.at && /VREF/.test(p.observable.at.net) && p.expect.value === 0)).toBe(true);

  const rep = await s.call("faults.report", { csv: true });
  expect(rep.report!.summary.rows).toBe(g.rows);
  expect(rep.csv!.split("\r\n")[0]).toContain("item,function/ref,failure mode");
  expect(rep.text).toContain("Highest RPN");

  // An agent adds a row it reasoned out: stamped with its model, method reasoned.
  const a = await connectSession(url, agent, WebSocket as never);
  const added = await a.call("faults.addRow", { row: { id: "R1.pulse_damage", mode: "resistor.open", origin: "overstress", fault: { kind: "open", refs: ["R1"] }, predictions: [], effects: { board: "VREF low after a surge" }, secondary: [], evidence: "Thin-film 0402 under a 12 V hot-plug surge" } });
  expect(added).toMatchObject({ id: "R1.pulse_damage", replaced: false });
  const lib = (await s.call("faults.library", {})).library!;
  expect(lib.rows.find((r) => r.id === "R1.pulse_damage")).toMatchObject({ method: "reasoned", by: "test-model", partClass: "resistor" });
  // The row's FMEA node in the cell's knowledge.jsonl (was a fault-note, e19; batch 37 H3, Qixi Q0039), the writer's provenance on its line.
  await s.call("kb.check", {}); // saves
  const log = knowledgeTextAt(placeOf(dir, "knowledge/knowledge.jsonl")).trim().split("\n").map((l) => JSON.parse(l)).filter((n) => n.kind === "failure-mode");
  expect(log).toHaveLength(1);
  expect(log[0]).toMatchObject({ id: "fmea:R1.pulse_damage", row: "R1.pulse_damage", reasoned: { id: "R1.pulse_damage", by: "test-model" }, prov: { by: "test-model" } });
  // An agent replaces a generated row: it stays the agent's through a full regeneration.
  await a.call("faults.addRow", { row: { id: "J1.missing", mode: "connector.missing", origin: "assembly", fault: { kind: "missing", refs: ["J1"] }, predictions: [], effects: { board: "No 12 V in; the agent's reasoning" }, secondary: [], evidence: "x" } });
  await s.call("faults.generate", { full: true });
  expect((await s.call("faults.library", {})).library!.rows.find((r) => r.id === "J1.missing")).toMatchObject({ method: "reasoned", by: "test-model" });

  // Only people verify; agents may dispute with a reason.
  await expect(a.call("faults.verify", { row: "R1.open", level: "verified" })).rejects.toThrow(/Only a person/);
  await a.call("faults.verify", { row: "R2.open", level: "disputed", note: "R2 is a 0 Ω link on this build" });
  await s.call("faults.verify", { row: "R1.open", level: "verified", note: "Ben: checked on the bench" });
  // A person's severity (a fault-note, e19) survives a full regeneration.
  const row = (await s.call("faults.library", {})).library!.rows.find((r) => r.method !== "reasoned" && r.severity !== 9)!.id;
  await s.call("faults.note", { row, severity: 9, note: "Takes the reference down: the ADC reads 0" });
  await s.call("faults.generate", { full: true });
  expect((await s.call("faults.library", {})).library!.rows.find((r) => r.id === row)!.severity).toBe(9);
  const checked = (await s.call("faults.library", {})).library!;
  expect(checked.rows.find((r) => r.id === "R1.open")!.verification).toMatchObject({ level: "verified", by: "Ben" });
  expect(checked.rows.find((r) => r.id === "R2.open")!.verification).toMatchObject({ level: "disputed", by: "test-model" });
  expect(checked.rows.find((r) => r.id === "C1.open")!.verification).toBeUndefined();

  // The panel asks for one sorted page.
  const page = await s.call("faults.report", { stale: false, table: { sort: "severity", limit: 5 } });
  expect(page.report!.table).toHaveLength(5);
  expect(page.tableTotal).toBe(page.report!.summary.rows);
  expect(page.stale).toBeUndefined();

  // Change R2's value: its neighbourhood goes stale; a design save keeps the library file.
  const state = (await s.call("state.get", {}))!.project as Project;
  const r2 = Object.values(state.sheets).flatMap((d) => d.symbols).find((x) => x.annotations[0]?.reference === "R2")!;
  await s.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: r2.uuid, name: "Value", value: "4k7" } }] });
  const st = await s.call("faults.stale", {});
  expect(st.stale!.designChanged).toBe(true);
  // The divider is one circuit: R2's value moves R1's predictions too.
  expect(st.stale!.staleRows).toEqual(expect.arrayContaining(["R2.open", "R1.open", "R1.pulse_damage"]));
  await new Promise((r) => setTimeout(r, 1200)); // the autosave (800 ms)
  expect(existsSync(file)).toBe(true);

  // Regenerate: the agents' rows survive but stay stale until someone looks at them again; Ben's check
  // was of R1.open as it was, so it no longer applies to the regenerated row.
  await s.call("faults.generate", {});
  expect((await s.call("faults.stale", {})).stale!.staleRows.sort()).toEqual(["J1.missing", "R1.pulse_damage"]);
  const after = (await s.call("faults.library", {})).library!;
  expect(after.rows.some((r) => r.id === "R1.pulse_damage")).toBe(true);
  expect(after.rows.find((r) => r.id === "R1.open")!.verification).toBeUndefined();
  s.close();
  a.close();
}, 30_000);

it("keeps the simulated rows' circuits under the design's sims/faults/, checkable and runnable (D0182)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.importNetlist", { another: true, name: "divider2", text: part("J1", "Conn") + part("R1", "10k") + part("R2", "10k") + part("C1", "100n") + net("+12V", "J1-1", "R1-1") + net("VREF", "R1-2", "R2-1", "C1-1") + net("GND", "J1-2", "R2-2", "C1-2") });
  await s.call("faults.generate", {});
  const hw = join(WS, "projects", "divider2", "divider2", "views", "schematic");
  // The decks are derived (rebuilt by faults.generate): the schematic view's derived/faults/ (Qixi Q0008).
  const decks = placeOf(hw, "sims/faults");
  expect(decks).toBe(join(hw, "derived", "faults"));
  const lib = (await s.call("faults.library", {})).library!;
  const r1 = lib.rows.find((r) => r.id === "R1.open")!;
  expect(r1).toMatchObject({ method: "simulated", solver: "builtin" });
  expect(r1.circuit!.file).toMatch(/^sims\/faults\/.+\.cir$/);
  // On disk, where the explorer shows it, and linked from library.json.
  const onDisk = placeOf(hw, r1.circuit!.file);
  expect(existsSync(onDisk)).toBe(true);
  const stored = FaultLibrary.parse(JSON.parse(readFileSync(placeOf(hw, "derived/faults/library.json"), "utf8")));
  expect(stored.rows.find((r) => r.id === "R1.open")!.circuit).toEqual(r1.circuit);
  expect(readdirSync(decks).filter((f) => f !== "library.json").every((f) => f.endsWith(".cir"))).toBe(true); // the library is derived too (e19)

  // faults.circuit: the file, where the row's block is, and the row's sections solved again against what the file says.
  const c = await s.call("faults.circuit", { row: "R1.open", check: true });
  expect(c.text).toBe(readFileSync(onDisk, "utf8"));
  expect(c.text.split("\n")[c.line! - 1]).toMatch(/^\* ==== row R1\.open:/);
  expect(c.checks!.length).toBeGreaterThan(0);
  expect(c.checks!.every((x) => x.row === "R1.open" && x.matches && x.via === "builtin")).toBe(true);
  // VREF falls to 0 V with R1 open: the file says so, as the row does.
  expect(c.text).toMatch(/\* expect v\(s\d+_vref\) = 0\.000000e\+0\b/i);
  // A rules row has no circuit, and says why.
  const rulesRow = lib.rows.find((r) => r.method === "rules")!;
  await expect(s.call("faults.circuit", { row: rulesRow.id })).rejects.toThrow(/rules/);
  await expect(s.call("faults.circuit", { file: "../library.json" })).rejects.toThrow(/isn't a fault circuit/);

  // A file of a person's in the folder stays; Zhinü's file of a neighbourhood that no longer has simulated rows goes.
  writeFileSync(join(decks, "mine.cir"), "* my own deck\n.end\n");
  writeFileSync(join(decks, "old-123456.cir"), "* Zhinü fault circuits: old\n.end\n");
  await s.call("faults.generate", {});
  expect(existsSync(join(decks, "mine.cir"))).toBe(true);
  expect(existsSync(join(decks, "old-123456.cir"))).toBe(false);
  expect(existsSync(onDisk)).toBe(true);
  s.close();
}, 30_000);

it("FMEA rows in the cell's knowledge (batch 37 H3, Q0039): none without chains, all when asked, judgement kept, reports into knowledge/derived/fmea", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.importNetlist", { another: true, name: "fmea-divider", text: part("J1", "Conn") + part("R1", "10k") + part("R2", "10k") + part("C1", "100n") + net("+12V", "J1-1", "R1-1") + net("VREF", "R1-2", "R2-1", "C1-1") + net("GND", "J1-2", "R2-2", "C1-2") });
  // No part is on a chain: no rows (the library is there; rows when asked).
  const g = await s.call("faults.generate", {});
  expect(g.fmea).toEqual({ rows: 0, created: 0, outOfDate: 0 });
  expect((await s.call("faults.fmea", {})).total).toBe(0);
  const all = await s.call("faults.generate", { all: true });
  expect(all.fmea!.rows).toBeGreaterThan(10);
  expect(all.fmea!.created).toBe(all.fmea!.rows);
  const r1 = (await s.call("faults.fmea", { ref: "R1" })).lines;
  expect(r1.find((l) => l.row === "R1.open")).toMatchObject({ ref: "R1", effectFrom: "library", severityFrom: "library" });
  // A person's judgement, then a full regeneration: kept.
  await s.call("faults.note", { row: "R1.open", severity: 9, note: "Takes VREF down" });
  await s.call("faults.fmeaWrite", { row: "R1.open", detect: "Meter on VREF" });
  await s.call("faults.generate", { full: true });
  expect((await s.call("faults.fmea", { ref: "R1" })).lines.find((l) => l.row === "R1.open")).toMatchObject({ severity: 9, severityFrom: "judged", note: "Takes VREF down", detection: "Meter on VREF" });
  // An agent can't overwrite the person's judgement.
  const a = await connectSession(url, agent, WebSocket as never);
  await expect(a.call("faults.fmeaWrite", { row: "R1.open", severity: 2 })).rejects.toThrow(/A person judged this row/);
  // A row by hand, about a part.
  expect(await a.call("faults.fmeaWrite", { row: "C1.cracked_body", ref: "C1", mode: "crack", cause: "board flex" })).toEqual({ id: "fmea:C1.cracked_body", created: true });
  // Saved in the cell's knowledge.jsonl.
  await s.call("kb.check", {});
  const cell = join(WS, "projects", "fmea-divider", "fmea-divider");
  const kn = knowledgeTextAt(join(cell, "knowledge", "knowledge.jsonl"));
  expect(kn).toContain('"id":"fmea:R1.open"');
  expect(kn).toContain('"kind":"failure-mode"');
  // The report: CSV and PDF in the cell's knowledge/derived/fmea/.
  const rep = await s.call("faults.fmeaReport", {});
  expect(rep.files).toEqual([join(cell, "knowledge", "derived", "fmea", "fmea.csv"), join(cell, "knowledge", "derived", "fmea", "fmea.pdf")]);
  expect(readFileSync(rep.files[0]!, "utf8")).toBe(rep.csv);
  expect(rep.csv).toContain("R1.open,R1,");
  expect(readFileSync(rep.files[1]!).subarray(0, 5).toString("latin1")).toBe("%PDF-");
  a.close?.();
  s.close?.();
});

it("a KiCad file's fault library stays when its first save makes it a cell with an id of its own (Qixi Q0084)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.open", { id: "fixture/sim_divider" });
  const g = await s.call("faults.generate", {});
  expect(g.saved).toBeUndefined(); // no folder yet: kept in the session
  await s.call("faults.verify", { row: "R1.open", level: "disputed", note: "tried it" });
  const { project } = (await s.call("state.get", {}))!, r1 = project.sheets[project.rootFile]!.symbols.find((x) => x.annotations[0]?.reference === "R1")!;
  await s.call("dispatch", { commands: { type: "symbol.move", args: { uuid: r1.uuid, at: { x: r1.at.x + 2.54, y: r1.at.y } } } as never });
  await expect.poll(async () => (await s.call("state.get", {}))?.designId, { timeout: 10_000 }).toBe("sim_divider");
  const library = (await s.call("faults.library", {})).library;
  expect(library?.rows.length).toBe(g.rows);
  expect(library?.rows.find((r) => r.id === "R1.open")?.verification).toMatchObject({ level: "disputed" });
  expect((await s.call("faults.circuit", { row: "R1.open" })).text).toContain("R1.open");
  s.close();
});
