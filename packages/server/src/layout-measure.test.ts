/**
 * Kept layout measurements through the live session (batch 28 e11, D0495): keep one between two pads, it survives a
 * new connection (stored in the layout view's knowledge with provenance), follows when a part moves with a new value,
 * the agent's tool measures and keeps (AI-marked) and can't remove a person's, Delete's method removes, and the numbers
 * agree (the 4.300 / −4.500 screenshot).
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, type ToolContext } from "@zhinu/agent";
import { topCell } from "@zhinu/board";
import { type Actor, connectSession, type Events, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boardDirOf } from "./cell-views.ts";
import { serve } from "./index.ts";
import { measureFileOf } from "./layout-measure.ts";

const KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
const CFG = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_KB = KB;
process.env.ZHINU_CONFIG_DIR = CFG;
process.env.ZHINU_FEATURES = "layout";

const REPO = join(import.meta.dirname, "../../..");
const PCB = join(REPO, "fixtures/board/tiny/tiny.kicad_pcb");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "test-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => {
  close?.();
  for (const d of [KB, CFG]) rmSync(d, { recursive: true, force: true });
});

const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
const next = <E extends keyof Events>(c: SessionClient, e: E) => new Promise<Events[E]>((r) => { const off = c.on(e, (d) => { off(); r(d); }); });
const toolCtx = (c: SessionClient): ToolContext => ({ call: ((m: string, p: unknown) => c.call(m as never, p as never)) as ToolContext["call"], project: async () => null as never });

async function folderOf(c: SessionClient): Promise<string> {
  for (let i = 0; i < 200; i++) {
    const f = await c.call("files.list", {});
    if (f.design?.exists) return f.design.dir;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("The design was never saved");
}

describe("kept layout measurements (e11, D0495)", () => {
  it("keep, reload, follow a moved part, the agent's own, remove", { timeout: 120_000 }, async () => {
    const c = await connect(ben);
    await c.call("cell.create", { name: "measure_board" });
    const st = (await c.call("state.get", {}))!;
    const sym = Object.values(st.project.sheets).flatMap((s) => Object.values(s.libSymbols))[0];
    if (sym) await c.call("dispatch", { commands: [{ type: "symbol.place", args: { sheet: st.project.rootFile, libSymbol: sym, at: { x: 25.4, y: 50.8 }, fields: {} } }] as never, why: "a part" });
    const dir = await folderOf(c);
    mkdirSync(boardDirOf(dir), { recursive: true });
    copyFileSync(PCB, join(boardDirOf(dir), "measure_board.kicad_pcb"));
    await c.call("cell.open", { id: "my/measure_board" });
    await c.call("layout.start", { from: "board" });
    const db = (await c.call("layout.get", {})).layout!;
    const r1 = topCell(db).instances.find((i) => i.name === "R1")!;
    expect(r1).toBeDefined();

    // Measure without keeping: one pair of points gives the distance and the deltas.
    const quick = await c.call("layout.measure", { a: "R1.1", b: "R1.2" });
    expect(quick.numbers.distance).toBeCloseTo(Math.hypot(quick.numbers.dx, quick.numbers.dy), 6);
    expect(quick.numbers.distance).toBeCloseTo(1.65e6, -2);
    expect(quick.between).toEqual(["R1 pad 1", "R1 pad 2"]);
    expect((await c.call("layout.measure.get", {})).measurements).toEqual([]);

    // Keep one between R1's pad 1 and J1's pad 1.
    const told = next(c, "layoutMeasure");
    const kept = await c.call("layout.measure.keep", { a: { on: "pad", part: "R1", pad: "1" }, b: "J1.1" });
    expect(await told).toMatchObject({ by: "Ben" });
    expect(kept.measurement).toMatchObject({ name: "Measurement 1", state: "ok", by: "Ben", origin: "human", between: ["R1 pad 1", "J1 pad 1"] });
    const v0 = kept.measurement.numbers.distance;
    const file = measureFileOf(dir);
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toMatch(/"kind":"measurement"/);

    // A new connection (a reload) reads it back.
    const c2 = await connect(ben);
    await c2.call("cell.open", { id: "my/measure_board" });
    expect((await c2.call("layout.measure.get", {})).measurements.map((m) => m.id)).toEqual([kept.measurement.id]);

    // R1 moves 2 mm right: the measurement follows, with a new value.
    await c.call("layout.edit", { ops: [{ op: "move", names: ["R1"], by: { x: 2_000_000, y: 0 } }], why: "move R1" });
    const after = (await c.call("layout.measure.get", {})).measurements[0]!;
    expect(after.from.x).toBe(kept.measurement.from.x + 2_000_000);
    expect(after.numbers.distance).not.toBeCloseTo(v0, -3);

    // The agent measures and keeps its own (AI); it can't remove the person's.
    const bot = await connect(agent);
    await bot.call("cell.open", { id: "my/measure_board" });
    const said = (await runTool("measure_layout", { a: "R1.1", b: "R1.2", keep: true }, toolCtx(bot))).text;
    expect(said).toMatch(/Kept on the person's layout\. Measurement 2: 1\.650 mm/);
    expect(said).toMatch(/\(AI\)/);
    await expect(bot.call("layout.measure.remove", { ids: [kept.measurement.id] })).rejects.toThrow(/kept by a person/);
    const listed = (await runTool("layout_measurements", {}, toolCtx(bot))).text;
    expect(listed).toMatch(/^2 kept:/);

    // Removing (Delete in the view): the person's goes.
    const gone = await c.call("layout.measure.remove", { ids: [kept.measurement.id] });
    expect(gone.removed).toBe(1);
    expect(gone.measurements.map((m) => m.name)).toEqual(["Measurement 2"]);
  });
});
