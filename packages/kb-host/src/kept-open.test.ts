/**
 * The kept plain open (batch 37 s1): handed back only while the tree is the very same; never a stale one (the stamp
 * cases of batch 36's review).
 */
import { mkdirSync, mkdtempSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newKbFiles } from "@zhinu/kb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forgetKeptOpen, openKb, setRacyWindowMs, writeNode } from "./index.ts";

const racyDefault = setRacyWindowMs(2000);
setRacyWindowMs(racyDefault);
const made: string[] = [];
beforeEach(() => {
  process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
  made.push(process.env.ZHINU_CACHE_DIR);
  forgetKeptOpen();
});
afterEach(() => {
  setRacyWindowMs(racyDefault);
  forgetKeptOpen();
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "zhinu-kept-"));
  made.push(root);
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), t);
  }
  return root;
}
const A = (title: string) => `---\nid: a\n---\n# ${title}\n`;
const old = new Date("2025-01-02T03:04:05.000Z");
/** Wait until the file clock (coarse: a few ms) moved past a file's ctime: with the racy rule off, two writes in one tick have one stamp, which is what the 2 s racy window covers in use (batch 37 fixBCD). */
const nextCtimeTick = (path: string) => {
  const was = statSync(path).ctimeMs;
  const probe = `${path}.tick`;
  for (let i = 0; i < 10_000; i++) {
    writeFileSync(probe, "");
    const moved = statSync(probe).ctimeMs > was;
    rmSync(probe);
    if (moved) return;
  }
  throw new Error("the file clock didn't move");
};

describe("a file moved while the knowledge base is opened (batch 44 rME)", () => {
  it("is found where it is now, not \"no such file\"", async () => {
    const root = tree({ ...newKbFiles("T"), "a.md": A("A"), "p/z.md": A("Z").replace("id: a", "id: z"), "p/y.md": A("Y").replace("id: a", "id: y") });
    const opening = openKb(root); // listed, and the first file read; the rest after this turn
    renameSync(join(root, "p/z.md"), join(root, "p/moved.md"));
    rmSync(join(root, "p/y.md"));
    const { index } = await opening;
    expect(Object.keys(index.files)).toContain("p/moved.md");
    expect(Object.keys(index.files)).not.toContain("p/z.md");
    expect(Object.keys(index.files)).not.toContain("p/y.md");
  });
});

