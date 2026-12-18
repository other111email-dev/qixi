import { Board, BOARD_SCHEMA_VERSION, linkBoard, toBoard, toSchematic } from "@zhinu/board";
import { describe, expect, it } from "vitest";
import { computeNetlist } from "./connectivity.ts";
import { CommandError, Engine } from "./engine.ts";
import type { Project } from "./model.ts";
import { anchorsToRefs, pickProbePair, probeMarkers, probeBoardAnchor, rankProbePoints, referenceNets, refsToAnchors } from "./probes.ts";
import type { Actor } from "./provenance.ts";
import { pinLocation } from "./resolve.ts";
import { loadProject, saveProject } from "./storage.ts";

type Pad = Record<string, unknown>;
const pad = (number: string, net: string | null, x: number, y: number, extra: Pad = {}) => ({ number, net, kind: "smd", shape: "rect", at: { x, y }, size: { w: 1, h: 1 }, layers: ["F.Cu"], ...extra });
const fp = (refdes: string, side: "top" | "bottom", pads: ReturnType<typeof pad>[], extra: Record<string, unknown> = {}) => ({ id: refdes, refdes, at: pads[0]!.at, side, pads: side === "bottom" ? pads.map((p) => ({ ...p, layers: ["B.Cu"] })) : pads, ...extra });
const board = (footprints: unknown[], vias: unknown[] = []) =>
  Board.parse({
    boardSchemaVersion: BOARD_SCHEMA_VERSION,
    source: { format: "kicad_pcb", files: ["t.kicad_pcb"] },
    outline: [],
    layers: [{ id: "F.Cu", name: "F.Cu", kind: "copper", side: "top", order: 0 }, { id: "B.Cu", name: "B.Cu", kind: "copper", side: "bottom", order: 2 }],
    footprints,
    vias,
  });

// /VOUT is on a test point, a via, a 0805 resistor, a connector and a fine-pitch IC pin.
const qfp = Array.from({ length: 8 }, (_, i) => pad(String(i + 1), i === 0 ? "VOUT" : i === 1 ? "GND" : null, 40 + i * 0.5, 0, { size: { w: 0.25, h: 1 } }));
const demo = board(
  [
    fp("U3", "top", qfp),
    fp("J1", "top", [pad("1", "VOUT", 0, 20, { kind: "tht", drill: { w: 1, h: 1 }, layers: ["F.Cu", "B.Cu"] }), pad("2", "GND", 2.54, 20, { kind: "tht", drill: { w: 1, h: 1 }, layers: ["F.Cu", "B.Cu"] })]),
    fp("R5", "top", [pad("1", "VOUT", 20, 0, { size: { w: 1, h: 1.2 } }), pad("2", "FB", 22, 0, { size: { w: 1, h: 1.2 } })]),
    fp("TP1", "bottom", [pad("1", "VOUT", 30, 30)], { testPoint: true }),
    fp("TP2", "top", [pad("1", "GND", 45, 5)], { testPoint: true }),
    fp("C9", "top", [pad("1", "GND", 21, 3), pad("2", "VOUT", 23, 3)]),
  ],
  [
    { at: { x: 10, y: 10 }, net: "VOUT", diameter: 0.6, drill: 0.3, from: "F.Cu", to: "B.Cu", tented: ["bottom"] },
    { at: { x: 12, y: 10 }, net: "VOUT", diameter: 0.6, drill: 0.3, from: "F.Cu", to: "B.Cu", tented: ["top", "bottom"] },
  ],
);

