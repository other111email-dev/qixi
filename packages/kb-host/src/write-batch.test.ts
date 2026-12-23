/**
 * A batch of writes checked by one open and kept (batch 41 n3): `writeChecked` opens once with every file overridden,
 * writes, and makes that open the kept one (`adoptOpen`); never when the tree changed meanwhile. Index saves held
 * while a command runs are written once after it, bounded per folder.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newKbFiles } from "@zhinu/kb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { flushIndexSaves, forgetKeptOpen, holdIndexSaves, indexSaveCount, openKb, pendingIndexSaves, writeNodes } from "./index.ts";

const made: string[] = [];
beforeEach(() => {
  process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
  made.push(process.env.ZHINU_CACHE_DIR);
  forgetKeptOpen();
});
afterEach(() => {
  flushIndexSaves();
  forgetKeptOpen();
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "zhinu-batch-"));
  made.push(root);
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), t);
  }
  return root;
}
const w = { id: "tester", kind: "human" as const };
const counting = () => {
  const c = { opens: 0, built: 0 };
  const open: typeof openKb = async (r, o) => {
    c.opens++;
    const k = await openKb(r, o);
    if (k.reread > 0 || o?.override || o?.overrides) c.built++;
    return k;
  };
  return { c, open };
};

describe("a batch of writes (batch 41 n3)", () => {
  it("two files in one batch: one open before, one check-open, none after; the next open is that one", async () => {
    const root = tree({ ...newKbFiles("T"), "notes/a.md": "---\nid: a\n---\n# A\n" });
    await openKb(root);
    const { c, open } = counting();
    const rs = await writeNodes(root, [
      { path: "notes/b.json", node: { id: "b", kind: "expected", claims: { v: 1 } } },
      // c links to b, written in the same batch: not a broken link (each file was checked alone before).
      { path: "notes/c.json", node: { id: "c", kind: "expected", claims: { v: 2 }, links: ["b"] } },
    ], w, { open });
    expect(rs.map((r) => r.written)).toEqual([true, true]);
    expect(rs[1]!.problems.filter((p) => p.code === "broken-link")).toEqual([]);
    expect(c).toEqual({ opens: 2, built: 1 });
    const next = await openKb(root);
    expect(next.reread).toBe(0); // the adopted check-open, kept
    expect(Object.keys(next.index.nodes)).toEqual(expect.arrayContaining(["a", "b", "c"]));
    // The kept index is the one a fresh build gives.
    forgetKeptOpen();
    const fresh = await openKb(root);
    expect(Object.keys(fresh.index.nodes).sort()).toEqual(Object.keys(next.index.nodes).sort());
    expect(fresh.index.edges).toEqual(next.index.edges);
  });

  it("a file another program changed between the check and the write: nothing adopted, the next open sees it", async () => {
    const root = tree({ ...newKbFiles("T"), "notes/a.md": "---\nid: a\n---\n# A\n" });
    await openKb(root);
    const open: typeof openKb = async (r, o) => {
      const k = await openKb(r, o);
      // Right after the check-open, before the batch is written: someone else edits a.md.
      if (o?.overrides) writeFileSync(join(root, "notes/a.md"), "---\nid: a\n---\n# A changed outside\n");
      return k;
    };
    const rs = await writeNodes(root, [
      { path: "notes/b.json", node: { id: "b", kind: "expected", claims: { v: 1 } } },
      { path: "notes/c.json", node: { id: "c", kind: "expected", claims: { v: 2 } } },
    ], w, { open });
    expect(rs.every((r) => r.written)).toBe(true);
    const next = await openKb(root);
    expect(next.index.nodes.a!.title).toBe("A changed outside");
    expect(Object.keys(next.index.nodes)).toEqual(expect.arrayContaining(["b", "c"]));
  });

  it("index saves held during a command are written once, after it; bounded per folder", async () => {
    const roots = [0, 1, 2, 3, 4, 5].map((i) => tree({ ...newKbFiles(`T${i}`), "notes/a.md": `---\nid: a\n---\n# A${i}\n` }));
    const saves0 = indexSaveCount();
    const release = holdIndexSaves();
    // Three opens of a changing tree: each would have saved its index.
    for (let i = 0; i < 3; i++) {
      writeFileSync(join(roots[0]!, "notes/a.md"), `---\nid: a\n---\n# A v${i}\n`);
      await openKb(roots[0]!);
    }
    expect(indexSaveCount()).toBe(saves0);
    expect(pendingIndexSaves()).toBe(1);
    // Bound: at most 4 folders wait (KEEP_BUILT); the oldest is written to make room.
    for (const r of roots.slice(1)) await openKb(r);
    expect(pendingIndexSaves()).toBe(4);
    expect(indexSaveCount()).toBe(saves0 + 2);
    release();
    release(); // a second release does nothing
    await new Promise((r) => setImmediate(r));
    expect(pendingIndexSaves()).toBe(0);
    expect(indexSaveCount()).toBe(saves0 + 6);
    // What was written is the last index of that folder.
    expect(readFileSync(join(roots[0]!, "_kb/local/index/nodes.jsonl"), "utf8")).toContain("A v2");
  });

  it("nested holds: saved when the last one ends", async () => {
    const root = tree({ ...newKbFiles("T"), "notes/a.md": "---\nid: a\n---\n# A\n" });
    const saves0 = indexSaveCount();
    const outer = holdIndexSaves();
    const inner = holdIndexSaves();
    await openKb(root);
    inner();
    await new Promise((r) => setImmediate(r));
    expect(indexSaveCount()).toBe(saves0);
    outer();
    await new Promise((r) => setImmediate(r));
    expect(indexSaveCount()).toBe(saves0 + 1);
  });

  it("a retry is still found behind a long old metrics log (only its end is read)", async () => {
    const root = tree({ ...newKbFiles("T"), "notes/a.md": "---\nid: a\n---\n# A\n" });
    const log = join(root, "_kb/local/metrics/writes.jsonl");
    mkdirSync(join(log, ".."), { recursive: true });
    const now = new Date("2026-12-21T12:00:00.000Z");
    // 20,000 lines from a day before (~3 MB), then one write of b with a problem five minutes ago.
    const old = Array.from({ length: 20_000 }, (_, i) => JSON.stringify({ at: "2026-12-20T12:00:00.000Z", by: "tester", id: `x${i}`, mode: "warn", outcome: "written", codes: [], ms: 1, retry: false })).join("\n");
    writeFileSync(log, `${old}\n${JSON.stringify({ at: "2026-12-21T11:55:00.000Z", by: "tester", id: "b", mode: "warn", outcome: "written", codes: ["broken-link"], ms: 1, retry: false })}\n`);
    await writeNodes(root, [{ path: "notes/b.json", node: { id: "b", kind: "expected", claims: { v: 1 } } }, { path: "notes/c.json", node: { id: "c", kind: "expected", claims: { v: 1 } } }], w, { now: () => now });
    const lines = readFileSync(log, "utf8").trim().split("\n").slice(-2).map((l) => JSON.parse(l) as { id: string; retry: boolean });
    expect(lines.map((l) => [l.id, l.retry])).toEqual([["b", true], ["c", false]]);
  });
});
