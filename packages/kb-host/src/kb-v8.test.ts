import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { fixCircuitInclude, migrateKbV8 } from "./kb-v8.ts";

const CELL = "projects/divider/divider";
const T = "2026-12-09_04-31-20";
const S = "2026-12-09_05-27-45";
const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const v1 = (sim: string, extra: Record<string, unknown> = {}) => JSON.stringify({ runSchemaVersion: 1, sim, at: "2026-12-09T04:31:20.000Z", by: "Ben", simulator: "ngspice-43", designHash: "d", circuitHash: "c", simHash: "s", analyses: ["transient to 5m s"], nodes: { "/IN": "/IN" }, standIns: [], ties: [], leftOut: [], warnings: [], files: ["deck.cir", "log.txt", "run.json", "out.raw"], uuid: "u1", analysis: { kind: "tran", stop: "5m" }, ...extra }, null, 2);

function oldKb(): string {
  const kb = mkdtempSync(join(tmpdir(), "kb-v8-"));
  put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 7, name: "T", kbV7Steps: ["gitattributes"] }));
  put(kb, `${CELL}/README.md`, "---\nid: divider\nkind: cell\nschemaVersion: 1\n---\n# divider\n");
  put(kb, `${CELL}/views/schematic/schematic.jsonl`, "{}\n");
  put(kb, `${CELL}/views/spice/tran.cir`, "transient to 5m s\n.include ../circuit.cir\n.tran 1u 5m\n.end\n");
  put(kb, `${CELL}/views/spice/sims.json`, JSON.stringify({ tran: { author: "agent", uuid: "x" } }));
  for (const f of ["deck.cir", "out.raw", "log.txt"]) put(kb, `${CELL}/views/spice/tran/runs/${T}/${f}`, `${f} of tran\n`);
  put(kb, `${CELL}/views/spice/tran/runs/${T}/run.json`, v1("tran"));
  put(kb, `${CELL}/views/spice/tran/runs/${T}/plot-view.json`, JSON.stringify({ note: "plot" }));
  for (const f of ["deck.cir", "out.raw", "log.txt"]) put(kb, `${CELL}/views/spice/scratch/runs/${S}/${f}`, `${f} of scratch\n`);
  put(kb, `${CELL}/views/spice/scratch/runs/${S}/run.json`, v1("scratch", { at: "2026-12-09T05:27:45.000Z", error: "no DC solution" }));
  // A run another sim made in the same second: its folder gets "-2".
  put(kb, `${CELL}/views/spice/wide/runs/${T}/run.json`, v1("wide"));
  put(kb, `${CELL}/views/spice/wide/runs/${T}/out.raw`, "ac raw\n");
  put(kb, `${CELL}/views/spice/ac.cir`, "ac\n.include \"../circuit.cir\"\n.ac dec 10 1 1Meg\n.end\n");
  // A library cell's model view (views/spice/model.json) stays; so does a project cell's.
  put(kb, "libraries/lib/opamp/views/spice/model.json", "{}");
  put(kb, "projects/divider/withmodel/views/spice/model.json", "{}");
  put(kb, "projects/divider/withmodel/views/spice/op.cir", "op\n.op\n.end\n");
  // Other files in a sim's folder beside its runs (review fix 3), and a link to one.
  put(kb, `${CELL}/views/spice/tran/plot-view.json`, JSON.stringify({ note: "the sim's own view" }));
  put(kb, `${CELL}/views/spice/tran/notes/a.md`, "# notes\n");
  put(kb, `${CELL}/README.md`, `---\nid: divider\nkind: cell\nschemaVersion: 1\n---\n# divider\nSee [notes](${CELL}/views/spice/tran/notes/a.md).\n`);
  // A chat transcript naming a run: left as it was said (review fix 10).
  put(kb, "chat/chats/c1.jsonl", `${JSON.stringify({ text: `ran ${CELL}/views/spice/tran/runs/${T}/out.raw` })}\n`);
  // Something naming a run's path: knowledge.
  put(kb, `${CELL}/views/schematic/knowledge/knowledge.jsonl`, `${JSON.stringify({ id: "f1", text: `see ${CELL}/views/spice/tran/runs/${T}/out.raw` })}\n`);
  return kb;
}

/** Every file under the knowledge base (but the migration's own records) with its text. */
function tree(kb: string, rel = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of readdirSync(join(kb, rel))) {
    const r = rel ? `${rel}/${n}` : n;
    if (r.startsWith("_kb/local")) continue;
    if (statSync(join(kb, r)).isDirectory()) Object.assign(out, tree(kb, r));
    else out[r] = r === "_kb/kb.json" ? "" : read(kb, r);
  }
  return out;
}

