import { Board, BOARD_SCHEMA_VERSION } from "@zhinu/board";
import { describe, expect, it } from "vitest";
import { Engine } from "./engine.ts";
import { describeLayoutReview, hullArea, reviewLayout, reviewOverlays } from "./layout-review.ts";
import type { Actor } from "./provenance.ts";
import { mcuProject } from "../../../fixtures/layout/mcu.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
let n = 0;
const host = () => ({ now: () => "2026-11-18T10:00:00Z", newId: () => `id-${String(++n).padStart(4, "0")}` });

const pad = (number: string, x: number, y: number, net: string | null) => ({ number, net, kind: "smd" as const, shape: "rect" as const, at: { x, y }, size: { w: 0.6, h: 0.6 }, layers: ["F.Cu"] });
const fp = (refdes: string, at: { x: number; y: number }, pads: ReturnType<typeof pad>[]) => ({ id: refdes, refdes, at, side: "top" as const, pads });

/**
 * The mcu design routed: U1 at (30, 20) (QFN, +3V3 on pins 1 and 5); C1 right
 * by pin 1, C3 6 mm from pin 5, C2 far away; +3V3 in 0.25 mm tracks; SDA up
 * from pin 7 on F.Cu over a B.Cu ground pour that stops at y = 10.
 */
export function routedBoard(): Board {
  return Board.parse({
    boardSchemaVersion: BOARD_SCHEMA_VERSION,
    source: { format: "kicad_pcb", files: ["t.kicad_pcb"] },
    outline: [{ type: "polygon", points: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }], filled: false }],
    layers: [{ id: "F.Cu", name: "F.Cu", kind: "copper", side: "top", order: 0 }, { id: "B.Cu", name: "B.Cu", kind: "copper", side: "bottom", order: 2 }],
    footprints: [
      fp("U1", { x: 30, y: 20 }, [pad("1", 26.6, 19, "+3V3"), pad("2", 26.6, 21, "GND"), pad("3", 29, 23.4, "XIN"), pad("4", 31, 23.4, "XOUT"), pad("5", 33.4, 21, "+3V3"), pad("6", 33.4, 19, "GND"), pad("7", 31, 16.6, "SDA"), pad("8", 29, 16.6, "SCL")]),
      fp("C1", { x: 25, y: 18.25 }, [pad("1", 25.5, 19, "+3V3"), pad("2", 25.5, 17.5, "GND")]),
      fp("C2", { x: 40.5, y: 35 }, [pad("1", 40, 35, "+3V3"), pad("2", 41, 35, "GND")]),
      fp("C3", { x: 39.9, y: 21 }, [pad("1", 39.4, 21, "+3V3"), pad("2", 40.4, 21, "GND")]),
      fp("R1", { x: 35, y: 10 }, [pad("1", 34.5, 10, "+3V3"), pad("2", 35.5, 10, "SDA")]),
    ],
    tracks: [
      { layer: "F.Cu", net: "+3V3", width: 0.25, a: { x: 25.5, y: 19 }, b: { x: 26.6, y: 19 } },
      { layer: "F.Cu", net: "+3V3", width: 0.8, a: { x: 33.4, y: 21 }, b: { x: 39.4, y: 21 } },
      { layer: "F.Cu", net: "SDA", width: 0.2, a: { x: 31, y: 16.6 }, b: { x: 31, y: 5 } },
    ],
    zones: [{ layer: "B.Cu", net: "GND", polygons: [[{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 10 }, { x: 0, y: 10 }]] }],
  });
}

