/** A design folder keeps Zhinü's own files, sketches included (D0073, D0077). */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { migrateKbV6 } from "@zhinu/kb-host";
import { designDir, isKb, makeSourceFolder, migrateToKb, nameTaken, placeOf, readProjectDir, readSourceInfo, scanWorkspace, writeProjectDir } from "./workspace.ts";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("design folder", () => {
  it("reads sketches back, and deletes a removed sketch's file", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
    dirs.push(dir);
    const sketch = JSON.stringify({ id: "k", name: "Blocks", kind: "schematic", sheet: "/root", strokes: [], shapes: [] });
    writeProjectDir(dir, { "project.json": "{}", "sketches/k.json": sketch });
    expect(readProjectDir(dir)?.["sketches/k.json"]).toBe(sketch);
    writeProjectDir(dir, { "project.json": "{}" });
    expect(existsSync(join(dir, "sketches/k.json"))).toBe(false);
  });
});

describe("design folder: simulation and layout survive a reload", () => {
  it("reads sim/ runs and layout.json back (they used to be written and never read)", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
    dirs.push(dir);
    const files = { "project.json": "{}", "layout.json": '{"rules":[]}', "sim/runs/r1.json": '{"uuid":"r1"}', "sim/setup/stand-ins.json": "{}" };
    writeProjectDir(dir, files);
    expect(readProjectDir(dir)).toEqual(files);
  });

  it("reads libraries.json, nets.json and interconnect.json back: a reopened design keeps its bindings and net properties", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
    dirs.push(dir);
    const files = { "project.json": "{}", "libraries.json": '{"stack":[],"bindings":{"a":{"library":"generic","cell":"R","revision":1}}}', "nets.json": '{"GND":{"powered":true}}', "interconnect.json": "{}" };
    writeProjectDir(dir, files);
    expect(readProjectDir(dir)).toEqual(files);
    // A design that no longer has bindings drops the file (it is Zhinü's).
    const { ["libraries.json"]: _gone, ...rest } = files;
    writeProjectDir(dir, rest);
    expect(existsSync(join(dir, "libraries.json"))).toBe(false);
  });
});

