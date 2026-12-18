/**
 * The checked-in cards / workstation fixture (batch 33 c7): `fixtures/cards/kb` is rebuilt (`node fixtures/cards/build.ts`)
 * at kbSchemaVersion 12 or later (13 since m3), with the configs the BOM & configs mockup shows (low-cost based on WS-A, post-layout
 * Simulation only) in the config view, and no `table.jsonl` left. `fixtures/cards/kb-v6` stays the v6 snapshot the
 * migration tests copy.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const REPO = join(import.meta.dirname, "../../..");
const KB = join(REPO, "fixtures/cards/kb");
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)).map((x) => `${n}/${x}`) : [n]));

it("fixtures/cards/kb is at the current layout, with the mockup's configs", () => {
  const v = (JSON.parse(readFileSync(join(KB, "_kb/kb.json"), "utf8")) as { kbSchemaVersion: number }).kbSchemaVersion;
  expect(v, "rebuild it: node fixtures/cards/build.ts").toBeGreaterThanOrEqual(12);
  expect(files(KB).filter((f) => f.endsWith("table.jsonl"))).toEqual([]);
  const ws = readFileSync(join(KB, "projects/workstation/workstation/views/config/config.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { config?: string; basedOn?: string; kind?: string });
  const by = new Map(ws.filter((r) => r.config).map((r) => [r.config!, r]));
  expect(by.get("low-cost")).toMatchObject({ basedOn: "WS-A" });
  expect(by.get("post-layout")).toMatchObject({ kind: "simulation" });
  expect(by.get("WS-B")).toMatchObject({ basedOn: "WS-A" });
  // The v6 snapshot for the migration tests is untouched.
  expect((JSON.parse(readFileSync(join(REPO, "fixtures/cards/kb-v6/_kb/kb.json"), "utf8")) as { kbSchemaVersion: number }).kbSchemaVersion).toBe(6);
  expect(existsSync(join(REPO, "fixtures/cards/kb-v6/projects/workstation/workstation/table.jsonl"))).toBe(true);
});
