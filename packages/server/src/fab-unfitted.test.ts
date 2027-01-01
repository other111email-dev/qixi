/**
 * Parts marked "do not populate" in a JLC order (batch 49 item 10), through the session: the LED cell with its resistor
 * marked so in the schematic, ordered without a config and with one that also leaves the LED out.
 */
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { topCell } from "@zhinu/board";
import { LCSC_FIELDS } from "@zhinu/board/fab";
import { type Actor, connectSession, isOrderNumber, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";

const REPO = join(import.meta.dirname, "../../..");
const ws = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
cpSync(join(REPO, "fixtures/led/workspace"), ws, { recursive: true });
const hw = join(ws, "projects/usb-led/usb-led/hardware");
writeFileSync(join(hw, "layout/proposals.json"), "[]");
const sheet = JSON.parse(readFileSync(join(hw, "sheets/usb-led.json"), "utf8")) as { symbols: { fields: Record<string, string>; dnp: boolean }[] };
sheet.symbols.find((x) => x.fields["Reference"] === "R1")!.dnp = true;
writeFileSync(join(hw, "sheets/usb-led.json"), JSON.stringify(sheet));
process.env.ZHINU_KB = ws;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "layout,fab";

const ben: Actor = { kind: "human", id: "Ben" };
let close: () => void, s: SessionClient;
beforeAll(async () => {
  const http = await serve(0, {});
  close = () => http.close();
  s = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
  await s.call("cell.open", { id: (await s.call("cells.list", {})).find((c) => c.id.includes("usb-led"))!.id });
}, 60_000);
afterAll(() => close?.());

const order = async (row?: string, more: { excludeDnp?: boolean } = {}) => {
  const r = await s.call("fab.jlc", { ...(row ? { row } : {}), ...more });
  const lists = ["BOM", "CPL"].map((k) => {
    const text = readFileSync(join(r.dir, r.files.find((f) => f.includes(k))!), "utf8");
    return ["D1", "J1", "R1"].filter((n) => new RegExp(`(^|[",])${n}($|[",])`, "m").test(text));
  });
  return { lists, unfitted: r.unfitted, notInConfig: r.notInConfig, markedOnBoardOnly: r.markedOnBoardOnly, text: r.text };
};

it("leaves them out of the parts list and the placement file, with a config and without, and names them", { timeout: 60_000 }, async () => {
  const plain = await order();
  expect(plain.lists).toEqual([["D1", "J1"], ["D1", "J1"]]);
  expect(plain.unfitted).toEqual(["R1"]);
  expect(plain.text).toContain('Marked "do not populate", so neither ordered nor placed: R1');

  await s.call("cell.setRow", { row: { row: "dark", notFitted: ["D1"] } });
  const dark = await order("dark");
  expect(dark.lists).toEqual([["J1"], ["J1"]]);
  // Each by who says so.
  expect([dark.unfitted, dark.notInConfig]).toEqual([["R1"], ["D1"]]);
  expect(dark.text).toContain("Left out by the config (not fitted in it, or replaced with none): D1");
  // Marked parts ordered all the same, as the one rule may say one day: the config's are still left out.
  const all = await order("dark", { excludeDnp: false });
  expect(all.lists).toEqual([["J1", "R1"], ["J1", "R1"]]);
  expect([all.unfitted, all.notInConfig]).toEqual([[], ["D1"]]);
});

it("a config's parts are ordered as what they are: no number of the drawn part's, its own value, and what to check is said", { timeout: 60_000 }, async () => {
  const lines = async (row: string) => {
    const r = await s.call("fab.jlc", { row });
    const line = readFileSync(join(r.dir, r.files.find((f) => f.includes("BOM"))!), "utf8").split("\r\n").find((l) => /(^|[",])D1($|[",])/.test(l))!.split(",");
    return { value: line[0], lcsc: line.at(-1), numbers: r.numbers, text: r.text };
  };
  // The LCSC number is on the schematic and on the board (as Update PCB leaves it).
  const d1 = Object.values((await s.call("state.get", {}))!.project.sheets).flatMap((x) => x.symbols).find((x) => x.fields["Reference"] === "D1")!;
  await s.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: d1.uuid, name: "LCSC", value: "C1001" } }] });
  const l = (await s.call("layout.get", {})).layout!, on = topCell(l).instances.find((i) => i.name === "D1")!;
  await s.call("layout.edit", { ops: [{ op: "command", command: { op: "set_instance", cell: l.top, name: "D1", instance: { ...on, pcb: { ...on.pcb!, fields: { ...on.pcb!.fields, LCSC: "C1001" } } } } }] as never });

  await s.call("cell.setRow", { row: { row: "blue", changes: { D1: { fields: { Value: "BLUE" } } } } });
  const blue = await lines("blue");
  expect([blue.value, blue.lcsc]).toEqual(["BLUE", "C1001"]);
  expect(blue.numbers).toHaveLength(1);
  expect(blue.text).toContain("still ordered as LCSC C1001");

  await s.call("cell.setRow", { row: { row: "other", changes: { D1: { fields: { Value: "BLUE", MPN: "LED-BLUE" } } } } });
  const other = await lines("other");
  expect([other.value, other.lcsc, other.numbers]).toEqual(["BLUE", "", ["D1: another part than before, so LCSC C1001 was left out: give the config its own if you order by it"]]);

  await s.call("cell.setRow", { row: { row: "own", changes: { D1: { fields: { Value: "BLUE", LCSC: "C2002" } } } } });
  expect((await lines("own")).lcsc).toBe("C2002");
});

it("every name JLC's files read a number from is one a config takes away", () => {
  expect(LCSC_FIELDS.filter((f) => !isOrderNumber(f))).toEqual([]);
});

it("a mark on the board that the schematic doesn't have is ordered, and named", { timeout: 60_000 }, async () => {
  const l = (await s.call("layout.get", {})).layout!, d1 = topCell(l).instances.find((i) => i.name === "D1")!;
  await s.call("layout.edit", { ops: [{ op: "command", command: { op: "set_instance", cell: l.top, name: "D1", instance: { ...d1, pcb: { ...d1.pcb!, dnp: true } } } }] as never });
  const r = await order();
  expect(r.lists).toEqual([["D1", "J1"], ["D1", "J1"]]);
  expect([r.unfitted, r.markedOnBoardOnly]).toEqual([["R1"], ["D1"]]);
  expect(r.text).toContain('Marked "do not populate" on the board, not in the schematic: ordered: D1');
  s.close();
});
