import { describe, expect, it } from "vitest";
import { rectPoints } from "./board-sketch.ts";
import { Engine } from "./engine.ts";
import { mcuProject } from "../../../fixtures/layout/mcu.ts";
import { describePlacement, estimateFootprint, farads, type FootprintInfo, planPlacement } from "./placement.ts";
import type { Actor } from "./provenance.ts";
import { loadProject, saveProject } from "./storage.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };

/** U1 as a 7 × 7 mm QFN-8 with two pads per side: pins 1,2 left, 3,4 bottom, 5,6 right, 7,8 top. */
const QFN: FootprintInfo = {
  w: 8, h: 8, cx: 0, cy: 0,
  pads: [
    { number: "1", x: -3.4, y: -1 }, { number: "2", x: -3.4, y: 1 }, { number: "3", x: -1, y: 3.4 }, { number: "4", x: 1, y: 3.4 },
    { number: "5", x: 3.4, y: 1 }, { number: "6", x: 3.4, y: -1 }, { number: "7", x: 1, y: -3.4 }, { number: "8", x: -1, y: -3.4 },
  ],
};
const lookup = (id: string): FootprintInfo | undefined => (id.includes("QFN-8") ? QFN : undefined);

let n = 0;
const host = () => ({ now: () => "2026-11-18T10:00:00Z", newId: () => `id-${String(++n).padStart(4, "0")}` });

/** 60 × 40 mm board (1 unit = 1 mm), a region for block MCU, J2 drawn on the left edge, a hole and a keep-out. */
function setup() {
  const e = new Engine(mcuProject(), host());
  const sk = e.dispatch(ben, { type: "sketch.create", args: { name: "board", kind: "board", mmPerUnit: 1 } }).created[0]!;
  e.dispatch(ben, { type: "sketch.shapes.put", args: { sketch: sk, shapes: [
    { id: "o", kind: "outline", points: rectPoints({ x: 0, y: 0, w: 60, h: 40 }), strokes: [], source: "typed" },
    { id: "j2", kind: "connector", at: { x: 0, y: 20 }, rotation: 90, edge: "left", label: "PWR", ref: "J2", strokes: [], source: "typed" },
    { id: "h", kind: "hole", at: { x: 4, y: 4 }, diameter: 3.2, strokes: [], source: "typed" },
    { id: "k", kind: "keepout", points: rectPoints({ x: 45, y: 0, w: 15, h: 10 }), label: "antenna", strokes: [], source: "typed" },
    { id: "r", kind: "region", box: { x: 15, y: 8, w: 25, h: 24 }, ref: "MCU", strokes: [], source: "typed" },
  ] } });
  const sym = (id: string) => ({ type: "symbol" as const, id });
  e.dispatch(agent, [
    { type: "knowledge.group.create", args: { name: "U1 decoupling", kind: "decoupling", members: [sym("u1"), sym("c1"), sym("c2"), sym("c3")] } },
    { type: "knowledge.group.create", args: { name: "U1 clock", kind: "crystal oscillator", members: [sym("u1"), sym("y1"), sym("c4"), sym("c5")] } },
  ]);
  return { e, sk };
}

const overlap = (a: { at: { x: number; y: number }; w: number; h: number }, b: typeof a) => Math.abs(a.at.x - b.at.x) * 2 < a.w + b.w && Math.abs(a.at.y - b.at.y) * 2 < a.h + b.h;

