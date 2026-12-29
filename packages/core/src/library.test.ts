import { describe, expect, it } from "vitest";
import { Engine, type Host } from "./engine.ts";
import { type Project, SCHEMA_VERSION } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { loadProject, saveProjectV24 } from "./storage.ts";
import { genericLibrary, genericModelFiles, genericVariant, onGrid } from "./generic-library.ts";
import {
  findParts, firstPart, GENERIC_LIBRARY, librariesOf, type Library, LibraryCell, LibraryFormatError, loadLibrary, normalizeStack, placeCell, saveLibrary, sameValue, cellPackages, cellDefaultPackage,
  LIBRARY_SCHEMA_VERSION, cellFolder, migrateLibraryFiles,
} from "./library.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };

function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-11-24T12:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}

function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
}

const generic = genericLibrary();

/** A small "real parts" library: a 330 Ω 0603 resistor with sourcing, as a JLC library would have. */
function jlcLibrary(): Library {
  const r = generic.cells["R"]!;
  const real = LibraryCell.parse({
    ...r,
    name: "0603WAF3300T5E",
    description: "330 Ω ±1% 0.1 W 0603 thick film resistor",
    symbol: { ...r.symbol, libId: "Zhinu_JLC:0603WAF3300T5E" },
    role: "family", implements: [{ library: "generic", cell: "R" }],
    parameters: { value: { default: "330", unit: "Ω", fixed: true, field: "Value" }, tolerance: { default: "1%", fixed: true }, package: { type: "choice", choices: ["0603"], default: "0603" } },
    views: { footprint: { byPackage: { "0603": cellPackages(r)["0603"]! } } },
    sourcing: { manufacturer: "UNI-ROYAL", mpn: "0603WAF3300T5E", lcsc: "C23138", jlc: "basic" },
  });
  return { name: "jlc", title: "JLC basic parts", description: "", cells: { [real.name]: real } };
}

describe("generic library (D0206 rule 4)", () => {
  it("has every kind the batch asks for, each a valid cell with pins on the grid and no MPN", () => {
    const kinds = new Set(Object.values(generic.cells).map((c) => c.kind));
    for (const k of ["resistor", "capacitor", "inductor", "diode", "led", "zener", "bjt-npn", "bjt-pnp", "mosfet-n", "mosfet-p", "opamp", "comparator", "crystal", "switch", "fuse", "connector", "power", "source", "battery"]) expect(kinds, k).toContain(k);
    for (const c of Object.values(generic.cells)) {
      expect(() => LibraryCell.parse(c), c.name).not.toThrow();
      expect(c.sourcing?.mpn, c.name).toBeUndefined();
      expect(c.provenance.verification.level).toBe("unverified");
      for (const p of c.symbol.pins) expect(onGrid(p.at), `${c.name} pin ${p.number}`).toBe(true);
      expect(new Set(c.symbol.pins.map((p) => p.number)).size, `${c.name}: pin numbers unique`).toBe(c.symbol.pins.length);
      // Power symbols, n-port blocks and sources (simulation only, D0511) have no footprint.
      // Nor has an off-board one: a motor hangs on its wires (Q0023, Q0150).
      expect(c.board === "off", c.name).toBe(c.name === "Motor");
      if (c.kind !== "power" && c.kind !== "nport" && c.kind !== "source" && c.board !== "off") {
        expect(cellDefaultPackage(c) && cellPackages(c)[cellDefaultPackage(c)!], `${c.name} default package`).toBeTruthy();
        for (const p of Object.values(cellPackages(c))) expect(p.footprint).toMatch(/^[\w.-]+:[\w.,-]+$/);
      }
    }
  });

  it("gives the subcircuit models as files for Sim.Library", () => {
    const files = genericModelFiles();
    expect(Object.keys(files).sort()).toEqual(["zhinu_comparator.lib", "zhinu_crystal.lib", "zhinu_opamp.lib"]);
    expect(files["zhinu_opamp.lib"]).toMatch(/^\.subckt zhinu_opamp inp inn vp vn out$/m);
  });
});

