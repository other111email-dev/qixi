/** A placed part's order number through the live session (D0557): a person's and an agent's change, and undo. */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, type ToolContext } from "@zhinu/agent";
import { type Actor, buyList, connectSession, copyObjects, genericLibrary, pasteCommands, releaseCheck, wholeBom } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
initKb(WS, newKbFiles("order number test"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
const ben: Actor = { kind: "human", id: "Ben" };
const R = genericLibrary().cells["R"]!;
/** A made-up resistor family (test data). */
const family = (name: string, rows: string[][] = [["0603", "10k", "T-10K", "C1"], ["0603", "4k7", "T-4K7", "C2"]]) => ({
  ...R, name, role: "family", description: "Made-up resistors (test data)", source: { kind: "datasheet", ref: "made-up" }, revision: 1, revisions: [], sourcing: { manufacturer: "Testmaker" },
  parameters: { package: { type: "table", default: "0603" }, value: { type: "table", default: "10k", field: "Value" } },
  table: { columns: ["package", "value"], rows: rows.map(([p, v, mpn, lcsc]) => ({ values: { package: p, value: v }, identity: { mpn, ...(lcsc ? { lcsc } : {}) } })) },
  views: { footprint: { byPackage: { "0603": { footprint: "Resistor_SMD:R_0603_1608Metric" } } } },
});

let url = "", close: () => void = () => {};
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("the number follows the value, goes with words when none fits, and one undo brings all back; an agent's edit too", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, { kind: "agent", id: "a1", model: "test-model", provider: "test", onBehalfOf: "Ben" }, WebSocket as never);
  try {
    await s.call("cell.create", { name: "order" });
    await s.call("libraries.create", { name: "fam", title: "Made-up (test data)" });
    await s.call("libraries.putCell", { library: "fam", cell: family("TR") });
    await s.call("dispatch", { commands: [{ type: "libraries.setStack", args: { stack: [{ library: "fam", policy: "prefer" }, { library: "generic", policy: "fallback" }] } }] as never });
    const heard: string[] = [];
    s.on("orderFollowed", (m) => void heard.push(m.text));
    const { uuid: placed, reference } = await s.call("libraries.place", { library: "fam", cell: "TR", at: { x: 50.8, y: 50.8 } });
    const uuid = placed!;
    const part = async () => {
      const p = (await s.call("state.get", {}))!.project, f = Object.values(p.sheets).flatMap((d) => d.symbols).find((x) => x.uuid === uuid)!.fields;
      return [f["Value"], f["LCSC"] || "", f["MPN"] || "", p.libraries!.bindings[uuid]!.parameters["value"]];
    };
    const set = (value: string) => s.call("dispatch", { commands: { type: "symbol.setField", args: { uuid, name: "Value", value } } });
    expect(await part()).toEqual(["10k", "C1", "T-10K", "10k"]);

    expect((await set("4.7k")).notes).toEqual([`${reference} is now 4.7k, 0603: LCSC number C2 (was C1) and part number T-4K7 (was T-10K).`]);
    expect(await part()).toEqual(["4.7k", "C2", "T-4K7", "4.7k"]);
    await s.call("undo", {});
    expect(await part()).toEqual(["10k", "C1", "T-10K", "10k"]);

    const gone = (await set("3k3")).notes![0]!;
    expect(gone).toContain("TR has no 3k3, 0603, so");
    expect(await part()).toEqual(["3k3", "", "", "10k"]);
    expect(heard.at(-1)).toBe(gone);
    await s.call("undo", {});
    expect(await part()).toEqual(["10k", "C1", "T-10K", "10k"]);

    await bot.call("cell.open", { id: (await s.call("state.get", {}))!.designId });
    const ctx: ToolContext = { call: (m, p) => bot.call(m, p), project: async () => (await bot.call("state.get", {}))?.project };
    const r = await runTool("set_field", { ref: reference, field: "Value", value: "3k3" }, ctx);
    expect(JSON.stringify(r)).toContain("were taken off");
    expect(await part()).toEqual(["3k3", "", "", "10k"]);
    await expect.poll(() => heard.at(-1)).toContain("were taken off");
    expect(heard).toHaveLength(3);

  } finally {
    s.close();
    bot.close();
  }
});

