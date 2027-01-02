/**
 * Batch 38 b10's migration (kbSchemaVersion → 21; Qixi Q0045) on made-up knowledge bases: a library bench beside its
 * part moves to `libraries/testbenches/<kind>-<test>` (no -tb-), its README saying tests: / slot: / formerPaths (no
 * testbench_for), its runs moved with it and their old paths rewritten, history left as written, another cell's binding
 * rewritten, backups first, the READMEs written; idempotent (a second run changes no byte); crash-safe; a dry run writes
 * nothing; a symbolic link is left; the old path still finds the bench; kb check is quiet after.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseFrontMatter } from "@zhinu/kb";
import { afterEach, describe, expect, it } from "vitest";
import { migrateKbV21, V21_BACKUP } from "./kb-v21.ts";
import { findCellByRef, invalidateCellIndex, moveCell, testbenchFindings } from "./cell-index.ts";

const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const has = (kb: string, rel: string) => existsSync(join(kb, rel));
const fm = (kb: string, rel: string) => parseFrontMatter(read(kb, rel)).fm as Record<string, unknown>;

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
      const st = statSync(join(root, r));
      if (st.isDirectory()) walk(r);
      else out[r] = createHash("md5").update(readFileSync(join(root, r))).digest("hex");
    }
  };
  walk("");
  return out;
}

const OLD = "libraries/parts/GL55-GL56-tb-r-vs-lux";
const NEW = "libraries/testbenches/ldr-r-vs-lux";
const LIB = "---\nformat: zhinu-library\nschemaVersion: 9\nid: library-parts\nkind: library\nname: parts\ntitle: Parts\n---\n# Parts\n";

/** A knowledge base like Ben's (made-up content): a part, its bench beside it, a run, history, a project binding it. */
function makeKb(): string {
  const kb = mkdtempSync(join(tmpdir(), "kb-v21-"));
  dirs.push(kb);
  put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 20 }));
  put(kb, "libraries/README.md", "# Libraries\n\nMy own words about libraries.\n");
  put(kb, "libraries/parts/README.md", LIB);
  put(kb, "libraries/parts/GL55-GL56/README.md", "---\nid: parts-gl55-gl56\nkind: cell\nschemaVersion: 3\ntitle: GL55-GL56\nname: GL55-GL56\nkeywords:\n  - LDR\n  - photoresistor\n---\n# GL55-GL56\n");
  put(kb, `${OLD}/README.md`, "---\nid: gl55-ldr-bench\nkind: cell\nschemaVersion: 3\ntitle: gl55-ldr-bench\ntestbench_for: parts-gl55-gl56\n---\n\n# gl55-ldr-bench\n");
  put(kb, `${OLD}/views/schematic/schematic.jsonl`, [
    JSON.stringify({ id: "s", kind: "schematic" }),
    JSON.stringify({ id: "a", kind: "part", ref: "V1", fields: { "Sim.Device": "V" } }),
    JSON.stringify({ id: "b", kind: "part", ref: "R1", fields: { "Zhinu.Sim.Model": "model:parts-gl55-gl56:fitted" } }),
  ].join("\n") + "\n");
  put(kb, `${OLD}/views/schematic/history/2026-12.jsonl`, `${JSON.stringify({ at: "2026-12-11T21:39:00Z", by: "Ben", what: `made ${OLD}` })}\n`);
  put(kb, `${OLD}/views/simulation/runs/2026-12-11_21-39-18/run.json`, JSON.stringify({ runSchemaVersion: 2, at: "2026-12-11T21:39:18Z", cells: [{ role: "testbench", path: OLD }] }, null, 2));
  put(kb, `${OLD}/views/simulation/r-vs-lux.cir`, "* r vs lux\n.dc V1 1 1 1\n");
  put(kb, "projects/p/amp/README.md", "---\nid: amp\nkind: cell\nschemaVersion: 3\n---\n# amp\n");
  put(kb, "projects/p/amp/views/simulation/setup.json", JSON.stringify({ netlist: [{ path: "X1", cell: OLD }] }));
  return kb;
}

