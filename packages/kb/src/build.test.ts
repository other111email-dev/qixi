import { describe, expect, it } from "vitest";
import { aboutGrouped, buildIndex, incoming, resolve, summarize, type FileEntry, type KbIndex } from "./index.ts";

/** A small knowledge base in memory: path → text (binary files as ""), with optional mtimes. */
function kb(files: Record<string, string>, mtimes: Record<string, number> = {}): { entries: FileEntry[]; read: (p: string) => Promise<string>; reads: string[] } {
  const reads: string[] = [];
  return {
    entries: Object.entries(files).map(([path, text]) => ({ path, size: text.length, stamp: `${text.length}-${text}`.slice(0, 40) + text.length, ...(mtimes[path] !== undefined ? { mtime: mtimes[path] } : {}) })),
    read: async (p) => {
      reads.push(p);
      return files[p]!;
    },
    reads,
  };
}

const ROBOT: Record<string, string> = {
  "_kb/kb.json": JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 1, name: "Test" }),
  "README.md": "# Test KB\n\nSee [production](production/) and [the VIN net](products/pb/hardware/#net:3f2a(VIN)).\n",
  "products/pb/README.md": "---\nid: pb\nkind: item\n---\n# Power board\n",
  "products/pb/hardware/project.json": JSON.stringify({ format: "zhinu", name: "pb" }),
  "products/pb/knowledge/facts.json": JSON.stringify({
    "f1": { id: "f1", kind: "expected", about: { net: "3f2a", alias: "VIN" }, text: "VIN is 12 V ± 5 %" },
    "f2": { id: "f2", kind: "role", about: [{ part: "u3uuid", alias: "U3" }], text: "U3 regulates VIN down to 3V3" },
  }),
  "products/pb/knowledge/simulation/startup.json": JSON.stringify({ id: "sim-1", kind: "sim-result", title: "Start-up", about: [{ net: "3f2a", alias: "VIN" }, { design: "pb", rev: "B" }], children: [{ id: "f1", qty: 1 }] }),
  "units/0042/record.md": "---\nid: unit-0042\nkind: unit\nis: {unit: \"0042\"}\n---\n# Unit 0042\n\nBuilt from rev B. R12 swapped to 4.7k, see vin-ramp-0042.csv.\n",
  "units/0042/log.jsonl": [
    JSON.stringify({ id: "log-1", kind: "rework", about: { unit: "0042" }, text: "cut trace near U3" }),
    "not json",
    JSON.stringify({ note: "no id here, mentions A-0412" }),
  ].join("\n"),
  "units/0042/captures/vin-ramp-0042.csv": "t,v\n0,0\n",
  "units/0042/captures/vin-ramp-0042.csv.json": JSON.stringify({ id: "cap-1", kind: "capture", about: [{ net: "3f2a", alias: "VIN" }, { unit: "0042" }, { instrument: "A-0412" }] }),
  "lab/instruments/A-0412.json": JSON.stringify({ id: "inst-a0412", kind: "instrument", is: { instrument: "A-0412" }, title: "Scope A-0412" }),
  "production/diagnoses/d1.md": [
    "---",
    "id: diag-1",
    "kind: diagnosis",
    "about: {unit: \"0042\"}",
    "links:",
    "  - {rel: evidence-for, to: cap-1, hint: ../../units/0042/captures/vin-ramp-0042.csv}",
    "  - {rel: fixes, to: unit-0042, hint: ../old/record.md}",
    "---",
    "# VIN droop on 0042",
    "",
    "Likely U3. The [record](../../units/0042/record.md) has the bodge; [gone](../gone.md); [[Unit 0042]]; [[README]].",
    "`[not a link](nowhere.md)` and constructor toString __proto__ are just words.",
    "```",
    "[also not a link](nowhere2.md)",
    "```",
  ].join("\n"),
  "production/README.md": "# Production\n",
  "notes/a.md": "---\nid: dup\n---\n# A\n",
  "notes/b.md": "---\nid: dup\n---\n# B\n",
  "notes/bad.json": "{ nope",
  "notes/bad-fm.md": "---\ntitle: Has: a colon\n---\ntext\n",
  "notes/outside.md": "[up](../../../etc/passwd)\n",
  ".git/config": "ignored",
  "_kb/index/nodes.jsonl": "{\"id\":\"ignored\"}",
};