describe("probe-point ranking", () => {
  it("ranks test point > via > large passive pad > connector > IC pin, on the side being looked at", () => {
    const bottom = rankProbePoints(demo, "VOUT", { side: "bottom" });
    expect(bottom.map((p) => `${p.kind}:${p.padKey ?? "via"}:${p.side}`)).toEqual([
      "testPoint:TP1.1:bottom",
      // A via two steps better beats a connector on the near side.
      "via:via:top",
      "connectorPin:J1.1:bottom",
      "passivePad:R5.1:top",
      "passivePad:C9.2:top",
      "connectorPin:J1.1:top",
      "icPin:U3.1:top",
    ]);
    const top = rankProbePoints(demo, "VOUT", { side: "top" });
    // From the top the via beats the test point underneath, which still beats passive pads; the tented via never shows up.
    expect(top.map((p) => p.kind)).toEqual(["via", "testPoint", "passivePad", "passivePad", "connectorPin", "connectorPin", "icPin"]);
    expect(top.at(-1)!.why).toMatch(/fine pitch/);
    expect(top[0]!.anchor).toEqual({ type: "boardPoint", at: { x: 10, y: 10 }, side: "top" });
  });

  it("puts the black probe on the nearest good ground spot, same side as the red", () => {
    expect(referenceNets(demo)).toEqual(["GND"]);
    const pair = pickProbePair(demo, "VOUT", { side: "top" })!;
    expect(pair.red.kind).toBe("via");
    // A ground test point 35 mm away still beats a capacitor pad 13 mm away...
    expect(pair.black).toMatchObject({ net: "GND", padKey: "TP2.1", side: "top" });
    // ...but not one 100 mm away.
    const far = board(demo.footprints.map((f) => (f.refdes === "TP2" ? { ...f, pads: f.pads.map((p) => ({ ...p, at: { x: 110, y: 10 } })) } : f)), demo.vias);
    expect(pickProbePair(far, "VOUT", { side: "top" })!.black).toMatchObject({ padKey: "C9.1" });
    expect(pickProbePair(demo, "NOPE")).toBeUndefined();
  });
});

// ---------- With a schematic ----------

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "test", onBehalfOf: "Ben" };
const other: Actor = { kind: "agent", id: "chat-2", model: "qwen3-coder", provider: "test" };
const R = {
  libId: "Device:R", fields: {}, power: "none" as const, unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [["1", 3.81], ["2", -3.81]].map(([n, y]) => ({ number: n as string, name: "", type: "passive" as const, at: { x: 0, y: y as number }, angle: 0, length: 1, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })),
};
const sym = (uuid: string, ref: string, x: number) => ({ uuid, libId: "Device:R", at: { x, y: 10 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] });

