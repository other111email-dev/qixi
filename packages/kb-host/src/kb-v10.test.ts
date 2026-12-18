/** kbSchemaVersion 10 (Qixi Q0021, batch 32 g9): table.jsonl → the config view; Niulang's configurations → its configs. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseCellTable } from "@zhinu/core";
import { decode3d, encode3d } from "@zhinu/kb";
import { migrateKbV10, V10_BACKUP } from "./kb-v10.ts";
import { readCellTableText } from "./cell-index.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const readme = (id: string) => `---\nid: ${id}\nkind: cell\nschemaVersion: 3\ntitle: ${id}\n---\n# ${id}\n`;
const TABLE = [
  `{"schemaVersion":1,"options":[{"id":"slot","title":"Card slot","part":"A2","choices":["card-a","card-b",null]}]}`,
  `{"row":"WS-A","partNumber":"WS-A-001","choices":{"slot":"card-a"}}`,
  `{"row":"low-cost","notFitted":["R7"],"changes":{"C3":{"fields":{"Value":"22uF"}}},"choices":{"slot":null},"leadTime":"4w"}`,
].join("\n");
const THREE_D = encode3d([
  { id: "params-bracket", kind: "parameters", schemaVersion: 1, item: "bracket", parameters: [{ name: "length", expr: "60 mm" }], configurations: [{ name: "short", values: { length: "40 mm" } }, { name: "long", values: { length: "80 mm" }, note: "for the big box" }], active: "short", about: [] },
]).text;

function oldKb(): string {
  const kb = mkdtempSync(join(tmpdir(), "kb-v10-"));
  dirs.push(kb);
  put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 9, name: "T", kbV9Steps: ["models-view"] }));
  put(kb, "projects/ws/workstation/README.md", readme("workstation"));
  put(kb, "projects/ws/workstation/table.jsonl", `${TABLE}\n`);
  put(kb, "projects/ws/bracket/README.md", readme("bracket"));
  put(kb, "projects/ws/bracket/views/3d/3d.jsonl", THREE_D);
  // A library cell's ordering codes (M5): not configs, left alone.
  put(kb, "libraries/parts/screw/README.md", readme("screw"));
  put(kb, "libraries/parts/screw/table.jsonl", `{"kind":"table","columns":["material"]}\n{"code":"M3-SS","material":"stainless"}\n`);
  return kb;
}

function tree(kb: string, rel = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of readdirSync(join(kb, rel))) {
    const r = rel ? `${rel}/${n}` : n;
    if (r.startsWith("_kb/local/migrations") || r === "_kb/kb.json") continue;
    if (statSync(join(kb, r)).isDirectory()) Object.assign(out, tree(kb, r));
    else out[r] = read(kb, r);
  }
  return out;
}

describe("kbSchemaVersion 10: the config view (Q0021)", () => {
  it("moves table.jsonl into views/config/ and Niulang's configurations with it; old files kept as backups", () => {
    const kb = oldKb();
    const r = migrateKbV10(kb, { now: "2026-12-11T00:00:00.000Z" });
    expect(r.already).toBe(false);
    expect(r.to).toBe(10);
    const cfg = JSON.parse(read(kb, "_kb/kb.json"));
    expect(cfg.kbSchemaVersion).toBe(10);
    expect(cfg.kbV10Steps).toEqual(["config-view", "niulang-configurations"]);
    // The table: the same configs, now format v2 in the config view; the old file in the backups.
    const ws = "projects/ws/workstation";
    expect(existsSync(join(kb, `${ws}/table.jsonl`))).toBe(false);
    expect(read(kb, `${V10_BACKUP}/${ws}/table.jsonl`)).toBe(`${TABLE}\n`);
    const text = read(kb, `${ws}/views/config/config.jsonl`);
    expect(text.split("\n")[0]).toContain('"kind":"config"');
    expect(parseCellTable(text)).toEqual(parseCellTable(TABLE));
    expect(readCellTableText(kb, ws)).toBe(text);
    // Niulang's configurations: configs with their parameter values; the 3D view keeps the parameters and the active one.
    const b = "projects/ws/bracket";
    const t = parseCellTable(read(kb, `${b}/views/config/config.jsonl`));
    expect(t.rows).toEqual([{ row: "short", params: { length: "40 mm" } }, { row: "long", params: { length: "80 mm" }, note: "for the big box" }]);
    const params = Object.values(decode3d(read(kb, `${b}/views/3d/3d.jsonl`)).nodes).find((n) => n.kind === "parameters")!;
    expect(params.configurations ?? []).toEqual([]);
    expect(params.active).toBe("short");
    expect(params.parameters).toEqual([{ name: "length", expr: "60 mm" }]);
    expect(read(kb, `${V10_BACKUP}/${b}/views/3d/3d.jsonl`)).toBe(THREE_D);
    // The library's ordering codes stay.
    expect(existsSync(join(kb, "libraries/parts/screw/table.jsonl"))).toBe(true);
    expect(existsSync(join(kb, "libraries/parts/screw/views/config"))).toBe(false);
    expect(existsSync(join(kb, r.record!))).toBe(true);
  });

  it("a configuration with the name of a table's config joins it", () => {
    const kb = oldKb();
    put(kb, "projects/ws/bracket/table.jsonl", `{"schemaVersion":1,"options":[]}\n{"row":"short","partNumber":"BR-S"}\n`);
    migrateKbV10(kb, { now: "2026-12-11T00:00:00.000Z" });
    const t = parseCellTable(read(kb, "projects/ws/bracket/views/config/config.jsonl"));
    expect(t.rows.map((x) => [x.row, x.partNumber, x.params])).toEqual([["short", "BR-S", { length: "40 mm" }], ["long", undefined, { length: "80 mm" }]]);
  });

  it("a second run changes nothing", () => {
    const kb = oldKb();
    migrateKbV10(kb, { now: "2026-12-11T00:00:00.000Z" });
    const before = tree(kb);
    const r = migrateKbV10(kb, { now: "2026-12-11T00:00:01.000Z" });
    expect(r.already).toBe(true);
    expect(tree(kb)).toEqual(before);
  });

  it("a crash halfway and a second start end in the same place", () => {
    const a = oldKb();
    migrateKbV10(a, { now: "2026-12-11T00:00:00.000Z" });
    for (const n of [0, 1, 2, 3, 4]) {
      const b = oldKb();
      expect(() => migrateKbV10(b, { now: "2026-12-11T00:00:00.000Z", _crashAfter: n })).toThrow(/cut short/);
      migrateKbV10(b, { now: "2026-12-11T00:00:00.000Z" });
      expect(tree(b)).toEqual(tree(a));
      expect(JSON.parse(read(b, "_kb/kb.json")).kbSchemaVersion).toBe(10);
    }
  });

  it("a dry run changes nothing; a v8 base waits for v9; a config view already there wins", () => {
    const kb = oldKb();
    const before = tree(kb);
    expect(migrateKbV10(kb, { dryRun: true }).already).toBe(false);
    expect(tree(kb)).toEqual(before);
    const old = mkdtempSync(join(tmpdir(), "kb-v10-"));
    dirs.push(old);
    put(old, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 8 }));
    expect(migrateKbV10(old).already).toBe(true);
    const both = oldKb();
    put(both, "projects/ws/workstation/views/config/config.jsonl", '{"kind":"config","schemaVersion":2}\n{"config":"new"}\n');
    const r = migrateKbV10(both, { now: "2026-12-11T00:00:00.000Z" });
    expect(r.notes.join("\n")).toMatch(/is there already/);
    expect(parseCellTable(read(both, "projects/ws/workstation/views/config/config.jsonl")).rows.map((x) => x.row)).toEqual(["new"]);
    expect(existsSync(join(both, `${V10_BACKUP}/projects/ws/workstation/table.jsonl`))).toBe(true);
  });
});
