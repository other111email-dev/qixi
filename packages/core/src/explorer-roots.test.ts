/** The explorer's roots (D0139): checked, versioned, deduplicated, the person's list over the workspace's. */
import { describe, expect, it } from "vitest";
import { defaultExplorerRoots, effectiveRoots, moveRoot, readExplorerRoots, rootKey } from "./explorer-roots.ts";

describe("explorer roots", () => {
  it("defaults to just the knowledge base, as in Niulang (D0448; was product, workspace, KiCad original, D0156)", () => {
    expect(defaultExplorerRoots().roots.map(rootKey)).toEqual(["kb"]);
  });

  it("migrates a version 1 list by putting the product root first, keeping the rest (D0156)", () => {
    const r = readExplorerRoots({ schemaVersion: 1, roots: [{ kind: "workspace", label: "KB" }, { kind: "folder", dir: "/a" }], showDesignRoot: true });
    expect(r.schemaVersion).toBe(4);
    expect(r.roots.map(rootKey)).toEqual(["product", "kb", "folder:/a"]);
    expect(r.roots[1]!.label).toBe("KB");
    expect(r.showDesignRoot).toBe(true);
    // A list that already had one (it can't in version 1, but dedupe keeps the first anyway).
    expect(readExplorerRoots({ schemaVersion: 2, roots: [{ kind: "workspace" }, { kind: "product" }] }).roots.map(rootKey)).toEqual(["kb", "product"]);
  });

  it("migrates a version 2 list: the knowledge base's root \"workspace\" becomes \"kb\", its label kept (D0467)", () => {
    const r = readExplorerRoots({ schemaVersion: 2, roots: [{ kind: "product" }, { kind: "workspace", label: "Team KB" }] });
    expect(r).toEqual({ schemaVersion: 4, roots: [{ kind: "product" }, { kind: "kb", label: "Team KB" }] });
  });

  it("reads a valid file, drops duplicates, refuses a newer version and nonsense", () => {
    const r = readExplorerRoots({ schemaVersion: 4, roots: [{ kind: "folder", dir: "/a", label: "Parts" }, { kind: "kb" }, { kind: "folder", dir: "/a" }], showDesignRoot: true });
    expect(r.roots.map(rootKey)).toEqual(["folder:/a", "kb"]);
    expect(r.roots[0]!.label).toBe("Parts");
    expect(() => readExplorerRoots({ schemaVersion: 5, roots: [] })).toThrow(/newer than this Zhinü/);
    expect(() => readExplorerRoots({ schemaVersion: 4, roots: [{ kind: "disk" }] })).toThrow(/isn't valid/);
  });

  it("turns D0156's old default, as saved, into today's: the knowledge base alone (batch 26 d8, D0471)", () => {
    // Ben's own list, written by an older Zhinü: the knowledge base folded under the project root, a KiCad original root.
    const old = readExplorerRoots({ schemaVersion: 2, roots: [{ kind: "product" }, { kind: "workspace" }, { kind: "source" }] });
    expect(old).toEqual(defaultExplorerRoots());
    expect(old.schemaVersion).toBe(4);
    expect(readExplorerRoots({ schemaVersion: 3, roots: [{ kind: "kb" }, { kind: "source" }, { kind: "product" }] }).roots.map(rootKey)).toEqual(["kb"]);
    // Version 1's default (knowledge base + KiCad original) got the product root in version 2: the same old default.
    expect(readExplorerRoots({ schemaVersion: 1, roots: [{ kind: "workspace" }, { kind: "source" }] }).roots.map(rootKey)).toEqual(["kb"]);
    // The person's own choices stay: a folder added, a root renamed or removed, the cell's own root asked for.
    const keep = (roots: unknown[], extra = {}) => readExplorerRoots({ schemaVersion: 2, roots, ...extra }).roots.map(rootKey);
    expect(keep([{ kind: "product" }, { kind: "workspace" }, { kind: "source" }, { kind: "folder", dir: "/a" }])).toEqual(["product", "kb", "source", "folder:/a"]);
    expect(keep([{ kind: "product", label: "Mine" }, { kind: "workspace" }, { kind: "source" }])).toEqual(["product", "kb", "source"]);
    expect(keep([{ kind: "product" }, { kind: "workspace" }])).toEqual(["product", "kb"]);
    expect(keep([{ kind: "product" }, { kind: "workspace" }, { kind: "source" }], { showDesignRoot: true })).toEqual(["product", "kb", "source"]);
    // Version 4 is read as it is, even when it names the same three (the person chose them again).
    expect(readExplorerRoots({ schemaVersion: 4, roots: [{ kind: "product" }, { kind: "kb" }, { kind: "source" }] }).roots.map(rootKey)).toEqual(["product", "kb", "source"]);
  });

  it("the person's own list wins over the workspace's, which wins over the default", () => {
    const team = { schemaVersion: 4 as const, roots: [{ kind: "kb" as const }] };
    const mine = { schemaVersion: 4 as const, roots: [{ kind: "folder" as const, dir: "/x" }] };
    expect(effectiveRoots(team, mine).from).toBe("person");
    expect(effectiveRoots(team, null).roots).toBe(team);
    expect(effectiveRoots(null, null).from).toBe("default");
  });

  it("moves a root before another (drag to reorder)", () => {
    const r = { schemaVersion: 4 as const, roots: [{ kind: "kb" as const }, { kind: "source" as const }, { kind: "folder" as const, dir: "/f" }] };
    expect(moveRoot(r, "folder:/f", 0).roots.map(rootKey)).toEqual(["folder:/f", "kb", "source"]);
    expect(moveRoot(r, "kb", 3).roots.map(rootKey)).toEqual(["source", "folder:/f", "kb"]);
    expect(moveRoot(r, "kb", 2).roots.map(rootKey)).toEqual(["source", "kb", "folder:/f"]);
  });
});
