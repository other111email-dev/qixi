/**
 * kbSchemaVersion → 22 (Qixi Q0577, Q0578) on made-up knowledge bases in the old layout: every cell's folder gets the
 * ending .cell and nothing else moves; text that names one follows, history, chats and the shared library's hash-checked
 * files stay as written, and the old path and the id still find the cell; backups first; idempotent; crash-safe; a dry
 * run writes nothing; a link and a taken name are left and said.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { cellIndex, findCellByRef, invalidateCellIndex, moveCell } from "./cell-index.ts";
import { rewritePaths } from "./cell-layout.ts";
import { migrateKbV22, V22_BACKUP } from "./kb-v22.ts";
import { findItemDir, itemDirMap, listProjects, newItemPath, projectFolderParts } from "./projects.ts";

const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const has = (kb: string, rel: string) => existsSync(join(kb, rel));
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  invalidateCellIndex();
});
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const n of readdirSync(join(root, rel))) {
      const r = rel ? `${rel}/${n}` : n;
      if (statSync(join(root, r)).isDirectory()) walk(r);
      else out[r] = createHash("md5").update(readFileSync(join(root, r))).digest("hex");
    }
  };
  walk("");
  return out;
}
const cell = (id: string, body = "") => `---\nid: ${id}\nkind: cell\nschemaVersion: 3\ntitle: ${id}\n---\n\n# ${id}\n${body}`;
const lib = (name: string) => `---\nformat: zhinu-library\nschemaVersion: 9\nid: library-${name}\nkind: library\nname: ${name}\ntitle: ${name}\n---\n`;

/** The old layout: two projects, one with two cells, a library of one's own and the shared one, history and a chat. */
function makeKb(): string {
  const kb = mkdtempSync(join(tmpdir(), "kb-v22-"));
  dirs.push(kb);
  put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 21 }));
  put(kb, "projects/blink/README.md", "# blink\n\nSee [the board](blink/README.md).\n");
  put(kb, "projects/blink/blink/README.md", cell("blink"));
  put(kb, "projects/robot/README.md", "My robot, in projects/robot/arm.\n");
  put(kb, "projects/robot/arm/README.md", cell("arm", "\nDriven by [the driver](../driver/README.md), not ../driverless.\n"));
  put(kb, "projects/robot/driver/README.md", cell("driver"));
  put(kb, "projects/robot/driver/views/3d/3d.jsonl", `${JSON.stringify({ path: "projects/robot/driver/views/3d/imported/a.step", near: "projects/robot/driver-old/x" })}\n`);
  put(kb, "projects/robot/driver/history/2026-12.jsonl", `${JSON.stringify({ what: "made projects/robot/driver" })}\n`);
  put(kb, "chat/chats/c1.jsonl", `${JSON.stringify({ text: "look at projects/blink/blink" })}\n`);
  put(kb, "libraries/parts/README.md", lib("parts"));
  put(kb, "libraries/parts/R1206/README.md", cell("parts-r1206"));
  put(kb, "libraries/shared/README.md", lib("shared"));
  put(kb, "libraries/shared/LM358/README.md", cell("shared-lm358", "\nIn libraries/shared/LM358.\n"));
  return kb;
}

