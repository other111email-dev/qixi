import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newKbFiles } from "@zhinu/kb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forgetBuiltIndexes, formatCheck, formatShow, initKb, keptIndexFolders, openKb, setRacyWindowMs } from "./index.ts";

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), t);
  }
  return root;
}

function allFiles(root: string, rel = ""): string[] {
  return readdirSync(join(root, rel), { withFileTypes: true }).flatMap((d) => {
    const r = rel ? `${rel}/${d.name}` : d.name;
    return d.isDirectory() ? allFiles(root, r) : [r];
  });
}

beforeEach(() => {
  process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
});
// Tests that count re-reads of files they have just written turn the racy window off; this puts it back.
const racyDefault = setRacyWindowMs(2000);
setRacyWindowMs(racyDefault);
afterEach(() => void setRacyWindowMs(racyDefault));

describe("openKb", () => {
  it("never writes into a folder that isn't a knowledge base (an audit changes nothing)", async () => {
    const root = tree({ "README.md": "# Somebody's notes\n\nSee [x](x.md).\n", "x.md": "# X\n" });
    const before = allFiles(root).sort();
    const kb = await openKb(root);
    expect(allFiles(root).sort()).toEqual(before);
    expect(kb.indexDir.startsWith(process.env.ZHINU_CACHE_DIR!)).toBe(true);
    expect(readdirSync(kb.indexDir).sort()).toEqual(["README.md", "aliases.jsonl", "cache.json", "edges.jsonl", "nodes.jsonl"]);
  });

  it("keeps the index in _kb/local/index/ of a Zhinü knowledge base, and rebuilds incrementally", async () => {
    setRacyWindowMs(0); // files written just now would be read again (racy)
    const root = tree({ ...newKbFiles("T"), "a.md": "---\nid: a\nabout: {unit: \"7\"}\n---\n# A\n", "b.md": "# B\n\n[a](a.md \"a\")\n" });
    const first = await openKb(root);
    expect(first.indexDir).toBe(join(root, "_kb", "local", "index"));
    expect(first.reread).toBeGreaterThan(0);
    expect(readFileSync(join(root, "_kb/local/index/nodes.jsonl"), "utf8")).toContain('"id":"a"');
    const second = await openKb(root);
    expect(second.reread).toBe(0);
    expect(second.index.edges).toEqual(first.index.edges);
    // The index never indexes itself.
    expect(Object.keys(second.index.files).some((p) => p.startsWith("_kb/local/index/"))).toBe(false);
  });

  it("writes a deleted or changed index file again, and reuses this process's last build (batch 36 f4)", async () => {
    setRacyWindowMs(0); // files written just now would be read again (racy)
    const root = tree({ ...newKbFiles("T"), "a.md": "---\nid: a\n---\n# A\n" });
    const first = await openKb(root);
    rmSync(first.indexDir, { recursive: true });
    const second = await openKb(root);
    expect(second.reread).toBe(0); // the files came from this process's last build, not the deleted cache.json
    expect(readdirSync(second.indexDir).sort()).toEqual(["README.md", "aliases.jsonl", "cache.json", "edges.jsonl", "nodes.jsonl"]);
    writeFileSync(join(second.indexDir, "nodes.jsonl"), "{}\n");
    await openKb(root);
    expect(readFileSync(join(second.indexDir, "nodes.jsonl"), "utf8")).toContain('"id":"a"');
    forgetBuiltIndexes();
    writeFileSync(join(root, "a.md"), "---\nid: a\n---\n# A changed\n");
    const third = await openKb(root);
    expect(third.reread).toBe(1); // from cache.json on disk again: only the changed file is read
    expect(third.index.nodes.a!.title).toBe("A changed");
  });

  it("sees a same-size edit with the same modification time (batch 36 review: racy stamps)", async () => {
    const root = tree({ ...newKbFiles("T"), "a.md": "---\nid: a\n---\n# A one\n" });
    const t = new Date("2025-01-02T03:04:05.000Z");
    utimesSync(join(root, "a.md"), t, t);
    expect((await openKb(root)).index.nodes.a!.title).toBe("A one");
    // Another process (an editor, Niulang, the CLI) rewrites it: same size, same mtime (a coarse clock, or set back).
    writeFileSync(join(root, "a.md"), "---\nid: a\n---\n# A two\n");
    utimesSync(join(root, "a.md"), t, t);
    expect((await openKb(root)).index.nodes.a!.title).toBe("A two");
    // And again from cache.json on disk (a fresh process).
    forgetBuiltIndexes();
    writeFileSync(join(root, "a.md"), "---\nid: a\n---\n# A six\n");
    utimesSync(join(root, "a.md"), t, t);
    expect((await openKb(root)).index.nodes.a!.title).toBe("A six");
  });

  it("writes an index file again that another process replaced with the same size and time (batch 36 review)", async () => {
    const root = tree({ ...newKbFiles("T"), "a.md": "---\nid: a\n---\n# A\n" });
    const first = await openKb(root);
    const nodes = join(first.indexDir, "nodes.jsonl");
    const mine = readFileSync(nodes, "utf8");
    const st = statSync(nodes);
    // Another process's open (another app's plugins) writes it by rename, as writeAtomic does: same size, same mtime.
    writeFileSync(`${nodes}.other`, "x".repeat(mine.length));
    renameSync(`${nodes}.other`, nodes);
    utimesSync(nodes, st.atime, st.mtime);
    await openKb(root);
    expect(readFileSync(nodes, "utf8")).toBe(mine);
  });

  it("a fresh process's open of an unchanged knowledge base rewrites no index file; a change still does (batch 41 n1)", async () => {
    setRacyWindowMs(0); // files written just now would be read again (racy)
    const root = tree({ ...newKbFiles("T"), "a.md": "---\nid: a\n---\n# A\n", "b.md": "# B\n\n[a](a.md \"a\")\n" });
    const { indexDir } = await openKb(root);
    const stamps = () => Object.fromEntries(readdirSync(indexDir).map((f) => { const st = statSync(join(indexDir, f)); return [f, `${st.ino}-${st.mtimeMs}`]; }));
    const before = stamps();
    forgetBuiltIndexes(); // as a new server process: nothing remembered of what it wrote
    expect((await openKb(root)).reread).toBe(0);
    expect(stamps()).toEqual(before);
    // A changed file: the index files that change are written (by rename: a new inode), cache.json among them.
    forgetBuiltIndexes();
    writeFileSync(join(root, "a.md"), "---\nid: a\n---\n# A changed\n");
    await openKb(root);
    const after = stamps();
    expect(after["nodes.jsonl"]).not.toBe(before["nodes.jsonl"]);
    expect(after["cache.json"]).not.toBe(before["cache.json"]);
    expect(readFileSync(join(indexDir, "nodes.jsonl"), "utf8")).toContain("A changed");
    // An index file someone emptied is written again on the next fresh open.
    forgetBuiltIndexes();
    writeFileSync(join(indexDir, "edges.jsonl"), "");
    await openKb(root);
    expect(readFileSync(join(indexDir, "edges.jsonl"), "utf8")).not.toBe("");
  });

  it("keeps records and written text for a few index folders only (batch 36 review: the server's memory)", async () => {
    forgetBuiltIndexes();
    for (let i = 0; i < 7; i++) await openKb(tree({ ...newKbFiles(`T${i}`), "a.md": `# A${i}\n` }));
    expect(keptIndexFolders()).toEqual({ built: 4, written: 4, cache: 4 });
  });

  it("answers show and check in plain text", async () => {
    const root = tree({ "a.md": "---\nid: a\nabout: [{net: n1, alias: VIN}]\n---\n# A\n", "b.md": "# B\n\nVIN droops; see [a](a.md \"a\") and [gone](gone.md).\n" });
    const { index } = await openKb(root);
    expect(formatShow(index, "VIN")).toMatch(/subject net:n1 \(VIN\)\nabout this \(1\):\n  document:\n    A \[a\][\s\S]*mentions "VIN" ← B/);
    expect(formatCheck(index)).toMatch(/1 broken[\s\S]*broken-link\s+b\.md/);
  });
});

describe("initKb", () => {
  it("starts a knowledge base and never overwrites a file", () => {
    const root = tree({ "AGENTS.md": "mine" });
    const written = initKb(root, newKbFiles("Mine"));
    expect(written.sort()).toEqual([".gitattributes", ".gitignore", "_kb/README.md", "_kb/kb.json", "_kb/ownership.md", "_kb/vocabulary.jsonl", "chat/README.md", "libraries/README.md", "projects/README.md"]);
    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toBe("mine");
    expect(initKb(root, newKbFiles("Mine"))).toEqual([]);
  });
});