describe("kbSchemaVersion 8: the simulation view (Q0016)", () => {
  it("fixes the stale include only", () => {
    expect(fixCircuitInclude(".include ../circuit.cir\n.include \"../circuit.cir\"\n.include ../lib/x.cir\n")).toBe(".include ../schematic/derived/circuit.cir\n.include \"../schematic/derived/circuit.cir\"\n.include ../lib/x.cir\n");
  });

  it("moves views/spice to views/simulation, every run to the one shape, scratch apart", () => {
    const kb = oldKb();
    const m = migrateKbV8(kb, { now: "2026-12-10T01:00:00Z" });
    expect(m.already).toBe(false);
    const sim = `${CELL}/views/simulation`;
    const t = tree(kb);
    expect(Object.keys(t).filter((p) => p.includes("views/spice")).sort()).toEqual(["libraries/lib/opamp/views/spice/model.json", "projects/divider/withmodel/views/spice/model.json"]);
    expect(t["projects/divider/withmodel/views/simulation/op.cir"]).toBeDefined();
    expect(t[`${sim}/tran.cir`]).toContain(".include ../schematic/derived/circuit.cir");
    expect(t[`${sim}/sims.json`]).toBeDefined();
    for (const f of ["deck.cir", "out.raw", "log.txt", "plot-view.json", "run-v1.json"]) expect(t[`${sim}/runs/${T}/points/1/tran/${f}`]).toBeDefined();
    const rec = JSON.parse(t[`${sim}/runs/${T}/run.json`]!);
    expect(rec).toMatchObject({ runSchemaVersion: 2, state: "done", tests: ["tran"], points: 1, pointsDone: 1, migrated: "kb-v8", nodes: { "/IN": "/IN" }, cells: [{ role: "testbench", path: CELL }] });
    expect(JSON.parse(t[`${sim}/runs/${T}/results.jsonl`]!.trim())).toMatchObject({ point: 1, dir: "1", tests: { tran: { state: "done", analyses: ["transient to 5m s"] } } });
    // The same second, another sim: its own run.
    expect(t[`${sim}/runs/${T}-2/points/1/wide/out.raw`]).toBe("ac raw\n");
    expect(JSON.parse(t[`${sim}/runs/${T}-2/run.json`]!).tests).toEqual(["wide"]);
    // Scratch: flat, its own run.json (format 2), the old one kept.
    expect(t[`${sim}/scratch/${S}/out.raw`]).toBe("out.raw of scratch\n");
    expect(JSON.parse(t[`${sim}/scratch/${S}/run.json`]!)).toMatchObject({ kind: "scratch", state: "failed", error: "no DC solution" });
    expect(t[`${sim}/scratch/${S}/run-v1.json`]).toBeDefined();
    // The sim folder's other files moved with it, and the link to one follows (review fix 3).
    expect(t[`${sim}/tran/plot-view.json`]).toBeDefined();
    expect(t[`${sim}/tran/notes/a.md`]).toBe("# notes\n");
    expect(t[`${CELL}/README.md`]).toContain(`${sim}/tran/notes/a.md`);
    // Chats and run records keep their text (review fix 10).
    expect(t["chat/chats/c1.jsonl"]).toContain("views/spice/tran/runs/");
    expect(JSON.parse(t[`${sim}/runs/${T}/points/1/tran/run-v1.json`]!).sim).toBe("tran");
    // A path naming the run follows it.
    expect(t[`${CELL}/views/schematic/knowledge/knowledge.jsonl`]).toContain(`${sim}/runs/${T}/points/1/tran/out.raw`);
    expect(JSON.parse(read(kb, "_kb/kb.json"))).toMatchObject({ kbSchemaVersion: 8, kbV8Steps: ["simulation-view", "enriched-netlist"] });
    // A second start changes nothing.
    const again = migrateKbV8(kb);
    expect(again.already).toBe(true);
    expect(tree(kb)).toEqual(t);
  });

  it("a crash halfway and a second start end where one clean run does", () => {
    const clean = oldKb();
    migrateKbV8(clean, { now: "2026-12-10T01:00:00Z" });
    for (const after of [0, 3, 9, 17, 22]) {
      const kb = oldKb();
      expect(() => migrateKbV8(kb, { now: "2026-12-10T01:00:00Z", _crashAfter: after })).toThrow(/cut short/);
      const m = migrateKbV8(kb, { now: "2026-12-10T01:00:00Z" });
      expect(m.steps[0]?.resumed).toBe(true);
      expect(tree(kb)).toEqual(tree(clean));
    }
  });

  it("does nothing to a knowledge base without views/spice but record the step", () => {
    const kb = mkdtempSync(join(tmpdir(), "kb-v8-"));
    put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 7, name: "T" }));
    const m = migrateKbV8(kb);
    expect(m.moved).toEqual([]);
    expect(JSON.parse(read(kb, "_kb/kb.json"))).toMatchObject({ kbSchemaVersion: 8 });
  });
});