function knowledge() {
  const e = new Engine(mcuProject(), host());
  const sym = (id: string) => ({ type: "symbol" as const, id });
  const [dec, loop] = e.dispatch(agent, [
    { type: "knowledge.group.create", args: { name: "U1 decoupling", kind: "decoupling", members: [sym("u1"), sym("c1"), sym("c2"), sym("c3")] } },
    { type: "knowledge.group.create", args: { name: "3V3 buck input", kind: "buck hot loop", members: [sym("u1"), sym("c2"), sym("c3")] } },
  ]).created as [string, string];
  const [amps, clk] = e.dispatch(ben, [
    { type: "knowledge.add", args: { target: { type: "net", name: "+3V3" }, kind: "expected", text: "3V3 carries 2 A", expected: { quantity: "current", unit: "A", max: 2, method: "estimated" } } },
    { type: "knowledge.add", args: { target: { type: "net", name: "SDA" }, kind: "expected", text: "SDA edges like a 20 MHz signal", expected: { quantity: "frequency", unit: "MHz", max: 20, method: "estimated" } } },
  ]).created as [string, string];
  return { e, dec, loop, amps, clk };
}

describe("layout review (D0095)", () => {
  it("hull area", () => {
    expect(hullArea([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 3 }, { x: 2, y: 1 }]).area).toBe(12);
    expect(hullArea([{ x: 0, y: 0 }, { x: 1, y: 1 }]).area).toBe(0);
  });

  it("checks decoupling distance, track width, the switching loop and ground under fast nets, each tied to its knowledge", () => {
    const { e, dec, loop, amps, clk } = knowledge();
    const r = reviewLayout(e.state, routedBoard());
    const by = (id: string) => r.findings.find((f) => f.id === id)!;
    expect(by("decoupling:C1")).toMatchObject({ severity: "ok", measured: 1.1, from: [dec] });
    expect(by("decoupling:C3")).toMatchObject({ severity: "warn", measured: 6, board: { pad: "C3.1" }, schematic: { type: "pin", id: "c3", pin: "1" } });
    expect(by("decoupling:C2")).toMatchObject({ severity: "error", title: "C2 is 15.5 mm from U1.5 (+3V3)" });
    expect(by("width:+3V3")).toMatchObject({ severity: "error", measured: 0.25, limit: 0.8, from: [amps], board: { at: { x: 26.05, y: 19 }, side: "top" }, schematic: { type: "net", name: "+3V3" } });
    expect(by("loop:" + loop)).toMatchObject({ check: "loop", severity: "warn" });
    expect(by("loop:" + loop).measured!).toBeGreaterThan(50);
    const plane = by("plane:SDA");
    expect(plane).toMatchObject({ severity: "warn", from: [clk], board: { side: "top" } });
    expect(plane.measured!).toBeCloseTo(6.6, 0); // y 16.6 → 10 has no ground under it
    expect(plane.explain).toMatch(/next copper layer \(B\.Cu\)/);
    expect(r.checked).toEqual(["3 decoupling caps", "track widths on 1 net with a current", "1 switching loop", "ground under 1 fast net"]);
    expect(describeLayoutReview(r)).toMatch(/\[error\] decoupling:C2: C2 is 15\.5 mm from U1\.5/);
  });

  it("shows findings as overlays on both views, attributed to whoever ran it; a new run replaces them", () => {
    const { e } = knowledge();
    const r = reviewLayout(e.state, routedBoard());
    const overlays = reviewOverlays(r);
    // Five problems (C2, C3, width, loop, plane), each with a schematic and a board overlay.
    expect(overlays).toHaveLength(10);
    expect(overlays.filter((o) => o.anchor.type === "pad" || o.anchor.type === "boardPoint")).toHaveLength(5);
    expect(overlays.find((o) => o.group === "layout-review" && o.anchor.type === "pad" && o.text?.startsWith("C2 "))).toMatchObject({ anchor: { type: "pad", key: "C2.1" }, color: "attention", label: "Decoupling" });
    const created = e.dispatch(agent, [{ type: "overlay.clear", args: { group: "layout-review" } }, ...overlays.map((o) => ({ type: "overlay.add", args: o }))]).created;
    expect(created).toHaveLength(10);
    expect(e.state.provenance[created[0]!]).toMatchObject({ origin: "ai" });
  });
});