it("gives every cell's folder the ending, moves nothing else, and the old path still finds it", () => {
  const kb = makeKb(), r = migrateKbV22(kb, { now: "2027-01-01T12:00:00.000Z" });
  expect(r.moved.map((m) => m.to).sort()).toEqual(["libraries/parts/R1206.cell", "libraries/shared/LM358.cell", "projects/blink/blink.cell", "projects/robot/arm.cell", "projects/robot/driver.cell"]);
  expect(JSON.parse(read(kb, "_kb/kb.json"))).toMatchObject({ kbSchemaVersion: 22 });
  expect(read(kb, "projects/blink/README.md")).toContain("](blink.cell/README.md)");
  expect(read(kb, "projects/robot/README.md")).toContain("projects/robot/arm.cell.");
  expect(read(kb, "projects/robot/arm.cell/README.md")).toContain("](../driver.cell/README.md), not ../driverless");
  expect(JSON.parse(read(kb, "projects/robot/driver.cell/views/3d/3d.jsonl"))).toEqual({ path: "projects/robot/driver.cell/views/3d/imported/a.step", near: "projects/robot/driver-old/x" });
  // What happened stays as it was written, and so do files checked by their hash.
  expect(read(kb, "projects/robot/driver.cell/history/2026-12.jsonl")).toContain("made projects/robot/driver\"");
  expect(read(kb, "chat/chats/c1.jsonl")).toContain("projects/blink/blink\"");
  expect(read(kb, "libraries/shared/LM358.cell/README.md")).toContain("In libraries/shared/LM358.\n");
  expect(read(kb, `${V22_BACKUP}/projects/blink/README.md`)).toContain("](blink/README.md)");
  expect(has(kb, r.record!)).toBe(true);
  for (const ref of ["projects/robot/driver", "projects/robot/driver.cell", "driver"]) expect(findCellByRef(kb, ref)?.dir).toBe("projects/robot/driver.cell");
  const after = snapshot(kb);
  expect(migrateKbV22(kb).already).toBe(true);
  expect(snapshot(kb)).toEqual(after);
});

it("a dry run writes nothing, and a crash at any point is finished by the next run", () => {
  const plain = makeKb();
  const before = snapshot(plain);
  expect(migrateKbV22(plain, { dryRun: true }).moved).toHaveLength(5);
  expect(snapshot(plain)).toEqual(before);
  migrateKbV22(plain, { now: "2027-01-01T12:00:00.000Z" });
  const done = (kb: string) => Object.fromEntries(Object.entries(snapshot(kb)).filter(([p]) => !p.startsWith("_kb/")));
  let cut = 0;
  for (let n = 0; n < 40; n++) {
    const kb = makeKb();
    try {
      migrateKbV22(kb, { _crashAfter: n });
      break;
    } catch {
      cut++;
    }
    invalidateCellIndex();
    migrateKbV22(kb);
    expect(done(kb), `cut after ${n}`).toEqual(done(plain));
  }
  expect(cut).toBeGreaterThan(5);
});

it("leaves a link and a cell whose new name is taken, and says so", () => {
  const kb = makeKb(), out = mkdtempSync(join(tmpdir(), "kb-v22-out-"));
  dirs.push(out);
  put(out, "README.md", cell("outside"));
  symlinkSync(out, join(kb, "projects/robot/outside"));
  put(kb, "projects/robot/arm.cell/notes.txt", "mine");
  const r = migrateKbV22(kb);
  expect(r.notes.join("\n")).toMatch(/projects\/robot\/outside: reached through a symbolic link/);
  expect(r.notes.join("\n")).toMatch(/projects\/robot\/arm: left as it is, because projects\/robot\/arm\.cell is there already/);
  expect([has(kb, "projects/robot/outside/README.md"), has(out, "README.md"), read(kb, "projects/robot/arm.cell/notes.txt")]).toEqual([true, true, "mine"]);
});

it("cells straight under projects/ and in folders of one's own, to any depth; never a cell in a cell", () => {
  const kb = makeKb();
  migrateKbV22(kb);
  put(kb, "projects/lone.cell/README.md", cell("lone"));
  put(kb, "projects/lone.cell/inside.cell/README.md", cell("inside"));
  put(kb, "projects/robot/boards/rev2/main.cell/README.md", cell("main"));
  invalidateCellIndex();
  expect(cellIndex(kb).filter((c) => c.top === "projects").map((c) => c.dir).sort()).toEqual(["projects/blink/blink.cell", "projects/lone.cell", "projects/robot/arm.cell", "projects/robot/boards/rev2/main.cell", "projects/robot/driver.cell"]);
  const list = listProjects(kb);
  expect(list.map((p) => p.folder).sort()).toEqual(["blink", "lone.cell", "robot"]);
  expect(list.find((p) => p.folder === "robot")!.dirs).toContain("projects/robot/boards/rev2/main.cell");
  expect(newItemPath(kb, "servo")).toBe("projects/servo.cell");
});

