/** Runs read by signal (D0587) give what the whole-file reader gives, text and binary, whole and stopped. */
import { describe, expect, it } from "vitest";
import { plotFromRaw } from "./plot-raw.ts";
import { type RawSource, RunColumns, windowPlot } from "./raw-columns.ts";
import { type RawPlot, writeRaw } from "./sim-raw.ts";

declare const performance: { now(): number };
declare const TextEncoder: new () => { encode(s: string): Uint8Array };

const enc = (s: string) => new TextEncoder().encode(s);
const source = (b: Uint8Array, reads: number[] = []): RawSource => ({ size: b.length, read: async (at, n) => (reads.push(n), b.subarray(at, at + n)) });
const tran = (points: number, signals = 3, f = 1): RawPlot => ({
  title: "t", plotname: "Transient Analysis", complex: false, points,
  vectors: [{ name: "time", type: "time", real: Array.from({ length: points }, (_, i) => i * 1e-6) }, ...Array.from({ length: signals }, (_, k) => ({ name: k === signals - 1 ? "i(r1)" : `v(/n${k})`, type: k === signals - 1 ? "current" : "voltage", real: Array.from({ length: points }, (_, i) => Math.sin(i * f * (k + 1))) }))],
});
const ac = (points: number): RawPlot => ({
  title: "a", plotname: "AC Analysis", complex: true, points,
  vectors: [{ name: "frequency", type: "frequency", real: Array.from({ length: points }, (_, i) => 10 ** (i / 10)), imag: new Array<number>(points).fill(0) }, { name: "v(out)", type: "voltage", real: Array.from({ length: points }, (_, i) => 1 / (i + 1)), imag: Array.from({ length: points }, (_, i) => -i / 9) }, { name: "v(vcc)", type: "voltage", real: new Array<number>(points).fill(0), imag: new Array<number>(points).fill(0) }],
});
function binary(plots: RawPlot[]): Uint8Array {
  const parts = plots.flatMap((p) => {
    const head = writeRaw([{ ...p, points: 0 }]).replace("No. Points: 0", `No. Points: ${p.points}`).replace("Values:\n", "Binary:\n").trimEnd();
    const d = new DataView(new ArrayBuffer(p.points * p.vectors.length * (p.complex ? 16 : 8)));
    let o = 0;
    for (let i = 0; i < p.points; i++) for (const v of p.vectors) for (const n of p.complex ? [v.real[i]!, v.imag![i]!] : [v.real[i]!]) (d.setFloat64(o, n, true), (o += 8));
    return [enc(`${head}\n`), new Uint8Array(d.buffer)];
  });
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) (out.set(p, at), (at += p.length));
  return out;
}

const deck = "t\nR1 /n0 0 1k\n.end\n";
/** Every signal by itself and all at once, against the whole-file reader. */
async function same(bytes: Uint8Array, index?: number) {
  const src = source(bytes), run = await RunColumns.open(src, { deck });
  const whole = windowPlot(plotFromRaw(bytes, { deck }), index), head = run.head(index).plot;
  expect({ ...head, traces: head.traces.map(({ y: _y, ...t }) => t) }).toEqual({ ...whole, traces: whole.traces.map(({ y: _y, ...t }) => t) });
  expect(head.traces.every((t) => !t.y.length)).toBe(true);
  expect(await run.columns(src, whole.traces.map((t) => t.name), index)).toEqual(whole.traces);
  for (const t of whole.traces) expect(await run.columns(src, [t.name, "V(nothing)"], index)).toEqual([t]);
}

describe("a run read by signal", () => {
  it("is what the whole file gives: a transient, an AC run, a .step, several kinds", async () => {
    for (const make of [(p: RawPlot[]) => enc(writeRaw(p)), (p: RawPlot[]) => enc(writeRaw(p).replace(/\n/g, "\r\n")), binary]) {
      await same(make([tran(50)]));
      await same(make([ac(40)]));
      await same(make([ac(40)]), 1);
      await same(make([tran(30), tran(20, 3, 2), tran(25, 3, 3)]));
      await same(make([tran(30), ac(12)]), 1);
      await same(make([{ ...tran(1), plotname: "Operating Point" }, tran(30)]));
    }
  });

  it("text with a header and nothing after it isn't a plot: the others keep their numbers", async () => {
    await same(enc(writeRaw([ac(0), tran(30)])));
    await same(enc(writeRaw([tran(30), tran(0), tran(25)])));
  });

  it("reads a long run a piece at a time, with every point", async () => {
    const bytes = enc(writeRaw([tran(40_000, 4)])), reads: number[] = [], src = source(bytes, reads);
    expect(bytes.length).toBeGreaterThan(3 * 1024 * 1024);
    const run = await RunColumns.open(src, { deck });
    const [t] = await run.columns(src, ["V(/n1)"]);
    expect(t!.y).toEqual(tran(40_000, 4).vectors[2]!.real);
    expect(run.head().every).toBeUndefined();
    expect(Math.max(...reads)).toBeLessThanOrEqual(2 * 1024 * 1024);
  });

  it("shows every n-th point of one that is too long, and says so", async () => {
    const src = source(enc(writeRaw([tran(1000)]))), run = await RunColumns.open(src, { deck }, 300);
    expect(run.head().every).toBe(4);
    const [t] = await run.columns(src, ["V(/n0)"]);
    expect([run.head().plot.x.values.length, t!.y.length]).toEqual([251, 251]);
  });

  it("gives what is there of a stopped run, and won't read a damaged one", async () => {
    const text = writeRaw([tran(100)]);
    const at = async (b: Uint8Array) => (await RunColumns.open(source(b), { deck })).head().plot.x.values.length;
    expect(await at(enc(text.slice(0, text.indexOf("\n 60\t"))))).toBe(60);
    expect(await at(enc(text.slice(0, text.indexOf("\n 60\t")) + `\n${writeRaw([tran(5)])}`.slice(0, -1)))).toBe(60);
    const b = binary([tran(100)]);
    expect(await at(b.subarray(0, b.length - 4 * 8 * 40 - 3))).toBe(59);
    await expect(at(enc(text.replace("\n 15\t", "\n 15\t1\t")))).rejects.toThrow("The file is damaged after point 16");
    await expect(at(enc("a,b\n1,2\n"))).rejects.toThrow("There are no waveforms in this file");
  });

  it("takes thousands of small plots without reading the file again for each", async () => {
    const bytes = enc(writeRaw(Array.from({ length: 1500 }, () => tran(12)))), reads: number[] = [];
    const run = await RunColumns.open(source(bytes, reads), { deck });
    expect(run.head().plot.traces).toHaveLength(1500 * 3);
    expect(reads.reduce((a, n) => a + n, 0)).toBeLessThan(1500 * 50_000);
    // Where each signal is in the file is worked out once.
    const src = source(bytes), some = async (k: number) => { const t = performance.now(); expect((await run.columns(src, [`V(/n0) (${k})`]))[0]!.y).toHaveLength(12); return performance.now() - t; };
    await some(1);
    expect(await some(1400)).toBeLessThan(200);
  });
});