async function robot(): Promise<KbIndex> {
  const k = kb(ROBOT);
  return buildIndex(k.entries, k.read);
}

describe("nodes", () => {
  it("makes nodes from Markdown front matter, JSON roots, collection entries, JSONL lines and sidecars", async () => {
    const ix = await robot();
    expect(ix.nodes["pb"]).toMatchObject({ kind: "item", title: "Power board", path: "products/pb/README.md", explicitId: true });
    expect(ix.nodes["f1"]).toMatchObject({ kind: "expected", pointer: "/f1", parent: "path:products/pb/knowledge/facts.json" });
    expect(ix.nodes["log-1"]).toMatchObject({ kind: "rework", pointer: "L1" });
    // The sidecar's node stands for the CSV it describes.
    expect(ix.nodes["cap-1"]).toMatchObject({ path: "units/0042/captures/vin-ramp-0042.csv", sidecar: "units/0042/captures/vin-ramp-0042.csv.json" });
    expect(ix.nodes["path:units/0042/captures/vin-ramp-0042.csv"]).toBeUndefined();
    // Files without an id are still nodes, under their path.
    expect(ix.nodes["path:production/README.md"]).toMatchObject({ kind: "readme", explicitId: false });
  });

  it("a folder's README and the data file beside it with the same id are one node (technology folders, e13)", async () => {
    const k = kb({
      "technologies/jlc/README.md": "---\nid: jlc\nkind: pcb\n---\n# JLC\n",
      "technologies/jlc/technology.json": JSON.stringify({ id: "jlc", name: "JLC" }),
      "technologies/other/README.md": "---\nid: jlc\n---\n# Other\n",
    });
    const ix = await buildIndex(k.entries, k.read);
    expect(ix.nodes["jlc"]!.path).toBe("technologies/jlc/README.md");
    // A README in another folder with the same id is still a duplicate.
    expect(ix.findings.filter((f) => f.code === "duplicate-id").map((f) => f.path)).toEqual(["technologies/other/README.md"]);
  });

  it("a layout view's objects, history and technology copy aren't knowledge nodes; its derived/ needs no README (D0483)", async () => {
    const line = (id: string, kind: string) => JSON.stringify({ id, kind });
    const view = (cell: string) => ({
      [`projects/p/${cell}/views/layout/layout.jsonl`]: `{"kind":"layout","schemaVersion":8,"unit":"nm"}\n${line("v000001", "via")}\n${line("s000001", "path")}\n`,
      [`projects/p/${cell}/views/layout/technology.json`]: JSON.stringify({ id: "jlc", name: "JLC", rules: [{ id: "track-width" }] }),
      [`projects/p/${cell}/views/layout/history/2026-11.jsonl`]: `${line("2026-11-28T01:48:19Z-tozn", "kept")}\n`,
      [`projects/p/${cell}/views/layout/derived/fills.json`]: "{}",
      [`projects/p/${cell}/views/layout/derived/footprints.json`]: "{}",
    });
    const k = kb({ "technologies/jlc/README.md": "---\nid: jlc\nkind: pcb\n---\n# JLC\n", "technologies/jlc/technology.json": JSON.stringify({ id: "jlc", name: "JLC" }), ...view("a"), ...view("b") });
    const ix = await buildIndex(k.entries, k.read);
    expect(ix.findings.filter((f) => f.code === "duplicate-id")).toEqual([]);
    expect(ix.nodes["jlc"]!.path).toBe("technologies/jlc/README.md");
    expect(ix.nodes["v000001"]).toBeUndefined();
    expect(Object.values(ix.nodes).some((n) => n.kind === "kept")).toBe(false);
    expect(ix.findings.filter((f) => f.code === "missing-readme" && /derived|history/.test(f.path))).toEqual([]);
  });

  it("knowledge.jsonl (Qixi Q0012): nodes by line with subjects and prov; derived/ rows aren't nodes; unknown kinds and placement are information", async () => {
    const cfg = JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 7, name: "T" });
    const lib = JSON.stringify({ rows: [{ id: "C1.open", by: "zhinu-faults" }] });
    const k = kb({
      "_kb/kb.json": cfg,
      "projects/p/a/README.md": "---\nid: cell-a\nkind: cell\n---\n# A\n",
      "projects/p/b/README.md": "---\nid: cell-b\nkind: cell\n---\n# B\n",
      // The same generated fault row in two cells: rebuilt files, not knowledge (they were night A's duplicate ids).
      "projects/p/a/views/schematic/derived/faults/library.json": lib,
      "projects/p/b/views/schematic/derived/faults/library.json": lib,
      "projects/p/a/views/schematic/knowledge/knowledge.jsonl": [
        JSON.stringify({ kind: "knowledge", schemaVersion: 1 }),
        JSON.stringify({ id: "0215", kind: "role", about: [{ subject: "part:f3a2", alias: "R4" }], text: "Grid leak.", prov: { by: "claude-opus-5-5", agent: { id: "c1", provider: "x" }, at: "2026-11-20T10:00:00Z" } }),
        JSON.stringify({ id: "a7c2", kind: "wobble", about: [{ subject: "cell:cell-b" }], text: "A new word, about another cell." }),
      ].join("\n") + "\n",
    });
    const ix = await buildIndex(k.entries, k.read, { kb: { format: "zhinu-kb", kbSchemaVersion: 7, name: "T" } });
    expect(ix.findings.filter((f) => f.code === "duplicate-id")).toEqual([]);
    expect(ix.nodes["C1.open"]).toBeUndefined();
    expect(ix.nodes["path:projects/p/a/views/schematic/derived/faults/library.json"]!.kind).toBe("derived");
    expect(ix.nodes["0215"]).toMatchObject({ kind: "role", about: [{ subject: "part:f3a2", alias: "R4" }], provenance: { by: "claude-opus-5-5", date: "2026-11-20T10:00:00Z", origin: "ai" } });
    expect(ix.findings.find((f) => f.code === "unknown-kind")).toMatchObject({ severity: "info", node: "a7c2" });
    expect(ix.findings.find((f) => f.code === "knowledge-placement")).toMatchObject({ severity: "info", node: "a7c2" });
    expect(ix.findings.filter((f) => f.code === "unknown-kind" && /role/.test(f.message))).toEqual([]);
  });

  it("a cell's release rules and fault-notes (fixed ids, Qixi Q0012) don't clash with another cell's (review fix)", async () => {
    const lines = [JSON.stringify({ kind: "knowledge", schemaVersion: 1 }), JSON.stringify({ id: "fault-note:C1.cold_joint", kind: "fault-note", row: "C1.cold_joint", text: "x" }), JSON.stringify({ id: "release-rules", kind: "release-rules", critical: [] })].join("\n") + "\n";
    const k = kb({ "projects/p/a/views/schematic/knowledge/knowledge.jsonl": lines, "projects/p/b/views/schematic/knowledge/knowledge.jsonl": lines });
    const ix = await buildIndex(k.entries, k.read);
    expect(ix.findings.filter((f) => f.code === "duplicate-id")).toEqual([]);
    expect(ix.nodes["release-rules@projects/p/b/views/schematic/knowledge/knowledge.jsonl"]).toMatchObject({ kind: "release-rules" });
  });

  it("two datasheets' record ids (ordering, f1) are their own file's; a real duplicate knowledge id is still reported (batch 37 fixK)", async () => {
    const ds = (part: string, extra: string[] = []) => [
      JSON.stringify({ kind: "datasheet", schemaVersion: 4, part, sources: [] }),
      JSON.stringify({ id: "variants", kind: "variants", table: "data/family.csv" }),
      JSON.stringify({ id: "ordering", kind: "ordering", pattern: "{part}", by: { kind: "extracted", id: "kb-v18" } }),
      ...extra,
    ].join("\n") + "\n";
    const a = "libraries/lib/GL55-GL56/views/datasheet/datasheet.jsonl";
    const b = "libraries/lib/RC_L/views/datasheet/datasheet.jsonl";
    const k = kb({
      [a]: ds("GL55", [JSON.stringify({ id: "f1", kind: "figure", title: "first" }), JSON.stringify({ id: "f1", kind: "figure", title: "second" }), JSON.stringify({ id: "i1", kind: "issue", about: ["ordering", "f1"], text: "x" })]),
      [b]: ds("RC_L", [JSON.stringify({ id: "f1", kind: "figure", title: "other" })]),
      "common/datasheets/GL5528/datasheet.jsonl": ds("GL5528"),
      // A real clash between two cells' knowledge stays an error.
      "projects/p/a/knowledge/knowledge.jsonl": JSON.stringify({ id: "0215", kind: "role", text: "Grid leak." }) + "\n",
      "projects/p/b/knowledge/knowledge.jsonl": JSON.stringify({ id: "0215", kind: "role", text: "Another." }) + "\n",
    });
    const ix = await buildIndex(k.entries, k.read);
    const dups = ix.findings.filter((f) => f.code === "duplicate-id");
    expect(dups.map((f) => f.node)).toEqual(["0215"]);
    expect(ix.nodes["ordering"]).toBeUndefined();
    expect(ix.nodes[`ordering@${a}`]).toMatchObject({ path: a, pointer: "L3" });
    expect(ix.nodes[`ordering@${b}`]).toMatchObject({ path: b });
    // A later record with the same id in the same file wins (Q0036's grammar), no duplicate.
    expect(ix.nodes[`f1@${a}`]).toMatchObject({ title: "second", pointer: "L5" });
    expect(ix.files[a]!.nodes.filter((n) => n.id === `f1@${a}`)).toHaveLength(1);
    // A record about another record of its file finds that one (not another datasheet's `ordering`).
    expect(ix.findings.filter((f) => f.code === "about-unresolved")).toEqual([]);
    expect(ix.edges.filter((e) => e.from === `i1@${a}` && e.rel === "about").map((e) => e.to).sort()).toEqual([`f1@${a}`, `ordering@${a}`]);
  });

  it("a migrated run's kept run-v1.json and two plot views' strip ids aren't duplicates (batch 32 g7)", async () => {
    const sim = "projects/p/divider/views/simulation";
    const plot = (signals: string[]) => JSON.stringify({ schemaVersion: 5, layout: "unit", strips: [{ id: "s1", signals }], styles: {} });
    const k = kb({
      // A format-1 run after the kbSchemaVersion 8 migration (Q0016): run.json (format 2) and the old one kept as run-v1.json, same uuid.
      [`${sim}/runs/2026-12-09_04-31-20/run.json`]: JSON.stringify({ runSchemaVersion: 2, kind: "run", uuid: "a1b2c3", why: "divider check" }),
      [`${sim}/runs/2026-12-09_04-31-20/points/1/tran/run-v1.json`]: JSON.stringify({ runSchemaVersion: 1, sim: "tran", uuid: "a1b2c3", why: "divider check" }),
      [`${sim}/runs/2026-12-09_04-31-20/points/1/tran/plot-view.json`]: plot(["V(/OUT)"]),
      // A scratch run: both files in one folder.
      [`${sim}/scratch/2026-12-09_05-27-45/run.json`]: JSON.stringify({ runSchemaVersion: 2, kind: "scratch", uuid: "0eeb06" }),
      [`${sim}/scratch/2026-12-09_05-27-45/run-v1.json`]: JSON.stringify({ runSchemaVersion: 1, sim: "scratch", uuid: "0eeb06" }),
      [`${sim}/scratch/2026-12-09_05-27-45/plot-view.json`]: plot(["V(/IN)", "V(sum)"]),
      // Two captures' views (`<file>.view.json`, plotViewPathFor): the same s1 (review fix).
      ["projects/p/divider/views/lab/scope-a.csv.view.json"]: plot(["CH1"]),
      ["projects/p/divider/views/lab/scope-b.csv.view.json"]: plot(["CH1", "CH2"]),
    });
    const ix = await buildIndex(k.entries, k.read);
    expect(ix.findings.filter((f) => f.code === "duplicate-id")).toEqual([]);
    // The run keeps its id; the kept copy is a node by its path; the strips aren't nodes.
    expect(ix.nodes["a1b2c3"]!.path).toBe(`${sim}/runs/2026-12-09_04-31-20/run.json`);
    expect(ix.nodes["0eeb06"]!.path).toBe(`${sim}/scratch/2026-12-09_05-27-45/run.json`);
    expect(Object.values(ix.nodes).filter((n) => n.path.endsWith("run-v1.json")).map((n) => n.explicitId)).toEqual([false, false]);
    expect(ix.nodes["s1"]).toBeUndefined();
    // A real duplicate between two run.json files is still reported.
    const k2 = kb({
      [`${sim}/runs/a/run.json`]: JSON.stringify({ runSchemaVersion: 2, uuid: "same" }),
      [`${sim}/runs/b/run.json`]: JSON.stringify({ runSchemaVersion: 2, uuid: "same" }),
    });
    const ix2 = await buildIndex(k2.entries, k2.read);
    expect(ix2.findings.filter((f) => f.code === "duplicate-id").map((f) => f.node)).toEqual(["same"]);
  });

  it("treats ids inside a file that has its own id as references, not entries", async () => {
    const ix = await robot();
    // startup.json has id sim-1 and children [{id: f1}]: f1 stays the fact from facts.json.
    expect(ix.nodes["f1"]!.path).toBe("products/pb/knowledge/facts.json");
    expect(ix.findings.filter((f) => f.code === "duplicate-id").map((f) => f.node)).toEqual(["dup"]);
  });

  it("never indexes dot-folders or its own index", async () => {
    const ix = await robot();
    expect(Object.keys(ix.files).some((p) => p.startsWith(".git/") || p.startsWith("_kb/index/"))).toBe(false);
    expect(ix.nodes["ignored"]).toBeUndefined();
  });

  it("reports bad JSON, bad front matter and JSONL lines, and keeps going", async () => {
    const ix = await robot();
    const codes = ix.findings.map((f) => `${f.code} ${f.path}`);
    expect(codes).toContain("invalid-json notes/bad.json");
    expect(codes).toContain("invalid-front-matter notes/bad-fm.md");
    expect(ix.findings.find((f) => f.path === "units/0042/log.jsonl")!.message).toMatch(/line 2/);
  });

  it("keeps a node with a duplicate id reachable by its path", async () => {
    const ix = await robot();
    expect(ix.nodes["dup"]!.path).toBe("notes/a.md");
    expect(ix.nodes["path:notes/b.md"]!.title).toBe("B");
  });
});

