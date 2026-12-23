/**
 * Night B's `3d-assembly` step (e18, Niulang 0226): Niulang's map files → 3d.jsonl / assembly.jsonl, imported STEP to
 * imported/, measurements and intent to knowledge/; old files kept in the backups; crash-safe; a second run does nothing.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { decodeAssembly, decode3d } from "@zhinu/kb";
import { afterEach, describe, expect, it } from "vitest";
import { migrateKbV7 } from "./kb-v7.ts";
import { threeDAssemblyStep } from "./kb-v7-3d.ts";

const tmps: string[] = [];
afterEach(() => {
  for (const t of tmps.splice(0)) rmSync(t, { recursive: true, force: true });
});
const put = (kb: string, rel: string, v: unknown) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), typeof v === "string" ? v : `${JSON.stringify(v, null, 2)}\n`);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const prov = { origin: "ai", by: "claude-opus-5-5", model: "claude-opus-5-5", on_behalf_of: "Ben", date: "2026-11-29T00:22:55.318Z", verification: { level: "unverified" } };
const PART = "projects/piston/piston-cylinder";
const ASM = "projects/piston/piston-assembly";
const ENC = "projects/e/enclosure";

const features = {
  "pc-pad-1": { id: "pc-pad-1", kind: "feature", feature: "pad", sketch: "s-1", length: 60, title: "Body", typeName: "Pad 1", body: "pc-body", schemaVersion: 3, reasons: [], about: [], provenance: prov },
  "tree-pc-body": { id: "tree-pc-body", kind: "body-tree", schemaVersion: 3, body: "pc-body", bodyKind: "brep", history: true, features: ["pc-pad-1"], result: { status: "ok", volume: 42411.5 }, about: [], provenance: prov },
};
const sketches = { "s-1": { id: "s-1", kind: "sketch", schemaVersion: 3, title: "Outline", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [], constraints: [], external: [], provenance: prov } };
const refs = { "ref-pc-1": { id: "ref-pc-1", kind: "named-ref", is: { ref: "ref-pc-1" }, name: "End", aliases: [], body: "pc-body", role: "other", geometry: { type: "plane", origin: [0, 0, 60], normal: [0, 0, 1] }, faces: [], provenance: prov } };
const assembly = { id: "asm-piston-assembly", kind: "assembly", schemaVersion: 1, instances: [{ id: "piston-cylinder", item: "piston-cylinder", alias: "Cylinder", transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] } }], provenance: prov };
const mates = { "mate-1": { id: "mate-1", kind: "mate", schemaVersion: 1, mate: "concentric", title: "In bore", a: { instance: "piston-cylinder", ref: "ref:ref-pc-1" }, state: "kept", provenance: prov } };
const drives = { "drive-1": { id: "drive-1", kind: "drive-limits", schemaVersion: 1, joint: "mate:mate-1", min: 0, max: 25, about: [], provenance: prov } };

function v6kb(): string {
  const kb = mkdtempSync(join(tmpdir(), "zhinu-v7-3d-"));
  tmps.push(kb);
  put(kb, "_kb/kb.json", { format: "zhinu-kb", kbSchemaVersion: 6, name: "T" });
  put(kb, `${PART}/README.md`, "---\nid: piston-cylinder\nkind: cell\nschemaVersion: 3\ntitle: Cylinder\n---\n");
  put(kb, `${PART}/views/3d/features.json`, features);
  put(kb, `${PART}/views/3d/sketches.json`, sketches);
  put(kb, `${PART}/views/3d/refs.json`, refs);
  put(kb, `${PART}/views/3d/measurements.json`, { "m-1": { id: "m-1", kind: "measurement" } });
  put(kb, `${PART}/views/3d/derived/pc-body.step`, "ISO-10303-21;\n");
  put(kb, `${ASM}/README.md`, "---\nid: piston-assembly\nkind: cell\nschemaVersion: 3\ntitle: Piston\n---\n");
  put(kb, `${ASM}/views/assembly/assembly.json`, assembly);
  put(kb, `${ASM}/views/assembly/mates.json`, mates);
  put(kb, `${ASM}/views/assembly/drives.json`, drives);
  put(kb, `${ASM}/knowledge/intent.json`, { "decision-1": { id: "decision-1", kind: "decision", text: "Stroke 25" } });
  put(kb, `${ENC}/views/3d/base.step`, "ISO-10303-21;\n");
  put(kb, `${ENC}/views/3d/base.step.json`, { id: "body-base", kind: "mechanical-body", schemaVersion: 1 });
  put(kb, `${ENC}/views/3d/README.md`, "# Mechanical\n");
  return kb;
}

describe("night B's 3d-assembly step (e18)", () => {
  it("folds the map files into one file per view, moves imported STEP, measurements and intent; keeps the old files", () => {
    const kb = v6kb();
    const m = migrateKbV7(kb, { now: "2026-12-06T23:00:00Z", steps: [threeDAssemblyStep] });
    expect(m.already).toBe(false);
    expect(m.left).toEqual([]);
    const v = decode3d(read(kb, `${PART}/views/3d/3d.jsonl`), JSON.parse(read(kb, `${PART}/views/3d/derived/builds.json`)));
    // Every node, as it was (the tree's result back from derived/builds.json).
    expect(v.nodes).toEqual({ ...features, ...sketches, ...refs });
    expect(JSON.parse(read(kb, `${PART}/views/3d/3d.jsonl`).split("\n")[0]!).bodies["pc-body"].features).toEqual(["pc-pad-1"]);
    for (const f of ["features.json", "sketches.json", "refs.json"]) {
      expect(existsSync(join(kb, PART, "views/3d", f))).toBe(false);
      expect(existsSync(join(kb, "_kb/local/backups/kb-v7", PART, "views/3d", f))).toBe(true);
    }
    expect(existsSync(join(kb, PART, "views/3d/knowledge/measurements.json"))).toBe(true);
    expect(existsSync(join(kb, PART, "views/3d/derived/pc-body.step"))).toBe(true); // derived stays derived

    const a = decodeAssembly(read(kb, `${ASM}/views/assembly/assembly.jsonl`));
    // As they were, but for the mates' version: reading raises it to 2 (Niulang 0243), nothing else changes.
    expect(a.nodes).toEqual({ [assembly.id]: assembly, "mate-1": { ...mates["mate-1"], schemaVersion: 2 }, ...drives });
    expect(read(kb, `${ASM}/views/assembly/assembly.jsonl`)).toContain('"cell":"piston-cylinder"');
    expect(existsSync(join(kb, ASM, "views/assembly/knowledge/intent.json"))).toBe(true);
    expect(existsSync(join(kb, ASM, "knowledge"))).toBe(false); // emptied: pruned (M5)

    expect(readdirSync(join(kb, ENC, "views/3d/imported")).sort()).toEqual(["base.step", "base.step.json"]);
    expect(existsSync(join(kb, ENC, "views/3d/README.md"))).toBe(true);
    expect(JSON.parse(read(kb, "_kb/kb.json"))).toMatchObject({ kbSchemaVersion: 7, kbV7Steps: ["3d-assembly"] });
  });

  it("a second run does nothing; an interrupted run finishes on the next", () => {
    const kb = v6kb();
    expect(() => migrateKbV7(kb, { steps: [threeDAssemblyStep], _crashAfter: 3 })).toThrow(/cut short/);
    const r = migrateKbV7(kb, { steps: [threeDAssemblyStep] });
    expect(r.steps[0]).toMatchObject({ id: "3d-assembly", resumed: true });
    expect(r.left).toEqual([]);
    expect(decode3d(read(kb, `${PART}/views/3d/3d.jsonl`)).nodes["pc-pad-1"]).toEqual(features["pc-pad-1"]);
    expect(existsSync(join(kb, PART, "views/3d/features.json"))).toBe(false);
    const before = read(kb, `${PART}/views/3d/3d.jsonl`);
    expect(migrateKbV7(kb, { steps: [threeDAssemblyStep] }).already).toBe(true);
    expect(read(kb, `${PART}/views/3d/3d.jsonl`)).toBe(before);
  });

  it("a STEP whose body got a tree after night A is built output: to derived/, its tree keeps title, links and built name", () => {
    const kb = v6kb();
    // The enclosure's base, imported and then edited (Niulang D0049): its tree, the original in imported/, the built STEP beside the view.
    put(kb, `${ENC}/views/3d/features.json`, {
      "e-imported-1": { id: "e-imported-1", kind: "feature", feature: "imported", step: `${ENC}/views/3d/imported/base.imported.step`, body: "body-base", schemaVersion: 3, provenance: prov },
      "tree-body-base": { id: "tree-body-base", kind: "body-tree", schemaVersion: 3, body: "body-base", features: ["e-imported-1"], provenance: prov },
    });
    put(kb, `${ENC}/views/3d/imported/base.imported.step`, "ISO-10303-21;\n");
    put(kb, `${ENC}/views/3d/base.step.json`, { id: "body-base", kind: "mechanical-body", schemaVersion: 1, title: "Enclosure: base", about: [{ item: "enclosure" }] });
    put(kb, `${ENC}/views/3d/lid.step`, "ISO-10303-21;\n");
    put(kb, `${ENC}/views/3d/lid.step.json`, { id: "body-lid", kind: "mechanical-body", schemaVersion: 1 });
    migrateKbV7(kb, { steps: [threeDAssemblyStep] });
    expect(readdirSync(join(kb, ENC, "views/3d/derived")).sort()).toEqual(["base.step", "base.step.json"]);
    expect(readdirSync(join(kb, ENC, "views/3d/imported")).sort()).toEqual(["base.imported.step", "lid.step", "lid.step.json"]);
    const t = decode3d(read(kb, `${ENC}/views/3d/3d.jsonl`)).nodes["tree-body-base"]!;
    expect(t).toMatchObject({ bodyTitle: "Enclosure: base", bodyAbout: [{ item: "enclosure" }], built: "base.step" });
  });

  it("leaves a map file it can't read where it is, and its view unwritten", () => {
    const kb = v6kb();
    put(kb, `${PART}/views/3d/refs.json`, "{ not json");
    const m = migrateKbV7(kb, { steps: [threeDAssemblyStep] });
    expect(m.notes.join("\n")).toMatch(/refs\.json: not JSON/);
    expect(existsSync(join(kb, PART, "views/3d/3d.jsonl"))).toBe(false);
    expect(existsSync(join(kb, PART, "views/3d/features.json"))).toBe(true);
  });
});
