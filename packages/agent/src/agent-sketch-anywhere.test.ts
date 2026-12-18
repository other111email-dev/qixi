/** Agents draw anywhere a person can (D0142, overnight item 10): a file's lines, a PDF page, a window, a named whiteboard. */
import { type Actor, Engine, FILE_LINE_PX, fileLineAt, strokeOutline } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { inkDesign } from "../../../fixtures/sketch/ink-design.ts";
import { AGENT_SKETCH_TOOLS } from "./agent-sketch-tools.ts";
import { runTool, type ToolContext } from "./tools.ts";
import { SYSTEM_PROMPT } from "./agent.ts";

const agent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const CIR = "* tran 5 ms\n.include models/opa1612.lib\nV1 in 0 SIN(0 1 1k)\n.tran 1u 5m\n.end\n";

function session() {
  let n = 0;
  const e = new Engine(inkDesign(), { now: () => "2026-11-21T08:00:00Z", newId: () => `id-${++n}` });
  const calls: { method: string; params: unknown }[] = [];
  const ctx: ToolContext = {
    call: (async (method: string, params: { commands: never; why?: string; root?: string; path?: string }) => {
      calls.push({ method, params });
      if (method === "dispatch") {
        const r = e.dispatch(agent, params.commands, params.why ? { why: params.why } : {});
        return { created: r.created, seq: r.txn.seq };
      }
      if (method === "files.read") {
        if (params.root === "design" && params.path === "sims/tran-5ms.cir") return { text: CIR };
        throw new Error("no such file");
      }
      if (method === "view.openFile" || method === "view.openTab") return { delivered: 1 };
      throw new Error(`not in this test: ${method}`);
    }) as ToolContext["call"],
    project: async () => e.state,
  };
  return { e, ctx, calls };
}
const ok = async (name: string, args: unknown, ctx: ToolContext) => {
  const r = await runTool(name, args, ctx);
  expect(r.isError, r.text).toBe(false);
  return r.text;
};
const inks = (e: Engine) => Object.values(e.state.overlays).filter((o) => o.kind === "ink");

describe("agents draw anywhere (D0142)", () => {
  it('"circle line 2 of sims/tran-5ms.cir": opens the file at that line, and the ellipse goes round line 2 only', async () => {
    const { e, ctx, calls } = session();
    const t = await ok("sketch", { place: "file", file: "sims/tran-5ms.cir", shapes: [{ kind: "ellipse", lines: [2, 2] }, { kind: "arrow", from: { x: 400, y: 9 }, to: "L2", label: "this include" }] }, ctx);
    expect(t).toMatch(/Drew 2 shapes/);
    expect(calls.find((c) => c.method === "view.openFile")?.params).toEqual({ file: "sims/tran-5ms.cir", root: "design", lines: [2, 2] });
    const [ring] = inks(e);
    expect(ring!.ink!.space).toEqual({ type: "file", path: "disk:design:sims/tran-5ms.cir", name: "sims/tran-5ms.cir" });
    expect(ring!.anchor).toMatchObject({ type: "file", line: 2 });
    const ys = strokeOutline(ring!.ink!.strokes[0]!).map((p) => p.y);
    // Round line 2: above its top and below its bottom, but within half a line of either.
    expect(Math.min(...ys)).toBeLessThan(FILE_LINE_PX);
    expect(Math.min(...ys)).toBeGreaterThan(FILE_LINE_PX / 2);
    expect(Math.max(...ys)).toBeGreaterThan(2 * FILE_LINE_PX);
    expect(Math.max(...ys)).toBeLessThan(2.5 * FILE_LINE_PX);
    expect(fileLineAt((Math.min(...ys) + Math.max(...ys)) / 2)).toBe(2);
    // Lines past the end, and lines on a sheet, are refused.
    expect((await runTool("sketch", { place: "file", file: "sims/tran-5ms.cir", shapes: [{ kind: "box", lines: [9, 9] }] }, ctx)).text).toMatch(/has 6 lines/);
    expect((await runTool("sketch", { place: "file", file: "nope.cir", shapes: [{ kind: "box", lines: [1, 1] }] }, ctx)).text).toMatch(/No file nope.cir/);
  });

  it("on a PDF page (opened first), a window by kind, and a named whiteboard it makes", async () => {
    const { e, ctx, calls } = session();
    await ok("sketch", { place: "pdf", file: "datasheets/opa1612.pdf", pdfPage: 3, shapes: [{ kind: "box", at: { x: 40, y: 200 }, w: 200, h: 120, label: "this figure" }] }, ctx);
    expect(calls.find((c) => c.method === "view.openTab")?.params).toEqual({ tab: "pdf", file: "datasheets/opa1612.pdf", page: 3 });
    await ok("sketch", { place: "view", view: "plot", shapes: [{ kind: "ellipse", at: { x: 100, y: 60 }, w: 80, h: 40 }] }, ctx);
    await ok("sketch", { place: "board", shapes: [{ kind: "box", at: { x: 5, y: 5 }, w: 10, h: 10 }] }, ctx);
    const t = await ok("sketch", { place: "whiteboard", whiteboard: "Power ideas", shapes: [{ kind: "box", at: { x: 0, y: 0 }, w: 30, h: 12, label: "LDO" }] }, ctx);
    expect(t).toMatch(/new whiteboard "Power ideas"/);
    const places = inks(e).map((o) => o.ink!.space.type);
    expect(places).toEqual(["pdf", "panel", "board", "scratch"]);
    expect(inks(e)[0]!.ink!.space).toMatchObject({ type: "pdf", doc: "disk:design:datasheets/opa1612.pdf", page: 3 });
    expect(inks(e)[1]!.ink!.space).toMatchObject({ type: "panel", panel: "view:plot" });
    expect(Object.values(e.state.sketches).map((k) => k.name)).toEqual(["Power ideas"]);
  });

  it("the guidance says it can draw anywhere, not only mark schematic parts", () => {
    expect(SYSTEM_PROMPT).toMatch(/draw anywhere in Zhinü/);
    expect(SYSTEM_PROMPT).toMatch(/Never say you can only mark parts on the schematic/);
    const sketch = AGENT_SKETCH_TOOLS.find((t) => t.name === "sketch")!;
    for (const w of ["whiteboard", "file", "pdf", "view"]) expect(sketch.description + JSON.stringify(sketch.input.shape)).toContain(w);
  });
});