const inProjects = (kb: string) => {
  invalidateCellIndex();
  return cellIndex(kb).filter((c) => c.top === "projects").map((c) => c.dir).sort();
};

it("a name that begins another's is never taken for it, in any script, and nothing is rewritten twice", () => {
  const kb = makeKb();
  const all = ["电机", "电机座", "amp", "amp 2", "amp+", "amp(old)"];
  for (const [i, n] of all.entries()) put(kb, `projects/p/${n}/README.md`, cell(`c${i}`));
  put(kb, "projects/p/amp notes/x.txt", "x");
  put(kb, "projects/p/README.md", `${all.map((n) => `projects/p/${n}/README.md\nprojects/p/${n}`).join("\n")}\nprojects/p/amp notes/x.txt\nSee projects/p/amp. And projects/p/ampere.\n`);
  put(kb, "README.md", "[two](projects/p/amp%202/README.md), [one](projects/p/amp/README.md), 看projects/p/电机的说明\n");
  migrateKbV22(kb);
  expect(read(kb, "README.md")).toBe("[two](projects/p/amp%202.cell/README.md), [one](projects/p/amp.cell/README.md), 看projects/p/电机.cell的说明\n");
  expect(read(kb, "projects/p/README.md")).toBe(`${all.map((n) => `projects/p/${n}.cell/README.md\nprojects/p/${n}.cell`).join("\n")}\nprojects/p/amp notes/x.txt\nSee projects/p/amp.cell. And projects/p/ampere.\n`);
  for (const n of all) expect(has(kb, `projects/p/${n}.cell/README.md`)).toBe(true);
  // What was put in isn't matched again.
  expect(rewritePaths("projects/a projects/b", new Map([["projects/a", "projects/b"], ["projects/b", "projects/c"]]))).toBe("projects/b projects/c");
});

it("a folder of one's own called hardware, mechanical or history hides no cell, and isn't made one", () => {
  const kb = makeKb();
  put(kb, "projects/bot/v2/arm.cell/README.md", cell("bot-arm"));
  put(kb, "projects/bot/v2/hardware/main.cell/README.md", cell("bot-main"));
  put(kb, "projects/tools/mechanical/jig.cell/README.md", cell("jig"));
  put(kb, "projects/production/line.cell/README.md", cell("line"));
  put(kb, "projects/history/radio/README.md", cell("radio"));
  put(kb, "projects/old/amp/hardware/project.json", "{}");
  migrateKbV22(kb);
  const dirs = inProjects(kb);
  for (const d of ["projects/bot/v2/arm.cell", "projects/bot/v2/hardware/main.cell", "projects/tools/mechanical/jig.cell", "projects/production/line.cell", "projects/history/radio.cell", "projects/old/amp.cell"]) expect(dirs).toContain(d);
  expect(["bot", "tools"].map((n) => has(kb, `projects/${n}`))).toEqual([true, true]);
  // A project may be called so; a folder inside one, where cells aren't looked for, may not, nor one that would end as a cell's.
  expect(projectFolderParts("Production")).toBeDefined();
  for (const n of ["robot/history", "robot/Views", "Solar.Cell"]) expect(projectFolderParts(n), n).toBeUndefined();
  // One that is there already under such a name still takes cells.
  put(kb, "projects/Solar.Cell/x.cell/README.md", cell("x"));
  invalidateCellIndex();
  expect(newItemPath(kb, "y", { project: "Solar.Cell" })).toBe("projects/Solar.Cell/y.cell");
});