describe("library folders (format v2)", () => {
  it("saves and loads a library folder", () => {
    const lib = jlcLibrary();
    const files = saveLibrary(lib);
    // Library format v5 (Qixi Q0009): the library's README and a folder per cell, like a project.
    expect(Object.keys(files).sort()).toEqual(["0603WAF3300T5E/README.md", "0603WAF3300T5E/views/datasheet/datasheet.jsonl", "0603WAF3300T5E/views/layout/footprint.json", "0603WAF3300T5E/views/symbol/symbol.json", "README.md"].concat(lib.cells["0603WAF3300T5E"]!.model ? ["0603WAF3300T5E/views/models/kicad/entry.json"] : []).sort());
    expect(files["README.md"]).toMatch(/^---\nformat: zhinu-library\nschemaVersion: \d+\nid: library-jlc\nkind: library\nname: jlc\n/);
    expect(files["0603WAF3300T5E/README.md"]).toMatch(/^---\nid: jlc-0603waf3300t5e\nkind: cell\n/);
    const back = loadLibrary(files);
    expect(back.cells["0603WAF3300T5E"]).toEqual({ ...lib.cells["0603WAF3300T5E"], id: "jlc-0603waf3300t5e" });
    expect(saveLibrary(back)).toEqual(files);
  });

  it("a library pinned by version (a PDK's devices, a vendor download) keeps its owner, version and pin (v5, Qixi Q0009)", () => {
    const lib = { ...jlcLibrary(), owner: "hardware team", version: "2026.12", pin: { name: "gf180mcu_fd_pr", version: "9f992d5", hash: "9f992d5a9186d1f7820c58f039c484ad35b2edea" } };
    const files = saveLibrary(lib);
    expect(files["README.md"]).toMatch(/owner: hardware team\nversion: "2026.12"\npin:\n {2}name: gf180mcu_fd_pr/);
    expect(loadLibrary(files)).toMatchObject({ owner: "hardware team", version: "2026.12", pin: lib.pin });
    // A cell named like a library's own folder gets its own folder name.
    expect(cellFolder("models")).toBe("models_");
  });

  it("refuses a newer library format and a folder without library.json", () => {
    const files = saveLibrary(jlcLibrary());
    files["README.md"] = files["README.md"]!.replace(/schemaVersion: \d+/, "schemaVersion: 99");
    expect(() => loadLibrary(files)).toThrow(/v99/);
    expect(() => loadLibrary({})).toThrow(LibraryFormatError);
  });
});

describe("the model view (library format v7, Qixi Q0020)", () => {
  const withModel = (): Library => {
    const lib = jlcLibrary();
    const c = lib.cells["0603WAF3300T5E"]!;
    lib.cells[c.name] = { ...c, model: { fields: { "Sim.Device": "SUBCKT", "Sim.Pins": "1=a 2=b", "Sim.Name": "R330" }, subckt: ".subckt R330 a b\nR1 a b 330\n.ends\n" } };
    return lib;
  };

  it("writes the cell's KiCad fields as its kicad entry and reads them back", () => {
    const files = saveLibrary(withModel());
    expect(files["0603WAF3300T5E/views/models/kicad/kicad.lib"]).toContain(".subckt R330");
    expect(JSON.parse(files["0603WAF3300T5E/views/models/kicad/entry.json"]!)).toMatchObject({ entry: "kicad", form: "kicad", pins: { 1: "a", 2: "b" }, ports: ["a", "b"], default: true });
    expect(Object.keys(files).some((f) => f.includes("views/spice"))).toBe(false);
    const back = loadLibrary(files).cells["0603WAF3300T5E"]!;
    expect(back.model).toEqual(withModel().cells["0603WAF3300T5E"]!.model);
    expect(back.models?.map((e) => e["entry"])).toEqual(["kicad"]);
    // Saved again: the same files (round trip).
    expect(saveLibrary(loadLibrary(files))).toEqual(files);
  });

  it("never writes an entry whose id or file would leave the cell's folder", () => {
    const lib = withModel();
    const c = lib.cells["0603WAF3300T5E"]!;
    lib.cells[c.name] = { ...c, models: [{ entry: "../../x", file: "a.lib", text: "bad" }, { entry: "ok", file: "../b.lib", text: "bad" }, { entry: "fine", file: "fine.lib", text: "* ok\n", kind: "sim-model" }] };
    const files = saveLibrary(lib);
    expect(Object.keys(files).filter((f) => f.includes("..") || f.includes("/ok/"))).toEqual([]);
    expect(files["0603WAF3300T5E/views/models/fine/fine.lib"]).toBe("* ok\n");
  });

    it("reads a v5 folder's views/spice/model.json (one version) and migrates it to views/models/kicad/", () => {
    const v7 = saveLibrary(withModel());
    const v5: Record<string, string> = {};
    for (const [p, t] of Object.entries(v7)) if (!p.includes("/views/models/")) v5[p] = t;
    v5["README.md"] = v7["README.md"]!.replace(/schemaVersion: \d+/, "schemaVersion: 5");
    v5["0603WAF3300T5E/views/spice/model.json"] = JSON.stringify(withModel().cells["0603WAF3300T5E"]!.model);
    expect(loadLibrary(v5).cells["0603WAF3300T5E"]!.model?.fields["Sim.Name"]).toBe("R330");
    const m = migrateLibraryFiles(v5);
    expect(m).toMatchObject({ from: 5, to: LIBRARY_SCHEMA_VERSION });
    expect(m.files["0603WAF3300T5E/views/spice/model.json"]).toBeUndefined();
    expect(JSON.parse(m.files["0603WAF3300T5E/views/models/kicad/entry.json"]!).fields["Sim.Name"]).toBe("R330");
    // Twice: the same.
    expect(migrateLibraryFiles(m.files).files).toEqual(m.files);
  });
});

