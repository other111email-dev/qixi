/** A heat result at a place, as a temperature sensor's source (Qixi Q0071). */
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cellFilePath, HEAT_FILE } from "@niulang/core";
import { describe, expect, it } from "vitest";
import { celsiusAt, heatAt, heatPlaces, heatSetups, hottestOn } from "./heat-at.ts";

// A 10 × 10 mm square in two triangles, 20 °C along x = 0 and 40 °C along x = 10.
const field = { position: [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0], index: [0, 1, 2, 0, 2, 3], celsius: [20, 40, 40, 20] };
const view = (o: object) => ({ bodyTitle: "Heatsink", result: { watts: 5 }, ...o });

describe("a heat result as a source", () => {
  it("gives the temperature on the surface nearest to the place", () => {
    expect(celsiusAt(field, [5, 3, 0])).toEqual({ celsius: 30, on: [5, 3, 0], off: 0 });
    expect(celsiusAt(field, [2.5, 7, 4]).celsius).toBeCloseTo(25, 9);
    expect(celsiusAt(field, [2.5, 7, 4]).off).toBeCloseTo(4, 9);
    expect(celsiusAt(field, [15, 5, 0])).toEqual({ celsius: 40, on: [10, 5, 0], off: 5 });
  });

  it("is one steady value with its origin in words, and never an old or a missing answer", async () => {
    const at = (v: object, f: object = { field }) => heatAt(async (m) => (m === "heat.get" ? view(v) : f))({ kind: "result", of: "heat", cell: "sink", at: [5, 3, 1] });
    const r = await at({});
    expect(r).toMatchObject({ t: [0], y: [30] });
    expect(r.words).toBe("the heat simulation of Heatsink, 30 °C on its surface at (5, 3, 0) mm, the nearest to (5, 3, 1); an estimate from the 5 W given there, not from this circuit, and steady, so it doesn't change while this runs");
    expect((await at({ result: { watts: 0 } })).words).toContain("an estimate from what was given there");
    await expect(at({ result: undefined })).rejects.toThrow(/Heatsink hasn't been run yet/);
    await expect(at({ stale: "the shape changed" })).rejects.toThrow(/out of date \(the shape changed\): run it again/);
    await expect(at({}, { why: "the colours aren't kept" })).rejects.toThrow(/temperatures aren't on this computer any more: run it again/);
  });

  it("over time: how each heat warms the place, without the watts being taken as the circuit's", async () => {
    const asked: unknown[] = [], drives = [{ id: "heat-1", words: "at its top", watts: 2, tau: [3], k: [10], off: 0, curve: [1] }];
    const at = heatAt(async (m, p) => (m === "heat.get" ? view({}) : (asked.push(m, p), { on: [5, 3, 0], off: 1, start: 21, settled: 41, times: [1], drives })));
    const r = await at({ kind: "result", of: "heat", cell: "sink", at: [5, 3, 1], time: { from: [] } });
    expect(asked).toEqual(["heat.time", { item: "sink", at: [5, 3, 1] }]);
    expect(r.time).toEqual({ start: 21, heats: [{ id: "heat-1", words: "at its top", watts: 2, tau: [3], k: [10] }] });
    expect(r.words).toBe("the heat simulation of Heatsink over time, on its surface at (5, 3, 0) mm, the nearest to (5, 3, 1), from 21 °C when the run starts");
  });

  it("reads which bodies have a setup, each once, through no link and from no huge file", () => {
    const root = mkdtempSync(join(tmpdir(), "zhinu-heat-")), text = JSON.stringify({ x: { body: "a" }, y: { body: "a" }, z: { body: "b" } });
    const put = (dir: string, t: string) => { const f = join(root, cellFilePath(dir, HEAT_FILE)); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, t); };
    put("sink", text);
    put("huge", text + " ".repeat(1024 * 1024));
    symlinkSync(join(root, "sink"), join(root, "link"));
    expect(["sink", "huge", "link", "none"].map(heatSetups(root))).toEqual([["a", "b"], [], [], []]);
  });

  it("lists the bodies that have a result, each with the hottest place of its surface, not of its inside", async () => {
    expect(hottestOn(field)).toEqual({ celsius: 40, at: [10, 0, 0] });
    const pass = { hottest: { celsius: 66, at: [0, 7, 2] } };
    const v: Record<string, { body: string } & Record<string, unknown>> = { a: { body: "a", bodyTitle: "Base", result: { passes: [pass] } }, b: { body: "b", bodyTitle: "Fin", result: { passes: [pass] }, stale: "the part has changed" }, c: { body: "c", bodyTitle: "Lid" }, d: { body: "d", bodyTitle: "Foot", result: { passes: [pass] } } };
    const call = async (m: string, p: object) => {
      if (m === "items.list") return [{ id: "sink", title: "Heatsink", dir: "x" }, { id: "box", title: "Box", dir: "y" }];
      const at = v[(p as { body: string }).body];
      if (!at) throw new Error("no such body");
      return m === "heat.get" ? at : at.body === "d" ? { why: "gone" } : { field };
    };
    const list = await heatPlaces(call, (dir) => (dir === "x" ? ["a", "b", "c", "d", "gone"] : []))();
    expect(list).toEqual([{ of: "heat", cell: "sink", body: "a", title: "Heatsink: Base", at: [10, 0, 0], value: 40 }, { of: "heat", cell: "sink", body: "b", title: "Heatsink: Fin", at: [10, 0, 0], value: 40, stale: "the part has changed" }, { of: "heat", cell: "sink", body: "d", title: "Heatsink: Foot", at: [0, 7, 2], value: 66, stale: expect.stringMatching(/aren't on this computer/) }]);
  });
});