describe("kb v21: one libraries/testbenches/ (Q0045)", () => {
  it("moves a library bench, names it by what it tests, writes tests / slot / formerPaths, rewrites paths outside history", () => {
    const kb = makeKb();
    const m = migrateKbV21(kb, { now: "2026-12-16T03:00:00.000Z" });
    expect(m.already).toBe(false);
    expect(m.to).toBe(21);
    expect(m.benches).toEqual([expect.objectContaining({ id: "gl55-ldr-bench", from: OLD, to: NEW, tests: ["parts-gl55-gl56"], slot: ["R1"] })]);
    expect(has(kb, OLD)).toBe(false);
    const f = fm(kb, `${NEW}/README.md`);
    expect(f).toMatchObject({ id: "gl55-ldr-bench", tests: ["parts-gl55-gl56"], slot: ["R1"], formerPaths: [OLD] });
    expect(f.testbench_for).toBeUndefined();
    // Moved with it: schematic, test file, runs (their path rewritten); history kept as written.
    expect(read(kb, `${NEW}/views/simulation/r-vs-lux.cir`)).toMatch(/r vs lux/);
    expect(JSON.parse(read(kb, `${NEW}/views/simulation/runs/2026-12-11_21-39-18/run.json`)).cells[0].path).toBe(NEW);
    expect(read(kb, `${NEW}/views/schematic/history/2026-12.jsonl`)).toContain(OLD);
    expect(JSON.parse(read(kb, "projects/p/amp/views/simulation/setup.json")).netlist[0].cell).toBe(NEW);
    // Backups first; the READMEs; the record; the version.
    expect(read(kb, `${V21_BACKUP}/${OLD}/README.md`)).toMatch(/testbench_for/);
    expect(read(kb, `${V21_BACKUP}/projects/p/amp/views/simulation/setup.json`)).toContain(OLD);
    expect(read(kb, "libraries/README.md")).toMatch(/^# Libraries\n\nMy own words about libraries\.\n/);
    expect(read(kb, "libraries/README.md")).toMatch(/`testbenches\/` is the one reserved folder/);
    expect(read(kb, "libraries/testbenches/README.md")).toMatch(/Nothing here is placeable/);
    expect(m.record && has(kb, m.record)).toBe(true);
    expect(JSON.parse(read(kb, "_kb/kb.json"))).toMatchObject({ kbSchemaVersion: 21, kbV21Steps: ["testbenches", "readmes"] });
    // The old path still finds it; kb check is quiet.
    invalidateCellIndex(kb);
    expect(findCellByRef(kb, OLD)?.dir).toBe(NEW);
    expect(testbenchFindings(kb)).toEqual([]);
  });

  it("is idempotent: a second run changes no byte", () => {
    const kb = makeKb();
    migrateKbV21(kb, { now: "2026-12-16T03:00:00.000Z" });
    const before = snapshot(kb);
    const again = migrateKbV21(kb, { now: "2026-12-16T04:00:00.000Z" });
    expect(again.already).toBe(true);
    expect(snapshot(kb)).toEqual(before);
  });

  it("a dry run writes nothing", () => {
    const kb = makeKb();
    const before = snapshot(kb);
    const m = migrateKbV21(kb, { dryRun: true });
    expect(m.benches.map((b) => b.to)).toEqual([NEW]);
    expect(snapshot(kb)).toEqual(before);
  });

  it("a run cut short finishes on the next start", () => {
    const kb = makeKb();
    expect(() => migrateKbV21(kb, { _crashAfter: 1 })).toThrow(/cut short/);
    const m = migrateKbV21(kb);
    expect(m.steps.some((s) => s.resumed)).toBe(true);
    expect(has(kb, OLD)).toBe(false);
    expect(fm(kb, `${NEW}/README.md`)).toMatchObject({ tests: ["parts-gl55-gl56"], slot: ["R1"] });
    expect(JSON.parse(read(kb, "projects/p/amp/views/simulation/setup.json")).netlist[0].cell).toBe(NEW);
    expect(JSON.parse(read(kb, "_kb/kb.json")).kbSchemaVersion).toBe(21);
  });

  it("a bench that is a symbolic link is left where it is; a taken name gets -2", () => {
    const kb = makeKb();
    const outside = mkdtempSync(join(tmpdir(), "kb-v21-out-"));
    dirs.push(outside);
    put(outside, "README.md", "---\nid: linked-bench\nkind: cell\nschemaVersion: 3\ntestbench_for: parts-gl55-gl56\n---\n# linked\n");
    symlinkSync(outside, join(kb, "libraries/parts/GL55-GL56-tb-linked"));
    put(kb, "libraries/parts/GL55-GL56-tb-dark/README.md", "---\nid: dark-bench\nkind: cell\nschemaVersion: 3\ntestbench_for: parts-gl55-gl56\n---\n# dark\n");
    put(kb, "projects/q/ldr-dark/README.md", "---\nid: ldr-dark\nkind: cell\nschemaVersion: 3\n---\n# a project cell taking the name\n");
    const m = migrateKbV21(kb);
    expect(has(kb, "libraries/parts/GL55-GL56-tb-linked/README.md")).toBe(true);
    expect(read(join(outside), "README.md")).toMatch(/testbench_for/);
    expect(m.benches.map((b) => b.to).sort()).toEqual(["libraries/testbenches/ldr-dark-2", NEW]);
  });

  it("not before v20, nothing for a knowledge base without benches beyond the READMEs", () => {
    const kb = makeKb();
    put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 19 }));
    expect(migrateKbV21(kb).already).toBe(true);
    const empty = mkdtempSync(join(tmpdir(), "kb-v21-empty-"));
    dirs.push(empty);
    put(empty, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 20 }));
    const m = migrateKbV21(empty);
    expect(m.benches).toEqual([]);
    expect(has(empty, "libraries")).toBe(false);
    expect(JSON.parse(read(empty, "_kb/kb.json")).kbSchemaVersion).toBe(21);
  });
});

