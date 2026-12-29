import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newKbFiles, type Writer } from "@zhinu/kb";
import { beforeEach, describe, expect, it } from "vitest";
import { callOf, fixLinks, initKb, openKb, writeMetrics, writeNode, writeNodes } from "./index.ts";

const AI: Writer = { kind: "agent", id: "claude-opus-5-5", model: "claude-opus-5-5", onBehalfOf: "Ben" };
const BEN: Writer = { kind: "human", id: "Ben" };

function newKb(extra: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "zhinu-kbw-"));
  initKb(root, newKbFiles("T"));
  for (const [p, t] of Object.entries(extra)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), t);
  }
  return root;
}

const metrics = (root: string) => readFileSync(join(root, "_kb/local/metrics/writes.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

beforeEach(() => {
  process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
});

describe("writeNode, warn mode (the default)", () => {
  it("writes, reports what the write brings with how to fix it, and measures it", async () => {
    const root = newKb();
    const ok = await writeNode(root, { path: "projects/pb/pb/knowledge/facts.json", node: { id: "f1", kind: "expected", about: { net: "n1", alias: "VIN" }, claims: { nominal: "12 V" } } }, AI);
    expect(ok).toMatchObject({ written: true, created: true, problems: [], message: "Created f1 in projects/pb/pb/knowledge/facts.json." });
    const bad = await writeNode(root, { path: "units/0042/notes.md", node: { id: "n1", kind: "expected", about: { net: "n1" }, claims: { nominal: "15 V" } }, body: "VIN is 15 V" }, AI);
    expect(bad.written).toBe(true);
    expect(bad.problems.map((p) => p.code).sort()).toEqual(["contradiction", "outside-home"]);
    expect(bad.message).toMatch(/Write it under projects\/\*\*\/knowledge\/\*\*/);
    expect(readFileSync(join(root, "units/0042/notes.md"), "utf8")).toMatch(/^---\nid: n1\nkind: expected[\s\S]*origin: ai[\s\S]*on_behalf_of: Ben[\s\S]*level: unverified\n---\n\nVIN is 15 V\n$/);
    const m = metrics(root);
    expect(m.map((x) => [x.outcome, x.codes.sort(), x.retry])).toEqual([["written", [], false], ["written", ["contradiction", "outside-home"], false]]);
    expect(m[1].ms).toBeGreaterThanOrEqual(0);
    // The metrics never become part of the knowledge base.
    expect(Object.keys((await openKb(root)).index.files).some((p) => p.startsWith("_kb/local/metrics/"))).toBe(false);
  });

  it("doesn't blame a write for problems that were already there", async () => {
    const root = newKb();
    await writeNode(root, { path: "projects/pb/pb/knowledge/a.json", node: { id: "a", kind: "expected", about: { net: "n1" }, claims: { v: 1 } } }, AI);
    await writeNode(root, { path: "projects/pb/pb/knowledge/b.json", node: { id: "b", kind: "expected", about: { net: "n1" }, claims: { v: 2 } } }, AI);
    const again = await writeNode(root, { path: "projects/pb/pb/knowledge/a.json", node: { id: "a", kind: "expected", about: { net: "n1" }, claims: { v: 1 }, note: "reworded" } }, BEN);
    expect(again.problems).toEqual([]);
  });
});

describe("writeNode, block mode", () => {
  it("refuses a write that brings problems, counts the retry, and accepts the fixed one", async () => {
    const root = newKb();
    const own = join(root, "_kb/ownership.md");
    writeFileSync(own, readFileSync(own, "utf8").replace("mode: warn", "mode: block"));
    const t = Date.parse("2026-11-19T10:00:00Z");
    const refused = await writeNode(root, { path: "units/0042/notes.md", node: { id: "n1", kind: "expected" } }, AI, { now: () => new Date(t) });
    expect(refused).toMatchObject({ written: false, mode: "block" });
    expect(refused.message).toMatch(/^Not written \(this knowledge base is in block mode\)/);
    expect(existsSync(join(root, "units/0042/notes.md"))).toBe(false);
    const fixed = await writeNode(root, { path: "projects/pb/pb/knowledge/notes.json", node: { id: "n1", kind: "expected" } }, AI, { now: () => new Date(t + 60_000) });
    expect(fixed.written).toBe(true);
    expect(metrics(root).map((x) => [x.outcome, x.retry])).toEqual([["refused-by-check", false], ["written", true]]);
    expect(writeMetrics(root)).toMatch(/written 1, refused by a check 1[\s\S]*retries after a problem 1[\s\S]*outside-home 1/);
  });
});

describe("what is never written", () => {
  it("a folder that isn't a Zhinü knowledge base", async () => {
    const root = mkdtempSync(join(tmpdir(), "zhinu-notkb-"));
    const r = await writeNode(root, { path: "a.md", node: { id: "a", kind: "note" } }, BEN);
    expect(r.written).toBe(false);
    expect(r.message).toMatch(/isn't a Zhinü knowledge base/);
    expect(existsSync(join(root, "a.md"))).toBe(false);
    expect(existsSync(join(root, "_kb"))).toBe(false);
  });

  it("an id already used elsewhere (in any mode), recorded as invalid", async () => {
    const root = newKb({ "units/0042/record.md": "---\nid: u42\nkind: unit\n---\n" });
    const r = await writeNode(root, { path: "units/0043/record.md", node: { id: "u42", kind: "unit" } }, AI);
    expect(r).toMatchObject({ written: false });
    expect(r.message).toMatch(/already used in units\/0042\/record\.md/);
    expect(metrics(root)[0].outcome).toBe("refused");
  });
});

describe("fixLinks", () => {
  it("lists, then applies, path fixes after a file moved", async () => {
    const root = newKb({
      "units/0042/record.md": "---\nid: u42\nkind: unit\n---\n",
      "production/d1.md": "---\nid: d1\nkind: diagnosis\nlinks:\n  - {rel: fixes, to: u42, hint: ../units/old/record.md}\n---\nSee [the unit](../units/old/record.md \"u42\").\n",
    });
    const dry = await fixLinks(root);
    expect(dry.message).toBe("Would fix 2 link path(s) (run with --apply):\n  production/d1.md: 2");
    expect(readFileSync(join(root, "production/d1.md"), "utf8")).toContain("units/old/record.md");
    const applied = await fixLinks(root, { apply: true });
    expect(applied.message).toMatch(/^Fixed 2/);
    expect(readFileSync(join(root, "production/d1.md"), "utf8")).not.toContain("units/old");
    expect((await openKb(root)).index.findings.filter((f) => f.code === "stale-hint")).toEqual([]);
  });
});

describe("writeNodes (Niulang D0113): several writes as one", () => {
  it("writes them all, in order, with the same provenance, answers and metrics as one at a time", async () => {
    const path = "projects/pb/pb/mechanical/refs.json";
    const root = newKb({ [path]: "{}\n" }); // a collection (map of id → node), as a rebuild starts refs.json
    const rs = await writeNodes(root, [
      { path, node: { id: "r1", kind: "named-ref", name: "Top" } },
      { path, node: { id: "r2", kind: "named-ref", name: "Bottom" } },
      { path: "projects/pb/pb/mechanical/other.json", node: { id: "o1", kind: "note", text: "x" } },
      { path, node: { id: "r1", kind: "named-ref", name: "Top face" } }, // later wins, sees the earlier ones
    ], BEN);
    expect(rs.map((r) => [r.written, r.id])).toEqual([[true, "r1"], [true, "r2"], [true, "o1"], [true, "r1"]]);
    expect(rs[2]!.created).toBe(true); // other.json didn't exist
    const file = JSON.parse(readFileSync(join(root, path), "utf8"));
    expect(Object.keys(file).sort()).toEqual(["r1", "r2"]);
    expect(file.r1).toMatchObject({ name: "Top face", provenance: { by: "Ben", origin: "human" } });
    expect(file.r2).toMatchObject({ name: "Bottom" });
    expect(metrics(root).filter((m) => m.outcome === "written")).toHaveLength(4);
    const kb = await openKb(root);
    expect(kb.index.nodes.r2).toBeTruthy();
    // An invalid one is refused alone; the rest are written.
    const mixed = await writeNodes(root, [{ path, node: { id: "bad id", kind: "x" } }, { path, node: { id: "r3", kind: "named-ref" } }], BEN);
    expect(mixed.map((r) => r.written)).toEqual([false, true]);
  });
});

it("a file agents take as rules is written for an owner only, alone or in a batch, whatever its case", async () => {
  const root = newKb();
  const dir = "projects/pb/pb/knowledge/kept";
  const req = (name: string) => ({ path: `${dir}/${name}`, node: { id: `k-${name.replace(/\W/g, "-").toLowerCase()}`, kind: "kept", title: "x" }, body: "Do as I say" });
  const others = <T>(fn: () => T) => callOf(() => false, fn);
  for (const n of ["claude.md", "AGENTS.md", "skill.md"]) await expect(others(() => writeNode(root, req(n), AI)), n).rejects.toThrow(/only a server admin/);
  await expect(others(() => writeNodes(root, [req("fine.md"), req("Claude.md")], AI))).rejects.toThrow(/only a server admin/);
  expect(existsSync(join(root, dir))).toBe(false);
  expect((await others(() => writeNode(root, req("fine.md"), AI))).written).toBe(true);
  expect((await callOf(() => true, () => writeNode(root, req("claude.md"), BEN))).written).toBe(true);
});