describe("about and subjects (most of the graph)", () => {
  it("connects nodes that never link to each other through what they are about", async () => {
    const ix = await robot();
    const vin = aboutGrouped(ix, "net:3f2a");
    expect(Object.fromEntries(Object.entries(vin).map(([k, ns]) => [k, ns.map((n) => n.id)]))).toEqual({ expected: ["f1"], "sim-result": ["sim-1"], capture: ["cap-1"] });
    expect(ix.subjects["net:3f2a"]!.aliases).toEqual(["VIN"]);
  });

  it("a subject's home and the subject are the same question", async () => {
    const ix = await robot();
    expect(ix.subjects["unit:0042"]!.homes).toEqual(["unit-0042"]);
    const fromRecord = new Set(incoming(ix, "unit-0042").map((e) => e.from));
    for (const id of ["log-1", "cap-1", "diag-1"]) expect(fromRecord.has(id)).toBe(true);
    expect(resolve(ix, "A-0412").map((t) => ("node" in t ? t.node.id : t.subject.key))).toEqual(["instrument:A-0412"]);
  });

  it("an item: subject (Niulang's word before D0467) is the cell: subject", async () => {
    const k = kb({
      "projects/p/box/cell.json": JSON.stringify({ id: "box", kind: "cell", is: { cell: "box" }, title: "Box" }),
      "projects/p/old/item.json": JSON.stringify({ id: "old", kind: "item", is: { item: "old" }, title: "Old" }),
      "projects/p/box/knowledge/n.json": JSON.stringify({ id: "n1", kind: "fact", about: ["item:box", { item: "old" }] }),
      "notes.md": "---\nid: note\nabout: cell:old\n---\nSee [the box](#item:box).\n",
    });
    const ix = await buildIndex(k.entries, k.read);
    expect(ix.subjects["item:box"]).toBeUndefined();
    expect(ix.subjects["cell:box"]!.homes).toEqual(["box"]);
    expect(ix.subjects["cell:old"]!.homes).toEqual(["old"]);
    expect(new Set(incoming(ix, "cell:box").map((e) => e.from))).toEqual(new Set(["n1", "note"]));
    expect(new Set(incoming(ix, "cell:old").map((e) => e.from))).toEqual(new Set(["n1", "note"]));
    expect(resolve(ix, "item:box").map((t) => ("node" in t ? t.node.id : t.subject.key))).toEqual(["cell:box"]);
  });
});

