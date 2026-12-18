/**
 * Porting through the chat (batch 32 g11, D0509), through the live session and the agent's tools, with no
 * model: the "original" is the rc_filter fixture drawn into a picture by plain code (and a made-up datasheet
 * PDF for a PDF's words). look_at_original lists a folder, shows a page with its mapping and words;
 * compare_to_original scores the cell on its own picture as matching and names a part moved off it;
 * compare_netlist agrees with the cell's own nets and says what a wrong reading gets wrong; set_page_size.
 */
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { type Actor, computeNetlist, connectSession, placedPinsOf } from "@zhinu/core";
import { buildScene } from "@zhinu/render";
import { runTool, type ToolContext } from "@zhinu/agent";
import { exportSheet } from "@zhinu/kicad-io";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { defaultMapping, tileRegion } from "./porting.ts";
import { withAttachments } from "./chat.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_AGENT_EDITS = "direct";

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const ORIGINALS = mkdtempSync(join(tmpdir(), "zhinu-originals-"));
const agent: Actor = { kind: "agent", id: "port-agent", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());
const connect = () => connectSession(url, agent, WebSocket as never);
const ctxOf = (c: Awaited<ReturnType<typeof connect>>): ToolContext => ({ call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project });
const ok = async (name: string, args: unknown, ctx: ToolContext) => {
  const r = await runTool(name, args, ctx);
  if (r.isError) throw new Error(r.text);
  return r;
};

describe("porting tools (D0509)", () => {
  it("look, compare, netlist and page size, through the agent's tools", async () => {
    const c = await connect();
    await c.call("cell.open", { id: "fixture/rc_filter" });
    const ctx = ctxOf(c);
    const project = (await c.call("state.get", {}))!.project;
    const doc = project.sheets[project.rootFile]!;

    // The original: the page drawn as a picture of the paper (4 px per mm), lines only, as a scan would show it.
    const pxPerMm = 4, W = Math.round(doc.paper.x * pxPerMm), H = Math.round(doc.paper.y * pxPerMm);
    const cv = createCanvas(W, H), g = cv.getContext("2d");
    g.fillStyle = "#fbfbf6";
    g.fillRect(0, 0, W, H);
    g.strokeStyle = "#202020";
    g.lineWidth = 2;
    for (const p of buildScene(project).prims) {
      if (p.role === "paper") continue;
      g.beginPath();
      if (p.t === "line") p.pts.forEach((q, i) => (i ? g.lineTo(q.x * pxPerMm, q.y * pxPerMm) : g.moveTo(q.x * pxPerMm, q.y * pxPerMm)));
      else if (p.t === "circle") g.arc(p.c.x * pxPerMm, p.c.y * pxPerMm, p.r * pxPerMm, 0, Math.PI * 2);
      else if (p.t === "arc") g.arc(p.c.x * pxPerMm, p.c.y * pxPerMm, p.r * pxPerMm, p.a0, p.a1, p.ccw);
      else continue;
      if (p.t === "line" && p.closed) g.closePath();
      g.stroke();
    }
    const png = join(ORIGINALS, "rc_filter.png");
    writeFileSync(png, cv.toBuffer("image/png"));
    copyFileSync(join(import.meta.dirname, "../../../fixtures/datasheets/ZRC_L.pdf"), join(ORIGINALS, "ZRC_L.pdf"));

    // A folder lists its originals.
    const list = await ok("look_at_original", { path: ORIGINALS }, ctx);
    expect(list.text).toMatch(/2 originals/);
    expect(list.text).toContain("rc_filter.png");

    // A picture: shown, with the mapping that fits it on the cell's paper (0.25 mm per pixel here).
    const look = await ok("look_at_original", { path: png }, ctx);
    expect(look.images?.length).toBe(1);
    expect(look.text).toMatch(/Page mapping: sheet mm = \(0, 0\) \+ 0\.25 × px/);
    const tile = await ok("look_at_original", { path: png, tile: "2x2:4" }, ctx);
    expect(tile.text).toMatch(/Shown: x \d/);

    // A PDF: its words, and where they land on the sheet.
    const pdf = await ok("look_at_original", { path: join(ORIGINALS, "ZRC_L.pdf") }, ctx);
    expect(pdf.text).toMatch(/page 1 of 2/);
    expect(pdf.text).toMatch(/ZRC_L.* @ \(\d+(\.\d+)?, \d+(\.\d+)?\)/);

    // The drawing check: the cell on its own picture matches; nothing off.
    const same = await ok("compare_to_original", { path: png }, ctx);
    const score = Number(/matches the original: ([\d.]+) %/.exec(same.text)![1]);
    expect(score).toBeGreaterThan(90);
    expect(same.text).toMatch(/All \d+ parts, labels, wire stretches and notes are within 5\.94 mm/);
    // KiCad's Device:R, Device:C and power:GND are library parts (D0512): checked by pins and box.
    expect(same.text).toMatch(/3 parts from a library checked by pins and box/);
    expect(same.text).toMatch(/Proportions agree/);
    expect(same.images?.length).toBe(1);

    // Move a part 30 mm down, into empty paper: it's named, with the move back.
    const r1 = doc.symbols.find((s) => s.annotations[0]?.reference === "R1") ?? doc.symbols[0]!;
    const ref = r1.annotations[0]!.reference;
    await c.call("dispatch", { commands: [{ type: "objects.move", args: { uuids: [r1.uuid], delta: { x: 0, y: 30.48 } } }] as never, why: "test" });
    const moved = await ok("compare_to_original", { path: png }, ctx);
    expect(moved.text).toMatch(new RegExp(`- ${ref} \\(library part: 0 of 2 pins on the drawn ones[^)]*\\) at .*fits best moved by \\(-?[\\d.]+, -(29|30|31)`));
    expect(Number(/matches the original: ([\d.]+) %/.exec(moved.text)![1])).toBeLessThan(score);
    await c.call("dispatch", { commands: [{ type: "objects.move", args: { uuids: [r1.uuid], delta: { x: 0, y: -30.48 } } }] as never, why: "test" });

    // Connectivity: the cell's own nets agree; a wrong reading doesn't.
    const nets = computeNetlist((await c.call("state.get", {}))!.project).nets.map((n) => ({ name: n.name, pins: n.nodes.map((x) => `${x.ref}.${x.pin}`) }));
    expect((await ok("compare_netlist", { nets }, ctx)).text).toMatch(/Connectivity is the same as your reading/);
    // A reading that joins R1's two ends (a wire read that isn't there).
    const wrong = nets.map((n) => (n.pins.includes("C1.1") ? { ...n, pins: [...n.pins, "R1.1"] } : n));
    const diff = await ok("compare_netlist", { nets: wrong }, ctx);
    expect(diff.text).toMatch(/Connectivity differs/);
    expect(diff.text).toMatch(/Pins on a net in your reading but on none in the cell: R1\.1/);

    // A page at the original's size; the KiCad file says so.
    expect((await ok("set_page_size", { size: "A3" }, ctx)).text).toMatch(/420 × 297 mm/);
    const after = (await c.call("state.get", {}))!.project;
    expect(after.sheets[after.rootFile]!.paper).toEqual({ x: 420, y: 297 });
    expect(exportSheet(after.sheets[after.rootFile]!, after)).toMatch(/\(paper "A3"\)/);
    await ok("set_page_size", { size: "A4" }, ctx);

    // Errors that help: a relative path, both sources.
    expect((await runTool("look_at_original", { path: "x.pdf" }, ctx)).text).toMatch(/full path/);
    expect((await runTool("compare_to_original", { path: png, image: "img-1" }, ctx)).text).toMatch(/not both/);
    c.close();
  }, 60_000);
});

