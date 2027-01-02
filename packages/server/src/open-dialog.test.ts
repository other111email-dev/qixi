/**
 * Batch 31 f4 / f7 / f10 (Qixi Q0017) through the command API: the Open… dialog's places (cells, every run newest
 * first, shown by what it is), folder listings with compact single-child folders, This computer for people only;
 * the knowledge base's structure can't be deleted by anyone, and a delete's report counts what goes.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, isKbStructure } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { findCells, findCaptures, findRuns, listFolder, shortWhy } from "./open-dialog-host.ts";
import { refusal } from "./trash.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

const put = (rel: string, text = "x") => {
  mkdirSync(join(WS, rel, ".."), { recursive: true });
  writeFileSync(join(WS, rel), text);
};

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
  // Today's run folders (D0124) and f7's one run shape, side by side.
  put("projects/divider/divider/views/schematic/schematic.jsonl", "");
  put("projects/divider/divider/views/spice/tran/runs/2026-12-09_04-31-20/run.json", JSON.stringify({ runSchemaVersion: 1, sim: "tran", at: "2026-12-09T04:31:20.000Z", by: "Ben" }));
  put("projects/divider/divider/views/spice/tran/runs/2026-12-09_04-31-20/out.raw");
  put("projects/divider/divider/views/spice/scratch/runs/2026-12-09_05-27-45/run.json", JSON.stringify({ runSchemaVersion: 1, sim: "scratch", at: "2026-12-09T05:27:45.000Z", by: "claude-opus-5-5" }));
  put("projects/divider/divider/views/spice/scratch/runs/2026-12-09_05-27-45/out.raw");
  put("projects/preamp/preamp_tb/views/simulation/runs/2026-12-09_04-12-03/run.json", JSON.stringify({ tests: ["ac"], at: "2026-12-09T04:12:03.000Z", by: "Ben" }));
  put("projects/preamp/preamp_tb/views/simulation/runs/2026-12-09_04-12-03/points/1/ac/out.raw");
  put("projects/preamp/preamp_tb/views/simulation/runs/2026-12-09_01-40-55/run.json", JSON.stringify({ tests: ["ac", "tran"], at: "2026-12-09T01:40:55.000Z", name: "open loop" }));
  for (const n of ["01", "02", "03"]) for (const t of ["ac", "tran"]) put(`projects/preamp/preamp_tb/views/simulation/runs/2026-12-09_01-40-55/points/${n}/${t}/out.raw`);
  put("projects/preamp/preamp_tb/views/simulation/scratch/2026-12-09_06-00-00/run.json", JSON.stringify({ sim: "scratch", at: "2026-12-09T06:00:00.000Z" }));
  put("projects/preamp/preamp_tb/views/simulation/scratch/2026-12-09_06-00-00/out.raw");
});
afterAll(() => close?.());
const connect = (a: Actor) => connectSession(url, a, WebSocket as never);

describe("the Open… dialog's places (f4)", () => {
  it("finds cells and every run, newest first, shown by what it is", () => {
    const cells = findCells(WS);
    expect(cells.map((c) => c.name)).toEqual(expect.arrayContaining(["divider", "preamp_tb"]));
    expect(cells.find((c) => c.name === "preamp_tb")).toMatchObject({ project: "preamp", simulation: "projects/preamp/preamp_tb/views/simulation" });
    const runs = findRuns(WS, cells);
    expect(runs.map((r) => r.label)).toEqual([
      "scratch · 06:00 · preamp_tb",
      "scratch · 05:27 · divider",
      "tran · 04:31 · divider",
      "ac · 04:12 · preamp_tb",
      "ac + tran · 01:40 · 3 points · preamp_tb",
    ]);
    const tran = runs.find((r) => r.what === "tran")!;
    expect(tran).toMatchObject({ cell: "divider", by: "Ben", points: 1, scratch: false, files: ["projects/divider/divider/views/spice/tran/runs/2026-12-09_04-31-20/out.raw"] });
    expect(runs.find((r) => r.what === "ac")!.files).toEqual(["projects/preamp/preamp_tb/views/simulation/runs/2026-12-09_04-12-03/points/1/ac/out.raw"]);
    const plan = runs.find((r) => r.points === 3)!;
    expect(plan.name).toBe("open loop");
    expect(plan.files).toHaveLength(6);
    expect(runs.filter((r) => r.scratch)).toHaveLength(2);
  });

  it("gives a multi-point run its points (by results.jsonl), a saved view and its config (b16, D0513)", () => {
    const run = "projects/pilot/iv-bench/views/simulation/runs/2026-12-01_20-30-00";
    put("projects/pilot/iv-bench/views/schematic/schematic.jsonl", "");
    put(`${run}/run.json`, JSON.stringify({ runSchemaVersion: 2, kind: "run", at: "2026-12-01T20:30:00.000Z", by: "Ben", state: "done", mode: "sweeps", tests: ["iv-curves"], points: 3, config: "24 V" }));
    // Lines in the order the points finished (3, 1, 2): `varies` still reads in point order (batch 33 X review).
    put(`${run}/results.jsonl`, [2, 0, 1].map((i) => JSON.stringify({ point: i + 1, dir: String(i + 1), values: { G: ["1000", "800", "600"][i] }, at: "2026-12-01T20:30:00.000Z" })).join("\n") + "\n");
    for (const n of ["1", "2", "3"]) put(`${run}/points/${n}/iv-curves/out.raw`);
    put(`${run}/points/1/iv-curves/plot-view.json`, "{}");
    const one = "projects/pilot/iv-bench/views/simulation/runs/2026-12-01_20-31-00";
    put(`${one}/run.json`, JSON.stringify({ runSchemaVersion: 2, kind: "run", at: "2026-12-01T20:31:00.000Z", by: "Ben", state: "done", tests: ["temperature"], points: 1 }));
    put(`${one}/points/1/temperature/out.raw`);
    const cell = findCells(WS).filter((c) => c.name === "iv-bench");
    const [single, many] = findRuns(WS, cell);
    expect(single).toMatchObject({ what: "temperature", points: 1 });
    expect(single!.pointList).toBeUndefined();
    expect(single!.savedView).toBeUndefined();
    expect(single!.config).toBeUndefined();
    expect(many).toMatchObject({ what: "iv-curves", points: 3, config: "24 V", savedView: true, varies: "G 1000, 800, 600" });
    expect(many!.pointList).toEqual([
      { dir: "1", label: "G = 1000", files: [`${run}/points/1/iv-curves/out.raw`], savedView: true },
      { dir: "2", label: "G = 800", files: [`${run}/points/2/iv-curves/out.raw`] },
      { dir: "3", label: "G = 600", files: [`${run}/points/3/iv-curves/out.raw`] },
    ]);
    // Without results.jsonl a point is named by its folder.
    const old = findRuns(WS, findCells(WS).filter((c) => c.name === "preamp_tb")).find((r) => r.points === 3)!;
    expect(old.pointList?.map((x) => [x.label, x.files.length])).toEqual([["point 1", 2], ["point 2", 2], ["point 3", 2]]);
  });

  it("says why a run failed in a few words, from its record, its points or its log (D0587)", () => {
    const cell = "projects/plc/plc-dc", runsDir = `${cell}/views/simulation/runs`;
    put(`${cell}/views/schematic/schematic.jsonl`, "");
    const run = (time: string, rec: object, result?: object, files: Record<string, string> = {}) => {
      put(`${runsDir}/2026-12-20_${time}/run.json`, JSON.stringify({ runSchemaVersion: 2, kind: "run", at: `2026-12-20T${time.replaceAll("-", ":")}.000Z`, by: "Ben", tests: ["tran"], points: 1, ...rec }));
      if (result) put(`${runsDir}/2026-12-20_${time}/results.jsonl`, `${JSON.stringify({ point: 1, dir: "1", values: {}, at: "2026-12-20T10:00:00.000Z", tests: { tran: result } })}\n`);
      for (const [f, text] of Object.entries(files)) put(`${runsDir}/2026-12-20_${time}/points/1/tran/${f}`, text);
    };
    run("10-00-00", { state: "failed" }, { state: "failed", error: "ngspice took too long and was stopped" }, { "log.txt": "Zhinü: ngspice took longer than 60 s and was stopped.\n", "out.raw": "" });
    run("10-01-00", { state: "failed" }, { state: "failed", error: "ngspice couldn't read the circuit. Unknown subckt: xu1 lm358" });
    run("10-02-00", { state: "running", pid: process.pid });
    run("10-03-00", { state: "running", pid: 2 ** 22 + 1 });
    run("10-04-00", { state: "done" }, { state: "done" });
    run("10-05-00", { state: "done" }, { state: "done" }, { "out.raw": "x" });
    run("10-06-00", { state: "stopped" }, undefined, { "out.raw": "x" });
    const runs = findRuns(WS, findCells(WS).filter((c) => c.name === "plc-dc")).reverse();
    expect(runs.map((r) => [r.files.length, r.error !== undefined, r.why])).toEqual([
      [0, true, "stopped after 60 s"],
      [0, true, "ngspice couldn't read the circuit"],
      [0, false, "still running"],
      [0, false, "never finished"],
      [0, false, "no waveforms kept"],
      [1, false, undefined],
      [1, false, "stopped before its end"],
    ]);
    expect(shortWhy("x".repeat(200)).length).toBeLessThanOrEqual(70);
    rmSync(join(WS, "projects/plc"), { recursive: true }); // the tests below count what is there
  });

  it("lists units' captures beside the runs, newest first, never a BOM or export (batch 31 P, D0505)", async () => {
    put("projects/preamp/preamp_tb/production/units/RC-9/captures/2026-12-08T10-00-00-000-scope.csv", "t,v\n0,1\n");
    put("projects/preamp/preamp_tb/production/units/RC-9/captures/2026-12-08T09-30-00-000-scope.csv", "t,v\n0,1\n");
    put("projects/preamp/preamp_tb/production/units/RC-9/captures/notes.txt", "not a capture");
    put("projects/preamp/preamp_tb/derived/exports/bom.csv", "Refs,Value,Qty\nR1,10k,1\n");
    const caps = findCaptures(WS);
    expect(caps.map((c) => c.label)).toEqual(["capture · 10:00 · RC-9 · preamp_tb", "capture · 09:30 · RC-9 · preamp_tb"]);
    expect(caps[0]).toMatchObject({ path: "projects/preamp/preamp_tb/production/units/RC-9/captures/2026-12-08T10-00-00-000-scope.csv", unit: "RC-9", cellPath: "projects/preamp/preamp_tb", at: "2026-12-08T10:00:00.000Z" });
    const c = await connect(ben);
    expect((await c.call("files.openPlaces", {})).captures?.map((x) => x.unit)).toEqual(["RC-9", "RC-9"]);
  });

  it("lists folders with single-child chains compacted (f7)", () => {
    const l = listFolder(join(WS, "projects/preamp/preamp_tb/views/simulation/runs"));
    expect(l.entries.map((e) => e.name)).toEqual(["2026-12-09_01-40-55", "2026-12-09_04-12-03"]);
    const one = listFolder(join(WS, "projects/preamp/preamp_tb/views/simulation/runs/2026-12-09_04-12-03"));
    expect(one.entries.map((e) => `${e.name}${e.dir ? "/" : ""}`)).toEqual(["points/1/ac/", "run.json"]);
  });

  it("through the session: the knowledge base for anyone, This computer for the person only", async () => {
    const c = await connect(ben);
    const p = await c.call("files.openPlaces", {});
    expect(p.computer).toBe(true);
    expect(p.runs[0]!.label).toBe("scratch · 06:00 · preamp_tb");
    expect(p.runsRule).toMatch(/views\/simulation\/runs/);
    const top = await c.call("files.browse", { place: "kb" });
    expect(top.dir).toBe("");
    expect(top.parent).toBeUndefined();
    expect(top.entries.some((e) => e.name === "_kb")).toBe(false);
    const run = await c.call("files.browse", { place: "kb", dir: "projects/preamp/preamp_tb/views/simulation/runs/2026-12-09_04-12-03" });
    expect(run.parent).toBe("projects/preamp/preamp_tb/views/simulation/runs");
    expect(run.entries[0]).toMatchObject({ name: "points/1/ac", dir: true });
    await expect(c.call("files.browse", { place: "kb", dir: "../" })).rejects.toThrow(/outside the knowledge base/);
    const home = await c.call("files.browse", { place: "computer", dir: WS });
    expect(home.dir).toBe(WS);
    expect(home.place).toBe("computer");

    const a = await connect(agent);
    const ap = await a.call("files.openPlaces", {});
    expect(ap.computer).toBe(false);
    expect(ap.home).toBeUndefined();
    await expect(a.call("files.browse", { place: "computer", dir: WS })).rejects.toThrow(/person only/);
    expect((await a.call("files.browse", { place: "kb", dir: "projects" })).entries.length).toBeGreaterThan(0);
  });
});

describe("the knowledge base's structure can't be deleted (f10)", () => {
  it("refuses its top folders and its AGENTS.md / README.md, for people and agents", async () => {
    for (const p of ["projects", "_kb", "libraries", "lab", "chat", "technologies", "scratch", "AGENTS.md", "README.md", "projects/"]) {
      expect(isKbStructure(p)).toBe(true);
      expect(refusal(p.replace(/\/$/, ""))).toBeTruthy();
    }
    expect(isKbStructure("projects/divider")).toBe(false);
    expect(isKbStructure("projects/divider/README.md")).toBe(false);
    put("README.md", "# kb");
    const c = await connect(ben);
    await expect(c.call("files.delete", { paths: ["projects"], confirm: true })).rejects.toThrow(/structure/);
    await expect(c.call("files.delete", { paths: ["README.md"], confirm: true })).rejects.toThrow(/structure/);
    const a = await connect(agent);
    await expect(a.call("files.delete", { paths: ["projects"] })).rejects.toThrow(/structure/);
  });

  it("counts what goes, and asks for the name of a big delete", async () => {
    const c = await connect(ben);
    const one = await c.call("files.delete", { paths: ["projects/divider"] });
    expect(one.status).toBe("confirm");
    expect(one.report).toMatchObject({ cells: 1, files: 5, needsName: false });
    expect(one.report.text.split("\n")[0]).toMatch(/^1 cell, 5 files, \d+ B\.$/);
    for (let i = 0; i < 3; i++) put(`projects/two/c${i}/views/schematic/schematic.jsonl`, "");
    const two = await c.call("files.delete", { paths: ["projects/two"] });
    expect(two.report).toMatchObject({ cells: 3, needsName: true });
  });
});

describe("batch 31 review fixes (Q0017)", () => {
  it("folders outside the knowledge base are the person's: folder.* and folder: ids refuse agents", async () => {
    const outside = mkdtempSync(join(tmpdir(), "zhinu-outside-"));
    writeFileSync(join(outside, "secret.txt"), "s");
    const a = await connect(agent);
    await expect(a.call("folder.list", { dir: outside })).rejects.toThrow(/person only/);
    await expect(a.call("folder.read", { dir: outside, path: "secret.txt" })).rejects.toThrow(/person only/);
    await expect(a.call("folder.readBytes", { dir: outside, path: "secret.txt" })).rejects.toThrow(/person only/);
    await expect(a.call("folder.browse", { dir: outside })).rejects.toThrow(/person only/);
    await expect(a.call("plot.why", { fileId: `folder:${encodeURIComponent(outside)}:secret.txt` })).rejects.toThrow(/person only/);
    // Inside the knowledge base an agent still reads an opened folder.
    expect((await a.call("folder.list", { dir: join(WS, "projects/divider") })).files.length).toBeGreaterThan(0);
    // A folder the person opened in Files is the agent's too.
    const c = await connect(ben);
    await c.call("explorer.roots.set", { roots: { schemaVersion: 1, roots: [{ kind: "kb" }, { kind: "folder", dir: outside }] } as never });
    expect((await a.call("folder.read", { dir: outside, path: "secret.txt" })).text).toBe("s");
    await c.call("explorer.roots.set", { roots: null });
    expect((await c.call("folder.read", { dir: outside, path: "secret.txt" })).text).toBe("s");
  });

  it("the structure is refused whatever the case", () => {
    expect(isKbStructure("Projects")).toBe(true);
    expect(isKbStructure("readme.MD")).toBe(true);
    expect(refusal("Projects")).toMatch(/structure/);
    expect(refusal("_KB/kb.json")).toMatch(/own setup/);
  });

  it("a big delete needs its name on the server; an agent's is a proposal", async () => {
    for (let i = 0; i < 2; i++) put(`projects/big/c${i}/views/schematic/schematic.jsonl`, "");
    const c = await connect(ben);
    await expect(c.call("files.delete", { paths: ["projects/big"], confirm: true })).rejects.toThrow(/give its name/);
    const a = await connect(agent);
    const r = await a.call("files.delete", { paths: ["projects/big"], why: "test" });
    expect(r.status).toBe("proposed");
    expect(existsSync(join(WS, "projects/big"))).toBe(true);
    const ok = await c.call("files.delete", { paths: ["projects/big"], confirm: true, name: "big" });
    expect(ok.status).toBe("trashed");
  });

  it("links out of the knowledge base: not browsed through, not deleted through", async () => {
    const outside = mkdtempSync(join(tmpdir(), "zhinu-outside-"));
    mkdirSync(join(outside, "sub"));
    writeFileSync(join(outside, "sub", "f.txt"), "x");
    symlinkSync(outside, join(WS, "projects/out-link"));
    const c = await connect(ben);
    await expect(c.call("files.browse", { place: "kb", dir: "projects/out-link" })).rejects.toThrow(/outside the knowledge base/);
    expect((await c.call("files.browse", { place: "kb", dir: "projects" })).entries.some((e) => e.name.startsWith("out-link"))).toBe(false);
    await expect(c.call("files.delete", { paths: ["projects/out-link/sub"], confirm: true })).rejects.toThrow(/through a link/);
    expect(existsSync(join(outside, "sub", "f.txt"))).toBe(true);
  });

  it("a run is a record: deleting it asks, counts it, and goes to the trash with Undo (Q0016)", async () => {
    const c = await connect(ben);
    const run = "projects/preamp/preamp_tb/views/simulation/runs/2026-12-09_04-12-03";
    const ask = await c.call("files.delete", { paths: [run] });
    expect(ask.status).toBe("confirm");
    expect(ask.report).toMatchObject({ derived: false, files: 2 });
    const a = await connect(agent);
    // Not straight to the trash for an agent either: a proposal (Manual) or a confirm first (Auto).
    expect((await a.call("files.delete", { paths: [run], why: "test" })).status).not.toBe("trashed");
    expect(existsSync(join(WS, run, "run.json"))).toBe(true);
    const done = await c.call("files.delete", { paths: [run], confirm: true });
    expect(done.status).toBe("trashed");
    if (done.status === "trashed") await c.call("files.restore", { id: done.trash.id });
    expect(existsSync(join(WS, run, "run.json"))).toBe(true);
  });
});
