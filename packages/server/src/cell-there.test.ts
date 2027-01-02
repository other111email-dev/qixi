/**
 * Any cell is one for everybody (Qixi Q0101), with two people signed in: a new cell under a taken name is refused with
 * whose it is, the same file imported twice opens the cell that is there, both are in the same folder and each sees the
 * other's change as it is made. A copy only for whoever asks; two that are there already stay two.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, type ToolContext } from "@zhinu/agent";
import { type Actor, type CellThere, connectSession, filesHash, newCellPlace, projectForNew, type SessionClient } from "@zhinu/core";
import { applyPatches, enablePatches } from "immer";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { Gate } from "./access/gate.ts";
import { DEFAULT_LIMITS } from "./access/server-mode.ts";
import { AccessStore } from "./access/store.ts";
import { serve } from "./index.ts";

const KB = (process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-there-")));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "all";
const store = new AccessStore(), gate = new Gate({ store, server: { origin: "https://q.example", host: "q.example", limits: { ...DEFAULT_LIMITS, freeBytes: 1 }, rulesLater: true } });
enablePatches();
let http: Server, mei: SessionClient, bo: SessionClient;
const open: SessionClient[] = [];
async function page(id: string, level: "editor" | "owner" = "editor"): Promise<SessionClient> {
  const { token } = store.redeem(store.invite({ person: id, level, by: "test" }).code, "")!;
  const headers = { host: "q.example", origin: "https://q.example", cookie: `__Host-qixi_device=${token}`, "x-forwarded-for": "203.0.113.9" };
  const Socket = class extends WS { constructor(url: string) { super(url, { headers }); } };
  const c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id } as Actor, Socket as never, 5000);
  open.push(c);
  return c;
}
beforeAll(async () => {
  http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") }, { gate });
  [mei, bo] = [await page("Mei"), await page("Bo")];
});
afterAll(() => {
  for (const c of open) c.close();
  http.close();
});
let n = 0, name = "";
beforeEach(() => { name = `amp ${++n}`; });

const dirs = async () => (await mei.call("kb.cells", {})).cells.map((c) => c.dir).sort();
const refusal = async (p: Promise<unknown>): Promise<{ message: string; there: CellThere }> => p.then(() => { throw new Error("it was made"); }, (e) => e as never);
const label = async (c: SessionClient, text: string) => {
  const sheet = (await c.call("state.get", {}))!.project.rootFile;
  await c.call("dispatch", { commands: { type: "label.add", args: { sheet, kind: "local", text, at: { x: 50.8, y: 50.8 } } } as never, why: "test" });
};
/** Each edits; the other's page follows by the change it is sent, never by reading again. */
async function together(cell: string): Promise<void> {
  const [a, b] = [(await mei.call("state.get", {}))!, (await bo.call("state.get", {}))!];
  expect([a.designId, b.designId]).toEqual([cell, cell]);
  const shown = { mei: a.project, bo: b.project };
  const offs = [mei.on("txn", (t) => { shown.mei = applyPatches(shown.mei, t.patches as never); }), bo.on("txn", (t) => { shown.bo = applyPatches(shown.bo, t.patches as never); })];
  await label(mei, "FROM_MEI");
  await label(bo, "FROM_BO");
  await expect.poll(() => [shown.bo, shown.mei].map((p) => ["FROM_MEI", "FROM_BO"].every((w) => JSON.stringify(p).includes(w)))).toEqual([true, true]);
  offs.forEach((off) => off());
}
const netlist = (value: string) => `[\nR1\nR0603\n${value}\n]\n[\nR2\nR0603\n${value}\n]\n(\nVOUT\nR1-1\nR2-1\n)\n(\nGND\nR1-2\nR2-2\n)\n`;
const agent = (c: SessionClient): ToolContext => ({ call: c.call.bind(c), project: async () => (await c.call("state.get", {}))?.project } as ToolContext);

