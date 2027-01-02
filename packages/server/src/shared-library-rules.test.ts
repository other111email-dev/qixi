// Qixi's copy of the shared parts library's rules (Q0057): it is exact, and it refuses every planted bad part.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CATEGORIES, JlcClass, LIBRARY_SCHEMA_VERSION, loadLibrary, QUANTITIES, UNIT_ATOMS } from "@zhinu/core";
import { CHAPTERS, DATASHEET_RECORDS_SCHEMA_VERSION, PART_CLASSES, RECORD_KINDS, TOPICS, VIEW_NAMES } from "@zhinu/kb";
import { isLibraryFolder, readLibraryFolderFiles } from "@zhinu/kb-host";
import { describe, expect, it } from "vitest";
import source from "./shared-library/SOURCE.json" with { type: "json" };
import { checkLibrary, FORMAT, FORMATS, JLC_CLASSES, LIBRARY_FORMAT, type LibraryEntry, PART_FILES, RECORDS, spiceProblem, VIEWS, WORDS } from "./shared-library/rules.mjs";

const fixtures = fileURLToPath(new URL("../../../fixtures/shared-library/", import.meta.url));
const parts = join(fixtures, "parts");
const good: LibraryEntry[] = readdirSync(parts, { recursive: true, encoding: "utf8" }).map((f) => {
  const s = statSync(join(parts, f));
  return { path: f.replaceAll("\\", "/"), type: s.isDirectory() ? "dir" : "file", size: s.size, read: () => readFileSync(join(parts, f)) };
});
type Sample = [name: string, rule: string, change: (l: LibraryEntry[]) => LibraryEntry[]];
const { BAD_SAMPLES } = (await import(join(fixtures, "bad-samples.mjs"))) as { BAD_SAMPLES: Sample[] };