/** R1 and R2 with pin 2 of each joined by a wire labelled MID. */
function schematic(): Project {
  const p: Project = {
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "root", libSymbols: { "Device:R": R }, symbols: [sym("r1", "R1", 10), sym("r2", "R2", 20)], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
  const a = pinLocation(p, "R1", "2")!.at, b = pinLocation(p, "R2", "2")!.at;
  p.sheets["r.kicad_sch"]!.wires.push({ uuid: "w1", a, b });
  p.sheets["r.kicad_sch"]!.labels.push({ uuid: "l1", kind: "local", text: "MID", at: a, rotation: 0 } as never);
  return p;
}
const rBoard = board([fp("R1", "top", [pad("1", "N1", 0, 0), pad("2", "Net-(R1-Pad2)", 2, 0)]), fp("R2", "top", [pad("1", "N2", 5, 0), pad("2", "Net-(R1-Pad2)", 7, 0)])]);

describe("schematic fixture ↔ board", () => {
  it("links the schematic's nets to the board's and syncs selections both ways", () => {
    const p = schematic();
    const nets = computeNetlist(p).nets;
    const mid = nets.find((n) => n.nodes.length === 2)!;
    expect(mid.name).toBe("/MID");
    const link = linkBoard(rBoard, nets);
    expect(link.issues).toEqual([]);
    const refs = anchorsToRefs(p, [{ type: "pin", id: "r1", pin: "2", path: "/root" }, { type: "symbol", id: "r2" }, { type: "net", name: "/MID" }]);
    expect(toBoard(link, refs)).toEqual([{ type: "pad", key: "R1.2" }, { type: "footprint", refdes: "R2" }, { type: "net", name: "Net-(R1-Pad2)" }]);
    expect(refsToAnchors(p, toSchematic(link, [{ type: "pad", key: "R2.1" }, { type: "net", name: "Net-(R1-Pad2)" }]))).toEqual([
      { type: "pin", id: "r2", pin: "1", path: "/root" },
      { type: "net", name: "/MID" },
    ]);
  });
});

describe("probe overlays (D0067)", () => {
  let n = 0;
  const host = () => ({ now: () => "t", newId: () => `id-${++n}` });
  const show = (extra = {}) => ({
    type: "probe.show",
    args: { red: { anchor: { type: "pin", id: "r1", pin: "2", path: "/root" } }, black: { anchor: { type: "net", name: "GND" }, board: { type: "pad", key: "R2.1" } }, instrument: "dc_volts", expected: { value: 3.3, tolerance: 0.05, unit: "V" }, conditions: ["powered"], note: "rail after the LDO", ...extra },
  });

  it("creates a red/black pair with provenance, replacing the actor's earlier probes", () => {
    const e = new Engine(schematic(), host());
    const first = e.dispatch(agent, show(), { why: "checking the rail" }).created;
    expect(first).toHaveLength(2);
    const [red, black] = first.map((id) => e.state.overlays[id]!);
    expect(red).toMatchObject({ kind: "probe", probe: { polarity: "red", instrument: "dc_volts", conditions: ["powered"] } });
    expect(black!.probe).toMatchObject({ polarity: "black", pairId: red!.probe!.pairId, board: { type: "pad", key: "R2.1" } });
    expect(e.state.provenance[first[0]!]).toMatchObject({ origin: "ai", why: "checking the rail" });
    expect(probeBoardAnchor(e.state, red!.anchor, red!.probe!.board)).toEqual({ type: "pad", key: "R1.2" });

    const second = e.dispatch(agent, show({ instrument: "ohms" })).created;
    expect(Object.keys(e.state.overlays).sort()).toEqual([...second].sort());
    // Another agent's probes stay; it can't clear them.
    e.dispatch(other, show());
    e.dispatch(other, { type: "probe.clear", args: {} });
    expect(Object.keys(e.state.overlays).sort()).toEqual([...second].sort());
    e.dispatch(ben, { type: "probe.clear", args: { pairId: e.state.overlays[second[0]!]!.probe!.pairId } });
    expect(e.state.overlays).toEqual({});
  });

  it("places the probes on the board: pins on their pads, nets at their best spot", () => {
    const e = new Engine(schematic(), host());
    e.dispatch(agent, { type: "probe.show", args: { red: { anchor: { type: "net", name: "/MID" } }, black: { anchor: { type: "pin", id: "r1", pin: "1", path: "/root" } }, instrument: "ohms" } });
    const link = linkBoard(rBoard, computeNetlist(e.state).nets);
    const m = probeMarkers(e.state, rBoard, link);
    expect(m.map((x) => [x.polarity, x.padKey, x.side, x.label])).toEqual([["red", "R1.2", "top", "Ω"], ["black", "R1.1", "top", "COM"]]);
    expect(m[0]!.why).toBe("pad of R1");
  });

  it("refuses probe data on other overlays, and probes without it", () => {
    const e = new Engine(schematic(), host());
    expect(() => e.dispatch(agent, { type: "overlay.add", args: { kind: "probe", anchor: { type: "net", name: "GND" } } })).toThrow(CommandError);
    expect(() => e.dispatch(agent, { type: "overlay.add", args: { kind: "highlight", anchor: { type: "net", name: "GND" }, probe: { polarity: "red", instrument: "ohms" } } })).toThrow(CommandError);
  });

  it("saves persisted probes and board anchors (format v3)", () => {
    const e = new Engine(schematic(), host());
    e.dispatch(ben, show({ lifetime: "persisted" }));
    e.dispatch(ben, { type: "overlay.add", args: { kind: "highlight", anchor: { type: "boardPoint", at: { x: 1, y: 2 }, side: "bottom" }, lifetime: "persisted" } });
    const back = loadProject(saveProject(e.state)).project;
    expect(Object.values(back.overlays).map((o) => o.probe?.polarity ?? o.anchor.type).sort()).toEqual(["black", "boardPoint", "red"]);
  });
});

describe("probe labels", () => {
  it("formats expected readings", async () => {
    const { probeLabel, expectedText } = await import("./probes.ts");
    expect(probeLabel({ polarity: "red", instrument: "dc_volts", conditions: [], expected: { value: 3.3, tolerance: 0.05, unit: "V" } })).toBe("DC V 3.3 V ±5 %");
    expect(probeLabel({ polarity: "black", instrument: "dc_volts", conditions: [] })).toBe("COM");
    expect(expectedText({ min: 1.1, max: 1.3, unit: "V" })).toBe("1.1–1.3 V");
    expect(expectedText({ min: 10000, unit: "Ω" })).toBe("≥ 10000 Ω");
  });
});
