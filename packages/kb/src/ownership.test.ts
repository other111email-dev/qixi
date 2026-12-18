import { describe, expect, it } from "vitest";
import { buildIndex, fixLinksInText, globToRegExp, newFindings, parseOwnership, planWrite, prepareNode, type FileEntry, type KbIndex } from "./index.ts";

const OWNERSHIP = `---
id: kb-ownership
kind: ownership
mode: warn
rules:
  - kinds: [expected, role]
    home: ["products/**/knowledge/**"]
    owner: design engineering
  - kinds: unit
    home: units/*/record.md
---
# Why
`;

async function index(files: Record<string, string>, ownershipText = OWNERSHIP): Promise<KbIndex> {
  const entries: FileEntry[] = Object.entries(files).map(([path, t]) => ({ path, size: t.length, stamp: `${t.length}:${t}` }));
  const { ownership } = parseOwnership(ownershipText);
  return buildIndex(entries, async (p) => files[p]!, { ...(ownership ? { ownership } : {}), kb: { format: "zhinu-kb", kbSchemaVersion: 1 } });
}

const codes = (ix: KbIndex) => ix.findings.filter((f) => f.severity !== "info").map((f) => `${f.code} ${f.node ?? f.path}`).sort();

describe("ownership table", () => {
  it("parses rules, defaults to warn, and reports a bad table instead of failing", () => {
    const ok = parseOwnership(OWNERSHIP);
    expect(ok.ownership).toEqual({ mode: "warn", rules: [
      { kinds: ["expected", "role"], home: ["products/**/knowledge/**"], owner: "design engineering" },
      { kinds: ["unit"], home: ["units/*/record.md"] },
    ] });
    expect(parseOwnership("---\nrules: []\n---\n").ownership!.mode).toBe("warn");
    expect(parseOwnership("---\nmode: strict\nrules: []\n---\n").problems[0]!.message).toMatch(/warn.*block/);
    expect(parseOwnership("no front matter").problems[0]!.code).toBe("invalid-ownership");
  });

  it("globs: * stays in a folder, ** crosses folders", () => {
    expect(globToRegExp("products/**/knowledge/**").test("products/robot/arm/driver/knowledge/facts.json")).toBe(true);
    expect(globToRegExp("products/**/knowledge/**").test("products/pb/knowledge/facts.json")).toBe(true);
    expect(globToRegExp("units/*/record.md").test("units/0042/record.md")).toBe(true);
    expect(globToRegExp("units/*/record.md").test("units/0042/old/record.md")).toBe(false);
    expect(globToRegExp("a.b?").test("a.bc")).toBe(true);
    expect(globToRegExp("a.b?").test("axbc")).toBe(false);
  });
});