describe("lookup through the stack", () => {
  const libs = { [GENERIC_LIBRARY]: generic, jlc: jlcLibrary() };

  it("reads values the way schematics write them", () => {
    expect(sameValue("330", "330R")).toBe(true);
    expect(sameValue("4k7", "4.7k")).toBe(true);
    expect(sameValue("100n", "100nF")).toBe(true);
    expect(sameValue("330", "3k3")).toBe(false);
  });

  it("finds a generic resistor for R 330 0603 when the design has only the generic library", () => {
    const hits = findParts(libs, librariesOf({}).stack, { kind: "resistor", parameters: { value: "330", package: "0603" } });
    expect(hits.map((h) => `${h.library}:${h.cell}`)).toEqual(["generic:R"]);
    expect(hits[0]).toMatchObject({ generic: true, fallback: false, package: "0603", footprint: "Resistor_SMD:R_0603_1608Metric", pinCount: 2 });
  });

  it("never offers a part of another kind (the MUN5330DW1 case, D0206 rule 9)", () => {
    const hits = findParts(libs, [{ library: "jlc", policy: "prefer" }], { kind: "resistor", text: "330" });
    expect(hits.every((h) => h.kind === "resistor")).toBe(true);
    expect(findParts(libs, [{ library: "jlc", policy: "prefer" }], { kind: "led", parameters: { value: "330" } })).toEqual([]);
  });

  it("walks the stack in order: the JLC part first, the generic one as the flagged fallback", () => {
    const stack = [{ library: "jlc", policy: "prefer" as const }, { library: GENERIC_LIBRARY, policy: "fallback" as const }];
    const hits = findParts(libs, stack, { kind: "resistor", parameters: { value: "330", package: "0603" } });
    expect(hits.map((h) => [h.library, h.cell, h.fallback, h.generic])).toEqual([["jlc", "0603WAF3300T5E", false, false], ["generic", "R", true, true]]);
    expect(hits[0]).toMatchObject({ mpn: "0603WAF3300T5E", lcsc: "C23138" });
    // A value the JLC library doesn't have falls back to generic.
    expect(firstPart(libs, stack, { kind: "resistor", parameters: { value: "4k7" } })).toMatchObject({ library: "generic", cell: "R", fallback: true });
  });

  it("leaves out never libraries for agents, lists them for people when asked", () => {
    const stack = [{ library: "jlc", policy: "never" as const }];
    expect(findParts(libs, stack, { kind: "resistor", parameters: { value: "330" } }).map((h) => h.library)).toEqual(["generic"]);
    expect(findParts(libs, stack, { kind: "resistor", parameters: { value: "330" }, includeNever: true }).find((h) => h.library === "jlc")).toMatchObject({ allowed: false });
  });

  it("matches pins: a 4-pin connector, an op-amp by pin names", () => {
    expect(findParts(libs, [], { kind: "connector", pins: 4 }).map((h) => h.cell)).toEqual(["Conn_1x"]);
    expect(findParts(libs, [], { pins: ["+", "-", "V+"] }).map((h) => h.cell).sort()).toEqual(["Comparator", "OpAmp"]);
    expect(findParts(libs, [], { kind: "resistor", pins: 3 })).toEqual([]);
  });

  it("always keeps the generic library in the stack", () => {
    expect(normalizeStack([])).toEqual([{ library: "generic", policy: "prefer" }]);
    expect(normalizeStack([{ library: "jlc", policy: "prefer" }, { library: "jlc", policy: "never" }])).toEqual([{ library: "jlc", policy: "prefer" }, { library: "generic", policy: "fallback" }]);
  });
});

