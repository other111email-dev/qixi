/**
 * Batch 32 group M review fixes (D0510, Q0020): the safety checks read ngspice's logical lines (continuations joined,
 * comments stripped) everywhere SPICE text reaches a run; a config's chosen entry beats a stale field and isn't called
 * a fallback; digital node names that ngspice's command line would read are left out of eprvcd.
 */
import { describe, expect, it } from "vitest";
import type { NetlistResult } from "./connectivity.ts";
import { Engine, type Host } from "./engine.ts";
import type { LibPin, LibSymbol, Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { docHash, SimModelDoc, type SimModelEntry, unsafeSpice } from "./sim-models.ts";
import { buildRunDeck, simFileRisks } from "./sim-files.ts";
import { buildSpice, LIBRARY_MODEL_FIELD } from "./spice.ts";
import { eprvcdCommand, spiceLogicalLines, xspiceRisk } from "./xspice.ts";

const ben: Actor = { kind: "human", id: "Ben" };
function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-12-11T09:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}
function project(notes: string[] = []): Project {
  return {
    schemaVersion: 26, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, paper: { x: 297, y: 210 },
      notes: notes.map((text) => ({ kind: "text" as const, at: { x: 10, y: 10 }, text, style: { size: 1.27, angle: 0, h: "left", v: "center", hidden: false, bold: false, italic: false } as never })) } },
  } as unknown as Project;
}
const pin = (number: string, name: string): LibPin => ({ number, name, type: "passive", at: { x: -7.62, y: Number(number) * 2.54 }, angle: 0, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const sym = (libId: string, ref: string, value: string, fields: Record<string, string> = {}): LibSymbol => ({
  libId, fields: { Reference: ref, Value: value, ...fields }, power: "none", unitCount: 1, pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false, pins: [pin("1", "a"), pin("2", "k")], graphics: [],
});
/** A usable entry of cell `cell` (default unless said), its checks passed for this text. */
function entry(cell: string, id: string, text: string, opts: { def?: boolean; language?: "spice" | "xspice" } = {}): SimModelEntry {
  const doc = SimModelDoc.parse({
    id: `model:${cell}:${id}`, kind: "sim-model", title: "ZQ1", simModelSchemaVersion: 2, entry: id, cell, part: { mpn: "ZQ1", aliases: [] }, form: "subckt", file: `${id}.lib`, name: "ZQ1", ports: ["a", "k"], pins: { 1: "a", 2: "k" },
    datasheet: { source: "test" }, method: "test", checks: [], ...(opts.language ? { language: opts.language } : {}),
  });
  const e = { doc, text, path: `libraries/parts/ZQ1/views/models/${id}/entry.json`, file: `libraries/parts/ZQ1/views/models/${id}/${id}.lib`, cellDir: "libraries/parts/ZQ1" };
  return { ...e, doc: { ...doc, default: opts.def ?? true, validation: { at: "", by: "", simulator: "", modelHash: docHash(e), pass: true, checks: [] } } };
}
function design(lib: LibSymbol, notes: string[] = []): { p: Project; n: NetlistResult } {
  const e = new Engine(project(notes), host());
  e.dispatch(ben, { type: "symbol.place", args: { sheet: "root.kicad_sch", libSymbol: lib, at: { x: 50, y: 50.8 }, reference: "U1" } });
  const n = {
    nets: [{ name: "A", power: false, nodes: [{ ref: "U1", pin: "1", pinName: "", pinType: "passive" }, { ref: "U1", pin: "1", pinName: "", pinType: "passive" }] }, { name: "GND", power: true, nodes: [{ ref: "U1", pin: "2", pinName: "", pinType: "passive" }, { ref: "U1", pin: "2", pinName: "", pinType: "passive" }] }],
    itemNets: new Map(), busNets: new Map(), warnings: [], ercPins: [], ercLabels: [], ercNoConnects: [], danglingSheetPins: [],
  } as unknown as NetlistResult;
  return { p: e.state, n };
}
const R = "R1 a k 1k";

describe("finding 1: checks read logical lines, as ngspice does", () => {
  const PROCESS = '.model p\n+ d_process(process_file="sh")';
  const FILESRC = '.model f filesource\n+ (file="/etc/passwd")';
  it("spiceLogicalLines joins + lines, drops * lines and ; comments", () => {
    expect(spiceLogicalLines("t\n* c\n.model p ; x\n* between\n+ d_process\n\n+(a=1)").map((l) => l.text)).toEqual(["t", ".model p d_process (a=1)"]);
    expect(spiceLogicalLines("a\n\nb\n+ c")).toEqual([{ text: "a", line: 0 }, { text: "b c", line: 2 }]);
  });
  it("xspiceRisk and unsafeSpice see a .model split over + lines, in any case", () => {
    expect(xspiceRisk(PROCESS)).toMatch(/outside program/);
    expect(xspiceRisk(FILESRC)).toMatch(/plain file name/);
    expect(xspiceRisk(".MODEL P\n* a comment between\n+ D_PROCESS(PROCESS_FILE=\"sh\")")).toMatch(/outside program/);
    expect(unsafeSpice(`.subckt x a\n${PROCESS}\n.ends`)).toMatch(/outside program/);
    expect(unsafeSpice(`.subckt x a\n${FILESRC}\n.ends`)).toMatch(/plain file name/);
    // A plain file name next to a closing bracket is still a plain name.
    expect(xspiceRisk(".model s d_state\n+ (state_file=counter.in)")).toBeUndefined();
  });
  it("simFileRisks reports a split .model on the line it starts", () => {
    const r = simFileRisks(`t\nR1 a 0 1k\n${FILESRC}\n.end`);
    expect(r).toEqual([expect.objectContaining({ line: 2, text: ".model f filesource", why: expect.stringMatching(/plain file name/) })]);
  });
  it("the netlist checks every entry's deck, whatever its language says", () => {
    const bad = entry("parts-zq1", "agent", `.subckt ZQ1 a k\n${R}\n${PROCESS}\n.ends`, { language: "spice" });
    const { p, n } = design(sym("Test:ZQ1", "U", "ZQ1"));
    const s = buildSpice(p, { libraryModels: [bad], noTies: true }, n);
    expect(s.missing.map((m) => m.why).join()).toMatch(/can't run: .*outside program/);
    expect(s.text).not.toMatch(/d_process/);
  });
  it("a sheet directive with a refused code model is left out, with a warning", () => {
    const ok = entry("parts-zq1", "agent", `.subckt ZQ1 a k\n${R}\n.ends`);
    const { p, n } = design(sym("Test:ZQ1", "U", "ZQ1"), [`.param rr=1k\n${FILESRC}`]);
    const s = buildSpice(p, { libraryModels: [ok], noTies: true }, n);
    expect(s.text).toMatch(/\.param rr=1k/);
    expect(s.text).not.toMatch(/filesource|passwd/);
    expect(s.warnings.join()).toMatch(/directive on the sheet was left out: .*plain file name/);
  });
  it("a Sim.Library file read for a part is checked too", () => {
    const lib = sym("Test:EV", "U", "EV", { "Sim.Device": "SUBCKT", "Sim.Library": "evil.lib", "Sim.Name": "EV", "Sim.Pins": "1=a 2=k" });
    const { p, n } = design(lib);
    const s = buildSpice(p, { noTies: true, readLibrary: () => `.subckt EV a k\n${R}\n${PROCESS}\n.ends` }, n);
    expect(s.missing.map((m) => m.why).join()).toMatch(/model library evil\.lib can't run: .*outside program/);
    expect(s.text).not.toMatch(/evil\.lib/);
    // The same library without the code model runs.
    const ok = buildSpice(p, { noTies: true, readLibrary: () => `.subckt EV a k\n${R}\n.ends` }, n);
    expect(ok.missing).toEqual([]);
  });
});

describe("findings 3 and 7: a config's chosen entry", () => {
  const def = entry("parts-zq1", "agent", `.subckt ZQ1 a k\n${R}\n.ends`);
  const other = entry("parts-zq1", "fitted", `.subckt ZQ1 a k\nR1 a k 2k\n.ends`, { def: false });
  it("wins over a stale Zhinu.Sim.Model field that no longer resolves (3)", () => {
    const { p, n } = design(sym("Test:ZQ1", "U", "ZQ1", { [LIBRARY_MODEL_FIELD]: "model:gone:agent" }));
    const s = buildSpice(p, { libraryModels: [def, other], entries: { U1: "model:parts-zq1:fitted" }, noTies: true }, n);
    expect(s.missing).toEqual([]);
    const u = s.partModels.find((m) => m.ref === "U1")!;
    expect(u).toMatchObject({ source: "entry", entry: "fitted", via: "config" });
    // A deliberate choice isn't a fallback (7).
    expect(u.fallback).toBeUndefined();
    // Without a choice, the stale field is still reported.
    expect(buildSpice(p, { libraryModels: [def, other], noTies: true }, n).missing.map((m) => m.why).join()).toMatch(/model:gone:agent isn't in the model library/);
  });
  it("an entry picked in the field is via field, not a fallback", () => {
    const { p, n } = design(sym("Test:ZQ1", "U", "ZQ1", { [LIBRARY_MODEL_FIELD]: "model:parts-zq1:fitted" }));
    const u = buildSpice(p, { libraryModels: [def, other], noTies: true }, n).partModels.find((m) => m.ref === "U1")!;
    expect(u).toMatchObject({ entry: "fitted", via: "field" });
    expect(u.fallback).toBeUndefined();
  });
});

describe("finding 6: digital node names on ngspice's command line", () => {
  it("nodes ngspice's commands would read are left out of eprvcd, with a warning", () => {
    expect(eprvcdCommand(["q0", "a;quit", "b$x", "c`d`", "u1/q.1#2:3+4-5"], "digital.vcd")).toBe("eprvcd q0 u1/q.1#2:3+4-5 > digital.vcd");
    const rd = buildRunDeck("t\n.include circuit.cir\n.tran 1u 5m\n.end", "* c\nR1 a 0 1k\n", { digital: ["q0", "a;shell rm"] });
    expect(rd.deck).toMatch(/eprvcd q0 > digital\.vcd/);
    expect(rd.deck).not.toMatch(/shell rm/);
    expect(rd.warnings.join()).toMatch(/a;shell rm/);
    // Only unsafe nodes: no eprvcd at all.
    expect(buildRunDeck("t\n.include circuit.cir\n.tran 1u 5m\n.end", "* c\n", { digital: ["x;y"] }).deck).not.toMatch(/eprvcd/);
  });
});
