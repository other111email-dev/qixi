/** A stroke's save touches its own file only (Qixi Q0107), and what `writeNode` promises still holds for it. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileChanged } from "./write-turn.ts";
import { indexSaveCount, openKb, writeNode, writeNodeAlone } from "./index.ts";

let root = "";
const PATH = "chat/ink/view.json", ben = { kind: "human" as const, id: "Ben" };
const node = (marks: string[]) => ({ schemaVersion: 3, id: "ink-1", kind: "ink", space: "view:x", marks });
const text = (p = PATH) => readFileSync(join(root, p), "utf8");
const own = (rules: string, mode = "warn") => writeFileSync(join(root, "_kb/ownership.md"), `---\nid: kb-ownership\nkind: ownership\nmode: ${mode}\nrules:\n${rules}\n---\n`);
const metrics = () => text("_kb/local/metrics/writes.jsonl").trim().split("\n").map((l) => JSON.parse(l) as { id: string; outcome: string; codes: string[]; by: string });
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "zhinu-alone-"));
  mkdirSync(join(root, "_kb"));
  writeFileSync(join(root, "_kb/kb.json"), JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 21, name: "t" }));
  own("  - kinds: [fact]\n    home: [\"projects/**\"]");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("writeNodeAlone", () => {
  it("writes the same file as writeNode, with who and when, counts it, and saves no index; the next open has it", async () => {
    const now = () => new Date("2026-12-27T10:00:00Z");
    await writeNode(root, { path: "chat/ink/full.json", node: { ...node(["a"]), id: "ink-0" } }, ben, { now });
    const saves = indexSaveCount();
    const r = await writeNodeAlone(root, { path: PATH, node: node(["a"]) }, ben, undefined, { now });
    expect(r).toMatchObject({ written: true, created: true, problems: [] });
    expect(indexSaveCount()).toBe(saves);
    expect(text()).toBe(text("chat/ink/full.json").replace("ink-0", "ink-1"));
    expect(JSON.parse(text())).toMatchObject({ provenance: { origin: "human", by: "Ben", verification: { level: "unverified" } } });
    expect(metrics().at(-1)).toMatchObject({ id: "ink-1", outcome: "written", codes: [], by: "Ben" });
    expect((await openKb(root)).index.nodes["ink-1"]).toMatchObject({ kind: "ink", path: PATH });
  });

  it("never writes over what it hasn't seen", async () => {
    await writeNodeAlone(root, { path: PATH, node: node(["a"]) }, ben, undefined);
    const was = text();
    await expect(writeNodeAlone(root, { path: PATH, node: node(["b"]) }, ben, undefined)).rejects.toThrow(FileChanged);
    // Changed while it was being checked.
    const p = writeNodeAlone(root, { path: PATH, node: node(["a", "b"]) }, ben, was);
    writeFileSync(join(root, PATH), was.replace('"a"', '"hand"'));
    await expect(p).rejects.toThrow(FileChanged);
    expect(text()).toContain("hand");
  });

  it("the ownership table still says where it belongs, and block mode still refuses", async () => {
    own("  - kinds: [ink]\n    home: [\"lab/**\"]");
    const r = await writeNodeAlone(root, { path: PATH, node: node(["a"]) }, ben, undefined);
    expect(r.written).toBe(true);
    expect(r.problems.map((p) => p.code)).toEqual(["outside-home"]);
    expect(metrics().at(-1)!.codes).toEqual(["outside-home"]);
    own("  - kinds: [ink]\n    home: [\"lab/**\"]", "block");
    expect(await writeNodeAlone(root, { path: "chat/ink/two.json", node: { ...node(["a"]), id: "ink-2" } }, ben, undefined)).toMatchObject({ written: false, mode: "block" });
    expect(existsSync(join(root, "chat/ink/two.json"))).toBe(false);
  });

  it("a node that points at something is checked against the whole knowledge base", async () => {
    const r = await writeNodeAlone(root, { path: PATH, node: { ...node(["a"]), links: [{ to: "nowhere" }] } }, ben, undefined);
    expect(r.problems.map((p) => p.code)).toEqual(["broken-link"]);
  });

  it("another node's file isn't written over", async () => {
    await writeNodeAlone(root, { path: PATH, node: node(["a"]) }, ben, undefined);
    const was = text();
    expect(await writeNodeAlone(root, { path: PATH, node: { ...node([]), id: "ink-9" } }, ben, was)).toMatchObject({ written: false });
    expect(text()).toBe(was);
  });
});
