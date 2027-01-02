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

it("names with and without .cell are the same: what was deleted before the folders got the ending, and old paths to what has it (Qixi Q0578)", async () => {
  cell("projects/board.cell", "board-1"), cell("projects/p/amp.cell", "amp-1");
  put("projects/p/amp.cell/views/3d/a.step", "a"), put("libraries/parts/r.cell/views/3d/r.step", "r"), cell("libraries/parts/r.cell", "r-1");
  cell("libraries/parts/opamp.cell", "opamp-1"), cell("libraries/parts/old", "old-1"), cell("libraries/parts/free.cell", "free-1");
  const uses = (o: object[]) => put("projects/board.cell/views/schematic/schematic.jsonl", o.map((x) => `${JSON.stringify(x)}\n`).join(""));
  uses([{ kind: "part", ref: "U1", cell: "parts/opamp" }, { kind: "part", ref: "U2", cell: "parts/old" }, { kind: "x", file: "projects/p/amp/views/3d/a.step" }, { kind: "x", file: "libraries/parts/r/views/3d/r.step" }]);
  const used = ["libraries/parts/opamp.cell", "libraries/parts/old", "projects/p/amp.cell/views/3d/a.step", "libraries/parts/r.cell/views/3d/r.step"].map((p) => del([p])), free = del(["libraries/parts/free.cell"]);
  expect((await eraseOld(kb, day(31))).erased).toBe(1);
  expect([...used, free].map((e) => there(e.id))).toEqual([true, true, true, true, false]);
  uses([]);
  expect((await eraseOld(kb, day(38))).erased).toBe(4);
});

it("a part used through the public library it moved from, or through another library's list, stays (Qixi Q0577, Q0009)", async () => {
  cell("libraries/jlc-parts/X.cell", "shared-x"), cell("libraries/parts/Y.cell", "y-1"), cell("libraries/parts/Z.cell", "z-1"), cell("projects/b.cell", "b-1");
  put("libraries/bench/links.json", JSON.stringify({ schemaVersion: 1, cells: [{ name: "Y", id: "y-1", library: "parts" }] }));
  put("projects/b.cell/views/schematic/schematic.jsonl", ["shared/X", "bench/Y"].map((c, i) => `${JSON.stringify({ kind: "part", ref: `U${i}`, cell: c })}\n`).join(""));
  const x = del(["libraries/jlc-parts/X.cell"]), y = del(["libraries/parts/Y.cell"]), z = del(["libraries/parts/Z.cell"]);
  expect((await eraseOld(kb, day(31))).erased).toBe(1);
  expect([x, y, z].map((e) => there(e.id))).toEqual([true, true, false]);
  // It is there under the old library too: nobody misses the other.
  cell("libraries/shared/X.cell", "shared-x");
  expect((await eraseOld(kb, day(38))).erased).toBe(1);
  expect([x, y].map((e) => there(e.id))).toEqual([false, true]);
});

it("what can't be read keeps what it may mean: a conflict in a file that names it, or in the deleted cell's own page, in a folder that ends in .cell", async () => {
  cell("projects/b.cell", "b-1"), cell("projects/one.cell", "one-1"), cell("projects/two.cell", "two-1"), cell("projects/three.cell", "three-1");
  put("projects/b.cell/views/assembly/a.json", '<<<<<<< ours\n{"item":"one-1"}\n=======\n{}\n>>>>>>> theirs\n');
  put("projects/b.cell/views/schematic/schematic.jsonl", `${JSON.stringify({ kind: "part", ref: "A1", cell: "real-2" })}\n`);
  put("projects/two.cell/README.md", "---\n<<<<<<< ours\nid: real-2\n=======\nid: two-9\n>>>>>>> theirs\nkind: cell\n---\n");
  const [one, two, three] = ["one", "two", "three"].map((n) => del([`projects/${n}.cell`]));
  expect((await eraseOld(kb, day(31))).erased).toBe(1);
  expect([one, two, three].map((e) => there(e!.id))).toEqual([true, true, false]);
});

