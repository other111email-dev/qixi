/**
 * Another program changes an open cell's files (Qixi Q0102): a `git pull`, a sync, the `zhinu` command. A window with
 * nothing unsaved reads the cell again; one with changes keeps the two apart and says so. Whatever anybody wrote is in the
 * cell's folder or in `_kb/local/unsaved/` afterwards.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Actor, connectSession, type Engine, type SessionClient } from "@zhinu/core";
import { bareCellPath, cellNameOf } from "@zhinu/kb";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { editCellHeadless } from "./cell-edit.ts";
import { serve } from "./index.ts";
import { exportsDirOf } from "./cell-views.ts";
import { Session } from "./session.ts";

const KB = (process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-pulled-")));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "all";
const ben: Actor = { kind: "human", id: "Ben" };
let url = "", close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());
const clients: SessionClient[] = [];
afterEach(() => clients.splice(0).forEach((c) => c.close()));
const connect = async (id = "Ben") => {
  const c = await connectSession(url, { ...ben, id } as Actor, WebSocket as never);
  clients.push(c);
  return c;
};
let n = 0, id = "", cell = "", root = "", a: SessionClient, notes: (string | undefined)[], said: (string | undefined)[];
beforeEach(async () => {
  id = `pull-${++n}`;
  a = await connect();
  expect((await a.call("cell.create", { name: id, project: "p" })).designId).toBe(id);
  cell = `projects/p/${id}.cell`;
  root = (await state()).project.rootFile;
  await label(a, "FIRST");
  await until(() => disk().includes("FIRST"));
  notes = [];
  said = [];
  a.on("opened", (e) => notes.push(e.note));
  a.on("saveProblem", (e) => said.push(e.text));
});

const at = (p: string) => join(KB, p);
const TOP = "views/schematic/schematic.jsonl";
const disk = (c = cell) => (existsSync(at(`${c}/${TOP}`)) ? readFileSync(at(`${c}/${TOP}`), "utf8") : "");
const until = (f: () => unknown, timeout = 8000) => expect.poll(async () => !!(await f()), { timeout, interval: 25 }).toBe(true);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const add = (sheet: string, text: string) => ({ type: "label.add", args: { sheet, kind: "local", text, at: { x: 50.8, y: 50.8 } } });
const state = async (c = a) => (await c.call("state.get", {}))!;
const shown = async (word: string, c = a) => JSON.stringify((await state(c)).project).includes(word);
const label = async (c: SessionClient, text: string) => c.call("dispatch", { commands: add((await state(c)).project.rootFile, text) as never, why: "test" });
/** What was kept apart of the cell. */
const apart = (c = cell) => {
  const top = at(`_kb/local/unsaved/${dirname(c)}`);
  return existsSync(top) ? readdirSync(top).filter((f) => f.startsWith(`${cellNameOf(c)}-20`)).map((f) => readFileSync(join(top, f, TOP), "utf8")) : [];
};
/** The cell's files as another computer has them after its own change: by path, not written yet. */
function elsewhere(word: string, from = cell): Record<string, string> {
  const other = mkdtempSync(join(tmpdir(), "zhinu-elsewhere-"));
  cpSync(at(from), join(other, from), { recursive: true });
  editCellHeadless(other, `${from}/views/schematic`, [add(root, word)] as never, { kind: "human", id: "Mei" } as Actor, "elsewhere");
  const out: Record<string, string> = {};
  for (const f of readdirSync(join(other, from, "views/schematic"), { recursive: true, encoding: "utf8" }))
    if (/\.(jsonl|kicad)$/.test(f)) out[`${from}/views/schematic/${f}`] = readFileSync(join(other, from, "views/schematic", f), "utf8");
  rmSync(other, { recursive: true, force: true });
  return out;
}
const put = (files: Record<string, string>) => { for (const [f, t] of Object.entries(files)) (mkdirSync(dirname(at(f)), { recursive: true }), writeFileSync(at(f), t)); };

