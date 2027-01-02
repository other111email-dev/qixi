/**
 * Big plots (D0464) through the session: a binary raw file above the size
 * threshold is summarised on the server; views come back as at most one
 * min / max pair per pixel column (the extremes are never lost), or, zoomed
 * in, as the real samples; close never waits for a build; small files say so.
 * Sizes are small here (the threshold is lowered); the 20 × 10 M case is the
 * e2e spec plot-window.spec.ts.
 */
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, type BigPlotInfo, connectSession, columnsFromSamples, PyramidBuilder, summarize } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_PLOT_BIG_BYTES = "100000"; // "big" from 100 kB in this test
const { serve } = await import("./index.ts");
const { writeBinaryRaw } = await import("./plot-big.ts");

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const DIR = mkdtempSync(join(tmpdir(), "zhinu-bigplot-"));
const N = 200_000;

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
  // x = i µs; v(a) a ramp with one spike at row 123456; v(b) a square wave.
  await writeBinaryRaw(join(DIR, "big.raw"), {
    x: { name: "time", type: "time" },
    traces: [{ name: "v(a)", type: "voltage" }, { name: "i(r1)", type: "current" }],
    points: N,
    row: (i, out) => {
      out[0] = i * 1e-6;
      out[1] = i === 123_456 ? 99 : i / N;
      out[2] = (i >> 10) & 1 ? 1e-3 : -1e-3;
    },
  });
  writeFileSync(join(DIR, "small.csv"), "t,v\n0,1\n1,2\n");
});
afterAll(() => close());

it("the pyramid keeps every extreme at any zoom", () => {
  const n = 10_000;
  const data = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) (data[i * 2] = i, data[i * 2 + 1] = i === 7777 ? -5 : Math.sin(i / 100));
  const b = new PyramidBuilder(n, 1, 16);
  b.add(data, n, 2, 0, [1]);
  const p = b.finish();
  expect(p.levels.length).toBeGreaterThan(1);
  const s = summarize(p, [0], 0, n, 50);
  expect(s.x.length).toBeLessThanOrEqual(50);
  expect(Math.min(...s.mins[0]!)).toBe(-5);
  expect(Math.max(...s.maxs[0]!)).toBeCloseTo(1, 3);
  const xs = Array.from({ length: n }, (_, i) => i), ys = [Array.from({ length: n }, (_, i) => data[i * 2 + 1]!)];
  expect(Math.min(...columnsFromSamples(xs, ys, 7000, 8000, 10).mins[0]!)).toBe(-5);
});

it("opens a big raw file, views it by pixel columns, zooms to samples, closes at once", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const events: BigPlotInfo[] = [];
  s.on("plotBig", (e) => events.push(e));
  expect(await s.call("plot.big.open", { fileId: `folder:${encodeURIComponent(DIR)}:small.csv` })).toEqual({ small: true });
  const r = await s.call("plot.big.open", { fileId: `folder:${encodeURIComponent(DIR)}:big.raw` });
  if (!("info" in r)) throw new Error("expected a big plot");
  expect(r.info.points).toBe(N);
  expect(r.info.traces.map((t) => `${t.name} ${t.unit} ${t.kind}`)).toEqual(["V(a) V samples", "I(r1) A samples"]);
  await expect.poll(() => events.at(-1)?.ready, { timeout: 20_000 }).toBe(true);
  const info = await s.call("plot.big.info", { id: r.info.id });
  expect(info.x).toMatchObject({ name: "time", unit: "s", min: 0 });
  expect(info.x.max).toBeCloseTo((N - 1) * 1e-6, 12);
  expect(info.traces[0]!.max).toBe(99);

  // Whole run at 800 columns: ≤ 800 pairs, and the one-sample spike is still there.
  const all = await s.call("plot.big.view", { id: r.info.id, x0: 0, x1: info.x.max, columns: 800, traces: ["V(a)", "I(r1)"] });
  if (all.mode !== "summary") throw new Error("expected a summary");
  expect(all.x.length).toBeLessThanOrEqual(800);
  expect(Math.max(...all.maxs["V(a)"]!)).toBe(99);
  expect(Math.min(...all.mins["I(r1)"]!)).toBe(-1e-3);

  // Zoomed in to 100 samples: the real samples, as dots.
  const near = await s.call("plot.big.view", { id: r.info.id, x0: 0.1234, x1: 0.1235, columns: 800, traces: ["V(a)"] });
  if (near.mode !== "samples") throw new Error("expected samples");
  expect(near.x.length).toBeGreaterThan(90);
  expect(near.x.length).toBeLessThan(110);
  expect(near.ys["V(a)"]!).toContain(99);

  // Too many traces in one view: said in words. Two zoomed views at once: the newer one wins, the older may stop.
  await expect(s.call("plot.big.view", { id: r.info.id, x0: 0, x1: 0.1, columns: 800, traces: Array.from({ length: 201 }, () => "V(a)") })).rejects.toThrow(/Too many traces/);
  const [older, newer] = await Promise.allSettled([
    s.call("plot.big.view", { id: r.info.id, x0: 0.01, x1: 0.02, columns: 800, traces: ["V(a)", "I(r1)"] }),
    s.call("plot.big.view", { id: r.info.id, x0: 0.03, x1: 0.04, columns: 800, traces: ["V(a)", "I(r1)"] }),
  ]);
  expect(newer.status).toBe("fulfilled");
  if (older.status === "rejected") expect(String(older.reason)).toMatch(/Superseded/);

  await s.call("plot.big.close", { id: r.info.id });
  await expect(s.call("plot.big.view", { id: r.info.id, x0: 0, x1: 1, columns: 10, traces: ["V(a)"] })).rejects.toThrow(/No big plot/);

  // Closing while it builds never waits.
  const again = await s.call("plot.big.open", { fileId: `folder:${encodeURIComponent(DIR)}:big.raw` });
  if (!("info" in again)) throw new Error("expected a big plot");
  const t0 = Date.now();
  await s.call("plot.big.close", { id: again.info.id });
  expect(Date.now() - t0).toBeLessThan(500);
  s.close();
});

