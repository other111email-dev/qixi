/** What was deleted 30 days ago is erased (Qixi Q0590), by a made-up clock: what goes, and each thing that must stay. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ChatExchange } from "@zhinu/core";
import { afterEach, beforeEach, expect, it } from "vitest";
import { appendExchange, readIndex, trashChat } from "./chat-folder.ts";
import { eraseOld, goesAt } from "./trash-days.ts";
import { listTrash, moveToTrash, restoreTrash, TRASH_DIR } from "./trash.ts";

const DAY = 86_400_000, T0 = Date.parse("2027-01-01T10:00:00.000Z"), who = { by: "Mei", origin: "human" as const };
const day = (n: number) => new Date(T0 + n * DAY);
let top: string, kb: string;
const put = (rel: string, text: string, at = kb) => (mkdirSync(dirname(join(at, rel)), { recursive: true }), writeFileSync(join(at, rel), text));
const del = (paths: string[], n = 0, more = {}) => moveToTrash(kb, paths, { who, at: day(n).toISOString(), ...more });
const there = (id: string) => existsSync(join(kb, TRASH_DIR, id));
const cell = (dir: string, id: string) => put(`${dir}/README.md`, `---\nid: ${id}\nkind: cell\ntitle: ${id}\n---\n# ${id}\n`);

beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), "qixi-trash-days-"));
  kb = join(top, "kb");
  put("_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 21, name: "Mei's own" }));
});
afterEach(() => rmSync(top, { recursive: true, force: true }));

it("is erased with its files when its 30 days are over, not a moment before, and what isn't due says when", async () => {
  put("projects/a/a.txt", "a"), put("projects/b/b.txt", "b");
  const a = del(["projects/a"]), b = del(["projects/b"], 3);
  expect(await eraseOld(kb, new Date(T0 + 30 * DAY - 1))).toEqual({ erased: 0, next: day(30).toISOString() });
  expect(there(a.id)).toBe(true);
  expect(await eraseOld(kb, day(30))).toEqual({ erased: 1, next: day(33).toISOString() });
  expect([there(a.id), there(b.id), listTrash(kb).map((e) => e.id)]).toEqual([false, true, [b.id]]);
  expect(await eraseOld(kb, day(33))).toEqual({ erased: 1 });
  expect(readdirSync(join(kb, TRASH_DIR))).toEqual([]);
  expect(await eraseOld(kb, day(400))).toEqual({ erased: 0 });
});

it("without a date that can be read it stays, also with one from the future or with another entry's name", async () => {
  for (const at of [undefined, null, 0, "", "yesterday", "2027", "2026-01-01", "2026-13-41T00:00:00Z"]) expect(goesAt(at), String(at)).toBeUndefined();
  const made = [undefined, "long ago", 5, "2099-01-01T00:00:00.000Z"].map((at, i) => {
    put(`projects/p${i}/x`, "x");
    const e = del([`projects/p${i}`], i / 100), f = join(kb, TRASH_DIR, e.id, "entry.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), at }));
    return e.id;
  });
  for (const [i, text] of ["{", "", "null", JSON.stringify({ format: "zhinu-trash/2", id: "odd", paths: [], at: day(0).toISOString() })].entries()) {
    put(`${TRASH_DIR}/odd${i}/entry.json`, text), put(`${TRASH_DIR}/odd${i}/files/x`, "x"), made.push(`odd${i}`);
  }
  put(`${TRASH_DIR}/none/files/x`, "x"), made.push("none");
  put("projects/q/x", "x");
  const q = del(["projects/q"]);
  renameSync(join(kb, TRASH_DIR, q.id), join(kb, TRASH_DIR, "renamed")), made.push("renamed");
  expect((await eraseOld(kb, day(4000))).erased).toBe(0);
  expect(made.filter((id) => !there(id))).toEqual([]);
});

it("what was restored and what an agent proposed to delete stay", async () => {
  put("projects/a/a.txt", "a");
  const e = del(["projects/a"]);
  restoreTrash(kb, e.id, { who, at: day(2).toISOString() });
  put(`${TRASH_DIR}/proposed/p.json`, "{}");
  expect(await eraseOld(kb, day(90))).toEqual({ erased: 0 });
  expect([existsSync(join(kb, "projects/a/a.txt")), there(e.id), there("proposed/p.json")]).toEqual([true, true, true]);
});

it("never goes through a link: neither a trash that is one, nor an entry, nor what lies in one", async () => {
  put("keep.txt", "k", join(top, "elsewhere"));
  const far = join(top, "elsewhere");
  put("projects/a/a.txt", "a");
  symlinkSync(far, join(kb, "projects/a/out"));
  const e = del(["projects/a"]);
  // An entry that is a link to a folder with a good entry.json of that name.
  put("linked/entry.json", JSON.stringify({ ...e, id: "linked" }), top);
  symlinkSync(join(top, "linked"), join(kb, TRASH_DIR, "linked"));
  expect((await eraseOld(kb, day(31))).erased).toBe(1);
  expect([there(e.id), readFileSync(join(far, "keep.txt"), "utf8"), existsSync(join(top, "linked/entry.json"))]).toEqual([false, "k", true]);
  // The whole trash somewhere else.
  put("projects/b/b.txt", "b");
  const b = del(["projects/b"]);
  renameSync(join(kb, TRASH_DIR), join(top, "trash"));
  symlinkSync(join(top, "trash"), join(kb, TRASH_DIR));
  expect((await eraseOld(kb, day(31))).erased).toBe(0);
  expect(existsSync(join(top, "trash", b.id))).toBe(true);
});

it("a cell or part that a design still uses stays, and goes when it isn't used any more", async () => {
  cell("projects/amp/amp", "amp-1"), cell("libraries/parts/opamp", "opamp-1"), cell("projects/lone/lone", "lone-1"), cell("projects/board/board", "board-1");
  const uses = (o: object[]) => put("projects/board/board/views/schematic/schematic.jsonl", o.map((x) => `${JSON.stringify(x)}\n`).join(""));
  uses([{ kind: "part", ref: "A1", cell: "amp-1" }, { kind: "part", ref: "U1", cell: "parts/opamp" }]);
  const amp = del(["projects/amp"]), opamp = del(["libraries/parts/opamp"]), lone = del(["projects/lone"]);
  expect(await eraseOld(kb, day(31))).toEqual({ erased: 1, next: day(38).toISOString() });
  expect([amp, opamp, lone].map((e) => there(e.id))).toEqual([true, true, false]);
  // Another one of that id took its place: nobody misses the old one.
  cell("projects/amp2/amp2", "amp-1");
  expect((await eraseOld(kb, day(38))).erased).toBe(1);
  uses([]);
  expect((await eraseOld(kb, day(45))).erased).toBe(1);
  expect([amp, opamp].map((e) => there(e.id))).toEqual([false, false]);
});

it("a page that something links to stays; a file whose place a newer one took goes", async () => {
  cell("projects/a/a", "a-1");
  put("notes/a.md", "---\nid: note-a\nkind: note\n---\n# A\n"), put("notes/b.md", "# B\nSee [A](a.md).\n");
  put("libraries/parts/r/views/3d/r.step", "old"), put("projects/a/a/uses.json", JSON.stringify({ file: "libraries/parts/r/views/3d/r.step" }));
  const note = del(["notes/a.md"]), step = del(["libraries/parts/r/views/3d/r.step"]);
  expect(await eraseOld(kb, day(30))).toMatchObject({ erased: 0 });
  put("libraries/parts/r/views/3d/r.step", "new");
  expect((await eraseOld(kb, day(31))).erased).toBe(1);
  expect([there(note.id), there(step.id)]).toEqual([true, false]);
  writeFileSync(join(kb, "notes/b.md"), "# B\nSee nothing.\n");
  expect((await eraseOld(kb, day(40))).erased).toBe(1);
});

it("one that was cut off in the middle is finished, and isn't listed meanwhile", async () => {
  put("projects/a/a.txt", "a");
  const e = del(["projects/a"]);
  renameSync(join(kb, TRASH_DIR, e.id), join(kb, TRASH_DIR, `.erasing-${e.id}`));
  expect(listTrash(kb)).toEqual([]);
  await eraseOld(kb, day(30));
  expect(readdirSync(join(kb, TRASH_DIR))).toEqual([]);
});

it("deleted chats go with the pictures that no other chat shows; others, and one without a date, stay", async () => {
  const dir = join(kb, "chat"), x = (images: string[]) => ({ at: day(0).toISOString(), by: "Mei", question: "q", answer: "a", model: "m", attachments: images.map((image) => ({ kind: "image", name: "p", image })) }) as unknown as ChatExchange;
  for (const n of ["one", "both"]) put(`chat/attachments/${n}.png`, n);
  appendExchange(dir, "gone", x(["attachments/one.png", "attachments/both.png"]));
  appendExchange(dir, "here", x(["attachments/both.png"]));
  for (const id of ["young", "undated"]) appendExchange(dir, id, x([]));
  trashChat(dir, "gone", "Mei", day(0).toISOString()), trashChat(dir, "young", "Mei", day(20).toISOString()), trashChat(dir, "undated", "Mei", "");
  writeFileSync(join(dir, "trash/gone.jsonl.before-untangle-1"), "");
  expect(await eraseOld(kb, day(30))).toEqual({ erased: 1, next: day(50).toISOString() });
  expect(readIndex(dir).chats.map((c) => c.id).sort()).toEqual(["here", "undated", "young"]);
  expect(readdirSync(join(dir, "trash")).sort()).toEqual(["undated.jsonl", "young.jsonl"]);
  expect(readdirSync(join(dir, "attachments"))).toEqual(["both.png"]);
});
