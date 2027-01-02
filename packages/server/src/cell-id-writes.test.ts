/**
 * A change is saved in the cell it was made in, whatever the others are called (Qixi Q0084; the review of batch 50's
 * item 1, findings 1, 2, 5 and 7). Two cells in folders of one name, through the command API and the files.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { cellReadmeText } from "@zhinu/kb";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
const KB = (process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-writes-")));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const ben: Actor = { kind: "human", id: "Ben" };
let url = "", close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());
const open: SessionClient[] = [];
afterEach(() => open.splice(0).forEach((c) => c.close()));
const connect = async () => {
  const c = await connectSession(url, ben, WebSocket as never);
  open.push(c);
  return c;
};
const at = (p: string) => join(KB, p);
const text = (cell: string) => readFileSync(at(`${cell}/views/schematic/schematic.jsonl`), "utf8");
const has = (cell: string, word: string) => existsSync(at(`${cell}/views/schematic/schematic.jsonl`)) && text(cell).includes(word);
const label = async (c: SessionClient, word: string) => {
  const sheet = (await c.call("state.get", {}))!.project.rootFile;
  await c.call("dispatch", { commands: { type: "label.add", args: { sheet, kind: "local", text: word, at: { x: 50.8, y: 50.8 } } } as never, why: "test" });
};
const until = (f: () => boolean) => expect.poll(f, { timeout: 8000, interval: 50 }).toBe(true);

/** `projects/p/<name>` and `projects/q/<name>`, as Zhinü made them before Q0084: no README, so both ids are the folder's name. */
async function twins(name: string): Promise<SessionClient> {
  const c = await connect();
  await c.call("cell.create", { name, project: "p", open: false } as never);
  rmSync(at(`projects/p/${name}.cell/README.md`), { force: true });
  mkdirSync(at("projects/q"), { recursive: true });
  cpSync(at(`projects/p/${name}.cell`), at(`projects/q/${name}.cell`), { recursive: true });
  expect((await c.call("cell.open", { id: `projects/p/${name}.cell` })).designId).toBe(`projects/p/${name}.cell`);
  return c;
}

it("a folder taken away outside Qixi: the other cell of its name stays as it is, the changes are kept and saved when it is back", async () => {
  const c = await twins("arm"), other = text("projects/q/arm.cell"), said: (string | undefined)[] = [], renamed: unknown[] = [];
  c.on("saveProblem", (e) => said.push(e.text));
  c.on("cellId", (e) => renamed.push(e));
  renameSync(at("projects/p/arm.cell"), at("aside"));
  await label(c, "MINE");
  await until(() => said.length > 0);
  expect(said[0]).toMatch(/projects\/p\/arm\.cell\) is gone.*_kb\/local\/unsaved\/projects\/p\/arm-/);
  expect(text("projects/q/arm.cell")).toBe(other);
  expect(existsSync(at("projects/p/arm.cell"))).toBe(false);
  expect(renamed).toEqual([]);
  const kept = readdirSync(at("_kb/local/unsaved/projects/p"));
  expect(kept).toHaveLength(1);
  expect(readFileSync(at(`_kb/local/unsaved/projects/p/${kept[0]}/views/schematic/schematic.jsonl`), "utf8")).toContain("MINE");

  renameSync(at("aside"), at("projects/p/arm.cell"));
  await label(c, "MORE");
  await until(() => has("projects/p/arm.cell", "MORE"));
  expect(text("projects/p/arm.cell")).toContain("MINE");
  await until(() => said.at(-1) === undefined);
  expect(readdirSync(at("_kb/local/unsaved/projects/p"))).toEqual([]);
  expect(text("projects/q/arm.cell")).toBe(other);
});

const cellWith = (dir: string, id: string) => {
  mkdirSync(at(dir), { recursive: true });
  writeFileSync(at(`${dir}/README.md`), cellReadmeText({ id, kind: "cell", schemaVersion: 3, title: id }, `# ${id}\n`));
};

it("a deleted cell's path opens no other cell of that folder's name", async () => {
  const c = await twins("shin");
  await c.call("cell.create", { name: "elsewhere-1" });
  rmSync(at("projects/p/shin.cell"), { recursive: true });
  await expect(c.call("cell.open", { id: "projects/p/shin.cell" })).rejects.toThrow(/No (design|cell)/);
  expect(await c.call("cell.find", { ref: "projects/p/shin.cell" })).toEqual({});
  expect((await c.call("cell.open", { id: "shin" })).designId).toBe("shin");
});

