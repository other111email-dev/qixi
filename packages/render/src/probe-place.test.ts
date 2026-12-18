/** Probes lean clear of text (D0340): a crowded pin row, two probes apart, and the cost on a big design. */
import { describe, expect, it } from "vitest";
import { icDesign, partCount } from "../../../fixtures/ic-design/generate.ts";
import { lodIndex } from "./lod.ts";
import { PROBE_SCALE, probeAngle } from "./probe.ts";
import { CROSS_COST, obstaclesNear, placeProbes, probeCandidates, textBoxesNear } from "./probe-place.ts";
import { buildScene, type Prim, type Scene } from "./scene.ts";

const text = (x: number, y: number, s: string, role: Prim["role"] = "pinName", id = "u1"): Prim => ({ t: "text", at: { x, y }, text: s, size: 1.27, angle: 0, h: "left", v: "center", bold: false, italic: false, role, ref: { kind: "symbol", id } });
const scene = (prims: Prim[]): Scene => ({ path: "/r", file: "r.kicad_sch", paper: { x: 297, y: 210 }, prims, bounds: { min: { x: 0, y: 0 }, max: { x: 297, y: 210 } } });
/** 8 px per mm: a close-up where pin text (1.27 mm) is drawn (≈ 10 px; below 6 px lod.ts doesn't draw it, so there is nothing to avoid). */
const SCALE = 8;

/** Prints a timing for the record (portable package: no console types). */
const log = (s: string) => (globalThis as unknown as { console: { log(s: string): void } }).console.log(s);

describe("probe candidates (D0340)", () => {
  it("start at the default lean, 8 leans, both label sides when upright", () => {
    for (const pol of ["red", "black"] as const) {
      const c = probeCandidates(pol);
      expect(c[0]!.angle).toBeCloseTo(probeAngle(pol));
      expect(c).toHaveLength(10);
      expect(new Set(c.map((x) => x.angle.toFixed(3))).size).toBe(8);
    }
  });
});

describe("placing probes clear of text (D0340)", () => {
  // Y1's pin row: a column of pin names and numbers above and beside the tip (like "V+", "EN", "GND" over Y1).
  const tip = { x: 100, y: 100 };
  const crowded: Prim[] = [];
  for (let y = 60; y <= 99; y += 2) for (let x = 60; x <= 140; x += 8) crowded.push(text(x, y, y % 4 ? "EN" : "V+"));
  crowded.push(text(101, 101.5, "4", "pinNumber"), text(80, 104, "Y1", "reference"));
  const sc = scene(crowded);

  it("the default lean would cover the pin text; the chosen one covers nothing and points away from it", () => {
    const [def] = placeProbes(scene([]), SCALE, [{ tip, polarity: "red", labelWidth: 90 }]);
    expect(def!.angle).toBeCloseTo(probeAngle("red")); // nothing around: the default
    const [p] = placeProbes(sc, SCALE, [{ tip, polarity: "red", labelWidth: 90 }]);
    expect(p!.overlap).toBe(0);
    expect(Math.sin(p!.angle)).toBeGreaterThan(0); // downward, out of the text above
    // And the default really did overlap (so the test means something).
    expect(textBoxesNear(sc, { min: { x: 100, y: 60 }, max: { x: 140, y: 100 } }).length).toBeGreaterThan(10);
  });

  it("a red and a black probe at the same spot don't put their labels on each other", () => {
    const [r, b] = placeProbes(sc, SCALE, [{ tip, polarity: "red", labelWidth: 90 }, { tip: { x: 100, y: 102.54 }, polarity: "black", labelWidth: 40 }]);
    // D0490: placed together, the red may take a sliver of the pin number rather than lean at the black below it.
    expect(r!.overlap).toBeLessThan(0.5);
    expect(b!.overlap).toBe(0);
    expect(r!.angle).not.toBeCloseTo(b!.angle);
    expect(r!.crosses || b!.crosses).toBe(false);
  });

  it("takes the least covering one when nothing is clear", () => {
    const full: Prim[] = [];
    for (let y = 40; y <= 160; y += 2) for (let x = 40; x <= 160; x += 6) if (!(y > 100 && x < 100)) full.push(text(x, y, "GND"));
    const [p] = placeProbes(scene(full), SCALE, [{ tip, polarity: "red", labelWidth: 90 }]);
    // The only gap is down-left.
    expect(Math.cos(p!.angle)).toBeLessThan(0);
    expect(Math.sin(p!.angle)).toBeGreaterThan(0);
  });
});

describe("cost (D0340: Ben, 'don't want tradeoff speed')", () => {
  const project = icDesign();
  const sc = buildScene(project, undefined, { all: Infinity });
  it("placing two probes on a fully exploded 10000+ part design takes well under a few ms", () => {
    expect(partCount(project)).toBeGreaterThan(1000);
    const pins = sc.prims.filter((p): p is Extract<Prim, { t: "line" }> => p.t === "line" && p.role === "pin");
    const t0 = Date.now();
    lodIndex(sc); // built for drawing anyway; timed for the record
    const indexMs = Date.now() - t0;
    const tips = [pins[Math.floor(pins.length / 3)]!.pts[0]!, pins[Math.floor(pins.length / 2)]!.pts[0]!];
    const runs = 200;
    const times: number[] = [];
    for (const scale of [SCALE, 20, 0.5]) {
      placeProbes(sc, scale, [{ tip: tips[0]!, polarity: "red", labelWidth: 90 }]); // warm up
      const t = Date.now();
      for (let i = 0; i < runs; i++) placeProbes(sc, scale, [{ tip: tips[0]!, polarity: "red", labelWidth: 90 }, { tip: tips[1]!, polarity: "black", labelWidth: 40 }], PROBE_SCALE);
      times.push((Date.now() - t) / runs);
    }
    log(`probe placement: ${partCount(project)} parts, ${sc.prims.length} prims; lod index ${indexMs.toFixed(1)} ms (once per scene, shared with drawing); a red + black pair at 8 / 20 / 0.5 px per mm: ${times.map((x) => x.toFixed(3)).join(" / ")} ms`);
    // Generous so a busy machine doesn't fail it; the recorded numbers are in D0340.
    for (const ms of times) expect(ms).toBeLessThan(5);
  });
});