describe("placement from the board sketch and knowledge groups (D0094)", () => {
  it("estimates sizes from footprint names (FITTED) and reads capacitor values", () => {
    expect(estimateFootprint("Capacitor_SMD:C_0603_1608Metric")).toMatchObject({ w: 3, h: 1.5, estimated: true });
    expect(estimateFootprint("Package_DFN_QFN:QFN-32_5x5mm_P0.5mm")).toMatchObject({ w: 6, h: 6 });
    expect(estimateFootprint(undefined)).toMatchObject({ w: 5, h: 5 });
    [[farads("100n"), 1e-7], [farads("4u7"), 4.7e-6], [farads("18pF"), 1.8e-11], [farads("10µF"), 1e-5]].forEach(([a, b]) => expect(a! / b!).toBeCloseTo(1, 9));
  });

  it("puts the block in its region, caps by the IC's power pads, the crystal by its pins, connectors on their edge", () => {
    const { e, sk } = setup();
    const plan = planPlacement(e.state, e.state.sketches[sk]!, lookup)!;
    const at = (ref: string) => plan.parts.find((p) => p.ref === ref)!;
    expect(plan.parts.map((p) => p.ref).sort()).toEqual(["C1", "C2", "C3", "C4", "C5", "J1", "R1", "U1", "Y1"]);
    expect(plan.unplaced).toEqual([{ ref: "R9", why: expect.stringMatching(/no region or group/) }]);
    // U1 in the MCU region, near its centre (27.5, 20).
    expect(at("U1")).toMatchObject({ rule: "region", rotation: 0 });
    expect(Math.hypot(at("U1").at.x - 27.5, at("U1").at.y - 20)).toBeLessThan(1);
    // +3V3 is on pins 1 (left) and 5 (right): the two 100n caps take one each, the 10u the next one along.
    const u = at("U1").at;
    const left = { x: u.x - 3.4, y: u.y - 1 }, right = { x: u.x + 3.4, y: u.y + 1 };
    const d = (ref: string, p: { x: number; y: number }) => Math.hypot(at(ref).at.x - p.x, at(ref).at.y - p.y);
    expect(Math.min(d("C1", left), d("C1", right))).toBeLessThan(3);
    expect(Math.min(d("C2", left), d("C2", right))).toBeLessThan(3);
    expect(d("C1", left) < 3 ? d("C2", right) : d("C2", left)).toBeLessThan(3);
    expect(at("C1")).toMatchObject({ rule: "decoupling", rotation: 0, from: [expect.any(String)] });
    expect(at("C1").why).toMatch(/decoupling U1 pin [15] \(\+3V3\), group "U1 decoupling"/);
    expect(at("C3").why).toMatch(/size estimated/); // no library entry for the 0805 in this lookup
    // Y1 by pins 3, 4 (XIN, XOUT: bottom side), its load caps by its pads.
    expect(at("Y1")).toMatchObject({ rule: "crystal" });
    expect(at("Y1").at.y).toBeGreaterThan(u.y + 3.4);
    expect(at("Y1").why).toMatch(/crystal for U1 pins 3, 4/);
    expect(at("C4").rule).toBe("crystal");
    expect(Math.hypot(at("C4").at.x - at("Y1").at.x, at("C4").at.y - at("Y1").at.y)).toBeLessThan(6);
    // R1 has no group: packed into the MCU region afterwards.
    expect(at("R1")).toMatchObject({ rule: "region" });
    // J1 on the right edge (Board Edge field), facing out (rotation 270), flush with the edge.
    expect(at("J1")).toMatchObject({ rule: "edge", rotation: 270 });
    expect(at("J1").at.x + Math.max(at("J1").size.w, at("J1").size.h) / 2).toBeGreaterThan(55);
    // Nothing overlaps, everything inside the board, nothing in the keep-out.
    const boxes = plan.parts.map((p) => ({ ref: p.ref, at: p.at, w: p.rotation % 180 ? p.size.h : p.size.w, h: p.rotation % 180 ? p.size.w : p.size.h }));
    for (const a of boxes) {
      expect(a.at.x - a.w / 2 >= 0 && a.at.x + a.w / 2 <= 60 && a.at.y - a.h / 2 >= 0 && a.at.y + a.h / 2 <= 40, a.ref).toBe(true);
      expect(a.at.x + a.w / 2 > 45 && a.at.y - a.h / 2 < 10, `${a.ref} in the keep-out`).toBe(false);
      for (const b of boxes) if (a !== b) expect(overlap(a, b), `${a.ref} overlaps ${b.ref}`).toBe(false);
    }
    expect(describePlacement(plan)).toMatch(/- U1 at \(27\.5, 20\) mm, 0°: in the region drawn for block MCU/);
  });

  it("is a proposal: an agent proposes, the person keeps, drops or moves parts; saved in layout.json", () => {
    const { e, sk } = setup();
    const plan = planPlacement(e.state, e.state.sketches[sk]!, lookup)!;
    const id = e.dispatch(agent, { type: "layout.placement.propose", args: { sketch: sk, ...plan } }, { why: "placing from the sketch" }).created[0]!;
    const pl = () => e.state.layout!.placements[sk]!;
    expect(pl().uuid).toBe(id);
    expect(e.state.provenance[id]).toMatchObject({ origin: "ai" });
    expect(pl().parts.every((p) => p.status === "pending")).toBe(true);
    // Off the undo stack: undo takes back Ben's last sketch edit, not the proposal.
    e.undo(ben);
    expect(e.state.layout!.placements[sk]!.uuid).toBe(id);
    e.redo(ben);
    // An agent can't decide on its own; with the person's words it records their decision.
    expect(() => e.dispatch(agent, { type: "layout.placement.decide", args: { sketch: sk, refs: "all", decision: "accepted" } })).toThrow(/their words/);
    e.dispatch(agent, { type: "layout.placement.decide", args: { sketch: sk, refs: ["U1"], decision: "accepted", quote: "keep U1 there" } });
    expect(pl().parts.find((p) => p.ref === "U1")).toMatchObject({ status: "accepted", by: "Ben", quote: "keep U1 there", recordedBy: "claude-opus-5-5 (chat-1)" });
    e.dispatch(ben, { type: "layout.placement.decide", args: { sketch: sk, refs: ["C3"], decision: "rejected" } });
    e.dispatch(ben, { type: "layout.placement.move", args: { sketch: sk, ref: "R1", at: { x: 20, y: 30 }, rotation: 90 } });
    const r1 = pl().parts.find((p) => p.ref === "R1")!;
    expect(r1).toMatchObject({ at: { x: 20, y: 30 }, rotation: 90, status: "accepted", by: "Ben", moved: { rotation: 0 } });
    // An agent's move waits for the person.
    e.dispatch(agent, { type: "layout.placement.move", args: { sketch: sk, ref: "C1", at: { x: 22, y: 12 } } });
    expect(pl().parts.find((p) => p.ref === "C1")).toMatchObject({ status: "pending", moved: expect.anything() });
    e.dispatch(ben, { type: "layout.placement.decide", args: { sketch: sk, refs: "all", decision: "accepted" } });
    expect(pl().parts.filter((p) => p.status === "accepted")).toHaveLength(plan.parts.length - 1);
    expect(loadProject(saveProject(e.state)).project.layout).toEqual(e.state.layout);
    // Only board sketches; a part placed twice is refused.
    expect(() => e.dispatch(ben, { type: "layout.placement.propose", args: { sketch: "nope", parts: [] } })).toThrow(/No whiteboard/);
    expect(() => e.dispatch(ben, { type: "layout.placement.propose", args: { sketch: sk, parts: [plan.parts[0]!, plan.parts[0]!] } })).toThrow(/twice/);
  });

  it("leaves a group's followers unplaced when their chip has no place, and says why", () => {
    const { e, sk } = setup();
    e.dispatch(ben, { type: "sketch.shapes.remove", args: { sketch: sk, ids: ["r"] } });
    const plan = planPlacement(e.state, e.state.sketches[sk]!, lookup)!;
    expect(plan.parts.map((p) => p.ref)).toEqual(["J1"]);
    expect(plan.unplaced.find((u) => u.ref === "C1")!.why).toMatch(/follows U1, which has no place/);
    expect(plan.unplaced.find((u) => u.ref === "U1")!.why).toMatch(/no region or group/);
  });
});
