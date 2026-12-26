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
  rmSync(at(`projects/p/${name}/README.md`), { force: true });
  mkdirSync(at("projects/q"), { recursive: true });
  cpSync(at(`projects/p/${name}`), at(`projects/q/${name}`), { recursive: true });
  expect((await c.call("cell.open", { id: `projects/p/${name}` })).designId).toBe(`projects/p/${name}`);
  return c;
}

it("a folder taken away outside Qixi: the other cell of its name stays as it is, the changes are kept and saved when it is back", async () => {
  const c = await twins("arm"), other = text("projects/q/arm"), said: (string | undefined)[] = [], renamed: unknown[] = [];
  c.on("saveProblem", (e) => said.push(e.text));
  c.on("cellId", (e) => renamed.push(e));
  renameSync(at("projects/p/arm"), at("aside"));
  await label(c, "MINE");
  await until(() => said.length > 0);
  expect(said[0]).toMatch(/projects\/p\/arm\) is gone.*_kb\/local\/unsaved\/projects\/p\/arm-/);
  expect(text("projects/q/arm")).toBe(other);
  expect(existsSync(at("projects/p/arm"))).toBe(false);
  expect(renamed).toEqual([]);
  const kept = readdirSync(at("_kb/local/unsaved/projects/p"));
  expect(kept).toHaveLength(1);
  expect(readFileSync(at(`_kb/local/unsaved/projects/p/${kept[0]}/views/schematic/schematic.jsonl`), "utf8")).toContain("MINE");

  renameSync(at("aside"), at("projects/p/arm"));
  await label(c, "MORE");
  await until(() => has("projects/p/arm", "MORE"));
  expect(text("projects/p/arm")).toContain("MINE");
  await until(() => said.at(-1) === undefined);
  expect(readdirSync(at("_kb/local/unsaved/projects/p"))).toEqual([]);
  expect(text("projects/q/arm")).toBe(other);
});

it("Qixi's own move takes the open cell along, and a cell without a README gets its id written down", async () => {
  const c = await twins("leg"), other = text("projects/q/leg");
  await c.call("cell.move", { cell: "projects/p/leg", project: "r" });
  await label(c, "AFTER");
  await until(() => has("projects/r/leg", "AFTER"));
  expect(existsSync(at("projects/p/leg"))).toBe(false);
  expect(text("projects/q/leg")).toBe(other);
  expect(readFileSync(at("projects/r/leg/README.md"), "utf8")).toMatch(/^id: leg$/m);
});

it("a cell keeps its id when its folder is renamed, from the moment it is made; an older one from its next save", async () => {
  const c = await connect();
  const { designId } = await c.call("cell.create", { name: "Clamp" });
  expect(designId).toBe("clamp");
  expect(readFileSync(at("projects/clamp/clamp/README.md"), "utf8")).toMatch(/^id: clamp$/m);
  rmSync(at("projects/clamp/clamp/README.md"));
  await label(c, "ONE");
  await until(() => existsSync(at("projects/clamp/clamp/README.md")));
  expect(readFileSync(at("projects/clamp/clamp/README.md"), "utf8")).toMatch(/^id: clamp$/m);
  await c.call("cell.create", { name: "elsewhere" }); // nothing open in it
  renameSync(at("projects/clamp/clamp"), at("projects/clamp/clamp-v2"));
  expect((await c.call("kb.cells", {})).cells.find((x) => x.dir === "projects/clamp/clamp-v2")?.id).toBe("clamp");
});

it("a deleted cell's place in the lists is not handed to the cell that has its folder's name", async () => {
  const c = await connect();
  mkdirSync(at("projects/s/gone"), { recursive: true });
  writeFileSync(at("projects/s/gone/README.md"), cellReadmeText({ id: "gone-2", kind: "cell", schemaVersion: 3, title: "Another" }, "# Another\n"));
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
  await until(() => existsSync(at("projects/rc_filter/rc_filter/README.md")));
  await c.call("cell.create", { name: "elsewhere", project: "p" } as never);
  const { ends } = await c.call("steps.resolve", { targets: ["fixture/rc_filter/R1.1", "rc_filter/R1.1"] });
  expect(ends.map((e) => (e.ok ? e.end.cell : e.error))).toEqual(["rc_filter", "rc_filter"]);
});

it("a table row, a move and a kept thing aren't written by a folder's name", async () => {
  for (const [name, id] of [["mount", "crane-mount"]] as const) {
    mkdirSync(at(`projects/crane/${name}`), { recursive: true });
    writeFileSync(at(`projects/crane/${name}/README.md`), cellReadmeText({ id, kind: "cell", schemaVersion: 3, title: name }, `# ${name}\n`));
  }
  const c = await connect(), before = readdirSync(at("projects/crane/mount"));
  for (const ref of ["mount", "my/mount"]) {
    await expect(c.call("cell.setRow", { cell: ref, row: { row: "a" } } as never)).rejects.toThrow(/"crane-mount"/);
    await expect(c.call("cell.move", { cell: ref, project: "elsewhere" })).rejects.toThrow(/"crane-mount"/);
    await expect(c.call("kb.keep", { caption: "x", source: { kind: "chat", id: "c", quote: "q" }, item: ref } as never)).rejects.toThrow(/"crane-mount"/);
  }
  expect(readdirSync(at("projects/crane/mount"))).toEqual(before);
});
