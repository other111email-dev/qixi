/**
 * Qixi Q0011 on disk: night B's migration step (kbSchemaVersion 6 → 7), the qixi merge driver in a real git merge,
 * `git-setup`, conflict records listed and decided, `kb check` findings.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { KB_GITATTRIBUTES, readJsonl, writeJsonl } from "@zhinu/kb";
import { appendHistoryFile, gitSetup, jsonlFindings, listConflicts, readJsonlFile, resolveConflictInFile, runMergeDriver, writeJsonlFile } from "./jsonl-files.ts";
import { migrateKbV7, V7_STEPS, type V7Step } from "./kb-v7.ts";

const tmps: string[] = [];
afterEach(() => {
  for (const t of tmps.splice(0)) rmSync(t, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "zhinu-q0011-"));
  tmps.push(d);
  return d;
};
const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const v6kb = () => {
  const kb = tmp();
  put(kb, "_kb/kb.json", `${JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 6, name: "T", kbV6Steps: ["kb-local"] }, null, 2)}\n`);
  put(kb, ".gitignore", "chat/\n");
  return kb;
};
const cfg = (kb: string) => JSON.parse(read(kb, "_kb/kb.json")) as Record<string, unknown>;

describe("night B's migration step (kbSchemaVersion 6 → 7)", () => {
  it("writes .gitattributes, bumps the version, records its steps and a log; a second run does nothing", () => {
    const kb = v6kb();
    const m = migrateKbV7(kb, { now: "2026-12-06T22:00:00Z" });
    expect(m.already).toBe(false);
    expect(m.to).toBe(7);
    expect(read(kb, ".gitattributes")).toBe(KB_GITATTRIBUTES);
    expect(cfg(kb)).toMatchObject({ kbSchemaVersion: 7, kbV7Steps: V7_STEPS.map((s) => s.id), kbV6Steps: ["kb-local"] }); // F1–F4 add theirs (F2)
    expect(readdirSync(join(kb, "_kb/local/migrations")).filter((f) => f.startsWith("kb-v7-"))).toHaveLength(1);
    expect(migrateKbV7(kb).already).toBe(true);
    expect(readdirSync(join(kb, "_kb/local/migrations")).filter((f) => f.startsWith("kb-v7-"))).toHaveLength(1);
  });

  it("keeps the person's .gitattributes lines", () => {
    const kb = v6kb();
    put(kb, ".gitattributes", "*.step filter=lfs diff=lfs merge=lfs -text\n");
    migrateKbV7(kb);
    expect(read(kb, ".gitattributes").startsWith("*.step filter=lfs diff=lfs merge=lfs -text\n")).toBe(true);
    expect(read(kb, ".gitattributes")).toContain("schematic.jsonl merge=qixi");
  });

  it("leaves an older knowledge base to the earlier migrations, and a v7 one made at v7 alone", () => {
    const old = tmp();
    put(old, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 5, name: "T" }));
    expect(migrateKbV7(old).already).toBe(true);
    // Made at v7 by init (no kbV7Steps): F0's step counts as had; a later format's step runs once.
    const fresh = tmp();
    put(fresh, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 7, name: "T" }));
    // (F0's step alone: other groups' steps run once there, on nothing to change; F2.)
    expect(migrateKbV7(fresh, { steps: V7_STEPS.filter((s) => s.id === "gitattributes") }).already).toBe(true);
    const ran: string[] = [];
    const steps = [{ id: "gitattributes", decisions: [], plan: () => void ran.push("gitattributes") }, { id: "schematic", decisions: [], plan: () => void ran.push("schematic") }];
    migrateKbV7(fresh, { steps });
    expect(ran).toEqual(["schematic"]);
    expect(cfg(fresh).kbV7Steps).toEqual(["gitattributes", "schematic"]);
  });

  it("a step added later (F1–F4's) runs once even at v7; an interrupted one finishes on the next run", () => {
    const kb = v6kb();
    migrateKbV7(kb);
    const later: V7Step = { id: "later", decisions: ["D0482"], plan: (ctx) => {
      ctx.write("a.jsonl", '{"id":"a"}\n', undefined);
      ctx.write("b.jsonl", '{"id":"b"}\n', undefined);
    } };
    const steps = [{ id: "gitattributes", decisions: [], plan: () => {} }, later];
    expect(() => migrateKbV7(kb, { steps, _crashAfter: 1 })).toThrow(/cut short/);
    expect(existsSync(join(kb, "a.jsonl"))).toBe(true);
    expect(existsSync(join(kb, "b.jsonl"))).toBe(false);
    expect(cfg(kb).kbV7Steps).toEqual(V7_STEPS.map((s) => s.id));
    const m = migrateKbV7(kb, { steps });
    expect(m.steps[0]).toMatchObject({ id: "later", resumed: true });
    expect(read(kb, "b.jsonl")).toBe('{"id":"b"}\n');
    expect(cfg(kb).kbV7Steps).toEqual([...V7_STEPS.map((s) => s.id), "later"]);
    expect(migrateKbV7(kb, { steps }).already).toBe(true);
  });

  it("dry run changes nothing", () => {
    const kb = v6kb();
    const m = migrateKbV7(kb, { dryRun: true });
    expect(m.rewritten).toEqual([".gitattributes", "_kb/vocabulary.jsonl"]); // F4's step seeds the vocabulary (Q0012)
    expect(existsSync(join(kb, ".gitattributes"))).toBe(false);
    expect(cfg(kb).kbSchemaVersion).toBe(6);
  });
});

describe("files on disk", () => {
  it("writes only when the text changes; history appends by month", () => {
    const d = tmp();
    const f = join(d, "views/schematic/schematic.jsonl");
    expect(writeJsonlFile(f, { header: { kind: "schematic", schemaVersion: 26 }, objects: [{ id: "b" }, { id: "a" }] })).toBe(true);
    expect(readFileSync(f, "utf8")).toBe('{"kind":"schematic","schemaVersion":26}\n{"id":"a"}\n{"id":"b"}\n');
    expect(writeJsonlFile(f, readJsonlFile(f)!)).toBe(false);
    const h = appendHistoryFile(join(d, "views/schematic/history"), { by: "Ben", why: "x" }, "2026-12-05T21:11:00Z");
    expect(h.file.endsWith("history/2026-12.jsonl")).toBe(true);
    expect(h.id).toMatch(/^2026-12-05T21:11:00Z-[0-9a-z]{4}$/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// A real git merge with the driver registered.

const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.invalid" } });
const DRIVER = fileURLToPath(new URL("../../cli/src/kb-merge-driver.ts", import.meta.url));
const FILE = "projects/p/led/views/schematic/schematic.jsonl";
const START = `{"kind":"schematic","schemaVersion":25,"unit":"um"}
{"id":"1f3a","kind":"part","ref":"R1","value":"330","at":[101600,50800]}
{"id":"2c9d","kind":"part","ref":"D1","value":"red","at":[101600,63500]}
`;
const edit = (kb: string, id: string, f: (o: Record<string, unknown>) => void) => {
  const d = readJsonl(read(kb, FILE));
  f(d.objects.find((x) => x.id === id)!);
  put(kb, FILE, writeJsonl(d));
};
function repo(): string {
  const kb = tmp();
  git(kb, "init", "-q", "-b", "main");
  put(kb, FILE, START);
  put(kb, "projects/p/led/views/schematic/history/2026-12.jsonl", '{"id":"2026-12-01T00:00:00Z-aaaa","by":"Ben"}\n');
  gitSetup(kb, { script: DRIVER });
  git(kb, "add", "-A");
  git(kb, "commit", "-qm", "start");
  return kb;
}

describe("the qixi merge driver in git (Q0011)", () => {
  it("git-setup writes .gitattributes and registers the driver; needs a git repository", () => {
    const kb = repo();
    expect(read(kb, ".gitattributes")).toBe(KB_GITATTRIBUTES);
    expect(git(kb, "config", "merge.qixi.driver")).toContain("kb-merge-driver.ts");
    expect(() => gitSetup(tmp(), { script: DRIVER })).toThrow(/git init/);
  });

  it("two branches editing different fields of R1, and history on both: merged with no conflict", () => {
    const kb = repo();
    git(kb, "checkout", "-qb", "alice");
    edit(kb, "1f3a", (o) => (o.value = "470"));
    put(kb, "projects/p/led/views/schematic/history/2026-12.jsonl", '{"id":"2026-12-01T00:00:00Z-aaaa","by":"Ben"}\n{"id":"2026-12-02T00:00:00Z-bbbb","by":"Alice"}\n');
    git(kb, "commit", "-qam", "alice");
    git(kb, "checkout", "-q", "main");
    edit(kb, "1f3a", (o) => (o.at = [99060, 50800]));
    put(kb, "projects/p/led/views/schematic/history/2026-12.jsonl", '{"id":"2026-12-01T00:00:00Z-aaaa","by":"Ben"}\n{"id":"2026-12-03T00:00:00Z-cccc","by":"Ben"}\n');
    git(kb, "commit", "-qam", "ben");
    git(kb, "merge", "-q", "--no-edit", "alice");
    const R1 = readJsonl(read(kb, FILE)).objects.find((x) => x.id === "1f3a")!;
    expect(R1).toMatchObject({ value: "470", at: [99060, 50800] });
    const hist = read(kb, "projects/p/led/views/schematic/history/2026-12.jsonl");
    expect(hist).toContain("bbbb");
    expect(hist).toContain("cccc");
    expect(listConflicts(kb)).toEqual([]);
  }, 60_000);

  it("both moved R1: the merge completes with one conflict record; the app's Before / After decides it", () => {
    const kb = repo();
    git(kb, "checkout", "-qb", "alice");
    edit(kb, "1f3a", (o) => (o.at = [2, 2]));
    git(kb, "commit", "-qam", "alice");
    git(kb, "checkout", "-q", "main");
    edit(kb, "1f3a", (o) => (o.at = [1, 1]));
    git(kb, "commit", "-qam", "ben");
    git(kb, "merge", "-q", "--no-edit", "alice");
    expect(read(kb, FILE)).not.toContain("<<<<<<<");
    const list = listConflicts(kb, "projects/p/led");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ file: FILE, about: "1f3a", fields: [{ path: ["at"], ours: [1, 1], theirs: [2, 2] }] });
    expect(jsonlFindings(kb).map((f) => f.code)).toEqual(["open-conflict"]);
    resolveConflictInFile(kb, FILE, list[0]!.id, "theirs");
    expect(readJsonl(read(kb, FILE)).objects.find((x) => x.id === "1f3a")!.at).toEqual([2, 2]);
    expect(listConflicts(kb)).toEqual([]);
    expect(jsonlFindings(kb)).toEqual([]);
  }, 60_000);

  it("a file that isn't .jsonl as we write it gets git's line merge", () => {
    const d = tmp();
    put(d, "b", "x\n");
    put(d, "o", "y\n");
    put(d, "t", "z\n");
    const r = runMergeDriver(join(d, "b"), join(d, "o"), join(d, "t"), "a/knowledge.jsonl");
    expect(r).toMatchObject({ code: 1, how: "lines" });
    expect(read(d, "o")).toContain("<<<<<<<");
  });

  it("kb check: a hand-edited file is reported as not canonical", () => {
    const kb = tmp();
    put(kb, "projects/p/c/views/schematic/schematic.jsonl", '{"id":"b"}\n{"id":"a"}\n');
    put(kb, "chat/x.jsonl", "not ours\n");
    // Older .jsonl files aren't Q0011's: a unit's log, the counter-numbered history, a cell's table.
    put(kb, "projects/p/c/views/schematic/history/log.jsonl", '{"n":1,"by":"Ben"}\n');
    put(kb, "projects/p/c/production/units/U1/log.jsonl", '{"n":1}\n');
    put(kb, "projects/p/c/table.jsonl", '{"schemaVersion":1}\n{"row":"A"}\n');
    expect(jsonlFindings(kb).map((f) => [f.code, f.path])).toEqual([["non-canonical-jsonl", "projects/p/c/views/schematic/schematic.jsonl"]]);
  });
});

describe("review fixes on disk (Q0011)", () => {
  it("2. a history month out of id order (git's union) isn't reported; a clash or a bad line is", () => {
    const kb = tmp();
    const h = "projects/p/c/views/schematic/history/2026-12.jsonl";
    put(kb, h, '{"id":"2026-12-03T00:00:00Z-cccc","by":"Ben"}\n{"id":"2026-12-02T00:00:00Z-bbbb","by":"Alice"}\n');
    expect(jsonlFindings(kb)).toEqual([]);
    put(kb, h, '{"id":"2026-12-03T00:00:00Z-cccc","by":"Ben"}\n{"id":"2026-12-03T00:00:00Z-cccc","by":"Alice"}\noops\n');
    expect(jsonlFindings(kb).map((f) => f.code)).toEqual(["history-line", "history-line"]);
  });

  it("5. deciding a conflict checks the path and writes a history line beside the file", () => {
    const kb = tmp();
    const f = "projects/p/c/views/schematic/schematic.jsonl";
    put(kb, f, '{"id":"1f3a","kind":"part","at":[1,1]}\n{"id":"conflict:1f3a","kind":"conflict","about":"1f3a","fields":[{"path":["at"],"base":[0,0],"ours":[1,1],"theirs":[2,2]}],"at":"2026-12-06T00:00:00Z"}\n');
    put(kb, "projects/p/c/views/schematic/history/2026-12.jsonl", '{"id":"conflict:x","kind":"conflict","about":"x","fields":[],"at":"t"}\n');
    put(kb, "notes.txt", "x");
    expect(() => resolveConflictInFile(kb, "../outside.jsonl", "conflict:1f3a", "theirs")).toThrow(/isn't in the knowledge base/);
    expect(() => resolveConflictInFile(kb, "notes.txt", "conflict:1f3a", "theirs")).toThrow(/isn't a file/);
    expect(() => resolveConflictInFile(kb, "projects/p/c/views/schematic/history/2026-12.jsonl", "conflict:x", "theirs")).toThrow(/isn't a file/);
    expect(() => resolveConflictInFile(kb, f, "conflict:1f3a", "theirs", { under: "projects/p/other" })).toThrow(/isn't in projects\/p\/other/);
    expect(() => resolveConflictInFile(kb, f, "conflict:nope", "theirs")).toThrow(/no conflict/);
    const r = resolveConflictInFile(kb, f, "conflict:1f3a", "theirs", { by: { kind: "human", id: "Ben" }, at: "2026-12-06T23:00:00Z", under: "projects/p/c" });
    expect(read(kb, f)).toBe('{"id":"1f3a","kind":"part","at":[2,2]}\n');
    expect(r.history).toBe("projects/p/c/views/schematic/history/2026-12.jsonl");
    expect(read(kb, r.history!)).toMatch(/"by":\{"id":"Ben","kind":"human"\},"why":"merge conflict about 1f3a decided: After.*"cmd":"conflict.resolve"/);
  });

  it("8. a conflict record names its file relative to the knowledge base, inside a bigger repository", () => {
    const repo = tmp();
    put(repo, "company-kb/_kb/kb.json", "{}");
    const base = '{"id":"a","v":0}\n', ours = '{"id":"a","v":1}\n', theirs = '{"id":"a","v":2}\n';
    put(repo, "b", base);
    put(repo, "o", ours);
    put(repo, "t", theirs);
    runMergeDriver(join(repo, "b"), join(repo, "o"), join(repo, "t"), "company-kb/projects/p/c/views/schematic/schematic.jsonl", { cwd: repo });
    expect(read(repo, "o")).toContain('"file":"projects/p/c/views/schematic/schematic.jsonl"');
  });
});
