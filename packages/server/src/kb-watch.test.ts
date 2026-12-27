/**
 * What `kbChanged` says of a cell's view folder that comes or goes (batch 49 item 1). The first tests hand the watcher what
 * the system reported, since Node says of a renamed folder sometimes the files in it and sometimes only the folder.
 */
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type KbChange, kbChanges, watchKb } from "./kb-watch.ts";

const VIEWS = "projects/p/arm/views", VIEW = `${VIEWS}/assembly`;
let top: string, root: string, got: KbChange[];
beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), "kb-watch-"));
  root = join(top, "kb");
  got = [];
  for (const v of ["assembly", "3d", "config"]) mkdirSync(join(root, VIEWS, v), { recursive: true });
  writeFileSync(join(root, "projects/p/arm/cell.json"), "{}");
  writeFileSync(join(root, VIEW, "assembly.jsonl"), "");
  writeFileSync(join(root, VIEW, "notes.txt"), "");
  writeFileSync(join(root, VIEWS, "3d/3d.jsonl"), "");
  writeFileSync(join(root, VIEWS, "config/config.jsonl"), "");
});
afterEach(() => rmSync(top, { recursive: true, force: true }));
const away = (rel: string) => renameSync(join(root, rel), join(top, "away")), back = (rel: string) => renameSync(join(top, "away"), join(root, rel));

describe("only the folder is reported", () => {
  /** The one event these reports make. */
  const told = async (...reports: [string, string][]) => {
    const w = kbChanges(root, (c) => got.push(c), 5);
    for (const [kind, p] of reports) w.seen(kind, p);
    await new Promise((r) => setTimeout(r, 60));
    w.stop();
    return got.splice(0);
  };
  const nothing = { created: [], removed: [] };

  it("a view that is gone is named by its own path, and so are all of them", async () => {
    away(VIEW);
    expect(await told(["rename", VIEW])).toEqual([{ paths: [VIEW], items: nothing }]);
    expect(await told(["rename", VIEW.replaceAll("/", "\\")])).toEqual([{ paths: [VIEW], items: nothing }]);
    back(VIEW);
    away(VIEWS);
    expect(await told(["rename", VIEWS])).toEqual([{ paths: [VIEWS], items: nothing }]);
  });
  it("one that comes is named with the model files in it, whatever kind of view it is", async () => {
    expect(await told(["rename", VIEW])).toEqual([{ paths: [VIEW, `${VIEW}/assembly.jsonl`], items: nothing }]);
    expect(await told(["rename", `${VIEWS}/config`])).toEqual([{ paths: [`${VIEWS}/config`], items: nothing }]);
    expect((await told(["rename", VIEWS]))[0]!.paths).toEqual([VIEWS, `${VIEWS}/3d/3d.jsonl`, `${VIEW}/assembly.jsonl`]);
  });
  it("a change in a view's folder isn't its coming (Windows reports one for every file)", async () => {
    expect((await told(["change", VIEW])).flatMap((c) => c.paths)).toEqual([]);
  });
  it("another folder that is gone says nothing, and a cell that is gone is a cell removed", async () => {
    expect(await told(["rename", "projects/p/arm/firmware"])).toEqual([]);
    const w = kbChanges(root, (c) => got.push(c), 5);
    away("projects/p/arm");
    w.seen("rename", "projects/p/arm");
    await new Promise((r) => setTimeout(r, 60));
    w.stop();
    expect(got).toEqual([{ paths: ["projects/p/arm"], items: { created: [], removed: ["projects/p/arm"] } }]);
  });
  it("after lost events each cell's views may have changed", async () => {
    const w = kbChanges(root, (c) => got.push(c), 5);
    away(VIEW);
    w.lost();
    await new Promise((r) => setTimeout(r, 60));
    w.stop();
    expect(got[0]!.paths).toContain(VIEWS);
  });
});

it("a real rename away and back is heard", async () => {
  const stop = watchKb(root, (c) => got.push(c), { quietMs: 20 });
  try {
    const heard = () => got.some((c) => c.paths.includes(VIEW));
    await new Promise((r) => setTimeout(r, 200)); // the watch is up
    away(VIEW);
    await expect.poll(heard, { timeout: 5000 }).toBe(true);
    got.length = 0;
    back(VIEW);
    await expect.poll(() => got.some((c) => c.paths.includes(VIEW) && c.paths.includes(`${VIEW}/assembly.jsonl`)), { timeout: 5000 }).toBe(true);
  } finally {
    stop();
  }
});
