/**
 * Format v26 (batch 28 e9, D0493; review fix 3): a real v25 cell with a walkthrough (fixtures/v25-walkthrough, frozen
 * bytes) opens under v26 unchanged, saves as v26 without inventing step-card fields, and a v26 walkthrough with a kind,
 * bullets and marks round-trips.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProject, saveProject, SCHEMA_VERSION, type Walkthrough } from "@zhinu/core";
import { afterEach, expect, it } from "vitest";
import { readProjectDir, writeProjectDir } from "./workspace.ts";

const FIXTURE = join(import.meta.dirname, "../../../fixtures/v25-walkthrough");
const tmps: string[] = [];
afterEach(() => {
  for (const t of tmps.splice(0)) rmSync(t, { recursive: true, force: true });
});

it("a v25 cell's walkthrough opens under v26 as it was, and saves as v26 with nothing added", () => {
  expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(26); // 27 since batch 32 g6 (D0508), additive for walkthroughs
  const dir = mkdtempSync(join(tmpdir(), "zhinu-v25-walk-"));
  tmps.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  expect(readFileSync(join(dir, "schematic.jsonl"), "utf8").split("\n")[0]).toContain('"schemaVersion":25');
  const { project, history } = loadProject(readProjectDir(dir)!);
  expect(project.schemaVersion).toBe(SCHEMA_VERSION);
  const w = project.walkthroughs["w-1"]!;
  expect(w).toEqual({ uuid: "w-1", title: "Old tour", steps: [expect.objectContaining({ title: "The resistor", text: "R1 sets the corner with C1.", anchor: expect.objectContaining({ type: "symbol" }) })] });
  expect(w.kind).toBeUndefined();
  expect(w.steps[0]!.marks).toBeUndefined();
  expect(w.steps[0]!.bullets).toBeUndefined();
  // The R1 it points at is still there.
  const r1 = Object.values(project.sheets).flatMap((s) => s.symbols).find((s) => s.annotations[0]?.reference === "R1")!;
  expect(w.steps[0]!.anchor).toMatchObject({ id: r1.uuid });
  // Saved: v26, the old walkthrough without step-card fields.
  writeProjectDir(dir, saveProject(project, history));
  expect(readFileSync(join(dir, "schematic.jsonl"), "utf8").split("\n")[0]).toContain(`"schemaVersion":${SCHEMA_VERSION}`);
  const line = readFileSync(join(dir, "knowledge/knowledge.jsonl"), "utf8").split("\n").find((l) => l.includes('"w-1"'))!;
  expect(line).not.toMatch(/flavour|marks|bullets/);
  expect(loadProject(readProjectDir(dir)!).project.walkthroughs["w-1"]).toEqual(w);
});

it("a v26 step card (kind, bullets, marks) round-trips through the files", () => {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-v26-walk-"));
  tmps.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  const { project, history } = loadProject(readProjectDir(dir)!);
  const r1 = Object.values(project.sheets).flatMap((s) => s.symbols).find((s) => s.annotations[0]?.reference === "R1")!;
  const card: Walkthrough = {
    uuid: "w-2", title: "No output", kind: "debug",
    steps: [{
      anchor: { type: "pin", id: r1.uuid, pin: "1" }, title: "Across R1", text: "DC volts across R1.", highlight: [],
      bullets: ["About 1 V: go to step 2"],
      marks: [{ type: "probe", red: { anchor: { type: "pin", id: r1.uuid, pin: "1" }, text: "R1.1", page: "/", name: "IN" }, black: { anchor: { type: "net", name: "GND" }, text: "GND" }, instrument: "dc_volts", conditions: ["powered"], expected: { value: 1, tolerance: 0.1, unit: "V" }, label: "input" }],
    }],
  };
  project.walkthroughs["w-2"] = card;
  project.provenance["w-2"] = project.provenance["w-1"]!;
  writeProjectDir(dir, saveProject(project, history));
  const line = readFileSync(join(dir, "knowledge/knowledge.jsonl"), "utf8").split("\n").find((l) => l.includes('"w-2"'))!;
  expect(line).toMatch(/"flavour":"debug"/);
  expect(loadProject(readProjectDir(dir)!).project.walkthroughs["w-2"]).toEqual(card);
});
