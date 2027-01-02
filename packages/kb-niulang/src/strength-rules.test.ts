/**
 * What the strength simulation refuses, notices and undoes (Niulang 0251): a loose part, faces that move or go, answers
 * out of date, Stop, one at a time, limits, a hostile file, and an agent doing all of it with its own tools.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { STRENGTH_SCHEMA_VERSION } from "@niulang/core";
import type { Actor } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepField } from "./strength.ts";
import { findPrograms, missingWords } from "./strength-programs.ts";
import { AUTO_POINTS, MAX_POINTS, memoryFor, roomFor } from "./strength-solve.ts";
import { STRENGTH_TOOLS } from "./strength-tools.ts";
import { box, near, outline, type P, strengthKb, type StrengthKb, xy } from "./strength-harness.ts";

/** Points, how solid (`solidOf`), and the most address space CalculiX took, GB: `hat-bracket` (2 mm sheet), a small plug housing, a round bar as thick as a cube. */
const MEASURED: [number, number, number][] = [[17_352, 0.071, 0.6], [39_412, 0.071, 0.93], [73_964, 0.071, 1.65], [92_461, 0.071, 2.19], [16_916, 0.233, 0.87], [53_603, 0.233, 2.71], [15_685, 0.355, 0.86], [30_027, 0.355, 1.63]];
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-6", provider: "anthropic", onBehalfOf: "Ben" };
const here = !missingWords(await findPrograms());
let k: StrengthKb;
const block = async (item: string, x = 40, y = 20, z = 10) => {
  await k.b.call("niulang.feature.add", { item, itemTitle: item, feature: { feature: "pad", sketch: outline(item, box(x, y)), length: z } });
  await k.b.call("niulang.params.set", { item, material: "steel" });
  return { left: await k.face(`${item}-body`, [0, y / 2, z / 2]), right: await k.face(`${item}-body`, [x, y / 2, z / 2]), top: await k.face(`${item}-body`, [x / 2, y / 2, z]), bottom: await k.face(`${item}-body`, [x / 2, y / 2, 0]) };
};
const set = (item: string, p: object) => k.b.call("niulang.strength.set", { item, ...p } as never);
const get = (item: string) => k.b.call("niulang.strength.get", { item });
const fileOf = (d: string): string | undefined => readdirSync(d, { recursive: true, encoding: "utf8" }).map((f) => join(d, f)).find((f) => /strength\.json$/.test(f));
beforeAll(async () => { k = await strengthKb(); }, 120_000);
afterAll(() => k?.close());