it("a design in a folder called scratch, runs, history or derived uses its parts like any; a design's own past doesn't", async () => {
  const at = ["projects/scratch/a.cell", "projects/p/runs/b.cell", "projects/p/history/e.cell", "projects/history/c.cell", "projects/derived/d.cell"];
  const gone = at.map((dir, i) => {
    cell(dir, `user-${i}`), cell(`libraries/parts/U${i}.cell`, `part-${i}`);
    put(`${dir}/views/schematic/schematic.jsonl`, `${JSON.stringify({ kind: "part", ref: "U1", cell: `parts/U${i}` })}\n`);
    return del([`libraries/parts/U${i}.cell`]);
  });
  cell("libraries/parts/was.cell", "was-1"), put(`${at[0]}/history/2026-12.jsonl`, `${JSON.stringify({ cell: "parts/was" })}\n`);
  const was = del(["libraries/parts/was.cell"]);
  expect((await eraseOld(kb, day(31))).erased).toBe(1);
  expect([...gone, was].map((e) => there(e.id))).toEqual([...at.map(() => true), false]);
});

it("a folder made again under the old name doesn't hide that what was in the old one is used", async () => {
  cell("projects/boards/psu", "psu-1"), cell("libraries/parts/opamp", "opamp-1"), cell("projects/top/top", "top-1"), put("projects/plain/a.txt", "a");
  const uses = (o: object[]) => put("projects/top/top/views/schematic/schematic.jsonl", o.map((x) => `${JSON.stringify(x)}\n`).join(""));
  uses([{ kind: "part", ref: "A1", cell: "psu-1" }, { kind: "part", ref: "U1", cell: "parts/opamp" }]);
  const used = ["projects/boards", "libraries/parts"].map((p) => del([p])), plain = del(["projects/plain"]);
  cell("projects/boards/other", "other-1"), cell("libraries/parts/diode", "diode-1"), put("projects/plain/b.txt", "b");
  expect((await eraseOld(kb, day(31))).erased).toBe(1);
  expect([...used, plain].map((e) => there(e.id))).toEqual([true, true, false]);
  uses([]);
  expect((await eraseOld(kb, day(38))).erased).toBe(2);
});

it("a design in a project called scratch, runs, history, derived or releases uses its parts like any; a design's own past doesn't", async () => {
  const at = ["projects/scratch/a", "projects/runs/b", "projects/history/c", "projects/derived/d", "projects/releases/e", "projects/p/scratch", "projects/p/history", "projects/p/releases", "projects/p/derived"];
  const gone = at.map((dir, i) => {
    cell(dir, `user-${i}`), cell(`libraries/parts/U${i}`, `part-${i}`);
    put(`${dir}/views/schematic/schematic.jsonl`, `${JSON.stringify({ kind: "part", ref: "U1", cell: `parts/U${i}` })}\n`);
    return del([`libraries/parts/U${i}`]);
  });
  cell("libraries/parts/was", "was-1"), put(`${at[0]}/history/2026-12.jsonl`, `${JSON.stringify({ cell: "parts/was" })}\n`);
  const was = del(["libraries/parts/was"]);
  expect((await eraseOld(kb, day(31))).erased).toBe(1);
  expect([...gone, was].map((e) => there(e.id))).toEqual([...at.map(() => true), false]);
});