it("a new cell under a taken name: nothing is made, it says whose it is, and both work in that one", async () => {
  const { designId } = await mei.call("cell.create", { name, project: "one" }), before = await dirs();
  for (const typed of [name, name.toUpperCase(), ` ${designId} `]) {
    const no = await refusal(bo.call("cell.create", { name: typed, project: "one" }));
    expect(no.there).toEqual({ cell: designId, title: name, dir: `projects/one/${designId}.cell`, home: "one", why: "name", schematic: true, by: "Mei" });
    expect(no.message).toBe(`There is already a cell "${name}" in project "one" (Mei made it): ${designId}. Everybody works on the same one. Open it, or give another name if you mean something else`);
  }
  expect((await refusal(mei.call("cell.create", { name, project: "one" }))).message).toContain("(you made it)");
  expect((await bo.call("cell.named", { name, project: "one" })).there).toMatchObject({ cell: designId, by: "Mei" });
  expect((await bo.call("cell.named", { name: "nobody has this" })).there).toBeUndefined();
  expect(await dirs()).toEqual(before);
  await bo.call("cell.open", { id: designId });
  await together(designId);
});

it("the same name in another project is another cell, and it says which project has one too", async () => {
  const { designId } = await mei.call("cell.create", { name, project: "Mei's rig" });
  const also = { cell: designId, title: name, home: "Mei's rig", why: "name", by: "Mei" };
  expect(await bo.call("cell.named", { name, project: "bo-rig" })).toEqual({ also: expect.objectContaining(also) });
  const mine = await bo.call("cell.create", { name, project: "bo-rig" });
  expect(mine).toMatchObject({ designId: `${designId}-2`, also });
  expect((await mei.call("cell.open", { id: designId })).designId).toBe(designId);
  await label(bo, "ONLY_BO");
  expect(JSON.stringify((await mei.call("state.get", {}))!.project)).not.toContain("ONLY_BO");
  // In Bo's project it is taken by Bo's; a cell without a project counts among those without one.
  expect((await refusal(mei.call("cell.create", { name, project: "bo-rig" }))).there).toMatchObject({ cell: `${designId}-2`, by: "Bo" });
  expect((await mei.call("cell.create", { name })).also).toBeDefined();
  expect((await refusal(bo.call("cell.create", { name }))).there.by).toBe("Mei");
  const said = (await runTool("create_cell", { name, project: "a third" }, agent(bo))).text;
  expect(said).toMatch(/Created and opened .* has a cell .* too .*made it.*Tell the person/);
});

it("Enter twice while the form's projects are still on their way: the same project both times, so nothing is made", async () => {
  const project = `rig-${n}`, { designId: base } = await mei.call("cell.create", { name: `${name} base`, project });
  const { designId } = await mei.call("cell.create", { name, project }), before = await dirs();
  const place = newCellPlace(); // as the form does: the open cell's project, once the list has come
  place.look(bo.call("projects.list", {}).then(async (l) => (await new Promise((ok) => setTimeout(ok, 100)), projectForNew(base, l.map(({ others: _, ...p }) => p)))));
  const enter = async () => refusal(bo.call("cell.create", { name, project: await place.get() }));
  for (const no of [await enter(), await enter()]) {
    expect(no.there).toMatchObject({ cell: designId, home: project });
    expect(no.message).toContain(`in project "${project}"`);
  }
  expect(await dirs()).toEqual(before);
});

it("an agent is told the same, and to ask", async () => {
  const project = `told-${n}`, { designId } = await mei.call("cell.create", { name, project });
  const said = await runTool("create_cell", { name, project }, agent(bo)).then((r) => r.text);
  expect(said).toContain(designId);
  expect(said).toContain("Mei made it");
  expect((await dirs()).filter((d) => d.includes(designId))).toHaveLength(1);
});

it("the same file imported by both: one cell, both in it", async () => {
  const text = netlist("4k7"), first = await mei.call("cell.importNetlist", { name, text }), before = await dirs();
  expect(first.there).toBeUndefined();
  const second = await bo.call("cell.importNetlist", { name: "what Bo calls it", text });
  expect(second).toMatchObject({ designId: first.designId, there: { cell: first.designId, title: name, why: "file", by: "Mei" } });
  expect(await dirs()).toEqual(before);
  await together(first.designId);
  // Through an agent: the same, in words.
  const said = (await runTool("import_netlist", { text }, agent(bo))).text;
  expect(said).toMatch(/already here as .*Mei made it.*nothing was made/);
  expect(await dirs()).toEqual(before);
});

