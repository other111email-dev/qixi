/**
 * The parasitics.* methods (D0535), with made-up programs in place of the solvers: one that
 * answers, one that crashes after printing a matrix, one that never ends, and none at all. A failed run is said in
 * words and gives no value; results are kept with who asked, and are out of date when the copper changes.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PARASITICS_TOOLS, type ToolContext } from "@zhinu/agent";
import { applyPlaceOps, collectDrcItems, type Layout, poly } from "@zhinu/board";
import { type NetParasitics } from "@zhinu/board/parasitics";
import { clockAmpBoard } from "@zhinu/board/testing";
import type { Actor } from "@zhinu/core";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { jobs } from "./jobs.ts";
import { keptCopper, parasiticsFileOf, parasiticsHandlers } from "./parasitics.ts";

const BIN = mkdtempSync(join(tmpdir(), "zhinu-bin-"));
afterAll(() => rmSync(BIN, { recursive: true, force: true }));

const program = (name: string, js: string) => {
  const f = join(BIN, name);
  writeFileSync(f, `#!${process.execPath}\nconst { readFileSync } = require("node:fs"); const a = process.argv.slice(2).join(" ").split(" "); // as FasterCap reads its command line\nif (a[0] === "-bv") { console.log("FasterCap version 6.0.7"); process.exit(0); }\n${js}\n`);
  chmodSync(f, 0o755);
  return f;
};
// As many conductors as the input names: each has 1 pF to each other one.
const MATRIX = `const n = new Set([...readFileSync(a[0], "utf8").matchAll(/^[QT] (c\\d+) /gm)].map((m) => m[1])).size;
const rows = Array.from({ length: n }, (_, i) => "g" + (i + 1) + "_c" + i + " " + Array.from({ length: n }, (_, j) => (i === j ? n * 5000e-12 : -5000e-12)).join(" "));
const matrix = "Capacitance matrix is:\\nDimension " + n + " x " + n + "\\n" + rows.join("\\n") + "\\n";`;
const answers = program("answers", `${MATRIX} process.stdout.write(matrix + "Total time: 1s\\n");`);
const crashes = program("crashes", `${MATRIX} require("node:fs").writeSync(1, matrix); process.kill(process.pid, "SIGSEGV"); setTimeout(() => 0, 5000);`);
const cutOff = program("cut-off", `${MATRIX} process.stdout.write(matrix);`);
const endless = program("endless", `${MATRIX} process.stdout.write(matrix); setInterval(() => 0, 1000);`);

// Ends the calculation that started it, as running out of time or memory does.
const endsAll = program("ends-all", `process.kill(process.ppid); setInterval(() => 0, 1000);`);

const badHenry = program("bad-henry", `if (a[0] === "--version") { console.log("fasterhenry 0.2.0"); process.exit(0); } console.log('{"schema_version":1,"freq'); process.exit(3);`);

const ben = { actor: { kind: "human", id: "Ben" } as Actor };
const bot = { actor: { kind: "agent", id: "x", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" } as Actor };
const mm = (v: number) => Math.round(v * 1e6);
const prov = { by: "Ben", origin: "human" as const, at: "2026-12-24T00:00:00Z" };
const centre = (d: Layout, ref: string, pad: string) => {
  const b = poly.featureBox(collectDrcItems(d).find((i) => i.kind === "pad" && i.owner === ref && i.pad?.number === pad)!.feature);
  return { x: Math.round((b.x0 + b.x1) / 2), y: Math.round((b.y0 + b.y1) / 2) };
};
/** The clock amplifier with CLK routed on the top and a GND pour on the bottom. */
function board(): Layout {
  const bare = clockAmpBoard(), from = centre(bare, "R6", "2"), to = centre(bare, "J2", "1");
  return applyPlaceOps(bare, [
    { op: "add_shape", shape: { layer: "F.Cu", net: "CLK", purpose: "track", geom: { type: "path", points: [from, { x: to.x, y: from.y }, to], width: mm(0.25), ends: "round" } } },
    { op: "add_zone", zone: { net: "GND", layers: ["B.Cu"], fills: [{ layer: "B.Cu", points: [{ x: mm(1), y: mm(1) }, { x: mm(49), y: mm(1) }, { x: mm(49), y: mm(39) }, { x: mm(1), y: mm(39) }] }], outline: [{ x: mm(1), y: mm(1) }, { x: mm(49), y: mm(1) }, { x: mm(49), y: mm(39) }, { x: mm(1), y: mm(39) }] } },
  ] as never, prov).db;
}
let folder = "", db: Layout, rev = 0, events = 0, stale: boolean | undefined;
beforeEach(() => {
  folder = mkdtempSync(join(BIN, "cell-"));
  mkdirSync(join(folder, "views/schematic"), { recursive: true });
  db = board();
  rev++;
  events = 0;
  stale = undefined;
  delete process.env["ZHINU_PARASITICS_LIMIT_MS"];
});
const make = (henry: string, cap: string) => {
  process.env["ZHINU_FASTERHENRY"] = henry;
  process.env["ZHINU_FASTERCAP"] = cap;
  return parasiticsHandlers({ layout: () => db, rev: () => `cell#${rev}`, poursStale: () => stale, folder: () => join(folder, "views/schematic"), jobs: () => jobs, changed: () => void events++ });
};
const result = async (h: ReturnType<typeof make>) => (await h["parasitics.net"]({ net: "CLK" }, ben)).result!;

