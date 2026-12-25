/**
 * Whether the breadboard can be built as drawn (batch 46 item 5): the findings of docs/batch-46-reports/review-45-b.md,
 * every part of the hobby kit, and the boards that plug in. `buildable` looks at the drawing with its own eyes: it reads
 * holes and legs from the connection points and knows nothing of how the layout was made.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, boardOfPart, type Connect, type NetlistResult, PLUGGED_BOARDS, type PluggedBoardId, type Project, type Wiring, type WiringPart, WiredNets, wiredPicked, wiredWords } from "@zhinu/core";
import { afterEach, expect, test } from "vitest";
import { BOARDS } from "../../../../scripts/hobby-parts/boards.ts";
import { PARTS } from "../../../../scripts/hobby-parts/parts.ts";
import { boardConnect, breadboardConnect, checkWiring, layOut, placePoint, unoConnect, wiringParts, wrongEnds } from "./wiring.ts";
import { wiringHandlers } from "./wiring-host.ts";
import { libraryShapes, withShape } from "./wiring-shapes.ts";

type Pin = [number: string, name: string, net?: string];
interface P { ref: string; lib: string; value?: string; pins: Pin[] }

/** A schematic of these parts, and its nets. */
function circuit(...parts: P[]): { project: Project; netlist: NetlistResult } {
  const libSymbols = Object.fromEntries(parts.map((p) => [`${p.lib}#${p.ref}`, { libId: p.lib, fields: { Value: p.value ?? "" }, pins: p.pins.map(([number, name]) => ({ number, name })) }]));
  const symbols = parts.map((p) => ({ uuid: `u-${p.ref}`, libId: `${p.lib}#${p.ref}`, fields: { Value: p.value ?? "" }, annotations: [{ path: "/r", reference: p.ref }] }));
  const doc = { file: "t.kicad_sch", uuid: "r", sheets: [], symbols: symbols.map((s) => ({ ...s, libId: s.libId })), libSymbols };
  const nets = new Map<string, { ref: string; pin: string }[]>();
  for (const p of parts) for (const [pin, , net] of p.pins) if (net) nets.set(net, [...(nets.get(net) ?? []), { ref: p.ref, pin }]);
  return { project: { rootFile: doc.file, sheets: { [doc.file]: doc } } as unknown as Project, netlist: { nets: [...nets].map(([name, nodes]) => ({ name, nodes })) } as unknown as NetlistResult };
}
const partsOf = (...parts: P[]) => { const c = circuit(...parts); return wiringParts(c.project, c.netlist); };

const R = (ref: string, a?: string, b?: string): P => ({ ref, lib: "Device:R", value: "1k", pins: [["1", "~", a], ["2", "~", b]] });
/** An Uno with these nets on its pins. */
const uno = (on: Record<string, string>): P => {
  const names: [string, string][] = [["1", "NC"], ["2", "IOREF"], ["3", "~{RESET}"], ["4", "3V3"], ["5", "+5V"], ["6", "GND"], ["7", "GND"], ["8", "VIN"], ...Array.from({ length: 6 }, (_, i) => [String(9 + i), `A${i}`] as [string, string]), ...Array.from({ length: 14 }, (_, i) => [String(15 + i), i === 0 ? "D0/RX" : i === 1 ? "D1/TX" : `D${i}`] as [string, string]), ["29", "GND"], ["30", "AREF"]];
  return { ref: "A1", lib: "MCU_Module:Arduino_UNO_R3", value: "Arduino_UNO_R3", pins: names.map(([n, name]) => [n, name, on[n] ?? on[name.replace(/^\+|~\{|\}/g, "").split("/")[0]!]]) };
};
/** A plugged board as a symbol whose pins are the header's, in its order. */
const LIB: Record<PluggedBoardId, [string, string]> = { nano: ["MCU_Module:Arduino_Nano_v3.x", "Arduino_Nano_v3.x"], "esp32-devkitc-v4": ["mine:ESP32-DevKitC-V4", "ESP32-DevKitC V4"], "nucleo-l432kc": ["mine:NUCLEO-L432KC", "NUCLEO-L432KC"], pico: ["MCU_Module:RaspberryPi_Pico", "RaspberryPi_Pico"] };
const board = (id: PluggedBoardId, on: Record<string, string>): P => ({ ref: "A1", lib: LIB[id][0], value: LIB[id][1], pins: PLUGGED_BOARDS[id].pins.map((p) => [String(p.number), p.point.replace(/^(GND|RESET)\d$/, "$1"), on[p.point]]) });

/** What stops someone from building it as drawn: a leg in no hole, two things in one hole, a wire in a covered hole, two nets on a strip. */
function buildable(w: Wiring, parts: WiringPart[]): string[] {
  const out: string[] = [], by = new Map(parts.map((p) => [p.ref, p])), bb = w.parts.find((p) => by.get(p.ref)?.kind === "breadboard")!;
  const holes = Object.entries(by.get(bb.ref)!.connect.points).map(([n, q]) => ({ n, at: placePoint(bb.at, bb.turn, q.at) }));
  const row = (h: string) => (/[+-]/.test(h) ? h.replace(/\d+$/, "") : `${h[0]! <= "e" ? "L" : "U"}${h.slice(1)}`);
  const inHole = new Map<string, string>(), onRow = new Map<string, Map<string, string>>();
  const put = (hole: string, what: string) => { if (inHole.has(hole)) out.push(`${hole}: ${inHole.get(hole)} and ${what}`); inHole.set(hole, what); };
  for (const p of w.parts) {
    const i = by.get(p.ref)!;
    if (i.kind === "breadboard" || i.kind === "servo" || (i.kind === "board" && i.board === "uno")) continue;
    // Every leg, wired or not; names of one place are one leg.
    const places = new Map(Object.entries(i.connect.points).map(([n, q]) => [q.at.join(), { n, at: placePoint(p.at, p.turn, q.at) }]));
    const same = new Map<string, string>();
    for (const l of places.values()) {
      const h = holes.find((k) => Math.hypot(k.at[0] - l.at[0], k.at[1] - l.at[1]) < 1);
      if (!h) { out.push(`${p.ref} leg ${l.n} is in no hole`); continue; }
      put(h.n, `${p.ref} leg ${l.n}`);
      const contact = i.kind === "button" ? l.n.replace(/b$/, "") : l.n, k = row(h.n), other = same.get(k);
      if (other !== undefined && other !== contact) out.push(`${p.ref} legs ${other} and ${contact} share ${k}`);
      same.set(k, contact);
      const net = i.pins.find((q) => i.connect.points[q.point]?.at.join() === i.connect.points[l.n]!.at.join())?.net;
      if (net === undefined) continue;
      const m = onRow.get(k) ?? new Map<string, string>();
      m.set(net, `${p.ref} leg ${l.n}`);
      onRow.set(k, m);
    }
    const def = i.kind === "board" ? PLUGGED_BOARDS[i.board as PluggedBoardId] : undefined;
    if (def) {
      const [x0, y0, x1, y1] = def.outline, a = placePoint(p.at, p.turn, [x0, y0, 0]), c = placePoint(p.at, p.turn, [x1, y1, 0]);
      for (const x of w.wires) for (const e of [x.from, x.to]) {
        const h = e.ref === bb.ref && holes.find((k) => k.n === e.point);
        if (h && h.at[0] > Math.min(a[0], c[0]) && h.at[0] < Math.max(a[0], c[0]) && h.at[1] > Math.min(a[1], c[1]) && h.at[1] < Math.max(a[1], c[1])) out.push(`${e.point} is under ${p.ref}`);
      }
    }
  }
  for (const [k, m] of onRow) if (m.size > 1) out.push(`${k}: ${[...m.values()].join(" and ")}`);
  for (const x of w.wires) for (const e of [x.from, x.to]) put(`${e.ref === bb.ref ? "" : `${e.ref} `}${e.point}`, `a wire of ${x.net}`);
  return out;
}
/** Laid out: the arrangement, everything on it, and what the check says. */
function laid(parts: WiringPart[], bb?: Connect) {
  const l = layOut(parts, bb ? (c) => (c === 30 ? bb : breadboardConnect(c)) : undefined), all = [...parts, l.breadboard], differs = checkWiring(l.wiring, all);
  // What Qixi lays out itself it also takes back.
  if (!differs.length) expect(wrongEnds(l.wiring, all)).toEqual([]);
  return { ...l, all, differs, stops: buildable(l.wiring, all) };
}
const wiresOf = (w: Wiring, net: string) => w.wires.filter((x) => x.net === net).map((x) => [x.from, x.to].map((e) => `${e.ref}.${e.point}`));