it("an open cell follows its folder by the id its README says: moved by hand, its project renamed", async () => {
  const c = await connect(), said: unknown[] = [];
  c.on("saveProblem", (e) => said.push(e.text));
  const { designId } = await c.call("cell.create", { name: "boom", project: "p" } as never);
  expect(designId).toBe("boom");
  renameSync(at("projects/p/boom.cell"), at("projects/q/boom-2.cell"));
  await label(c, "MOVED");
  await until(() => has("projects/q/boom-2.cell", "MOVED"));
  const second = await connect();
  await second.call("cell.open", { id: "boom" });
  await label(second, "SECOND");
  await until(() => has("projects/q/boom-2.cell", "SECOND"));
  await c.call("cell.create", { name: "hoist", project: "yard" } as never);
  renameSync(at("projects/yard"), at("projects/yard-2"));
  await label(c, "YARD");
  await until(() => has("projects/yard-2/hoist.cell", "YARD"));
  expect(existsSync(at("projects/yard"))).toBe(false);
  expect(existsSync(at("projects/p/boom.cell"))).toBe(false);
  expect(said).toEqual([]);
});

/** The copies kept apart of the cell that was in `dir`, and what is in them. */
const apart = (dir: string): string[] => {
  const [, project, name] = dir.split("/"), top = at(`_kb/local/unsaved/projects/${project}`);
  return existsSync(top) ? readdirSync(top).filter((f) => f.startsWith(`${name!.replace(/\.cell$/, "")}-2`)).map((f) => text(`_kb/local/unsaved/projects/${project}/${f}`)) : [];
};
const setId = (dir: string, id: string) => writeFileSync(at(`${dir}/README.md`), readFileSync(at(`${dir}/README.md`), "utf8").replace(/^id: .*$/m, `id: ${id}`));
const swapText = (dir: string, was: string, now: string) => writeFileSync(at(`${dir}/views/schematic/schematic.jsonl`), text(dir).replaceAll(was, now));
/** A cell open in a window of its own, with FIRST saved in it. */
const made = async (name: string, project: string) => {
  const c = await connect();
  await c.call("cell.create", { name, project } as never);
  await label(c, "FIRST");
  await until(() => has(`projects/${project}/${name}.cell`, "FIRST"));
  return c;
};

it("two cells whose folders were swapped: neither is written into the other's, each one's changes are kept apart", async () => {
  const a = await made("one", "s1"), b = await made("two", "s1");
  renameSync(at("projects/s1/one.cell"), at("aside-2"));
  renameSync(at("projects/s1/two.cell"), at("projects/s1/one.cell"));
  renameSync(at("aside-2"), at("projects/s1/two.cell"));
  const was = [text("projects/s1/one.cell"), text("projects/s1/two.cell")];
  await label(a, "OF_ONE");
  await label(b, "OF_TWO");
  await until(() => apart("projects/s1/one.cell").length === 1 && apart("projects/s1/two.cell").length === 1);
  expect([text("projects/s1/one.cell"), text("projects/s1/two.cell")]).toEqual(was);
  expect([apart("projects/s1/one.cell")[0]!.includes("OF_ONE"), apart("projects/s1/two.cell")[0]!.includes("OF_TWO")]).toEqual([true, true]);
  // Each id opens what its folder has now.
  const c = await connect();
  expect((await c.call("cell.open", { id: "one" })).designId).toBe("one");
  await label(c, "NOW_ONE");
  await until(() => has("projects/s1/two.cell", "NOW_ONE"));
  expect(text("projects/s1/two.cell")).not.toContain("OF_");
});

it("copied, and the original given another id, in one go: the window's changes go into neither", async () => {
  const c = await made("boom-a", "p"), said: (string | undefined)[] = [];
  c.on("saveProblem", (e) => said.push(e.text));
  cpSync(at("projects/p/boom-a.cell"), at("projects/q/boom-a.cell"), { recursive: true });
  swapText("projects/q/boom-a.cell", "FIRST", "COPYS_OWN");
  setId("projects/p/boom-a.cell", "boom-old");
  const was = [text("projects/p/boom-a.cell"), text("projects/q/boom-a.cell")];
  await label(c, "FOR_ORIGINAL");
  await until(() => apart("projects/p/boom-a.cell").some((t) => t.includes("FOR_ORIGINAL")));
  expect([text("projects/p/boom-a.cell"), text("projects/q/boom-a.cell")]).toEqual(was);
  expect(said.at(-1)).toMatch(/holds another cell now.*_kb\/local\/unsaved\/projects\/p\/boom-a-/);
  // Both ids open what their folder has.
  const d = await connect();
  for (const [id, word] of [["boom-a", "COPYS_OWN"], ["boom-old", "FIRST"]] as const) {
    expect((await d.call("cell.open", { id })).designId).toBe(id);
    expect(JSON.stringify((await d.call("state.get", {}))!.project)).toContain(word);
    expect(JSON.stringify((await d.call("state.get", {}))!.project)).not.toContain("FOR_ORIGINAL");
  }
});

