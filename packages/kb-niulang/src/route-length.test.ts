/**
 * The length proposal, Keep / Drop and the drive sweep through Zhinü's session (Qixi Q0025, batch 33 n2): two plates
 * on a pin (a hinge), a lead from one plate's side to the other's over a waypoint, the lead's cable cell placed as W1
 * on a system sheet with a Cable_Length too short. An agent in Auto writes the proposed length at once (unverified,
 * waiting); Ben approves or undoes it; in Manual mode it waits; the drive sweep turns Plate B and reads the slack, the
 * bends and the clashes. The agent tools say the same.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, blockFields, connectSession, designFilePlace, type LibSymbol, type Methods, type Project, saveProject, type SymbolInstance } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { clearDesignCache, loadDesignAt } from "@zhinu/kb-zhinu";
import { serve } from "@zhinu/server";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
const agent2: Actor = { kind: "agent", id: "chat-2", model: "qwen3-coder", provider: "ollama (local)", onBehalfOf: "Ben" };
const tech: Actor = { kind: "human", id: "Tech", role: "technician" };
type S = Methods & NiulangSessionMethods;
const join_ = (url: string, a: Actor) => connectSession<S>(url, a, WebSocket as never);
const { id: _id, ...plate } = rectangleSketch({ id: "x", width: 40, height: 20, holes: [{ center: [5, 10], diameter: 4 }] });
const SYS = "projects/hinge/hinge-system/views/schematic";

/** A system sheet with one part: the cable cell placed as W1, its Cable_Length as given. */
function systemProject(length: string): Project {
  const lib = { libId: "Zhinu:Cable", fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: [] } as unknown as LibSymbol;
  const w1 = { uuid: "u-w1", libId: lib.libId, at: { x: 0, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: "W1", Value: "Lead", Zhinu_Item: "projects/hinge/hinge-lead/views/schematic", Cable_Length: length }, fieldStyles: {}, inBom: true, onBoard: false, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: "W1", unit: 1 }] } as unknown as SymbolInstance;
  return {
    schemaVersion: 27, name: "Hinge system", rootFile: "s.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "s.kicad_sch": { file: "s.kicad_sch", uuid: "root", libSymbols: { [lib.libId]: lib }, symbols: [w1], labels: [], wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project;
}

