/**
 * Big plots (D0464) through the session: a binary raw file above the size
 * threshold is summarised on the server; views come back as at most one
 * min / max pair per pixel column (the extremes are never lost), or, zoomed
 * in, as the real samples; close never waits for a build; small files say so.
 * Sizes are small here (the threshold is lowered); the 20 × 10 M case is the
 * e2e spec plot-window.spec.ts.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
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
