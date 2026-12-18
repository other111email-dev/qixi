/**
 * Batch 38 b7's migration (kbSchemaVersion → 20; Qixi Q0042) on made-up knowledge bases: every knowledge folder's
 * `knowledge.jsonl` split by kind (ids kept, counts per kind kept), `expected` → `probe` with its run and no copied
 * number, the old file in the backups, each record's first version and the views' knowledge history lines in the
 * folder's own history, ownership homes by kind; idempotent (a second run changes no byte); crash-safe (a run cut
 * short finishes on the next); a dry run writes nothing; a symbolic link is left; a file it can't read leaves its folder.
 * Then the writers: a save through `writeKnowledgeDir` logs each change, and a version can be restored.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readHistory, readKnowledgeFile, writeKnowledgeFile, type KnowledgeNode } from "@zhinu/kb";
import { afterEach, describe, expect, it } from "vitest";
import { knowledgeKindFindings, migrateKbV20, V20_BACKUP } from "./kb-v20.ts";
import { readKnowledgeDir, readKnowledgeDirHistory, restoreKnowledgeVersion, updateKnowledgeDir, upsertKnowledgeDir } from "./knowledge-dir.ts";

const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const has = (kb: string, rel: string) => existsSync(join(kb, rel));
const j = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const ids = (kb: string, rel: string) => readKnowledgeFile(read(kb, rel), { fill: false }).nodes.map((n) => n.id).sort();
const node = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({ id, kind, text: `${kind} ${id}`, prov: { by: "Ben", at: "2026-12-14T10:00:00.000Z" }, ...extra }) as KnowledgeNode;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Every file's md5 under a folder (relative path → hash), `_kb/local` left out when asked. */
function snapshot(root: string, skipLocal = false): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const n of readdirSync(join(root, rel))) {
      const r = rel ? `${rel}/${n}` : n;
      if (skipLocal && r === "_kb/local") continue;
      const st = statSync(join(root, r));
      if (st.isDirectory()) walk(r);
      else out[r] = createHash("md5").update(readFileSync(join(root, r))).digest("hex");
    }
  };
  walk("");
  return out;
}

const C = "projects/amp/ecc83-ladder";
const L = "libraries/parts/GL55-GL56-tb-r-vs-lux";
const RUN = "ce282257-772c-4513-b681-777bd3ff1127";

function kbAt(version = 19): string {
  const kb = mkdtempSync(join(tmpdir(), "kb-v20-"));
  dirs.push(kb);
  put(kb, "_kb/kb.json", j({ format: "zhinu-kb", kbSchemaVersion: version, name: "T" }));
  put(kb, "_kb/ownership.md", "---\nid: kb-ownership\nkind: ownership\nmode: warn\nrules:\n  - kinds: [interface]\n    home: [\"projects/**/knowledge/knowledge.jsonl\", \"libraries/**/knowledge/knowledge.jsonl\"]\n  - kinds: [fact, expected, role]\n    home: [\"projects/**/knowledge/**\"]\n---\n");
  put(kb, `${C}/README.md`, "---\nid: ecc83-ladder\nkind: cell\n---\n");
  put(kb, `${C}/knowledge/knowledge.jsonl`, writeKnowledgeFile([
    node("r1", "role", { about: [{ subject: "part:r3", alias: "R3" }] }),
    node("g1", "group", { title: "Output coupling" }),
    node("c1", "chain", { title: "Audio" }),
    node("eq1", "equation"),
    node("fm1", "failure-mode", { row: "R3.open" }),
    node("at1", "answer-template"),
    node("w1", "walkthrough", { steps: [] }),
    node("n1", "note"),
    node("if1", "interface"),
    node("x1", "expected", {
      expected: { quantity: "-3 dB frequency", unit: "Hz", nominal: 2.34175, condition: "C2 into R3", method: "simulated" },
      sources: [`simulation run ${RUN} (views/simulation/runs/a, sims/ac.cir; .meas f3db = 2.34175)`],
      prov: { by: "claude-opus-5-5", at: "2026-12-15T22:59:16.072Z", agent: { id: "z" } },
    }),
  ]));
  put(kb, `${C}/knowledge/derived/report.md`, "cache\n");
  // The schematic's history: one knowledge line, one circuit line.
  put(kb, `${C}/views/schematic/history/2026-12.jsonl`, [
    JSON.stringify({ id: "2026-12-15T22:57:38Z-28pg", at: "2026-12-15T22:57:38.271Z", by: { id: "z", kind: "agent", model: "claude-opus-5-5" }, changes: [{ text: "wrote power chain \"B+\" (1 stages)", why: "chain" }] }),
    JSON.stringify({ id: "2026-12-15T22:58:00Z-aaaa", at: "2026-12-15T22:58:00.000Z", by: { id: "Ben", kind: "human" }, changes: [{ text: "moved R3 to (10, 20)" }] }),
  ].join("\n") + "\n");
  // A library cell (Q0037: the same layout) and the knowledge base's own knowledge.
  put(kb, `${L}/README.md`, "---\nid: gl55-tb\nkind: cell\n---\n");
  put(kb, `${L}/knowledge/knowledge.jsonl`, writeKnowledgeFile([node("ds1", "expected", { text: "GL5528 at 10 lux (p3)", expected: { quantity: "R", unit: "ohm", nominal: 15000, method: "datasheet" }, prov: { by: "claude", agent: { id: "a" } } })]));
  put(kb, "knowledge/knowledge.jsonl", writeKnowledgeFile([node("kb1", "decision")]));
  return kb;
}