it("another file under the name is refused, and a copy is made only for whoever asks, by a name of its own", async () => {
  const text = netlist("10k"), first = await mei.call("cell.importNetlist", { name, text }), before = await dirs();
  const schematic = join(KB, first.designId && before.find((d) => d.endsWith(`/${first.designId}.cell`))!, "views/schematic/schematic.jsonl"), was = readFileSync(schematic, "utf8");
  expect((await refusal(bo.call("cell.importNetlist", { name, text: netlist("22k") }))).there).toMatchObject({ cell: first.designId, why: "name", by: "Mei" });
  expect((await refusal(bo.call("cell.importNetlist", { name, text, another: true }))).there.why).toBe("name");
  expect(await dirs()).toEqual(before);
  expect(readFileSync(schematic, "utf8")).toBe(was);
  const copy = await bo.call("cell.importNetlist", { name: `${name} of Bo`, text, another: true });
  expect(copy.designId).not.toBe(first.designId);
  expect(copy.there).toBeUndefined();
  expect(await dirs()).toHaveLength(before.length + 1);
});

it("a drawing read in the page (KiCad, Altium): the same files are the same cell", async () => {
  const [ann, ola] = [await page("Ann", "owner"), await page("Ola", "owner")]; // these imports are the owner's (Q0058)
  await ann.call("cell.create", { name: `${name} source` });
  const project = (await ann.call("state.get", {}))!.project; // as the page sends it: a drawing it has read
  const hash = filesHash([new TextEncoder().encode(`the file ${n}`)]);
  const first = await ann.call("cell.importProject", { name, project, ref: "KiCad: a", hash });
  expect(await ola.call("cell.importProject", { name, project, ref: "KiCad: a", hash })).toMatchObject({ designId: first.designId, there: { why: "file", by: "Ann" } });
  expect((await refusal(ola.call("cell.importProject", { name, project, ref: "KiCad: b", hash: "other" }))).there.why).toBe("name");
});

it("at the same moment: one makes it, the other is told", async () => {
  const r = await Promise.allSettled([mei.call("cell.create", { name, project: "both" }), bo.call("cell.create", { name, project: "both" })]);
  expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason as { there: CellThere }).there.why).toBe("name");
  const text = netlist(`${n}k`), both = await Promise.all([mei, bo].map((c) => c.call("cell.importNetlist", { name: `${name} file`, text })));
  expect(both[0]!.designId).toBe(both[1]!.designId);
  expect(both.filter((x) => x.there)).toHaveLength(1);
});

it("two of a name that are there already stay two, untouched", async () => {
  const { designId } = await mei.call("cell.create", { name, project: "old" });
  cpSync(join(KB, "projects/old", `${designId}.cell`), join(KB, "projects/old", `${designId}-2.cell`), { recursive: true });
  const readme = join(KB, "projects/old", `${designId}-2.cell`, "README.md");
  writeFileSync(readme, readFileSync(readme, "utf8").replace(`id: ${designId}`, `id: ${designId}-2`));
  const files = () => [designId, `${designId}-2`].map((d) => readdirSync(join(KB, "projects/old", `${d}.cell`), { recursive: true, encoding: "utf8" }).filter((f) => /README|schematic\.jsonl$/.test(f)).map((f) => readFileSync(join(KB, "projects/old", `${d}.cell`, f), "utf8")));
  const was = files();
  expect((await refusal(bo.call("cell.create", { name, project: "old" }))).there.cell).toBe(designId);
  for (const id of [designId, `${designId}-2`]) expect((await bo.call("cell.open", { id })).designId).toBe(id);
  expect(files()).toEqual(was);
});

it("a KiCad file two people have open becomes one cell at its first edit", async () => {
  await mei.call("cell.open", { id: "fixture/rc_filter" });
  await bo.call("cell.open", { id: "fixture/rc_filter" });
  await together("fixture/rc_filter");
  await expect.poll(() => existsSync(join(KB, "projects/rc_filter.cell/README.md")), { timeout: 8000 }).toBe(true);
  await expect.poll(async () => [(await mei.call("state.get", {}))!.designId, (await bo.call("state.get", {}))!.designId]).toEqual(["rc_filter", "rc_filter"]);
  expect((await dirs()).filter((d) => d.includes("rc_filter"))).toEqual(["projects/rc_filter.cell"]);
  // Opened again by the file's name, it is that cell.
  expect((await bo.call("cell.open", { id: "fixture/rc_filter" })).designId).toBe("rc_filter");
});