describe("the test LED case: R1's two pins (D0490)", () => {
  // KiCad's Device:R, 2.032 × 5.08 mm body, pins 1.27 mm long, wires on to the LED and the supply; the reference and value beside it.
  const line = (pts: { x: number; y: number }[], role: Prim["role"], ref?: Prim["ref"]): Prim => ({ t: "line", pts, width: 0.15, role, ...(ref ? { ref } : {}) });
  const sym = { kind: "symbol" as const, id: "r1" };
  const pin = (n: string) => ({ kind: "pin" as const, id: "r1", pin: n });
  /** R1 at 100,100, vertical (`horizontal`: turned 90°), pin 1's tip and pin 2's tip. */
  function r1(horizontal: boolean) {
    const P = (x: number, y: number) => (horizontal ? { x: 100 + y, y: 100 - x } : { x: 100 + x, y: 100 + y });
    const prims: Prim[] = [
      line([P(-1.016, -2.54), P(1.016, -2.54), P(1.016, 2.54), P(-1.016, 2.54), P(-1.016, -2.54)], "body", sym),
      line([P(0, -3.81), P(0, -2.54)], "pin", pin("1")),
      line([P(0, 3.81), P(0, 2.54)], "pin", pin("2")),
      text(horizontal ? 97 : 102.5, horizontal ? 97.5 : 99.4, "R1", "reference", "r1"),
      text(horizontal ? 97 : 102.5, horizontal ? 103 : 101.6, "330", "value", "r1"),
      line([P(0, -3.81), P(0, -15)], "wire", { kind: "wire", id: "w1" }),
      line([P(0, 3.81), P(0, 15)], "wire", { kind: "wire", id: "w2" }),
    ];
    return { sc: scene(prims), red: P(0, -3.81), black: P(0, 3.81), body: { x: 100, y: 100 } };
  }
  for (const horizontal of [false, true]) {
    it(`${horizontal ? "turned 90°" : "upright"}: the red and black don't cross, cover neither R1's body nor its text, and lean away from R1`, () => {
      const { sc, red, black, body } = r1(horizontal);
      for (const scale of [SCALE, 20]) {
        const [r, b] = placeProbes(sc, scale, [{ tip: red, polarity: "red", labelWidth: 90 }, { tip: black, polarity: "black", labelWidth: 30 }]);
        expect(r!.crosses).toBe(false);
        expect(b!.crosses).toBe(false);
        for (const [p, tip] of [[r!, red], [b!, black]] as const) {
          // Away from R1's middle: the lean points out of the part, not into it.
          const toBody = { x: body.x - tip.x, y: body.y - tip.y };
          expect(Math.cos(p.angle) * toBody.x + Math.sin(p.angle) * toBody.y).toBeLessThanOrEqual(1e-9);
          // Not lying along its wire (which runs straight out from the pin).
          const wire = { x: tip.x - body.x, y: tip.y - body.y };
          const along = Math.abs(Math.cos(p.angle) * wire.x + Math.sin(p.angle) * wire.y) / Math.hypot(wire.x, wire.y);
          expect(along).toBeLessThan(0.99);
        }
        // Clear of the body and the text: nothing but a little wire under them.
        const covered = obstaclesNear(sc, { min: { x: 80, y: 80 }, max: { x: 120, y: 120 } }, scale).filter((o) => o.kind !== "wire");
        expect(covered.length).toBeGreaterThan(3);
        expect(r!.score).toBeLessThan(CROSS_COST);
        expect(b!.score).toBeLessThan(CROSS_COST);
      }
    });
  }

  it("the old default (black up-left, red up-right) on an upright R1 sends the black into its body: now it doesn't", () => {
    const { sc, black } = r1(false);
    const [b] = placeProbes(sc, SCALE, [{ tip: black, polarity: "black", labelWidth: 30 }]);
    // Pin 2 is at the bottom: it leans out of R1 (sideways or down), never up into it.
    expect(Math.sin(b!.angle)).toBeGreaterThan(-1e-9);
  });

  it("two probes crossing is taken only when nothing else fits", () => {
    // Two probes 1 mm apart, side by side, each on its own: the pair never crosses.
    const [a, b] = placeProbes(scene([]), SCALE, [{ tip: { x: 100, y: 100 }, polarity: "black", labelWidth: 40 }, { tip: { x: 101, y: 100 }, polarity: "red", labelWidth: 40 }]);
    expect(a!.crosses || b!.crosses).toBe(false);
    // A fixed lean is kept.
    const [f] = placeProbes(scene([]), SCALE, [{ tip: { x: 100, y: 100 }, polarity: "red", labelWidth: 40, angle: Math.PI / 2 }]);
    expect(f!.angle).toBeCloseTo(Math.PI / 2);
  });
});