describe("checks over the whole tree", () => {
  it("reports a kind of information outside its home, but not generated files", async () => {
    const ix = await index({
      "products/pb/knowledge/facts.json": JSON.stringify({ f1: { id: "f1", kind: "expected" } }),
      "units/0042/notes.md": "---\nid: n1\nkind: expected\n---\n",
      "units/0042/summary.md": "---\nid: s1\nkind: expected\ngenerated: true\n---\n",
      "units/0042/record.md": "---\nid: u42\nkind: unit\n---\n",
      "units/0042/copy/record.md": "---\nid: u42b\nkind: unit\n---\n",
    });
    expect(codes(ix)).toEqual(["outside-home n1", "outside-home u42b"]);
  });

  it("reports a quote whose source changed or is gone", async () => {
    const files = {
      "a.md": "---\nid: a\nkind: note\n---\nThe source\n",
      "b.md": "---\nid: b\nkind: note\nquotes: [{from: a, hash: HASH}, {from: gone}]\n---\n",
    };
    const fresh = await index(files);
    const hashA = fresh.nodes["a"]!.hash!;
    const ok = await index({ ...files, "b.md": files["b.md"].replace("HASH", hashA) });
    expect(codes(ok)).toEqual(["stale-quote b"]); // only the one whose source is gone
    const changed = await index({ ...files, "a.md": files["a.md"] + "edited\n", "b.md": files["b.md"].replace("HASH", hashA) });
    expect(changed.findings.filter((f) => f.code === "stale-quote").map((f) => f.message)).toEqual(["quotes a, which changed after it was copied", "quotes gone, which no longer exists"]);
  });

  it("reports different values claimed for the same property of the same subject, until one is superseded", async () => {
    const files: Record<string, string> = {
      "products/pb/knowledge/facts.json": JSON.stringify({
        f1: { id: "f1", kind: "expected", about: { net: "n1", alias: "VIN" }, claims: { nominal: "12 V" }, provenance: { by: "Ben", date: "2026-11-01", verification: { level: "verified" } } },
        f2: { id: "f2", kind: "expected", about: { net: "n1" }, claims: { nominal: "12 V", ripple: "50 mV" } },
        f3: { id: "f3", kind: "expected", about: { net: "n1" }, claims: { nominal: "15 V" }, provenance: { by: "claude-opus-5-5", origin: "ai" } },
        f4: { id: "f4", kind: "expected", about: { net: "n2" }, claims: { nominal: "15 V" } },
      }),
    };
    const ix = await index(files);
    const c = ix.findings.filter((f) => f.code === "contradiction");
    expect(c).toHaveLength(1);
    expect(c[0]!.message).toBe('net:n1 nominal: "12 V" in f1 (Ben, 2026-11-01, verified), f2 vs "15 V" in f3 (claude-opus-5-5, ai). A person decides which is right; mark the other superseded');
    expect(c[0]!.others!.sort()).toEqual(["f1", "f2", "f3"]);
    const resolved = JSON.parse(files["products/pb/knowledge/facts.json"]!);
    resolved.f1.supersedes = ["f3"];
    const after = await index({ "products/pb/knowledge/facts.json": JSON.stringify(resolved) });
    expect(after.findings.filter((f) => f.code === "contradiction")).toEqual([]);
  });
});