it("a folder that another window has open isn't followed into", async () => {
  const a = await made("cam", "p"), b = await connect();
  renameSync(at("projects/p/cam.cell"), at("projects/q/cam.cell"));
  mkdirSync(at("projects/r"), { recursive: true });
  cpSync(at("projects/q/cam.cell"), at("projects/r/cam.cell"), { recursive: true });
  expect((await b.call("cell.open", { id: "projects/q/cam.cell" })).designId).toBe("projects/q/cam.cell");
  rmSync(at("projects/r/cam.cell"), { recursive: true });
  await label(a, "AS_EDIT"); // before b changed anything: only b's window being there says no
  await until(() => apart("projects/p/cam.cell").some((t) => t.includes("AS_EDIT")));
  await label(b, "BS_EDIT");
  await until(() => has("projects/q/cam.cell", "BS_EDIT"));
  await label(a, "AS_SECOND");
  await until(() => apart("projects/p/cam.cell").some((t) => t.includes("AS_SECOND")));
  expect(text("projects/q/cam.cell")).toContain("BS_EDIT");
  expect(text("projects/q/cam.cell")).not.toContain("AS_");
});

it("a moved folder whose schematic was changed too isn't followed", async () => {
  const c = await made("gib", "p");
  renameSync(at("projects/p/gib.cell"), at("projects/q/gib.cell"));
  swapText("projects/q/gib.cell", "FIRST", "PULLED");
  await label(c, "MINE");
  await until(() => apart("projects/p/gib.cell").some((t) => t.includes("MINE")));
  expect(text("projects/q/gib.cell")).toContain("PULLED");
  expect(text("projects/q/gib.cell")).not.toContain("MINE");
});