it("a copy follows its value as the part it was copied from: duplicated, pasted into another cell, an array's", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.create", { name: "copies" });
    const stack = { type: "libraries.setStack", args: { stack: [{ library: "fam", policy: "prefer" }, { library: "generic", policy: "fallback" }] } };
    await s.call("dispatch", { commands: [stack] as never });
    const project = async () => (await s.call("state.get", {}))!.project;
    const numbers = async (uuid: string) => {
      const f = Object.values((await project()).sheets).flatMap((d) => d.symbols).find((x) => x.uuid === uuid)!.fields;
      return [f["Value"], f["LCSC"] || "", f["MPN"] || ""];
    };
    const set = (uuid: string, value: string) => s.call("dispatch", { commands: { type: "symbol.setField", args: { uuid, name: "Value", value } } });
    const { uuid } = await s.call("libraries.place", { library: "fam", cell: "TR", at: { x: 50.8, y: 50.8 } });
    let p = await project();
    const clip = copyObjects(p.sheets[p.rootFile]!, [uuid!], { x: 0, y: 0 }, p.libraries);
    const paste = async () => (await s.call("dispatch", { commands: pasteCommands(clip, (await project()).rootFile, { x: 25.4, y: 0 }) as never })).created[0]!;
    const here = await paste();
    expect((await set(here, "4k7")).notes?.[0]).toContain("LCSC number C2 (was C1)");
    expect(await numbers(here)).toEqual(["4k7", "C2", "T-4K7"]);
    expect(await numbers(uuid!)).toEqual(["10k", "C1", "T-10K"]);

    await s.call("cell.create", { name: "copies-2" });
    const there = await paste();
    expect(await numbers(there)).toEqual(["10k", "C1", "T-10K"]);
    await set(there, "4k7");
    expect(await numbers(there)).toEqual(["4k7", "C2", "T-4K7"]);

    await s.call("dispatch", { commands: [stack] as never });
    const ctx: ToolContext = { call: (m, q) => s.call(m, q), project };
    const row = await runTool("place_array", { part: "Device:R", count: 2, value: "10k" }, ctx);
    expect(row.isError, JSON.stringify(row)).toBeFalsy();
    p = await project();
    const last = p.sheets[p.rootFile]!.symbols.at(-1)!;
    expect(await numbers(last.uuid)).toEqual(["10k", "C1", "T-10K"]);
    await set(last.uuid, "4k7");
    expect(await numbers(last.uuid)).toEqual(["4k7", "C2", "T-4K7"]);
  } finally {
    s.close();
  }
});

it("a value typed in KiCad and brought back: the number follows, a part copied there too", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.create", { name: "round trip" });
    const heard: string[] = [];
    s.on("orderFollowed", (m) => void heard.push(m.text));
    const { uuid } = await s.call("libraries.place", { library: "fam", cell: "TR", at: { x: 50.8, y: 50.8 } });
    const parts = async () => Object.values((await s.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols);
    const numbers = (f: Record<string, string>) => [f["Value"], f["LCSC"] || "", f["MPN"] || ""];
    const out = await s.call("cell.export", {}), file = join(out.dir, (await s.call("state.get", {}))!.project.rootFile);
    const was = readFileSync(file, "utf8");
    const at = was.lastIndexOf('"10k"'); // the part's, after the library symbols
    writeFileSync(file, `${was.slice(0, at)}"4k7"${was.slice(at + 5)}`);
    const r = await s.call("cell.reimport", {});
    expect(numbers((await parts())[0]!.fields)).toEqual(["4k7", "C2", "T-4K7"]);
    expect(r.notes?.[0]).toContain("LCSC number C2 (was C1)");
    await expect.poll(() => heard).toHaveLength(1);

    // Copied in KiCad: everything gets a new uuid; then its value typed there.
    await s.call("cell.export", { force: true });
    const now = readFileSync(file, "utf8"), start = now.indexOf("\n\t(symbol\n"), text = now.slice(start, now.indexOf("\n\t)", start) + 3);
    expect(text).toContain(uuid!);
    const copy = text.replaceAll(uuid!, "7c0e6a52-0000-4000-8000-00000000abcd").replaceAll('"R1"', '"R2"').replace('"4k7"', '"3k3"').replace("(at 50.8 50.8", "(at 101.6 50.8");
    writeFileSync(file, now.replace(text, text + copy));
    await s.call("cell.reimport", {});
    const [first, second] = await parts();
    expect(numbers(first!.fields)).toEqual(["4k7", "C2", "T-4K7"]);
    expect(numbers(second!.fields)).toEqual(["3k3", "", ""]);
    await s.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: second!.uuid, name: "Value", value: "10k" } } });
    expect(numbers((await parts())[1]!.fields)).toEqual(["10k", "C1", "T-10K"]);
  } finally {
    s.close();
  }
});