function writeCell(kb: string, dir: string, id: string, title: string, project?: Project) {
  mkdirSync(join(kb, dir), { recursive: true });
  writeFileSync(join(kb, dir, "README.md"), `---\nid: ${id}\nkind: cell\nschemaVersion: 3\ntitle: ${title}\n---\n\n# ${title}\n`);
  if (project) for (const [key, text] of Object.entries(saveProject(project))) {
    const abs = join(kb, dir, designFilePlace(key));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
}

const cableLength = (kb: string) => {
  clearDesignCache();
  const p = loadDesignAt(kb, SYS)!;
  return blockFields(p).get("u-w1")?.Cable_Length;
};

describe("the length proposal and the drive sweep, through the session (Q0025, batch 33 n2)", () => {
  let dir: string, url: string, http: Server;
  const edits = process.env.ZHINU_AGENT_EDITS;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    delete process.env.ZHINU_AGENT_EDITS; // Auto (D0380)
    dir = mkdtempSync(join(tmpdir(), "niulang-route-len-"));
    for (const [p, t] of Object.entries(newKbFiles("Cable test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    const b = await join_(url, ben);
    await b.call("niulang.pad", { item: "plate-a", itemTitle: "Plate A", sketch: plate, length: 2 });
    await b.call("niulang.pad", { item: "plate-b", itemTitle: "Plate B", sketch: plate, length: 2 });
    await b.call("niulang.assembly.create", { title: "Hinge", parts: [{ item: "plate-a" }, { item: "plate-b" }] });
    const end = (instance: string, ref: string) => ({ instance, ref });
    await b.call("niulang.mate.add", { assembly: "hinge", mate: { mate: "concentric", title: "Pin", a: end("plate-b", "Pad 1 side hole1"), b: end("plate-a", "Pad 1 side hole1") } });
    await b.call("niulang.mate.add", { assembly: "hinge", mate: { mate: "coincident", title: "B on A", a: end("plate-b", "Pad 1 start face"), b: end("plate-a", "Pad 1 end face") } });
    writeCell(dir, "projects/hinge/hinge-lead", "hinge-lead", "Hinge lead");
    writeCell(dir, "projects/hinge/hinge-system", "hinge-system", "Hinge system", systemProject("50 mm"));
    b.close();
  }, 120_000);
  afterEach(() => {
    if (edits === undefined) delete process.env.ZHINU_AGENT_EDITS;
    else process.env.ZHINU_AGENT_EDITS = edits;
  });
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  const lead = (id?: string) => ({
    ...(id ? { id } : {}), title: "Hinge lead", cable: "hinge-lead", ref: "W1",
    ends: [{ id: "J1", at: { instance: "plate-a", ref: "Pad 1 side right" } }, { id: "J2", at: { instance: "plate-b", ref: "Pad 1 side right" } }],
    points: [{ id: "p1", at: [45, 40, 30] as [number, number, number] }],
    branches: [{ id: "b1", path: ["J1", "p1", "J2"] }],
    bendRadius: 5, slack: { mm: 20 }, profile: { conductors: 2, gauge: "26 AWG" },
  });

  it("an agent routes the lead (Auto: kept at once); in Manual mode its next route waits, and only a person decides", async () => {
    const a = await join_(url, agent);
    const r = await a.call("niulang.route.set", { assembly: "hinge", route: lead() });
    expect(r.route.state).toBe("kept");
    expect(r.geometry.length.length).toBeGreaterThan(20);
    process.env.ZHINU_AGENT_EDITS = "propose";
    const p = await a.call("niulang.route.set", { assembly: "hinge", route: { ...lead(), ref: "W9", title: "Spare lead" } });
    expect(p.route.state).toBe("proposed");
    expect(p.text).toMatch(/as a proposal \(Manual mode/);
    await expect(a.call("niulang.route.set", { assembly: "hinge", route: lead(r.route.id) })).rejects.toThrow(/is kept \(Manual mode\)/);
    await expect(a.call("niulang.route.decide", { assembly: "hinge", route: "W9", keep: true })).rejects.toThrow(/Only a person/);
    const b = await join_(url, ben);
    expect((await b.call("niulang.route.decide", { assembly: "hinge", route: "W9", keep: false })).text).toMatch(/Dropped Spare lead/);
    expect((await b.call("niulang.route.get", { assembly: "hinge" })).routes.map((x) => x.route.ref)).toEqual(["W1"]);
    a.close();
    b.close();
  }, 60_000);

  it("Auto: the agent's length proposal is written into W1's Cable_Length at once, unverified, waiting; Ben approves it", async () => {
    const a = await join_(url, agent);
    const r = await a.call("niulang.route.length", { assembly: "hinge", route: "W1" });
    expect(r.proposal).toMatchObject({ level: "warn", differs: true, currentText: "50 mm" });
    expect(r.proposal.proposed! % 10).toBe(0);
    expect(r.proposal.proposed!).toBeGreaterThanOrEqual(r.proposal.needed);
    expect(r.record).toMatchObject({ state: "applied", by: "claude-opus-5-5", was: "50 mm", ref: "W1", system: "projects/hinge/hinge-system" });
    expect(r.text).toMatch(/is .* mm too short\. Proposed: \d+ mm.*Applied: W1's Cable_Length in Hinge system is now \d+ mm, yours and unverified/);
    expect(cableLength(dir)).toBe(r.record!.value);
    // Who wrote it: the history of the system cell says the agent did, and why.
    const hdir = join(dir, "projects/hinge/hinge-system/views/schematic/history");
    const hist = readdirSync(hdir).map((f) => readFileSync(join(hdir, f), "utf8")).join("");
    expect(hist).toMatch(/claude-opus-5-5/);
    expect(hist).toMatch(/Cable_Length 50 mm →/);
    await expect(a.call("niulang.route.lengthDecide", { assembly: "hinge", route: "W1", keep: true })).rejects.toThrow(/Only a person/);
    // Long enough now: nothing more to propose.
    expect((await a.call("niulang.route.length", { assembly: "hinge", route: "W1" })).proposal.differs).toBe(false);
    const b = await join_(url, ben);
    const d = await b.call("niulang.route.lengthDecide", { assembly: "hinge", route: "W1", keep: true });
    expect(d.record).toMatchObject({ state: "kept", decidedBy: "Ben" });
    expect(d.text).toMatch(/Approved claude-opus-5-5's \d+ mm/);
    a.close();
    b.close();
  }, 60_000);

  it("Drop after an agent applied it puts the old length back; Manual mode waits and Ben's Keep writes it; a dropped number isn't proposed again", async () => {
    // Too short again.
    const b = await join_(url, ben);
    const a = await join_(url, agent);
    writeCell(dir, "projects/hinge/hinge-system", "hinge-system", "Hinge system", systemProject("40 mm"));
    const r = await a.call("niulang.route.length", { assembly: "hinge", route: "W1" });
    expect(r.record?.state).toBe("applied");
    expect((await b.call("niulang.route.lengthDecide", { assembly: "hinge", route: "W1", keep: false })).text).toMatch(/Dropped: W1's Cable_Length is back to 40 mm/);
    expect(cableLength(dir)).toBe("40 mm");
    expect((await a.call("niulang.route.length", { assembly: "hinge", route: "W1" })).text).toMatch(/Ben dropped this length on .*, so it isn't proposed again/);
    // Manual mode: a new number (the slack grew) waits as a proposal; Ben keeps it, which writes it.
    await b.call("niulang.route.set", { assembly: "hinge", route: { ...lead("asm-hinge.route-w1"), slack: { mm: 60 } } });
    process.env.ZHINU_AGENT_EDITS = "propose";
    const w = await a.call("niulang.route.length", { assembly: "hinge", route: "W1" });
    expect(w.record?.state).toBe("proposed");
    expect(w.text).toMatch(/Proposed \(Manual mode\)/);
    expect(cableLength(dir)).toBe("40 mm");
    const k = await b.call("niulang.route.lengthDecide", { assembly: "hinge", route: "W1", keep: true });
    expect(k.text).toMatch(/Kept: W1's Cable_Length is now \d+ mm/);
    expect(cableLength(dir)).toBe(w.record!.value);
    a.close();
    b.close();
  }, 60_000);

  it("the drive sweep: Plate B turns on the pin, the lead re-fits; slack, bends and clashes over the travel; the tool says it", async () => {
    const b = await join_(url, ben);
    const r = await b.call("niulang.route.drive", { assembly: "hinge", route: "W1", instance: "Plate B", from: 0, to: 90, count: 7 });
    expect(r.steps).toHaveLength(7);
    expect(r.cutFrom).toMatch(/W1's Cable_Length in Hinge system/);
    // The lead's run changes as Plate B turns: the tightest slack is somewhere on the travel, and it is the smallest.
    const slacks = r.steps.map((s) => s.slack);
    expect(new Set(slacks.map((x) => x.toFixed(3))).size).toBeGreaterThan(1);
    expect(r.tightest.slack).toBeCloseTo(Math.min(...slacks), 9);
    expect(r.smallestBend.radius).toBeLessThanOrEqual(5 + 1e-9);
    expect(r.clashChecked).toBe(true);
    expect(r.text).toMatch(/^W1 \(Hinge lead\) over Plate B: turn about .* \(0\.0° → 90\.0°, 7 steps\), cut to \d+\.\d mm \(W1's Cable_Length in Hinge system\)\. (Tightest slack|Too short)/);
    const call = ((m: string, p: unknown) => b.call(`niulang.${m}` as never, p as never)) as Parameters<(typeof NIULANG_TOOLS)[number]["run"]>[1];
    const tool = (n: string) => NIULANG_TOOLS.find((t) => t.name === n)!;
    expect(await tool("niulang_route_drive").run({ assembly: "hinge", route: "W1", instance: "Plate B", from: 0, to: 90, count: 4, clash: false }, call)).toMatch(/Clashes weren't checked/);
    expect(await tool("niulang_routes").run({ assembly: "hinge" }, call)).toMatch(/^W1 \(Hinge lead\): \d+\.\d mm long/);
    expect(await tool("niulang_route_move_point").run({ assembly: "hinge", route: "W1", point: "p1", at: [45, 60, 30] }, call)).toMatch(/^Updated Hinge lead\./);
    expect(await tool("niulang_route_length").run({ assembly: "hinge", route: "W1", apply: false }, call)).toMatch(/W1's route needs/);
    b.close();
  }, 120_000);

  // ── Batch 33 review fixes (chain N) ─────────────────────────────────────────────────────────────────────

  it("review fix 1 and 2: a route id that walks out of the folder is refused; the sweep needs edit_design and lands in derived/routes/", async () => {
    const b = await join_(url, ben);
    await expect(b.call("niulang.route.set", { assembly: "hinge", route: lead("asm-hinge.route-../../../../projects/hinge/plate-a/views/3d/body-1") })).rejects.toThrow(/only lower-case letters, digits and single hyphens/);
    await expect(b.call("niulang.route.set", { assembly: "hinge", route: lead("asm-hinge.route-a/b") })).rejects.toThrow(/only lower-case letters/);
    expect((await b.call("niulang.route.get", { assembly: "hinge" })).routes.map((x) => x.route.id)).toEqual(["asm-hinge.route-w1"]);
    // A technician (View and notes only, D0069) reads the route but can't sweep it: that runs the engine and writes.
    const t = await join_(url, tech);
    expect((await t.call("niulang.route.get", { assembly: "hinge", route: "W1" })).routes).toHaveLength(1);
    await expect(t.call("niulang.route.get", { assembly: "hinge", route: "W1", sweep: true })).rejects.toThrow(/Technicians can't edit the schematic \(niulang\.route\.get with sweep needs "edit_design"/);
    t.close();
    const s = (await b.call("niulang.route.get", { assembly: "hinge", route: "W1", sweep: true })).routes[0]!.sweep!;
    expect(s.step).toMatch(/^projects\/hinge\/[^/]+\/views\/assembly\/derived\/routes\/w1\.step$/);
    expect(readFileSync(join(dir, s.step), "utf8")).toMatch(/ISO-10303-21/);
    b.close();
  }, 120_000);

  it("review fix 3 and 8: a second Auto length over the agent's own applied one keeps what was there first; the headless save writes the BOM", async () => {
    const b = await join_(url, ben);
    const a = await join_(url, agent);
    delete process.env.ZHINU_AGENT_EDITS; // Auto
    writeCell(dir, "projects/hinge/hinge-system", "hinge-system", "Hinge system", systemProject("40 mm"));
    await b.call("niulang.route.set", { assembly: "hinge", route: { ...lead("asm-hinge.route-w1"), slack: { mm: 100 } } });
    const one = await a.call("niulang.route.length", { assembly: "hinge", route: "W1" });
    expect(one.record).toMatchObject({ state: "applied", was: "40 mm" });
    expect(cableLength(dir)).toBe(one.record!.value);
    // Saved like the session saves (fix 8): the bill of materials beside it.
    const sysCell = join(dir, "projects/hinge/hinge-system");
    const found = (d: string): boolean => readdirSync(d, { withFileTypes: true }).some((e) => (e.isDirectory() ? found(join(d, e.name)) : e.name === "bom.csv"));
    expect(found(sysCell)).toBe(true);
    await b.call("niulang.route.set", { assembly: "hinge", route: { ...lead("asm-hinge.route-w1"), slack: { mm: 200 } } });
    const two = await a.call("niulang.route.length", { assembly: "hinge", route: "W1" });
    expect(two.record).toMatchObject({ state: "applied", was: "40 mm" });
    expect(two.record!.value).not.toBe(one.record!.value);
    expect((await b.call("niulang.route.lengthDecide", { assembly: "hinge", route: "W1", keep: false })).text).toMatch(/back to 40 mm/);
    expect(cableLength(dir)).toBe("40 mm");
    a.close();
    b.close();
  }, 60_000);

  it("review fix 4: Drop on a stale card leaves a length someone typed since", async () => {
    const b = await join_(url, ben);
    const a = await join_(url, agent);
    await b.call("niulang.route.set", { assembly: "hinge", route: { ...lead("asm-hinge.route-w1"), slack: { mm: 300 } } });
    const r = await a.call("niulang.route.length", { assembly: "hinge", route: "W1" });
    expect(r.record).toMatchObject({ state: "applied", was: "40 mm" });
    // Someone types their own length after the agent's.
    writeCell(dir, "projects/hinge/hinge-system", "hinge-system", "Hinge system", systemProject("1234 mm"));
    expect(cableLength(dir)).toBe("1234 mm");
    const d = await b.call("niulang.route.lengthDecide", { assembly: "hinge", route: "W1", keep: false });
    expect(d.text).toMatch(/was changed since \(it is 1234 mm\), so it's left as it is/);
    expect(d.record.state).toBe("dropped");
    expect(cableLength(dir)).toBe("1234 mm");
    a.close();
    b.close();
  }, 60_000);

  it("review nit: in Manual mode an agent removes only its own proposal, not another agent's", async () => {
    process.env.ZHINU_AGENT_EDITS = "propose";
    const a = await join_(url, agent);
    const a2 = await join_(url, agent2);
    const p = await a.call("niulang.route.set", { assembly: "hinge", route: { ...lead(), ref: "W8", title: "Other lead" } });
    expect(p.route.state).toBe("proposed");
    await expect(a2.call("niulang.route.remove", { assembly: "hinge", route: "W8" })).rejects.toThrow(/is claude-opus-5-5's proposal \(Manual mode\)/);
    expect((await a.call("niulang.route.remove", { assembly: "hinge", route: "W8" })).removed).toBe(p.route.id);
    a.close();
    a2.close();
  }, 60_000);
});