it("a cell stays while anything names it, in whatever field: Design, a servo's assembly, a page's own first part, by id or title", async () => {
  const names = ["design", "titled", "arm", "mate", "subject", "idle", "top"];
  for (const n of names) cell(`projects/p/${n}`, `${n}-1`);
  put("projects/p/titled/README.md", "---\nid: titled-1\nkind: cell\ntitle: Power (5 V) supply\n---\n"), cell("projects/p/top", "top");
  put("projects/b/b/views/schematic/schematic.jsonl", `${JSON.stringify({ kind: "part", ref: "U1", layer: "top", fields: { Design: "design-1" } })}\n${JSON.stringify({ kind: "part", ref: "U2", fields: { Design: "Power (5 V) supply" } })}\n`);
  put("projects/b/b/views/code/servo-arms.json", JSON.stringify({ arms: [{ servo: "S1", assembly: "arm-1" }] }));
  put("projects/b/b/README.md", "---\nid: b-1\nkind: cell\ntitle: b\nplugsInto:\n  mate: { cell: mate-1 }\n---\n# B\nIt needs [this](#cell:subject-1), and no idle one.\n");
  const gone = names.map((n) => del([`projects/p/${n}`]));
  expect((await eraseOld(kb, day(31))).erased).toBe(2);
  expect(names.filter((_, i) => there(gone[i]!.id))).toEqual(["design", "titled", "arm", "mate", "subject"]);
});

it("a whole project, a whole library and a project's first cell go when nothing uses them, though every folder has a README and the project names its main cell", async () => {
  put("AGENTS.md", "Read `projects/README.md` and each README.md; a cell has views (schematic, layout, 3d), the drawing in `views/schematic/schematic.jsonl`.\n"), put("projects/README.md", "# Projects\nEach has a README.md.\n");
  const project = (p: string) => (put(`projects/${p}/README.md`, `---\nid: project-${p}\nkind: project\ntitle: ${p}\nmain: ${p}\n---\n# ${p}\n`), cell(`projects/${p}/${p}`, `${p}-1`), put(`projects/${p}/${p}/views/schematic/schematic.jsonl`, "{}\n"));
  for (const p of ["radio", "clock", "lamp"]) project(p);
  put("libraries/mine/README.md", "---\nformat: zhinu-library\nname: mine\n---\n"), cell("libraries/mine/Q1", "q-1");
  const gone = ["projects/radio", "projects/clock/clock", "projects/lamp/lamp/views/schematic", "libraries/mine"].map((p) => del([p]));
  expect((await eraseOld(kb, day(31))).erased).toBe(4);
  expect(gone.map((e) => there(e.id))).toEqual([false, false, false, false]);
});

it("one delete of a cell and another cell's view: the view stays while its own cell names it; a project's page names a cell in a field or a path", async () => {
  cell("projects/p/a", "a-1"), cell("projects/p/b", "b-1"), cell("projects/p/c", "c-1"), cell("projects/p/d", "d-1"), cell("projects/p/e", "e-1");
  put("projects/p/b/views/spice/circuit.cir", "x\n"), put("projects/p/b/views/simulation/op/op.cir", "T\n.include ../../views/spice/circuit.cir\n");
  put("projects/p/README.md", "---\nid: project-p\nkind: project\ntitle: P\nmain: e\nrelated: [c]\n---\n# P\nThe drawing is in `projects/p/d`.\n");
  const gone = [["projects/p/a", "projects/p/b/views/spice"], ["projects/p/c"], ["projects/p/d"], ["projects/p/e"]].map((p) => del(p));
  expect((await eraseOld(kb, day(31))).erased).toBe(1);
  expect(gone.map((e) => there(e.id))).toEqual([true, true, true, false]);
});

it("names are found however a file has them: with a comma at its end, after a line break in a value, as \\u, in a long line, a record by its id", async () => {
  const titles = ["Amp, 5 V", "broken", "\u7535\u673a", "far"];
  titles.forEach((t, i) => put(`projects/p/c${i}/README.md`, `---\nid: cell-${i}\nkind: cell\ntitle: ${JSON.stringify(t)}\n---\n`));
  put("projects/b/a.json", '{"of":"Amp, 5 V"}'), put("projects/b/b.json", '{"text":"uses:\\nbroken"}'), put("projects/b/c.json", '{"of":"\\u7535\\u673a"}');
  put("projects/b/d.json", `{"n":[${"1,".repeat(3_000_000)}1],"of":"far"}`);
  put("lab/instruments/scope-1.json", '{"id":"scope-one"}'), put("lab/instruments/scope-2.json", '{"id":"scope-two"}'), put("lab/r.jsonl", '{"instrument":"scope-1"}\n');
  const gone = [...titles.map((_, i) => `projects/p/c${i}`), "lab/instruments/scope-1.json", "lab/instruments/scope-2.json"].map((p) => del([p]));
  expect((await eraseOld(kb, day(31))).erased).toBe(1);
  expect(gone.map((e) => there(e.id))).toEqual([true, true, true, true, true, false]);
});