describe("links", () => {
  it("follows links by id, and reports a path that went out of date with its fix", async () => {
    const ix = await robot();
    const out = ix.edges.filter((e) => e.from === "diag-1" && e.via === "link");
    expect(out.find((e) => e.rel === "evidence-for")).toMatchObject({ to: "cap-1", status: "ok" });
    expect(out.find((e) => e.rel === "fixes")).toMatchObject({ to: "unit-0042", status: "stale-hint", fix: "../../units/0042/record.md" });
    expect(ix.findings.find((f) => f.code === "stale-hint")!.fix).toBe("../../units/0042/record.md");
  });

  it("resolves plain Markdown links by path, folders, subject fragments, and ignores code", async () => {
    const ix = await robot();
    const root = ix.edges.filter((e) => e.from === "path:README.md" && e.via === "link");
    expect(root.map((e) => e.subject ?? e.to)).toEqual(["folder:production", "net:3f2a"]);
    const diag = ix.edges.filter((e) => e.from === "diag-1" && e.via === "link" && e.rel === "links-to");
    expect(diag.map((e) => `${e.to ?? e.subject}:${e.status}`)).toEqual(["unit-0042:ok", "undefined:broken"]);
    expect(ix.findings.some((f) => /nowhere/.test(f.message))).toBe(false);
  });

  it("reads wikilinks (for old content), by title or file name, and flags ambiguous ones", async () => {
    const ix = await robot();
    const wl = ix.edges.filter((e) => e.from === "diag-1" && e.rel === "wikilink");
    expect(wl[0]).toMatchObject({ to: "unit-0042", status: "ok" });
    expect(wl[1]!.status).toBe("ambiguous");
    expect(wl[1]!.candidates!.length).toBeGreaterThan(1);
  });

  it("refuses links that climb out of the knowledge base", async () => {
    const ix = await robot();
    expect(ix.findings.find((f) => f.path === "notes/outside.md")!.message).toMatch(/outside the knowledge base/);
  });
});

