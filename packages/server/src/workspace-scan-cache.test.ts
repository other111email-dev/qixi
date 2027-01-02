/**
 * Batch 41 z1: scanWorkspace keeps what it read of each design folder while that folder's files are unchanged (the
 * cache rule, docs/batch-41.md): bounded by the design folders the last scan found, a change or a removal seen by
 * the next scan, safe to drop.
 */
import { mkdirSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readFirstLine, setRacyWindowMs } from "@zhinu/kb-host";
import { designDir, forgetScan, scanCacheSize, scanWorkspace, sourceCacheSize } from "./workspace.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    forgetScan(d);
    rmSync(d, { recursive: true, force: true });
  }
});

/** A knowledge base with cells of the person's own (v25 schematic.jsonl, header line first). */
function kb(names: string[]) {
  const root = mkdtempSync(join(tmpdir(), "zhinu-scan-"));
  dirs.push(root);
  mkdirSync(join(root, "_kb"), { recursive: true });
  writeFileSync(join(root, "_kb", "config.json"), "{}");
  for (const n of names) design(root, n, n);
  return root;
}
function design(root: string, folder: string, name: string, body = "") {
  const dir = join(root, "projects", folder, folder, "views", "schematic");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "schematic.jsonl"), `${JSON.stringify({ kind: "schematic", schemaVersion: 31, name, root: `${folder}.kicad_sch` })}\n${body}`);
  return dir;
}

describe("scanWorkspace's kept reads (batch 41 z1)", () => {
  it("keeps one entry per design folder found, and gives the same answer from it", () => {
    const root = kb(["amp", "filter", "psu"]);
    const first = scanWorkspace(root);
    expect(first.map((d) => d.id).sort()).toEqual(["my/amp", "my/filter", "my/psu"]);
    expect(scanCacheSize(root)).toBe(3);
    expect(scanWorkspace(root)).toEqual(first);
    expect(scanCacheSize(root)).toBe(3);
  });

  it("finds a cell in a folder of one's own, whatever that is called (Qixi Q0577)", () => {
    const root = kb([]);
    for (const at of ["projects/robot/board/main.cell", "projects/sim/filter.cell"]) {
      mkdirSync(join(root, at, "views/schematic"), { recursive: true });
      writeFileSync(join(root, at, "views/schematic/schematic.jsonl"), `${JSON.stringify({ kind: "schematic", schemaVersion: 31, name: "x", root: "x.kicad_sch" })}\n`);
    }
    expect(scanWorkspace(root).map((d) => d.id).sort()).toEqual(["my/filter", "my/main"]);
  });

  it("sees a changed design (its name in the header) at the next scan", () => {
    const root = kb(["amp"]);
    expect(scanWorkspace(root)[0]!.name).toBe("amp");
    design(root, "amp", "amplifier stage");
    expect(scanWorkspace(root)[0]!.name).toBe("amplifier stage");
  });

  it("sees a cell's README saying it is a KiCad copy at the next scan", () => {
    const root = kb(["amp"]);
    expect(scanWorkspace(root)[0]!.own).toBe(true);
    writeFileSync(join(root, "projects", "amp", "amp", "README.md"), "---\nid: amp\nkind: cell\nimportedFrom:\n  id: demo/amp\n---\n");
    const [d] = scanWorkspace(root);
    expect(d!.id).toBe("demo/amp");
    expect(d!.own).toBe(false);
  });

  it("drops a removed design's entry, and finds a new one", () => {
    const root = kb(["amp", "filter"]);
    scanWorkspace(root);
    rmSync(join(root, "projects", "filter"), { recursive: true });
    design(root, "mixer", "mixer");
    expect(scanWorkspace(root).map((d) => d.id).sort()).toEqual(["my/amp", "my/mixer"]);
    expect(scanCacheSize(root)).toBe(2);
  });

  // Review rb of z1: the cases the brief named that the tests above don't.
  it("keeps each knowledge base apart: one's change or removal never shows in another's answer", () => {
    const a = kb(["amp"]);
    const b = kb(["amp"]);
    expect(scanWorkspace(a)[0]!.dir.startsWith(a)).toBe(true);
    expect(scanWorkspace(b)[0]!.dir.startsWith(b)).toBe(true);
    design(a, "amp", "only in a");
    rmSync(join(b, "projects"), { recursive: true });
    expect(scanWorkspace(a).map((d) => d.name)).toEqual(["only in a"]);
    expect(scanWorkspace(b)).toEqual([]);
    expect(scanCacheSize(a)).toBe(1);
    expect(scanCacheSize(b)).toBe(0);
  });

  it("sees a renamed cell folder at once (its new id and folder, the old entry dropped)", () => {
    const root = kb(["amp"]);
    expect(scanWorkspace(root).map((d) => d.id)).toEqual(["my/amp"]);
    renameSync(join(root, "projects", "amp", "amp"), join(root, "projects", "amp", "preamp"));
    const after = scanWorkspace(root);
    expect(after.map((d) => d.id)).toEqual(["my/preamp"]);
    expect(after[0]!.dir).toContain("preamp");
    expect(scanCacheSize(root)).toBe(1);
  });

  it("sees a rewrite of the same size (another program, a git checkout, an undo)", () => {
    const root = kb(["amp"]);
    expect(scanWorkspace(root)[0]!.name).toBe("amp");
    design(root, "amp", "pma"); // same length, so the same file size
    expect(scanWorkspace(root)[0]!.name).toBe("pma");
  });

  // Batch 41 fx4: file times move in clock ticks (4 ms here, HZ=250), so a rewrite of the same size often keeps every
  // stamp. These two make such a rewrite on purpose (retrying until the stamps match) instead of by chance.
  const sameStampRewrite = (root: string, folder: string, name: string) => {
    const f = join(design(root, folder, folder), "schematic.jsonl");
    const sig = () => { const s = statSync(f); return `${s.size}:${s.mtimeMs}:${s.ctimeMs}:${s.ino}`; };
    for (let i = 0; i < 1000; i++) {
      const was = sig();
      scanWorkspace(root);
      design(root, folder, name);
      if (sig() === was) return true;
      design(root, folder, folder);
    }
    return false;
  };
  // Linux 6.13 and later give a file a finer time once its last one was looked at (multigrain timestamps), so there a
  // rewrite after a look always shows and no such pair can be made: GitHub's machines (batch 46). Then the times alone must do.
  it("sees a same-size rewrite that kept size, both times and inode (git's racy rule), or that a finer clock tells apart", () => {
    const root = kb(["amp"]);
    if (!sameStampRewrite(root, "amp", "pma")) design(root, "amp", "pma");
    expect(scanWorkspace(root)[0]!.name).toBe("pma");
  });
  it("without the racy window the kept read is used (and would be stale), so the window is what saves it; with a finer clock it isn't stale", () => {
    const was = setRacyWindowMs(0);
    try {
      const root = kb(["amp"]);
      const same = sameStampRewrite(root, "amp", "pma");
      if (!same) { scanWorkspace(root); design(root, "amp", "pma"); }
      expect(scanWorkspace(root)[0]!.name).toBe(same ? "amp" : "pma");
    } finally {
      setRacyWindowMs(was);
    }
  });

  it("sees a KiCad copy cut loose (linked: false in its README) at the next scan", () => {
    const root = kb(["amp"]);
    const readme = join(root, "projects", "amp", "amp", "README.md");
    writeFileSync(readme, "---\nid: amp\nkind: cell\nimportedFrom:\n  id: demo/amp\n---\n");
    expect(scanWorkspace(root)[0]!.linked).toBe(true);
    writeFileSync(readme, "---\nid: amp\nkind: cell\nimportedFrom:\n  id: demo/amp\n  linked: false\n---\n");
    expect(scanWorkspace(root)[0]!.linked).toBe(false);
  });

  it("a caller's change to the list it got doesn't reach the next scan", () => {
    const root = kb(["amp"]);
    scanWorkspace(root)[0]!.name = "changed by a caller";
    expect(scanWorkspace(root)[0]!.name).toBe("amp");
  });

  it("is safe to drop: the next scan reads the files again", () => {
    const root = kb(["amp"]);
    scanWorkspace(root);
    forgetScan(root);
    expect(scanCacheSize(root)).toBe(0);
    expect(scanWorkspace(root).map((d) => d.id)).toEqual(["my/amp"]);
  });
});

