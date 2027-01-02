/**
 * Three reference circuits drawn by an agent through its tools and scored by the readability check (batch 33
 * g2, D0512; b5's point 3). claude-opus-5-5 planned each drawing as the drawing guide says (signal left to
 * right, supplies up, ground down, short wires, labels to name nets) and wrote the tool calls down here, so
 * the drawing is the same every run: no model runs in the test. The third is g13's switching demo redrawn;
 * the same circuit drawn the way g13's agent drew it (every connection a label stub, the diode lying sideways
 * between labels, a ground symbol over its reference) is scored too, and must score low.
 *
 * With G2_SHOTS=<dir> the four drawings are also written there as pictures (the report's screenshots).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { type Actor, checkReadability, computeNetlist, connectSession, placedPinsOf, type Project } from "@zhinu/core";
import { buildScene } from "@zhinu/render";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { SymbolLibraries } from "./library.ts";
const KICAD_SYMBOLS = new SymbolLibraries().available; // needs KiCad's symbol libraries on purpose: skipped without them (batch 38 b1, Q0041)

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_AGENT_EDITS = "direct";

const agent: Actor = { kind: "agent", id: "drawing-agent", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

type P = { x: number; y: number };
async function drawer(name: string) {
  const c = await connectSession(url, agent, WebSocket as never);
  const ctx: ToolContext = { call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project };
  const ok = async (tool: string, args: unknown) => {
    const r = await runTool(tool, args, ctx);
    if (r.isError) throw new Error(`${tool}: ${r.text}`);
    return r.text;
  };
  await ok("create_cell", { name, project: "reference-circuits" });
  const project = async () => (await ctx.project())!;
  const part = async (what: string, at: P, rotation: 0 | 90 | 180 | 270, reference: string, value?: string, parameters?: Record<string, string>) => {
    if (what.startsWith("generic:")) await ok("place_library_part", { library: "generic", cell: what.slice(8), at, rotation, reference, ...(value ? { value } : {}), ...(parameters ? { parameters } : {}) });
    else await ok("place_part", { part: what, at, rotation, reference, ...(value ? { value } : {}) });
  };
  /** Where a pin is on the sheet. */
  const pin = async (ref: string, n: string): Promise<P> => {
    const p = await project();
    const doc = p.sheets[p.rootFile]!;
    const s = doc.symbols.find((x) => x.annotations[0]?.reference === ref || x.fields["Reference"] === ref)!;
    const q = placedPinsOf(doc, s).find((x) => x.pin.number === n || x.pin.name === n);
    if (!q) throw new Error(`No pin ${ref}.${n}`);
    return q.at;
  };
  const wire = (...points: P[]) => ok("draw_wire", { points });
  return { c, ctx, ok, part, pin, wire, project };
}

function picture(project: Project, file: string) {
  const doc = project.sheets[project.rootFile]!;
  const scene = buildScene(project);
  const xs: number[] = [], ys: number[] = [];
  for (const s of doc.symbols) (xs.push(s.at.x), ys.push(s.at.y));
  const x0 = Math.min(...xs) - 30, y0 = Math.min(...ys) - 30, x1 = Math.max(...xs) + 30, y1 = Math.max(...ys) + 30;
  const k = 8, cv = createCanvas(Math.round((x1 - x0) * k), Math.round((y1 - y0) * k)), g = cv.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, cv.width, cv.height);
  const X = (x: number) => (x - x0) * k, Y = (y: number) => (y - y0) * k;
  for (const p of scene.prims) {
    if (p.role === "paper") continue;
    g.strokeStyle = g.fillStyle = p.role === "wire" ? "#2a7a2a" : p.role.includes("abel") ? "#9a3a00" : "#202060";
    g.lineWidth = 1.5;
    if (p.t === "text") {
      g.font = `${Math.round(p.size * k)}px sans-serif`;
      g.textAlign = p.h === "left" ? "left" : p.h === "right" ? "right" : "center";
      g.textBaseline = p.v === "top" ? "top" : p.v === "bottom" ? "bottom" : "middle";
      g.save();
      g.translate(X(p.at.x), Y(p.at.y));
      if (p.angle === 90) g.rotate(-Math.PI / 2);
      g.fillText(p.text, 0, 0);
      g.restore();
      continue;
    }
    g.beginPath();
    if (p.t === "line") p.pts.forEach((q, i) => (i ? g.lineTo(X(q.x), Y(q.y)) : g.moveTo(X(q.x), Y(q.y))));
    else if (p.t === "circle") g.arc(X(p.c.x), Y(p.c.y), p.r * k, 0, Math.PI * 2);
    else if (p.t === "arc") g.arc(X(p.c.x), Y(p.c.y), p.r * k, p.a0, p.a1, p.ccw);
    else continue;
    if (p.t === "line" && p.closed) g.closePath();
    if (p.t === "circle" && p.fill) g.fill();
    g.stroke();
  }
  writeFileSync(file, cv.toBuffer("image/png"));
}

