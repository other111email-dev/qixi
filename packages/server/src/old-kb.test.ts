/**
 * Knowledge bases from before cells' folders ended in `.cell` and could stand straight under projects/ (Qixi Q0577): one
 * whose cell sits in a project folder of the same name (`projects/board-1/board-1`) opens, saves, undoes, is copied and
 * goes to another knowledge base with nothing lost. The same for a cell that comes without the ending later, from a Qixi
 * that hasn't been updated, and for changes that were kept apart before.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, PROJECT_COPY_PIECE, type Project, type SessionClient } from "@zhinu/core";
import { bareCellPath, KB_SCHEMA_VERSION } from "@zhinu/kb";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";

const OLD = join(import.meta.dirname, "../../../fixtures/cards/kb");
const [A, B, CFG] = ["old", "other", "cfg"].map((n) => mkdtempSync(join(tmpdir(), `zhinu-old-kb-${n}-`))) as [string, string, string];
process.env.ZHINU_CONFIG_DIR = CFG;
process.env.ZHINU_FEATURES = "all";
delete process.env.ZHINU_KB;
const ben: Actor = { kind: "human", id: "Ben" };
const CELLS = ["projects/board-1/board-1", "projects/cards/card-a", "projects/cards/card-b", "projects/screw-m3x8/screw-m3x8", "projects/server-line/server", "projects/workstation/workstation"];
const TOP = "views/schematic/schematic.jsonl";
const servers: Server[] = [], open: SessionClient[] = [];
const start = async (kb: string) => {
  const http = await serve(0, {}, { workspace: kb });
  servers.push(http);
  const c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
  open.push(c);
  return c;
};
const text = (kb: string, p: string) => readFileSync(join(kb, p), "utf8");
/** What people wrote in a folder: not what Qixi builds again, and not its own book-keeping. */
const filesOf = (dir: string) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1).replace(/\\/g, "/")).filter((f) => !/(^|\/)(derived|_kb|chat)\//.test(f)).sort();
/** The drawing as it is on disk, without what says when it was written. */
const drawing = (kb: string, cell: string) => text(kb, `${cell}/${TOP}`).split("\n").filter((l) => l && !l.includes('"kind":"schematic"')).sort();
const label = async (c: SessionClient, word: string) => c.call("dispatch", { commands: { type: "label.add", args: { sheet: ((await c.call("state.get", {}))!.project as Project).rootFile, kind: "local", text: word, at: { x: 50.8, y: 50.8 } } } as never, why: "test" });
const until = (f: () => boolean) => expect.poll(f, { timeout: 8000, interval: 25 }).toBe(true);
async function toOther(from: SessionClient, to: SessionClient, project: string) {
  const made = await from.call("project.copy.make", { project }), parts: Buffer[] = [];
  for (let offset = 0, done = false; !done; offset += parts.at(-1)!.length) {
    const r = await from.call("project.copy.read", { id: made.id, offset });
    parts.push(Buffer.from(r.data, "base64"));
    done = r.done;
  }
  const file = Buffer.concat(parts), { id } = await to.call("project.copy.start", { bytes: file.length });
  for (let o = 0; o < file.length; o += PROJECT_COPY_PIECE) await to.call("project.copy.add", { id, offset: o, data: file.subarray(o, o + PROJECT_COPY_PIECE).toString("base64") });
  const plan = await to.call("project.copy.look", { id });
  return to.call("project.copy.take", { id: plan.id, stamp: plan.stamp });
}

const KEPT = "_kb/local/unsaved/projects/cards/card-b-2026-12-20T10-00-00-000Z";
let a: SessionClient, b: SessionClient, before: string[], drawn: Record<string, string[]>;
beforeAll(async () => {
  cpSync(OLD, A, { recursive: true });
  // Notes and a program of a person's own in the cell, which no migration knows.
  for (const c of CELLS) {
    mkdirSync(join(A, c, "views/code/blink"), { recursive: true });
    writeFileSync(join(A, c, "views/code/blink/blink.ino"), `// ${c}\n`);
    writeFileSync(join(A, c, "my notes.md"), `Only here: ${c}\n`);
  }
  // Changes kept apart by the Qixi before: the cell is named without the ending, and by no id.
  cpSync(join(A, "projects/cards/card-b/views/schematic"), join(A, KEPT, "views/schematic"), { recursive: true });
  writeFileSync(join(A, KEPT, "unsaved.json"), JSON.stringify({ schemaVersion: 1, cell: "projects/cards/card-b", last: "nowhere" }));
  before = filesOf(A);
  mkdirSync(join(B, "_kb"), { recursive: true });
  [a, b] = [await start(A), await start(B)];
  drawn = Object.fromEntries(CELLS.map((c) => [c, drawing(A, `${c}.cell`)]));
}, 90_000);
afterAll(() => {
  for (const c of open) c.close();
  for (const h of servers) h.close();
  for (const d of [A, B, CFG]) rmSync(d, { recursive: true, force: true });
});

it("is brought up to date: every file is there, in its project's folder as before, and what a person wrote is as it was", async () => {
  expect(JSON.parse(text(A, "_kb/kb.json"))).toMatchObject({ kbSchemaVersion: KB_SCHEMA_VERSION });
  const now = new Set(filesOf(A).map(bareCellPath));
  // A view's own files are put in other places by the steps before this one; a person's stay.
  expect(before.filter((f) => !now.has(f) && !/\/views\/(config|schematic)\//.test(f))).toEqual([]);
  for (const c of CELLS) {
    expect(existsSync(join(A, c)), c).toBe(false);
    // Words of a person's own that name the folder follow it; code stays as it was written.
    expect(text(A, `${c}.cell/my notes.md`)).toBe(`Only here: ${c}.cell\n`);
    expect(text(A, `${c}.cell/views/code/blink/blink.ino`)).toBe(`// ${c}\n`);
  }
  // A project of one cell of its name stays a project with its README; it isn't made one that stands by itself.
  const p = (await a.call("projects.list", {})).find((x) => x.folder === "board-1")!;
  expect(p).toMatchObject({ items: ["board-1"], dirs: ["projects/board-1/board-1.cell"] });
  expect(p.lone).toBeUndefined();
  expect(text(A, "projects/board-1/README.md")).toContain("board-1");
});

it.each(CELLS)("%s: opened by its old name, changed, saved and undone", async (c) => {
  const id = c.split("/").pop()!, disk = () => text(A, `${c}.cell/${TOP}`);
  await a.call("cell.open", { id: `my/${id}` });
  const was = JSON.stringify(((await a.call("state.get", {}))!.project as Project).sheets);
  await label(a, "ADDED_HERE");
  await until(() => disk().includes("ADDED_HERE"));
  expect(existsSync(join(A, c)), "no second folder").toBe(false);
  await a.call("undo", {});
  await until(() => !disk().includes("ADDED_HERE"));
  expect(JSON.stringify(((await a.call("state.get", {}))!.project as Project).sheets)).toBe(was);
  expect(drawing(A, `${c}.cell`)).toEqual(drawn[c]);
  await a.call("redo", {});
  await until(() => disk().includes("ADDED_HERE"));
  await a.call("undo", {});
  await until(() => !disk().includes("ADDED_HERE"));
}, 30_000);

it("what was kept apart before is still named when its cell is opened, and is still there", async () => {
  const r = await a.call("cell.open", { id: "my/card-b" });
  expect(r.saveProblem).toContain(KEPT);
  expect(existsSync(join(A, KEPT, TOP))).toBe(true);
});

it("goes to another knowledge base whole, and nothing of it changes here", async () => {
  const here = filesOf(A).filter((f) => f.startsWith("projects/")).map((f) => [f, text(A, f)]);
  for (const [project, cells] of [["board-1", ["board-1/board-1"]], ["cards", ["cards/card-a", "cards/card-b"]]] as const) {
    const done = await toOther(a, b, project);
    for (const c of cells) {
      expect(done.written.map((w) => w.path)).toContain(`projects/${c}.cell`);
      expect(drawing(B, `projects/${c}.cell`)).toEqual(drawn[`projects/${c}`]);
      expect(text(B, `projects/${c}.cell/my notes.md`)).toBe(`Only here: projects/${c}.cell\n`);
      const there = new Set(filesOf(join(B, `projects/${c}.cell`)));
      expect(filesOf(join(A, `projects/${c}.cell`)).filter((f) => !there.has(f))).toEqual([]);
    }
  }
  expect(filesOf(A).filter((f) => f.startsWith("projects/")).map((f) => [f, text(A, f)])).toEqual(here);
}, 60_000);

it("a cell that comes without the ending later, from a Qixi not updated yet: saved where it is, undone, and sent on", async () => {
  // As a pull brings it: the folders as they were, in a project of its own name.
  cpSync(join(A, "projects/board-1/board-1.cell"), join(A, "projects/late/late"), { recursive: true });
  const at = "projects/late/late", readme = join(A, at, "README.md");
  writeFileSync(readme, readFileSync(readme, "utf8").replace(/^id: .*$/m, "id: late").replace(/^title: .*$/m, "title: late"));
  const was = drawing(A, at);
  await expect.poll(async () => (await a.call("kb.cells", {})).cells.find((c) => c.id === "late")?.dir, { timeout: 8000 }).toBe(at);
  await a.call("cell.open", { id: "late" });
  await label(a, "LATE_WORD");
  await until(() => text(A, `${at}/${TOP}`).includes("LATE_WORD"));
  expect(existsSync(join(A, `${at}.cell`)), "no second folder").toBe(false);
  expect(existsSync(join(A, "projects/late.cell")), "no second folder").toBe(false);
  await a.call("undo", {});
  await until(() => !text(A, `${at}/${TOP}`).includes("LATE_WORD"));
  expect(drawing(A, at)).toEqual(was);
  const done = await toOther(a, b, "late"), to = done.written.find((w) => bareCellPath(w.path) === at)!.path;
  expect(drawing(B, to)).toEqual(was);
  expect(text(B, `${to}/my notes.md`)).toBe("Only here: projects/board-1/board-1.cell\n");
}, 60_000);