it("a part updated to its cell's new version keeps what a person typed; the library's own numbers are the new version's", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.create", { name: "updates" });
    await s.call("libraries.putCell", { library: "fam", cell: family("TU") });
    const place = async (x: number) => (await s.call("libraries.place", { library: "fam", cell: "TU", at: { x, y: 50.8 } })).uuid!;
    const set = (uuid: string, name: string, value: string) => s.call("dispatch", { commands: { type: "symbol.setField", args: { uuid, name, value } } });
    const typed = await place(50.8), row = await place(76.2), plain = await place(101.6), own = await place(127), foot = await place(152.4);
    await set(typed, "Value", "3k3");
    await set(row, "Value", "4k7");
    await set(own, "LCSC", "C999");
    await set(foot, "Footprint", "Mine:R_wide");
    const part = async (uuid: string) => {
      const f = Object.values((await s.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((x) => x.uuid === uuid)!.fields;
      return [f["Value"], f["LCSC"] || "", f["MPN"] || "", f["Footprint"]!.replace("Resistor_SMD:", "")];
    };
    // The new version: the 10k's LCSC number was wrong and is gone, the 4k7's is another.
    await s.call("libraries.putCell", { library: "fam", cell: family("TU", [["0603", "10k", "T-10K", ""], ["0603", "4k7", "T-4K7", "C22"]]) });
    const r = await s.call("libraries.updateParts", { library: "fam", cell: "TU" });
    expect(r.updated).toHaveLength(5);
    expect(await part(typed)).toEqual(["3k3", "", "", "R_0603_1608Metric"]);
    expect(await part(row)).toEqual(["4k7", "C22", "T-4K7", "R_0603_1608Metric"]);
    expect(await part(plain)).toEqual(["10k", "", "T-10K", "R_0603_1608Metric"]);
    expect(await part(own)).toEqual(["10k", "C999", "T-10K", "R_0603_1608Metric"]);
    expect(await part(foot)).toEqual(["10k", "", "", "Mine:R_wide"]);
    const notes = r.notes!.join("\n");
    expect(notes).toContain("LCSC number C22 (was C2)");
    expect(notes).toMatch(/LCSC number C1 .*taken off/);
    expect(notes).toContain("C999 isn't one TU gives and stayed");
    // A value that is in the cell again gets its numbers again.
    await set(typed, "Value", "4k7");
    expect(await part(typed)).toEqual(["4k7", "C22", "T-4K7", "R_0603_1608Metric"]);
  } finally {
    s.close();
  }
});

