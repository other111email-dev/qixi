/**
 * Batch 32 review fixes in workspace.ts (D0507, D0508): fix 1, a "my/<name>" cell id never leads outside the
 * knowledge base (designDir / ownDesignDir, for every caller); fix 6, the first v27 save of a v26 cell folder that is
 * not in a knowledge base backs the old files up beside it.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Project, saveProject, SCHEMA_VERSION } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { designDir, insideDir, ownDesignDir, ownDesignNameOk, writeProjectDir } from "./workspace.ts";

describe("batch 32 review: workspace", () => {
  it("fix 1: a my/ id with .., ., empty, absolute or backslash parts names no folder", () => {
    const kb = mkdtempSync(join(tmpdir(), "zhinu-guard-"));
    writeFileSync(join(kb, "kb.json"), "{}");
    for (const bad of ["../x", "../../../evil/x", "a/../../b", "./a", "a//b", "/etc/x", "a\\..\\b", "", "C:/x"]) {
      expect(ownDesignNameOk(bad), bad).toBe(false);
      expect(designDir(kb, `my/${bad}`), bad).toBeUndefined();
      expect(() => ownDesignDir(kb, bad), bad).toThrow(/isn't a cell name/);
    }
    for (const ok of ["amp", "group/amp", "a.b", "a..b"]) {
      expect(ownDesignNameOk(ok), ok).toBe(true);
      expect(insideDir(kb, designDir(kb, `my/${ok}`)!), ok).toBe(true);
    }
    expect(insideDir(kb, join(kb, "..", "x"))).toBe(false);
  });

  it("fix 6: a v26 cell folder outside a knowledge base is backed up beside it on its first v27 save", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-v26-loose-"));
    mkdirSync(dir, { recursive: true });
    const p: Project = {
      schemaVersion: SCHEMA_VERSION, name: "loose", rootFile: "loose.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
      sheets: { "loose.kicad_sch": { file: "loose.kicad_sch", uuid: "00000000-0000-4000-8000-000000000001", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
    };
    const v27 = saveProject(p);
    const v26 = { ...v27, "schematic.jsonl": v27["schematic.jsonl"]!.replace(/"schemaVersion":\d+/, '"schemaVersion":26') };
    expect(v26["schematic.jsonl"]).toContain('"schemaVersion":26');
    writeProjectDir(dir, v26);
    expect(existsSync(join(dir, ".backup"))).toBe(false); // nothing older to keep
    writeProjectDir(dir, v27);
    const into = join(dir, ".backup/design-v26");
    expect(readFileSync(join(into, "schematic.jsonl"), "utf8")).toContain('"schemaVersion":26');
    const log = readdirSync(into).find((f) => f.startsWith("v27-on-save-"))!;
    expect(JSON.parse(readFileSync(join(into, log), "utf8"))).toMatchObject({ decisions: ["D0508"], backedUp: ["schematic.jsonl"], to: ".backup/design-v26" });
    expect(readFileSync(join(dir, "schematic.jsonl"), "utf8")).not.toContain('"schemaVersion":26');
    // Once: a second save finds a v27 file and writes no new log.
    writeProjectDir(dir, v27);
    expect(readdirSync(into).filter((f) => f.startsWith("v27-on-save-"))).toHaveLength(1);
  });
});
