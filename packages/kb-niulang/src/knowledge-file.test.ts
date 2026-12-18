/** Niulang's knowledge in knowledge.jsonl (Qixi Q0012): old map files folded in, nothing else in them lost. */
import { knowledgeTextAt } from "@zhinu/kb-host";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readKnowledgeKinds, writeKnowledgeKinds } from "./knowledge-file.ts";

const tmps: string[] = [];
afterEach(() => { for (const t of tmps.splice(0)) rmSync(t, { recursive: true, force: true }); });

describe("knowledge-file", () => {
  it("folds a kind from an old map file into knowledge.jsonl, keeping the file while other nodes are in it (review fix)", () => {
    const root = mkdtempSync(join(tmpdir(), "nl-kn-"));
    tmps.push(root);
    const dir = "projects/p/c/views/3d/knowledge";
    mkdirSync(join(root, dir), { recursive: true });
    const prov = { by: "Ben", date: "2026-12-01T00:00:00Z", origin: "human" };
    writeFileSync(join(root, dir, "measurements.json"), JSON.stringify({ m1: { id: "m1", kind: "measurement", value: 2, provenance: prov }, n1: { id: "n1", kind: "note", text: "keep me" } }));
    const jsonl = `${dir}/knowledge.jsonl`, old = `${dir}/measurements.json`;
    const nodes = readKnowledgeKinds(root, jsonl, ["measurement"], old);
    expect(Object.keys(nodes)).toEqual(["m1"]);
    writeKnowledgeKinds(root, jsonl, ["measurement"], nodes, old);
    expect(JSON.parse(readFileSync(join(root, old), "utf8"))).toEqual({ n1: { id: "n1", kind: "note", text: "keep me" } });
    const line = knowledgeTextAt(join(root, jsonl)).trim().split("\n").map((l) => JSON.parse(l)).find((l) => l.id === "m1");
    expect(line).toMatchObject({ kind: "measurement", value: 2, prov: { by: "Ben", at: "2026-12-01T00:00:00Z" } });
    expect(readKnowledgeKinds(root, jsonl, ["measurement"], old).m1).toMatchObject({ provenance: { by: "Ben", date: "2026-12-01T00:00:00Z" } });
    // With only folded nodes left, the old file goes.
    writeFileSync(join(root, old), JSON.stringify({ m1: { id: "m1", kind: "measurement", value: 3 } }));
    writeKnowledgeKinds(root, jsonl, ["measurement"], readKnowledgeKinds(root, jsonl, ["measurement"], old), old);
    expect(existsSync(join(root, old))).toBe(false);
  });
});