it("another cell in a folder of that name isn't the one that is used", async () => {
  cell("projects/a/psu", "psu"), cell("projects/b/b", "b-1"), put("projects/b/b/uses.json", JSON.stringify({ cell: "psu" }));
  const e = del(["projects/a/psu"]);
  cell("projects/c/psu", "psu-other");
  expect((await eraseOld(kb, day(31))).erased).toBe(0);
  expect(there(e.id)).toBe(true);
});

it("one file or one view out of something that stayed: kept while the file is named, or the cell is used elsewhere", async () => {
  cell("libraries/parts/J1", "j-1"), put("libraries/parts/J1/views/3d/imported/J1.step", "s"), put("libraries/parts/J1/views/3d/model3d.json", JSON.stringify({ file: "J1/views/3d/imported/J1.step" }));
  cell("projects/p/amp", "amp-1"), cell("projects/p/free", "free-1"), cell("projects/p/board", "board-1");
  for (const n of ["amp", "free"]) put(`projects/p/${n}/views/layout/layout.jsonl`, "{}\n");
  put("projects/p/board/uses.json", JSON.stringify({ cell: "amp-1" }));
  const [step, amp, free] = ["libraries/parts/J1/views/3d/imported/J1.step", "projects/p/amp/views/layout", "projects/p/free/views/layout"].map((p) => del([p]));
  expect((await eraseOld(kb, day(31))).erased).toBe(1);
  expect([step, amp, free].map((e) => there(e!.id))).toEqual([true, true, false]);
});

it("what can't be read keeps what it may mean: a conflict in a file that names it, or in the deleted cell's own page", async () => {
  cell("projects/b/b", "b-1"), cell("projects/p/one", "one-1"), cell("projects/p/two", "two-1"), cell("projects/p/three", "three-1");
  put("projects/b/b/views/assembly/a.json", '<<<<<<< ours\n{"item":"one-1"}\n=======\n{}\n>>>>>>> theirs\n');
  put("projects/b/b/views/schematic/schematic.jsonl", `${JSON.stringify({ kind: "part", ref: "A1", cell: "real-2" })}\n`);
  put("projects/p/two/README.md", "---\n<<<<<<< ours\nid: real-2\n=======\nid: two-9\n>>>>>>> theirs\nkind: cell\n---\n");
  const [one, two, three] = ["one", "two", "three"].map((n) => del([`projects/p/${n}`]));
  expect((await eraseOld(kb, day(31))).erased).toBe(1);
  expect([one, two, three].map((e) => there(e!.id))).toEqual([true, true, false]);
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

it("a deleted chat's picture stays when a page shows it, or a chat's line that can't be read names it", async () => {
  const dir = join(kb, "chat"), images = ["page", "cut", "alone"].map((n) => `attachments/${n}.png`);
  for (const i of images) put(`chat/${i}`, "p");
  appendExchange(dir, "gone", { at: day(0).toISOString(), by: "Mei", question: "q", answer: "a", model: "m", attachments: images.map((image) => ({ kind: "image", name: "p", image })) } as unknown as ChatExchange);
  trashChat(dir, "gone", "Mei", day(0).toISOString());
  put("notes/a.md", "# A\n![](../chat/attachments/page.png)\n"), put("chat/chats/cut.jsonl", '{"attachments":[{"image":"attachments/cut.png"');
  expect((await eraseOld(kb, day(30))).erased).toBe(1);
  expect(readdirSync(join(dir, "attachments")).sort()).toEqual(["cut.png", "page.png"]);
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