it("a part that lost its library (an old copy): its number stays and is pointed at until somebody checks it", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.create", { name: "old copies" });
    const project = async () => (await s.call("state.get", {}))!.project;
    const { uuid } = await s.call("libraries.place", { library: "fam", cell: "TR", at: { x: 50.8, y: 50.8 } });
    await s.call("dispatch", { commands: { type: "libraries.unbind", args: { uuid: uuid! } } as never });
    const set = (id: string, name: string, value: string) => s.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: id, name, value } } });
    const parts = async () => Object.values((await project()).sheets).flatMap((d) => d.symbols);
    const said = async () => releaseCheck(await project()).warnings.filter((w) => w.kind === "order-number").map((w) => w.text);
    const SAID = "R1's LCSC number C1 and part number T-10K were given for 10k, and it is 4k7 now: check them, then enter them again or the right ones.";

    expect((await set(uuid!, "Value", "4k7")).notes).toEqual([SAID]);
    expect((await parts())[0]!.fields).toMatchObject({ LCSC: "C1", MPN: "T-10K" });
    expect(await said()).toEqual([SAID]);
    const drawing = await project(), bom = wholeBom("c", (ref) => (ref === "c" ? { id: "c", title: "c", drawing } : undefined)), list = buyList(bom, { boards: {} }, { "As drawn": 1 });
    expect(list.sure).toBe(false);
    expect(list.lines.flatMap((l) => l.check)).toContain(SAID);
    await s.call("undo", {});
    expect(await said()).toEqual([]);
    await set(uuid!, "Value", "4k7");
    // Another value again: still the 10k's. The 10k back: nothing to check.
    expect((await set(uuid!, "Value", "3k3")).notes![0]).toContain("were given for 10k, and it is 3k3 now");
    await set(uuid!, "Value", "10k");
    expect(await said()).toEqual([]);
    await set(uuid!, "Value", "4k7");

    // A copy of it, and the cell opened again, know it too.
    let p = await project();
    const clip = copyObjects(p.sheets[p.rootFile]!, [uuid!], { x: 0, y: 0 }, p.libraries);
    await s.call("dispatch", { commands: pasteCommands(clip, p.rootFile, { x: 25.4, y: 0 }) as never });
    expect(await said()).toHaveLength(2);
    const id = (await s.call("state.get", {}))!.designId;
    await s.call("cell.create", { name: "elsewhere" });
    await s.call("cell.open", { id });
    expect(await said()).toHaveLength(2);

    // Checked: the same number entered again, or the right one.
    await set(uuid!, "LCSC", "C1");
    expect((await said()).find((t) => t.startsWith("R1"))).toBe("R1's part number T-10K was given for 10k, and it is 4k7 now: check it, then enter it again or the right one.");
    await set(uuid!, "MPN", "T-4K7");
    expect((await said()).filter((t) => t.startsWith("R1"))).toEqual([]);

    // Typed in KiCad and brought back.
    await s.call("cell.create", { name: "old round trip" });
    const one = (await s.call("libraries.place", { library: "fam", cell: "TR", at: { x: 50.8, y: 50.8 } })).uuid!;
    await s.call("dispatch", { commands: { type: "libraries.unbind", args: { uuid: one } } as never });
    const out = await s.call("cell.export", {}), file = join(out.dir, (await project()).rootFile), was = readFileSync(file, "utf8"), at = was.lastIndexOf('"10k"');
    writeFileSync(file, `${was.slice(0, at)}"4k7"${was.slice(at + 5)}`);
    expect((await s.call("cell.reimport", {})).notes).toEqual([SAID]);
    expect(await said()).toEqual([SAID]);
    p = await project();
    expect(Object.keys(p.libraries?.bindings ?? {})).toEqual([]);

    // Copied in KiCad as it is, number to check and all: the copy's is to be checked too.
    await s.call("cell.export", {});
    const text = readFileSync(file, "utf8"), from = text.lastIndexOf("(symbol", text.indexOf(one));
    let end = from, depth = 0;
    do depth += text[end] === "(" ? 1 : text[end] === ")" ? -1 : 0; while (end++, depth);
    const copy = text.slice(from, end).replace(/\(uuid "?[0-9a-f-]{36}"?\)/g, () => `(uuid "${crypto.randomUUID()}")`).replaceAll('"R1"', '"R2"').replace("(at 50.8 50.8", "(at 76.2 50.8");
    writeFileSync(file, `${text.slice(0, end)}\n${copy}${text.slice(end)}`);
    await s.call("cell.reimport", {});
    expect(await parts()).toHaveLength(2);
    expect((await said()).sort()).toEqual([SAID, SAID.replace("R1", "R2")]);
  } finally {
    s.close();
  }
});

