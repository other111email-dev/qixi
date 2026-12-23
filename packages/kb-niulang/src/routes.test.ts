/**
 * Cable routes through the command API (Qixi Q0025, batch 33 n1) on the ecc83 demo: a two-wire cable cell (a Zhinü
 * schematic: J1 and J2 wired pin to pin), routed in the board-in-enclosure assembly from the board's hole P5 to the
 * enclosure's Standoff 1 over a waypoint; the assembly view upgraded to format v4 (backed up once); the conductors
 * read from the cable's schematic; length, findings, remove, undo. The sweep is the engine's (route-sweep.test.ts).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type LibSymbol, type Project, type SymbolInstance, designFilePlace, saveProject } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFixture, ECC83_PCB } from "./fixture.ts";
import { type Handlers, makeHandlers } from "./handlers.ts";
import { main } from "./cli.ts";
import { ROUTE_LIMITS, Route } from "@niulang/core";
import { assemblyBackupPath, type CablePart, cablePartFor, cableSpecOf, routeIdFor, sweepStepPath, upgradeAssemblyFile } from "./routes.ts";

const ASM = "ecc83-in-enclosure";
const asmRel = `projects/ecc83-pp/${ASM}/views/assembly/assembly.jsonl`;
const CABLE_DIR = "projects/ecc83-pp/w-power-lead";

/** A cable cell: two 2-pin connectors, J1.n wired to J2.n by net labels (vin, gnd). */
function cableProject(): Project {
  const lib: LibSymbol = {
    libId: "Connector_Generic:Conn_01x02", fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
    pins: ["1", "2"].map((n, k) => ({ number: n, name: `Pin_${n}`, type: "passive", at: { x: 0, y: k * 10 }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })),
  } as LibSymbol;
  const symbols: SymbolInstance[] = [];
  const labels: Project["sheets"][string]["labels"] = [];
  ["J1", "J2"].forEach((ref, i) => {
    symbols.push({ uuid: `u-${ref}`, libId: lib.libId, at: { x: i * 20, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: "Conn" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] } as SymbolInstance);
    ["vin", "gnd"].forEach((net, k) => labels.push({ uuid: `l-${ref}-${k}`, kind: "local", text: net, at: { x: i * 20, y: -k * 10 }, angle: 0, size: 1.27 } as never));
  });
  return {
    schemaVersion: 30, name: "w-power-lead", rootFile: "w.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "w.kicad_sch": { file: "w.kicad_sch", uuid: "root", libSymbols: { [lib.libId]: lib }, symbols, labels, wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project;
}

function writeCable(kb: string, cellDir = CABLE_DIR, readme = true) {
  const dir = join(kb, cellDir);
  mkdirSync(dir, { recursive: true });
  if (readme) writeFileSync(join(dir, "README.md"), "---\nid: w-power-lead\nkind: cell\nschemaVersion: 3\ntitle: Power lead\n---\n\n# Power lead\n");
  for (const [key, text] of Object.entries(saveProject(cableProject()))) {
    const abs = join(dir, designFilePlace(key));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
}

describe.skipIf(!existsSync(ECC83_PCB))("cable routes on the ecc83 demo (Q0025)", () => {
  let dir: string, kb: string, h: Handlers;
  const features = process.env.NIULANG_FEATURES;
  beforeAll(async () => {
    process.env.NIULANG_FEATURES = "zhinu-link";
    dir = mkdtempSync(join(tmpdir(), "niulang-routes-"));
    kb = join(dir, "kb");
    await buildFixture(kb, { kicadCli: false });
    writeCable(kb);
    // The fixture's assembly view as a v2 file (as on a knowledge base from before this batch).
    const abs = join(kb, asmRel);
    writeFileSync(abs, readFileSync(abs, "utf8").replace(/"schemaVersion":[45]/, '"schemaVersion":2'));
    h = makeHandlers(kb);
  }, 60_000);
  afterAll(() => {
    if (features === undefined) delete process.env.NIULANG_FEATURES;
    else process.env.NIULANG_FEATURES = features;
    rmSync(dir, { recursive: true, force: true });
  });

  it("reads a cable cell's conductors from its schematic: each net, the connectors it reaches", () => {
    expect(cableSpecOf(kb, CABLE_DIR)?.conductors).toEqual([
      { name: "gnd", connectors: ["J1", "J2"] },
      { name: "vin", connectors: ["J1", "J2"] },
    ]);
    expect(cableSpecOf(kb, "projects/ecc83-pp/nothing-here")).toBeUndefined();
  });

  it("starts with no routes", async () => {
    expect((await h["route.get"]({ assembly: ASM })).text).toMatch(/has no cable routes/);
  });

  it("routes the cable board → enclosure: written to the assembly view, which goes to v5 with a backup first", async () => {
    const before = readFileSync(join(kb, asmRel), "utf8");
    const r = await h["route.set"]({
      assembly: ASM,
      by: "Ben",
      route: {
        title: "Power lead", ref: "W1", cable: "w-power-lead",
        ends: [{ id: "J1", at: { instance: "board", ref: "hole:P5" } }, { id: "J2", at: { instance: "enclosure", ref: "Standoff 1" } }],
        points: [{ id: "over", at: [0, 0, 60] }],
        branches: [{ id: "lead", path: ["J1", "over", "J2"] }],
        bendRadius: 6,
        slack: { mm: 30 },
        profile: { gauge: "22 AWG" },
      },
    });
    expect(r.route.id).toBe("asm-ecc83-in-enclosure.route-w1");
    expect(r.text).toMatch(/^Added Power lead\. W1 \(Power lead\): \d+\.\d mm long \(.* route \+ 30\.0 mm slack\)/);
    expect(r.text).toMatch(/upgraded to assembly format v5; the old file is kept in _kb\/local\/backups\/assembly-v5\//);
    expect(r.cable?.conductors.map((c) => c.name)).toEqual(["gnd", "vin"]);
    expect(r.geometry.branches[0]!.conductors).toEqual(["gnd", "vin"]);
    const od = 0.127 * 92 ** (14 / 39) + 0.8;
    expect(r.geometry.branches[0]!.diameter).toBeCloseTo(2 * od, 6);
    expect(r.geometry.length.length).toBeCloseTo(r.geometry.length.longest + 30, 6);
    expect(r.geometry.findings.filter((f) => f.level === "warn")).toEqual([]);
    // On disk: a v5 header, a route line, the v2 file kept as it was.
    const text = readFileSync(join(kb, asmRel), "utf8");
    expect(JSON.parse(text.split("\n")[0]!)).toMatchObject({ kind: "assembly", schemaVersion: 5 });
    const line = text.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((l) => l.kind === "route");
    expect(line).toMatchObject({ id: "asm-ecc83-in-enclosure.route-w1", cable: "w-power-lead", ref: "W1", prov: { by: "Ben" } });
    expect(readFileSync(join(kb, assemblyBackupPath(asmRel)), "utf8")).toBe(before);
    // A second upgrade does nothing, and never overwrites the backup.
    expect(upgradeAssemblyFile(kb, asmRel)).toEqual({ changed: false, from: 5 });
    expect(readFileSync(join(kb, assemblyBackupPath(asmRel)), "utf8")).toBe(before);
  });

  it("route.get gives the length tools read, by ref or title; the rest of the assembly still reads", async () => {
    const g = await h["route.get"]({ assembly: ASM, route: "W1" });
    expect(g.routes).toHaveLength(1);
    const L = g.routes[0]!.geometry.length;
    expect(L.ends).toEqual([{ a: "J1", b: "J2", length: L.longest }]);
    expect(g.text).toBe(g.routes[0]!.geometry.text);
    expect((await h["route.get"]({ assembly: ASM, route: "Power lead" })).routes[0]!.route.id).toBe("asm-ecc83-in-enclosure.route-w1");
    const v = await h["assembly.get"]({ item: ASM });
    expect(v.instances.map((i) => i.id).sort()).toEqual(["board", "enclosure"]);
  });

  it("refuses what isn't a tree, and an end on an instance that isn't there, in words", async () => {
    await expect(h["route.set"]({ assembly: ASM, by: "Ben", route: { title: "Bad", cable: "w-power-lead", ends: [{ id: "J1" }, { id: "J2" }], branches: [{ id: "a", path: ["J1", "J2"] }, { id: "b", path: ["J2", "J1"] }] } })).rejects.toThrow(/takes one|loop/);
    await expect(h["route.set"]({ assembly: ASM, by: "Ben", route: { title: "Bad", cable: "w-power-lead", ends: [{ id: "J1", at: { instance: "lid", ref: "x" } }, { id: "J2" }], branches: [{ id: "a", path: ["J1", "J2"] }] } })).rejects.toThrow(/no instance "lid"/);
  });

  it("the CLI prints the routes (exit 0: no warnings) and upgrades old assembly views once", async () => {
    const logs: string[] = [];
    const log = console.log;
    console.log = (...a: unknown[]) => void logs.push(a.join(" "));
    try {
      expect(await main(["routes", kb, ASM])).toBe(0);
      expect(logs.join("\n")).toMatch(/^W1 \(Power lead\): \d+\.\d mm long/);
      // The bad enclosure's assembly view is still v2 (nothing wrote to it): upgraded, then left alone.
      const bad = `projects/ecc83-pp/ecc83-in-bad-enclosure/views/assembly/assembly.jsonl`;
      writeFileSync(join(kb, bad), readFileSync(join(kb, bad), "utf8").replace(/"schemaVersion":[45]/, '"schemaVersion":2'));
      expect(await main(["assembly", "upgrade", kb, "--dry-run"])).toBe(0);
      expect(logs.at(-1)).toMatch(/Would upgrade[\s\S]*ecc83-in-bad-enclosure/);
      expect(readFileSync(join(kb, bad), "utf8")).toMatch(/"schemaVersion":2/);
      expect(await main(["assembly", "upgrade", kb])).toBe(0);
      expect(logs.at(-1)).toMatch(/ecc83-in-bad-enclosure\/views\/assembly\/assembly\.jsonl \(was v2; old file in _kb\/local\/backups\/assembly-v5\//);
      expect(await main(["assembly", "upgrade", kb])).toBe(0);
      expect(logs.at(-1)).toBe("Every assembly view is at format v5 already.");
    } finally {
      console.log = log;
    }
  });

  it("review fix 7: route.set refuses more than a route takes, in words, and writes nothing", async () => {
    const before = readFileSync(join(kb, asmRel), "utf8");
    const points = Array.from({ length: ROUTE_LIMITS.points + 1 }, (_, i) => ({ id: `p${i}`, at: [0, 0, i] as [number, number, number] }));
    await expect(h["route.set"]({ assembly: ASM, by: "Ben", route: { title: "Huge", ends: [{ id: "J1" }, { id: "J2" }], points, branches: [{ id: "a", path: ["J1", ...points.slice(0, 10).map((p) => p.id), "J2"] }] } })).rejects.toThrow(/Huge: 501 points, more than a route takes \(500\); split the harness into routes/);
    expect(readFileSync(join(kb, asmRel), "utf8")).toBe(before);
  });

  it("review fix 1: an id that walks out of the assembly's folder is refused by route.set", async () => {
    await expect(h["route.set"]({ assembly: ASM, by: "Ben", route: { id: "asm-ecc83-in-enclosure.route-../../../ecc83-pp/x", title: "Bad", ends: [{ id: "J1" }, { id: "J2" }], branches: [{ id: "a", path: ["J1", "J2"] }] } })).rejects.toThrow(/only lower-case letters/);
  });

  it("removes a route, and undo brings it back", async () => {
    const r = await h["route.remove"]({ assembly: ASM, route: "W1", by: "Ben" });
    expect(r.removed).toBe("asm-ecc83-in-enclosure.route-w1");
    expect((await h["route.get"]({ assembly: ASM })).routes).toEqual([]);
    await h.undo({ by: "Ben" });
    expect((await h["route.get"]({ assembly: ASM })).routes.map((x) => x.route.ref)).toEqual(["W1"]);
  });

  it("trial fix: a Zhinü cable cell without a README of its own (as cell.create makes it, the Y harness's W1) is found by its folder or path, and its conductors read", async () => {
    // cell.create writes the project's README and the cell's views/, nothing at the cell's own folder (batch 33 trial finding 2).
    const bare = "projects/y-harness-demo/y-demo-harness";
    writeCable(kb, bare, false);
    expect(existsSync(join(kb, bare, "README.md"))).toBe(false);
    const route = (cable: string, ref: string) => ({
      title: `Harness ${ref}`, ref, cable,
      ends: [{ id: "J1", at: { instance: "board", ref: "hole:P5" } }, { id: "J2", at: { instance: "enclosure", ref: "Standoff 1" } }],
      branches: [{ id: "lead", path: ["J1", "J2"] }],
    });
    for (const [cable, ref] of [["y-demo-harness", "W8"], [bare, "W9"]] as const) {
      const r = await h["route.set"]({ assembly: ASM, by: "Ben", route: route(cable, ref) });
      expect(r.text).not.toMatch(/no cell/);
      expect(r.cable?.conductors.map((c) => c.name)).toEqual(["gnd", "vin"]);
      expect(r.geometry.branches[0]!.conductors).toEqual(["gnd", "vin"]);
      // route.length finds the cell too (it isn't placed on a system sheet here, so it says that instead of "no cell").
      await expect(h["route.length"]({ assembly: ASM, route: ref, by: "Ben" })).resolves.toMatchObject({ text: expect.stringMatching(/isn't placed as a part on any system sheet/) });
      await h["route.remove"]({ assembly: ASM, route: ref, by: "Ben" });
    }
    // A cable that is no cell anywhere still says so.
    const none = await h["route.set"]({ assembly: ASM, by: "Ben", route: route("no-such-lead", "W7") });
    expect(none.cable).toBeUndefined();
    expect(JSON.stringify(none.geometry.findings)).toMatch(/there.s no cell \\"no-such-lead\\" in the knowledge base/);
    await h["route.remove"]({ assembly: ASM, route: "W7", by: "Ben" });
  });

  it("batch 34 e2 (k5): route.cables lists cable cells by their kind, with or without a README; boards, parts and assemblies are not cables", async () => {
    const bare = "projects/y-harness-demo/y-demo-harness";
    writeCable(kb, bare, false); // as cell.create lays it out: views/ only
    expect(existsSync(join(kb, bare, "README.md"))).toBe(false);
    const r = await h["route.cables"]({});
    const dirs = r.cables.map((c) => c.dir);
    expect(dirs).toContain(bare);
    expect(dirs).toContain(CABLE_DIR);
    // The ids are what a route's `cable` takes: the README's id, else the folder (cableCellOf finds both).
    expect(r.cables.find((c) => c.dir === CABLE_DIR)?.id).toBe("w-power-lead");
    expect(r.cables.find((c) => c.dir === bare)?.id).toBe("y-demo-harness");
    // The ecc83 board (a schematic with tubes and resistors), the enclosure and the assembly aren't offered.
    const items = await h["items.list"]({});
    // (The README'd cable cell is "board" to Niulang's items, its kind from its views: its schematic says cable.)
    const others = items.filter((x) => x.dir !== CABLE_DIR && x.dir !== bare);
    expect(others.length).toBeGreaterThan(2);
    for (const i of others) expect(dirs).not.toContain(i.dir);
    expect(r.cables).toHaveLength(2);
    expect(r.text).toMatch(/Cable cells: .*y-demo-harness/);
    // A cable picked from the list routes with its conductors read.
    const set = await h["route.set"]({ assembly: ASM, by: "Ben", route: { title: "Y harness", ref: "W6", cable: r.cables.find((c) => c.dir === bare)!.id, ends: [{ id: "J1", at: { instance: "board", ref: "hole:P5" } }, { id: "J2", at: { instance: "enclosure", ref: "Standoff 1" } }], branches: [{ id: "lead", path: ["J1", "J2"] }] } });
    expect(set.cable?.conductors.map((c) => c.name)).toEqual(["gnd", "vin"]);
    await h["route.remove"]({ assembly: ASM, route: "W6", by: "Ben" });
  });

  it("batch 35 r1 (B #5, B #6): a bench with a cable's schematic isn't a cable; a schematic far bigger than a cable's isn't parsed", async () => {
    const bench = "projects/y-harness-demo/y-demo-harness-tb-continuity";
    const big = "projects/y-harness-demo/big-board";
    try {
      writeCable(kb, bench, false);
      writeFileSync(join(kb, bench, "README.md"), "---\nid: y-demo-harness-tb-continuity\nkind: cell\ntitle: continuity bench\ntestbench_for: y-demo-harness\n---\n# bench\n");
      writeCable(kb, big, false);
      // Its own schematic files made far bigger than a cable's (padding in a file of the schematic view): not parsed, not a cable.
      writeFileSync(join(kb, big, "views/schematic/padding.json"), JSON.stringify({ pad: "x".repeat(600 * 1024) }));
      // History doesn't count: a cable with a long history is still a cable.
      mkdirSync(join(kb, "projects/y-harness-demo/y-demo-harness/views/schematic/history"), { recursive: true });
      writeFileSync(join(kb, "projects/y-harness-demo/y-demo-harness/views/schematic/history/long.jsonl"), "x".repeat(600 * 1024));
      const dirs = (await h["route.cables"]({})).cables.map((c) => c.dir);
      expect(dirs).not.toContain(bench);
      expect(dirs).not.toContain(big);
      expect(dirs).toContain("projects/y-harness-demo/y-demo-harness");
    } finally {
      rmSync(join(kb, bench), { recursive: true, force: true });
      rmSync(join(kb, big), { recursive: true, force: true });
      rmSync(join(kb, "projects/y-harness-demo/y-demo-harness/views/schematic/history/long.jsonl"), { force: true });
    }
  });

  it("batch 34 e2 (k5): with zhinu-link off, Zhinü schematics aren't read, so a cable is listed only by Niulang's kind", async () => {
    process.env.NIULANG_FEATURES = "core";
    try {
      const r = await makeHandlers(kb)["route.cables"]({});
      expect(r.cables.map((c) => c.dir)).not.toContain("projects/y-harness-demo/y-demo-harness");
      expect(r.text).toMatch(/zhinu-link is off/);
    } finally {
      process.env.NIULANG_FEATURES = "zhinu-link";
    }
  });
});

// ── Batch 33 review fixes (chain N) ───────────────────────────────────────────────────────────────────────

describe("route ids, the sweep's path, size limits and which cable part (batch 33 review fixes 1, 5, 7)", () => {
  it("fix 1: an id of the assembly is kept only when its suffix is a slug; the rest are slugged; `..` and `/` are refused", () => {
    expect(routeIdFor("asm-x", { id: "asm-x.route-w1", title: "Lead" })).toBe("asm-x.route-w1");
    expect(routeIdFor("asm-x", { title: "Power Lead" })).toBe("asm-x.route-power-lead");
    expect(routeIdFor("asm-x", { id: "Some Lead", title: "x" })).toBe("asm-x.route-some-lead");
    expect(() => routeIdFor("asm-x", { id: "asm-x.route-../../../../projects/p/bracket/views/3d/body-1", title: "x" })).toThrow(/only lower-case letters/);
    expect(() => routeIdFor("asm-x", { id: "asm-x.route-a/b", title: "x" })).toThrow(/only lower-case letters/);
    expect(() => routeIdFor("asm-x", { id: "asm-x.route-", title: "x" })).toThrow(/only lower-case letters/);
  });

  it("fix 1: the sweep's STEP goes to derived/routes/<suffix>.step, never outside it", () => {
    expect(sweepStepPath("projects/p/box", "asm-box.route-w1")).toBe("projects/p/box/views/assembly/derived/routes/w1.step");
    expect(() => sweepStepPath("projects/p/box", "asm-box.route-../../../../projects/p/bracket/views/3d/body-1")).toThrow(/isn't a plain slug/);
    expect(() => sweepStepPath("projects/p/box", "asm-box.route-..")).toThrow(/isn't a plain slug/);
  });

  it("fix 7: a route with more than the limits doesn't read", () => {
    const base = { id: "a.route-w1", kind: "route", title: "W1", ends: [{ id: "J1" }, { id: "J2" }], branches: [{ id: "b", path: ["J1", "J2"] }] };
    expect(Route.safeParse(base).success).toBe(true);
    expect(Route.safeParse({ ...base, points: Array.from({ length: ROUTE_LIMITS.points + 1 }, (_, i) => ({ id: `p${i}`, at: [0, 0, i] })) }).success).toBe(false);
    expect(Route.safeParse({ ...base, branches: Array.from({ length: ROUTE_LIMITS.branches + 1 }, (_, i) => ({ id: `b${i}`, path: ["J1", "J2"] })) }).success).toBe(false);
    expect(Route.safeParse({ ...base, ends: Array.from({ length: ROUTE_LIMITS.ends + 1 }, (_, i) => ({ id: `J${i}` })) }).success).toBe(false);
    expect(Route.safeParse({ ...base, branches: [{ id: "b", path: Array.from({ length: ROUTE_LIMITS.path + 1 }, (_, i) => `p${i}`) }] }).success).toBe(false);
  });

  it("fix 5: one rule for which cable part: the ref's, else the only one; several is said, never guessed", () => {
    const p = (ref: string, system: string): CablePart => ({ system, systemTitle: system, designDir: `${system}/views/schematic`, ref, uuid: `${system}-${ref}`, fields: {} });
    expect(cablePartFor([p("W1", "s1")], "W2")).toEqual({});
    expect(cablePartFor([p("W1", "s1")], undefined).part?.ref).toBe("W1");
    expect(cablePartFor([p("W1", "s1"), p("W2", "s1")], "W2").part?.ref).toBe("W2");
    expect(cablePartFor([p("W1", "s1"), p("W1", "s2")], "W1").ambiguous?.map((x) => x.system)).toEqual(["s1", "s2"]);
    expect(cablePartFor([p("W1", "s1"), p("W2", "s2")], undefined).ambiguous).toHaveLength(2);
  });
});