/** What `set filetype=ascii` writes: each point's number, then a value a line. */
const asText = (points: number, rows = points, more = "") => [
  "Title: text", "Date: -", "Plotname: Transient Analysis", "Flags: real", "No. Variables: 3", `No. Points: ${points}`, "Variables:", "\t0\ttime\ttime", "\t1\tv(a)\tvoltage", "\t2\ti(r1)\tcurrent", "Values:",
  ...Array.from({ length: rows }, (_, i) => ` ${i}\t${(i * 1e-6).toExponential(15)}\n\t${(i === 4321 ? 99 : i / points).toExponential(15)}\n\t${((i >> 4) & 1 ? 1e-3 : -1e-3).toExponential(15)}\n`), more,
].join("\n");
const copies = () => readdirSync(tmpdir()).filter((x) => x.startsWith("qixi-plot-") && existsSync(join(tmpdir(), x, "values.bin")));

it("opens a big text raw file, as Qixi's own runs write it, and leaves no copy behind", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const before = copies();
  const open = async (name: string) => {
    const r = await s.call("plot.big.open", { fileId: `folder:${encodeURIComponent(DIR)}:${name}` });
    if (!("info" in r)) throw new Error("expected a big plot");
    await expect.poll(async () => { const i = await s.call("plot.big.info", { id: r.info.id }); return i.ready || !!i.error; }, { timeout: 20_000 }).toBe(true);
    return s.call("plot.big.info", { id: r.info.id });
  };
  const N2 = 30_000;
  writeFileSync(join(DIR, "text.raw"), asText(N2));
  const info = await open("text.raw");
  expect(info).toMatchObject({ points: N2, progress: 1, x: { name: "time", unit: "s", min: 0 } });
  expect(info.x.max).toBeCloseTo((N2 - 1) * 1e-6, 12);
  expect(info.traces.map((t) => [t.name, t.max])).toEqual([["V(a)", 99], ["I(r1)", 1e-3]]);
  const near = await s.call("plot.big.view", { id: info.id, x0: 0.0043, x1: 0.00434, columns: 800, traces: ["V(a)", "I(r1)"] });
  if (near.mode !== "samples") throw new Error("expected samples");
  const at = near.x.findIndex((x) => Math.abs(x - 4321e-6) < 1e-9);
  expect([near.ys["V(a)"]![at], near.ys["I(r1)"]![at]]).toEqual([99, (4321 >> 4) & 1 ? 1e-3 : -1e-3]);
  expect(near.ys["V(a)"]![at + 1]).toBeCloseTo(4322 / N2, 12);
  await s.call("plot.big.close", { id: info.id });
  await expect.poll(copies).toEqual(before);

  // Stopped half way, a second plot behind a shorter first one, and a point out of step.
  writeFileSync(join(DIR, "stopped.raw"), asText(N2, 20_000));
  writeFileSync(join(DIR, "two.raw"), asText(N2, 20_000, "Title: another\nDate: -"));
  writeFileSync(join(DIR, "damaged.raw"), asText(N2).replace("\n 15000\t", "\n 15000\t1\t"));
  for (const name of ["stopped.raw", "two.raw"]) expect(await open(name)).toMatchObject({ points: 20_000, ready: true });
  expect((await open("damaged.raw")).error).toBe("The file is damaged after point 15001");
  writeFileSync(join(DIR, "notes.raw"), "no plot\n".repeat(20_000));
  await expect(s.call("plot.big.open", { fileId: `folder:${encodeURIComponent(DIR)}:notes.raw` })).rejects.toThrow(/not a file ngspice wrote/);
  // A connection that goes takes its copies with it.
  s.close();
  await expect.poll(copies).toEqual(before);
});
