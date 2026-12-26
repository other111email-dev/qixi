import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { knowledgeTextAt } from "@zhinu/kb-host";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession, type Events, newSimText, type SessionClient, simPaths } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { itemDir, placeOf, readSourceInfo } from "./workspace.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")); // never save into the real workspace from tests
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-")); // nor into the real preferences

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "test-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
/** Wait until `ok()` (autosave runs 1.5 s after an edit, later on a busy machine); the test's timeout ends a wait that never comes true. */
const until = async (ok: () => boolean) => {
  while (!ok()) await new Promise((r) => setTimeout(r, 50));
};
const next = <E extends keyof Events>(c: SessionClient, e: E) => new Promise<Events[E]>((r) => { const off = c.on(e, (d) => { off(); r(d); }); });

describe("live session", () => {
  it("shares one design between a person and an agent, with provenance", async () => {
    const human = await connect(ben);
    const bot = await connect(agent);
    expect((await human.call("cells.list", {})).map((d) => d.id)).toContain("fixture/rc_filter");
    await human.call("cell.open", { id: "fixture/rc_filter" });
    const state = await bot.call("state.get", {});
    expect(state?.designId).toBe("fixture/rc_filter");

    // The agent draws a highlight on R1; the person's client receives it.
    const { anchors } = await bot.call("query.resolve", { target: "R1" });
    const seen = next(human, "txn");
    const r = await bot.call("dispatch", { commands: { type: "overlay.add", args: { kind: "highlight", anchor: anchors[0]!, text: "input resistor" } }, why: "explaining the filter" });
    const txn = await seen;
    expect(txn.actor).toEqual({ ...agent, role: "engineer" }); // the session records the role (D0069)
    expect(txn.summary[0]).toContain("drew highlight on R1");
    expect(txn.patches.length).toBeGreaterThan(0);
    const after = await human.call("state.get", {});
    expect(after!.project.provenance[r.created[0]!]).toMatchObject({ origin: "ai", createdBy: agent, why: "explaining the filter" });

    // An agent never verifies its own work (Q0040), enforced through the session too.
    await expect(bot.call("dispatch", { commands: { type: "provenance.verify", args: { target: r.created[0]! } } })).rejects.toThrow(/own work/);

    human.close();
    bot.close();
  });

  it("broadcasts presence and answers queries", async () => {
    const human = await connect(ben);
    const bot = await connect(agent);
    await human.call("cell.open", { id: "fixture/reused_sheet" });
    const p = next(human, "presence");
    await bot.call("presence.set", { status: "tracing R1 → C201" });
    expect((await p)[0]).toMatchObject({ actor: agent, status: "tracing R1 → C201" });
    const trace = await bot.call("query.trace", { from: "R1", to: "C201" });
    // R1 drives the inputs of both sheet copies; the route to C201 runs through the second copy's R201.
    expect(trace?.steps.map((s) => (s.kind === "net" ? s.name : s.kind === "part" ? s.ref : `${s.ref}.${s.pin}`))).toEqual(["R1.2", "/stage_a/IN", "R201", "/stage_b/OUT", "C201.1"]);
    const nets = await bot.call("query.netlist", {});
    expect(nets.nets.find((n) => n.name === "VREF")?.nodes.sort()).toEqual(["C101.2", "C201.2"]);
    human.close();
    bot.close();
  });

  it("shares a selection, schematic and board side, with every view (D0067)", async () => {
    const human = await connect(ben);
    const bot = await connect(agent);
    await human.call("cell.open", { id: "fixture/reused_sheet" });
    const ev = next(bot, "selection");
    const anchors = (await human.call("query.resolve", { target: "R1" })).anchors;
    await human.call("selection.set", { origin: "schematic", anchors, board: [{ type: "footprint", refdes: "R1" }] });
    expect(await ev).toMatchObject({ by: ben, origin: "schematic", anchors, board: [{ type: "footprint", refdes: "R1" }] });
    expect((await bot.call("selection.get", {}))?.board).toEqual([{ type: "footprint", refdes: "R1" }]);
    const cleared = next(bot, "selection");
    await human.call("selection.set", { origin: "board", anchors: [], board: [] });
    expect(await cleared).toBeNull();
    human.close();
    bot.close();
  });

  it("refuses agents that don't say which model and provider they are", async () => {
    await expect(connectSession(url, { kind: "agent", id: "x" } as never, WebSocket as never)).rejects.toThrow(/model, provider/);
  });

  it("an edited KiCad copy is saved in its project (D0364), not in a leftover folder at the top (D0167)", async () => {
    // Before D0108 a copy that was opened but never saved left `<name>/source.json` at the top; the migration skipped it.
    const ws = process.env.ZHINU_KB!;
    mkdirSync(join(ws, "buses"), { recursive: true });
    writeFileSync(join(ws, "buses", "source.json"), JSON.stringify({ id: "fixture/buses", from: "/old/buses.kicad_sch" }));
    const human = await connect(ben);
    await human.call("cell.open", { id: "fixture/buses" });
    const other = await connect({ kind: "human", id: "Mei" });
    await other.call("cell.open", { id: "fixture/buses" });
    const { anchors } = await human.call("query.resolve", { target: "J1" });
    const told = next(other, "cellId");
    await human.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "symbol", id: (anchors[0] as { id: string }).id }, kind: "role", text: "bus test connector" } } });
    // Kept as a cell now, so it has the cell's id (Qixi Q0084): every window is told, and goes on with the same cell.
    expect(await told).toEqual({ from: "fixture/buses", to: "buses" });
    expect((await human.call("state.get", {}))!.designId).toBe("buses");
    expect((await human.call("cells.list", {})).filter((d) => /buses/.test(d.id)).map((d) => d.id)).toEqual(["buses"]);
    expect(await other.call("cell.open", { id: "fixture/buses" })).toEqual({ designId: "buses" }); // the address goes on working
    other.close();
    human.close();
    const dir = join(ws, "projects", "buses", "buses", "views", "schematic");
    await until(() => existsSync(join(dir, "schematic.jsonl")));
    expect(readSourceInfo(dir, ws)).toMatchObject({ id: "fixture/buses" });
    expect(readdirSync(join(ws, "buses"))).toEqual(["source.json"]);
  });

  it("saves the design with its knowledge, and continues from the saved copy next time (D0029)", async () => {
    const human = await connect(ben);
    await human.call("cell.open", { id: "fixture/rc_filter" });
    const { anchors } = await human.call("query.resolve", { target: "R1" });
    const target = { type: "symbol" as const, id: (anchors[0] as { id: string }).id };
    const r = await human.call("dispatch", { commands: { type: "knowledge.add", args: { target, kind: "role", text: "series resistor of the RC low-pass" } } });
    human.close();

    // The copy lives in a folder named after the design, with a note of where it came from (D0040).
    const dir = join(process.env.ZHINU_KB!, "projects", "rc_filter", "rc_filter", "views", "schematic");
    // The workspace is a knowledge base (D0108): the design is the cell's schematic view and its knowledge is the
    // cell's one knowledge home, <cell>/knowledge/ (Qixi Q0037, kbSchemaVersion 19; the view's knowledge/ before).
    // One node per line in knowledge.jsonl (e19, Qixi Q0012).
    const facts = placeOf(dir, "knowledge/knowledge.jsonl");
    expect(facts).toBe(join(itemDir(dir), "knowledge", "knowledge.jsonl"));
    await until(() => existsSync(join(itemDir(dir), "knowledge", "roles.jsonl"))); // a role's file (Qixi Q0042)
    const lines = knowledgeTextAt(facts).trim().split("\n").map((l) => JSON.parse(l) as { id?: string; text?: string });
    expect(lines.find((l) => l.id === r.created[0]!)).toMatchObject({ text: "series resistor of the RC low-pass" });
    expect(existsSync(join(dir, "knowledge"))).toBe(false); // no knowledge/ under a view (Q0037)
    expect(existsSync(join(process.env.ZHINU_KB!, "_kb", "kb.json"))).toBe(true);
    expect(existsSync(join(dir, "source.json"))).toBe(false); // the README's importedFrom and _kb/local/cells.json say it (Q0005)
    expect(readSourceInfo(dir)).toMatchObject({ id: "fixture/rc_filter", from: expect.stringContaining("rc_filter.kicad_sch") });
    // The plain netlist in derived/ (D0506): parts, pins, nets, no facts; no enriched-netlist.json any more.
    const nl = JSON.parse(readFileSync(join(dir, "derived", "netlist.json"), "utf8"));
    expect(placeOf(dir, "netlist.json")).toBe(join(dir, "derived", "netlist.json"));
    expect(nl).toMatchObject({ format: "zhinu-netlist", schemaVersion: 1, cell: "rc_filter" });
    expect(nl.parts.find((p: { ref: string }) => p.ref === "R1")).toMatchObject({ value: "10k", ids: [target.id] });
    expect(JSON.stringify(nl)).not.toContain("series resistor");
    expect(existsSync(placeOf(dir, "exports/enriched-netlist.json"))).toBe(false);
    expect(readFileSync(placeOf(dir, "exports/bom.csv"), "utf8")).toContain('"R1","10k"');

    // A fresh server (e.g. after a restart) loads the saved copy instead of re-importing.
    const http2 = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
    const c2 = await connectSession(`ws://127.0.0.1:${(http2.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
    await c2.call("cell.open", { id: "fixture/rc_filter" });
    const st = await c2.call("state.get", {});
    expect(st!.project.knowledge[r.created[0]!]?.text).toBe("series resistor of the RC low-pass");
    expect(st!.project.provenance[r.created[0]!]?.createdBy).toEqual({ ...ben, role: "engineer" });
    c2.close();
    http2.close();
  });

  it("keeps each person's hotkeys; their agent can change them and the person's view hears about it (D0035)", async () => {
    const human = await connect(ben);
    const bot = await connect(agent); // acts for Ben
    const heard = next(human, "prefs");
    await bot.call("prefs.set", { prefs: { keymap: { wire: ["Ctrl+W"] } } });
    expect((await heard).keymap?.wire).toEqual(["ctrl+w"]);
    expect((await human.call("prefs.get", {})).keymap?.wire).toEqual(["ctrl+w"]);
    await expect(bot.call("prefs.set", { prefs: { keymap: { fly: ["f"] } as never } })).rejects.toThrow(/No action/);
    // An agent acting for nobody reads the default preferences (batch 40 q3, Q0051 point 10) but can't change any.
    const loner = await connect({ kind: "agent", id: "x", model: "m", provider: "p" });
    expect((await loner.call("prefs.get", {})).keymap?.wire).toBeUndefined();
    await expect(loner.call("prefs.set", { prefs: { keymap: { wire: ["w"] } } })).rejects.toThrow(/doesn't act for a person/);
    for (const c of [human, bot, loner]) c.close();
  });

  it("leaves the person's own files in a design folder alone, and lists only real files within it (D0040)", async () => {
    const human = await connect(ben);
    await human.call("cell.open", { id: "fixture/rc_filter" });
    const dir = join(process.env.ZHINU_KB!, "projects", "rc_filter", "rc_filter", "views", "schematic");
    writeFileSync(join(dir, "my notes.txt"), "bought caps from LCSC");
    await human.call("cell.export", {});
    const { anchors } = await human.call("query.resolve", { target: "R1" });
    await human.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "symbol", id: (anchors[0] as { id: string }).id }, kind: "note", text: "another save" } } });
    await new Promise((res) => setTimeout(res, 1500)); // autosave
    expect(readFileSync(join(dir, "my notes.txt"), "utf8")).toBe("bought caps from LCSC");
    expect(existsSync(placeOf(dir, "exports/kicad/rc_filter.kicad_sch"))).toBe(true);

    const list = await human.call("files.list", {});
    expect(list.design?.dir).toBe(dir);
    expect(list.design?.files.map((f) => f.path)).toEqual(expect.arrayContaining(["schematic.jsonl", "my notes.txt", "derived/exports/kicad/rc_filter.kicad_sch"]));
    expect(list.source?.files.map((f) => f.path)).toContain("rc_filter.kicad_sch");
    expect((await human.call("files.read", { root: "design", path: "my notes.txt" })).text).toBe("bought caps from LCSC");
    await expect(human.call("files.read", { root: "design", path: "../../etc/passwd" })).rejects.toThrow(/Not allowed/);
    human.close();
  });

  it("a test file just made can be read at once, not only after the next save (batch 46)", async () => {
    const human = await connect(ben);
    await human.call("cell.open", { id: "fixture/rc_filter" });
    await human.call("dispatch", { commands: { type: "sim.file.write", args: { name: "at_once", text: newSimText("at_once") } } });
    // As the Simulation window opens it: by its path in the knowledge base.
    const { path } = await human.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "at_once" } }], why: "test" }).then(() => human.call("sim.setup.get", {}));
    expect((await human.call("files.read", { root: "workspace", path: `${path}/${simPaths.test("at_once")}` })).text).toBe(newSimText("at_once"));
    human.close();
  });
});

describe("a KiCad copy doesn't depend on its original (D0058)", () => {
  it("opens from the saved copy when the original is corrupted or deleted; unlinked, it never reads it", async () => {
    const { cpSync, rmSync } = await import("node:fs");
    const roots = mkdtempSync(join(tmpdir(), "zhinu-src-"));
    cpSync(join(REPO, "fixtures/kicad/rc_filter"), join(roots, "rc_filter"), { recursive: true });
    const original = join(roots, "rc_filter", "rc_filter.kicad_sch");
    const good = readFileSync(original, "utf8");
    const ben: Actor = { kind: "human", id: "Ben" };
    const start = async () => {
      const http = await serve(0, { fixtures: roots });
      const c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
      return { http, c };
    };
    const labels = async (c: SessionClient) => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.labels.map((l) => l.text));

    // Edit the copy in Zhinü; it's saved in the workspace.
    let s = await start();
    await s.c.call("cell.open", { id: "fixture/rc_filter" });
    await s.c.call("dispatch", { commands: { type: "label.add", args: { sheet: "rc_filter.kicad_sch", kind: "local", text: "ONLY_IN_ZHINU", at: { x: 200, y: 200 } } } as never });
    s.c.close();
    const copy = join(process.env.ZHINU_KB!, "projects", "rc_filter", "rc_filter", "views", "schematic");
    await until(() => readFileSync(join(copy, "schematic.jsonl"), { encoding: "utf8", flag: "a+" }).includes("ONLY_IN_ZHINU"));
    s.http.close();

    // The original gets corrupted: the copy still opens, and re-import fails without touching it.
    writeFileSync(original, "(kicad_sch (this is not valid");
    s = await start();
    await s.c.call("cell.open", { id: "fixture/rc_filter" });
    expect(await labels(s.c)).toContain("ONLY_IN_ZHINU");
    await expect(s.c.call("cell.reimport", {})).rejects.toThrow();
    expect(await labels(s.c)).toContain("ONLY_IN_ZHINU");
    s.c.close();
    s.http.close();

    // The original is deleted: the copy is still listed and opens.
    rmSync(join(roots, "rc_filter"), { recursive: true });
    s = await start();
    expect((await s.c.call("cells.list", {})).find((d) => d.id === "fixture/rc_filter")?.label).toMatch(/Zhinü copy/);
    await s.c.call("cell.open", { id: "fixture/rc_filter" });
    expect(await labels(s.c)).toContain("ONLY_IN_ZHINU");
    expect((await s.c.call("files.list", {})).source).toMatchObject({ missing: true, linked: false });
    s.c.close();
    s.http.close();

    // The original is back, but the person unlinks the copy: re-import refuses.
    cpSync(join(REPO, "fixtures/kicad/rc_filter"), join(roots, "rc_filter"), { recursive: true });
    writeFileSync(original, good);
    s = await start();
    await s.c.call("cell.open", { id: "fixture/rc_filter" });
    expect((await s.c.call("files.list", {})).source).toMatchObject({ linked: true });
    await s.c.call("cell.setLinked", { linked: false });
    expect(readSourceInfo(copy)?.linked).toBe(false);
    await expect(s.c.call("cell.reimport", {})).rejects.toThrow(/unlinked/);
    await s.c.call("cell.setLinked", { linked: true });
    await expect(s.c.call("cell.reimport", {})).resolves.toMatchObject({ keptFromZhinu: 1 });
    s.c.close();
    s.http.close();
  }, 60_000);
});