it("a project without a README, with a folder of files called hardware or views, is never made a cell", () => {
  const kb = makeKb();
  put(kb, "projects/bot/hardware/bom.csv", "a,b");
  put(kb, "projects/bot/arm2/README.md", cell("arm2"));
  put(kb, "projects/cam/views/front.png", "x");
  put(kb, "projects/cam/boards/main2/README.md", cell("main2"));
  put(kb, "projects/parts-list/hardware/bom.csv", "a,b"); // no cell in it at all
  put(kb, "projects/bot/web/views/index.html", "x");
  put(kb, "projects/bot/src/deep/views/layout/x.html", "x");
  put(kb, "projects/older/_project.json", JSON.stringify({ id: "project-older", kind: "project" }));
  put(kb, "projects/older/hardware/project.json", "{}");
  migrateKbV22(kb);
  expect(["bot/hardware/bom.csv", "bot/arm2.cell/README.md", "cam/views/front.png", "cam/boards/main2.cell/README.md", "parts-list/hardware/bom.csv", "bot/web/views/index.html", "bot/src/deep/views/layout/x.html", "older/hardware/project.json"].filter((f) => !has(kb, `projects/${f}`))).toEqual([]);
  expect(inProjects(kb)).toEqual(expect.arrayContaining(["projects/bot/arm2.cell", "projects/cam/boards/main2.cell"]));
  // A cell made further down later isn't hidden by what the folder was taken for before.
  put(kb, "projects/pics/set/views/3d/3d.jsonl", "");
  expect(inProjects(kb)).toContain("projects/pics/set");
  put(kb, "projects/pics/set/b/deep.cell/README.md", cell("deep"));
  expect(inProjects(kb)).toContain("projects/pics/set/b/deep.cell");
});

it("a cell moves out of a project of its own name, and a lone cell doesn't answer for a folder of its name", () => {
  const kb = makeKb();
  migrateKbV22(kb);
  put(kb, "projects/blink/notes.txt", "mine");
  expect(moveCell(kb, "blink", ".").to).toBe("projects/blink.cell");
  expect(read(kb, "projects/blink/notes.txt")).toBe("mine");
  put(kb, "projects/blink/button.cell/README.md", cell("button"));
  invalidateCellIndex();
  expect(findCellByRef(kb, "projects/blink/button")?.id).toBe("button");
  expect(findCellByRef(kb, "projects/blink.cell/README.md")?.id).toBe("blink");
  // The folder gone, an old path into it still means the cell it named, or none: never the lone one.
  moveCell(kb, "button", "robot");
  rmSync(join(kb, "projects/blink"), { recursive: true });
  invalidateCellIndex();
  for (const p of ["projects/blink/button", "projects/blink/button/views/schematic", "projects/blink/button.cell"]) expect(findCellByRef(kb, p)?.id, p).toBe("button");
  expect(findCellByRef(kb, "projects/blink/other/views/schematic")?.id).not.toBe("blink");
  expect(findCellByRef(kb, "projects/blink/views/schematic")?.id).toBe("blink");
});

it("X.cell stands before a plain X beside it", () => {
  const kb = makeKb();
  put(kb, "projects/robot/arm.cell/README.md", cell("arm-new"));
  migrateKbV22(kb);
  invalidateCellIndex();
  expect(findItemDir(kb, "arm")).toBe(join(kb, "projects/robot/arm.cell"));
  expect(itemDirMap(kb).get("arm")).toBe(join(kb, "projects/robot/arm.cell"));
});

it("a README whose front matter can't be read stops nothing and hides no cell", () => {
  const kb = makeKb(), broken = "---\n<<<<<<< ours\nid: a\nkind: cell\n=======\nid: b: c\n>>>>>>> theirs\n---\n";
  put(kb, "projects/robot/gear/README.md", broken);
  put(kb, "projects/robot/notes/README.md", "---\ntitle: a: b\n---\n");
  migrateKbV22(kb);
  put(kb, "projects/robot/wheel.cell/README.md", "---\ntitle: a: b\n---\n");
  expect(inProjects(kb)).toEqual(["projects/blink/blink.cell", "projects/robot/arm.cell", "projects/robot/driver.cell", "projects/robot/gear.cell", "projects/robot/wheel.cell"]);
});