describe("kbSchemaVersion 20: the knowledge folder by kind (Q0042)", () => {
  it("splits every knowledge folder by kind, ids and counts per kind kept, expected → probe with its run", () => {
    const kb = kbAt();
    const r = migrateKbV20(kb, { now: "2026-12-16T01:00:00.000Z" });
    expect(r.already).toBe(false);
    expect(JSON.parse(read(kb, "_kb/kb.json")).kbSchemaVersion).toBe(20);
    expect(has(kb, `${C}/knowledge/knowledge.jsonl`)).toBe(false);
    expect(ids(kb, `${C}/knowledge/roles.jsonl`)).toEqual(["if1", "r1"]);
    expect(ids(kb, `${C}/knowledge/groups.jsonl`)).toEqual(["g1"]);
    expect(ids(kb, `${C}/knowledge/chains.jsonl`)).toEqual(["c1"]);
    expect(ids(kb, `${C}/knowledge/behaviour.jsonl`)).toEqual(["eq1"]);
    expect(ids(kb, `${C}/knowledge/fmea.jsonl`)).toEqual(["fm1"]);
    expect(ids(kb, `${C}/knowledge/answers.jsonl`)).toEqual(["at1", "w1"]);
    expect(ids(kb, `${C}/knowledge/notes.jsonl`)).toEqual(["n1"]);
    expect(ids(kb, `${C}/knowledge/probes.jsonl`)).toEqual(["x1"]);
    const probe = readKnowledgeFile(read(kb, `${C}/knowledge/probes.jsonl`), { fill: false }).nodes[0] as Record<string, unknown>;
    expect(probe.kind).toBe("probe");
    expect(probe.expected).toBeUndefined();
    expect(probe.probe).toEqual({ quantity: "-3 dB frequency", unit: "Hz", condition: "C2 into R3", source: { run: RUN, measure: "f3db" } });
    expect(read(kb, `${C}/knowledge/derived/report.md`)).toBe("cache\n");
    // The old file, whole, in the backups; the dropped number in the record.
    expect(read(kb, `${V20_BACKUP}/${C}/knowledge/knowledge.jsonl`)).toContain("2.34175");
    const rec = JSON.parse(read(kb, r.record!));
    const ladder = rec.folders.find((f: { folder: string }) => f.folder === `${C}/knowledge`);
    expect(ladder.kinds).toMatchObject({ expected: 1, role: 1, interface: 1 });
    expect(ladder.probes).toEqual([{ id: "x1", source: { run: RUN, measure: "f3db" }, dropped: { nominal: 2.34175, method: "simulated" } }]);
    // A datasheet figure stays (the datasheet is its source); library cells and the knowledge base's top too.
    const ds = readKnowledgeFile(read(kb, `${L}/knowledge/probes.jsonl`), { fill: false }).nodes[0] as Record<string, unknown>;
    expect(ds.probe).toMatchObject({ source: { datasheet: { nominal: 15000, page: "3" } } });
    expect(ids(kb, "knowledge/behaviour.jsonl")).toEqual(["kb1"]);
    // Ownership homes by kind.
    const own = read(kb, "_kb/ownership.md");
    expect(own).toContain("projects/**/knowledge/roles.jsonl");
    expect(own).not.toContain("knowledge/knowledge.jsonl");
    expect(own).toContain("kinds: [fact, expected, probe, role]");
    expect(knowledgeKindFindings(kb)).toEqual([]);
  });

  it("gives each record its first version in the folder's history and copies the views' knowledge lines in", () => {
    const kb = kbAt();
    migrateKbV20(kb, { now: "2026-12-16T01:00:00.000Z" });
    const hist = readKnowledgeDirHistory(join(kb, C, "knowledge"));
    expect(new Set(hist.map((h) => h.record)).size).toBe(10);
    const x1 = hist.find((h) => h.record === "x1")!;
    expect(x1.change).toBe("written");
    expect(x1.by).toBe("claude-opus-5-5");
    expect(x1.at).toBe("2026-12-15T22:59:16.072Z");
    expect((x1.after as Record<string, unknown>).kind).toBe("probe");
    const raw = readHistory([read(kb, `${C}/knowledge/history/2026-12.jsonl`)]).entries;
    const copied = raw.filter((e) => e.from);
    expect(copied).toHaveLength(1);
    expect(JSON.stringify(copied[0])).toContain("wrote power chain");
    expect(JSON.stringify(raw)).not.toContain("moved R3");
    // Kept in the view's file too.
    expect(read(kb, `${C}/views/schematic/history/2026-12.jsonl`)).toContain("wrote power chain");
  });

  it("is idempotent: a second run changes no byte", () => {
    const kb = kbAt();
    migrateKbV20(kb, { now: "2026-12-16T01:00:00.000Z" });
    const once = snapshot(kb, true);
    const again = migrateKbV20(kb, { now: "2026-12-16T02:00:00.000Z" });
    expect(again.already).toBe(true);
    expect(snapshot(kb, true)).toEqual(once);
    // Even with the version reset (steps run again), nothing new: no old file, no expected, every record logged.
    put(kb, "_kb/kb.json", j({ ...JSON.parse(read(kb, "_kb/kb.json")), kbSchemaVersion: 19, kbV20Steps: undefined }));
    migrateKbV20(kb, { now: "2026-12-16T03:00:00.000Z" });
    const third = snapshot(kb, true);
    delete third["_kb/kb.json"];
    const first = { ...once };
    delete first["_kb/kb.json"];
    expect(third).toEqual(first);
  });

  it("a dry run writes nothing", () => {
    const kb = kbAt();
    const before = snapshot(kb);
    const r = migrateKbV20(kb, { dryRun: true });
    expect(r.notes.length).toBeGreaterThan(0);
    expect(snapshot(kb)).toEqual(before);
  });

  it("finishes after a crash at any point, with every id kept", () => {
    for (let k = 0; k < 12; k++) {
      const kb = kbAt();
      expect(() => migrateKbV20(kb, { now: "2026-12-16T01:00:00.000Z", _crashAfter: k })).toThrow(/cut short/);
      migrateKbV20(kb, { now: "2026-12-16T01:05:00.000Z" });
      const all = readKnowledgeDir(join(kb, C, "knowledge")).nodes.map((n) => n.id).sort();
      expect(all).toEqual(["at1", "c1", "eq1", "fm1", "g1", "if1", "n1", "r1", "w1", "x1"]);
      expect(has(kb, `${C}/knowledge/knowledge.jsonl`)).toBe(false);
      expect(JSON.parse(read(kb, "_kb/kb.json")).kbSchemaVersion).toBe(20);
    }
  });

  it("leaves a linked folder and an unreadable file as they are", () => {
    const kb = kbAt();
    const outside = mkdtempSync(join(tmpdir(), "kb-v20-out-"));
    dirs.push(outside);
    put(outside, "knowledge/knowledge.jsonl", writeKnowledgeFile([node("o1", "note")]));
    mkdirSync(join(kb, "projects/amp/linked"), { recursive: true });
    symlinkSync(join(outside, "knowledge"), join(kb, "projects/amp/linked/knowledge"));
    put(kb, "projects/amp/bad/knowledge/knowledge.jsonl", "{\"kind\":\"knowledge\",\"schemaVersion\":99}\n");
    const r = migrateKbV20(kb);
    expect(r.notes.join("\n")).toMatch(/linked\/knowledge is a symbolic link/);
    expect(r.notes.join("\n")).toMatch(/bad\/knowledge: can't be read/);
    expect(existsSync(join(outside, "knowledge/knowledge.jsonl"))).toBe(true);
    expect(readdirSync(join(outside, "knowledge"))).toEqual(["knowledge.jsonl"]);
    expect(has(kb, "projects/amp/bad/knowledge/knowledge.jsonl")).toBe(true);
    // kb check says the leftover.
    expect(knowledgeKindFindings(kb).map((f) => f.code)).toContain("knowledge-jsonl-left");
  });
});

describe("writing a knowledge folder (Q0042)", () => {
  it("writes each kind to its file, logs each change, restores a version as a new change", () => {
    const kb = kbAt(20);
    const dir = join(kb, C, "knowledge");
    // The old file is split on the first write (its copy in the backups).
    upsertKnowledgeDir(dir, [node("r1", "role", { text: "R3 is the output load", prov: { by: "Ben", at: "2026-12-16T09:00:00.000Z", why: "clearer" } })], { by: "Ben" });
    expect(has(kb, `${C}/knowledge/knowledge.jsonl`)).toBe(false);
    expect(has(kb, `_kb/local/backups/kb-v20-on-write/${C}/knowledge/knowledge.jsonl`)).toBe(true);
    expect(readKnowledgeDir(dir).nodes).toHaveLength(10);
    updateKnowledgeDir(dir, (all) => all.filter((n) => n.id !== "n1"), { by: "Ben", why: "not needed" });
    expect(has(kb, `${C}/knowledge/notes.jsonl`)).toBe(false);
    const h = readKnowledgeDirHistory(dir);
    expect(h.map((x) => [x.record, x.change])).toEqual(expect.arrayContaining([["r1", "edited"], ["n1", "deleted"]]));
    const edit = h.find((x) => x.record === "r1" && x.change === "edited")!;
    expect(edit.why).toBe("clearer");
    // Restore r1's logged version (the edit's): a new change in Ben's name, nothing erased.
    const first = h.find((x) => x.record === "r1")!;
    const r = restoreKnowledgeVersion(dir, first.id!, "Ben", { at: "2026-12-16T10:00:00.000Z" });
    expect(r.change).toBe("restored");
    expect(r.from).toBe(first.id);
    const now = readKnowledgeDir(dir).nodes.find((n) => n.id === "r1")!;
    expect((now.prov as Record<string, unknown>).by).toBe("Ben");
    expect(readKnowledgeDirHistory(dir).filter((x) => x.record === "r1").length).toBe(2);
    // fixK6: an agent restoring a person's version is recorded as the agent (its model, origin ai), and a person
    // restoring an agent's version isn't shown as the model.
    upsertKnowledgeDir(dir, [node("a1", "note", { text: "written by a model", prov: { by: "m-1", model: "m-1", origin: "ai", at: "2026-12-16T09:00:00.000Z" } })], { by: "m-1" });
    restoreKnowledgeVersion(dir, first.id!, "m-2", { model: "m-2", provider: "vitest", onBehalfOf: "Ben" });
    expect(readKnowledgeDir(dir).nodes.find((n) => n.id === "r1")!.prov).toMatchObject({ by: "m-2", model: "m-2", origin: "ai", provider: "vitest", for: "Ben" });
    const a1 = readKnowledgeDirHistory(dir).find((x) => x.record === "a1")!;
    restoreKnowledgeVersion(dir, a1.id!, "Ben");
    const back = readKnowledgeDir(dir).nodes.find((n) => n.id === "a1")!.prov as Record<string, unknown>;
    expect(back).toMatchObject({ by: "Ben", origin: "human" });
    expect(back.model).toBeUndefined();
    expect(readKnowledgeDirHistory(dir).filter((x) => x.record === "a1").at(-1)).toMatchObject({ change: "restored", by: "Ben" });
    // A delete holds no version to restore.
    const del = readKnowledgeDirHistory(dir).find((x) => x.change === "deleted")!;
    expect(() => restoreKnowledgeVersion(dir, del.id!, "Ben")).toThrow(/holds no version/);
  });

  it("refuses to write through a link", () => {
    const kb = kbAt(20);
    const outside = mkdtempSync(join(tmpdir(), "kb-v20-out-"));
    dirs.push(outside);
    mkdirSync(join(kb, "projects/amp/x"), { recursive: true });
    symlinkSync(outside, join(kb, "projects/amp/x/knowledge"));
    expect(() => upsertKnowledgeDir(join(kb, "projects/amp/x/knowledge"), [node("a", "note")])).toThrow(/symbolic link/);
    expect(readdirSync(outside)).toEqual([]);
  });
});