describe("mentions", () => {
  it("finds known names in prose that aren't links, and skips ones already connected", async () => {
    const ix = await robot();
    const m = ix.edges.filter((e) => e.via === "mention");
    const has = (from: string, to: string) => m.some((e) => e.from === from && (e.to === to || e.subject === to));
    expect(has("unit-0042", "cap-1")).toBe(true);                    // "see vin-ramp-0042.csv": a unique file name
    expect(has("path:units/0042/log.jsonl", "instrument:A-0412")).toBe(true);
    expect(has("f2", "net:3f2a")).toBe(true);                         // "VIN" in f2's text; f2 is about U3, not VIN
    expect(has("f1", "net:3f2a")).toBe(false);                        // f1 is already about VIN
    expect(has("log-1", "part:u3uuid")).toBe(true);                   // "U3"
  });

  it("isn't fooled by words that are JavaScript object properties", async () => {
    const ix = await robot();
    expect(ix.edges.some((e) => e.text === "constructor" || e.text === "__proto__" || e.text === "toString")).toBe(false);
  });
});

describe("READMEs", () => {
  it("notes folders without a README and READMEs older than most of their folder", async () => {
    const day = 24 * 3600 * 1000;
    const files = { "a/README.md": "# A", "a/1.md": "x", "a/2.md": "y", "a/3.md": "z", "b/1.md": "x", "b/2.md": "y" };
    const k = kb(files, { "a/README.md": 0, "a/1.md": 10 * day, "a/2.md": 10 * day, "a/3.md": 10 * day });
    const ix = await buildIndex(k.entries, k.read);
    expect(ix.findings.filter((f) => f.code === "missing-readme").map((f) => f.path)).toEqual([".", "b"]);
    expect(ix.findings.find((f) => f.code === "readme-may-be-stale")!.path).toBe("a/README.md");
  });
});