describe("library parts and ported notes in the drawing check (D0512)", () => {
  it("a library part drawn differently is on when its pins and box land on the drawn ones; notes count where they stand", async () => {
    const c = await connect();
    await c.call("cell.open", { id: "fixture/rc_filter" });
    const ctx = ctxOf(c);
    const project = (await c.call("state.get", {}))!.project;
    const doc = project.sheets[project.rootFile]!;
    const r1 = doc.symbols.find((s) => s.annotations[0]?.reference === "R1")!;
    const pins = placedPinsOf(doc, r1).map((q) => q.at);
    // The original: the page, but R1 drawn as a hand-drawn zigzag between its pin ends (not KiCad's box),
    // and a handwritten note (scribbles) top right.
    const pxPerMm = 4, W = Math.round(doc.paper.x * pxPerMm), H = Math.round(doc.paper.y * pxPerMm);
    const cv = createCanvas(W, H), g = cv.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, W, H);
    g.strokeStyle = "#202020";
    g.lineWidth = 2;
    const P = (x: number, y: number) => [x * pxPerMm, y * pxPerMm] as const;
    for (const p of buildScene(project).prims) {
      if (p.role === "paper" || (p.inner?.ref ?? p.ref)?.id === r1.uuid) continue;
      g.beginPath();
      if (p.t === "line") p.pts.forEach((q, i) => (i ? g.lineTo(...P(q.x, q.y)) : g.moveTo(...P(q.x, q.y))));
      else if (p.t === "circle") g.arc(p.c.x * pxPerMm, p.c.y * pxPerMm, p.r * pxPerMm, 0, Math.PI * 2);
      else if (p.t === "arc") g.arc(p.c.x * pxPerMm, p.c.y * pxPerMm, p.r * pxPerMm, p.a0, p.a1, p.ccw);
      else continue;
      if (p.t === "line" && p.closed) g.closePath();
      g.stroke();
    }
    // R1's zigzag: along the line between its pins, 1.5 mm to each side.
    const [a, b] = [pins[0]!, pins[1]!];
    const len = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    g.beginPath();
    g.moveTo(...P(a.x, a.y));
    for (let i = 1; i < 12; i++) {
      const t = (len * i) / 12, side = i === 1 || i === 11 ? 0 : i % 2 ? 1.5 : -1.5;
      g.lineTo(...P(a.x + ux * t - uy * side, a.y + uy * t + ux * side));
    }
    g.lineTo(...P(b.x, b.y));
    g.stroke();
    // The note: letter-sized scribbles at (200, 40)–(222, 44) mm.
    for (let x = 200; x < 222; x += 3) {
      g.beginPath();
      g.moveTo(...P(x, 44));
      g.lineTo(...P(x + 1, 40));
      g.lineTo(...P(x + 2, 44));
      g.stroke();
    }
    const png = join(ORIGINALS, "rc_filter-hand.png");
    writeFileSync(png, cv.toBuffer("image/png"));

    // R1 is a library part (KiCad's Device:R): its pins and box are on the zigzag, so it's on, though the shapes differ.
    const first = await ok("compare_to_original", { path: png }, ctx);
    expect(first.text).not.toMatch(/- R1 /);
    expect(first.text).toMatch(/3 parts from a library checked by pins and box/);
    // The note isn't ported yet: it's missing, at about (200, 40) mm.
    expect(first.text).toMatch(/\((19\d|20\d|21\d)(\.\d+)?, (3\d|4\d)(\.\d+)?\) \d/);

    // Ported as a sketched note in its place: no longer missing, counted.
    await ok("sketch", { place: "sheet", shapes: [{ kind: "text", at: { x: 199, y: 39 }, text: "5V版: R5 不装", size: 4 }], title: "ported note" }, ctx);
    const noted = await ok("compare_to_original", { path: png }, ctx);
    expect(noted.text).toMatch(/1 sketched note checked by place/);
    expect(noted.text).toMatch(/Nothing drawn on the original is missing/);
    // A note where the original has nothing written is off.
    await ok("sketch", { place: "sheet", shapes: [{ kind: "text", at: { x: 30, y: 170 }, text: "made up", size: 4 }], title: "ported note" }, ctx);
    const stray = await ok("compare_to_original", { path: png }, ctx);
    expect(stray.text).toMatch(/- note "made up" at .*nothing written there on the original/);
    // Only sketches titled "ported note" count (batch 33 review): another sketch, however big its words, is no note.
    await ok("sketch", { place: "sheet", shapes: [{ kind: "text", at: { x: 5, y: 5 }, text: "a remark", size: 150 }], title: "my remark" }, ctx);
    expect((await ok("compare_to_original", { path: png }, ctx)).text).toMatch(/2 sketched notes checked by place/);
    // A ported note in a huge font covers no more than its words at a printed note's size: it hides nothing missing.
    await ok("sketch", { place: "sheet", shapes: [{ kind: "text", at: { x: 5, y: 120 }, text: "BIG", size: 150 }], title: "ported note" }, ctx);
    expect((await ok("compare_to_original", { path: png }, ctx)).text).toMatch(/- note "BIG" at .*nothing written there on the original/);

    // Moving R1 down takes its pins off the drawn ones: it is off, by pins.
    await c.call("dispatch", { commands: [{ type: "objects.move", args: { uuids: [r1.uuid], delta: { x: 0, y: 30.48 } } }] as never, why: "test" });
    expect((await ok("compare_to_original", { path: png }, ctx)).text).toMatch(/- R1 \(library part: 0 of 2 pins on the drawn ones/);
    await c.call("dispatch", { commands: [{ type: "objects.move", args: { uuids: [r1.uuid], delta: { x: 0, y: -30.48 } } }] as never, why: "test" });
    await ok("clear_sketch", { place: "sheet" }, ctx);
    c.close();
  }, 60_000);
});

