/** Migrations and folders somebody else made (Qixi Q0063's review): nothing a file says, and no name, leads out of the knowledge base. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { resolveJsonlConflict } from "@zhinu/kb";
import { afterEach, describe, expect, it } from "vitest";
import * as held from "./confined-fs.ts";
import * as host from "./index.ts";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
/** A knowledge base with somebody's file beside it. */
function place(version: number) {
  const top = mkdtempSync(join(tmpdir(), "qixi-guard-"));
  dirs.push(top);
  const kb = join(top, "kb"), w = (rel: string, text: string) => { mkdirSync(dirname(join(kb, rel)), { recursive: true }); writeFileSync(join(kb, rel), text); };
  w("_kb/kb.json", `${JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: version, name: "the name" })}\n`);
  writeFileSync(join(top, "precious.txt"), "precious");
  return { top, kb, w };
}
const all = (kb: string) => {
  host.migrateToProjects(kb); host.migrateRootLayout(kb); host.migrateCellFiles(kb); host.migrateChatLayout(kb); host.migrateChatIndexV4(kb); host.migrateKbV6(kb);
  for (const s of [host.migrateKbV7, host.migrateKbV8, host.migrateKbV9, host.migrateKbV10, host.migrateKbV11, host.migrateKbV12, host.migrateKbV13, host.migrateKbV14, host.migrateKbV15, host.migrateKbV16, host.migrateKbV17, host.migrateKbV18, host.migrateKbV19, host.migrateKbV20, host.migrateKbV21, host.migrateKbV22]) s(kb);
};

describe("names in files", () => {
  it.each([["hardware", "../../../../../../precious.txt"], ["mechanical", "../../../../../../precious.txt"], ["hardware", "../../../../../_kb/kb.json"], ["hardware", "../../../../other/other/README.md"], ["hardware", "..\\..\\precious.txt"]])("a chat index in %s naming %s moves nothing", (view, file) => {
    const { top, kb, w } = place(5);
    w("projects/p/README.md", "---\nid: project-p\nkind: project\nschemaVersion: 2\ntitle: p\n---\n");
    w("projects/other/other/README.md", "mine");
    w("projects/p/c/cell.json", JSON.stringify({ id: "c", kind: "cell", schemaVersion: 2 }));
    w("projects/p/c/hardware/project.json", "{}");
    w(`projects/p/c/${view}/chat/index.json`, JSON.stringify({ schemaVersion: 2, chats: [{ id: "x", title: "t", file }] }));
    const r = host.migrateChatLayout(kb);
    expect(readFileSync(join(top, "precious.txt"), "utf8")).toBe("precious");
    expect(readFileSync(join(kb, "projects/other/other/README.md"), "utf8")).toBe("mine");
    expect(JSON.parse(readFileSync(join(kb, "_kb/kb.json"), "utf8"))).toMatchObject({ name: "the name" });
    // Only the index itself goes, into the backup: nothing it names.
    expect(r.moved).toEqual([{ from: `projects/p/c/${view}/chat/index.json`, to: `_kb/backups/chat-layout/p/c/${view}/chat/index.json` }]);
    expect(r.left.join("\n")).toMatch(/not a chat of this folder/);
  });

  it.skipIf(process.platform === "win32")("a file whose one name has backslashes isn't read as a path", () => {
    const { top, kb, w } = place(5);
    w("projects/p/c/hardware/project.json", "{}");
    w("projects/p/c/hardware\\..\\..\\..\\..\\..\\..\\..\\planted.txt", "x");
    w("projects/p/c/hardware\\..\\..\\..\\..\\..\\..\\_kb\\planted.txt", "x");
    try { host.migrateKbV6(kb); } catch { /* the rest of this small cell may not be enough for it */ }
    expect(readdirSync(top).sort()).toEqual(["kb", "precious.txt"]);
    expect(existsSync(join(kb, "_kb/planted.txt"))).toBe(false);
  });

  it("a merge conflict's path never reaches what every object has", () => {
    const text = '{"kind":"knowledge","schemaVersion":1}\n{"id":"a","kind":"fact","text":"t"}\n{"id":"k","kind":"conflict","record":"a","path":["__proto__","planted"],"ours":1,"theirs":2}\n';
    try { resolveJsonlConflict(text, "k", "theirs"); } catch { /* refusing is fine too */ }
    expect(({} as Record<string, unknown>)["planted"]).toBeUndefined();
  });
});