describe("incremental", () => {
  it("re-reads only files whose stamp changed, and gives the same answer", async () => {
    const k1 = kb(ROBOT);
    const first = await buildIndex(k1.entries, k1.read);
    const changed = { ...ROBOT, "units/0042/record.md": ROBOT["units/0042/record.md"]! + "More notes about A-0412.\n" };
    const k2 = kb(changed);
    const second = await buildIndex(k2.entries, k2.read, { previous: JSON.parse(JSON.stringify(first)) });
    expect(k2.reads).toEqual(["units/0042/record.md"]);
    const k3 = kb(changed);
    const full = await buildIndex(k3.entries, k3.read);
    expect(second.edges).toEqual(full.edges);
    expect(second.edges.some((e) => e.from === "unit-0042" && e.subject === "instrument:A-0412")).toBe(true);
  });
});

describe("summary", () => {
  it("says how connected the tree is", async () => {
    const s = summarize(await robot());
    expect(s.links.staleHint).toBe(1);
    expect(s.links.broken).toBeGreaterThanOrEqual(1);
    expect(s.mentions.total).toBeGreaterThan(0);
    expect(s.explicitIds).toBeLessThan(s.nodes);
  });
});

describe("machine paths in shared files (Qixi Q0005)", () => {
  it("reports an absolute path in a shared JSON or front matter file, not in chat/ or _kb/local/", async () => {
    const files: Record<string, string> = {
      "projects/p/c/README.md": "---\nid: c\nkind: cell\nboard:\n  kicadPcb: /usr/share/kicad/demos/x.kicad_pcb\n---\n# c\n",
      "projects/p/c/views/schematic/project.json": JSON.stringify({ format: "zhinu", from: "C:\\Users\\me\\x.kicad_sch" }),
      "_kb/local/cells.json": JSON.stringify({ c: { importedFrom: "/home/me/x.kicad_sch" } }),
      "chat/chats/a.jsonl": JSON.stringify({ path: "/home/me/y" }) + "\n",
      "projects/p/c/views/schematic/knowledge/facts.json": JSON.stringify({ note: "a fraction 1/2 and units/s are fine" }),
    };
    const idx = await buildIndex(Object.keys(files).map((p) => ({ path: p, size: files[p]!.length, stamp: "1" })), async (p) => files[p]!);
    const found = idx.findings.filter((f) => f.code === "absolute-path").map((f) => f.path).sort();
    expect(found).toEqual(["projects/p/c/README.md", "projects/p/c/views/schematic/project.json"]);
  });
});