it("nothing unsaved: every window reads the cell again, is told, and works on from what is there", async () => {
  const b = await connect("Mei");
  await b.call("cell.open", { id });
  put(elsewhere("PULLED"));
  await until(() => notes.length);
  expect(notes[0]).toMatch(/changed outside Qixi.*shown as it is there now/);
  expect([await shown("PULLED"), await shown("PULLED", b), await shown("FIRST")]).toEqual([true, true, true]);
  await label(b, "AFTER");
  await until(() => disk().includes("AFTER"));
  expect(["FIRST", "PULLED", "AFTER"].every((w) => disk().includes(w))).toBe(true);
  expect(await shown("AFTER")).toBe(true); // the one engine: Ben's window follows
  expect([apart(), said, notes.length]).toEqual([[], [], 1]);
});

it("a change not saved yet: the two are kept apart, both whole, and it says where", async () => {
  const files = elsewhere("PULLED");
  await label(a, "MINE");
  put(files);
  await until(() => said.length);
  expect(said[0]).toMatch(new RegExp(`\\(${cell}\\) were changed outside Qixi.*Your changes are kept in _kb/local/unsaved/${bareCellPath(cell)}-.*Open the cell again`));
  await label(a, "MORE");
  await until(() => apart().some((t) => t.includes("MORE")));
  expect(disk()).toBe(files[`${cell}/${TOP}`]);
  expect(apart()).toHaveLength(1);
  expect(apart()[0]).toContain("MINE");
  const b = await connect("Mei");
  expect((await b.call("cell.open", { id })).saveProblem).toMatch(/aren't in this cell\. They are in _kb\/local\/unsaved/);
  expect([await shown("PULLED", b), await shown("MINE", b)]).toEqual([true, false]);
  // Somebody opened what is there, and left: why the two are apart stays what it was.
  await label(a, "WHILE_OPEN");
  await until(() => apart().some((t) => t.includes("WHILE_OPEN")));
  b.close();
  await wait(300);
  await label(a, "LEFT");
  await until(() => apart().some((t) => t.includes("LEFT")));
  expect(said.filter((t) => !/were changed outside Qixi/.test(t ?? ""))).toEqual([]);
});

it("before the save looks, not only when the watch says so: a change right after the pull", async () => {
  const files = elsewhere("PULLED");
  put(files);
  await label(a, "MINE");
  await until(() => apart().length);
  expect(disk()).toBe(files[`${cell}/${TOP}`]);
  expect(apart()[0]).toContain("MINE");
});

it("a file half written isn't read: the window keeps what it has until the file is whole", async () => {
  const files = elsewhere("PULLED"), top = `${cell}/${TOP}`, lines = files[top]!.trimEnd().split("\n");
  for (const part of ["", files[top]!.slice(0, 200), lines.slice(0, -1).join("\n")]) {
    writeFileSync(at(top), part);
    await wait(700);
    expect(notes).toEqual([]);
    expect(await shown("FIRST")).toBe(true);
  }
  put(files);
  await until(() => notes.length);
  expect(await shown("PULLED")).toBe(true);
  expect(said).toEqual([]);
});

it("files that stay unreadable (a merge left undecided): said, and what is changed here is kept apart; decided, it is read", async () => {
  const files = elsewhere("PULLED"), top = `${cell}/${TOP}`, conflict = `<<<<<<< HEAD\n${disk()}=======\n${files[top]}>>>>>>> theirs\n`;
  writeFileSync(at(top), conflict);
  await until(() => said.length, 15_000);
  expect(said[0]).toMatch(/can't be read now\. What is changed here is kept apart/);
  await wait(600);
  expect(said).toHaveLength(1);
  put(files);
  await until(() => notes.length);
  expect(await shown("PULLED")).toBe(true);
  expect(said.at(-1)).toBeUndefined();
  await label(a, "AFTER");
  await until(() => disk().includes("AFTER"));
  expect((await state()).designId).toBe(id);

  writeFileSync(at(top), conflict);
  await label(a, "MEANWHILE");
  await until(() => apart().length);
  expect(apart()[0]).toContain("MEANWHILE");
  expect(disk()).toBe(conflict);
}, 40_000);

it("a real git pull: waited for while git holds its lock, then read", async () => {
  const other = mkdtempSync(join(tmpdir(), "zhinu-clone-")), git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { stdio: "pipe" });
  git(KB, "init", "-q", "-b", "main");
  git(KB, "add", "projects");
  git(KB, "commit", "-qm", "one");
  try {
    execFileSync("git", ["clone", "-q", KB, other], { stdio: "pipe" });
    for (const [f, t] of Object.entries(elsewhere("PULLED"))) writeFileSync(join(other, f), t);
    git(other, "commit", "-qam", "two");
    git(KB, "pull", "-q", other, "main");
    await until(() => notes.length);
    expect(await shown("PULLED")).toBe(true);
    writeFileSync(at(".git/index.lock"), "");
    put(elsewhere("SECOND"));
    await wait(1200);
    expect(notes).toHaveLength(1);
    rmSync(at(".git/index.lock"));
    await until(() => notes.length === 2);
    expect(await shown("SECOND")).toBe(true);
    expect(apart()).toEqual([]);
  } finally {
    rmSync(at(".git"), { recursive: true, force: true });
  }
});

it("only a KiCad copy or a simulation text changed: seen too, never written over", async () => {
  await a.call("cell.open", { id: "fixture/opamp_units" });
  root = (await state()).project.rootFile;
  await label(a, "KEEP");
  await until(async () => (await state()).designId === "opamp_units");
  cell = "projects/opamp_units.cell";
  await until(() => disk().includes("KEEP"));
  await wait(400);
  notes.length = 0;
  const kicad = `${cell}/views/schematic/kicad`, copy = readdirSync(at(kicad))[0]!, text = readFileSync(at(`${kicad}/${copy}`), "utf8");
  writeFileSync(at(`${kicad}/${copy}`), `${text.trimEnd()}\n\n`);
  await until(() => notes.length);
  expect(await shown("KEEP")).toBe(true);
  mkdirSync(at(`${cell}/views/simulation`), { recursive: true });
  writeFileSync(at(`${cell}/views/simulation/dc.cir`), "* THEIR_SIM\n.op\n.end\n");
  await until(() => notes.length === 2);
  expect(await shown("THEIR_SIM")).toBe(true);
});

it("Qixi's own writes don't count: edits, undo, a cell moved, a KiCad file cut loose", async () => {
  for (let i = 0; i < 6; i++) {
    await label(a, `OWN_${i}`);
    await wait(i % 2 ? 900 : 150);
  }
  await a.call("undo", {});
  await wait(1200);
  await a.call("cell.move", { cell: id, project: "moved" } as never);
  await label(a, "MOVED");
  await until(() => disk(`projects/moved/${id}.cell`).includes("MOVED"));
  await wait(600);
  expect([notes, said]).toEqual([[], []]);
  await a.call("cell.open", { id: "fixture/rc_filter" });
  await a.call("cell.setLinked", { linked: false });
  notes.length = 0;
  await wait(600);
  await label(a, "LOOSE");
  await until(() => disk("projects/rc_filter.cell").includes("LOOSE"));
  await wait(600);
  expect([notes, said]).toEqual([[], []]);
}, 30_000);

it("a KiCad file open with nothing changed goes on in the cell a pull brings from it; one that was changed doesn't", async () => {
  const b = await connect("Mei");
  const bring = (file: string, to: string) => {
    mkdirSync(at("projects/came"), { recursive: true });
    const dir = at(`projects/came/${to}.cell`);
    cpSync(at(cell), dir, { recursive: true });
    const readme = join(dir, "README.md");
    writeFileSync(readme, readFileSync(readme, "utf8").replace(`id: ${id}`, `id: ${to}\nimportedFrom: ${JSON.stringify({ id: file })}`));
  };
  await b.call("cell.open", { id: "fixture/blink" });
  const told: string[] = [];
  b.on("cellId", (e) => told.push(`${e.from} is ${e.to}`));
  b.on("opened", (e) => told.push(`opened ${e.designId}`));
  bring("fixture/blink", "blink");
  await until(async () => (await state(b)).designId === "blink");
  expect(await shown("FIRST", b)).toBe(true);
  // A window hears that its cell goes on under the new id, before it reads it anew.
  expect(told).toEqual(["fixture/blink is blink", "opened blink"]);
  await b.call("cell.open", { id: "fixture/rc_filter" });
  await label(b, "CHANGED");
  bring("fixture/rc_filter", "rc_came");
  await until(() => disk("projects/rc_filter.cell").includes("CHANGED"));
  await wait(600);
  expect([(await state(b)).designId, await shown("CHANGED", b), await shown("FIRST", b)]).toEqual(["rc_filter", true, false]);
  expect(disk("projects/came/rc_came.cell")).toBe(disk());
});

it("a call that began before the cell was read again: its change is kept", async () => {
  type Open = { engine: Engine; design: { id: string } };
  const seen: Open[] = [], real = (Session.prototype as unknown as { flushOne(od: Open): void }).flushOne;
  (Session.prototype as unknown as { flushOne(od: Open): void }).flushOne = function (od) { seen.push(od); return real.call(this, od); };
  await label(a, "SEEN");
  await until(() => disk().includes("SEEN"));
  (Session.prototype as unknown as { flushOne(od: Open): void }).flushOne = real;
  const od = seen.find((o) => o.design.id === id)!, before = od.engine;
  put(elsewhere("PULLED"));
  await until(() => notes.length);
  expect(od.engine).not.toBe(before);
  before.dispatch(ben, add(before.state.rootFile, "LATE") as never, { why: "test" });
  await until(() => said.length);
  expect(said[0]).toMatch(/aren't in this cell\. They are in _kb\/local\/unsaved/);
  expect(apart().filter((t) => t.includes("LATE") && t.includes("SEEN"))).toHaveLength(1);
  expect(disk()).not.toContain("LATE");
});

it("written by another program right behind a save: what was saved is kept apart", async () => {
  type S = { handlers: Record<string, (...a: unknown[]) => unknown> };
  const proto = Session.prototype as unknown as { flushOne(od: { design: { id: string } }): void }, real = proto.flushOne, files = elsewhere("PULLED");
  proto.flushOne = function (this: S, od) {
    if (od.design.id !== id) return real.call(this, od);
    proto.flushOne = real;
    const circuit = this.handlers["sim.circuit"]!; // runs in the save, after the files are written
    this.handlers["sim.circuit"] = (...a) => (put(files), circuit(...a));
    try {
      real.call(this, od);
    } finally {
      this.handlers["sim.circuit"] = circuit;
    }
  };
  await label(a, "MINE");
  await until(() => said.length);
  expect(said[0]).toMatch(/were changed outside Qixi.*_kb\/local\/unsaved/);
  expect(disk()).toBe(files[`${cell}/${TOP}`]);
  expect(apart().filter((t) => t.includes("MINE"))).toHaveLength(1);
});

type OD = { design: { id: string } };
type S = { handlers: Record<string, (...a: unknown[]) => unknown>; look(od: OD, i?: unknown): unknown; flushOne(od: OD): boolean };
/** The next save of this cell runs with something around it. */
function nextSave(around: (s: S, save: () => boolean) => boolean) {
  const proto = Session.prototype as unknown as S, real = proto.flushOne;
  proto.flushOne = function (this: S, od) {
    if (od.design.id !== id) return real.call(this, od);
    proto.flushOne = real;
    return around(this, () => real.call(this, od));
  };
}

it("a file that comes while a save makes its other files isn't taken for Qixi's own, and the next save leaves it", async () => {
  const sim = `${cell}/views/simulation/theirs.cir`;
  nextSave((s, save) => {
    const circuit = s.handlers["sim.circuit"]!; // runs in the save, after the files are written
    s.handlers["sim.circuit"] = (...x) => (put({ [sim]: "* THEIR_SIM\n.op\n.end\n" }), circuit(...x));
    try {
      return save();
    } finally {
      s.handlers["sim.circuit"] = circuit;
    }
  });
  await label(a, "MINE");
  await until(() => notes.length);
  expect([await shown("THEIR_SIM"), await shown("MINE")]).toEqual([true, true]);
  await label(a, "NEXT");
  await until(() => disk().includes("NEXT"));
  await wait(600);
  expect(readFileSync(at(sim), "utf8")).toContain("THEIR_SIM");
  expect([said, apart()]).toEqual([[], []]);
});

it("a version from before what was saved here is put back: that is kept, and it says where", async () => {
  const older = elsewhere("OLDER");
  await label(a, "MINE");
  await until(() => disk().includes("MINE"));
  put(elsewhere("PULLED")); // with MINE in it: nothing to keep
  await until(() => notes.length);
  expect(apart()).toEqual([]);
  put(older);
  await until(() => notes.length === 2);
  expect(notes[1]).toMatch(new RegExp(`What was saved here last isn't in it: it is kept in _kb/local/unsaved/${bareCellPath(cell)}-`));
  expect(said.at(-1)).toMatch(/aren't in this cell\. They are in _kb\/local\/unsaved/);
  expect([await shown("OLDER"), await shown("MINE"), disk().includes("MINE")]).toEqual([true, false, false]);
  expect(apart()).toHaveLength(1);
  expect(["MINE", "PULLED"].every((w) => apart()[0]!.includes(w))).toBe(true);
});

it("a pull between a save's look and its writing: kept apart, nothing written over, no error out of the timer", async () => {
  const files = elsewhere("PULLED");
  nextSave((s, save) => {
    const look = s.look;
    s.look = (...x) => {
      s.look = look;
      const r = look.call(s, ...x);
      put(files);
      return r;
    };
    return save();
  });
  await label(a, "MINE");
  await until(() => said.length);
  expect(said[0]).toMatch(/were changed outside Qixi.*_kb\/local\/unsaved/);
  expect(disk()).toBe(files[`${cell}/${TOP}`]);
  expect(apart().filter((t) => t.includes("MINE"))).toHaveLength(1);
});

it("a save that fails: said and kept apart, the server goes on, and the next change saves it all", async () => {
  mkdirSync(at(`${cell}/${TOP}.tmp`)); // the file can't be written
  await label(a, "MINE");
  await until(() => said.length);
  expect(said[0]).toMatch(/couldn't be saved \(E\w+\)\. Your changes are kept in _kb\/local\/unsaved/);
  expect(apart().filter((t) => t.includes("MINE"))).toHaveLength(1);
  expect([disk().includes("FIRST"), disk().includes("MINE")]).toEqual([true, false]);
  await wait(1200);
  expect(said).toHaveLength(1); // not tried again and again
  rmSync(at(`${cell}/${TOP}.tmp`), { recursive: true });
  await label(a, "NEXT");
  await until(() => disk().includes("NEXT"));
  expect(disk()).toContain("MINE");
  await until(() => said.length === 2);
  expect([said[1], apart(), notes]).toEqual([undefined, [], []]);
});

it("the folder is renamed while a save reads what is there: saved in the renamed one, no new folder at the old place", async () => {
  nextSave((s, save) => {
    const look = s.look;
    s.look = (...x) => {
      s.look = look;
      const r = look.call(s, ...x);
      renameSync(at(cell), at(`${cell}-new`));
      return r;
    };
    return save();
  });
  await label(a, "MINE");
  await until(() => disk(`${cell}-new`).includes("MINE"));
  await wait(600);
  expect([existsSync(at(cell)), said, apart()]).toEqual([false, [], []]);
  await label(a, "NEXT");
  await until(() => disk(`${cell}-new`).includes("NEXT"));
  expect(existsSync(at(cell))).toBe(false);
});

it("only the parts list can't be written: the drawing is saved, and nobody is told it isn't", async () => {
  const bom = join(exportsDirOf(at(`${cell}/views/schematic`)), "bom.csv");
  rmSync(bom);
  mkdirSync(bom);
  await label(a, "MINE");
  await until(() => disk().includes("MINE"));
  await wait(600);
  expect([said, apart(), notes]).toEqual([[], [], []]);
});

it("an older version, then the newer one again (git stash and pop): the words go away, one copy is kept, and it stays", async () => {
  const older = elsewhere("OLDER"), saved = (): Record<string, string> => Object.fromEntries(Object.keys(older).map((f) => [f, readFileSync(at(f), "utf8")]));
  await label(a, "MINE");
  await until(() => disk().includes("MINE"));
  await wait(300);
  const mine = saved();
  for (const round of [1, 2]) {
    put(older);
    await until(() => notes.length === 2 * round - 1);
    expect(notes.at(-1)).toMatch(/What was saved here last isn't in it: it is kept in/);
    expect(said.at(-1)).toMatch(/aren't in this cell/);
    put(mine);
    await until(() => notes.length === 2 * round);
    expect(await shown("MINE")).toBe(true);
    expect([said.at(-1), (await a.call("cell.open", { id })).saveProblem]).toEqual([undefined, undefined]);
    expect(apart().filter((t) => t.includes("MINE"))).toHaveLength(1);
  }
}, 30_000);

it("a merge that is given up: the words go away, and the same conflict is said again the next time", async () => {
  const top = `${cell}/${TOP}`, was = disk(), conflict = `<<<<<<< HEAD\n${was}=======\n${elsewhere("PULLED")[top]}>>>>>>> theirs\n`;
  writeFileSync(at(top), conflict);
  await until(() => said.length, 15_000);
  writeFileSync(at(top), was);
  await until(() => said.length === 2);
  expect(said[1]).toBeUndefined();
  expect((await a.call("cell.open", { id })).saveProblem).toBeUndefined();
  writeFileSync(at(top), conflict);
  await until(() => said.length === 3, 15_000);
  expect(said[2]).toMatch(/can't be read now/);
  expect([notes, apart()]).toEqual([[], []]);
}, 40_000);

it("files that keep changing, each time whole: read once, when two looks are the same", async () => {
  const top = `${cell}/${TOP}`, text = elsewhere("PULLED")[top]!;
  for (let i = 0; i < 15; i++) {
    writeFileSync(at(top), text.replaceAll("PULLED", `STEP_${i}_`));
    await wait(100);
  }
  expect(notes).toEqual([]);
  await until(() => notes.length);
  expect(await shown("STEP_14_")).toBe(true);
  await wait(600);
  expect(notes).toHaveLength(1);
});

it("at any moment: what anybody wrote is in the cell or kept apart, and no file is broken", async () => {
  const words: string[] = [], theirs: string[] = [];
  let rnd = 7;
  const next = (k: number) => (rnd = (rnd * 1103515245 + 12345) % 2147483648) % k;
  for (let i = 0; i < 25; i++) {
    if (next(3)) {
      words.push(`W_${i}_`);
      await label(a, `W_${i}_`);
    } else {
      const word = `T_${i}_`, files = elsewhere(word);
      // The other computer's change goes on top of what is there now, as a pull does: what was there stays in it.
      put(files);
      theirs.push(word);
      // Somebody opens the cell again after being told.
      if (next(2)) { await wait(next(500)); await a.call("cell.open", { id }); }
    }
    await wait(next(1100));
  }
  await wait(2500);
  const all = [disk(), ...apart()];
  for (const w of [...words, ...theirs]) expect(all.some((t) => t.includes(w)), w).toBe(true);
  for (const t of all) for (const l of t.trimEnd().split("\n")) expect(() => JSON.parse(l)).not.toThrow();
  for (const w of theirs) expect(disk(), w).toContain(w);
}, 90_000);
