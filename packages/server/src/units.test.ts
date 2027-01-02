/**
 * Board and assembly records in a session (D0115): records and logs in the
 * workspace's production/units/, written through the knowledge base engine; installs
 * checked against the system design's blocks.
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { unitHome } from "@zhinu/kb-host";
import { SERIAL_CONFIG_PATH } from "@zhinu/kb-zhinu";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "units,system"; // the add-on(s) under test (D0127)
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "units-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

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

it("records assemblies and boards, swaps a board between assemblies, logs rework with provenance", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  await s.call("cell.importNetlist", { another: true, name: "mainboard", text: part("J1", "Conn") + part("U1", "MCU") + net("VBAT", "J1-1", "U1-1") });
  await s.call("cell.importNetlist", { another: true, name: "motorboard", text: part("J5", "Conn") + part("U9", "DRV") + net("VIN", "J5-1", "U9-1") });
  await s.call("cell.create", { name: "robot" });
  await s.call("system.placeBlock", { item: "projects/mainboard/mainboard/views/schematic" });
  await s.call("system.placeBlock", { item: "projects/motorboard/motorboard/views/schematic" });

  const r1 = await s.call("units.create", { type: "assembly", prefix: "R-" });
  const r2 = await s.call("units.create", { type: "assembly", prefix: "R-" });
  expect([r1.serial, r2.serial]).toEqual(["R-0001", "R-0002"]);
  const mb = await s.call("units.create", { type: "board", serial: "MB-7", item: "projects/mainboard/mainboard/views/schematic", revision: "B" });
  const motor = await s.call("units.create", { type: "board", serial: "MOT-1", item: "projects/motorboard/motorboard/views/schematic" });
  await expect(s.call("units.create", { type: "board", serial: "MB-7" })).rejects.toThrow(/already/);

  const r = await s.call("units.get", { serial: "R-0001" });
  expect(r.record.item).toBe("projects/robot/robot/views/schematic");
  expect(r.slots.map((x) => `${x.slot}=${x.name}`)).toEqual(["A1=mainboard", "A2=motorboard"]);
  // The slot takes the main board's design, not the motor board's.
  await expect(s.call("units.install", { parent: "R-0001", slot: "A1", child: motor.serial })).rejects.toThrow(/takes projects\/mainboard\/mainboard/);
  await s.call("units.install", { parent: "R-0001", slot: "A1", child: mb.serial });
  await expect(s.call("units.install", { parent: "R-0002", slot: "A1", child: "MB-7" })).rejects.toThrow(/R-0001 A1/);
  // Moved: removed from R-0001 and installed in R-0002, in one call.
  const moved = await s.call("units.install", { parent: "R-0002", slot: "A1", child: "MB-7", move: true });
  expect(moved.message).toContain("taken out of R-0001 A1");

  // An agent logs a bodge for its person.
  await bot.call("units.log", { serial: "MB-7", event: { kind: "rework", action: "wire", from: "U1.3", to: "J1.2", text: "missing pull-up" } });
  await s.call("units.log", { serial: "MB-7", event: { kind: "status", status: "working" } });

  const board = await s.call("units.get", { serial: "MB-7" });
  expect(board.installedIn).toEqual({ parent: "R-0002", slot: "A1" });
  expect(board.timeline.map((e) => `${e.kind}@${e.unit}`)).toEqual(["install@R-0001", "remove@R-0001", "install@R-0002", "rework@MB-7", "status@MB-7"]);
  expect(board.asBuilt[0]).toMatchObject({ kind: "rework", by: "Ben", model: "test-model" });
  expect(board.text).toContain("wire U1.3 → J1.2");
  expect((await s.call("units.list", { query: { rework: "U1" } })).map((u) => u.serial)).toEqual(["MB-7"]);
  expect((await s.call("units.list", {})).find((u) => u.serial === "MB-7")).toMatchObject({ status: "working", installedIn: { parent: "R-0002", slot: "A1" }, rework: 1 });

  // On disk: the knowledge base's own files, with provenance; the write metrics saw the agent.
  const ws = process.env.ZHINU_KB!;
  // A unit lives with its cell (v6): <cell>/production/units/<serial>/; an assembly with its system cell.
  const home = unitHome(ws, "MB-7")!;
  expect(home).toBe("projects/mainboard/mainboard/production/units/MB-7");
  expect(unitHome(ws, "R-0001")).toBe("projects/robot/robot/production/units/R-0001");
  expect(readFileSync(join(ws, home, "record.md"), "utf8")).toMatch(/kind: unit[\s\S]*serial: MB-7/);
  const log = readFileSync(join(ws, home, "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { provenance: { origin: string } });
  expect(log[0]!.provenance.origin).toBe("ai");
  expect(existsSync(join(ws, "projects/mainboard/mainboard/production/units/README.md"))).toBe(true);
  const about = await s.call("kb.about", { ref: "unit:MB-7" });
  expect(about.groups.map((g) => g.kind)).toEqual(["install", "remove", "rework", "status"]);
  s.close();
  bot.close();
});

it("as-built: marks placed on the design, nets with the bodge, the same rework on another unit, scans and the traveler (D0119)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  await s.call("cell.importNetlist", { another: true, name: "sensorboard", text: part("U3", "MCU") + part("R12", "10k") + part("R5", "10k") + net("SENSE", "U3-7", "R5-2") + net("PULL", "R12-1", "R5-1") + net("GND", "R12-2", "U3-1") });
  const item = "projects/sensorboard/sensorboard/views/schematic";
  await s.call("units.create", { type: "board", serial: "SB-0001", item });
  await s.call("units.create", { type: "board", serial: "SB-0002", item });
  await s.call("units.create", { type: "board", serial: "SB-0003", item });
  await s.call("units.create", { type: "board", serial: "OTHER-1", item: "projects/mainboard/mainboard/views/schematic" });
  await s.call("units.log", { serial: "SB-0001", event: { kind: "rework", action: "wire", from: "U3.7", to: "R12.1", text: "pull-up path" } });
  await s.call("units.log", { serial: "SB-0001", event: { kind: "rework", action: "value", ref: "R5", value: "4k7", text: "erratum 3" } });

  const a = await s.call("units.asBuilt", { serial: "SB-0001", nets: true, pin: "R12.1", trace: { from: "U3.7", to: "R12.1" } });
  expect(a.marks.map((m) => m.label)).toEqual(["bodge U3.7 → R12.1", "R5: 4k7 (was 10k)"]);
  expect(a.marks[0]).toMatchObject({ by: "Ben", from: { kind: "pin", ref: "U3" }, to: { kind: "pin", ref: "R12" } });
  expect(a.nets?.changes[0]!.text).toContain("joined into");
  expect(a.pin).toContain("On SB-0001, R12.1 is on net SENSE");
  expect(a.trace?.result?.steps.length).toBeGreaterThan(0);
  // The design itself is not changed by any of it.
  expect((await s.call("units.asBuilt", { serial: "SB-0002", nets: true })).marks).toEqual([]);

  const who = await s.call("units.withRework", { target: "R12" });
  expect(who.units.map((u) => u.serial)).toEqual(["SB-0001"]);
  expect(who.units[0]!.events[0]!.line).toContain("wire U3.7 → R12.1");
  const id = who.units[0]!.events[0]!.id;

  // Only a person applies the same rework elsewhere; the design must match.
  await expect(bot.call("units.applyRework", { from: "SB-0001", id, to: ["SB-0002"] })).rejects.toThrow(/Only a person/);
  await expect(s.call("units.applyRework", { from: "SB-0001", id, to: ["OTHER-1"] })).rejects.toThrow(/not projects\/sensorboard\/sensorboard/);
  const done = await s.call("units.applyRework", { from: "SB-0001", id, to: ["SB-0002", "SB-0003"] });
  expect(done.applied.map((x) => x.serial)).toEqual(["SB-0002", "SB-0003"]);
  expect((await s.call("units.withRework", { target: "U3.7" })).units.map((u) => u.serial)).toEqual(["SB-0001", "SB-0002", "SB-0003"]);
  expect((await s.call("units.get", { serial: "SB-0002" })).asBuilt[0]).toMatchObject({ action: "wire", by: "Ben", text: expect.stringContaining("same as SB-0001") });

  // Scans: plain, prefixed by the workspace's config, unknown (offered, then created from the design).
  expect((await s.call("units.scan", { raw: "SB-0002" })).resolution).toMatchObject({ found: true, serial: "SB-0002" });
  await expect(bot.call("units.config", { set: { prefix: "SB-" } })).rejects.toThrow(/Only a person/);
  expect(await s.call("units.config", { set: { prefix: "SB-", pattern: "/u/([A-Z0-9-]+)" } })).toEqual({ prefix: "SB-", pattern: "/u/([A-Z0-9-]+)" });
  // Shared settings (Qixi Q0005): _kb/units.md.
  expect(readFileSync(join(process.env.ZHINU_KB!, SERIAL_CONFIG_PATH), "utf8")).toMatch(/serial_prefix: "?SB-"?/);
  const pref = await s.call("units.scan", { raw: "0003" });
  expect(pref.resolution).toMatchObject({ found: true, serial: "SB-0003" });
  expect((await s.call("units.scan", { raw: "https://t.example/u/SB-0001" })).resolution).toMatchObject({ found: true, serial: "SB-0001" });
  // An unknown serial that looks like this workspace's (prefix SB-) is offered; a traveler number that doesn't is not.
  const unknown = await s.call("units.scan", { raw: "SB-0077" });
  expect(unknown).toMatchObject({ resolution: { found: false, serial: "SB-0077", creatable: true } });
  expect(unknown.message).toContain("Create it");
  expect((await s.call("units.scan", { raw: "TRV-1001" })).resolution).toMatchObject({ found: false, creatable: false });
  const made = await s.call("units.create", { type: "board", serial: "SB-0077" });
  expect((await s.call("units.scan", { raw: "SB-0077" })).resolution).toMatchObject({ found: true, serial: made.serial });

  // The traveler: serial as text and QR code, and the rework in effect.
  const t = await s.call("units.traveler", { serial: "SB-0001" });
  expect(t.html).toContain("<svg");
  expect(t.html).toContain("SB-0001");
  expect(t.html).toContain("wire U3.7 → R12.1");
  await expect(s.call("units.traveler", { serial: "NOPE" })).rejects.toThrow(/No unit/);

  // Which units have this: "VIN" and "/VIN" are one net, and rework on a pin of the net counts.
  const sense = await s.call("units.withRework", { target: "/SENSE" });
  expect(sense.units.map((u) => u.serial)).toEqual(["SB-0001", "SB-0002", "SB-0003"]); // U3.7 is on SENSE
  expect((await s.call("units.withRework", { target: "SENSE" })).units).toHaveLength(3);
  // Applying again: the source and units that already have it are skipped, nothing is written twice.
  const again = await s.call("units.applyRework", { from: "SB-0001", id, to: ["SB-0001", "SB-0002"] });
  expect(again.applied).toEqual([]);
  expect(again.message).toContain("already has it");
  // A cut whose `to` is a net takes the pin in `from` off.
  await s.call("units.log", { serial: "SB-0003", event: { kind: "rework", action: "cut", from: "R5.2", to: "SENSE", text: "cut" } });
  expect((await s.call("units.asBuilt", { serial: "SB-0003", nets: true })).nets?.changes.map((c) => c.text)).toContain("cut: R5.2 taken off SENSE");
  // The open design isn't the unit's: said so. Marks still list the rework.
  const other = await s.call("units.asBuilt", { serial: "OTHER-1" });
  expect(other.designMismatch ?? "").toMatch(/built from projects\/mainboard\/mainboard\/views\/schematic/);
  await s.call("units.log", { serial: "OTHER-1", event: { kind: "rework", action: "value", ref: "R1", value: "1k", text: "x" } });
  expect((await s.call("units.asBuilt", { serial: "OTHER-1" })).marks.map((m) => m.action)).toEqual(["value"]);
});

it("units asked for at the same moment from one window each get a serial of their own", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.importNetlist", { another: true, name: "samemoment", text: part("J1", "Conn") + net("V", "J1-1") });
  const item = "projects/samemoment/samemoment/views/schematic";
  const made = await Promise.all(Array.from({ length: 6 }, (_, i) => s.call("units.create", { type: "board", prefix: "SM-", item, title: `board ${i}` })));
  expect(made.map((m) => m.serial)).toEqual(["SM-0001", "SM-0002", "SM-0003", "SM-0004", "SM-0005", "SM-0006"]);
  const units = (await s.call("units.list", {})).filter((u) => u.serial.startsWith("SM-"));
  expect(units.map((u) => u.title)).toEqual(["board 0", "board 1", "board 2", "board 3", "board 4", "board 5"]);

  // From two windows, each sending several.
  const other = await connectSession(url, agent, WebSocket as never);
  const both = await Promise.all([s, other, s, other].map((w) => w.call("units.create", { type: "board", prefix: "TW-", item })));
  expect(both.map((m) => m.serial).sort()).toEqual(["TW-0001", "TW-0002", "TW-0003", "TW-0004"]);
  other.close();

  // The same serial twice: one is made, the other is told, and the first one's record stays.
  const twice = await Promise.allSettled(["first", "second"].map((title) => s.call("units.create", { type: "board", serial: "SM-X", item, title })));
  expect(twice.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
  expect(String((twice[1] as PromiseRejectedResult).reason)).toMatch(/already/);
  expect((await s.call("units.get", { serial: "SM-X" })).record.title).toBe("first");

  // One that is refused doesn't hold up the next; the cell open when it was asked for is the unit's, not the one opened after.
  const [bad, good] = await Promise.allSettled([
    s.call("units.create", { type: "board", serial: "not a serial" }),
    s.call("units.create", { type: "board", prefix: "SM-" }),
    s.call("cell.create", { name: "openedafter" }),
  ]);
  expect(bad!.status).toBe("rejected");
  expect(good).toMatchObject({ status: "fulfilled", value: { serial: "SM-0007" } });
  expect((await s.call("units.get", { serial: "SM-0007" })).record.item).toBe(item);
  s.close();
}, 30000);
