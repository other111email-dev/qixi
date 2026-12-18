/**
 * D0506 (batch 31 f8): old enriched-netlist.json files go to the backups, never deleted; a crash halfway and a second
 * run end in the same place; nothing else moves.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { migrateKbV8 } from "./kb-v8.ts";
import { backupEnrichedNetlist, ENRICHED_NETLIST_BACKUPS, findEnrichedNetlists, removeEnrichedNetlists } from "./netlist-cleanup.ts";

const tmps: string[] = [];
afterEach(() => {
  for (const t of tmps.splice(0)) rmSync(t, { recursive: true, force: true });
});
const put = (kb: string, rel: string, text = "x\n") => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const A = "projects/p/amp/views/schematic/derived/exports";
const B = "projects/p/only/views/schematic/derived/exports";

function kb(): string {
  const k = mkdtempSync(join(tmpdir(), "zhinu-d0506-"));
  tmps.push(k);
  put(k, "_kb/kb.json", '{"format":"zhinu-kb","kbSchemaVersion":7}\n');
  put(k, `${A}/enriched-netlist.json`, '{"format":"zhinu-enriched-netlist"}\n');
  put(k, `${A}/bom.csv`, "Ref\n");
  put(k, `${B}/enriched-netlist.json`, "{}\n"); // alone in its exports/: the folder goes too
  put(k, "projects/p/amp/views/schematic/schematic.jsonl", "{}\n");
  put(k, "projects/p/amp/notes/enriched-netlist.json", "mine\n"); // not in a schematic view's exports: the person's
  return k;
}
const NOW = "2026-12-10T01:02:03.000Z";
const backup = (rel: string) => `${ENRICHED_NETLIST_BACKUPS}/2026-12-10T01-02-03/${rel}`;

describe("enriched-netlist.json cleanup (D0506)", () => {
  it("finds only the old derived files", () => {
    expect(findEnrichedNetlists(kb())).toEqual([`${A}/enriched-netlist.json`, `${B}/enriched-netlist.json`]);
  });

  it("moves them to the backups, prunes an emptied exports/, leaves everything else; a second run does nothing", () => {
    const k = kb();
    const r = removeEnrichedNetlists(k, { now: NOW });
    expect(r.moved).toEqual([`${A}/enriched-netlist.json`, `${B}/enriched-netlist.json`]);
    expect(existsSync(join(k, A, "enriched-netlist.json"))).toBe(false);
    expect(readFileSync(join(k, backup(`${A}/enriched-netlist.json`)), "utf8")).toContain("zhinu-enriched-netlist");
    expect(existsSync(join(k, A, "bom.csv"))).toBe(true);
    expect(existsSync(join(k, B))).toBe(false);
    expect(existsSync(join(k, "projects/p/amp/notes/enriched-netlist.json"))).toBe(true);
    // No pending plan left behind.
    expect(readdirSync(join(k, "_kb/local/migrations")).filter((n) => n.includes("pending"))).toEqual([]);
    const again = removeEnrichedNetlists(k, { now: "2026-12-11T00:00:00.000Z" });
    expect(again.moved).toEqual([]);
    expect(existsSync(join(k, `${ENRICHED_NETLIST_BACKUPS}/2026-12-11T00-00-00`))).toBe(false);
  });

  it("dry run lists and moves nothing", () => {
    const k = kb();
    expect(removeEnrichedNetlists(k, { now: NOW, dryRun: true }).moved).toHaveLength(2);
    expect(findEnrichedNetlists(k)).toHaveLength(2);
  });

  it("a crash after the first move finishes on the next run, in the same place", () => {
    const k = kb();
    let n = 0;
    expect(() => removeEnrichedNetlists(k, { now: NOW, _crash: () => { if (++n === 2) throw new Error("crash"); } })).toThrow("crash");
    const r = removeEnrichedNetlists(k, { now: "2026-12-11T00:00:00.000Z" });
    expect(r.resumed).toBe(true);
    expect(findEnrichedNetlists(k)).toEqual([]);
    expect(existsSync(join(k, backup(`${A}/enriched-netlist.json`)))).toBe(true);
    expect(existsSync(join(k, backup(`${B}/enriched-netlist.json`)))).toBe(true);
  });

  it("is a step of the schema 8 migration: runs once, recorded in kb.json", () => {
    const k = kb();
    const m = migrateKbV8(k, { now: NOW });
    expect(m.steps.find((x) => x.id === "enriched-netlist")).toMatchObject({ moves: 2 });
    expect(findEnrichedNetlists(k)).toEqual([]);
    expect(JSON.parse(readFileSync(join(k, "_kb/kb.json"), "utf8")).kbV8Steps).toContain("enriched-netlist");
    expect(migrateKbV8(k).already).toBe(true);
  });

  it("a save's backup moves one file the same way, never deletes, and leaves files outside the knowledge base", () => {
    const k = kb();
    const to = backupEnrichedNetlist(k, join(k, A, "enriched-netlist.json"), NOW);
    expect(to).toBe(join(k, backup(`${A}/enriched-netlist.json`)));
    expect(readFileSync(to!, "utf8")).toContain("zhinu-enriched-netlist");
    expect(existsSync(join(k, A, "enriched-netlist.json"))).toBe(false);
    expect(backupEnrichedNetlist(k, join(k, A, "enriched-netlist.json"), NOW)).toBeUndefined(); // gone: nothing
    const outside = mkdtempSync(join(tmpdir(), "zhinu-d0506-out-"));
    tmps.push(outside);
    put(outside, "enriched-netlist.json");
    expect(backupEnrichedNetlist(k, join(outside, "enriched-netlist.json"), NOW)).toBeUndefined();
    expect(existsSync(join(outside, "enriched-netlist.json"))).toBe(true);
  });
});
