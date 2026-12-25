/** A view's nodes written at the same moment as others are all kept (batch 46 item 1; kb-host write-turn.ts). */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newKbFiles } from "@zhinu/kb";
import { initKb, writeNode } from "@zhinu/kb-host";
import { expect, it } from "vitest";
import { readNodeMap, writeViewNodes } from "./view-store.ts";

it("view writes and a knowledge write at once: nothing lost, builds included", async () => {
  process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
  const root = join(mkdtempSync(join(tmpdir(), "zhinu-view-turn-")), "kb"), ben = { kind: "human" as const, id: "Ben" };
  initKb(root, newKbFiles("T"));
  const path = "projects/box/box/views/3d/3d.jsonl";
  const tree = (b: string) => ({ path, node: { id: `${b}-tree`, kind: "body-tree", body: b, features: [], result: { volume: b.length } } });
  const rs = await Promise.all([
    writeViewNodes(root, [tree("a")], ben),
    writeNode(root, { path: "projects/box/box/knowledge/facts.jsonl", node: { id: "f", kind: "fact", text: "x" } }, ben),
    writeViewNodes(root, [tree("bb"), tree("ccc")], ben),
  ]);
  expect(rs.flat().every((r) => r.written)).toBe(true);
  const nodes = readNodeMap(root, path);
  expect(Object.keys(nodes).sort()).toEqual(["a-tree", "bb-tree", "ccc-tree"]);
  expect(Object.values(nodes).map((n) => (n.result as { volume: number }).volume).sort()).toEqual([1, 2, 3]);
});