describe("a KiCad copy not saved yet (designDir's look through the cells' READMEs, batch 41 z1)", () => {
  const copy = (root: string, folder: string, id: string) => {
    const cell = join(root, "projects", folder, folder);
    mkdirSync(join(cell, "views", "schematic"), { recursive: true });
    writeFileSync(join(cell, "README.md"), `---\nid: ${folder}\nkind: cell\nimportedFrom:\n  id: ${id}\n---\n`);
    return join(cell, "views", "schematic");
  };
  it("finds it, keeps no more than the folders it looked at, and sees a changed README", () => {
    const root = kb(["amp", "filter"]);
    const dir = copy(root, "video", "demo/video");
    expect(designDir(root, "demo/video")).toBe(dir);
    const kept = sourceCacheSize(root);
    expect(kept).toBeGreaterThan(0);
    expect(designDir(root, "demo/video")).toBe(dir);
    expect(sourceCacheSize(root)).toBe(kept);
    // The README now says it's a copy of something else: no longer found as demo/video.
    writeFileSync(join(root, "projects", "video", "video", "README.md"), "---\nid: video\nkind: cell\nimportedFrom:\n  id: demo/other\n---\n");
    expect(designDir(root, "demo/video")).toBeUndefined();
    expect(designDir(root, "demo/other")).toBe(dir);
    rmSync(join(root, "projects", "video"), { recursive: true });
    expect(designDir(root, "demo/other")).toBeUndefined();
    expect(sourceCacheSize(root)).toBeLessThanOrEqual(kept);
  });
});

describe("readFirstLine (a design's header without reading the whole file)", () => {
  const file = (text: string | Buffer) => {
    const d = mkdtempSync(join(tmpdir(), "zhinu-line-"));
    dirs.push(d);
    writeFileSync(join(d, "f"), text);
    return join(d, "f");
  };
  it("reads up to the newline, across its chunks and a character split between them", () => {
    const long = `${"x".repeat(16 * 1024 - 1)}é${"y".repeat(20_000)}`;
    expect(readFirstLine(file(`${long}\nrest\n`))).toBe(long);
    expect(readFirstLine(file("head\n".concat("z".repeat(100_000))))).toBe("head");
  });
  it("a file with no newline is its first line; an empty one is empty", () => {
    expect(readFirstLine(file("only"))).toBe("only");
    expect(readFirstLine(file(""))).toBe("");
  });
});