describe("move_cell and testbenches (Q0045)", () => {
  it("a bench moves out of testbenches/ into a project and back; a part can't go in; a bench can't go into a library of parts", () => {
    const kb = makeKb();
    migrateKbV21(kb);
    invalidateCellIndex(kb);
    expect(() => moveCell(kb, "parts-gl55-gl56", "", { library: "testbenches" })).toThrow(/library cell|isn't a testbench/);
    expect(() => moveCell(kb, "amp", "", { library: "testbenches" })).toThrow(/isn't a testbench/);
    const out = moveCell(kb, "gl55-ldr-bench", "benches");
    expect(out.to).toBe("projects/benches/ldr-r-vs-lux.cell");
    expect(() => moveCell(kb, "gl55-ldr-bench", "", { library: "parts" })).toThrow(/goes into libraries\/testbenches/);
    const back = moveCell(kb, "gl55-ldr-bench", "", { library: "testbenches", folder: "ldr-r-vs-lux" });
    expect(back.to).toBe(`${NEW}.cell`);
    expect((fm(kb, `${NEW}.cell/README.md`).formerPaths as string[]).sort()).toEqual([OLD, NEW, "projects/benches/ldr-r-vs-lux.cell"].sort());
  });
});

describe("fixT review: v21 and formerPaths (Q0045)", () => {
  it("leaves older backups, the index, metrics, trash and wiki Talk as written", () => {
    const kb = makeKb();
    const keep = {
      "_kb/backups/2026-11-30/libraries/parts/x.json": JSON.stringify({ path: OLD }),
      "_kb/index/nodes.jsonl": `${JSON.stringify({ path: OLD })}\n`,
      "_kb/metrics/m.json": JSON.stringify({ path: OLD }),
      "_kb/trash/t.json": JSON.stringify({ path: OLD }),
      "projects/p/amp/knowledge/talk.jsonl": `${JSON.stringify({ id: "t1", kind: "talk", text: `see ${OLD}` })}\n`,
    };
    for (const [rel, text] of Object.entries(keep)) put(kb, rel, text);
    const m = migrateKbV21(kb, { now: "2026-12-16T03:00:00.000Z" });
    expect(m.benches.map((b) => b.to)).toEqual([NEW]);
    for (const [rel, text] of Object.entries(keep)) expect(read(kb, rel)).toBe(text);
    expect(m.rewritten.some((r) => Object.keys(keep).includes(r))).toBe(false);
  });

  it("a crafted formerPaths as broad as a project or a library, or with .., is no alias", () => {
    const kb = makeKb();
    migrateKbV21(kb);
    put(kb, "projects/q/greedy/README.md", "---\nid: greedy\nkind: cell\nschemaVersion: 3\nformerPaths:\n  - projects\n  - libraries/parts\n  - projects/../libraries\n  - projects/x/../y\n---\n# greedy\n");
    put(kb, "projects/r/other/README.md", "---\nid: other\nkind: cell\nschemaVersion: 3\n---\n# other\n");
    invalidateCellIndex(kb);
    // An old path of `other` (its project renamed) still finds it by its folder name, not the greedy cell.
    expect(findCellByRef(kb, "projects/old-r/other")?.dir).toBe("projects/r/other");
    expect(findCellByRef(kb, "libraries/parts/anything")).toBeUndefined();
    // The real alias still works, and a live cell always wins over an alias naming its folder.
    expect(findCellByRef(kb, OLD)?.dir).toBe(NEW);
    put(kb, "projects/s/thief/README.md", "---\nid: thief\nkind: cell\nschemaVersion: 3\nformerPaths:\n  - projects/r/other\n---\n# thief\n");
    invalidateCellIndex(kb);
    expect(findCellByRef(kb, "projects/r/other")?.dir).toBe("projects/r/other");
  });

  it("two cells claiming the same old folder: neither is found by it", () => {
    const kb = makeKb();
    migrateKbV21(kb);
    put(kb, "projects/s/twin/README.md", `---\nid: twin\nkind: cell\nschemaVersion: 3\nformerPaths:\n  - ${OLD}\n---\n# twin\n`);
    invalidateCellIndex(kb);
    expect(findCellByRef(kb, OLD)).toBeUndefined();
  });
});