describe("planning a write", () => {
  const writer = { kind: "agent" as const, id: "claude-opus-5-5", model: "claude-opus-5-5", onBehalfOf: "Ben" };
  const base = {
    "units/0042/record.md": "---\nid: u42\nkind: unit\n---\n\n# Unit 42\n\nOld text.\n",
    "products/pb/knowledge/facts.json": JSON.stringify({ f1: { id: "f1", kind: "expected" } }, null, 2),
    "units/0042/log.jsonl": JSON.stringify({ id: "l1", kind: "rework" }) + "\n",
    "single.json": JSON.stringify({ id: "single", kind: "note" }),
  };

  it("stamps provenance (unverified, AI on behalf of the person) and fills quote hashes", async () => {
    const ix = await index(base);
    const node = prepareNode(ix, { path: "x.md", node: { id: "x", kind: "note", quotes: ["u42"] } }, writer, "2026-11-19T10:00:00Z");
    expect(node.provenance).toEqual({ origin: "ai", by: "claude-opus-5-5", model: "claude-opus-5-5", on_behalf_of: "Ben", date: "2026-11-19T10:00:00Z", verification: { level: "unverified" } });
    expect(node.quotes).toEqual([{ from: "u42", hash: ix.nodes["u42"]!.hash }]);
  });

  it("Markdown: front matter from the fields, body kept when not given", async () => {
    const ix = await index(base);
    const p = planWrite(ix, { path: "units/0042/record.md", node: {} }, { id: "u42", kind: "unit", title: "Unit 42" }, base["units/0042/record.md"]);
    expect(p).toMatchObject({ ok: true, created: false });
    expect(p.ok && p.text).toBe("---\nid: u42\nkind: unit\ntitle: Unit 42\n---\n\n# Unit 42\n\nOld text.\n");
    const other = planWrite(ix, { path: "units/0042/record.md", node: {} }, { id: "u43", kind: "unit" }, base["units/0042/record.md"]);
    expect(other).toEqual({ ok: false, reason: "units/0042/record.md is node \"u42\"; one Markdown file holds one node" });
  });

  it("JSON: replaces an entry in a collection or adds it by id; a file with its own id holds only that node", async () => {
    const ix = await index(base);
    const add = planWrite(ix, { path: "products/pb/knowledge/facts.json", node: {} }, { id: "f2", kind: "expected" }, base["products/pb/knowledge/facts.json"]);
    expect(add.ok && JSON.parse(add.text)).toEqual({ f1: { id: "f1", kind: "expected" }, f2: { id: "f2", kind: "expected" } });
    const repl = planWrite(ix, { path: "products/pb/knowledge/facts.json", node: {} }, { id: "f1", kind: "role" }, base["products/pb/knowledge/facts.json"]);
    expect(repl.ok && JSON.parse(repl.text)).toEqual({ f1: { id: "f1", kind: "role" } });
    expect(planWrite(ix, { path: "single.json", node: {} }, { id: "other", kind: "note" }, base["single.json"]).ok).toBe(false);
  });

  it("JSONL logs are append-only", async () => {
    const ix = await index(base);
    const add = planWrite(ix, { path: "units/0042/log.jsonl", node: {} }, { id: "l2", kind: "repair" }, base["units/0042/log.jsonl"]);
    expect(add.ok && add.text.split("\n").filter(Boolean)).toHaveLength(2);
    const change = planWrite(ix, { path: "units/0042/log.jsonl", node: {} }, { id: "l1", kind: "repair" }, base["units/0042/log.jsonl"]);
    expect(change.ok).toBe(false);
  });

  it("always refuses what would corrupt the knowledge base", async () => {
    const ix = await index(base);
    const no = (path: string, node: Record<string, unknown>) => {
      const p = planWrite(ix, { path, node }, node, undefined);
      return p.ok ? "written" : p.reason;
    };
    expect(no("elsewhere.md", { id: "u42", kind: "unit" })).toMatch(/already used in units\/0042\/record\.md/);
    expect(no("../escape.md", { id: "e", kind: "note" })).toMatch(/not a path inside/);
    expect(no("_kb/index/nodes.jsonl", { id: "e", kind: "note" })).toMatch(/generated or ignored/);
    expect(no("a.md", { kind: "note" })).toMatch(/needs an id/);
    expect(no("a.md", { id: "has space", kind: "note" })).toMatch(/needs an id/);
    expect(no("a.md", { id: "a" })).toMatch(/needs a kind/);
    expect(no("scope.png", { id: "p", kind: "photo" })).toMatch(/sidecar scope\.png\.json/);
  });

  it("blames a write only for problems it brings, by identity, not by message", async () => {
    const before = [{ severity: "warn" as const, code: "contradiction" as const, path: "a", node: "f1", message: "… (Ben, 10:00)", key: "k" }];
    const after = [{ ...before[0]!, message: "… (Ben, 10:05)" }, { severity: "warn" as const, code: "outside-home" as const, path: "b.md", node: "x", message: "m" }];
    expect(newFindings(before, after, "f1", "a").map((f) => f.code)).toEqual([]);
    expect(newFindings(before, after, "x", "b.md").map((f) => f.code)).toEqual(["outside-home"]);
  });
});

describe("link repair", () => {
  it("rewrites only out-of-date paths of links to that id, keeping fragments", () => {
    const md = [
      "---",
      "links:",
      "  - {rel: fixes, to: u42, hint: ../old/record.md}",
      "---",
      "See [it](../old/record.md \"u42\") and [that](../old/record.md#net:n1(VIN) \"u42\"), not [other](../old/record.md).",
    ].join("\n");
    const r = fixLinksInText("p/d.md", md, [{ id: "u42", raw: "../old/record.md", fix: "../units/0042/record.md" }, { id: "u42", raw: "../old/record.md#net:n1(VIN)", fix: "../units/0042/record.md" }]);
    expect(r.text).toBe([
      "---",
      "links:",
      "  - {rel: fixes, to: u42, hint: ../units/0042/record.md}",
      "---",
      "See [it](../units/0042/record.md \"u42\") and [that](../units/0042/record.md#net:n1(VIN) \"u42\"), not [other](../old/record.md).",
    ].join("\n"));
    expect(r.fixed).toBe(3);
    const json = JSON.stringify({ id: "x", links: [{ rel: "evidence-for", to: "u42", hint: "old.md" }, { to: "zz", hint: "old.md" }] }, null, 2);
    const j = fixLinksInText("x.json", json, [{ id: "u42", raw: "old.md", fix: "new.md" }]);
    expect(JSON.parse(j.text).links).toEqual([{ rel: "evidence-for", to: "u42", hint: "new.md" }, { to: "zz", hint: "old.md" }]);
  });
});