describe("board parasitics (D0535)", { timeout: 60_000 }, () => {
  it("without the programs: in words how to get what is used; the resistance; inductance is held back with the reason", async () => {
    const h = make("", "");
    expect(await h["parasitics.net"]({ net: "CLK" }, ben)).toMatchObject({ programs: {}, missing: expect.stringMatching(/^Capacitance needs the free program FasterCap/) });
    expect((await h["parasitics.net"]({ net: "CLK" }, ben)).result).toBeUndefined();
    expect(await h["parasitics.run"]({ nets: ["CLK"] }, ben)).toEqual({ done: ["CLK"], failed: [] });
    const r = await result(h);
    expect(r.resistance).toMatchObject({ pins: ["R6.2", "J2.1"] });
    expect(r.inductance).toEqual({ why: "not yet: planes and vias are being checked" });
    expect(r.capacitance.why).toMatch(/github\.com\/ediloren\/FasterCap/);
  });

  it("kept with who asked and what was assumed, read back by another session, out of date when the copper changes", async () => {
    const h = make("", answers);
    await h["parasitics.run"]({ nets: ["CLK"] }, bot);
    expect(events).toBeGreaterThanOrEqual(2);
    const file = parasiticsFileOf(join(folder, "views/schematic"));
    expect(file).toBe(join(folder, "views/layout/derived/parasitics/nets.json"));
    const r = (JSON.parse(readFileSync(file, "utf8")) as { nets: Record<string, NetParasitics> }).nets["CLK"]!;
    expect(r.prov).toMatchObject({ by: "qwen3-coder-30b", origin: "ai", for: "Ben" });
    expect(r.programs).toEqual(["Zhinü", "FasterCap 6.0.7"]);
    expect(r.assumptions.join(" ")).toMatch(/εr 4\.5/);
    expect(r.capacitance).toMatchObject({ to: expect.arrayContaining([expect.objectContaining({ net: "GND", pour: true })]) });
    const again = make("", answers);
    expect((await again["parasitics.net"]({ net: "CLK" }, ben)).outOfDate).toBe(false);
    db = applyPlaceOps(db, [{ op: "move", names: ["R6"], by: { x: 100_000, y: 0 } }] as never, prov).db;
    rev++;
    expect((await again["parasitics.net"]({ net: "CLK" }, ben)).outOfDate).toBe(true);
    expect(await again["parasitics.list"]({}, ben)).toMatchObject({ results: [{ net: "CLK", outOfDate: true }] });
  });

  it("numbers from an earlier way of working them out reach nobody: not the card, an agent or a simulation", async () => {
    const h = make("", answers), view = join(folder, "views/schematic"), file = parasiticsFileOf(view);
    await h["parasitics.run"]({ nets: ["CLK"] }, ben);
    const kept = JSON.parse(readFileSync(file, "utf8")) as { nets: Record<string, NetParasitics> }, clk = kept.nets["CLK"]!;
    clk.resistance = { pins: ["R6.2", "J2.1"], ohms: [[0, 0.123], [0.123, 0]], within: 0.9 };
    clk.inductance = { pins: ["R6.2", "J2.1"], henries: [[0, 4.56e-9], [4.56e-9, 0]], hz: 1e8, planes: [] };
    clk.assumptions.push("Resistance: within 0.9 %.", "Inductance: within 2 %.", "The plane isn't whole along this net.");
    clk.copper = clk.copper.replace(/^\d+-/, "5-");
    writeFileSync(file, JSON.stringify(kept));
    const r = await result(h);
    expect(r.resistance.why).toMatch(/too low at vias and planes\. Work it out again/);
    expect(r.inductance.why).toBe("not yet: planes and vias are being checked");
    expect(r.assumptions.join(" ")).not.toMatch(/within 0\.9|within 2 %|isn't whole/);
    const sim = JSON.stringify(keptCopper(db, view));
    expect(sim).not.toMatch(/0\.123|4\.56/);
    const ctx = { call: ((m: string, p: unknown) => h[m as "parasitics.net"](p as never, ben)) as unknown as ToolContext["call"], project: async () => null as never };
    const said = await PARASITICS_TOOLS[0]!.run({ net: "CLK", run: false } as never, ctx);
    expect(said).toMatch(/Resistance \(direct current\): none, this one is from an earlier way/);
    expect(said).not.toMatch(/123 mΩ|4\.56 nH/);
  });

  it("numbers kept from an earlier way of working them out reach nobody", async () => {
    const h = make("", answers), view = join(folder, "views/schematic"), file = parasiticsFileOf(view);
    await h["parasitics.run"]({ nets: ["CLK"] }, ben);
    const kept = JSON.parse(readFileSync(file, "utf8")) as { nets: Record<string, NetParasitics> }, clk = kept.nets["CLK"]!;
    expect([clk.capacitance.why, clk.resistance.why]).toEqual([undefined, undefined]);
    const ctx = { call: ((m: string, p: unknown) => h[m as "parasitics.net"](p as never, ben)) as unknown as ToolContext["call"], project: async () => null as never };
    // From 5 on a capacitance holds, a resistance only from 6 on.
    for (const [from, c] of [["1", false], ["4", false], ["5", true]] as const) {
      clk.copper = clk.copper.replace(/^\d+-/, `${from}-`);
      writeFileSync(file, JSON.stringify(kept));
      const r = await result(h), earlier = { why: expect.stringMatching(/^this one is from an earlier way/) };
      expect(r.resistance, from).toEqual(earlier);
      if (c) expect(r.capacitance.why).toBeUndefined();
      else expect(r.capacitance, from).toEqual(earlier);
      expect(keptCopper(db, view)!.map((k) => k.result.resistance), from).toEqual([earlier]);
      expect(await PARASITICS_TOOLS[0]!.run({ net: "CLK", run: false } as never, ctx), from).toMatch(/Resistance \(direct current\): none, this one is from an earlier way/);
    }
  });

  it("a layout read again whose count starts at the same number: out of date by what it holds", async () => {
    const h = make("", answers);
    await h["parasitics.run"]({ nets: ["CLK"] }, ben);
    expect((await h["parasitics.net"]({ net: "CLK" }, ben)).outOfDate).toBe(false);
    db = applyPlaceOps(db, [{ op: "move", names: ["R6"], by: { x: 100_000, y: 0 } }] as never, prov).db; // rev as it was
    expect((await h["parasitics.net"]({ net: "CLK" }, ben)).outOfDate).toBe(true);
    expect(keptCopper(db, join(folder, "views/schematic"))!.map((k) => k.outOfDate)).toEqual([true]);
  });

  it("says before anyone starts it that a pour gets no capacitance, and while it runs how far it is", async () => {
    const h = make("", answers), said: string[] = [];
    expect((await h["parasitics.net"]({ net: "GND" }, ben)).noCapacitance).toMatch(/^it is a pour/);
    expect((await h["parasitics.net"]({ net: "CLK" }, ben)).noCapacitance).toBeUndefined();
    const off = jobs.onChange(() => { for (const j of jobs.running()) if (j.kind === "parasitics" && j.progress?.text) said.push(j.progress.text); });
    await h["parasitics.run"]({ nets: ["CLK"] }, ben);
    off();
    expect(said.slice(0, 2)).toEqual(["Looking at the copper around the net", "Working out the resistance, then the capacitance"]);
    expect(said.at(-1)).toMatch(/^Capacitance/);
    expect(await h["parasitics.net"]({ net: "CLK" }, ben)).not.toHaveProperty("now");
    // Every piece's own part of the net's copper is in the answer, and what was added is said.
    const r = await result(h), pieces = Number(/worked out in (\d+) pieces/.exec(r.assumptions.join(" "))?.[1] ?? 1);
    expect(r.capacitance).toMatchObject({ to: expect.arrayContaining([expect.objectContaining({ net: "GND" })]) });
    if (pieces > 1) expect(said.at(-1)).toMatch(new RegExp(`piece ${pieces} of ${pieces}`));
  });

  it("a temporary folder with a space in its name", async () => {
    const was = process.env["TMPDIR"], spaced = join(BIN, "a user");
    mkdirSync(spaced, { recursive: true });
    process.env["TMPDIR"] = process.env["TEMP"] = process.env["TMP"] = spaced;
    try {
      const h = make("", answers);
      await h["parasitics.run"]({ nets: ["CLK"] }, ben);
      expect((await result(h)).capacitance.why).toBeUndefined();
    } finally {
      if (was === undefined) delete process.env["TMPDIR"];
      else process.env["TMPDIR"] = was;
      delete process.env["TEMP"];
      delete process.env["TMP"];
    }
  });

  it("a pour lying on another net's copper: said by the worker, no value, and the other nets aren't started", async () => {
    const top = applyPlaceOps(db, [{ op: "add_zone", zone: { net: "GND", layers: ["F.Cu"], fills: [{ layer: "F.Cu", points: [{ x: mm(1), y: mm(1) }, { x: mm(49), y: mm(1) }, { x: mm(49), y: mm(39) }, { x: mm(1), y: mm(39) }] }], outline: [{ x: mm(1), y: mm(1) }, { x: mm(49), y: mm(1) }, { x: mm(49), y: mm(39) }, { x: mm(1), y: mm(39) }] } }] as never, prov).db;
    db = top;
    const h = make("", answers), r = await h["parasitics.run"]({ nets: ["CLK", "GND"] }, ben);
    expect(r.done).toEqual([]);
    expect(r.failed.map((f) => f.net)).toEqual(["CLK", "GND"]);
    for (const f of r.failed) expect(f.why).toMatch(/^The pour of GND on F\.Cu touches .* doesn't fit the layout as it is now\. Refill/);
    expect((await h["parasitics.net"]({ net: "CLK" }, ben)).result).toBeUndefined();
  });

  it("a file that can't be read is said and replaced; a result worked out the older way is out of date", async () => {
    const h = make("", answers), file = parasiticsFileOf(join(folder, "views/schematic"));
    await h["parasitics.run"]({ nets: ["CLK"] }, ben);
    const good = readFileSync(file, "utf8");
    writeFileSync(file, good.slice(0, 200));
    const broken = await h["parasitics.net"]({ net: "CLK" }, ben);
    expect(broken.damaged).toMatch(/can't be read .*work out the nets you need again/);
    expect(broken.result).toBeUndefined();
    await h["parasitics.run"]({ nets: ["CLK"] }, ben);
    expect(await h["parasitics.net"]({ net: "CLK" }, ben)).toMatchObject({ outOfDate: false });
    expect((await h["parasitics.net"]({ net: "CLK" }, ben)).damaged).toBeUndefined();
    writeFileSync(file, readFileSync(file, "utf8").replace(/"copper": "\d+-/, '"copper": "1-'));
    expect((await h["parasitics.net"]({ net: "CLK" }, ben)).outOfDate).toBe(true);
  });

  it("pours older than the layout: refused with what to do, and said on the card; not known: an assumption", async () => {
    const h = make("", answers);
    stale = true;
    await expect(h["parasitics.run"]({ nets: ["CLK"] }, ben)).rejects.toThrow(/pours are older than the layout\. Refill them/);
    expect((await h["parasitics.net"]({ net: "CLK" }, ben)).pours).toMatch(/older than the layout/);
    stale = undefined;
    await h["parasitics.run"]({ nets: ["CLK"] }, ben);
    expect((await result(h)).assumptions.join(" ")).toMatch(/can't tell whether they are up to date/);
    stale = false;
    await h["parasitics.run"]({ nets: ["CLK"] }, ben);
    expect((await result(h)).assumptions.join(" ")).not.toMatch(/up to date/);
  });

  it.skipIf(process.platform === "win32")("stopped by a person: the solver ends too, nothing is kept, and the net isn't running any more", async () => {
    const h = make("", program("waits", `require("node:fs").writeFileSync(${JSON.stringify(join(BIN, "waits.pid"))}, String(process.pid)); setInterval(() => 0, 1000);`));
    const going = h["parasitics.run"]({ nets: ["CLK"] }, ben);
    await expect.poll(() => existsSync(join(BIN, "waits.pid")), { timeout: 40_000 }).toBe(true);
    const solver = Number(readFileSync(join(BIN, "waits.pid"), "utf8"));
    expect((await h["parasitics.net"]({ net: "CLK" }, ben)).running).toBe(true);
    jobs.cancel(jobs.list().find((j) => j.kind === "parasitics" && j.state === "running")!.id, "Ben");
    expect((await going).done).toEqual([]);
    await expect.poll(() => { try { process.kill(solver, 0); return "alive"; } catch { return "ended"; } }, { timeout: 10_000 }).toBe("ended");
    const after = await h["parasitics.net"]({ net: "CLK" }, ben);
    expect(after.running).toBeUndefined();
    expect(after.result).toBeUndefined();
  });

  for (const [what, cap, words] of [
    ["crashes after it printed a matrix", crashes, /the calculation failed, so there is no value\. FasterCap: it crashed/],
    ["ends early after it printed a matrix", cutOff, /the calculation failed, so there is no value\. FasterCap: FasterCap ended before it was done/],
    ["never ends", endless, /the calculation failed, so there is no value\. FasterCap: it didn't end within 2 seconds/],
  ] as const) it(`a program that ${what}: failed in words, no value`, async () => {
    if (cap === endless) process.env["ZHINU_PARASITICS_LIMIT_MS"] = "2000"; // it, and not fasterhenry's stand-in, which may be slow to start here
    const h = make(cap === endless ? "" : badHenry, cap);
    await h["parasitics.run"]({ nets: ["CLK"] }, ben);
    const r = await result(h);
    expect(Object.keys(r.capacitance)).toEqual(["why"]);
    expect(r.capacitance.why).toMatch(words);
    expect(Object.keys(r.inductance)).toEqual(["why"]);
    const ctx = { call: ((m: string, p: unknown) => h[m as "parasitics.net"](p as never, ben)) as unknown as ToolContext["call"], project: async () => null as never };
    expect(await PARASITICS_TOOLS[0]!.run({ net: "CLK", run: false } as never, ctx)).toMatch(/Capacitance: none, the calculation failed/);
  });

  it("the calculation ends in the middle of the capacitance: the resistance is kept, and never in place of a whole answer", async () => {
    const h = make("", endsAll);
    expect((await h["parasitics.run"]({ nets: ["CLK"] }, ben)).failed).toHaveLength(1);
    const r = await result(h);
    expect(r.resistance).toMatchObject({ pins: ["R6.2", "J2.1"] });
    expect(r.capacitance.why).toMatch(/ended before it was done/);
    await make("", answers)["parasitics.run"]({ nets: ["CLK"] }, ben);
    await make("", endsAll)["parasitics.run"]({ nets: ["CLK"] }, ben);
    expect((await result(h)).capacitance.why).toBeUndefined();
  });

  it("a file of results from a newer Zhinü: refused before anything starts; in the middle, every net is told and none stays busy", async () => {
    const h = make("", answers), file = parasiticsFileOf(join(folder, "views/schematic")), newer = JSON.stringify({ parasiticsSchemaVersion: 3, nets: {} });
    mkdirSync(join(file, ".."), { recursive: true });
    const going = h["parasitics.run"]({ nets: ["CLK", "OUT"] }, ben);
    await expect.poll(() => jobs.running().some((j) => j.kind === "parasitics"), { timeout: 20_000 }).toBe(true);
    writeFileSync(file, newer);
    const r = await going;
    expect(r.done).toEqual([]);
    expect(r.failed.map((f) => [f.net, /is format v3/.test(f.why)])).toEqual([["CLK", true], ["OUT", true]]);
    await expect(h["parasitics.run"]({ nets: ["CLK"] }, ben)).rejects.toThrow(/is format v3/);
    expect(readFileSync(file, "utf8")).toBe(newer);
    rmSync(file);
    expect((await h["parasitics.net"]({ net: "OUT" }, ben)).running).toBeUndefined();
  });

  it("a net that isn't on the layout is refused, and where two nets run side by side", async () => {
    const h = make("", "");
    await expect(h["parasitics.run"]({ nets: ["NOPE"] }, ben)).rejects.toThrow(/NOPE has no copper on the layout/);
    expect((await h["parasitics.net"]({ net: "NOPE" }, ben)).cannot).toMatch(/no copper on the layout/);
    expect(await h["parasitics.beside"]({ net: "CLK", other: "GND" }, ben)).toMatchObject({ gap: 0 });
  });
});