it("a folder that comes back with other content is left as it came; one that comes in pieces waits for its README", async () => {
  const c = await made("hub", "p"), settle = () => new Promise((r) => setTimeout(r, 2000)), said: (string | undefined)[] = [];
  c.on("saveProblem", (e) => said.push(e.text));
  renameSync(at("projects/p/hub.cell"), at("aside-4"));
  await label(c, "MINE_AWAY");
  await until(() => apart("projects/p/hub.cell").length === 1);
  writeFileSync(at("aside-4/views/schematic/schematic.jsonl"), readFileSync(at("aside-4/views/schematic/schematic.jsonl"), "utf8").replaceAll("FIRST", "PULLED"));
  renameSync(at("aside-4"), at("projects/p/hub.cell"));
  await settle();
  expect(text("projects/p/hub.cell")).toContain("PULLED");
  expect(text("projects/p/hub.cell")).not.toContain("MINE_AWAY");
  expect(apart("projects/p/hub.cell")[0]).toContain("MINE_AWAY");
  expect(said.at(-1)).toMatch(/was changed meanwhile.*aren't in that folder/);
  const d = await connect();
  expect((await d.call("cell.open", { id: "hub" })).saveProblem).toMatch(/aren't in this cell/);
  expect(JSON.stringify((await d.call("state.get", {}))!.project)).toContain("PULLED");

  const f = await made("fan", "p");
  setId("projects/p/fan.cell", "fan-x");
  await until(() => f.hello !== undefined && existsSync(at("projects/p/fan.cell/README.md")));
  await expect.poll(async () => (await f.call("state.get", {}))!.designId, { timeout: 8000 }).toBe("fan-x");
  renameSync(at("projects/p/fan.cell"), at("aside-5"));
  await label(f, "WHILE_AWAY");
  await until(() => apart("projects/p/fan.cell").length === 1);
  cpSync(at("aside-5"), at("projects/p/fan.cell"), { recursive: true, filter: (from) => !from.endsWith("README.md") });
  await settle();
  expect(existsSync(at("projects/p/fan.cell/README.md"))).toBe(false);
  expect(text("projects/p/fan.cell")).not.toContain("WHILE_AWAY");
  cpSync(at("aside-5/README.md"), at("projects/p/fan.cell/README.md"));
  await until(() => has("projects/p/fan.cell", "WHILE_AWAY"));
  expect(readFileSync(at("projects/p/fan.cell/README.md"), "utf8")).toMatch(/^id: fan-x$/m);
  await until(() => apart("projects/p/fan.cell").length === 0);
  expect((await f.call("state.get", {}))!.designId).toBe("fan-x");
}, 30_000);

it("an id that a second cell carried isn't followed into that cell", async () => {
  const c = await connect();
  await c.call("cell.create", { name: "jib", project: "p" } as never);
  cpSync(at("projects/p/jib.cell"), at("projects/q/jib.cell"), { recursive: true });
  await c.call("cell.open", { id: "projects/p/jib.cell" }); // seen: two carry the id
  const other = text("projects/q/jib.cell");
  rmSync(at("projects/p/jib.cell"), { recursive: true });
  await label(c, "NOT_THERE");
  await until(() => existsSync(at("_kb/local/unsaved/projects/p")) && readdirSync(at("_kb/local/unsaved/projects/p")).some((f) => f.startsWith("jib-")));
  // Another window that opens the id gets that cell, not the copy whose folder is gone.
  const d = await connect();
  expect((await d.call("cell.open", { id: "jib" })).designId).toBe("jib");
  await label(d, "THERE");
  await until(() => has("projects/q/jib.cell", "THERE"));
  expect(text("projects/q/jib.cell")).not.toContain("NOT_THERE");
  expect(other).not.toContain("NOT_THERE");
});

it("changes kept while a folder was gone are said when the cell is opened again", async () => {
  const c = await connect();
  await c.call("cell.create", { name: "winch", project: "p" } as never);
  renameSync(at("projects/p/winch.cell"), at("aside-3"));
  await label(c, "KEPT_APART");
  await until(() => existsSync(at("_kb/local/unsaved/projects/p")) && readdirSync(at("_kb/local/unsaved/projects/p")).some((f) => f.startsWith("winch-")));
  expect((await c.call("state.get", {}))!.saveProblem).toMatch(/is gone.*while this cell is open/);
  await c.call("cell.create", { name: "elsewhere-3" });
  renameSync(at("aside-3"), at("projects/p/winch.cell"));
  const r = await c.call("cell.open", { id: "winch" });
  expect(r.saveProblem).toMatch(/aren't in this cell.*_kb\/local\/unsaved\/projects\/p\/winch-/);
  expect((await c.call("state.get", {}))!.saveProblem).toBe(r.saveProblem);
  for (const f of readdirSync(at("_kb/local/unsaved/projects/p")).filter((x) => x.startsWith("winch-"))) rmSync(at(`_kb/local/unsaved/projects/p/${f}`), { recursive: true });
  expect((await c.call("state.get", {}))!.saveProblem).toBeUndefined();
});

it("Qixi's own move takes the open cell along, and a cell without a README gets its id written down", async () => {
  const c = await twins("leg"), other = text("projects/q/leg.cell");
  await c.call("cell.move", { cell: "projects/p/leg.cell", project: "r" });
  await label(c, "AFTER");
  await until(() => has("projects/r/leg.cell", "AFTER"));
  expect(existsSync(at("projects/p/leg.cell"))).toBe(false);
  expect(text("projects/q/leg.cell")).toBe(other);
  expect(readFileSync(at("projects/r/leg.cell/README.md"), "utf8")).toMatch(/^id: leg$/m);
});

it("a cell keeps its id when its folder is renamed, from the moment it is made; an older one from its next save", async () => {
  const c = await connect();
  const { designId } = await c.call("cell.create", { name: "Clamp" });
  expect(designId).toBe("clamp");
  expect(readFileSync(at("projects/clamp.cell/README.md"), "utf8")).toMatch(/^id: clamp$/m);
  rmSync(at("projects/clamp.cell/README.md"));
  await label(c, "ONE");
  await until(() => existsSync(at("projects/clamp.cell/README.md")));
  expect(readFileSync(at("projects/clamp.cell/README.md"), "utf8")).toMatch(/^id: clamp$/m);
  await c.call("cell.create", { name: "elsewhere" }); // nothing open in it
  renameSync(at("projects/clamp.cell"), at("projects/clamp-v2.cell"));
  expect((await c.call("kb.cells", {})).cells.find((x) => x.dir === "projects/clamp-v2.cell")?.id).toBe("clamp");
});

it("a deleted cell's place in the lists is not handed to the cell that has its folder's name", async () => {
  const c = await connect();
  mkdirSync(at("projects/s/gone.cell"), { recursive: true });
  writeFileSync(at("projects/s/gone.cell/README.md"), cellReadmeText({ id: "gone-2", kind: "cell", schemaVersion: 3, title: "Another" }, "# Another\n"));
  await c.call("prefs.set", { prefs: { workspace: { cells: ["gone", "clamp"] }, recent: { zhinu: [{ id: "gone", at: "2026-12-26T10:00:00.000Z" }] } } });
  const after = await c.call("prefs.set", { prefs: { toolbar: true } });
  expect(after.workspace?.cells).toEqual(["gone", "clamp"]);
  expect(after.recent?.zhinu?.map((r) => r.id)).toEqual(["gone"]);
  expect(JSON.parse(readFileSync(join(process.env.ZHINU_CONFIG_DIR!, "prefs.json"), "utf8")).Ben.workspace.cells).toEqual(["gone", "clamp"]);
  expect(await c.call("cell.find", { ref: "gone" })).toEqual({});
  // An old link may open it, and says that it went by the folder's name.
  expect(await c.call("cell.find", { ref: "my/gone" })).toMatchObject({ cell: { id: "gone-2" }, guess: true });
  await expect(c.call("cell.saveSymbol", { id: "my/gone", symbol: {} } as never)).rejects.toThrow(/No cell my\/gone/);
});

it("a step's mark on a KiCad file's part is found by the file's old name once the file is a cell", async () => {
  const other = await connect(), c = await connect();
  await other.call("cell.open", { id: "fixture/rc_filter" });
  await label(other, "KEPT_NOW");
  await until(() => existsSync(at("projects/rc_filter.cell/README.md")));
  await c.call("cell.create", { name: "elsewhere-4", project: "p" } as never);
  const { ends } = await c.call("steps.resolve", { targets: ["fixture/rc_filter/R1.1", "rc_filter/R1.1"] });
  expect(ends.map((e) => (e.ok ? e.end.cell : e.error))).toEqual(["rc_filter", "rc_filter"]);
});

it("a table row, a move and a kept thing aren't written by a folder's name", async () => {
  cellWith("projects/crane/mount.cell", "crane-mount");
  const c = await connect(), before = readdirSync(at("projects/crane/mount.cell"));
  for (const ref of ["mount", "my/mount"]) {
    await expect(c.call("cell.setRow", { cell: ref, row: { row: "a" } } as never)).rejects.toThrow(/"crane-mount"/);
    await expect(c.call("cell.move", { cell: ref, project: "elsewhere" })).rejects.toThrow(/"crane-mount"/);
    await expect(c.call("kb.keep", { caption: "x", source: { kind: "chat", id: "c", quote: "q" }, item: ref } as never)).rejects.toThrow(/"crane-mount"/);
  }
  expect(readdirSync(at("projects/crane/mount.cell"))).toEqual(before);
});

it("another cell put into the open cell's folder in one go is not written over", async () => {
  const c = await made("strut", "p"), said: (string | undefined)[] = [];
  await c.call("cell.create", { name: "brace", project: "p" } as never); // the only one open now
  await label(c, "OTHER");
  await until(() => has("projects/p/brace.cell", "OTHER"));
  c.on("saveProblem", (e) => said.push(e.text));
  const other = text("projects/p/strut.cell");
  rmSync(at("projects/p/brace.cell"), { recursive: true });
  renameSync(at("projects/p/strut.cell"), at("projects/p/brace.cell"));
  await label(c, "BRACE_EDIT");
  await until(() => apart("projects/p/brace.cell").some((t) => t.includes("BRACE_EDIT")));
  expect(text("projects/p/brace.cell")).toBe(other);
  await expect.poll(() => said.at(-1)).toMatch(/Your changes are kept in _kb\/local\/unsaved/);
});

// Last: it takes the knowledge base away.
it("the whole knowledge base taken away while a cell is open: the changes are kept, and the server goes on", async () => {
  const c = await made("last", "p"), said: (string | undefined)[] = [];
  c.on("saveProblem", (e) => said.push(e.text));
  rmSync(at("."), { recursive: true, force: true });
  await label(c, "NO_KB");
  await until(() => apart("projects/p/last.cell").some((t) => t.includes("NO_KB")));
  await expect.poll(() => said.at(-1)).toMatch(/is gone.*Your changes are kept in _kb\/local\/unsaved/);
  expect((await c.call("state.get", {}))!.saveProblem).toBe(said.at(-1));
});