describe("the kept plain open (batch 37 s1)", () => {
  it("hands back the last open while nothing changed, racy files included (checked by content)", async () => {
    const root = tree({ ...newKbFiles("T"), "a.md": A("A one") }); // all just written: racy
    const first = await openKb(root);
    expect(first.reread).toBeGreaterThan(0);
    const second = await openKb(root);
    expect(second.reread).toBe(0);
    expect(second.index).toBe(first.index);
  });

  it("never hands back a stale open: a same-size edit in the racy window", async () => {
    const root = tree({ ...newKbFiles("T"), "a.md": A("A one") });
    expect((await openKb(root)).index.nodes.a!.title).toBe("A one");
    writeFileSync(join(root, "a.md"), A("A two"));
    expect((await openKb(root)).index.nodes.a!.title).toBe("A two");
  });

  it("never hands back a stale open: same size, mtime set back, outside the racy window by mtime", async () => {
    setRacyWindowMs(0); // no racy rule at all: only the stamp (size, mtime, ctime, inode) speaks
    const root = tree({ ...newKbFiles("T"), "a.md": A("A one") });
    utimesSync(join(root, "a.md"), old, old);
    expect((await openKb(root)).index.nodes.a!.title).toBe("A one");
    nextCtimeTick(join(root, "a.md"));
    writeFileSync(join(root, "a.md"), A("A two"));
    utimesSync(join(root, "a.md"), old, old); // same size, same mtime: the ctime moved
    expect((await openKb(root)).index.nodes.a!.title).toBe("A two");
  });

  it("never hands back a stale open: replaced by rename with the same size and mtime (a new inode)", async () => {
    setRacyWindowMs(0);
    const root = tree({ ...newKbFiles("T"), "a.md": A("A one") });
    utimesSync(join(root, "a.md"), old, old);
    expect((await openKb(root)).index.nodes.a!.title).toBe("A one");
    writeFileSync(join(root, "a.md.tmp"), A("A two"));
    utimesSync(join(root, "a.md.tmp"), old, old);
    renameSync(join(root, "a.md.tmp"), join(root, "a.md"));
    expect((await openKb(root)).index.nodes.a!.title).toBe("A two");
  });

  it("a racy file kept by its content: the same text rewritten is the same open, other text is not", async () => {
    const root = tree({ ...newKbFiles("T"), "a.md": A("A one") });
    const first = await openKb(root);
    writeFileSync(join(root, "a.md"), A("A one")); // same text, new ctime: the stamp moved, so it's built again
    const second = await openKb(root);
    expect(second.index.nodes.a!.title).toBe("A one");
    expect(second.index).not.toBe(first.index);
    expect((await openKb(root)).index).toBe(second.index); // and that one is kept
  });

  it("a file added or removed, kb.json or ownership changed: built again", async () => {
    const root = tree({ ...newKbFiles("T"), "a.md": A("A one") });
    await openKb(root);
    writeFileSync(join(root, "b.md"), "---\nid: b\n---\n# B\n");
    expect((await openKb(root)).index.nodes.b).toBeTruthy();
    rmSync(join(root, "b.md"));
    expect((await openKb(root)).index.nodes.b).toBeUndefined();
    const own = join(root, "_kb/ownership.md");
    const before = (await openKb(root)).index.ownership?.mode;
    writeFileSync(own, (await import("node:fs")).readFileSync(own, "utf8").replace(/mode: *warn/, "mode: block"));
    const after = (await openKb(root)).index.ownership?.mode;
    expect(before).toBe("warn");
    expect(after).toBe("block");
  });

  it("an open with plugins or an override never takes or leaves the kept one", async () => {
    const root = tree({ ...newKbFiles("T"), "a.md": A("A one") });
    const plain = await openKb(root);
    const withPlugin = await openKb(root, { plugins: [{ name: "x", contribute: () => ({ subjects: [{ key: "x:1", aliases: ["X"] }] }) }] });
    expect(withPlugin.index).not.toBe(plain.index);
    expect(withPlugin.index.subjects["x:1"]).toBeTruthy();
    const over = await openKb(root, { override: { path: "a.md", text: A("A over") } });
    expect(over.index.nodes.a!.title).toBe("A over");
    const again = await openKb(root);
    expect(again.index).toBe(plain.index);
    expect(again.index.subjects["x:1"]).toBeUndefined();
  });

  it("a write's checked open is the next write's before (one build per write)", async () => {
    const root = tree({ ...newKbFiles("T"), "notes/a.md": A("A one") });
    let opens = 0;
    let built = 0;
    const counting: typeof openKb = async (r, o) => {
      opens++;
      const k = await openKb(r, o);
      if (k.reread > 0 || o?.override) built++;
      return k;
    };
    const w = { id: "tester", kind: "human" as const };
    await openKb(root);
    const r1 = await writeNode(root, { path: "notes/b.json", node: { id: "b", kind: "expected", claims: { v: 1 } } }, w, { open: counting });
    expect(r1.written).toBe(true);
    const r2 = await writeNode(root, { path: "notes/c.json", node: { id: "c", kind: "expected", claims: { v: 2 } } }, w, { open: counting });
    expect(r2.written).toBe(true);
    // Batch 41 n3: no "after" open any more; each write's "as it would be" open becomes the kept open once written
    // (adoptOpen), so it is the next write's "before".
    expect(opens).toBe(4);
    // Built: each write's "as it would be" only; both "before"s were the kept open.
    expect(built).toBe(2);
    const now = await openKb(root);
    expect(Object.keys(now.index.nodes)).toEqual(expect.arrayContaining(["a", "b", "c"]));
  });

  it("stat sanity: a rename really gives a new inode on this file system", () => {
    const root = tree({ "x": "1" });
    const ino = statSync(join(root, "x")).ino;
    writeFileSync(join(root, "y"), "2");
    renameSync(join(root, "y"), join(root, "x"));
    expect(statSync(join(root, "x")).ino).not.toBe(ino);
  });
});
