/** Where a cell's breadboard stands in its own assembly, and which part of it the servo is (batch 47 item 3): `wiring.place` over the shipped example Knob arm. */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, computeNetlist } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { newKbFiles } from "@zhinu/kb";
import { afterAll, beforeAll, expect, test } from "vitest";
import { wiringHandlers } from "./wiring-host.ts";
import { checkWiring } from "./wiring.ts";

const ROOT = join(import.meta.dirname, "../../../.."), EXAMPLE = join(ROOT, "fixtures/examples/knob-arm");
const ben = { actor: { kind: "human", id: "Ben" } as Actor };
const shipped = JSON.parse(readFileSync(join(EXAMPLE, "place.json"), "utf8")) as { at: [number, number, number]; turn: number; parts: Record<string, { instance: string }> };
let kb: string, h: ReturnType<typeof wiringHandlers>, told = 0;
const file = () => join(kb, "projects/knob-arm/knob-arm/views/breadboard/place.json");
const M1 = () => h["wiring.get"]({}, ben).parts.find((p) => p.ref === "M1")!;
const servo = shipped.parts["M1"]!.instance;
const place = (p: Parameters<(typeof h)["wiring.place"]>[0]["place"]) => { const b = h["wiring.get"]({}, ben).placeHash; return h["wiring.place"]({ place: p, ...(b ? { baseHash: b } : {}) }, ben); };

beforeAll(async () => {
  kb = mkdtempSync(join(tmpdir(), "wiring-place-"));
  for (const [p, t] of Object.entries(newKbFiles("Example"))) { mkdirSync(join(kb, p, ".."), { recursive: true }); writeFileSync(join(kb, p), t); }
  const project = join(kb, "projects/knob-arm"), cell = join(project, "knob-arm");
  mkdirSync(join(cell, "views/schematic"), { recursive: true });
  writeFileSync(join(cell, "README.md"), "---\nid: knob-arm\nkind: cell\nschemaVersion: 3\ntitle: Knob arm\n---\n");
  cpSync(join(EXAMPLE, "parts"), project, { recursive: true });
  cpSync(join(EXAMPLE, "views/assembly"), join(cell, "views/assembly"), { recursive: true });
  const dir = join(ROOT, "fixtures/kicad/knob_arm"), state = await importKicadSchematic("knob_arm.kicad_sch", (f) => Promise.resolve(readFileSync(join(dir, f), "utf8")));
  const netlist = computeNetlist(state);
  h = wiringHandlers({ project: () => state, netlist: () => netlist, dir: () => join(cell, "views/schematic"), kb: () => kb, changed: () => told++ });
});
afterAll(() => rmSync(kb, { recursive: true, force: true }));

test("the servo is the assembly's own: its cell on the breadboard too, and one of it", () => {
  // A plain one until someone says so: this knowledge base has no library.
  expect(M1().shape).toBeUndefined();
  const v = place({ at: shipped.at, turn: 0, parts: { M1: servo } });
  expect(v.place).toMatchObject({ at: shipped.at, parts: { M1: { instance: servo } }, saved: { by: { id: "Ben" } } });
  expect(v.parts.find((p) => p.ref === "M1")!.shape).toMatchObject({ cell: "knob-arm-servo", title: "Servo" });
  expect(checkWiring(v.wiring, v.parts)).toEqual([]);
  expect(told).toBe(1);
  // Everything else is as it was.
  expect(v.wiring.wires.length).toBe(h["wiring.get"]({ fresh: true }, ben).wiring.wires.length);
});

test("what can't be is refused in words, and changes nothing", () => {
  const was = readFileSync(file(), "utf8"), at = shipped.at, turn = 0, arm = servo.replace(/servo$/, "arm");
  expect(() => place({ at, turn, parts: { RV1: servo } })).toThrow(/RV1 stands on the breadboard: only a servo/);
  expect(() => place({ at, turn, parts: { M7: servo } })).toThrow(/M7 isn't in the schematic/);
  expect(() => place({ at, turn, parts: { M1: "gone" } })).toThrow(/no part "gone" \(it has .*Servo/);
  expect(() => place({ at, turn, parts: { M1: arm } })).toThrow(/Arm doesn't say where its wires go/);
  expect(() => place({ at: [NaN, 0, 0], turn, parts: {} })).toThrow();
  expect(readFileSync(file(), "utf8")).toBe(was);
});

test("a servo that is gone from the assembly is drawn beside the breadboard, and said; a newer file isn't touched; null takes it away", () => {
  const good = readFileSync(file(), "utf8");
  writeFileSync(file(), good.replace(servo, "gone"));
  const v = h["wiring.get"]({}, ben);
  expect(v.notes.join()).toMatch(/M1 is drawn beside the breadboard, not in the assembly/);
  // The link stays, and a move while that part can't be read keeps it.
  expect(v).toMatchObject({ unplaced: ["M1"], place: { parts: { M1: { instance: "gone" } } } });
  expect(place({ at: [1, 2, 3], turn: 0, parts: { M1: "gone" } }).place).toMatchObject({ at: [1, 2, 3], parts: { M1: { instance: "gone" } } });
  // Only by one who read what is there.
  expect(() => h["wiring.place"]({ place: null }, ben)).toThrow(/read it first/);
  expect(() => h["wiring.place"]({ place: null, baseHash: "0000" }, ben)).toThrow(/changed since you read it/);
  writeFileSync(file(), good.replace('"schemaVersion": 1', '"schemaVersion": 2'));
  expect(h["wiring.get"]({}, ben)).toMatchObject({ notes: expect.arrayContaining([expect.stringMatching(/written by a newer Qixi/)]) });
  expect(() => place(null)).toThrow(/newer Qixi/);
  // One that can't be read is kept beside the new one.
  writeFileSync(file(), "not json");
  expect(place({ at: shipped.at, turn: 0, parts: { M1: servo } }).place).toMatchObject({ parts: { M1: { instance: servo } } });
  const beside = readdirSync(join(file(), "..")).filter((n) => n.startsWith("place.unread-"));
  expect(beside.map((n) => readFileSync(join(file(), "..", n), "utf8"))).toEqual(["not json"]);
  expect(place(null).place).toBeUndefined();
  expect(existsSync(file())).toBe(false);
});
