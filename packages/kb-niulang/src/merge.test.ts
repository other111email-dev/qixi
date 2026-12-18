/**
 * Bringing Niulang's demo knowledge base into the shared workspace (Zhinü D0251, D0253), on throwaway
 * copies shaped like Ben's: a Zhinü workspace that has the ecc83-pp design in projects/ecc83-pp/ecc83-pp/hardware,
 * and Niulang's ecc83-kb with its items, one of them in the same product folder.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { migrateCellFiles, relKey } from "@zhinu/kb-host";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { readCellReadme } from "@zhinu/kb";
import { makeHandlers } from "./handlers.ts";
import { loadNiulang } from "./kb.ts";
import { formatMerge, mergeIntoWorkspace, mergesOf, planMerge, trashMerged } from "./merge.ts";

const FIXTURE = join(import.meta.dirname, "../../../fixtures/niulang/ecc83-kb");

function tree(root: string, dir = root): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of readdirSync(dir)) {
    const abs = join(dir, n);
    if (statSync(abs).isDirectory()) Object.assign(out, tree(root, abs));
    else out[relKey(root, abs)] = readFileSync(abs, "base64");
  }
  return out;
}

/**
 * Make the copy of Niulang's knowledge base look as it did before D0467: item.json files (the identity the
 * kbSchemaVersion 6 fixture keeps in each cell's README front matter, Qixi Q0008) and an item-only ownership rule.
 */
function beforeCells(old: string): string[] {
  const d0 = loadNiulang(old);
  const dirs = [...d0.items.values()].map((i) => i.dir);
  for (const it of d0.items.values()) {
    const { id, title, partNumber, revision, cellKind, children } = it.value;
    const v1 = { id, kind: "item", schemaVersion: 1, is: { item: id }, title, ...(partNumber ? { partNumber } : {}), ...(revision ? { revision } : {}), itemKind: cellKind, children: children.map(({ cell, ...c }) => ({ item: cell, ...c })) };
    writeFileSync(join(old, it.dir, "item.json"), `${JSON.stringify(v1, null, 2)}\n`);
    writeFileSync(join(old, it.dir, "README.md"), readCellReadme(readFileSync(join(old, it.file), "utf8"))!.body);
  }
  const own = join(old, "_kb/ownership.md");
  writeFileSync(own, readFileSync(own, "utf8").replace('kinds: [cell, item]\n    home: ["projects/*/*/README.md", "libraries/*/*/README.md"]', 'kinds: [item]\n    home: ["projects/**/item.json"]'));
  return dirs;
}