it("the number to check: cleared with only an LCSC number, kept where the library can't be read, not for a placeholder or an unfitted part", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.create", { name: "checks" });
    const project = async () => (await s.call("state.get", {}))!.project;
    const set = (id: string, name: string, value: string) => s.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: id, name, value } } });
    const said = async () => releaseCheck(await project()).warnings.filter((w) => w.kind === "order-number").map((w) => w.text);
    const mark = async (id: string) => (await project()).libraries?.orderFor?.[id];
    const sheet = (await project()).rootFile;
    const lib = (libId: string, Value: string) => ({ libId, fields: { Reference: "R", Value }, power: "none", unitCount: 1, pins: [], graphics: [] });
    let x = 0;
    const place = async (libId: string, Value: string, fields: Record<string, string>) => (await s.call("dispatch", { commands: { type: "symbol.place", args: { sheet, libSymbol: lib(libId, libId.split(":")[1]!), at: { x: (x += 25.4), y: 50.8 }, fields: { Value, ...fields } } } as never })).created[0]!;

    // Only an LCSC number: the same one entered again is the check.
    const one = await place("Device:R", "10k", { LCSC: "C1" });
    expect((await set(one, "Value", "4k7")).notes).toHaveLength(1);
    expect(await said()).toHaveLength(1);
    await set(one, "LCSC", "C1");
    expect([await said(), await mark(one)]).toEqual([[], undefined]);
    // The old value back clears it as well, out of the file too.
    await set(one, "Value", "3k3");
    await set(one, "Value", "4k7");
    expect([await said(), await mark(one)]).toEqual([[], undefined]);

    // Not fitted: nothing is ordered, so nothing is said.
    await set(one, "Value", "3k3");
    expect(await said()).toHaveLength(1);
    const unfitted = structuredClone(await project()); // the mark comes from KiCad's file
    unfitted.sheets[sheet]!.symbols[0]!.dnp = true;
    expect(releaseCheck(unfitted).warnings.filter((w) => w.kind === "order-number")).toEqual([]);
    await set(one, "LCSC", "C3");

    // The number came before the value: the symbol's own name was no value yet. The next one is a change.
    const two = await place("Device:R", "R", { LCSC: "C1" });
    expect((await set(two, "Value", "10k")).notes ?? []).toEqual([]);
    expect(await said()).toEqual([]);
    expect((await set(two, "Value", "4k7")).notes![0]).toContain("given for 10k");
    await set(two, "LCSC", "C2");
    // The same for a part of Qixi's own library and of KiCad's (bound to it, which gives no numbers).
    for (const [library, cell, v] of [["generic", "D", "1N4148"], ["kicad9", "Device:R", "10k"]] as const) {
      const id = await place(cell.includes(":") ? cell : `Zhinu_Generic:${cell}`, cell.split(":").pop()!, { LCSC: "C1" });
      await s.call("dispatch", { commands: [{ type: "libraries.bind", args: { uuid: id, binding: { library, cell, parameters: {} } } }] as never });
      expect((await set(id, "Value", v)).notes ?? [], library).toEqual([]);
      expect(await said(), library).toEqual([]);
      const then = (await set(id, "Value", "other")).notes!;
      expect(then, library).toHaveLength(1);
      expect(then[0], library).not.toContain("can't be read");
      expect((await said())[0], library).toContain(`given for ${v}`);
      await set(id, "LCSC", "C2");
    }
    // A symbol named as the part is no placeholder.
    const three = await place("Regulator_Linear:AMS1117-3.3", "AMS1117-3.3", { LCSC: "C6186" });
    expect((await set(three, "Value", "AMS1117-5.0")).notes![0]).toContain("given for AMS1117-3.3");
    await set(three, "LCSC", "C6187");

    // A library part whose library can't be read here.
    const { uuid } = await s.call("libraries.place", { library: "fam", cell: "TR", at: { x: 50.8, y: 101.6 } });
    const binding = (library: string) => s.call("dispatch", { commands: [{ type: "libraries.bind", args: { uuid, binding: { library, cell: "TR", parameters: { value: "10k" }, package: "0603", gave: { LCSC: "C1", MPN: "T-10K" } } } }] as never });
    await binding("gone");
    expect((await set(uuid!, "Value", "4k7")).notes![0]).toContain("can't be read here");
    expect((await said())[0]).toMatch(/LCSC number C1 and part number T-10K were given for 10k, and it is 4k7 now/);
    await set(uuid!, "Value", "10k");
    expect(await said()).toEqual([]);
    await set(uuid!, "Value", "4k7");
    // One whose library gave the number with the symbol's own word as its value: another value is a change.
    const named = await place("Zhinu_Generic:D", "D", { LCSC: "C1" });
    await s.call("dispatch", { commands: [{ type: "libraries.bind", args: { uuid: named, binding: { library: "gone", cell: "D", parameters: {}, gave: { LCSC: "C1" } } } }] as never });
    expect((await set(named, "Value", "1N4148")).notes).toHaveLength(1);
    expect((await mark(named))?.LCSC).toEqual({ number: "C1", value: "D" });
    await set(named, "LCSC", "C2");
    // The library says itself that the number is this part's: nothing left to check.
    await binding("fam");
    expect(await said()).toEqual([]);
  } finally {
    s.close();
  }
});