describe("placing a cell", () => {
  it("fills value, footprint and model fields from the cell", () => {
    const r = placeCell(generic, generic.cells["R"]!, { parameters: { value: "330" }, package: "0603" });
    expect(r.fields).toMatchObject({ Value: "330", Footprint: "Resistor_SMD:R_0603_1608Metric" });
    expect(r.binding).toEqual({ library: "generic", cell: "R", package: "0603", parameters: { value: "330", tolerance: "1%", power: "0.1W" }, revision: 1 });
    const d = placeCell(generic, generic.cells["LED"]!, { parameters: { value: "green" } });
    expect(d.fields).toMatchObject({ Value: "green", Footprint: "LED_SMD:LED_0603_1608Metric", "Sim.Device": "D", "Sim.Pins": "1=K 2=A" });
  });

  it("renumbers pins for a package with a pin map (op-amp in SOT-23-5)", () => {
    const p = placeCell(generic, generic.cells["OpAmp"]!, { package: "SOT-23-5" });
    expect(p.symbol.libId).toBe("Zhinu_Generic:OpAmp_SOT-23-5");
    expect(Object.fromEntries(p.symbol.pins.map((x) => [x.name, x.number]))).toEqual({ "+": "3", "-": "4", "": "1", "V+": "5", "V-": "2" });
    expect(p.fields["Sim.Pins"]).toBe("3=inp 4=inn 5=vp 2=vn 1=out");
  });

  it("builds a connector of the asked pin count", () => {
    const p = placeCell(generic, generic.cells["Conn_1x"]!, { pins: 4, package: "JST-PH" }, genericVariant);
    expect(p.symbol.pins).toHaveLength(4);
    expect(p.symbol.libId).toBe("Zhinu_Generic:Conn_1x04");
    expect(p.fields["Footprint"]).toBe("Connector_JST:JST_PH_B4B-PH-K_1x04_P2.00mm_Vertical");
  });

  it("refuses values a real part doesn't have and unknown parameters", () => {
    const jlc = jlcLibrary();
    expect(() => placeCell(jlc, jlc.cells["0603WAF3300T5E"]!, { parameters: { value: "4k7" } })).toThrow(/330/);
    expect(() => placeCell(generic, generic.cells["R"]!, { parameters: { colour: "red" } })).toThrow(/no parameter colour/);
    expect(() => placeCell(generic, generic.cells["R"]!, { package: "SOT-23" })).toThrow(/no package SOT-23/);
  });
});