describe("knowledge base layout (D0108)", () => {
  const ws = () => {
    const d = mkdtempSync(join(tmpdir(), "zhinu-kbws-"));
    dirs.push(d);
    return d;
  };
  const zhinuProject = (name: string) => JSON.stringify({ format: "zhinu", schemaVersion: 22, name, rootFile: `${name}.kicad_sch`, sheets: {}, warnings: [] });

  it("keeps knowledge and sim runs beside hardware/, and reads them back as before", () => {
    const root = ws();
    const dir = join(root, "projects", "amp", "amp", "hardware");
    const files = { "project.json": zhinuProject("amp"), "sheets/root.json": "{}", "knowledge/facts.json": "{}", "knowledge/debug/T1.json": "{}", "sim/runs/r1.json": "{}" };
    writeProjectDir(dir, files);
    expect(readFileSync(join(root, "projects/amp/amp/knowledge/facts.json"), "utf8")).toBe("{}");
    expect(existsSync(join(root, "projects/amp/amp/knowledge/sim/runs/r1.json"))).toBe(true);
    expect(existsSync(join(dir, "knowledge"))).toBe(false);
    expect(readProjectDir(dir)).toEqual(files);
    // A removed fact file is removed from the knowledge folder.
    writeProjectDir(dir, { "project.json": files["project.json"], "sheets/root.json": "{}" });
    expect(existsSync(join(root, "projects/amp/amp/knowledge/facts.json"))).toBe(false);
  });

  it("v6 (Qixi Q0008): the design is the cell's schematic view; its knowledge the cell's (Q0037), sim decks and derived files go to their views", () => {
    const root = ws();
    const dir = join(root, "projects", "amp", "amp", "views", "schematic");
    const files = { "project.json": zhinuProject("amp"), "sheets/root.json": "{}", "knowledge/facts.json": "{}", "knowledge/debug/T1.json": "{}", "sim/runs/r1.json": "{}", "sims/main.cir": "* deck\n", "sims/sims.json": "{}" };
    writeProjectDir(dir, files);
    const cellK = join(root, "projects/amp/amp/knowledge");
    expect(placeOf(dir, "knowledge/facts.json")).toBe(join(cellK, "facts.json"));
    expect(readFileSync(join(cellK, "facts.json"), "utf8")).toBe("{}");
    expect(existsSync(join(cellK, "sim/runs/r1.json"))).toBe(true);
    expect(existsSync(join(dir, "knowledge"))).toBe(false);
    expect(placeOf(dir, "sims/main.cir")).toBe(join(root, "projects/amp/amp/views/simulation/main.cir"));
    expect(existsSync(join(root, "projects/amp/amp/views/simulation/main.cir"))).toBe(true);
    expect(existsSync(join(root, "projects/amp/amp/views/simulation/sims.json"))).toBe(true);
    expect(placeOf(dir, "exports/bom.csv")).toBe(join(dir, "derived/exports/bom.csv"));
    expect(placeOf(dir, "circuit.cir")).toBe(join(dir, "derived/circuit.cir"));
    expect(existsSync(join(dir, "sims"))).toBe(false);
    expect(readProjectDir(dir)).toEqual(files);
    writeProjectDir(dir, { "project.json": files["project.json"], "sheets/root.json": "{}" });
    expect(existsSync(join(cellK, "facts.json"))).toBe(false);
    expect(existsSync(join(root, "projects/amp/amp/views/simulation/main.cir"))).toBe(false);
  });

  it("one knowledge home (Qixi Q0037): a save keeps a node another writer added to the cell's knowledge.jsonl since", () => {
    const root = ws();
    const dir = join(root, "projects", "amp", "amp", "views", "schematic");
    const line = (id: string, text: string) => `{"id":"${id}","kind":"note","text":"${text}"}`;
    const head = '{"kind":"knowledge","schemaVersion":2}';
    const k = (...ids: string[]) => `${[head, ...ids].join("\n")}\n`;
    const files = { "project.json": zhinuProject("amp"), "sheets/root.json": "{}", "knowledge/knowledge.jsonl": k(line("a", "mine")) };
    writeProjectDir(dir, files);
    const path = join(root, "projects/amp/amp/knowledge/notes.jsonl"); // a note's file since kbSchemaVersion 20 (Qixi Q0042)
    expect(readFileSync(path, "utf8")).toContain('"id":"a"');
    expect(existsSync(join(root, "projects/amp/amp/knowledge/knowledge.jsonl"))).toBe(false); // by kind (Q0042)
    expect(readFileSync(join(root, "projects/amp/amp/knowledge/history", readdirSync(join(root, "projects/amp/amp/knowledge/history"))[0]!), "utf8")).toContain('"change":"written"');
    // Niulang (or the engine) adds an interface on disk; the session, not knowing it, saves its own change.
    writeFileSync(path, k(line("a", "mine"), line("if-1", "theirs")));
    writeProjectDir(dir, { ...files, "knowledge/knowledge.jsonl": k(line("a", "mine, edited"), line("b", "new")) });
    const after = readFileSync(path, "utf8");
    expect(after).toContain('"id":"if-1"');
    expect(after).toContain("mine, edited");
    expect(after).toContain('"id":"b"');
    // The next save still keeps it (the base is the session's own text, not the merged one).
    writeProjectDir(dir, { ...files, "knowledge/knowledge.jsonl": k(line("a", "mine, edited"), line("b", "new"), line("c", "more")) });
    expect(readFileSync(path, "utf8")).toContain('"id":"if-1"');
    expect(readFileSync(path, "utf8")).toContain('"id":"c"');
  });

  it("one knowledge home: a first knowledge save keeps the nodes another writer put in a file the session never read (fixE)", () => {
    const root = ws();
    const dir = join(root, "projects", "amp", "amp", "views", "schematic");
    const line = (id: string, text: string) => `{"id":"${id}","kind":"note","text":"${text}"}`;
    const head = '{"kind":"knowledge","schemaVersion":2}';
    const k = (...ids: string[]) => `${[head, ...ids].join("\n")}\n`;
    const files = { "project.json": zhinuProject("amp"), "sheets/root.json": "{}" };
    writeProjectDir(dir, files); // the cell has no knowledge yet: the session has no base for the file
    const path = join(root, "projects/amp/amp/knowledge/notes.jsonl"); // a note's file since kbSchemaVersion 20 (Qixi Q0042)
    expect(existsSync(path)).toBe(false);
    // A config note (cell.setRow's `note`) is written while the cell is open; then the session's first knowledge save.
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, k(line("cfg-1", "brass screws")));
    writeProjectDir(dir, { ...files, "knowledge/knowledge.jsonl": k(line("a", "mine")) });
    const after = readFileSync(path, "utf8");
    expect(after).toContain('"id":"cfg-1"');
    expect(after).toContain('"id":"a"');
  });

  it("one knowledge home: a save without knowledge removes only the session's own nodes, never another writer's (fixE)", () => {
    const root = ws();
    const dir = join(root, "projects", "amp", "amp", "views", "schematic");
    const line = (id: string, text: string) => `{"id":"${id}","kind":"note","text":"${text}"}`;
    const head = '{"kind":"knowledge","schemaVersion":2}';
    const k = (...ids: string[]) => `${[head, ...ids].join("\n")}\n`;
    const files = { "project.json": zhinuProject("amp"), "sheets/root.json": "{}" };
    const path = join(root, "projects/amp/amp/knowledge/notes.jsonl"); // a note's file since kbSchemaVersion 20 (Qixi Q0042)
    // A cell with no knowledge of its own: another writer's note, then a save of the open cell (no knowledge key).
    writeProjectDir(dir, files);
    readProjectDir(dir); // the session reads the cell: no knowledge file then
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, k(line("cfg-1", "brass screws")));
    writeProjectDir(dir, files);
    expect(readFileSync(path, "utf8")).toContain('"id":"cfg-1"');
    // The session's own node, then the person deletes it: it goes, the other writer's stays.
    writeProjectDir(dir, { ...files, "knowledge/knowledge.jsonl": k(line("cfg-1", "brass screws"), line("a", "mine")) });
    writeFileSync(path, k(line("cfg-1", "brass screws"), line("a", "mine"), line("if-1", "theirs")));
    writeProjectDir(dir, files);
    const after = readFileSync(path, "utf8");
    expect(after).toContain('"id":"if-1"');
    expect(after).not.toContain('"id":"a"');
  });

  it("by kind (Q0042, fixK7): a concurrent edit in another kind's file is kept, a record both edited merges field by field, and a file the session can't read is left", () => {
    const root = ws();
    const dir = join(root, "projects", "amp", "amp", "views", "schematic");
    const kdir = join(root, "projects/amp/amp/knowledge");
    // v1: what every writer writes for records without a place (a header at v2 on one side only isn't merged field by field).
    const head = '{"kind":"knowledge","schemaVersion":1}';
    const k = (...lines: object[]) => `${[head, ...lines.map((l) => JSON.stringify(l))].join("\n")}\n`;
    const files = { "project.json": zhinuProject("amp"), "sheets/root.json": "{}", "knowledge/knowledge.jsonl": k({ id: "a", kind: "note", text: "mine" }, { id: "r", kind: "role", text: "R3 load", title: "R3" }) };
    writeProjectDir(dir, files);
    readProjectDir(dir); // the session's base
    // Niulang adds an interface and retitles the role while the session edits the role's text.
    writeFileSync(join(kdir, "roles.jsonl"), k({ id: "if-1", kind: "interface", text: "theirs" }, { id: "r", kind: "role", text: "R3 load", title: "R3 (output)" }));
    writeProjectDir(dir, { ...files, "knowledge/knowledge.jsonl": k({ id: "a", kind: "note", text: "mine" }, { id: "r", kind: "role", text: "R3 is the load", title: "R3" }) });
    const roles = readFileSync(join(kdir, "roles.jsonl"), "utf8");
    expect(roles).toContain('"id":"if-1"');
    expect(roles).toContain("R3 is the load");
    expect(roles).toContain("R3 (output)");
    // A newer Qixi wrote notes.jsonl: this session can't read it, so its save leaves the folder as it is.
    const newer = `{"kind":"knowledge","schemaVersion":99}\n{"id":"future","kind":"note","text":"newer"}\n`;
    writeFileSync(join(kdir, "notes.jsonl"), newer);
    writeProjectDir(dir, { ...files, "knowledge/knowledge.jsonl": k({ id: "r", kind: "role", text: "changed again", title: "R3" }) });
    expect(readFileSync(join(kdir, "notes.jsonl"), "utf8")).toBe(newer);
  });

  it("a save never removes files people put in the knowledge folder (notes, pictures)", () => {
    const root = ws();
    const dir = join(root, "projects", "amp", "amp", "hardware");
    writeProjectDir(dir, { "project.json": zhinuProject("amp"), "sheets/root.json": "{}", "knowledge/facts.json": "{}" });
    mkdirSync(join(root, "projects/amp/amp/knowledge/notes"), { recursive: true });
    writeFileSync(join(root, "projects/amp/amp/knowledge/notes.md"), "# Notes\n");
    writeFileSync(join(root, "projects/amp/amp/knowledge/notes/scope.png"), "png");
    writeProjectDir(dir, { "project.json": zhinuProject("amp"), "sheets/root.json": "{}" });
    expect(existsSync(join(root, "projects/amp/amp/knowledge/facts.json"))).toBe(false);
    expect(readFileSync(join(root, "projects/amp/amp/knowledge/notes.md"), "utf8")).toBe("# Notes\n");
    expect(existsSync(join(root, "projects/amp/amp/knowledge/notes/scope.png"))).toBe(true);
    expect(Object.keys(readProjectDir(dir)!)).not.toContain("knowledge/notes.md");
  });

  it("moves an old workspace into the layout once, keeping the originals, and finds designs by content", () => {
    const root = ws();
    mkdirSync(join(root, "amp", "knowledge"), { recursive: true });
    writeFileSync(join(root, "amp", "project.json"), zhinuProject("amp"));
    writeFileSync(join(root, "amp", "knowledge", "facts.json"), '{"f":1}');
    mkdirSync(join(root, "amp", "sim", "runs"), { recursive: true });
    writeFileSync(join(root, "amp", "sim", "runs", "r.json"), "{}");
    mkdirSync(join(root, "copy"));
    writeFileSync(join(root, "copy", "project.json"), zhinuProject("copy"));
    writeFileSync(join(root, "copy", "source.json"), JSON.stringify({ id: "demo/copy" }));
    writeFileSync(join(root, "notes.txt"), "mine");

    const moved = migrateToKb(root);
    expect(moved.sort()).toEqual(["amp → projects/amp/amp/hardware", "copy → projects/copy/copy/hardware"]);
    expect(isKb(root)).toBe(true);
    expect(readFileSync(join(root, "projects/amp/amp/knowledge/facts.json"), "utf8")).toBe('{"f":1}');
    expect(existsSync(join(root, "projects/amp/amp/knowledge/sim/runs/r.json"))).toBe(true);
    expect(existsSync(join(root, ".zhinu-before-kb/amp/knowledge/facts.json"))).toBe(true);
    expect(readFileSync(join(root, "notes.txt"), "utf8")).toBe("mine");
    expect(migrateToKb(root)).toEqual([]);

    const found = scanWorkspace(root).map((d) => [d.id, d.dir.slice(root.length + 1)]);
    expect(found).toEqual([["my/amp", "projects/amp/amp/hardware"], ["demo/copy", "projects/copy/copy/hardware"]]);
    expect(designDir(root, "my/amp")).toBe(join(root, "projects/amp/amp/hardware"));
    expect(designDir(root, "demo/copy")).toBe(join(root, "projects/copy/copy/hardware"));
    // A design not made yet goes where v6 puts one: the cell's schematic view (Qixi Q0008).
    expect(designDir(root, "my/new one")).toBe(join(root, "projects/new one/new one/views/schematic"));
    expect(readProjectDir(designDir(root, "my/amp"))?.["knowledge/facts.json"]).toBe('{"f":1}');

    // The v6 step (run at the next start) moves both into their cells' views; they are found there, by content.
    migrateKbV6(root);
    const v6 = scanWorkspace(root).map((d) => [d.id, d.dir.slice(root.length + 1)]);
    expect(v6).toEqual([["my/amp", "projects/amp/amp/views/schematic"], ["demo/copy", "projects/copy/copy/views/schematic"]]);
    expect(designDir(root, "my/amp")).toBe(join(root, "projects/amp/amp/views/schematic"));
    expect(designDir(root, "demo/copy")).toBe(join(root, "projects/copy/copy/views/schematic"));
    expect(readSourceInfo(designDir(root, "demo/copy")!, root)).toMatchObject({ id: "demo/copy" });
    expect(readProjectDir(designDir(root, "my/amp"))?.["knowledge/facts.json"]).toBe('{"f":1}');
    expect(readProjectDir(designDir(root, "my/amp"))?.["sim/runs/r.json"]).toBe("{}");
  });

  it("a new KiCad copy in a knowledge base gets its own item", () => {
    const root = ws();
    migrateToKb(root);
    const dir = makeSourceFolder(root, "demo/x", "x", "/src/x.kicad_sch");
    expect(dir).toBe(join(root, "projects/x/x/views/schematic"));
    expect(nameTaken(root, "x")).toBe(true);
    // No source.json (Qixi Q0005): the cell's README says what it came from, this machine's path is in _kb/local/cells.json.
    expect(existsSync(join(dir, "source.json"))).toBe(false);
    expect(readFileSync(join(root, "projects/x/x/README.md"), "utf8")).toMatch(/importedFrom/);
    expect(JSON.parse(readFileSync(join(root, "_kb/local/cells.json"), "utf8")).x).toMatchObject({ importedFrom: "/src/x.kicad_sch" });
    expect(readSourceInfo(dir, root)).toEqual({ id: "demo/x", from: "/src/x.kicad_sch" });
    expect(designDir(root, "demo/x")).toBe(dir);
  });

  it("a KiCad copy is never saved at the top of a knowledge base, even with a leftover source.json there (D0167)", () => {
    // Ben's workspace: `buses/source.json` for fixture/buses, made before D0108 and skipped by the migration.
    const root = ws();
    migrateToKb(root);
    mkdirSync(join(root, "buses"));
    writeFileSync(join(root, "buses", "source.json"), JSON.stringify({ id: "fixture/buses", from: "/x/buses.kicad_sch" }));
    expect(designDir(root, "fixture/buses")).toBeUndefined();
    // Not a knowledge base yet: the stub is still found there (old layout keeps working).
    const old = ws();
    mkdirSync(join(old, "buses"));
    writeFileSync(join(old, "buses", "source.json"), JSON.stringify({ id: "fixture/buses" }));
    expect(designDir(old, "fixture/buses")).toBe(join(old, "buses"));
  });

  it("the migration also moves a KiCad copy that was made but never saved (only source.json)", () => {
    const root = ws();
    mkdirSync(join(root, "buses"));
    writeFileSync(join(root, "buses", "source.json"), JSON.stringify({ id: "fixture/buses" }));
    mkdirSync(join(root, "mine"));
    writeFileSync(join(root, "mine", "source.json"), "{}"); // not ours: no id, plus a file of the person's
    writeFileSync(join(root, "mine", "x.txt"), "x");
    expect(migrateToKb(root)).toEqual(["buses → projects/buses/buses/hardware"]);
    expect(designDir(root, "fixture/buses")).toBe(join(root, "projects/buses/buses/hardware"));
    expect(existsSync(join(root, "mine", "x.txt"))).toBe(true);
  });

  it("an old workspace that hasn't moved yet keeps working as it was", () => {
    const root = ws();
    mkdirSync(join(root, "amp"));
    writeFileSync(join(root, "amp", "project.json"), zhinuProject("amp"));
    expect(designDir(root, "my/amp")).toBe(join(root, "amp"));
    expect(scanWorkspace(root).map((d) => d.id)).toEqual(["my/amp"]);
  });
});