describe("the shared library's rules in Qixi", () => {
  it("are an exact copy (change them in qixi-library, then scripts/sync-shared-library-rules.sh)", () => {
    // Line endings aside: a Windows checkout may have changed them.
    const sha = (p: string) => createHash("sha256").update(readFileSync(p, "utf8").replaceAll("\r\n", "\n")).digest("hex");
    expect(sha(fileURLToPath(new URL("./shared-library/rules.mjs", import.meta.url)))).toBe(source.sha256["rules.mjs"]);
    expect(sha(fileURLToPath(new URL("./shared-library/part-classes.mjs", import.meta.url)))).toBe(source.sha256["part-classes.mjs"]);
    expect(sha(join(fixtures, "bad-samples.mjs"))).toBe(source.sha256["bad-samples.mjs"]);
  });

  it("are for the library format this Qixi writes", () => {
    // Failing here after a format change: migrate qixi-library's parts and its rules too, then sync.
    expect(LIBRARY_FORMAT).toBe(LIBRARY_SCHEMA_VERSION);
  });

  it("have Qixi's own words for quantities, units and categories (scripts/shared-library-words.mjs writes them)", () => {
    const names = (condition: boolean) => QUANTITIES.filter((q) => (q.role === "condition") === condition).map((q) => q.name).sort();
    expect([...WORDS.quantities].sort()).toEqual(names(false));
    expect([...WORDS.conditions].sort()).toEqual(names(true));
    expect([...WORDS.units].sort()).toEqual([...UNIT_ATOMS].sort());
    expect([...WORDS.categories].sort()).toEqual(Object.keys(CATEGORIES).sort());
    // The classes, chapters and main values come from packages/kb/src/part-classes.ts the same way.
    expect(FORMAT.classes).toEqual(PART_CLASSES);
    expect(FORMAT.topics).toEqual(TOPICS);
    expect(FORMAT.chapters).toEqual(CHAPTERS);
    expect(WORDS.values).toEqual(Object.fromEntries(QUANTITIES.filter((q) => q.values).map((q) => [q.name, q.values])));
  });

  it("have the datasheet's kinds of record and the views that Qixi has (Q0583)", () => {
    // A kind or a view that Qixi gets is a change of the library's format: its next number, with the decision that says why.
    const now = FORMATS.at(-1)!;
    expect([now.library, now.datasheet]).toEqual([LIBRARY_SCHEMA_VERSION, DATASHEET_RECORDS_SCHEMA_VERSION]);
    expect(Object.keys(RECORDS.datasheet).filter((k) => !k.includes(".") && k !== "header").sort()).toEqual(RECORD_KINDS.filter((k) => k !== "edit").sort()); // the log of edits stays in a person's own library (Q0583)
    expect((VIEW_NAMES as readonly string[]).filter((v) => VIEWS.includes(v))).toEqual(VIEWS); // all known to Qixi, in its order (Q0598)
    // Each decision named there is one of ours. A file that waits names one that may still be on its way.
    // The public copy of this repository has no decision records: there, only how a decision is written is checked.
    const records = fileURLToPath(new URL("../../../docs/decisions/", import.meta.url));
    const ours = existsSync(records) ? readdirSync(records) : undefined;
    for (const { decision } of FORMATS) if (!ours) expect(decision).toMatch(/^Q\d{4}$/); else expect(ours.filter((f) => f.startsWith(`${decision.slice(1)}-`)), decision).toHaveLength(1);
    for (const f of PART_FILES) if (f.waits) expect(f.waits).toMatch(/^Q\d{4}$/);
  });

  it("let a good part through, which Qixi loads", () => {
    expect(checkLibrary(good).problems).toEqual([]);
    expect(isLibraryFolder(parts)).toBe(true);
    const lib = loadLibrary(readLibraryFolderFiles(parts));
    expect([lib.name, Object.keys(lib.cells)]).toEqual(["shared", ["LDR-EX1"]]);
  });

  it.each(BAD_SAMPLES)("refuse %s", (_name, rule, change) => {
    const rules = checkLibrary(change(good)).problems.map((p) => p.rule);
    // KiCad's libraries are named only in the pull request check's list; here such a sample is refused for its id.
    if (rule === "kicad-symbol") expect(rules).not.toEqual([]);
    else expect(rules).toContain(rule);
  });

  /** The good part with one file's text changed. */
  const changed = (path: string, f: (text: string) => string): LibraryEntry[] => {
    expect(good.some((e) => e.path === path)).toBe(true);
    return good.map((e) => { if (e.path !== path) return e; const b = Buffer.from(f(Buffer.from(e.read()).toString("utf8"))); return { ...e, size: b.length, read: () => b }; });
  };
  const ENTRY = "LDR-EX1/views/models/fitted/entry.json";
  const results = (f: (v: { modelHash: string; checks: { id: string; points: Record<string, unknown>[] }[] }) => void) => changed(ENTRY, (t) => { const d = JSON.parse(t); f(d.validation); return JSON.stringify(d); });
  const problems = (l: LibraryEntry[], released: boolean) => checkLibrary(l, { released }).problems.map((p) => p.rule);

  it("note a released part's results in an older form, and refuse them in a part that isn't out yet", () => {
    for (const k of ["got", "error", "relError", "allowed", "from", "pass"]) {
      const older = results((v) => v.checks.forEach((c) => c.points.forEach((q) => delete q[k])));
      expect(problems(older, false), k).toEqual(["results"]);
      expect(problems(older, true), k).toEqual([]);
      expect(checkLibrary(older, { released: true }).notes.map((n) => n.message).join(), k).toContain("older form");
    }
  });

  it("refuse other faults in the results, released or not", () => {
    for (const released of [false, true]) {
      expect(problems(results((v) => { v.modelHash = "0000000000000000"; }), released)).toContain("results");
      expect(problems(results((v) => { v.checks.pop(); }), released)).toContain("results");
      expect(problems(results((v) => { v.checks[0]!.points[0]!["expect"] = 1; }), released)).toContain("results");
      expect(problems(results((v) => { v.checks[0]!.points[0]!["got"] = "6000"; }), released)).toContain("results"); // there, but no number
    }
  });

  it("know the classes Qixi writes as identity.jlc, and no others", () => {
    expect(JLC_CLASSES).toEqual(JlcClass.options);
    const csv = "LDR-EX1/views/datasheet/data/family.csv"; // the sample's table of variants
    const classed = (c: string) => changed(csv, (t) => t.trimEnd().split("\n").map((l, i) => `${l},${i ? c : "identity.jlc"}`).join("\n"));
    for (const c of [...JLC_CLASSES, ""]) expect(problems(classed(c), false), c).toEqual([]);
    expect(problems(classed("cheap"), false)).toEqual(["record"]);
  });

  it("give the reason for unsafe SPICE", () => {
    expect(spiceProblem(".subckt a 1 2\nR1 1 2 1k\n.ends a")).toBeUndefined();
    expect(spiceProblem(".subckt a 1 2\n*#shell echo hi\n.ends a")).toBeTruthy();
  });
});