describe("the design's stack and bindings (format v20)", () => {
  const placeR = (e: Engine, actor: Actor = ben) => {
    const r = placeCell(generic, generic.cells["R"]!, { parameters: { value: "330" } });
    return e.dispatch(actor, { type: "libraries.place", args: { sheet: "root.kicad_sch", libSymbol: r.symbol, at: { x: 50, y: 50 }, fields: r.fields, binding: r.binding } }, { why: "no library had a 330 Ω resistor" }).created[0]!;
  };

  it("places a cell and records its binding with who and why", () => {
    const e = new Engine(project(), host());
    const uuid = placeR(e, agent);
    const s = e.state.sheets["root.kicad_sch"]!.symbols[0]!;
    expect(s).toMatchObject({ uuid, libId: "Zhinu_Generic:R", fields: { Reference: "R1", Value: "330", Footprint: "Resistor_SMD:R_0603_1608Metric" } });
    expect(e.state.libraries!.bindings[uuid]).toMatchObject({ library: "generic", cell: "R", package: "0603", by: "qwen3-coder-30b via ollama (local) (chat-1)", why: "no library had a 330 Ω resistor" });
    expect(e.state.libraries!.stack).toEqual([{ library: "generic", policy: "prefer" }]);
  });

  it("binding to a real part keeps the generic one as `from`; deleting the part drops its binding; undo works", () => {
    const e = new Engine(project(), host());
    const uuid = placeR(e);
    e.dispatch(ben, { type: "libraries.bind", args: { uuid, binding: { library: "jlc", cell: "0603WAF3300T5E", package: "0603", parameters: {} } } });
    expect(e.state.libraries!.bindings[uuid]).toMatchObject({ library: "jlc", cell: "0603WAF3300T5E", from: { library: "generic", cell: "R", package: "0603" }, by: "Ben" });
    e.dispatch(ben, { type: "object.delete", args: { uuid } });
    expect(e.state.libraries!.bindings[uuid]).toBeUndefined();
    e.undo(ben);
    expect(e.state.libraries!.bindings[uuid]).toMatchObject({ library: "jlc" });
    expect(() => e.dispatch(ben, { type: "libraries.bind", args: { uuid: "nope", binding: { library: "generic", cell: "R", parameters: {} } } })).toThrow();
  });

  it("sets the stack (generic kept last) and saves it with the design", () => {
    const e = new Engine(project(), host());
    e.dispatch(ben, { type: "libraries.setStack", args: { stack: [{ library: "jlc", policy: "prefer" }] } });
    expect(e.state.libraries!.stack).toEqual([{ library: "jlc", policy: "prefer" }, { library: "generic", policy: "fallback" }]);
    const uuid = placeR(e);
    const files = saveProjectV24(e.state);
    expect(JSON.parse(files["libraries.json"]!)).toMatchObject({ stack: [{ library: "jlc" }, { library: "generic" }], bindings: { [uuid]: { cell: "R" } } });
    expect(loadProject(files).project.libraries).toEqual(e.state.libraries);
  });

  it("writes no libraries.json for the default (generic only, nothing bound)", () => {
    expect(saveProjectV24(project())["libraries.json"]).toBeUndefined();
  });

  it("migrates a v19 design: generic library only, no bindings", () => {
    const files = saveProjectV24(project());
    files["project.json"] = JSON.stringify({ ...JSON.parse(files["project.json"]!), schemaVersion: 19 });
    const { project: p } = loadProject(files);
    expect(p.schemaVersion).toBe(SCHEMA_VERSION);
    expect(p.libraries).toBeUndefined();
    expect(librariesOf(p)).toEqual({ stack: [{ library: "generic", policy: "prefer" }], bindings: {} });
  });
});

describe("generic parts simulate (D0208)", () => {
  it("every generic part with a model gets a SPICE element", async () => {
    const { buildSpice } = await import("./spice.ts");
    const e = new Engine(project(), host());
    let x = 25.4;
    for (const c of Object.values(generic.cells)) {
      const p = placeCell(generic, c, {}, genericVariant);
      e.dispatch(ben, { type: "libraries.place", args: { sheet: "root.kicad_sch", libSymbol: p.symbol, at: { x, y: 50.8 }, fields: p.fields, binding: p.binding } });
      x += 25.4;
    }
    const files = genericModelFiles();
    const n = buildSpice(e.state, { readLibrary: (f) => files[f.replace("${ZHINU_GENERIC}/", "")] });
    const refOf = (cell: string) => e.state.sheets["root.kicad_sch"]!.symbols.find((s) => s.libId === `Zhinu_Generic:${cell}`)!.fields["Reference"]!;
    const simulated = ["R", "C", "L", "D", "D_Zener", "LED", "Q_NPN", "Q_PNP", "Q_NMOS", "Q_PMOS", "OpAmp", "Comparator", "Crystal"];
    const missing = n.missing.map((m) => m.ref);
    for (const c of simulated) expect(missing, `${c}: ${JSON.stringify(n.missing.find((m) => m.ref === refOf(c)))}`).not.toContain(refOf(c));
  });
});
