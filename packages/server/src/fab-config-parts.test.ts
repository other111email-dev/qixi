/**
 * A config's JLC package (batch 52): the numbers only the board has, and a block that is another cell in the config while
 * the board has the drawn cell's layout: refused, unless a person says to go on; an agent's person is asked in the chat.
 */
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Board } from "@zhinu/board";
import { jlcAssembly } from "@zhinu/board/fab";
import { type Actor, applyRow, type CellRowChange, type ChatEvent, connectSession, JLC_DRAWN_IN_PLACE, keepGivenFor, type PermissionRequest, type Project, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { partsAsBuilt, twoLcsc } from "./fab-package.ts";
import { serve } from "./index.ts";

describe("the board's own numbers", () => {
  const order = (drawn: Record<string, string>, onBoard: Record<string, string>, change: CellRowChange) => {
    const part = { uuid: "R1", libId: "Device:R", at: { x: 0, y: 0 }, angle: 0, unit: 1, inBom: true, onBoard: true, dnp: false, fields: drawn, pins: {}, annotations: [{ path: "/root", reference: "R1", unit: 1 }] };
    const p = { name: "p", rootFile: "r", libraries: { bindings: {} }, sheets: { r: { uuid: "root", file: "r", symbols: [part], sheets: [], libSymbols: {}, wires: [], labels: [], junctions: [] } } } as unknown as Project;
    const r = applyRow(p, keepGivenFor(p, undefined, { schemaVersion: 2, options: [], rows: [{ row: "v", changes: { R1: change } }] }, "v"), "v");
    const pad = { kind: "smd", number: "1", at: { x: 0, y: 0 }, rotation: 0, layers: ["F.Cu"], size: { w: 1, h: 1 } };
    const board = { outline: [], drawings: [], nets: [], tracks: [], vias: [], zones: [], layers: [], graphics: [], texts: [], footprints: [{ refdes: "R1", value: drawn["Value"], libId: "R:R_0402", fields: onBoard, pads: [pad], at: { x: 0, y: 0 }, rotation: 0, side: "top", mount: "smd" }] } as unknown as Board;
    const b = partsAsBuilt(board, r);
    return [jlcAssembly(b.board, {}).bom[0]!.lcsc, [...b.numbers, ...twoLcsc(b.board)]];
  };

  it("are said when the config's part may be another one, and don't come back once it is", () => {
    const C1 = { LCSC: "C1" };
    expect(order({ Value: "10k" }, C1, { fields: { MPN: "RC-22K" } })).toEqual(["C1", [expect.stringMatching(/^R1: MPN RC-22K is the config's own, but LCSC C1 is still the drawn part's number, which only the board has/)]]);
    expect(order({ Value: "10k", Footprint: "a" }, C1, { fields: { Footprint: "b" } })).toEqual(["C1", [expect.stringContaining("Footprint a → b, but still ordered as LCSC C1")]]);
    expect(order({ Value: "10k" }, C1, { fields: { Value: "22k", MPN: "RC-22K" } })).toEqual(["", [expect.stringMatching(/LCSC C1.* was left out/)]]);
    // The config's number wins over the board's under another name; one it clears is gone from the board too.
    expect(order({ Value: "10k", LCSC: "C1" }, C1, { fields: { "LCSC Part #": "C9" } })).toEqual(["C9", []]);
    expect(order({ Value: "10k" }, {}, { fields: { "JLC PN": "C9" } })).toEqual(["C9", []]);
    expect(order({ Value: "10k", LCSC: "C1" }, C1, { fields: { LCSC: "" } })[0]).toBe("");
    // A value written another way, or a field that has nothing to do with it: nothing.
    expect(order({ Value: "10k" }, C1, { fields: { Value: "10K" } })).toEqual(["C1", []]);
    expect(order({ Value: "10k" }, C1, { fields: { Note: "x" } })).toEqual(["C1", []]);
    expect(order({ Value: "10k" }, C1, { fields: { Tolerance: "1%" } })).toEqual(["C1", [expect.stringContaining("Tolerance (not given) → 1%, but still ordered as LCSC C1")]]);
  });
});

describe("several LCSC numbers", () => {
  const NAMES = ["LCSC", "LCSC Part #", "LCSC PN", "JLCPCB Part #", "JLC", "JLC PN"]; // in the order JLC's files look; the last they don't know
  const board = (fields: Record<string, string>) => ({ outline: [], drawings: [], nets: [], tracks: [], vias: [], zones: [], layers: [], graphics: [], texts: [], footprints: [{ refdes: "R1", value: "10k", libId: "R:R_0402", fields, pads: [{ kind: "smd", number: "1", at: { x: 0, y: 0 }, rotation: 0, layers: ["F.Cu"], size: { w: 1, h: 1 } }], at: { x: 0, y: 0 }, rotation: 0, side: "front", drawings: [], texts: [] }] }) as unknown as Board;

  it("the first real number by name is ordered, with a config and without, in any order; two that differ are said", () => {
    let x = 99, two = 0;
    const n = (k: number) => ((x = (x * 48271) % 2147483647), x % k);
    for (let i = 0; i < 500; i++) {
      const mine = NAMES.filter(() => n(3) === 0).map((k) => [n(1000), k, n(4) ? `C${1 + n(3)}` : ["Basic", "Extended", "~", "12345"][n(4)]!] as const).sort((a, b) => a[0] - b[0]);
      const drawn = { Value: "10k", Footprint: "a", ...Object.fromEntries(mine.map(([, k, v]) => [k, v])) } as Record<string, string>;
      const real = NAMES.filter((k) => /^C\d+$/.test(drawn[k] ?? "")).map((k) => drawn[k]!), known = real.length && !/^C\d+$/.test(drawn["JLC PN"] ?? "") ? real : real.slice(0, -1);
      const p = { name: "p", rootFile: "r", libraries: { bindings: {} }, sheets: { r: { uuid: "root", file: "r", symbols: [{ uuid: "R1", libId: "Device:R", at: { x: 0, y: 0 }, angle: 0, unit: 1, inBom: true, onBoard: true, dnp: false, fields: drawn, pins: {}, annotations: [{ path: "/root", reference: "R1", unit: 1 }] }], sheets: [], libSymbols: {}, wires: [], labels: [], junctions: [] } } } as unknown as Project;
      // The config changes something else, so the numbers stay the drawn part's.
      const b = partsAsBuilt(board(drawn), applyRow(p, { schemaVersion: 2, options: [], rows: [{ row: "v", changes: { R1: { fields: { Note: "x" } } } }] }, "v"));
      const at = JSON.stringify(drawn);
      expect(jlcAssembly(b.board, {}).bom[0]!.lcsc, at).toBe(real[0] ?? "");
      expect(jlcAssembly(board(drawn), {}).bom[0]!.lcsc, at).toBe(known[0] ?? "");
      const said = twoLcsc(b.board).join();
      for (const c of new Set(real)) if (new Set(real).size > 1) expect(said, at).toContain(c);
      if (new Set(real).size < 2) expect(said, at).toBe("");
      else two++;
    }
    expect(two).toBeGreaterThan(50);
  });
});

describe("a block that is another cell in the config", () => {
  const ws = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
  cpSync(join(import.meta.dirname, "../../../fixtures/led/workspace"), ws, { recursive: true });
  writeFileSync(join(ws, "projects/usb-led/usb-led/hardware/layout/proposals.json"), "[]");
  process.env.ZHINU_KB = ws;
  process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
  process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
  process.env.ZHINU_FEATURES = "layout,system,fab";
  const ben: Actor = { kind: "human", id: "Ben" };
  let url = "", close: () => void, s: SessionClient, id = "";
  beforeAll(async () => {
    const http = await serve(0, {});
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    close = () => http.close();
    s = await connectSession(url, ben, WebSocket as never);
    await s.call("cell.create", { name: "other" });
    const other = (await s.call("cells.list", {})).find((c) => c.label === "other")!.id;
    await s.call("cell.create", { name: "mid" });
    id = (await s.call("cells.list", {})).find((c) => c.label === "mid")!.id;
    await s.call("system.placeBlock", { item: (await s.call("system.items", {})).find((i) => i.name === "usb-led")!.item, contacts: true });
    await s.call("layout.start", { from: "blank", technology: "jlc-2layer-1.6mm", size: { w: 90, h: 90 } });
    await s.call("layout.placeCells", { at: { x: 45, y: 45 } });
    await s.call("cell.setRow", { row: { row: "swap", changes: { A1: { replace: other } } } });
    await s.call("cell.setRow", { row: { row: "without", basedOn: "swap", notFitted: ["A1"] } });
    // Another number isn't another cell.
    await s.call("cell.setRow", { row: { row: "number", changes: { A1: { fields: { MPN: "LED-2" } } } } });
    await s.call("cell.setRow", { row: { row: "same", changes: { A1: { replace: "usb-led" } } } });
  }, 60_000);
  afterAll(() => (s?.close(), close?.()));

  it("isn't written, naming the parts, until a person says to go on; not fitted or the same cell: nothing of it", { timeout: 60_000 }, async () => {
    const refused = await s.call("fab.jlc", { row: "swap" }).then(() => "", (e: Error) => e.message);
    expect(refused.startsWith(JLC_DRAWN_IN_PLACE)).toBe(true);
    for (const x of ["A1 is ", "the board has usb-led's layout in its place", "A1/D1", "A1/J1", "A1/R1"]) expect(refused).toContain(x);
    const r = await s.call("fab.jlc", { row: "swap", placeAsDrawn: true });
    expect(r.text).toContain("the board has usb-led's layout in its place");
    for (const row of ["without", "same", "number"]) expect((await s.call("fab.jlc", { row })).text).not.toContain("layout in its place");
  });

  it("goes by the cell whose layout is on the board, whichever the drawing has: as drawn is refused too", { timeout: 60_000 }, async () => {
    // The drawing gets the other cell; the board keeps usb-led's layout.
    const other = (await s.call("cells.list", {})).find((c) => c.label === "other")!.id;
    const block = Object.values(((await s.call("state.get", {}))!.project as Project).sheets).flatMap((d) => d.symbols).find((x) => x.fields["Reference"] === "A1")!;
    await s.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: block.uuid, name: "Zhinu_Item", value: other } }] as never, why: "test" });
    await expect(s.call("fab.jlc", {})).rejects.toThrow(/A1 is other here, but the board has usb-led's layout in its place/);
    // The config that has usb-led there is what the board has.
    expect((await s.call("fab.jlc", { row: "same" })).text).not.toContain("layout in its place");
    await s.call("undo", {} as never);
    expect((await s.call("fab.jlc", {})).text).not.toContain("layout in its place");
  });

  it("a block built as its own cell's config: which of the drawn parts JLC gets is said", { timeout: 60_000 }, async () => {
    const led = (await s.call("cells.list", {})).find((c) => c.label === "usb-led")!.id;
    await s.call("cell.setRow", { cell: led, row: { row: "full" } });
    await s.call("cell.setRow", { cell: led, row: { row: "dark", notFitted: ["D1"] } });
    await s.call("cell.setRow", { row: { row: "dark", changes: { A1: { config: "dark" } } } });
    expect((await s.call("fab.jlc", { row: "dark" })).text).toMatch(/A1 is built as usb-led's config dark, .*JLC gets the drawn parts for A1\/D1:/);
    expect((await s.call("fab.jlc", { row: "same" })).text).not.toContain("is built as");
  });

  it("a config's number stays with what it was given for; who writes it hears at once, and can say it was checked", { timeout: 60_000 }, async () => {
    const write = (config: string | undefined, confirm?: string[]) => s.call("cell.setRow", { row: { row: "kept", changes: { A1: { fields: { MPN: "LED-9" }, ...(config ? { config } : {}) } } }, ...(confirm ? { confirm } : {}) });
    expect((await write(undefined)).checks).toBeUndefined();
    expect((await write("dark")).checks).toEqual([expect.stringMatching(/^A1: its own config \(none\) → dark, but still ordered as MPN LED-9/)]);
    // Under another name of the field or in a new config it is the same number, and no surer.
    const copied = await s.call("cell.setRow", { row: { row: "copy", changes: { A1: { fields: { "Mfr P/N": "LED-9" }, config: "dark" } } } });
    expect(copied.checks).toEqual([expect.stringContaining("still ordered as Mfr P/N LED-9")]);
    // An agent's check counts, and is said; a person's settles it.
    const agent = await connectSession(url, { kind: "agent", id: "bot", model: "test-model", provider: "test" }, WebSocket as never);
    await agent.call("cell.open", { id });
    const checked = await agent.call("cell.setRow", { row: { row: "kept", changes: { A1: { fields: { MPN: "LED-9" }, config: "dark" } } }, confirm: ["A1"] });
    expect(checked.checks).toEqual(["A1: its number was checked by an agent (test-model), and no person has checked it yet"]);
    expect(checked.table!.rows.find((r) => r.row === "kept")!.changes!["A1"]!.givenFor!["MPN"]!.checked).toMatchObject({ kind: "agent", by: "test-model", at: expect.stringMatching(/^20/) });
    agent.close();
    expect((await write("dark")).checks).toHaveLength(1);
    const settled = await write("dark", ["A1"]);
    expect(settled.checks).toBeUndefined();
    expect(settled.table!.rows.find((r) => r.row === "kept")!.changes!["A1"]!.givenFor!["MPN"]!.checked).toMatchObject({ kind: "person", by: "Ben" });
    expect((await write("dark")).checks).toBeUndefined();
    // Nobody says by hand what a number was given for.
    await expect(s.call("cell.setRow", { row: { row: "forged", changes: { A1: { config: "dark", fields: { MPN: "LED-9" }, givenFor: { MPN: { value: "x", footprint: "" } } } } } })).rejects.toThrow(/leave it out/);
  });

  it("an agent can't say it: its person is asked, and no is no", { timeout: 60_000 }, async () => {
    const win = await connectSession(url, ben, WebSocket as never);
    const cards: PermissionRequest[] = [];
    win.on("chat", (e) => { const x = e as ChatEvent; if (x.type === "permission") cards.push(x.request); });
    await win.call("cell.open", { id });
    const agent = await connectSession(url, { kind: "agent", id: "bot", model: "test-model", provider: "test", onBehalfOf: "Ben" }, WebSocket as never, 5000, undefined, { follow: win.hello.connection });
    await agent.call("cell.open", { id });
    await expect(agent.call("fab.jlc", { row: "swap" })).rejects.toThrow(JLC_DRAWN_IN_PLACE);
    expect(cards).toEqual([]);
    const ask = async (answer: "allow" | "deny") => {
      const n = cards.length, done = agent.call("fab.jlc", { row: "swap", placeAsDrawn: true });
      done.catch(() => undefined);
      await expect.poll(() => cards.length, { timeout: 20_000 }).toBe(n + 1);
      expect(cards[n]).toMatchObject({ title: expect.stringContaining("config swap"), detail: expect.stringContaining("A1/D1") });
      await win.call("chat.permission", { id: cards[n]!.id, answer });
      return done;
    };
    await expect(ask("deny")).rejects.toThrow(/said no/);
    expect((await ask("allow")).text).toContain("the board has usb-led's layout in its place");
    // Nothing to ask where nothing is refused.
    await agent.call("fab.jlc", { row: "same", placeAsDrawn: true });
    expect(cards).toHaveLength(2);
    agent.close();
    win.close();
  });
});
