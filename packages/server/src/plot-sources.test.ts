/**
 * What the Plot window lists (D0497): files.list marks the open cell's plottable files (a capture, a run's raw
 * file, a CSV of numbers) with `plot` and their time, never a BOM export or a JLC CPL, names the open cell's folder,
 * judges each file once (by size and modified time) in the background, never opens a FIFO, and answers plot.why.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type FolderListing, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { clearPlotCache, judgeFile, PlotSources } from "./plot-sources.ts";
import { listFiles } from "./workspace.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
const CFG = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
const CACHE = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_CONFIG_DIR = CFG;
process.env.ZHINU_CACHE_DIR = CACHE;

const REPO = join(import.meta.dirname, "../../..");
/** The listing once autosave has saved the cell in the knowledge base (D0108, D0364). */
async function saved(c: SessionClient): Promise<FolderListing> {
  for (let i = 0; i < 200; i++) {
    const l = await c.call("files.list", {});
    if (l.design?.exists && l.design.cell) return l;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("The cell was never saved in the knowledge base");
}

const ben: Actor = { kind: "human", id: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => {
  close();
  for (const d of [WS, CFG, CACHE]) rmSync(d, { recursive: true, force: true });
});

it("marks only plottable files, with their time, and names the open cell's folder (D0497)", async () => {
  const c = await connectSession(url, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/rc_filter" });
  const { anchors } = await c.call("query.resolve", { target: "R1" });
  // Knowledge on the cell makes the folder a knowledge base and saves the cell in a project (D0108, D0364).
  await c.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "symbol", id: (anchors[0] as { id: string }).id }, kind: "role", text: "A resistor" } } });
  let l = await saved(c);
  const cell = l.design!.cell!;
  expect(cell).toBe("projects/rc_filter/rc_filter");
  const at = (rel: string, text: string) => {
    mkdirSync(join(WS, rel, ".."), { recursive: true });
    writeFileSync(join(WS, rel), text);
  };
  at(`${cell}/derived/exports/bom.csv`, "Refs,Value,Footprint,Qty,DNP\nR1,10k,R_0603,1,\nC1,100n,C_0603,1,\n");
  at(`${cell}/derived/fab/rc_filter-BOM-JLC.csv`, 'Comment,Designator,Footprint,JLCPCB Part #\r\n10k,"R1",0603,C25804\r\n');
  at(`${cell}/derived/fab/rc_filter-CPL-JLC.csv`, "Designator,Mid X,Mid Y,Layer,Rotation\r\nR1,95.05mm,40.1mm,T,90\r\nC1,97mm,40.1mm,T,0\r\n");
  at(`${cell}/production/units/RC-1/captures/2026-12-08T10-00-00-000-scope.csv`, "time (s),CH1 [V]\n0,0\n1e-6,0.5\n2e-6,1\n");
  // The first listing reads nothing: the files are judged in the background, then the session says "files".
  let told = 0;
  c.on("files", () => told++);
  l = await c.call("files.list", {});
  expect(l.kb!.files.filter((f) => f.plot)).toEqual([]);
  await expect.poll(() => told, { timeout: 5000 }).toBeGreaterThan(0);
  l = await c.call("files.list", {});
  const marked = l.kb!.files.filter((f) => f.plot).map((f) => f.path);
  expect(marked).toEqual([`${cell}/production/units/RC-1/captures/2026-12-08T10-00-00-000-scope.csv`]);
  expect(l.kb!.files.find((f) => f.plot)!.mtime).toBeGreaterThan(0);
  // Only plottable files carry a time.
  expect(l.kb!.files.filter((f) => f.mtime !== undefined).length).toBe(1);
  // A FIFO named .csv is never listed, so never opened (it would block a read forever).
  const fifo = join(WS, cell, "derived/exports/pipe.csv");
  let made = false;
  // Git for Windows has a mkfifo that makes no real FIFO: POSIX only (batch 40 q6).
  if (process.platform !== "win32") try {
    execFileSync("mkfifo", [fifo]);
    made = true;
  } catch {
    // no mkfifo here (Windows): nothing to check
  }
  if (made) expect((await c.call("files.list", {})).kb!.files.some((f) => f.path.endsWith("pipe.csv"))).toBe(false);

  // plot.why (the agent's open_tab): the BOM's reason, nothing for the capture; from the head only.
  expect(await c.call("plot.why", { fileId: `disk:workspace:${cell}/derived/exports/bom.csv` })).toEqual({ why: "only 1 numeric column: this looks like a BOM" });
  expect(await c.call("plot.why", { fileId: `disk:workspace:${cell}/production/units/RC-1/captures/2026-12-08T10-00-00-000-scope.csv` })).toEqual({});
  if (made) await expect(c.call("plot.why", { fileId: `disk:workspace:${cell}/derived/exports/pipe.csv` })).rejects.toThrow(/not a regular file/);
  c.close();
});

it("judges a file once, and again when its size or time changes (D0497)", async () => {
  clearPlotCache();
  const dir = mkdtempSync(join(tmpdir(), "zhinu-plotsrc-"));
  const judge = async (f: string) => {
    const st = statSync(f);
    return judgeFile(f, st.size, Math.round(st.mtimeMs));
  };
  try {
    const f = join(dir, "a.csv");
    writeFileSync(f, "Refs,Value,Footprint,Qty\nR1,10k,R_0603,1\nR2,1k,R_0603,1\n");
    const first = await judge(f);
    expect(first.ok).toBe(false);
    expect(first.why).toMatch(/looks like a BOM/);
    expect(await judge(f)).toBe(first);
    writeFileSync(f, "t,v\n0,1\n1,2\n");
    utimesSync(f, new Date(), new Date(Date.now() + 5000));
    expect((await judge(f)).ok).toBe(true);
    // A raw file is plottable without reading it.
    const raw = join(dir, "out.raw");
    writeFileSync(raw, "");
    expect((await judge(raw)).ok).toBe(true);
    // A big capture: only its start is read, and its cut last line is dropped.
    const big = join(dir, "big.csv");
    writeFileSync(big, `t,v\n${Array.from({ length: 20000 }, (_, i) => `${i * 1e-6},${Math.sin(i / 50).toFixed(6)}`).join("\n")}\n`);
    expect((await judge(big)).ok).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("a cold listing of many CSVs answers at once and judges them in the background, a few at a time (D0497)", async () => {
  clearPlotCache();
  const dir = mkdtempSync(join(tmpdir(), "zhinu-plotsrc-"));
  try {
    for (let i = 0; i < 300; i++) writeFileSync(join(dir, `c${i}.csv`), `t,v\n${Array.from({ length: 3000 }, (_, k) => `${k},${k * i}`).join("\n")}\n`);
    let judged = 0;
    const ps = new PlotSources(() => judged++);
    const listed = listFiles(dir, 3000, true);
    const t0 = performance.now();
    const first = ps.mark(dir, listed);
    expect(performance.now() - t0).toBeLessThan(50);
    expect(first.filter((f) => f.plot)).toHaveLength(0);
    await ps.idle();
    expect(judged).toBe(1);
    const second = ps.mark(dir, listed);
    expect(second.filter((f) => f.plot)).toHaveLength(300);
    await ps.idle();
    expect(judged).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
