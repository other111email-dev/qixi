/**
 * Runs for the Plot window by signal (D0587), through the session: names and x first, then the signals asked for,
 * every point of them, as the whole file has them; a run that is too long is sent to the summarised view, except
 * beside others; a file written again is noticed; others are served while a big one is read.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type SessionClient, writeRaw } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
const { serve } = await import("./index.ts");

const ben: Actor = { kind: "human", id: "Ben" };
const RUN = "projects/p/c/views/simulation/runs/2027-01-01_10-00-00";
const at = (name: string) => `disk:workspace:${RUN}/points/1/tran/${name}`;
const numbers = (b64: string) => { const b = Buffer.from(b64, "base64"); return Array.from(new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))); };
const sig = (k: number, i: number) => Math.sin(i * (k + 1) * 1e-3);
const text = (points: number, signals: number, from = 0) => writeRaw([{ title: "t", plotname: "Transient Analysis", complex: false, points, vectors: [{ name: "time", type: "time", real: Array.from({ length: points }, (_, i) => i * 1e-6) }, ...Array.from({ length: signals }, (_, k) => ({ name: k ? `v(net-_r${k}-pad2_)` : "v(/out)", type: "voltage", real: Array.from({ length: points }, (_, i) => sig(k, i + from)) }))] }]);

let s: SessionClient, close: () => void;
const dir = join(process.env.ZHINU_KB, RUN, "points/1/tran");
beforeAll(async () => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(process.env.ZHINU_KB!, RUN, "run.json"), JSON.stringify({ nodes: { "/OUT": "/out", "Net-(R1-Pad2)": "net-_r1-pad2_" } }));
  writeFileSync(join(dir, "out.raw"), text(12_000, 20));
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  s = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
  close = () => (s.close(), http.close());
});
afterAll(() => close());

it("gives a run's names and x, then the signals asked for with every point", async () => {
  const h = await s.call("plot.run.open", { fileId: at("out.raw"), title: "my run" });
  if ("big" in h) throw new Error("not a big one");
  expect(h).toMatchObject({ title: "my run", x: { name: "time", unit: "s" } });
  expect(h.every).toBeUndefined();
  expect(h.traces).toHaveLength(20);
  expect(h.traces.slice(0, 2)).toEqual([{ name: "V(/OUT)", unit: "V" }, { name: "V(Net-(R1-Pad2))", unit: "V" }]); // by the run's own record
  expect(numbers(h.x.values)).toHaveLength(12_000);
  const c = await s.call("plot.run.columns", { fileId: at("out.raw"), rev: h.rev, names: ["V(Net-(R1-Pad2))", "V(/OUT)", "V(not there)"] });
  expect(c.traces.map((t) => t.name)).toEqual(["V(/OUT)", "V(Net-(R1-Pad2))"]);
  expect(numbers(c.traces[1]!.y)).toEqual(Array.from({ length: 12_000 }, (_, i) => sig(1, i)));
  await expect(s.call("plot.run.columns", { fileId: at("out.raw"), rev: h.rev, names: Array.from({ length: 201 }, () => "V(/OUT)") })).rejects.toThrow(/At most 200/);
});

it("agents' tools read the same run: its names, and a view changed by them", async () => {
  const n = await s.call("plot.names", { file: at("out.raw"), traces: true });
  expect(n.traces).toHaveLength(20);
  const v = await s.call("files.writePlotView", { root: "kb", path: `${RUN}/points/1/tran/out.raw`, ops: [{ op: "add", signal: "V(Net-(R1-Pad2))" }] });
  expect(v.view!.strips.flatMap((x) => x.signals)).toContain("V(Net-(R1-Pad2))");
});

it("of a long run, the samples that show a signal: a pulse at any zoom, every sample zoomed in, and all when asked", async () => {
  const N = 120_000, pulse = 70_001, y = Array.from({ length: N }, (_, i) => (i === pulse ? 9 : sig(0, i)));
  writeFileSync(join(dir, "long.raw"), writeRaw([{ title: "t", plotname: "Transient Analysis", complex: false, points: N, vectors: [{ name: "time", type: "time", real: Array.from({ length: N }, (_, i) => i * 1e-6) }, { name: "v(/out)", type: "voltage", real: y }] }]));
  const h = await s.call("plot.run.open", { fileId: at("long.raw") });
  if ("big" in h) throw new Error("not a big one");
  const outline = numbers(h.x.values);
  expect([h.points, h.every, outline[0], outline.at(-1)]).toEqual([N, undefined, 0, (N - 1) * 1e-6]);
  expect(outline.length).toBeLessThan(2100);
  const ask = async (range?: [number, number]) => {
    const r = await s.call("plot.run.columns", { fileId: at("long.raw"), rev: h.rev, names: ["V(/OUT)"], view: { pieces: 1000, ...(range ? { range } : {}) } }), t = r.traces[0]!;
    return { all: t.all, x: numbers(r.xs[t.x!]!), y: numbers(t.y) };
  };
  const seen = await ask();
  expect(seen.all).toBeUndefined();
  expect(seen.y.length).toBeLessThan(2100);
  expect(seen.x[seen.y.indexOf(9)]).toBe(pulse * 1e-6); // a real sample at its own time
  const near = await ask([0.07, 0.0705]);
  expect(near.all).toBe(true);
  expect(near.x.flatMap((x, i) => (x >= 0.0700005 && x <= 0.0704995 ? [near.y[i]] : []))).toEqual(y.slice(70_001, 70_500));
  const whole = await s.call("plot.run.columns", { fileId: at("long.raw"), rev: h.rev, names: ["V(/OUT)"], x: true });
  expect([numbers(whole.ax!).length, numbers(whole.traces[0]!.y)]).toEqual([N, y]);
  await expect(s.call("plot.run.columns", { fileId: at("long.raw"), rev: h.rev, names: ["V(/OUT)"], view: { pieces: 0 } })).rejects.toThrow(/pieces/);
});

it("a sweep inside another comes whole and in its own order, however long", async () => {
  const x: number[] = [], y: number[] = [];
  for (let k = 0; k < 6; k++) for (let i = 0; i <= 5000; i++) (x.push(i / 1000), y.push(k + i / 1e4));
  writeFileSync(join(dir, "nested.raw"), writeRaw([{ title: "t", plotname: "DC transfer characteristic", complex: false, points: x.length, vectors: [{ name: "v(v-sweep)", type: "voltage", real: x }, { name: "v(/out)", type: "voltage", real: y }] }]));
  const h = await s.call("plot.run.open", { fileId: at("nested.raw") });
  if ("big" in h) throw new Error("not a big one");
  expect(h.points).toBeUndefined();
  expect(numbers(h.x.values)).toEqual(x);
  const c = await s.call("plot.run.columns", { fileId: at("nested.raw"), rev: h.rev, names: ["V(/OUT)"] });
  expect([c.traces[0]!.x, numbers(c.traces[0]!.y)]).toEqual([undefined, y]);
});

it("a run of over a million points goes to the big view, beside others it comes with every n-th point", async () => {
  const N = 1_100_000, values = new Float64Array(2 * N).map((_, i) => (i % 2 ? sig(0, i) : i * 1e-6));
  writeFileSync(join(dir, "huge.raw"), Buffer.concat([Buffer.from(`Title: t\nDate: -\nPlotname: Transient Analysis\nFlags: real\nNo. Variables: 2\nNo. Points: ${N}\nVariables:\n\t0\ttime\ttime\n\t1\tv(/out)\tvoltage\nBinary:\n`), Buffer.from(values.buffer)]));
  expect(await s.call("plot.run.open", { fileId: at("huge.raw") })).toEqual({ big: true });
  const big = await s.call("plot.big.open", { fileId: at("huge.raw"), always: true });
  if (!("info" in big)) throw new Error("expected the big view");
  await s.call("plot.big.close", { id: big.info.id });
  const h = await s.call("plot.run.open", { fileId: at("huge.raw"), beside: true });
  if ("big" in h) throw new Error("beside others");
  expect([h.every, h.points]).toEqual([2, 550_001]);
});

it("notices a run written again, and says what it can't read in plain words", async () => {
  writeFileSync(join(dir, "again.raw"), text(50, 2));
  const h = await s.call("plot.run.open", { fileId: at("again.raw") });
  if ("big" in h) throw new Error("not a big one");
  writeFileSync(join(dir, "again.raw"), text(60, 2, 7));
  await expect(s.call("plot.run.columns", { fileId: at("again.raw"), rev: h.rev, names: ["V(/OUT)"] })).rejects.toThrow("again.raw was written again: open it again");
  writeFileSync(join(dir, "notes.raw"), "no plot\n");
  await expect(s.call("plot.run.open", { fileId: at("notes.raw") })).rejects.toThrow("There are no waveforms in this file");
});

it("answers others while a big run is read", async () => {
  writeFileSync(join(dir, "wide.raw"), text(20_000, 40));
  let waits = 0, longest = 0, going = true;
  const reading = s.call("plot.run.open", { fileId: at("wide.raw") }).finally(() => (going = false));
  while (going) {
    const t = performance.now();
    await s.call("plot.run.open", { fileId: at("again.raw") });
    longest = Math.max(longest, performance.now() - t);
    waits++;
  }
  await reading;
  expect(waits).toBeGreaterThan(3);
  expect(longest).toBeLessThan(500);
});