describe("the guard under every step", () => {
  it.skipIf(process.platform === "win32").each(["projects", "libraries", "_kb/local"])("a person's own link at the top (%s) comes up to date where it leads; one further down doesn't lead out", (dir) => {
    const { top, kb, w } = place(5), away = join(top, "away");
    w("projects/p/README.md", "---\nid: project-p\nkind: project\nschemaVersion: 2\ntitle: p\n---\n");
    w("projects/p/c/cell.json", JSON.stringify({ id: "c", kind: "cell", schemaVersion: 2 }));
    w("projects/p/c/hardware/project.json", "{}");
    mkdirSync(join(kb, dir), { recursive: true });
    renameSync(join(kb, dir), away);
    symlinkSync(away, join(kb, dir));
    all(kb);
    expect(JSON.parse(readFileSync(join(kb, "_kb/kb.json"), "utf8"))).toMatchObject({ kbSchemaVersion: 22 });
    expect(existsSync(join(kb, "projects/p/c.cell/views/schematic/project.json"))).toBe(true);
    const out = join(top, "out");
    mkdirSync(out);
    symlinkSync(out, join(kb, dir, "further"));
    held.inFolder(kb, () => {
      held.writeFileSync(join(kb, dir, "fine.txt"), "x");
      expect(() => held.writeFileSync(join(kb, dir, "further/x.txt"), "x")).toThrow(held.OutsideFolderError);
      expect(() => held.writeFileSync(join(kb, "../x.txt"), "x")).toThrow(held.OutsideFolderError);
      symlinkSync(out, join(kb, "later")); // appeared after it began
      expect(() => held.writeFileSync(join(kb, "later/x.txt"), "x")).toThrow(held.OutsideFolderError);
    });
    expect(readdirSync(out)).toEqual([]);
  });

  it("refuses moving, writing, making and deleting outside, by name and through a link, and before a plan is written", () => {
    const { top, kb } = place(21);
    mkdirSync(join(top, "away"));
    const linked = process.platform !== "win32";
    mkdirSync(join(kb, "sub"));
    if (linked) symlinkSync(join(top, "away"), join(kb, "sub/link"));
    const tries: (() => unknown)[] = [];
    for (const p of ["../precious.txt", ...(linked ? ["sub/link/x"] : [])].map((x) => join(kb, x)))
      tries.push(() => held.writeFileSync(p, "x"), () => held.appendFileSync(p, "x"), () => held.renameSync(p, join(kb, "in")), () => held.renameSync(join(kb, "_kb/kb.json"), p), () => held.cpSync(join(kb, "_kb/kb.json"), p), () => held.mkdirSync(`${p}/d`, { recursive: true }), () => held.rmSync(p), () => held.unlinkSync(p), () => held.rmdirSync(p));
    for (const t of tries) expect(() => held.inFolder(kb, t)).toThrow(/outside the knowledge base/);
    for (const rel of ["../x", "a/../../x", "a\\..\\..\\x", join(top, "x"), ...(linked ? ["sub/link/x"] : [])]) expect(() => held.inFolder(kb, () => held.checkPlanned(kb, rel)), rel).toThrow(/outside the knowledge base/);
    expect(() => held.inFolder(kb, () => held.inFolder(top, () => 1))).toThrow(/outside/);
    expect(readdirSync(join(top, "away"))).toEqual([]);
    expect(readFileSync(join(top, "precious.txt"), "utf8")).toBe("precious");
    held.inFolder(kb, () => held.writeFileSync(join(kb, "fine"), "x"));
    expect(existsSync(join(kb, "fine"))).toBe(true);
  });

  it("every migration takes its changing functions from it, and runs in it", () => {
    const files = readdirSync(import.meta.dirname).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => [f, readFileSync(join(import.meta.dirname, f), "utf8")] as const).filter(([, t]) => /^(export )?function migrate/m.test(t));
    files.push(["library-migrate.ts", readFileSync(join(import.meta.dirname, "../../server/src/library-migrate.ts"), "utf8")]);
    expect(files.length).toBeGreaterThan(20);
    for (const [f, t] of files) {
      expect(t, f).not.toMatch(/from "node:fs/);
      for (const [, name] of t.matchAll(/^export function (migrate\w+)\(/gm)) expect(t, `${f} ${name}`).toContain(`inFolder(a[0], () => ${name}In(...a))`);
    }
    // What they share.
    for (const f of ["library-folder.ts", "knowledge-dir.ts", "netlist-cleanup.ts", "datasheet-view.ts", "jsonl-files.ts"]) expect(readFileSync(join(import.meta.dirname, f), "utf8"), f).not.toMatch(/from "node:fs/);
  });

  it("an empty knowledge base of every old version still comes up to date", () => {
    for (const v of [1, 3, 5, 8, 12, 17, 20, 21]) {
      const { kb } = place(v);
      all(kb);
      expect(JSON.parse(readFileSync(join(kb, "_kb/kb.json"), "utf8")).kbSchemaVersion).toBe(22);
    }
  });
});