const shots = process.env.G2_SHOTS;
const scored: Record<string, number> = {};
async function finish(d: Awaited<ReturnType<typeof drawer>>, name: string) {
  const p = await d.project();
  const text = await d.ok("check_readability", {});
  const r = checkReadability(p);
  scored[name] = r.score;
  if (shots) {
    mkdirSync(shots, { recursive: true });
    picture(p, join(shots, `${name}.png`));
    writeFileSync(join(shots, `${name}.txt`), `${text}\n`);
  }
  d.c.close();
  return { r, text, p };
}

describe("reference circuits, drawn through the tools and scored by the readability check (D0512)", () => {
  it("an LED torch: battery, switch, resistor, LED, all generic parts", async () => {
    const d = await drawer("led-torch");
    await d.part("generic:Battery", { x: 50.8, y: 76.2 }, 0, "BT1", "3V");
    await d.part("generic:Switch", { x: 63.5, y: 63.5 }, 0, "SW1");
    await d.part("Device:R", { x: 78.74, y: 63.5 }, 90, "R1", "47");
    await d.part("Device:LED", { x: 91.44, y: 72.39 }, 270, "D1", "white");
    const bp = await d.pin("BT1", "1"), bm = await d.pin("BT1", "2"), s1 = await d.pin("SW1", "1"), s2 = await d.pin("SW1", "2");
    const r1 = await d.pin("R1", "1"), r2 = await d.pin("R1", "2"), la = await d.pin("D1", "A"), lk = await d.pin("D1", "K");
    await d.wire(bp, { x: bp.x, y: s1.y }, s1);
    await d.wire(s2, r1);
    await d.wire(r2, { x: la.x, y: r2.y }, la);
    await d.wire(lk, { x: lk.x, y: bm.y + 2.54 }, { x: bm.x, y: bm.y + 2.54 }, bm);
    await d.ok("add_power", { pin: "BT1.2", symbol: "GND" });
    await d.ok("add_label", { pin: "SW1.1", name: "vbat" });
    await d.ok("add_label", { pin: "R1.1", name: "vsw" });
    await d.ok("add_label", { pin: "D1.2", name: "led_a" });
    const { r, p } = await finish(d, "led-torch");
    expect(computeNetlist(p).nets.filter((n) => n.nodes.length > 1)).toHaveLength(4);
    expect(r.findings.map((f) => f.message)).toEqual([]);
    expect(r.score).toBeGreaterThanOrEqual(90);
  }, 60_000);

  it("a Sallen-Key low-pass: source, two resistors, two capacitors, an op-amp on ±5 V", async () => {
    const d = await drawer("sallen-key");
    await d.part("generic:V", { x: 38.1, y: 81.28 }, 0, "V1", "SIN(0 1 1k)");
    await d.part("Device:R", { x: 50.8, y: 76.2 }, 90, "R1", "10k");
    await d.part("Device:R", { x: 66.04, y: 76.2 }, 90, "R2", "10k");
    await d.part("Device:C", { x: 71.12, y: 83.82 }, 0, "C2", "10n");
    await d.part("Device:C", { x: 77.47, y: 55.88 }, 90, "C1", "22n");
    await d.part("generic:OpAmp", { x: 88.9, y: 78.74 }, 0, "U1");
    const v1 = await d.pin("V1", "1"), r1a = await d.pin("R1", "1"), r1b = await d.pin("R1", "2"), r2a = await d.pin("R2", "1"), r2b = await d.pin("R2", "2");
    const c2a = await d.pin("C2", "1"), c1a = await d.pin("C1", "1"), c1b = await d.pin("C1", "2");
    const inP = await d.pin("U1", "3"), inN = await d.pin("U1", "2"), out = await d.pin("U1", "6");
    await d.wire(v1, r1a);
    await d.wire(r1b, r2a);
    await d.wire(r2b, inP);
    await d.wire(c2a, { x: c2a.x, y: inP.y });
    const mid = { x: (r1b.x + r2a.x) / 2, y: r1b.y };
    await d.wire(mid, { x: mid.x, y: c1a.y }, c1a);
    const right = out.x + 5.08;
    await d.wire(c1b, { x: right, y: c1b.y }, { x: right, y: out.y });
    await d.wire(out, { x: right + 7.62, y: out.y });
    await d.wire(inN, { x: inN.x - 1.27, y: inN.y }, { x: inN.x - 1.27, y: inN.y + 20.32 }, { x: right, y: inN.y + 20.32 }, { x: right, y: out.y });
    await d.ok("add_power", { pin: "V1.2", symbol: "GND" });
    await d.ok("add_power", { pin: "C2.2", symbol: "GND" });
    await d.ok("add_power", { pin: "U1.7", symbol: "+5V" });
    await d.ok("add_power", { pin: "U1.4", symbol: "-5V" });
    await d.ok("add_label", { pin: "R1.1", name: "vin" });
    await d.ok("add_label", { at: { x: right + 7.62, y: out.y }, name: "vout" });
    await d.ok("add_label", { pin: "U1.3", name: "vp" });
    await d.ok("add_label", { pin: "R2.1", name: "fb" });
    const { r } = await finish(d, "sallen-key");
    expect(r.findings.map((f) => f.message)).toEqual([]);
    expect(r.score).toBeGreaterThanOrEqual(90);
  }, 60_000);

  it("g13's switching demo redrawn: a solenoid switched by an NMOS, flyback diode, 12 V supply, pulse drive", async () => {
    const d = await drawer("switching-demo");
    await d.part("generic:V", { x: 50.8, y: 81.28 }, 0, "V1", "12");
    await d.part("generic:V", { x: 76.2, y: 81.28 }, 0, "V2", "PULSE(0 5 0 1u 1u 5m 10m)");
    await d.part("Device:R", { x: 91.44, y: 76.2 }, 90, "R1", "100");
    await d.part("generic:Q_NMOS", { x: 106.68, y: 76.2 }, 0, "Q1");
    await d.part("Device:L", { x: 109.22, y: 58.42 }, 0, "L1", "10m");
    await d.part("Device:D", { x: 124.46, y: 58.42 }, 90, "D2", "1N4148");
    const v2 = await d.pin("V2", "1"), r1a = await d.pin("R1", "1"), r1b = await d.pin("R1", "2"), g = await d.pin("Q1", "G"), dr = await d.pin("Q1", "D");
    const l1 = await d.pin("L1", "1"), l2 = await d.pin("L1", "2"), k = await d.pin("D2", "K"), a = await d.pin("D2", "A");
    await d.wire(v2, r1a);
    await d.wire(r1b, g);
    await d.wire(l2, dr);
    await d.wire(l1, k);
    await d.wire(l2, { x: a.x, y: l2.y }, a);
    await d.ok("add_power", { pin: "V1.1", symbol: "+12V" });
    await d.ok("add_power", { pin: "V1.2", symbol: "GND" });
    await d.ok("add_power", { pin: "V2.2", symbol: "GND" });
    await d.ok("add_power", { pin: "Q1.2", symbol: "GND" });
    await d.ok("add_power", { pin: "L1.1", symbol: "+12V" });
    await d.ok("add_label", { pin: "R1.1", name: "drive" });
    await d.ok("add_label", { pin: "Q1.1", name: "gate" });
    await d.ok("add_label", { pin: "L1.2", name: "drain" });
    const { r, p } = await finish(d, "switching-demo");
    expect(computeNetlist(p).nets.find((n) => n.name.endsWith("drain"))!.nodes.map((x) => `${x.ref}.${x.pin}`).sort()).toEqual(["D2.2", "L1.2", "Q1.3"]);
    expect(r.findings.map((f) => f.message)).toEqual([]);
    expect(r.score).toBeGreaterThanOrEqual(90);
  }, 60_000);

  it.skipIf(!KICAD_SYMBOLS)("the same switching demo drawn as g13's agent drew it scores low: labels only, the diode sideways, ground over a reference", async () => {
    const d = await drawer("switching-demo-labels");
    // Parts spread out with nothing but labels on their pins (the screenshot of solenoid-switching-demo).
    await d.part("generic:V", { x: 30.48, y: 50.8 }, 0, "V1", "12");
    await d.part("generic:V", { x: 30.48, y: 101.6 }, 0, "V2", "PULSE(0 5 0 1u 1u 5m 10m)");
    await d.part("Device:R", { x: 88.9, y: 101.6 }, 90, "R1", "100");
    await d.part("generic:Q_NMOS", { x: 139.7, y: 101.6 }, 0, "Q1");
    await d.part("Device:L", { x: 139.7, y: 50.8 }, 0, "L1", "10m");
    await d.part("Device:D", { x: 177.8, y: 76.2 }, 0, "D2", "1N4148");
    for (const [pin, net] of [["V1.1", "V12"], ["V2.1", "DRIVE"], ["R1.1", "DRIVE"], ["R1.2", "GATE"], ["Q1.1", "GATE"], ["Q1.3", "DRAIN"], ["L1.2", "DRAIN"], ["L1.1", "V12"], ["D2.1", "V12"], ["D2.2", "DRAIN"]] as const) {
      await d.ok("add_label", { pin, name: net });
    }
    for (const pin of ["V1.2", "V2.2", "Q1.2"]) await d.ok("add_power", { pin, symbol: "GND" });
    // A ground symbol dropped right on the diode's reference, as in the screenshot (beside it, its name steps aside: D0584).
    const p0 = await d.project();
    const d2 = p0.sheets[p0.rootFile]!.symbols.find((s) => s.annotations[0]?.reference === "D2")!;
    const refAt = d2.fieldStyles["Reference"]!.at;
    await d.ok("place_part", { part: "power:GND", kicad: true, at: { x: refAt.x, y: refAt.y - 1.27 } });
    const { r } = await finish(d, "switching-demo-labels");
    const rules = new Set(r.findings.map((f) => f.rule));
    expect(rules).toContain("read_labels_only");
    expect(rules).toContain("read_overlap");
    expect(r.score).toBeLessThan(60);
    // Same circuit: the readable one scores far higher.
    expect(scored["switching-demo"]! - r.score).toBeGreaterThan(30);
  }, 60_000);

  it.skipIf(!KICAD_SYMBOLS)("each rule, drawn wrong on purpose through the tools: label stub, wire across a part, far part, off the page, ground upside down, text over a part", async () => {
    const d = await drawer("each-rule");
    await d.part("Device:R", { x: 50.8, y: 50.8 }, 90, "R1", "1k");
    await d.part("Device:R", { x: 76.2, y: 50.8 }, 90, "R2", "1k");
    // Two labels 17.8 mm apart join R1 and R2: a short wire would do.
    await d.ok("add_label", { pin: "R1.2", name: "mid" });
    await d.ok("add_label", { pin: "R2.1", name: "mid" });
    // A wire straight across R3's body.
    await d.part("Device:R", { x: 50.8, y: 76.2 }, 90, "R3", "1k");
    await d.wire({ x: 40.64, y: 76.2 }, { x: 60.96, y: 76.2 });
    // R4 far from what it connects to (R1.1, through a wire end to a label).
    await d.part("Device:R", { x: 250, y: 160 }, 90, "R4", "1k");
    await d.ok("add_label", { pin: "R4.1", name: "far" });
    await d.ok("add_label", { pin: "R1.1", name: "far" });
    // R5 off the page.
    await d.part("Device:R", { x: 320, y: 50.8 }, 90, "R5", "1k");
    // A ground pointing up.
    await d.ok("place_part", { part: "power:GND", kicad: true, at: { x: 101.6, y: 76.2 }, rotation: 180 });
    // R6's value written over R7's body.
    await d.part("Device:R", { x: 127, y: 50.8 }, 90, "R6", "1k");
    await d.part("Device:R", { x: 127, y: 53.34 }, 0, "R7", "1k");
    // check_cell says the score in one line; show marks the findings on the sheet like the electrical check.
    expect(await d.ok("check_cell", { show: false })).toMatch(/Readability \d+ \/ 100 \(\d+ findings: check_readability lists them/);
    expect(await d.ok("check_readability", { show: true })).toMatch(/Marked on the schematic/);
    const marks = Object.values((await d.project()).overlays).filter((o) => o.group === "readability");
    expect(marks.length).toBe(checkReadability(await d.project()).findings.length);
    // Marks of an earlier check are cleared by the next one even with show off (batch 33 review).
    expect(await d.ok("check_readability", { show: false })).not.toMatch(/Marked on the schematic/);
    expect(Object.values((await d.project()).overlays).filter((o) => o.group === "readability")).toHaveLength(0);
    // One page's check clears and marks only that page.
    const page = Object.keys((await d.project()).sheets)[0]!;
    await d.ok("check_readability", { show: true, sheet: page });
    expect(Object.values((await d.project()).overlays).filter((o) => o.group === "readability").length).toBeGreaterThan(0);
    await d.ok("clear_my_overlays", { group: "readability", kinds: "all" });
    expect(Object.values((await d.project()).overlays).filter((o) => o.group === "readability")).toHaveLength(0);
    const { r } = await finish(d, "each-rule");
    const rules = r.findings.map((f) => `${f.rule} ${f.message}`);
    expect(rules).toContainEqual(expect.stringMatching(/^read_label_stub Label mid joins two places only/));
    expect(rules).toContainEqual(expect.stringMatching(/^read_wire_through_part A wire runs across R3/));
    expect(rules).toContainEqual(expect.stringMatching(/^read_far_part R4 is \d+ mm from the nearest thing it connects to/));
    expect(rules).toContainEqual(expect.stringMatching(/^read_off_page R5 is off the page/));
    expect(rules).toContainEqual(expect.stringMatching(/^power_upside_down Power symbol GND is upside down/));
    expect(rules).toContainEqual(expect.stringMatching(/^read_overlap (R6|R7).* (R6|R7)/));
  }, 60_000);
});