it("a KiCad file whose name another cell has: a cell of its own, and that is said", async () => {
  await mei.call("cell.open", { id: "fixture/blink" }); // no cell yet
  await bo.call("cell.create", { name: "blink", project: "bo" });
  const notes: (string | undefined)[] = [];
  mei.on("cellId", (e) => notes.push(e.note));
  await label(mei, "KEPT_APART");
  await expect.poll(() => notes, { timeout: 8000 }).toHaveLength(1);
  expect(notes[0]).toMatch(/already a cell "blink" \(blink, made by Bo\).*two cells now/);
  expect(readFileSync(join(KB, "projects/bo/blink.cell/views/schematic/schematic.jsonl"), "utf8")).not.toContain("KEPT_APART");
});

it("names that differ by a sign are two; by case, accents, spaces and dashes one", async () => {
  const project = "signs", make = (x: string) => mei.call("cell.create", { name: x, project });
  for (const [one, two] of [["+5V supply", "-5V supply"], ["C", "C++"], ["★", "☆"], ["In+", "In-"]] as const) {
    const [a, b] = [await make(one), await make(two)];
    expect(a.designId).not.toBe(b.designId);
    for (const x of [one, two]) expect((await refusal(make(x))).there.title).toBe(x);
  }
  await make("Größe tube-amp");
  for (const x of ["größe Tube Amp", "Große  tube_amp", "GRÖßE TUBE–AMP"]) expect((await refusal(make(x))).there.title).toBe("Größe tube-amp");
});

it("whose it is: the person an agent worked for; never the project's owner when somebody else is written down", async () => {
  await mei.call("cell.create", { name, project: "shared" });
  const cell = async (id: string, provenance: string) => {
    mkdirSync(join(KB, "projects/shared", `${id}.cell`), { recursive: true });
    writeFileSync(join(KB, "projects/shared", `${id}.cell`, "README.md"), `---\nid: ${id}\nkind: cell\nschemaVersion: 3\ntitle: ${id}\n${provenance}---\n`);
    return (await bo.call("cell.named", { name: id, project: "shared" })).there!;
  };
  expect(await cell("by-agent", "provenance:\n  origin: ai\n  by: some-model\n  on_behalf_of: Bo\n")).toMatchObject({ mine: true });
  expect((await cell("by-left", "provenance:\n  origin: human\n  by: Zoe\n")).by).toBeUndefined();
  expect((await cell("by-nobody", "")).by).toBe("Mei");
});

it("a typed name isn't a wish for a copy: said, not opened; and a name of Qixi's own gets a number", async () => {
  const text = netlist(`${n}k typed`), first = await mei.call("cell.importNetlist", { name, text }), before = await dirs();
  const no = await refusal(bo.call("cell.importNetlist", { name: `${name} mine`, text, named: true }));
  expect(no.there).toMatchObject({ cell: first.designId, why: "file", by: "Mei" });
  expect(no.message).toMatch(/already here as .*Mei made it.*make another one under the name you typed/);
  expect(await dirs()).toEqual(before);
  const [ann, one, two] = [await page("Ann", "owner"), netlist("one"), netlist("two")];
  const a = await ann.call("cell.importNetlist", { text: one }), b = await ann.call("cell.importNetlist", { text: two });
  expect(new Set([a.designId, b.designId]).size).toBe(2);
  expect((await ann.call("state.get", {}))!.project.name).toMatch(/^Imported .* 2$/);
  const project = (await ann.call("state.get", {}))!.project;
  await ann.call("cell.importProject", { name: "", project, ref: "Altium: a, b", hash: "x1" });
  await ann.call("cell.importProject", { name: "", project, ref: "Altium: c, d", hash: "x2" });
  expect((await ann.call("state.get", {}))!.project.name).toBe("Altium design 2");
});

it("a device's second testbench gets a number; one whose name was typed is refused", async () => {
  const { designId: dut } = await mei.call("cell.create", { name, project: "bench" });
  const make = (more: object = {}) => mei.call("sim.testbench.create", { dut, project: "bench", why: "test", ...more } as never);
  await make();
  await make();
  expect((await dirs()).filter((d) => d.startsWith("projects/bench/") && d.includes("testbench"))).toHaveLength(2);
  await refusal(make({ name: `${name} testbench` }));
});