// ---------- The findings ----------

const SERVO = (s: string): P => ({ ref: "M1", lib: "Motor:Motor_Servo", value: "Servo", pins: [["1", "PWM", s], ["2", "+", "+5V"], ["3", "-", "GND"]] });
const FIRST = { nano: "D9", "esp32-devkitc-v4": "IO25", "nucleo-l432kc": "D9", pico: "GP2" } as const;
test.each(Object.keys(FIRST) as PluggedBoardId[])("batch 47, 1b: a servo with a plugged %s: the layout by rule can be kept, and written back", (id) => {
  const b = PLUGGED_BOARDS[id];
  for (const g of b.ground) {
    const h = host(circuit(board(id, { [g]: "GND", [b.five[0]!]: "+5V", [FIRST[id]]: "S" }), SERVO("S")));
    const v = h.get();
    expect(v.differs, g).toBeUndefined();
    const kept = h.write(v.wiring);
    expect(kept.kept).toBe(true);
    expect(h.write(h.get().wiring, kept.hash).kept).toBe(true);
  }
});

test("batch 47, 1b: the ESP32's 5V and IO18 are in opposite rows, so a servo on both fits no single breadboard: said, with what to do", () => {
  const { parts } = partsOf(board("esp32-devkitc-v4", { GND: "GND", "5V": "+5V", IO18: "S" }), SERVO("S")), l = laid(parts);
  expect(l.differs.join()).toMatch(/isn't joined to the rest of the net here/);
  expect(l.notes.join()).toMatch(/covers every hole beside IO18.*Use pins of its other row, or two breadboards/);
});

test.each(["6", "7", "29"])("batch 47, 1b: an Uno with only its ground pin %s wired: the socket in use is that pin", (n) => {
  const h = host(circuit(uno({ [n]: "GND", D9: "S" }), R("R1", "S", "GND"))), v = h.write(h.get().wiring);
  const wire = v.wiring.wires.find((w) => w.net === "GND" && w.from.ref === "A1")!, nets = new WiredNets(v);
  expect(nets.pinAt("A1", wire.from.point).pin?.number).toBe(n);
  expect(wiredWords(v, nets, { kind: "pin", ref: "A1", point: wire.from.point })).toMatchObject({ net: "GND" });
  // Picked in the schematic, the wired pin marks the socket the wire is in; one that isn't wired marks its own socket.
  const points = (pin: string) => wiredPicked(v, nets, [{ type: "pin", id: "u-A1", pin, path: "/r" }]).points.map((p) => p.point);
  expect(points(n)).toContain(wire.from.point);
  expect(points(n === "6" ? "7" : "6")).toHaveLength(1);
});

test("batch 47, 1b: the Nucleo's joined A4 and D4: the socket not wired says the net of the one that is", () => {
  const { parts } = partsOf(board("nucleo-l432kc", { GND: "GND", A4: "S" }), R("R1", "S", "GND")), l = laid(parts), v = { wiring: l.wiring, parts: l.all };
  expect(new WiredNets(v).pinAt("A1", "D4").pin?.net).toBe("S");
});

test("1: a chip whose symbol leaves pins out keeps every number at its own leg, in a package with all of them", () => {
  // The 4050: 14 pins, no 13 and 16. The 74LS20: no 3 and 11. And names that are digits.
  for (const [numbers, legs] of [[[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15], 16], [[1, 2, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14], 14]] as const) {
    const { parts, notes } = partsOf(uno({ "5V": "+5V", GND: "GND" }), { ref: "U9", lib: "4xxx:40xx", pins: numbers.map((n) => [String(n), "~", `N${n}`] as Pin) }, ...numbers.map((n) => R(`R${n}`, `N${n}`, "GND")));
    const u = parts.find((p) => p.ref === "U9")!;
    expect(u.pins.map((q) => q.point)).toEqual(numbers.map(String));
    expect(Object.keys(u.connect.points)).toHaveLength(legs);
    expect(notes.join()).toMatch(/U9: its symbol doesn't have pin/);
    expect(laid(parts)).toMatchObject({ differs: [], stops: [] });
  }
  const named = partsOf({ ref: "J1", lib: "Connector:X", pins: [["1", "~", "A"], ["2", "~", "B"], ["3", "1", "C"], ["4", "2", "D"]] }).parts[0]!;
  expect(named.pins.map((q) => q.point)).toEqual(["1", "2", "3", "4"]);
});

test("1: a part whose legs can't be told is left out, and that is said", () => {
  const r = partsOf(uno({ GND: "GND", D2: "S" }), { ref: "J1", lib: "Connector:Shielded", pins: [["1", "~", "S"], ["2", "~", "GND"], ["MP", "~", "GND"]] }, R("R1", "S", "GND"));
  expect(r.parts.map((p) => p.ref)).toEqual(["A1", "R1"]);
  expect(r.left).toEqual([expect.stringMatching(/^J1: its pins aren't all numbered/)]);
});

test("1: an LED is the right way round whichever number its anode has", () => {
  for (const k of ["1", "2"]) {
    const led = partsOf({ ref: "D1", lib: "Device:LED", pins: [["1", k === "1" ? "K" : "A", "x"], ["2", k === "1" ? "A" : "K", "y"]] }, R("R1", "x", "y")).parts[0]!;
    expect(led.pins.find((q) => q.name === "K")!.point).toBe("1");
    const shape = { connect: PARTS["led5"]!().connect(() => "b"), shape: { title: "LED-5mm", files: [], cell: "c" } };
    expect(withShape(led, new Map([["led", shape]])).pins.map((q) => q.point)).toEqual(k === "1" ? ["K", "A"] : ["A", "K"]);
  }
  expect(partsOf({ ref: "D1", lib: "Device:D", pins: [["1", "~", "x"], ["2", "~", "y"]] }, R("R1", "x", "y")).notes.join()).toMatch(/D1: its symbol doesn't say which pin is the cathode/);
});

test("1: an electrolytic's + is never the leg at ground, and it is said when nobody can know", () => {
  const cap = (a: string, b: string) => partsOf({ ref: "C1", lib: "Device:C", value: "10u", pins: [["1", "~", a], ["2", "~", b]] }, R("R1", a, b));
  const plus = (r: ReturnType<typeof cap>) => r.parts[0]!.pins.find((q) => q.point === "1")!.net;
  expect(plus(cap("GND", "FILT"))).toBe("FILT");
  expect(plus(cap("FILT", "GND"))).toBe("FILT");
  expect(cap("X", "Y").notes.join()).toMatch(/C1: which of its legs is at the higher voltage isn't known here/);
});

test("2: the rails are fed from the board's supply pins, and a digital pin on the same net gets a wire of its own", () => {
  for (const [net, pin, sign] of [["GND", "GND", "-"], ["+5V", "5V", "+"]] as const) {
    const { parts } = partsOf(uno({ "5V": "+5V", GND: "GND", D4: net, D9: "S" }), R("R1", "S", "GND"), R("R2", "S", "+5V")), l = laid(parts);
    const at = new Map(wiresOf(l.wiring, net).filter(([a]) => a!.startsWith("A1.")).map(([a, b]) => [a!.replace(/\d$/, (d) => (pin === "GND" && a!.includes("GND") ? "" : d)), b]));
    expect([...at.keys()].sort()).toEqual([`A1.${pin}`, "A1.D4"].sort());
    for (const hole of at.values()) expect(hole!.startsWith(`BB1.${sign}`)).toBe(true);
    expect(l).toMatchObject({ differs: [], stops: [] });
  }
});

test("2: IOREF tied to 5V is wired too", () => {
  const l = laid(partsOf(uno({ "5V": "+5V", GND: "GND", IOREF: "+5V" }), R("R1", "+5V", "GND")).parts);
  expect(wiresOf(l.wiring, "+5V").map(([a]) => a)).toEqual(expect.arrayContaining(["A1.5V", "A1.IOREF"]));
  expect(l.differs).toEqual([]);
});

test("2: a net called GND that only a digital pin is on gets no rail, and that is said", () => {
  const { parts } = partsOf(uno({ D4: "GND", D9: "S" }), R("R1", "S", "GND")), l = laid(parts);
  expect(l.wiring.wires.some((x) => [x.from, x.to].some((e) => /^[+-]/.test(e.point)))).toBe(false);
  expect(l.notes.join()).toMatch(/GND: .*A1's D4, not on a ground pin/);
  expect(l.differs).toEqual([]);
});

test("3: a connection taken out of the schematic is noticed on a kept breadboard", () => {
  const before = laid(partsOf(uno({ GND: "GND", D9: "PWM" }), R("R1", "PWM", "GND")).parts);
  const after = partsOf(uno({ GND: "GND" }), R("R1", undefined, "GND"), R("R2", "GND", undefined)).parts;
  expect(checkWiring(before.wiring, [...after, before.breadboard]).join()).toMatch(/Joined here but not in the schematic: A1\.24, R1\.1/);
  // A wire from ground to a pin nothing is on.
  const l = laid(partsOf(uno({ GND: "GND", D9: "S" }), R("R1", "S", "GND")).parts), rail = l.wiring.wires.flatMap((x) => [x.from, x.to]).find((e) => e.point.startsWith("-"))!;
  const more: Wiring = { ...l.wiring, wires: [...l.wiring.wires, { net: "GND", colour: "#000000", from: { ref: "A1", point: "D7" }, to: { ref: "BB1", point: "-20" } }] };
  expect(rail).toBeDefined();
  expect(checkWiring(more, l.all).join()).toMatch(/A1\.22/);
  // The Uno's grounds are one piece of copper: a second ground wire is no fault.
  const two: Wiring = { ...l.wiring, wires: [...l.wiring.wires, { net: "GND", colour: "#000000", from: { ref: "A1", point: "GND3" }, to: { ref: "BB1", point: "-20" } }] };
  expect(checkWiring(two, l.all)).toEqual([]);
});

test("10: two board pins on one net each have a hole, never a socket with two wires", () => {
  const l = laid(partsOf(uno({ D2: "S", D9: "S", A0: "S", GND: "GND" }), R("R1", "S", "GND")).parts);
  expect(l).toMatchObject({ differs: [], stops: [] });
  // Twelve pins on one net want more than a column's holes.
  const many = laid(partsOf(uno({ ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`D${i + 2}`, "S"])), GND: "GND" }), R("R1", "S", "GND")).parts);
  expect(many).toMatchObject({ differs: [], stops: [] });
  // Two that meet no part: one wire between them.
  expect(wiresOf(laid(partsOf(uno({ D2: "T", D3: "T" }), R("R1", "S", "GND"), R("R2", "S", "GND")).parts).wiring, "T")).toEqual([["A1.D2", "A1.D3"]]);
});

test("11: a part whose legs don't fit takes no hole and leaves no wire", () => {
  const { parts } = partsOf(uno({ D9: "S", D8: "Q", GND: "GND" }), R("R1", "S", "GND"), R("R2", "Q", "GND"));
  // R2 as a shape as deep as the whole breadboard: its second leg has no hole.
  const mine = parts.map((p) => (p.ref === "R2" ? { ...p, connect: { schemaVersion: 1 as const, points: { "1": { at: [0, 0, 0], out: [0, 0, -1] }, "2": { at: [0, 40.64, 0], out: [0, 0, -1] } } } as Connect } : p));
  const l = laid(mine);
  expect(l.wiring.parts.map((p) => p.ref)).toEqual(["A1", "BB1", "R1"]);
  expect(wiresOf(l.wiring, "Q")).toEqual([]);
  expect(l.notes.join()).toMatch(/R2: its legs don't fit/);
  expect(l.differs.join()).toMatch(/R2 is in the schematic but not on the breadboard/);
});

test("12: more ground wires than a rail has holes go on to the long breadboard", () => {
  // A short rail, as some breadboards have, on the 30 columns one.
  const short = breadboardConnect(30);
  for (const n of Object.keys(short.points)) if (/^j?[+-]/.test(n) && Number(/\d+$/.exec(n)![0]) > 3) delete short.points[n];
  const l = laid(partsOf(uno({ GND: "GND", D2: "S" }), ...Array.from({ length: 6 }, (_, i) => R(`R${i + 1}`, "S", "GND"))).parts, short);
  expect(l.breadboard.value).toBe("63 columns");
  expect(l).toMatchObject({ differs: [], stops: [] });
});

// ---------- The kept file ----------

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const ann: { actor: Actor } = { actor: { kind: "human", id: "Ann" } }, model: { actor: Actor } = { actor: { kind: "agent", id: "a-model", model: "a-model", provider: "p" } };
function host(first: ReturnType<typeof circuit>) {
  const kb = mkdtempSync(join(tmpdir(), "wiring-build-"));
  made.push(kb);
  mkdirSync(join(kb, "views", "schematic"), { recursive: true });
  const at = { now: first }, told: number[] = [];
  const w = wiringHandlers({ project: () => at.now.project, netlist: () => at.now.netlist, dir: () => join(kb, "views", "schematic"), kb: () => undefined, changed: () => told.push(1) });
  const file = join(kb, "views", "breadboard", "wiring.json");
  return { at, told, file, log: () => readFileSync(join(kb, "views", "breadboard", "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>), get: (fresh = false) => w["wiring.get"]({ fresh }, ann), write: (wiring: Wiring | null, baseHash?: string, who = ann, why?: string) => w["wiring.write"]({ wiring, ...(baseHash ? { baseHash } : {}), ...(why ? { why } : {}) }, who) };
}

test("4, 9: keeping one tells everyone, records who and why, and never writes over one nobody read", () => {
  const h = host(circuit(uno({ GND: "GND", D9: "S" }), R("R1", "S", "GND")));
  const first = h.write(h.get().wiring, undefined, ann, "the first");
  expect(h.told).toHaveLength(1);
  expect(first).toMatchObject({ kept: true, wiring: { saved: { by: { id: "Ann" }, why: "the first" } } });
  expect(() => h.write(h.get(true).wiring)).toThrow(/read it first/);
  expect(() => h.write(h.get(true).wiring, "0000")).toThrow(/changed since you read it/);
  h.at.now = circuit(uno({ GND: "GND", D8: "S" }), R("R1", "S", "GND"));
  const fresh = h.get(true);
  expect(fresh.hash).toBe(first.hash);
  h.write(fresh.wiring, fresh.hash, model);
  expect(h.told).toHaveLength(2);
  h.write(null, h.get().hash);
  expect(existsSync(h.file)).toBe(false);
  // What was there before is in the log, so it can be had back.
  expect(h.log().map((e) => [(e["by"] as Actor).id, e["what"], (e["was"] as Wiring | undefined)?.wires.some((x) => x.from.point === "D9")])).toEqual([["Ann", "write", undefined], ["a-model", "write", true], ["Ann", "remove", false]]);
});

test("a version 1 file reads as it is, and is version 2 once written again; one from a newer Qixi is left alone", () => {
  const h = host(circuit(uno({ GND: "GND", D9: "S" }), R("R1", "S", "GND"))), { wiring } = h.get(), old = { ...wiring, schemaVersion: 1 };
  mkdirSync(join(h.file, ".."), { recursive: true });
  writeFileSync(h.file, JSON.stringify(old));
  const v = h.get();
  expect(v).toMatchObject({ kept: true, wiring: { schemaVersion: 2, wires: wiring.wires } });
  expect(v.wiring.saved).toBeUndefined();
  expect(v.differs).toBeUndefined();
  expect(JSON.parse(readFileSync(h.file, "utf8"))).toEqual(old); // reading writes nothing
  h.write(v.wiring, v.hash);
  expect(JSON.parse(readFileSync(h.file, "utf8"))).toMatchObject({ schemaVersion: 2, saved: { by: { id: "Ann" } } });
  writeFileSync(h.file, JSON.stringify({ ...wiring, schemaVersion: 3 }));
  expect(h.get()).toMatchObject({ kept: false });
  expect(h.get().notes.join()).toMatch(/written by a newer Qixi/);
});

test("6: an arrangement that isn't the schematic's circuit says so, also a fresh one, and is never kept", () => {
  const h = host(circuit(uno({ GND: "GND", D9: "S" }), R("R1", "S", "GND")));
  const good = h.get();
  expect(good.differs).toBeUndefined();
  expect(() => h.write({ ...good.wiring, wires: good.wiring.wires.slice(1) })).toThrow(/isn't the schematic's circuit/);
  // And where it shows: the other wire of the pair ends in a row it is alone in.
  expect(() => h.write({ ...good.wiring, wires: good.wiring.wires.slice(1) })).toThrow(/Wires end where they can't: Wire 1 .*a row with nothing else in it/);
  expect(existsSync(h.file)).toBe(false);
  h.write(good.wiring);
  h.at.now = circuit(uno({ GND: "GND", D8: "S" }), R("R1", "S", "GND"));
  expect(h.get()).toMatchObject({ kept: true, mends: true, differs: expect.any(Array) });
  // Both rows of an ESP32's holes can't be had on one breadboard: no arrangement would be right.
  h.at.now = circuit(board("esp32-devkitc-v4", { GND: "GND", IO25: "S", IO23: "T" }), R("R1", "S", "GND"), R("R2", "T", "GND"));
  const no = h.get();
  expect(no.differs!.length).toBeGreaterThan(0);
  expect(no.mends).toBeUndefined();
  expect(h.get(true).differs!.length).toBeGreaterThan(0);
});

test("7: a renamed net has its new name on a kept breadboard's wires", () => {
  const h = host(circuit(uno({ GND: "GND", D9: "S" }), R("R1", "S", "GND")));
  h.write(h.get().wiring);
  h.at.now = circuit(uno({ GND: "GND", D9: "DRIVE" }), { ...R("R1", "DRIVE", "GND"), value: "220" });
  const v = h.get();
  expect(v.differs).toBeUndefined();
  expect([...new Set(v.wiring.wires.map((x) => x.net))].sort()).toEqual(["DRIVE", "GND"]);
  expect(v.parts.find((p) => p.ref === "R1")!.value).toBe("220");
});

// ---------- The hobby kit ----------

/** How a schematic has each part of the kit (KiCad's symbols), its nets all different. */
const KIT: Record<string, Omit<P, "ref"> & { ref?: string }> = {
  led5: { lib: "Device:LED", pins: [["1", "K", "N1"], ["2", "A", "N2"]] }, led3: { lib: "Device:LED", pins: [["1", "K", "N1"], ["2", "A", "N2"]] },
  resistor: { lib: "Device:R", pins: [["1", "~", "N1"], ["2", "~", "N2"]] }, pot: { lib: "Device:R_Potentiometer", pins: [["1", "1", "N1"], ["2", "2", "N2"], ["3", "3", "N3"]] },
  button: { lib: "Switch:SW_Push", pins: [["1", "1", "N1"], ["2", "2", "N2"]] }, capacitor: { lib: "Device:C_Polarized", value: "10uF", pins: [["1", "~", "N1"], ["2", "~", "N2"]] },
  servo: { lib: "Motor:Motor_Servo", value: "Servo", pins: [["1", "PWM", "N1"], ["2", "+", "N2"], ["3", "-", "N3"]] }, buzzer: { lib: "Device:Buzzer", value: "Buzzer", pins: [["1", "-", "N1"], ["2", "+", "N2"]] },
};
const LETTER: Record<string, string> = { led5: "D", led3: "D", resistor: "R", pot: "RV", button: "SW", capacitor: "C", servo: "M", buzzer: "BZ" };
const kitShape = (name: string) => ({ connect: PARTS[name]!().connect(() => "b"), shape: { title: name, files: [], cell: name } });

test("every part of the hobby kit is known here", () => {
  expect(Object.keys(PARTS).filter((n) => n !== "uno" && n !== "breadboard").sort()).toEqual(Object.keys(KIT).sort());
});

for (const real of [false, true]) test.each(Object.keys(KIT))(`%s, ${real ? "in its library shape" : "drawn plain"}: no two pins share a leg or a row`, (name) => {
  const ref = `${LETTER[name]}1`, k = KIT[name]!, pins = k.pins.map((p) => p[2]!);
  const { parts, left } = partsOf(uno(Object.fromEntries([...pins.map((n, i) => [`D${i + 2}`, n]), ["GND", "GND"]])), { ref, ...k }, ...pins.map((n, i) => R(`R${i + 11}`, n, "GND")));
  expect(left).toEqual([]);
  const mine = parts.map((p) => (real && p.ref === ref ? withShape(p, new Map([[p.kind, kitShape(name)]])) : p)), part = mine.find((p) => p.ref === ref)!;
  if (real) expect(part.shape?.title).toBe(name);
  expect(new Set(part.pins.map((q) => part.connect.points[q.point]!.at.join())).size).toBe(pins.length);
  const l = laid(mine, real ? PARTS["breadboard"]!().connect(() => "b") : undefined);
  expect(l.wiring.parts.map((p) => p.ref)).toContain(ref);
  expect(l).toMatchObject({ differs: [], stops: [] });
});

// ---------- The boards ----------

const boards = Object.keys(PLUGGED_BOARDS) as PluggedBoardId[];
const drawn = (id: PluggedBoardId) => Object.values(BOARDS).map((f) => f()).find((b) => b.name === PLUGGED_BOARDS[id].cell)!;

test.each(boards)("%s: the pins here are those of the library's board, every one", (id) => {
  const theirs = drawn(id).connect(() => "b").points, mine = PLUGGED_BOARDS[id].pins;
  expect(new Set(mine.map((p) => p.at.join())).size).toBe(mine.length);
  for (const p of mine) expect(theirs[p.point]?.at.slice(0, 2), p.point).toEqual([expect.closeTo(p.at[0], 2), expect.closeTo(p.at[1], 2)]);
  expect(new Set(Object.values(theirs).map((q) => q.at.join())).size).toBe(mine.length);
  // Another name of ours that the library also has is at the same place.
  for (const p of mine) for (const n of p.names) if (theirs[n] && !/^\d+$/.test(n)) expect(theirs[n]!.at.slice(0, 2), n).toEqual(theirs[p.point]!.at.slice(0, 2));
});

test.each(boards)("%s plugs into the library's breadboard and the plain one, a wire from every row it can reach", (id) => {
  const def = PLUGGED_BOARDS[id], one = def.pins[2]!, sides = [def.pins.filter((p) => p.at[0] === one.at[0] || p.at[1] === one.at[1])];
  const signal = sides[0]!.filter((p) => !def.joined.flat().includes(p.point) && ![...def.five, ...def.three, "VIN", "VSYS", "AGND"].includes(p.point)).slice(0, 5);
  const supply = [...def.ground, ...def.five].filter((n) => sides[0]!.some((p) => p.point === n)).slice(0, 2);
  const on = { ...Object.fromEntries(signal.map((p, i) => [p.point, `N${i}`])), ...Object.fromEntries(supply.map((n) => [n, def.ground.includes(n) ? "GND" : "+5V"])) };
  const { parts, left } = partsOf(board(id, on), ...signal.map((_, i) => R(`R${i + 1}`, `N${i}`, "GND")));
  expect(left).toEqual([]);
  for (const bb of [undefined, PARTS["breadboard"]!().connect(() => "b")]) for (const real of [false, true]) {
    const l = laid(real ? parts.map((p) => withShape(p, new Map([[id, { connect: drawn(id).connect(() => "b"), shape: { title: def.cell, files: [], cell: "c" } }]]))) : parts, bb);
    expect(l.all.find((p) => p.ref === "A1")!.shape?.title).toBe(real ? def.cell : undefined);
    expect({ differs: l.differs, stops: l.stops }).toEqual({ differs: [], stops: [] });
    // It stands flat over the gap: one row in front of it, one behind.
    const b = l.wiring.parts.find((p) => p.ref === "A1")!, ys = Object.values(boardConnect(id).points).map((q) => placePoint(b.at, b.turn, q.at)[1]), gap = l.breadboard.connect.points;
    expect(Math.min(...ys)).toBeLessThan(gap["e1"]!.at[1] + 0.5);
    expect(Math.max(...ys)).toBeGreaterThan(gap["f1"]!.at[1] - 0.5);
  }
});

test.each(["nano", "nucleo-l432kc", "pico"] as const)("%s: every pin can be wired at once, from both rows", (id) => {
  const def = PLUGGED_BOARDS[id], joined = def.joined.flatMap((s) => s.slice(1)), own = def.pins.filter((p) => !joined.includes(p.point) && !def.ground.includes(p.point));
  const { parts } = partsOf(board(id, { ...Object.fromEntries(own.map((p, i) => [p.point, `N${i}`])), GND: "GND" }), ...own.slice(0, 8).map((_, i) => R(`R${i + 1}`, `N${i}`, "GND")), ...own.slice(8).map((_, i) => ({ ...R(`R${i + 9}`, `N${i + 8}`), pins: [["1", "~", `N${i + 8}`]] as Pin[] })));
  const l = laid(parts.filter((p) => p.ref === "A1" || Number(p.ref.slice(1)) <= 8));
  expect(l.stops).toEqual([]);
  expect(l.differs.filter((d) => !/^N\d+:/.test(d))).toEqual([]);
});

test("the ESP32's board covers every hole of one of its rows: that is said, and the drawing doesn't pass for right", () => {
  const { parts } = partsOf(board("esp32-devkitc-v4", { GND: "GND", IO25: "S", IO23: "T" }), R("R1", "S", "GND"), R("R2", "T", "GND")), l = laid(parts);
  expect(l.notes.join()).toMatch(/A1: on one breadboard this board covers every hole beside (IO25|IO23|IO25, IO23|IO23, IO25)/);
  expect(l.differs.length).toBeGreaterThan(0);
  expect(l.stops).toEqual([]);
});

test("two grounds of a board are one copper, two pins joined by a solder bridge as well", () => {
  const l = laid(partsOf(board("nucleo-l432kc", { GND: "GND", D9: "S" }), R("R1", "S", "GND")).parts);
  const bb = l.wiring.wires[0]!.colour, w = (a: string, b: string): Wiring => ({ ...l.wiring, wires: [...l.wiring.wires, { net: "x", colour: bb, from: { ref: "BB1", point: a }, to: { ref: "BB1", point: b } }] });
  const a1 = l.wiring.parts.find((p) => p.ref === "A1")!, hole = (n: string) => { const at = placePoint(a1.at, a1.turn, boardConnect("nucleo-l432kc").points[n]!.at); return Object.entries(l.breadboard.connect.points).find(([, q]) => { const h = placePoint(l.wiring.parts.find((p) => p.ref === "BB1")!.at, 0, q.at); return Math.hypot(h[0] - at[0], h[1] - at[1]) < 1; })![0]; };
  const beside = (n: string) => { const h = hole(n); return `${h[0]! <= "e" ? "a" : "j"}${h.slice(1)}`; };
  expect(checkWiring(w(beside("D4"), beside("A4")), l.all)).toEqual([]);
  expect(checkWiring(w(beside("D6"), beside("A3")), l.all).join()).toMatch(/Joined here/);
});

test("KiCad's own symbols are the boards they say, and boards that only look like them aren't", () => {
  const nano = ["D1/TX", "D0/RX", "~{RESET}", "GND", ...Array.from({ length: 12 }, (_, i) => `D${i + 2}`), "3V3", "AREF", ...Array.from({ length: 8 }, (_, i) => `A${i}`), "+5V", "~{RESET}", "GND", "VIN"].map((name, i) => ({ number: String(i + 1), name }));
  const n = boardOfPart(["Arduino_Nano_v3.x"], nano)!;
  expect(n.id).toBe("nano");
  expect(n.unknown).toEqual([]);
  expect(new Set(n.points.values()).size).toBe(30);
  expect([n.points.get("3"), n.points.get("28"), n.points.get("4"), n.points.get("29")]).toEqual(["RESET2", "RESET", "GND2", "GND"]);
  for (const x of ["Arduino_Nano_Every", "Arduino_Nano_ESP32", "Arduino_Nano_RP2040_Connect", "Arduino_Nano_33_IoT"]) expect(boardOfPart([x], nano)?.id, x).toBeUndefined();
  const pico = PLUGGED_BOARDS.pico.pins.map((p) => ({ number: String(p.number), name: p.point.replace(/^GND\d$/, "GND").replace(/^GP(26|27|28)$/, (_, k: string) => `GPIO${k}_ADC${Number(k) - 26}`).replace(/^GP(\d+)$/, "GPIO$1") }));
  expect(boardOfPart(["RaspberryPi_Pico"], pico)).toMatchObject({ id: "pico", unknown: [] });
  expect([...boardOfPart(["RaspberryPi_Pico"], pico)!.points.values()].sort()).toEqual(PLUGGED_BOARDS.pico.pins.map((p) => p.point).sort());
  for (const x of ["RaspberryPi_Pico_W", "RaspberryPi_Pico2", "RaspberryPi_Pico_2_W"]) expect(boardOfPart([x], pico), x).toBeUndefined();
  // A board that isn't known is left out, not drawn as a row of pins.
  expect(partsOf({ ref: "A1", lib: "MCU_Module:RaspberryPi_Pico_W", value: "RaspberryPi_Pico_W", pins: [["1", "GPIO0", "S"], ["2", "GPIO1", "GND"], ["3", "GND", "GND"], ["4", "GPIO2"], ["5", "GPIO3"]] }, R("R1", "S", "GND"))).toMatchObject({ parts: [{ ref: "R1" }], left: ["A1: this board's shape isn't known here"] });
});

test("a wired pin the board doesn't have is said, and the drawing doesn't pass for right", () => {
  const b = board("pico", { GP2: "S", GND: "GND" });
  const { parts, notes } = partsOf({ ...b, pins: [...b.pins, ["41", "SWCLK", "S"]] }, R("R1", "S", "GND")), l = laid(parts);
  expect(notes.join()).toMatch(/A1: its pin 41 \(SWCLK\) isn't one of the Raspberry Pi Pico's/);
  expect(l.differs.join()).toMatch(/A1\.41 \(SWCLK\) has no place/);
});

test("the library's boards are found by their folders' names", () => {
  const kb = mkdtempSync(join(tmpdir(), "wiring-build-"));
  made.push(kb);
  for (const id of boards) {
    const dir = join(kb, "libraries/shared", PLUGGED_BOARDS[id].cell);
    mkdirSync(join(dir, "views/3d"), { recursive: true });
    writeFileSync(join(dir, "README.md"), `---\nid: ${id}\n---\n`);
    writeFileSync(join(dir, "views/3d/connect.json"), JSON.stringify(drawn(id).connect(() => "b")));
  }
  const notes: string[] = [];
  expect([...libraryShapes(kb, notes).keys()].sort()).toEqual([...boards].sort());
  expect(notes).toEqual([]);
  expect(unoConnect().points["A7"]).toBeUndefined();
});

// ---------- The review of item 5 (review-5.md) ----------

const pot = (a: string, w: string, b: string): P => ({ ref: "RV1", lib: "Device:R_Potentiometer", value: "10k", pins: [["1", "1", a], ["2", "2", w], ["3", "3", b]] });
const Rv = (ref: string, value: string, a: string, b: string): P => ({ ...R(ref, a, b), value });

test("review 1: supplies tied together, on ground, or on a net of another voltage are said with both voltages", () => {
  const says = (id: PluggedBoardId, on: Record<string, string>, ...more: P[]) => partsOf(board(id, on), ...more).danger;
  expect(says("nano", { "5V": "PWR", "3V3": "PWR", GND: "GND" }, R("R1", "PWR", "GND"))).toEqual(["A1's 5V (5 V) and 3V3 (3.3 V) are on one net (PWR): two supplies tied together can destroy the board"]);
  expect(says("pico", { "3V3": "GND", GND: "GND" }, R("R1", "GND", "X"))[0]).toMatch(/^Short circuit: A1's 3V3 \(3.3 V\) and its GND \(ground\)/);
  expect(says("pico", { "3V3": "GND" }, R("R1", "GND", "X"))[0]).toMatch(/GND is on A1's 3V3, which is 3.3 V, but the net's name says ground/);
  expect(says("pico", { "3V3": "+5V", GND: "GND" }, R("R1", "+5V", "GND"))).toEqual(["+5V is on A1's 3V3, which is 3.3 V, but the net's name says 5 V. One of the two is wrong: check it before you power it"]);
  expect(says("esp32-devkitc-v4", { "5V": "+3V3", GND: "GND" }, R("R1", "+3V3", "GND"))[0]).toMatch(/A1's 5V, which is 5 V, but the net's name says 3.3 V/);
  expect(says("nucleo-l432kc", { GND: "VCC" }, R("R1", "VCC", "X"))[0]).toMatch(/is ground \(0 V\), but the net's name says a supply/);
  expect(says("pico", { VSYS: "+12V", GND: "GND" }, R("R1", "+12V", "GND"))[0]).toMatch(/\+12V \(12 V\) is on A1's VSYS, which takes 5 V at most/);
});

test("review 1: more than a board's pins are for is said, straight or through knobs, resistors and buttons", () => {
  const says = (id: PluggedBoardId, on: Record<string, string>, ...more: P[]) => partsOf(board(id, { GND: "GND", ...on }), ...more).danger;
  expect(says("pico", { VBUS: "USB", GP26: "WIPER" }, pot("USB", "WIPER", "GND"))).toEqual(["Check A1's GP26: up to 5 V can get there from USB through RV1, and Raspberry Pi Pico's pins are for 0 to 3.3 V"]);
  for (const id of ["esp32-devkitc-v4", "nucleo-l432kc"] as const) expect(says(id, { "5V": "+5V", [id === "nucleo-l432kc" ? "A0" : "IO34"]: "S" }, pot("+5V", "S", "GND")), id).toHaveLength(1);
  expect(says("pico", { VBUS: "+5V", GP2: "+5V" })[0]).toMatch(/\+5V \(5 V\) goes straight to A1's GP2.*0 to 3.3 V: that can destroy the board/);
  expect(says("pico", { VBUS: "+5V", GP2: "S" }, Rv("R1", "10k", "+5V", "S"))).toHaveLength(1);
  expect(says("pico", { VBUS: "+5V", GP2: "S" }, { ref: "SW1", lib: "Switch:SW_Push", pins: [["1", "1", "+5V"], ["2", "2", "S"]] }, Rv("R1", "10k", "S", "GND"))[0]).toMatch(/through SW1, R1|through R1, SW1/);
  expect(says("nano", { D2: "+12V" }, R("R1", "+12V", "GND"))[0]).toMatch(/\+12V \(12 V\) goes straight to A1's D2/);
  expect(says("nano", { A0: "S" }, pot("+5V", "S", "-12V"), R("R1", "+5V", "-12V"))[0]).toMatch(/up to -12 V can get there from -12V/);
});

test("review 1: what is right, or not known, isn't warned about", () => {
  const says = (id: PluggedBoardId, on: Record<string, string>, ...more: P[]) => partsOf(board(id, { GND: "GND", ...on }), ...more).danger;
  expect(says("pico", { "3V3": "+3V3", VBUS: "+5V", GP26: "S" }, pot("+3V3", "S", "GND"), R("R1", "+5V", "GND"))).toEqual([]);
  // A divider made for it: 5 V to 3.3 V. One that leaves too much isn't.
  expect(says("pico", { VBUS: "+5V", GP2: "S" }, Rv("R1", "10k", "+5V", "S"), Rv("R2", "20k", "S", "GND"))).toEqual([]);
  expect(says("pico", { VBUS: "+5V", GP2: "S" }, Rv("R1", "4k7", "+5V", "S"), Rv("R2", "20k", "S", "GND"))[0]).toMatch(/up to 4.05 V/);
  expect(says("nano", { "5V": "+5V", "3V3": "+3V3", A0: "S" }, pot("+5V", "S", "GND"), R("R1", "+3V3", "GND"))).toEqual([]);
  expect(says("pico", { "3V3": "VCC", GP2: "SENSE" }, R("R1", "SENSE", "OUT"), R("R2", "VCC", "GND"))).toEqual([]);
  expect(partsOf(uno({ "5V": "+5V", GND: "GND", IOREF: "+5V", A0: "S" }), pot("+5V", "S", "GND")).danger).toEqual([]);
});

test("review 1: 3.3 V isn't drawn as 5 V is, on the rail or beside it, and the view says which net has what", () => {
  const one = partsOf(board("pico", { "3V3": "+3V3", GND: "GND" }), R("R1", "+3V3", "GND"));
  expect(one.volts).toEqual({ "+3V3": 3.3, GND: 0 });
  const colours = (l: ReturnType<typeof laid>, net: string) => new Set(l.wiring.wires.filter((w) => w.net === net).map((w) => w.colour));
  expect([...colours(laid(one.parts), "+3V3")]).toEqual(["#d94f8e"]);
  const both = laid(partsOf(board("pico", { "3V3": "+3V3", VBUS: "+5V", GND: "GND" }), R("R1", "+3V3", "GND"), R("R2", "+5V", "GND")).parts);
  expect([...colours(both, "+3V3"), ...colours(both, "+5V")]).toEqual(["#d94f8e", "#c8402f"]);
});

test("review 2: an electrolytic's + goes to the higher voltage, also at a negative supply, and what isn't known is said", () => {
  const cap = (a: string, b: string, lib = "Device:C") => partsOf({ ref: "C1", lib, value: "10u", pins: [["1", "~", a], ["2", "~", b]] }, R("R1", a, b));
  const plus = (r: ReturnType<typeof cap>) => r.parts[0]!.pins.find((q) => q.point === "1")!.net;
  for (const neg of ["-5V", "VEE", "V-", "/psu/-12V"]) for (const [a, b] of [["GND", neg], [neg, "GND"]] as const) {
    const r = cap(a, b);
    expect(plus(r), `${a} ${b}`).toBe("GND");
    expect(r.notes.join()).not.toMatch(/higher voltage/);
  }
  expect(plus(cap("+5V", "+12V"))).toBe("+12V");
  expect(plus(cap("/pwr/GND", "VCC"))).toBe("VCC");
  expect(cap("GND", "FILT").notes.join()).toMatch(/isn't known here, so it is drawn with its − at ground/);
  // A knob's wiper, filtered, into a board's pin: never below ground. With a chip on it, nobody knows.
  const filt = (...more: P[]) => partsOf(uno({ "5V": "+5V", GND: "GND", A0: "FILT" }), pot("+5V", "W", "GND"), R("R1", "W", "FILT"), { ref: "C1", lib: "Device:C", value: "1u", pins: [["1", "~", "GND"], ["2", "~", "FILT"]] }, ...more);
  expect(filt().parts.find((p) => p.ref === "C1")!.pins.find((q) => q.point === "1")!.net).toBe("FILT");
  expect(filt().notes).toEqual([]);
  expect(filt({ ref: "U1", lib: "x:Chip", pins: [["1", "~", "FILT"], ["2", "~", "GND"], ["3", "~", "+5V"], ["4", "~"]] }).notes.join()).toMatch(/C1: which of its legs/);
  // The same knob between 5 V and a supply symbol nobody knows the voltage of: said.
  const neg = partsOf(pot("+5V", "W", "V_BIAS"), R("R1", "W", "V_BIAS"), { ref: "#PWR1", lib: "power:V_BIAS", value: "V_BIAS", pins: [["1", "~", "V_BIAS"]] }, { ref: "C1", lib: "Device:C", value: "1u", pins: [["1", "~", "GND"], ["2", "~", "W"]] }, R("R2", "+5V", "GND"));
  expect(neg.notes.join()).toMatch(/C1: which of its legs/);
  // A symbol with its + on the lower voltage: right on the breadboard, and said.
  const turned = cap("GND", "+5V", "Device:C_Polarized");
  expect(plus(turned)).toBe("+5V");
  expect(turned.danger.join()).toMatch(/C1: its symbol has the \+ on the lower voltage/);
  expect(cap("GND", "-5V", "Device:C_Polarized").danger).toEqual([]);
});

test("review 3, 10: the part says that it has a + and a −; a small capacitor has none", () => {
  const cap = (value: string, lib = "Device:C") => partsOf({ ref: "C1", lib, value, pins: [["1", "~", "+5V"], ["2", "~", "GND"]] }, R("R1", "+5V", "GND")).parts[0]!.polar;
  expect(cap("47uF", "Device:C_Polarized")).toBe(true);
  for (const v of ["1u", "4u7", "10 µF", "2200uF", "1000n"]) expect(cap(v), v).toBe(true);
  for (const v of ["0.1uF", "0.01uF", "100n", "22p", "u47"]) expect(cap(v), v).toBeUndefined();
});

test("review 4: a file of a newer Qixi is never written over or removed; one nobody can read keeps its text", () => {
  const h = host(circuit(uno({ GND: "GND", D9: "S" }), R("R1", "S", "GND"))), dir = join(h.file, "..");
  mkdirSync(dir, { recursive: true });
  const newer = JSON.stringify({ schemaVersion: 3, parts: [], wires: [], more: "theirs" });
  writeFileSync(h.file, newer);
  const v = h.get();
  for (const w of [v.wiring, null]) expect(() => h.write(w, v.hash!)).toThrow(/newer Qixi.*Nothing was changed/);
  expect(readFileSync(h.file, "utf8")).toBe(newer);
  expect(existsSync(join(dir, "log.jsonl"))).toBe(false);
  writeFileSync(h.file, "{ half a file");
  const broken = h.get();
  h.write(broken.wiring, broken.hash!);
  const kept = readdirSync(dir).filter((f) => f.startsWith("wiring.unread-"));
  expect(kept).toHaveLength(1);
  expect(readFileSync(join(dir, kept[0]!), "utf8")).toBe("{ half a file");
  expect(h.get().kept).toBe(true);
});

test("review 5, 12: pins that aren't free as the board is delivered are said", () => {
  expect(partsOf(board("nucleo-l432kc", { D7: "S", GND: "GND" }), R("R1", "S", "GND")).notes.join()).toMatch(/D7 and D8 aren't connected as the board is delivered.*SB6 and SB8/);
  expect(partsOf(board("nucleo-l432kc", { D9: "S", GND: "GND" }), R("R1", "S", "GND")).notes.join()).not.toMatch(/D7 and D8/);
  expect(partsOf(board("esp32-devkitc-v4", { IO12: "S", GND: "GND" }), R("R1", "S", "GND")).notes.join()).toMatch(/IO12 has to be low while the board starts/);
});

test("review 6: a chip whose supply isn't on the sheet says so", () => {
  const c = circuit({ ref: "U1", lib: "Amplifier_Operational:LM358", value: "LM358", pins: [["1", "~", "OUT"], ["2", "-", "OUT"], ["3", "+", "IN"], ["4", "V-"], ["5", "+"], ["6", "-"], ["7", "~"], ["8", "V+"]] }, R("R1", "OUT", "IN"));
  const lib = Object.values((c.project as unknown as { sheets: Record<string, { libSymbols: Record<string, { pins: { number: string; unit?: number }[] }> }> }).sheets)[0]!.libSymbols;
  const u1 = Object.entries(lib).find(([k]) => k.endsWith("#U1"))![1];
  for (const p of u1.pins) p.unit = ["4", "8"].includes(p.number) ? 3 : Number(p.number) > 4 ? 2 : 1;
  expect(wiringParts(c.project, c.netlist).left.join()).toMatch(/U1: the part of its symbol with pin 4 \(V-\), 5.*8 \(V\+\) isn't on a sheet.*needs its supply/);
  for (const p of u1.pins) if (["4", "8"].includes(p.number)) p.unit = 1;
  const r = wiringParts(c.project, c.netlist);
  expect(r.left).toEqual([]);
  expect(r.notes.join()).toMatch(/U1: the part of its symbol with pin 5/);
});

test("review 7: an exposed pad isn't a ninth leg", () => {
  const pins: Pin[] = Array.from({ length: 8 }, (_, i) => [String(i + 1), `P${i + 1}`, i === 4 ? "S" : i === 0 ? "GND" : undefined]);
  const r = partsOf({ ref: "U1", lib: "x:SOIC8EP", pins: [...pins, ["9", "EP", "GND"]] }, R("R1", "S", "GND"));
  const u = r.parts.find((p) => p.ref === "U1")!;
  expect(Object.keys(u.connect.points)).toHaveLength(8);
  expect(r.left.join()).toMatch(/U1: its exposed pad \(pin 9\) has no hole on a breadboard; the schematic has it on GND/);
  expect(laid(r.parts)).toMatchObject({ differs: [], stops: [] });
});

test("a leg the symbol leaves out has a hole of its own, and two things in one hole are named", () => {
  const J = (ref: string): P => ({ ref, lib: "mine:HDR", pins: [["2", "A", "S"], ["5", "B", "GND"], ["6", "1", "T"]] });
  const { parts } = partsOf(board("nano", { GND: "GND", D9: "S", D10: "T" }), J("J1"), J("J2"), R("R1", "S", "GND")), l = laid(parts);
  expect(l).toMatchObject({ differs: [], stops: [] });
  // J2 put with its leg 1, which is no pin of the symbol, on J1's leg 6.
  const at = (ref: string) => l.wiring.parts.find((p) => p.ref === ref)!, w = structuredClone(l.wiring), x = (n: string) => l.all.find((p) => p.ref === "J1")!.connect.points[n]!.at[0];
  w.parts.find((p) => p.ref === "J1")!.turn = 0;
  w.parts.find((p) => p.ref === "J2")!.turn = 0;
  w.parts.find((p) => p.ref === "J2")!.at = [at("J1").at[0] + x("6") - x("1"), at("J1").at[1], at("J1").at[2]];
  expect(checkWiring(w, l.all).join("; ")).toMatch(/takes one leg or wire, and here it has two: J1's leg 6 and J2's leg 1/);
});

/** A capacitor with its shape as the library has it: points by number and by sign, the + at the left. */
const CAN = { connect: { schemaVersion: 1, points: Object.fromEntries([["1", 0], ["2", 2.5], ["+", 0], ["-", 2.5]].map(([n, x]) => [n, { at: [x, 0, 0], out: [0, 0, -1] }])) } as Connect, shape: { title: "Capacitor-radial-6mm", files: [], cell: "c" } };
/** The nets at the + and the - of a capacitor as it is drawn. */
const signs = (p: WiringPart) => { const at = (n: string) => p.connect.points[n]!.at.join(), net = (...n: string[]) => p.pins.find((q) => at(q.point) === at(n.find((x) => p.connect.points[x])!))?.net; return [net("+", "1"), net("-", "2")]; };

test("review b 1: a symbol whose pins are called + and - doesn't turn the capacitor back, plain or in its library shape", () => {
  for (const names of [["+", "-"], ["-", "+"]]) for (const [a, b, plus] of [["GND", "+5V", "+5V"], ["+5V", "GND", "+5V"], ["-5V", "GND", "GND"], ["GND", "-5V", "GND"]] as const) {
    const r = partsOf({ ref: "C1", lib: "mine:Elko", value: "47u", pins: [["1", names[0]!, a], ["2", names[1]!, b]] }, R("R1", a, b)), c = r.parts.find((p) => p.ref === "C1")!, real = withShape(c, new Map([["capacitor", CAN]]));
    expect(real.shape, "the library's shape is used").toBeDefined();
    for (const p of [c, real]) expect(signs(p), `${names} on ${a}, ${b}`).toEqual([plus, plus === a ? b : a]);
    expect(r.danger.length, `${names} on ${a}, ${b}`).toBe((names[0] === "+" ? a : b) === plus ? 0 : 1);
    expect(laid(r.parts.map((p) => withShape(p, new Map([["capacitor", CAN]]))))).toMatchObject({ differs: [], stops: [] });
  }
});

test("review b 2: every pin of a board that is a supply, a supply input or a ground counts in a short", () => {
  const says = (b: P, ...more: P[]) => partsOf(b, ...more).danger, load = R("R1", "X", "Y");
  for (const [on, words] of [
    [{ AGND: "+5V", VBUS: "+5V" }, /^Short circuit: A1's VBUS \(5 V\) and its AGND \(ground\)/], [{ AGND: "+3V3", "3V3": "+3V3" }, /^Short circuit/], [{ VSYS: "GND", GND: "GND" }, /^Short circuit: A1's VSYS \(a supply input\)/],
    [{ VSYS: "P", "3V3": "P" }, /two supplies tied together/], [{ VSYS: "P", GP2: "P" }, /Check A1's GP2: P is on its VSYS too.*up to 5 V/],
  ] as const) expect(says(board("pico", on), load), JSON.stringify(on)).toEqual([expect.stringMatching(words)]);
  expect(says(board("pico", { VSYS: "P", GP26: "W", GND: "GND" }), pot("P", "W", "GND"))[0]).toMatch(/Check A1's GP26: up to 5 V can get there from P through RV1/);
  expect(says(board("pico", { VSYS: "+5V", VBUS: "+5V", GND: "GND", AGND: "GND" }), R("R1", "+5V", "GND"))).toEqual([]);
  for (const to of ["GND", "3V3"]) expect(says(uno({ IOREF: "N", [to]: "N" }), load), to).toHaveLength(1);
  for (const to of ["GND", "5V", "3V3"]) expect(says(board("nano", { VIN: "N", [to]: "N" }), load), to).toHaveLength(1);
  expect(says(board("nano", { VIN: "+9V", GND: "GND" }), R("R1", "+9V", "GND"))).toEqual([]);
});

test("review b 3: a signal called -IN is no negative supply; what isn't known is said", () => {
  for (const net of ["-IN", "/amp/-OUT", "-"]) {
    const r = partsOf(uno({ GND: "GND", A0: net }), { ref: "C1", lib: "Device:C", value: "10u", pins: [["1", "~", "GND"], ["2", "~", net]] }, { ref: "U1", lib: "x:Amp", pins: [["1", "~", net], ["2", "~", "GND"], ["3", "~"], ["4", "~"]] });
    expect(r.danger, net).toEqual([]);
    expect(r.notes.join(), net).toMatch(/C1: which of its legs is at the higher voltage isn't known here/);
  }
  for (const net of ["-VCC", "-VS", "-12V"]) expect(partsOf(uno({ GND: "GND", A0: net }), R("R1", net, "GND")).danger.join(), net).toMatch(/goes straight to A1's A0/);
});

test("review b 5: an odd last pin that may be a pad is said, whatever it is called", () => {
  for (const name of ["GND", "~"]) expect(partsOf({ ref: "U1", lib: "x:SOIC8", pins: [...Array.from({ length: 8 }, (_, i): Pin => [String(i + 1), `P${i + 1}`, i ? undefined : "S"]), ["9", name, "GND"]] }, R("R1", "S", "GND")).notes.join()).toMatch(/U1: it is drawn with 10 legs, but its last pin, 9.*may be a pad under the chip/);
});

test("400 circuits by chance: no electrolytic the wrong way round, and whatever can't be built as drawn is said", () => {
  let seed = 46;
  const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!, row = (n: number): string[] => Array.from({ length: n }, (_, i) => String(i + 1));
  const kinds: [string, string, string, string[]][] = [["R", "Device:R", "1k", row(2)], ["C", "Device:C", "10u", row(2)], ["C", "Device:C_Polarized", "47u", row(2)], ["C", "mine:Elko", "47u", row(2)], ["C", "mine:Elko2", "47u", row(2)], ["C", "Device:C", "100n", row(2)], ["D", "Device:LED", "LED", row(2)], ["D", "Device:D", "1N4148", row(2)], ["RV", "Device:R_Potentiometer", "10k", row(3)], ["SW", "Switch:SW_Push", "", row(2)], ["U", "x:DIP14", "", row(14)], ["U", "x:Gaps", "", ["2", "3", "5", "6", "7", "9"]], ["J", "x:Row", "", row(4)], ["J", "x:RowGaps", "", ["2", "5", "6"]]];
  const seen = new Set<string>();
  let polar = 0, known = 0;
  for (let i = 0; i < 400; i++) {
    const nets = ["GND", "GND", "+5V", "-5V", "+12V", ...row(2 + Math.floor(rnd() * 7)).map((n) => `S${n}`)], count: Record<string, number> = {}, from = seed;
    const some = pick(["nano", "pico", "nucleo-l432kc", "esp32-devkitc-v4", "uno"] as const), on = Object.fromEntries((some === "uno" ? ["D2", "D3", "D9", "A0"] : PLUGGED_BOARDS[some].pins.map((p) => p.point).filter((p) => /^(D|A|GP|IO)\d+$/.test(p) && !(some === "nucleo-l432kc" && /[45]$/.test(p)) && rnd() < 0.25)).map((p) => [p, pick(nets.slice(5))]));
    const main = some === "uno" ? uno({ GND: "GND", "5V": "+5V", ...on }) : board(some, { GND: "GND", ...(some === "pico" ? { VBUS: "+5V" } : { "5V": "+5V" }), ...on });
    const parts = Array.from({ length: 1 + Math.floor(rnd() * 8) }, (): P => { const [r, lib, value, pins] = pick(kinds); count[r] = (count[r] ?? 0) + 1; return { ref: `${r}${count[r]}`, lib, value, pins: pins.map((n) => [n, lib === "mine:Elko" ? "+-"[Number(n) - 1]! : lib === "mine:Elko2" ? "-+"[Number(n) - 1]! : "~", rnd() < 0.12 ? undefined : pick(nets)] as Pin) }; });
    let l: ReturnType<typeof laid>;
    const found = partsOf(main, ...parts), lib = rnd() < 0.5 ? new Map([["capacitor", CAN]] as const) : new Map();
    for (const c of found.parts.map((p) => withShape(p, lib)).filter((p) => p.polar)) {
      const V: Record<string, number> = { GND: 0, "+5V": 5, "-5V": -5, "+12V": 12 }, [a, b] = signs(c).map((n) => (n === undefined ? undefined : V[n]));
      polar++;
      if (a !== undefined && b !== undefined) (known++, expect(a, `seed ${from}: ${c.ref}`).toBeGreaterThanOrEqual(b));
    }
    try { l = laid(found.parts.map((p) => withShape(p, lib))); } catch (e) { expect((e as Error).message).toMatch(/Too many parts for one breadboard/); continue; }
    if (l.stops.length) expect(l.differs, `seed ${from}: ${l.stops.join("; ")}`).not.toEqual([]);
    if (some !== "esp32-devkitc-v4") expect(l.differs, `seed ${from}`).toEqual([]);
    seen.add(JSON.stringify(l.wiring));
  }
  expect(seen.size).toBeGreaterThan(300);
  expect([polar > 300, known > 60], `${polar} electrolytics, ${known} on known voltages`).toEqual([true, true]);
});
