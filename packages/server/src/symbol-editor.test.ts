/**
 * The symbol editor's server side (batch 10 item 8, D0233): a dual op amp cell from a pasted pin
 * table (two units and a power unit), placed twice; its symbol edited and saved (checks first, the
 * cell back to unverified); the parts bound to it updated in one undo step, wires on kept pins
 * following. And the agent's edit_library_symbol. The parts are TEST DATA.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Actor, applySymbolEdit, cellSymbolFromPins, connectSession, parsePinTable, pinLocation, type Project, type SessionClient, symbolFromPinTable } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "sym-author", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const DUAL = "1 OUTA output A\n2 -INA input A\n3 +INA input A\n4 V- power\n5 +INB input B\n6 -INB input B\n7 OUTB output B\n8 V+ power";

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const state = async (c: SessionClient): Promise<Project> => (await c.call("state.get", {}))!.project;
const ctxOf = (c: SessionClient): ToolContext => ({ call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project });

it("a dual op amp from a pin table; its symbol edited; the parts that use it updated in one step", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.create", { name: "sym-edit" });
    await s.call("libraries.create", { name: "mine" });
    const sym = symbolFromPinTable(parsePinTable(DUAL), { name: "TEST-DUAL" });
    const dry = await s.call("libraries.saveSymbol", { library: "mine", cell: "TEST-DUAL", symbol: sym, kind: "opamp", check: true });
    expect(dry).toMatchObject({ saved: false, isNew: true });
    expect(dry.checks.filter((c) => !c.ok)).toEqual([]);
    expect(dry.checks.find((c) => c.id === "kicad")!.message).toMatch(/reads it back \(8 pins\)/);
    const made = await s.call("libraries.saveSymbol", { library: "mine", cell: "TEST-DUAL", symbol: sym, kind: "opamp", description: "dual op amp (test data)" });
    expect(made.saved).toBe(true);
    expect(made.cell!.symbol).toMatchObject({ libId: "mine:TEST-DUAL", unitCount: 3 });
    // A symbol that fails a check isn't saved.
    const broken = applySymbolEdit(sym, { op: "setPin", index: 1, patch: { number: "1" } });
    const no = await s.call("libraries.saveSymbol", { library: "mine", cell: "TEST-DUAL", symbol: broken });
    expect(no.saved).toBe(false);
    expect(no.checks.find((c) => c.id === "numbers")!.ok).toBe(false);

    // Two of them on the sheet, and a wire on U1's OUTA (pin 1).
    await s.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: "mine", policy: "prefer" }, { library: "generic", policy: "prefer" }] } } as never });
    await s.call("libraries.place", { library: "mine", cell: "TEST-DUAL", at: { x: 76.2, y: 76.2 } });
    await s.call("libraries.place", { library: "mine", cell: "TEST-DUAL", at: { x: 152.4, y: 76.2 } });
    let p = await state(s);
    const out = pinLocation(p, "U1", "1")!.at;
    const outB = pinLocation(p, "U2", "1")!.at; // U2's too (review H fix 1: the second part updated in one dispatch)
    await s.call("dispatch", { commands: [{ type: "wire.add", args: { sheet: p.rootFile, a: out, b: { x: out.x + 10.16, y: out.y } } }, { type: "wire.add", args: { sheet: p.rootFile, a: outB, b: { x: outB.x + 10.16, y: outB.y } } }] as never });
    expect((await s.call("libraries.saveSymbol", { library: "mine", cell: "TEST-DUAL", symbol: sym, check: true })).parts.map((x) => x.reference)).toEqual(["U1", "U2"]);

    // Edit: OUTA moves 2.54 mm right (its body too), and pin 9 (a new SHDN on unit A) is added.
    const moved = applySymbolEdit(sym, { op: "move", items: [{ kind: "pin", index: sym.pins.findIndex((x) => x.name === "OUTA") }], dx: 2.54, dy: 0 });
    const edited = applySymbolEdit(moved, { op: "addPin", pin: { ...moved.pins[0]!, number: "9", name: "SHDN", type: "input", at: { x: -7.62, y: -5.08 }, angle: 0 } });
    const saved = await s.call("libraries.saveSymbol", { library: "mine", cell: "TEST-DUAL", symbol: edited, why: "added SHDN" });
    expect(saved).toMatchObject({ saved: true, isNew: false });
    expect(saved.cell!.provenance.verification.level).toBe("unverified");
    expect(saved.cell!.description).toBe("dual op amp (test data)");

    // Update the parts: one step; U1's wire follows OUTA.
    const check = await s.call("libraries.updateParts", { library: "mine", cell: "TEST-DUAL", check: true });
    expect(check.updated.map((u) => [u.reference, u.removed, u.added])).toEqual([["U1", [], ["9"]], ["U2", [], ["9"]]]);
    const r = await s.call("libraries.updateParts", { library: "mine", cell: "TEST-DUAL" });
    expect(r.applied).toBe(true);
    p = await state(s);
    const out2 = pinLocation(p, "U1", "1")!.at;
    expect(out2.x).toBeCloseTo(out.x + 2.54, 4);
    const ends = Object.values(p.sheets)[0]!.wires.flatMap((w) => [w.a, w.b]);
    expect(ends.some((e) => Math.abs(e.x - out2.x) < 1e-6 && Math.abs(e.y - out2.y) < 1e-6)).toBe(true);
    expect(pinLocation(p, "U2", "9")).toBeDefined();
    const outB2 = pinLocation(p, "U2", "1")!.at;
    expect(outB2.x).toBeCloseTo(outB.x + 2.54, 4);
    expect(ends.some((e) => Math.abs(e.x - outB2.x) < 1e-6 && Math.abs(e.y - outB2.y) < 1e-6)).toBe(true);
    await s.call("undo", {});
    p = await state(s);
    expect(pinLocation(p, "U1", "1")!.at.x).toBeCloseTo(out.x, 4);
    expect(pinLocation(p, "U2", "9")).toBeUndefined();
  } finally {
    s.close();
  }
});

it("the agent makes a symbol from a pin table with edit_library_symbol; it's unverified", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  try {
    await s.call("cell.create", { name: "sym-agent" });
    await s.call("libraries.create", { name: "agent-made" });
    const t = await runTool("edit_library_symbol", { library: "agent-made", cell: "TEST-DUAL-B", pin_table: DUAL, kind: "opamp" }, ctxOf(bot));
    expect(t.isError, t.text).toBe(false);
    expect(t.text).toMatch(/^Made agent-made:TEST-DUAL-B: 8 pins in 3 unit\(s\); unverified/);
    const c = (await s.call("libraries.cell", { library: "agent-made", cell: "TEST-DUAL-B" })).cell;
    expect(c.provenance).toMatchObject({ origin: "ai", verification: { level: "unverified" } });
    const bad = await runTool("edit_library_symbol", { library: "agent-made", cell: "X", pin_table: "1 A\n1 B" }, ctxOf(bot));
    expect(bad.text).toMatch(/Pin number used twice: 1/);
  } finally {
    s.close();
    bot.close();
  }
});

it("a cell's own symbol view (batch 32 g3, D0507): Make a symbol…, saved checked, the Workspace row, removed into the trash", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  try {
    const { designId: id } = await s.call("cell.create", { name: "sym-own" });
    const sheet = (await state(s)).rootFile;
    // Labels IN and OUT on the top page (TEST DATA): the pins its schematic exposes.
    await s.call("dispatch", { commands: [{ type: "label.add", args: { sheet, kind: "local", text: "IN", at: { x: 50.8, y: 50.8 } } }, { type: "label.add", args: { sheet, kind: "local", text: "OUT", at: { x: 101.6, y: 50.8 } } }] as never });
    const none = await s.call("cell.symbol", {});
    expect(none).toMatchObject({ id, usedIn: [] });
    expect(none.symbol).toBeUndefined();
    expect(none.pins.map((p) => `${p.name}:${p.type}`)).toEqual(["IN:input", "OUT:output"]);
    expect(none.file).toMatch(/\/views\/symbol\/symbol\.json$/);
    let items = await s.call("cell.items", {});
    expect(items.entries.find((e) => e.key === "symbol")).toMatchObject({ label: "Make a symbol…", badge: "from 2 pins", open: { kind: "makeSymbol" } });

    // Make a symbol…, then saved: checked like a library symbol, written where a library cell keeps it.
    const first = cellSymbolFromPins(none.pins, "sym-own");
    const saved = await s.call("cell.saveSymbol", { symbol: first });
    expect(saved.saved).toBe(true);
    expect(saved.checks.find((c) => c.id === "kicad")!.message).toMatch(/reads it back \(2 pins\)/);
    const back = await s.call("cell.symbol", { id });
    expect(back.symbol!.pins.map((p) => p.name)).toEqual(["IN", "OUT"]);
    items = await s.call("cell.items", {});
    expect(items.entries.map((e) => e.key).slice(0, 2)).toEqual(["schematic", "symbol"]);
    expect(items.entries.find((e) => e.key === "symbol")).toMatchObject({ label: "Symbol", badge: "2 pins", open: { kind: "symbol" } });
    // A broken one isn't saved.
    const broken = applySymbolEdit(first, { op: "setPin", index: 1, patch: { number: "1" } });
    expect((await s.call("cell.saveSymbol", { symbol: broken })).saved).toBe(false);

    // The agent's edit_library_symbol without a library edits the cell's symbol view: squares only unless sticks are asked for.
    const t = await runTool("edit_library_symbol", { cell: id, pin_table: "1 IN input left\n2 OUT output right\n3 VREF input left" }, ctxOf(bot));
    expect(t.isError, t.text).toBe(false);
    expect(t.text).toMatch(/^Saved the symbol view of .*: 3 pins in 1 unit\(s\), squares without sticks/);
    const byAgent = (await s.call("cell.symbol", { id })).symbol!;
    expect(byAgent.pins.every((p) => p.length === 0)).toBe(true);

    // Remove symbol: into the trash; the row is Make a symbol… again.
    const gone = await s.call("cell.removeSymbol", {});
    expect(gone.trash).toBeTruthy();
    expect((await s.call("cell.symbol", {})).symbol).toBeUndefined();
    items = await s.call("cell.items", {});
    expect(items.entries.find((e) => e.key === "symbol")?.label).toBe("Make a symbol…");
  } finally {
    s.close();
    bot.close();
  }
});

it("Update U2 for a cell's own symbol (batch 33 c6): the parts that are the cell take its symbol view, pins by number, one undo step", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  try {
    // The cell (TEST DATA): IN and OUT, its symbol saved.
    const { designId: id } = await s.call("cell.create", { name: "sym-upd" });
    const first = cellSymbolFromPins([{ name: "IN", type: "input" }, { name: "OUT", type: "output" }] as never, "sym-upd");
    expect((await s.call("cell.saveSymbol", { id, symbol: first })).saved).toBe(true);
    const saved1 = (await s.call("cell.symbol", { id })).symbol!;
    // Another cell with the first symbol placed as U-something whose Design field names the cell; a wire on its pin 1.
    await s.call("cell.create", { name: "sym-upd-user" });
    const sheet = (await state(s)).rootFile;
    const placed = await s.call("dispatch", { commands: [{ type: "symbol.place", args: { sheet, libSymbol: saved1, at: { x: 50.8, y: 50.8 }, fields: { Design: id, Reference: "U2" }, reference: "U2" } }] as never, why: "the cell as a part" });
    const uuid = placed.created[0]!;
    let p = await state(s);
    const pin1 = pinLocation(p, "U2", "1")!.at;
    await s.call("dispatch", { commands: [{ type: "wire.add", args: { sheet, a: pin1, b: { x: pin1.x - 10.16, y: pin1.y } } }] as never });
    let used = (await s.call("cell.symbol", { id })).usedIn;
    expect(used).toEqual([{ uuid, reference: "U2", current: true }]);
    expect((await s.call("cell.updateParts", { id })).updated).toEqual([]); // already current: nothing to do

    // The symbol changes: OUT gone, VREF and EN added, IN moved. U2 is out of date; check says what would change.
    const next = cellSymbolFromPins([{ name: "VREF", type: "input" }, { name: "IN", type: "input" }, { name: "EN", type: "input" }] as never, "sym-upd");
    expect((await s.call("cell.saveSymbol", { id, symbol: next })).saved).toBe(true);
    used = (await s.call("cell.symbol", { id })).usedIn;
    expect(used).toEqual([{ uuid, reference: "U2", current: false }]);
    const dry = await s.call("cell.updateParts", { id, check: true });
    expect(dry.applied).toBe(false);
    expect(dry.updated.map((u) => u.reference)).toEqual(["U2"]);
    await expect(s.call("cell.updateParts", { id, parts: ["U9"] })).rejects.toThrow(/Not a part of cell/);

    // Update U2: its library symbol is the cell's, reference and fields kept, no library binding made.
    const r = await s.call("cell.updateParts", { id, parts: ["U2"] });
    expect(r.applied).toBe(true);
    p = await state(s);
    const after = p.sheets[sheet]!.symbols.find((x) => x.uuid === uuid)!;
    expect(p.sheets[sheet]!.libSymbols[after.libId]!.pins.map((x) => x.name).sort()).toEqual(["EN", "IN", "VREF"]);
    expect(after.fields).toMatchObject({ Design: id, Reference: "U2" });
    expect(p.libraries?.bindings?.[uuid]).toBeUndefined();
    expect((await s.call("cell.symbol", { id })).usedIn[0]!.current).toBe(true);

    // One undo step puts the old symbol back.
    await s.call("undo", {});
    p = await state(s);
    const undone = p.sheets[sheet]!.symbols.find((x) => x.uuid === uuid)!;
    expect(p.sheets[sheet]!.libSymbols[undone.libId]!.pins.map((x) => x.name).sort()).toEqual(["IN", "OUT"]);

    // An agent's update goes through the session's dispatch like any change (a proposal in Manual mode).
    const b = await bot.call("cell.updateParts", { id });
    expect(b).toMatchObject({ applied: true, updated: [{ reference: "U2" }] });
    // The open cell itself can't be updated from its own symbol.
    await expect(s.call("cell.updateParts", { id: (await s.call("cell.symbol", {})).id })).rejects.toThrow(/can't contain itself/);
  } finally {
    s.close();
    bot.close();
  }
});

it("review H fix 1: three parts of one cell with wires; a narrowed update leaves the others as they were, then two updated in one dispatch both keep their wires", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    // The cell (TEST DATA), its symbol saved; then the symbol changes so pin 1 moves.
    const { designId: id } = await s.call("cell.create", { name: "sym-three" });
    const v1 = cellSymbolFromPins([{ name: "IN", type: "input" }, { name: "OUT", type: "output" }] as never, "sym-three");
    expect((await s.call("cell.saveSymbol", { id, symbol: v1 })).saved).toBe(true);
    const saved1 = (await s.call("cell.symbol", { id })).symbol!;
    await s.call("cell.create", { name: "sym-three-user" });
    const sheet = (await state(s)).rootFile;
    const refs = ["U1", "U2", "U3"];
    await s.call("dispatch", { commands: refs.map((ref, i) => ({ type: "symbol.place", args: { sheet, libSymbol: saved1, at: { x: 50.8 + 50.8 * i, y: 50.8 }, fields: { Design: id, Reference: ref }, reference: ref } })) as never, why: "three of the cell" });
    let p = await state(s);
    const pin1 = Object.fromEntries(refs.map((r) => [r, pinLocation(p, r, "1")!.at]));
    await s.call("dispatch", { commands: refs.map((r) => ({ type: "wire.add", args: { sheet, a: pin1[r], b: { x: pin1[r]!.x, y: pin1[r]!.y - 10.16 } } })) as never });
    const v2 = applySymbolEdit(saved1, { op: "move", items: [{ kind: "pin", index: saved1.pins.findIndex((x) => x.number === "1") }], dx: -2.54, dy: 0 });
    expect((await s.call("cell.saveSymbol", { id, symbol: v2 })).saved).toBe(true);
    const onPin = (q: Project, r: string) => {
      const at = pinLocation(q, r, "1")!.at;
      return q.sheets[sheet]!.wires.some((w) => [w.a, w.b].some((e) => Math.abs(e.x - at.x) < 1e-6 && Math.abs(e.y - at.y) < 1e-6));
    };

    // Narrowed: only U2. U1 and U3 still draw the old symbol (pin 1 where it was, their wires on it) and read out of date.
    expect((await s.call("cell.updateParts", { id, parts: ["U2"] })).updated.map((u) => u.reference)).toEqual(["U2"]);
    p = await state(s);
    expect(pinLocation(p, "U2", "1")!.at.x).toBeCloseTo(pin1["U2"]!.x - 2.54, 4);
    for (const r of ["U1", "U3"]) expect(pinLocation(p, r, "1")!.at.x).toBeCloseTo(pin1[r]!.x, 4);
    for (const r of refs) expect(onPin(p, r), r).toBe(true);
    expect((await s.call("cell.symbol", { id })).usedIn.map((u) => [u.reference, u.current])).toEqual([["U1", false], ["U2", true], ["U3", false]]);

    // The rest in one dispatch: U1 and U3 both move pin 1, and both wires follow.
    expect((await s.call("cell.updateParts", { id })).updated.map((u) => u.reference)).toEqual(["U1", "U3"]);
    p = await state(s);
    for (const r of refs) {
      expect(pinLocation(p, r, "1")!.at.x, r).toBeCloseTo(pin1[r]!.x - 2.54, 4);
      expect(onPin(p, r), r).toBe(true);
    }
    expect((await s.call("cell.symbol", { id })).usedIn.every((u) => u.current)).toBe(true);
    // One undo step puts U1 and U3 back on the old symbol, with their wires.
    await s.call("undo", {});
    p = await state(s);
    for (const r of ["U1", "U3"]) expect(pinLocation(p, r, "1")!.at.x).toBeCloseTo(pin1[r]!.x, 4);
    for (const r of refs) expect(onPin(p, r), r).toBe(true);
  } finally {
    s.close();
  }
});

it("review H fix 4: a part whose Design field names another cell with the same name isn't taken", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    const { designId: id } = await s.call("cell.create", { name: "twin" });
    const { designId: other } = await s.call("cell.create", { name: "twin two" });
    // Two cells of one name are made by hand or by a pull now (Q0101).
    const readme = join(process.env.ZHINU_KB!, "projects", `${other}.cell`, "README.md"), was = readFileSync(readme, "utf8");
    writeFileSync(readme, was.replace(/^title: .*$/m, "title: twin"));
    expect(readFileSync(readme, "utf8")).not.toBe(was);
    expect(other).not.toBe(id);
    const v1 = cellSymbolFromPins([{ name: "IN", type: "input" }] as never, "twin");
    expect((await s.call("cell.saveSymbol", { id, symbol: v1 })).saved).toBe(true);
    const saved1 = (await s.call("cell.symbol", { id })).symbol!;
    await s.call("cell.create", { name: "twin-user" });
    const sheet = (await state(s)).rootFile;
    await s.call("dispatch", { commands: [
      { type: "symbol.place", args: { sheet, libSymbol: saved1, at: { x: 50.8, y: 50.8 }, fields: { Design: id, Reference: "U1" }, reference: "U1" } },
      { type: "symbol.place", args: { sheet, libSymbol: saved1, at: { x: 101.6, y: 50.8 }, fields: { Design: other, Reference: "U2" }, reference: "U2" } },
    ] as never });
    expect((await s.call("cell.symbol", { id })).usedIn.map((u) => u.reference)).toEqual(["U1"]);
  } finally {
    s.close();
  }
});

it("review fix 1: a cell id that leads outside the knowledge base, or names no cell, is refused and writes nothing", async () => {
  const kb = process.env.ZHINU_KB!;
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  try {
    await s.call("cell.create", { name: "sym-guard" });
    const sym = cellSymbolFromPins([{ name: "IN", type: "input" }] as never, "x");
    const outside = join(dirname(kb), `evil-${Date.now()}`);
    for (const id of [`my/../../${outside.split("/").pop()}/x`, "my/../../../evil/x", "my/./x", "my//x", "my/a\\..\\b"]) {
      await expect(s.call("cell.saveSymbol", { id, symbol: sym })).rejects.toThrow(/No cell|isn't a cell name|outside/);
      await expect(s.call("cell.removeSymbol", { id })).rejects.toThrow();
      await expect(s.call("cell.symbol", { id })).rejects.toThrow();
    }
    expect(existsSync(outside)).toBe(false);
    // A plain unknown id: refused, no junk projects/nonexistent/ folder.
    await expect(s.call("cell.saveSymbol", { id: "my/nonexistent", symbol: sym })).rejects.toThrow(/No cell my\/nonexistent/);
    expect(existsSync(join(kb, "projects", "nonexistent"))).toBe(false);
    // The agent's edit_library_symbol with such a cell: an error, nothing written.
    const t = await runTool("edit_library_symbol", { cell: "my/../../../evil/x", pin_table: "1 IN input left" }, ctxOf(bot));
    expect(t.isError).toBe(true);
  } finally {
    s.close();
    bot.close();
  }
});

it("review fix 4: a cell's symbol keeps who made it, who changed it and why, with a line in the symbol view's history", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  try {
    const { designId: id } = await s.call("cell.create", { name: "sym-prov" });
    const sheet = (await state(s)).rootFile;
    await s.call("dispatch", { commands: [{ type: "label.add", args: { sheet, kind: "local", text: "IN", at: { x: 50.8, y: 50.8 } } }] as never });
    const pins = (await s.call("cell.symbol", {})).pins;
    expect((await s.call("cell.saveSymbol", { symbol: cellSymbolFromPins(pins, "sym-prov"), why: "first cut" })).saved).toBe(true);
    const file = join(process.env.ZHINU_KB!, (await s.call("cell.symbol", {})).file!);
    let j = JSON.parse(readFileSync(file, "utf8"));
    expect(j.provenance).toMatchObject({ origin: "human", createdBy: { kind: "human", id: "Ben" }, why: "first cut", verification: { level: "unverified" } });
    expect(j.provenance.changedBy).toBeUndefined();
    const t = await runTool("edit_library_symbol", { cell: id, pin_table: "1 IN input left\n2 OUT output right", why: "added OUT" }, ctxOf(bot));
    expect(t.isError, t.text).toBe(false);
    j = JSON.parse(readFileSync(file, "utf8"));
    expect(j.provenance).toMatchObject({ createdBy: { kind: "human", id: "Ben" }, changedBy: { kind: "agent", model: "test-model" }, verification: { level: "unverified" } });
    const hist = join(dirname(file), "history");
    const lines = readdirSync(hist).flatMap((f) => readFileSync(join(hist, f), "utf8").trim().split("\n")).map((l) => JSON.parse(l));
    expect(lines.map((l) => [l.op, l.by.kind])).toEqual([["symbol.make", "human"], ["symbol.change", "agent"]]);
    expect(lines[0].why).toBe("first cut");
  } finally {
    s.close();
    bot.close();
  }
});