describe("strength: setting it up (no programs needed)", () => {
  it("says what is missing, in words, and won't run", async () => {
    await k.b.call("niulang.feature.add", { item: "bare", itemTitle: "Bare", feature: { feature: "pad", sketch: outline("Bare", box(40, 20)), length: 10 } });
    const v = await get("bare");
    expect(v.blocked.join("; ")).toMatch(/nothing holds it.*nothing loads it.*no material is set/);
    await expect(k.b.call("niulang.strength.run", { item: "bare" })).rejects.toThrow(/Can't run yet: nothing holds it/);
  });
  it("without the programs: how to get them, and setting up still works", async () => {
    const f = await block("noprog");
    process.env.NIULANG_GMSH = "";
    // CalculiX is there, whatever this computer has (any file: it is never started here).
    process.env.NIULANG_CCX = process.execPath;
    try {
      const v = await set("noprog", { hold: { faces: [f.left] }, load: { faces: [f.right], force: [10, 0, 0] } });
      expect(v.missing).toMatch(/Gmsh.*isn't on this computer: install FreeCAD/);
      expect(v.setup.holds).toHaveLength(1);
      await expect(k.b.call("niulang.strength.run", { item: "noprog" })).rejects.toThrow(/Gmsh/);
      process.env.NIULANG_CCX = "";
      expect((await get("noprog")).missing).toMatch(/Gmsh and CalculiX aren't on this computer: install FreeCAD/);
    } finally {
      delete process.env.NIULANG_GMSH;
      delete process.env.NIULANG_CCX;
    }
  });
  it("a load on a held face, a load of nothing, a face that isn't there, two kinds at once", async () => {
    const f = await block("odd");
    const v = await set("odd", { hold: { faces: [f.left] }, load: { faces: [f.left], force: [10, 0, 0] } });
    expect(v.blocked.join()).toMatch(/is held still, so a load on it does nothing/);
    // Half of it on the held face: that half would be lost without a word.
    const w = await set("odd", { remove: ["load-1"], load: { faces: [f.left, f.right], force: [10, 0, 0] } });
    expect(w.blocked.join()).toMatch(/part of .* is held still, so a load on it does nothing/);
    // A face that may only slide takes a push along itself, not one square to it.
    const top = (force: number[]) => set("odd", { remove: ["load-1"], load: { faces: [f.top], force } });
    expect((await set("odd", { remove: ["load-1"], hold: { faces: [f.top], how: "slide" }, load: { faces: [f.top], pressure: 1 } })).blocked.join()).toMatch(/held square to itself/);
    expect((await top([0, 0, -5])).blocked.join()).toMatch(/held square to itself/);
    expect((await top([3, 0, -5])).blocked).toEqual([]);
    await expect(set("odd", { load: { faces: [f.right], force: [0, 0, 0] } })).rejects.toThrow(/a load of nothing/);
    await expect(set("odd", { load: { faces: [99], pressure: 1 } })).rejects.toThrow(/no face 99/);
    await expect(set("odd", { load: { faces: [f.right], pressure: 1, force: [1, 0, 0] } })).rejects.toThrow(/either a force/);
    await expect(set("odd", { load: { faces: [f.right], pressure: Infinity } })).rejects.toThrow();
  });
  it("a hold and a load given together, on two faces that face the same way, stay two faces", async () => {
    // A step: its lower and its upper level both face the same way. As an imported STEP: a pad's own faces have names already.
    await k.b.call("niulang.feature.add", { item: "twins", itemTitle: "Twins", feature: { feature: "pad", sketch: { ...outline("Twins", [[0, 0], [40, 0], [40, 5], [20, 5], [20, 10], [0, 10]]) }, length: 10 } });
    const step = readFileSync(join(k.dir, (await k.b.call("niulang.body.get", { body: "twins-body" })).step));
    const { body } = await k.b.call("niulang.step.import", { file: "twins.step", title: "Twins imported", item: "twins2", data: step.toString("base64") } as never);
    await k.b.call("niulang.params.set", { item: "twins2", material: "steel" });
    const [low, high] = [await k.face(body, [30, 5, 5]), await k.face(body, [10, 10, 5])];
    expect(low).not.toBe(high);
    const v = await set("twins2", { hold: { faces: [low] }, load: { faces: [high], pressure: 2 } });
    expect(v.setup.holds[0]!.refs).not.toEqual(v.setup.loads[0]!.refs);
    expect(v.blocked).toEqual([]);
    // Each still is the face it was given for.
    const names = (await k.b.call("niulang.item.get", { item: "twins2" })).bodies[0]!.refs;
    const at = (id: string) => names.find((x) => x.id === id)!.faces[0]!.centroid[1];
    expect([at(v.setup.holds[0]!.refs[0]!), at(v.setup.loads[0]!.refs[0]!)]).toEqual([5, 10]);
  });
  it("a material without a known yield, stiffness or Poisson's ratio: blank, and said", async () => {
    await block("plastic");
    await k.b.call("niulang.params.set", { item: "plastic", material: "pla" });
    const v = await get("plastic");
    expect(v.material.yield).toBeUndefined();
    expect(v.material.printed).toMatch(/weaker between its layers/);
    expect(v.material.gaps.join()).toMatch(/no yield strength/);
    expect(v.material.source).not.toBe("");
  });
  it("undo takes a load back; what is set carries who set it", async () => {
    const f = await block("undone");
    await set("undone", { hold: { faces: [f.left] } });
    await set("undone", { load: { faces: [f.right], pressure: 2 } });
    expect((await get("undone")).setup.loads).toHaveLength(1);
    await k.b.call("niulang.undo", {} as never);
    const s = (await get("undone")).setup;
    expect([s.holds.length, s.loads.length]).toEqual([1, 0]);
    expect(JSON.stringify(s.provenance)).toContain("Ben");
  });
  it("a hostile or newer file is refused in words, not run", async () => {
    const f = await block("hostile");
    await set("hostile", { hold: { faces: [f.left] }, load: { faces: [f.right], pressure: 2 } });
    const path = fileOf(k.dir)!, all = readdirSync(k.dir, { recursive: true, encoding: "utf8" }).filter((x) => /hostile.*strength\.json$/.test(x)).map((x) => join(k.dir, x))[0] ?? path;
    const good = readFileSync(all, "utf8"), node = Object.values(JSON.parse(good) as Record<string, Record<string, unknown>>)[0]!;
    try {
      writeFileSync(all, JSON.stringify({ [node.id as string]: { ...node, schemaVersion: STRENGTH_SCHEMA_VERSION + 1 } }));
      await expect(get("hostile")).rejects.toThrow(/schemaVersion/);
      writeFileSync(all, JSON.stringify({ [node.id as string]: { ...node, size: "1; Merge \"/etc/passwd\"" } }));
      await expect(get("hostile")).rejects.toThrow();
    } finally {
      writeFileSync(all, good);
    }
    // A result file from elsewhere naming a path outside the cache gives no colours.
    const derived = join(dirname(all), "derived", "strength-hostile-body.json");
    mkdirSync(dirname(derived), { recursive: true });
    writeFileSync(derived, JSON.stringify({ schemaVersion: STRENGTH_SCHEMA_VERSION, body: "hostile-body", field: "../../../../etc/passwd" }));
    expect((await k.b.call("niulang.strength.field", { item: "hostile" })).field).toBeUndefined();
    rmSync(derived);
  });
  it("the coloured surfaces kept stay within their bound, the longest unused out first", () => {
    const dir = join(k.cache, "fields"), names = Array.from({ length: 6 }, (_, i) => String(i).repeat(16));
    for (const n of names) keepField(n, "x".repeat(1000), 3, 1e9);
    expect(readdirSync(dir)).toHaveLength(3);
    for (const n of names) keepField(n, "x".repeat(1000), 100, 2500);
    expect(readdirSync(dir).reduce((t, f) => t + statSync(join(dir, f)).size, 0)).toBeLessThanOrEqual(2500);
    // One larger than the whole bound is still the newest: kept until the next.
    keepField(names[0]!, "x".repeat(5000), 3, 2500);
    expect(readdirSync(dir)).toEqual([`${names[0]}.json`]);
  });
});

describe("strength: what a run may take", () => {
  const GB = 1024 ** 3;
  it("a quarter of the memory at most, a quarter left free, ended when half of that is gone; too little: said before it starts", () => {
    expect(roomFor(12 * GB, 16 * GB, "linux")).toEqual({ memory: 4 * GB, leave: 2 * GB });
    expect(roomFor(6 * GB, 16 * GB, "linux").memory).toBe(2 * GB);
    expect(roomFor(4.2 * GB, 16 * GB, "linux").short).toMatch(/too little memory is free: 4\.2 GB of 16\.0 GB.*leaves 4\.0 GB for everything else/);
    expect(roomFor(0.1 * GB, 16 * GB, "darwin")).toEqual({ memory: 4 * GB }); // its "free" isn't what is there to have
  });
  it("the memory planned for is near what was measured (fx2 report), GB of address space", () => {
    for (const [points, solid, got] of MEASURED) {
      expect(memoryFor(points, solid) / GB / got).toBeGreaterThan(0.9);
      expect(memoryFor(points, solid) / GB / got).toBeLessThan(1.6);
    }
  });
  it("a mesh size set by hand, and automatic again", async () => {
    const f = await block("sized");
    const v = await set("sized", { hold: { faces: [f.left] }, load: { faces: [f.right], force: [10, 0, 0] } });
    expect(v.autoSize).toBeGreaterThan(0);
    expect(v.text).toMatch(/mesh size: automatic \([\d.]+ mm, or larger/);
    expect(v.most!.minutes).toBe(30);
    expect((await set("sized", { size: 3 })).text).toContain("mesh size: 3 mm");
    expect((await set("sized", { size: null })).setup.size).toBeUndefined();
  });
});

describe.skipIf(!here)("strength: running it", () => {
  it("a bent sheet at the automatic size: both meshes fit, and there is a safety factor", async () => {
    // A U of 2 mm sheet, bent 1 mm round inside: its rounds, not its size, made the points.
    const l = (id: string, from: P, to: P) => ({ id, type: "line" as const, from, to });
    const arc = (id: string, from: P, to: P, center: P, ccw: boolean) => ({ id, type: "arc" as const, from, to, center, ccw });
    const sketch = { title: "U", plane: xy, elements: [
      l("a", [0, 30], [0, 3]), arc("b", [0, 3], [3, 0], [3, 3], true), l("c", [3, 0], [57, 0]), arc("d", [57, 0], [60, 3], [57, 3], true), l("e", [60, 3], [60, 30]),
      l("f", [60, 30], [58, 30]), l("g", [58, 30], [58, 3]), arc("h", [58, 3], [57, 2], [57, 3], false), l("i", [57, 2], [3, 2]), arc("j", [3, 2], [2, 3], [3, 3], false), l("k", [2, 3], [2, 30]), l("m", [2, 30], [0, 30]),
    ] };
    await k.b.call("niulang.feature.add", { item: "sheet", itemTitle: "Sheet", feature: { feature: "pad", sketch, length: 60 } });
    await k.b.call("niulang.params.set", { item: "sheet", material: "aluminium" });
    await set("sheet", { hold: { faces: [await k.face("sheet-body", [30, 0, 30])] }, load: { faces: [await k.face("sheet-body", [60, 16.5, 30])], force: [-20, 0, 0] } });
    const { passes, verdict, notes } = (await k.run("sheet")).result!;
    expect(passes.length, notes.join("\n")).toBeGreaterThanOrEqual(2); // one only when the finer mesh had no memory or time: its note says which
    expect(passes[1]!.points).toBeLessThanOrEqual(AUTO_POINTS);
    expect(passes[1]!.points).toBeGreaterThan(1.9 * passes[0]!.points);
    expect(verdict.settled).toBe(true);
    expect(verdict.safety).toBeGreaterThan(1);
    expect(notes.join()).not.toMatch(/Only one mesh/);
  }, 600_000);

  it("a finer mesh that doesn't fit, or is stopped: the first one's answer stays, without a safety factor, and says so", async () => {
    const f = await block("half", 60, 60, 60);
    await k.b.call("niulang.params.set", { item: "half", material: "aluminium" });
    await set("half", { hold: { faces: [f.left] }, load: { faces: [f.right], force: [0, 0, -500] }, size: 6 });
    process.env.NIULANG_STRENGTH_MEMORY = "1.2";
    try {
      const v = await k.run("half");
      expect(v.result!.passes).toHaveLength(1);
      expect(v.result!.verdict.safety).toBeUndefined();
      expect(v.text).toMatch(/Largest stress: [\d.]+ MPa/);
      expect(v.text).toMatch(/Largest movement: [\d.]+ mm/);
      expect(v.text).toMatch(/No safety factor: the stress wasn't checked on a finer mesh/);
      expect(v.text).toMatch(/Only one mesh was solved\. The finer one wasn't: it has [\d,]+ points and would take about [\d.]+ GB of memory, and it may take 1\.2 GB now\. So the stress and the movement above weren't checked/);
    } finally {
      delete process.env.NIULANG_STRENGTH_MEMORY;
    }
    // Stopped while the finer one is solved, long before it takes this much: enough here whatever else the computer does.
    const stopAtFiner = async () => {
      let v = await k.b.call("niulang.strength.run", { item: "half" });
      while (v.job && !/Solving the finer/.test(v.job.text)) { await new Promise((ok) => setTimeout(ok, 50)); v = await get("half"); }
      expect(v.job?.state).toBe("running");
      expect((await k.b.call("niulang.strength.stop", {})).stopped).toBe(true);
      return get("half");
    };
    await set("half", { size: 5 });
    process.env.NIULANG_STRENGTH_MEMORY = "4";
    const a = await stopAtFiner().finally(() => { delete process.env.NIULANG_STRENGTH_MEMORY; });
    expect(a.job).toBeUndefined();
    expect(a.stale).toBeUndefined();
    expect(a.result!.passes).toHaveLength(1);
    expect(a.text).toMatch(/The finer one wasn't: it was stopped\./);
    expect(a.result!.verdict.safety).toBeUndefined();
    // Stopped again: no worse than what is there, so that stays.
    process.env.NIULANG_STRENGTH_MEMORY = "4";
    const b = await stopAtFiner().finally(() => { delete process.env.NIULANG_STRENGTH_MEMORY; });
    expect(b.result!.at).toBe(a.result!.at);
    expect(b.text).toContain("The last run was stopped.");
    expect(readdirSync(k.cache).filter((x) => x.startsWith("run-") || x === "running.lock")).toEqual([]);
  }, 300_000);

  it("a part free to move is refused, saying which way", async () => {
    const f = await block("loose");
    await set("loose", { hold: { faces: [f.bottom], how: "slide" }, load: { faces: [f.top], pressure: 1 } });
    await expect(k.run("loose")).rejects.toThrow(/free to move: .*(X|Y)/);
  }, 90_000);

  it("a mesh size far too small is refused before anything runs; one too many points while it is read", async () => {
    const f = await block("tiny");
    await set("tiny", { hold: { faces: [f.left] }, load: { faces: [f.right], force: [5, 0, 0] }, size: 0.05 });
    const t = Date.now();
    await expect(k.run("tiny")).rejects.toThrow(new RegExp(`the most taken is ${MAX_POINTS.toLocaleString("en")}`));
    expect(Date.now() - t).toBeLessThan(5000);
  }, 60_000);

  it("a solution that doesn't fit in its memory says so, and what to do", async () => {
    const f = await block("lump", 60, 60, 60);
    await set("lump", { hold: { faces: [f.left] }, load: { faces: [f.right], force: [0, 0, -5] }, size: 5 });
    process.env.NIULANG_STRENGTH_MEMORY = "0.5"; // it takes some 0.8 GB
    try {
      await expect(k.run("lump")).rejects.toThrow(/takes more memory than it may: take a larger mesh size/);
    } finally {
      delete process.env.NIULANG_STRENGTH_MEMORY;
    }
  }, 120_000);

  it("Stop ends the programs too, a second run is refused meanwhile, and nothing is left behind", async () => {
    const f = await block("slow", 200, 100, 50);
    const other = await block("other");
    await set("slow", { hold: { faces: [f.left] }, load: { faces: [f.right], force: [0, 0, -5] }, size: 4 });
    await set("other", { hold: { faces: [other.left] }, load: { faces: [other.right], force: [5, 0, 0] } });
    await k.b.call("niulang.strength.run", { item: "slow" });
    await expect(k.b.call("niulang.strength.run", { item: "other" })).rejects.toThrow(/already running \(slow, by Ben/);
    // By this run's own folder, so another session's gmsh isn't counted: named on its command line (FreeCAD's Flatpak), or where it runs (a program of the system's own).
    const ours = () => readdirSync("/proc").filter((pid) => {
      if (!/^\d+$/.test(pid) || pid === String(process.pid)) return false;
      try { if (readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(k.cache)) return true; } catch { return false; }
      try { return readlinkSync(`/proc/${pid}/cwd`).startsWith(k.cache); } catch { return false; }
    });
    for (let i = 0; i < 100 && !ours().length; i++) await new Promise((ok) => setTimeout(ok, 50));
    expect(ours().length).toBeGreaterThan(0);
    expect((await k.b.call("niulang.strength.stop", {})).stopped).toBe(true);
    await new Promise((ok) => setTimeout(ok, 300));
    expect(ours()).toEqual([]);
    expect(readdirSync(k.cache).filter((x) => x.startsWith("run-") || x === "running.lock")).toEqual([]);
    expect((await get("slow")).text).toContain("The last run was stopped.");
    expect((await k.b.call("niulang.strength.stop", {})).stopped).toBe(false);
  }, 120_000);

  it("the answer goes out of date with the part, the load and the material; faces are found again, or said to be lost", async () => {
    const f = await block("edited");
    await set("edited", { hold: { faces: [f.left] }, load: { faces: [f.right], force: [500, 0, 0] }, size: 6 });
    const a = await k.run("edited");
    expect(a.stale).toBeUndefined();
    const right = a.setup.loads[0]!.refs;
    // Material, and back.
    await k.b.call("niulang.params.set", { item: "edited", material: "aluminium" });
    expect((await get("edited")).stale).toMatch(/material/);
    await k.b.call("niulang.params.set", { item: "edited", material: "steel" });
    expect((await get("edited")).stale).toBeUndefined();
    // Longer: the pushed face has moved, and is the same one.
    const pad = (await k.b.call("niulang.body.get", { body: "edited-body" })).features[0]!.feature;
    await k.b.call("niulang.feature.edit", { body: "edited-body", feature: pad.id, set: { sketch: outline("edited", box(80, 20)) } } as never);
    const b = await get("edited");
    expect(b.stale).toMatch(/the part has changed/);
    expect(b.text).toContain("OUT OF DATE: the part has changed");
    expect(b.setup.loads[0]!.refs).toEqual(right);
    expect(b.words["load-1"]!.lost).toBeUndefined();
    const c = await k.run("edited");
    expect(c.stale).toBeUndefined();
    // FL/AE: twice as long, twice as far; on the same 200 mm² its own ends' effect is small.
    const [m1, m2] = [a, c].map((x) => x.result!.passes.at(-1)!.move.most) as [number, number];
    expect(m2 / m1).toBeGreaterThan(1.9);
    expect(m2 / m1).toBeLessThan(2.1);
    expect(c.result!.passes.at(-1)!.move.at[0]).toBeCloseTo(80, 3);
  }, 180_000);

  it("an agent sets one up and reads it, with its own tools", async () => {
    const f = await block("agents");
    const c = await k.as(agent);
    try {
      const tool = (name: string, a: Record<string, unknown>) => STRENGTH_TOOLS.find((t) => t.name === name)!.run(a as never, ((m: string, p: object) => c.call(`niulang.${m}` as never, p as never)) as never) as Promise<string>;
      expect(await tool("niulang_strength", { item: "agents" })).toMatch(/Can't run yet: nothing holds it/);
      await tool("niulang_strength_setup", { item: "agents", hold: { faces: [f.left] }, load: { faces: [f.right], force: [1000, 0, 0] }, size: 6 });
      const said = await tool("niulang_strength_run", { item: "agents" });
      expect(said).toMatch(/Largest stress.*MPa \(von Mises\) at \(/);
      expect((await near(k, "agents", [20, 0, 5])).stress).toBeCloseTo(5, 1); // F/A
      expect(said).toMatch(/Largest movement: 0\.00\d+ mm at \(40,/);
      expect(said).toMatch(/No safety factor: the material has no yield strength with a source/);
      expect(said).toContain("An estimate, not a proof the part is safe.");
      expect(JSON.stringify((await get("agents")).setup.provenance)).toContain("claude-opus-5-6");
      expect(existsSync(fileOf(k.dir)!)).toBe(true);
    } finally {
      c.close();
    }
  }, 120_000);
});