function setup() {
  const base = mkdtempSync(join(tmpdir(), "niulang-merge-"));
  const old = join(base, "Niulang Designs", "ecc83-kb");
  cpSync(FIXTURE, old, { recursive: true });
  const ws = join(base, "Zhinu Designs");
  const w = (rel: string, text: string) => {
    mkdirSync(join(ws, rel, ".."), { recursive: true });
    writeFileSync(join(ws, rel), text);
  };
  w("_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 2, name: "Zhinu Designs" }, null, 2) + "\n");
  // Zhinü's ownership: Niulang's without its mechanical rules (as in Ben's two workspaces on 2026-11-26).
  const own = readFileSync(join(FIXTURE, "_kb/ownership.md"), "utf8").split("\n");
  const at = own.findIndex((l) => l.includes("kinds: [cell, item]"));
  w("_kb/ownership.md", [...own.slice(0, at), ...own.slice(at + 9)].join("\n"));
  w("_kb/index/nodes.jsonl", "{}\n");
  w("README.md", "# Zhinu Designs\n");
  w("projects/ecc83-pp/ecc83-pp/hardware/project.json", "{}\n");
  w("projects/ecc83-pp/ecc83-pp/knowledge/facts.json", "[]\n");
  return { old, ws };
}

describe("merging Niulang's knowledge base into the shared workspace", () => {
  it("a dry run says what it would do and writes nothing", () => {
    const { old, ws } = setup();
    const before = tree(ws);
    const r = mergeIntoWorkspace(old, ws, { by: "Ben", dryRun: true });
    expect(r.record).toBeUndefined();
    expect(tree(ws)).toEqual(before);
    expect(r.steps.find((s) => s.path === "projects/ecc83-pp/ecc83-pp/README.md")?.action).toBe("copy");
    expect(formatMerge(r.steps, { dryRun: true })).toMatch(/^Would copy \d+ file\(s\)/);
  });

  it("copies the items into the workspace, beside the Zhinü design, and leaves the old folder as it was", () => {
    const { old, ws } = setup();
    const oldBefore = tree(old);
    const zhinuBefore = tree(ws);
    const r = mergeIntoWorkspace(old, ws, { by: "Ben", now: () => "2026-11-26T17:00:00.000Z" });
    // The old folder: untouched.
    expect(tree(old)).toEqual(oldBefore);
    // Niulang's items and STEP files are in the workspace; ecc83-pp's item sits beside its Zhinü design.
    for (const p of ["projects/ecc83-pp/ecc83-pp/README.md", "projects/ecc83-pp/ecc83-pp/views/layout/derived/board.step.json", "projects/ecc83-pp/ecc83-pp/knowledge/knowledge.jsonl", "projects/ecc83-pp/ecc83-in-enclosure/README.md"]) {
      // ecc83-pp's board STEP is generated with kicad-cli and git-ignored (fixtures/niulang/.gitignore): absent on a fresh checkout.
      if (p.includes("/derived/") && !existsSync(join(old, p))) continue;
      expect(readFileSync(join(ws, p))).toEqual(readFileSync(join(old, p)));
    }
    // Zhinü's files: the same bytes as before (ownership.md aside, below).
    for (const [p, b] of Object.entries(zhinuBefore)) if (p !== "_kb/ownership.md") expect(tree(ws)[p], p).toBe(b);
    // The derived index isn't copied; the workspace keeps its name.
    expect(r.steps.filter((s) => s.path.startsWith("_kb/index/")).every((s) => s.action === "derived")).toBe(true);
    expect(JSON.parse(readFileSync(join(ws, "_kb/kb.json"), "utf8")).name).toBe("Zhinu Designs");
    // Ownership gains the mechanical rules; the earlier one is kept beside it.
    expect(readFileSync(join(ws, "_kb/ownership.md"), "utf8")).toMatch(/kinds: \[cell, item\]/);
    expect(readFileSync(join(ws, "_kb/ownership.md.before-niulang"), "utf8")).toBe(zhinuBefore["_kb/ownership.md"] && Buffer.from(zhinuBefore["_kb/ownership.md"]!, "base64").toString());
    // A clash: copied beside, listed.
    expect(r.steps.find((s) => s.path === "README.md")).toEqual({ path: "README.md", action: "conflict", to: "README.md.from-niulang" });
    expect(readFileSync(join(ws, "README.md"), "utf8")).toBe("# Zhinu Designs\n");
    expect(formatMerge(r.steps, { record: r.record! })).toMatch(/README\.md differs from the workspace's: copied beside it as README\.md\.from-niulang/);
    // The record.
    expect(r.record).toBe("_kb/migrations/niulang-merge-2026-11-26T17-00-00-000Z.json");
    expect(mergesOf(old, ws)[0]).toMatchObject({ schemaVersion: 2, by: "Ben", at: "2026-11-26T17:00:00.000Z" });

    // Niulang reads its items from the shared workspace.
    return makeHandlers(ws)["items.list"]({}).then((items) => {
      expect(items.map((i) => i.id)).toEqual(expect.arrayContaining(["ecc83-pp", "ecc83-enclosure", "ecc83-in-enclosure"]));
    });
  });

  it("merging again copies nothing new; the old folder goes to the trash only when asked, and only if it's all there", () => {
    const { old, ws } = setup();
    const trashed: string[] = [];
    expect(() => trashMerged(old, ws, (p) => trashed.push(p))).toThrow(/No merge .* is recorded/);
    mergeIntoWorkspace(old, ws, { by: "Ben", now: () => "2026-11-26T17:00:00.000Z" });
    const again = planMerge(old, ws);
    expect(again.filter((s) => s.action === "copy" || s.action === "conflict")).toEqual([]);

    // Something changed in the workspace copy since: refuse.
    const item = join(ws, "projects/ecc83-pp/ecc83-pp/README.md");
    const kept = readFileSync(item);
    writeFileSync(item, "{}");
    expect(() => trashMerged(old, ws, (p) => trashed.push(p))).toThrow(/isn't the same .* nothing was moved to the trash/);
    writeFileSync(item, kept);
    // A new file in the old folder since the merge: refuse.
    writeFileSync(join(old, "projects/new.md"), "x");
    expect(() => trashMerged(old, ws, (p) => trashed.push(p))).toThrow(/has files the merge didn't copy/);
    mergeIntoWorkspace(old, ws, { by: "Ben", now: () => "2026-11-26T17:05:00.000Z" });
    expect(trashMerged(old, ws, (p) => trashed.push(p))).toEqual({ trashed: old });
    expect(trashed).toEqual([old]);
    expect(existsSync(old)).toBe(true); // the stand-in trash moved nothing; the real one is `gio trash`
  });

  it("a knowledge base from before D0467 goes in as cell.json and the cell ownership rule, with no clashes (D0467)", () => {
    const { old, ws } = setup();
    const dirs = beforeCells(old);
    const r = mergeIntoWorkspace(old, ws, { by: "Ben", now: () => "2026-12-05T10:00:00.000Z" });
    const board = r.steps.find((s) => s.path === "projects/ecc83-pp/ecc83-pp/item.json");
    expect(board).toMatchObject({ action: "copy", at: "projects/ecc83-pp/ecc83-pp/cell.json" });
    expect(r.steps.filter((s) => s.action === "conflict").map((s) => s.path)).toEqual(["README.md"]); // the workspace's own README, as in the merge above
    expect(r.steps.find((s) => s.path === "_kb/ownership.md")?.action).toBe("extended");
    for (const d of dirs) {
      expect(existsSync(join(ws, d, "item.json"))).toBe(false);
      expect(JSON.parse(readFileSync(join(ws, d, "cell.json"), "utf8"))).toMatchObject({ kind: "cell", schemaVersion: 2 });
    }
    expect(readFileSync(join(ws, "_kb/ownership.md"), "utf8")).toContain('kinds: [cell, item]\n    home: ["projects/**/cell.json", "projects/**/item.json"]');
    // Merging again finds everything there.
    expect(planMerge(old, ws).filter((s) => s.action === "copy" || (s.action === "conflict" && s.path !== "README.md"))).toEqual([]);
    const trashed: string[] = [];
    expect(trashMerged(old, ws, (p) => trashed.push(p))).toEqual({ trashed: old });
  });

  it("a merge recorded before D0467 (item.json copied as it was) can still trash once the workspace migrated", () => {
    const { old, ws } = setup();
    beforeCells(old);
    writeFileSync(join(ws, "_kb/kb.json"), JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 3, name: "Zhinu Designs" }));
    // What the merge did before: every file copied byte for byte (ownership.md extended), item.json and all.
    const steps = Object.keys(tree(old)).sort().map((path) => {
      if (path.startsWith("_kb/index/") || path.startsWith("_kb/metrics/")) return { path, action: "derived" as const };
      if (path === "_kb/kb.json") return { path, action: "kept" as const };
      if (path === "_kb/ownership.md") {
        writeFileSync(join(ws, path), readFileSync(join(old, path)));
        return { path, action: "extended" as const, to: "_kb/ownership.md.before-niulang" };
      }
      mkdirSync(join(ws, path, ".."), { recursive: true });
      writeFileSync(join(ws, path), readFileSync(join(old, path)));
      return { path, action: "copy" as const };
    });
    mkdirSync(join(ws, "_kb/migrations"), { recursive: true });
    writeFileSync(join(ws, "_kb/migrations/niulang-merge-2026-11-26T17-00-00-000Z.json"), JSON.stringify({ schemaVersion: 1, kind: "niulang-merge", from: old, to: ws, at: "2026-11-26T17:00:00.000Z", by: "Ben", steps }));
    // The server's next start renames them and rewrites the ownership.
    expect(migrateCellFiles(ws).renamed.length).toBeGreaterThan(0);
    const trashed: string[] = [];
    expect(trashMerged(old, ws, (p) => trashed.push(p))).toEqual({ trashed: old });
  });

  it("refuses a folder that isn't a knowledge base, and a workspace that isn't one yet", () => {
    const { old, ws } = setup();
    expect(() => planMerge(join(ws, "projects"), ws)).toThrow(/doesn't look like a Niulang knowledge base/);
    expect(() => mergeIntoWorkspace(old, join(ws, "projects"), { by: "Ben" })).toThrow(/isn't a knowledge base/);
    expect(() => planMerge(ws, ws)).toThrow(/the one it would go into/);
  });
});