describe("page mapping and tiles", () => {
  it("a PDF at its true size when it fits, else scaled; a picture scaled to fit, centred on the grid", () => {
    expect(defaultMapping("pdf", { w: 841.89, h: 595.28 }, { x: 297, y: 210 }).k).toBeCloseTo(25.4 / 72, 6);
    const a3 = defaultMapping("pdf", { w: 1190.55, h: 841.89 }, { x: 297, y: 210 });
    expect(a3.k).toBeLessThan(25.4 / 72);
    const pic = defaultMapping("picture", { w: 1000, h: 500 }, { x: 297, y: 210 });
    expect(pic.k).toBeCloseTo(0.297, 6);
    expect(pic.y / 1.27).toBeCloseTo(Math.round(pic.y / 1.27), 6);
  });
  it("tiles overlap a little and stay on the page", () => {
    const t = tileRegion({ w: 1000, h: 800 }, "2x2:4");
    expect(t.x).toBeLessThan(500);
    expect(t.x + t.w).toBeCloseTo(1000);
    expect(() => tileRegion({ w: 1, h: 1 }, "9x9:1")).toThrow(/up to 8x8/);
  });
});

describe("a PDF dropped in the chat (D0509)", () => {
  it("is named to the model by its id, with the tool that reads it", () => {
    const t = withAttachments("Port this", [{ kind: "file", id: "pdf-ab12", source: "drop", title: "PDF: amp.pdf" }]);
    expect(t).toMatch(/\[PDF pdf-ab12 from the person \(dropped in\): PDF: amp\.pdf\. Look at it with look_at_original \(image: "pdf-ab12"\)/);
  });
});
