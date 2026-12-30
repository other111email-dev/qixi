/**
 * The person's own slicer (Qixi Q0094): with a stand-in for Cura (a small program and profiles written here, so no Cura
 * is needed), and one real slice where a Cura with a printer is on this computer.
 */
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readStl, SEGMENT, sliceSegments } from "@niulang/core";
import { FILE_FOR_YOU_RE } from "@zhinu/core";
import { jobs } from "@zhinu/server/jobs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { makeHandlers } from "./handlers.ts";
import { niulangAccess } from "./session-addon.ts";
import { onPart, slicerHandlers, standing, timeWords } from "./slicer.ts";
import { SLICER_TOOLS } from "./slicer-tools.ts";
import { type Bed, CuraProfiles, idOfFile, readIni, readMaterial } from "./slicer/cura-profiles.ts";
import { findCura, isCuraName, readyCura } from "./slicer/find.ts";
import { evaluate, pyText, type PyValue } from "./slicer/python-expr.ts";
import { engineArgs, fillHead, readLayers, readPaths, readSaid } from "./slicer/slice.ts";

const FIXTURE = fileURLToPath(new URL("../../../fixtures/niulang/ecc83-kb", import.meta.url));
const ENV = ["QIXI_CURA", "QIXI_CURA_SETTINGS", "ZHINU_CONFIG_DIR", "ZHINU_CACHE_DIR"] as const;
const before = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const restore = () => { for (const k of ENV) if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; };

const top = mkdtempSync(join(tmpdir(), "qixi-slicer-"));
afterAll(() => { restore(); rmSync(top, { recursive: true, force: true }); });
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const cfg = (o: Record<string, Record<string, string>>) => Object.entries(o).map(([s, v]) => `[${s}]\n${Object.entries(v).map(([k, x]) => `${k} = ${x}`).join("\n")}\n`).join("\n");

/** A stand-in: takes CuraEngine's arguments, keeps them, writes a small G-code and says what CuraEngine says. */
const ENGINE = `#!${process.execPath}
const fs = require("node:fs"), a = process.argv.slice(2);
if (a[0] === "help") { console.error("Cura_SteamEngine version 9.9.9"); process.exit(0); }
const out = a[a.indexOf("-o") + 1], files = a.filter((_, i) => a[i - 1] === "-l"), stls = files.map((f) => fs.readFileSync(f).toString("base64"));
fs.writeFileSync(process.env.STAND_IN_SEEN, JSON.stringify({ args: a, stl: stls[0], stls, cwd: process.cwd(), kb: process.env.ZHINU_KB ?? null }));
const mode = process.env.STAND_IN ?? "";
if (mode === "hang") setInterval(() => {}, 1000);
else if (mode === "fail") { console.error("[t] [error] the model is upside down"); process.exit(3); }
else {
  if (mode === "otherhead") fs.writeFileSync(out, ";MATERIAL:6666\\n;LAYER:0\\nG0 X40 Y40 Z0.3\\nG1 X41 Y41 E2\\n");
  else if (mode === "head") fs.writeFileSync(out, ";FLAVOR:Marlin\\n;TIME:6666\\n;Filament used: 0m\\n;Layer height: 0.3\\n;MINX:2.14748e+06\\n;MINY:2.14748e+06\\n;MINZ:2.14748e+06\\n;MAXX:-2.14748e+06\\n;MAXY:-2.14748e+06\\n;MAXZ:-2.14748e+06\\n;TARGET_MACHINE.NAME:My Little\\n\\n;Generated with Cura_SteamEngine 9.9.9\\n;LAYER_COUNT:1\\n;LAYER:0\\nG0 X40 Y40 Z0.3\\n;MESH:0.stl\\nG1 X41 Y41 E2\\n;MESH:NONMESH\\n;TIME_ELAPSED:3725\\n");
  else if (mode === "beside") fs.writeFileSync(out, ";LAYER:0\\nG0 X50 Y50 Z0.4\\nG1 X50 Y100.5 E2\\n");
  else fs.writeFileSync(out, ";LAYER_COUNT:3\\n;LAYER:-1\\nG1 X1 Y1 Z0.2 E1\\n;LAYER:0\\nG0 X0 Y0 Z0.4\\nG1 X1 Y1 E2\\n;LAYER:1\\nG0 X0 Y0 Z0.6\\nG1 X1 Y1 E3\\nG1 E1 X5 Y5\\n" + "G0 Z50\\n");
  console.error("[t] [warning] JSON setting 'a' has no [default_]value!\\n[t] [warning] a thin wall was left out\\n[t] [info] Print time (s): 3725\\n[t] [info] Filament (mm^3): 10000");
}
`;

function standIn(dir: string) {
  const app = join(dir, "app"), res = join(app, "share/cura/resources"), own = join(dir, "own");
  put(join(app, "CuraEngine"), ENGINE);
  chmodSync(join(app, "CuraEngine"), 0o755);
  const s = (type: string, more: object) => ({ type, label: "x", ...more });
  put(join(res, "definitions/fdmprinter.def.json"), JSON.stringify({ name: "base", version: 2, settings: { machine: { type: "category", children: {
    machine_width: s("float", { default_value: 100, settable_per_extruder: false }), machine_depth: s("float", { default_value: 100, settable_per_extruder: false }), machine_height: s("float", { default_value: 100, settable_per_extruder: false }),
    machine_shape: s("enum", { default_value: "rectangular", settable_per_extruder: false }),
    machine_start_gcode: s("str", { default_value: "M109 S{material_print_temperature_layer_0} ;hot\nM140 ;{x}".replace(" ;{x}", " S{material_bed_temperature}"), settable_per_extruder: false }), machine_end_gcode: s("str", { default_value: "M84", settable_per_extruder: false }),
    material_bed_temp_prepend: s("bool", { default_value: true, settable_per_extruder: false }), material_print_temp_prepend: s("bool", { default_value: true, settable_per_extruder: false }),
    layer_height: s("float", { default_value: 0.1, settable_per_extruder: false }), adhesion_type: s("enum", { default_value: "brim", resolve: "'none' if layer_height > 0.15 else 'skirt'", settable_per_extruder: false }),
    default_material_print_temperature: s("float", { default_value: 210 }), material_print_temperature: s("float", { value: "default_material_print_temperature", default_value: 210, children: { material_print_temperature_layer_0: s("float", { value: "material_print_temperature + 5" }) } }),
    default_material_bed_temperature: s("float", { default_value: 60, settable_per_extruder: false }), material_bed_temperature: s("float", { value: "max(extruderValues('default_material_bed_temperature'))", settable_per_extruder: false }),
    material_diameter: s("float", { default_value: 2.85 }), infill_sparse_density: s("float", { default_value: 20, label: "Infill Density", unit: "%" }), infill_line_distance: s("float", { value: "0 if infill_sparse_density == 0 else line_width * 100 / infill_sparse_density" }),
    line_width: s("float", { value: "machine_nozzle_size" }), machine_nozzle_size: s("float", { default_value: 0.5 }), support_enable: s("bool", { default_value: false }), raft_speed: s("float", { value: "infill_sparse_density + 1", limit_to_extruder: "0 if layer_height > 0.2 else -1" }), speed_travel: s("float", { default_value: 120 }), layer_seen: s("float", { value: "layer_height * 2" }),
  } } } }));
  put(join(res, "definitions/little.def.json"), JSON.stringify({ name: "Little", version: 2, inherits: "fdmprinter", metadata: { has_machine_quality: true, has_variants: true, exclude_materials: ["generic_no"] }, overrides: { machine_height: { default_value: 80 } } }));
  put(join(res, "extruders/little_extruder.def.json"), JSON.stringify({ name: "E", version: 2, metadata: { position: "0" }, settings: { machine_settings: { type: "category", children: { extruder_nr: s("extruder", { default_value: "0" }), machine_extruder_start_code: s("str", { default_value: "" }), machine_extruder_end_code: s("str", { default_value: "" }) } } } }));
  const inst = (type: string, name: string, meta: Record<string, string>, values: Record<string, string>) => cfg({ general: { version: "4", name, definition: "little" }, metadata: { type, ...meta }, values });
  put(join(res, "variants/little_0.4.inst.cfg"), inst("variant", "0.4 mm", { hardware_type: "nozzle" }, { machine_nozzle_size: "0.4" }));
  for (const [id, name, h] of [["fine", "Fine", "0.1"], ["fast", "Fast", "0.3"]] as const) {
    put(join(res, `quality/little/g_${id}.inst.cfg`), inst("quality", name, { quality_type: id, global_quality: "True" }, { layer_height: h }));
    put(join(res, `quality/little/pla_${id}.inst.cfg`), inst("quality", `pla ${id}`, { quality_type: id, material: "generic_pla", variant: "0.4 mm" }, { material_print_temperature: "=default_material_print_temperature + 10", infill_sparse_density: id === "fine" ? "25" : "15" }));
  }
  put(join(res, "quality/little/petg_fast.inst.cfg"), inst("quality", "petg fast", { quality_type: "fast", material: "generic_petg", variant: "0.4 mm" }, {}));
  put(join(res, "intent/little/quick.inst.cfg"), inst("intent", "Quick", { quality_type: "fast", material: "generic_pla", variant: "0.4 mm", intent_category: "quick" }, { infill_sparse_density: "10" }));
  const mat = (name: string, temp: number, density: string) => `<?xml version="1.0"?>\n<!-- made up --><fdmmaterial xmlns="u" xmlns:cura="c"><metadata><name><brand>Generic</brand><material>${name}</material><color>Generic</color></name><GUID>guid-${name}</GUID></metadata><properties>${density}<diameter>1.75</diameter></properties><settings><setting key="print temperature">${temp}</setting><setting key="heated bed temperature">60</setting><cura:setting key="support_enable">no</cura:setting><machine><machine_identifier manufacturer="x" product="little"/><setting key="heated bed temperature">55</setting></machine></settings></fdmmaterial>`;
  put(join(res, "materials/generic_pla.xml.fdm_material"), mat("PLA", 200, "<density>1.25</density>"));
  put(join(res, "materials/generic_petg.xml.fdm_material"), mat("PETG", 240, ""));
  put(join(res, "materials/generic_no.xml.fdm_material"), mat("No", 1, ""));
  const printer = (name: string, extruders: number) => {
    const file = encodeURIComponent(name).replace(/%20/g, "+");
    const list = (l: string[]) => Object.fromEntries(l.map((v, i) => [String(i), v]));
    put(join(own, `machine_instances/${file}.global.cfg`), cfg({ general: { version: "6", name, id: name }, metadata: { type: "machine" }, containers: list([`${name}_user`, "empty_quality_changes", "empty_intent", "g_fast", "empty_material", "empty_variant", `${name}_settings`, "little"]) }));
    put(join(own, `user/${file}_user.inst.cfg`), inst("user", `${name}_user`, {}, {}));
    put(join(own, `definition_changes/${file}_settings.inst.cfg`), inst("definition_changes", `${name}_settings`, {}, {}));
    for (let i = 0; i < extruders; i++) {
      put(join(own, `extruders/${file}_e${i}.extruder.cfg`), cfg({ general: { version: "6", name: "E", id: `${name}_e${i}` }, metadata: { type: "extruder_train", position: String(i), machine: name, enabled: "True" }, containers: list([`${name}_eu`, "empty_quality_changes", "quick", "pla_fast", "generic_pla_little_0.4", "little_0.4", `${name}_es`, "little_extruder"]) }));
    }
    put(join(own, `user/${file}_eu.inst.cfg`), inst("user", `${name}_eu`, {}, {}));
    put(join(own, `definition_changes/${file}_es.inst.cfg`), inst("definition_changes", `${name}_es`, {}, {}));
  };
  printer("My Little", 1);
  put(join(own, "cura.cfg"), cfg({ general: { version: "7" }, cura: { active_machine: "My Little" } }));
  return { app, res, own, printer };
}

/** A box from its size, as an exact body's triangles would come. */
const box = (a: number, b: number, c: number) => ({
  position: [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].flatMap((z) => [x * a, y * b, z * c]))),
  index: [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]].flatMap(([i, j, k, l]) => [i!, j!, k!, i!, k!, l!]),
}) as never;

describe("Python's expressions, as Cura's profiles use them", () => {
  const V: Record<string, PyValue> = { a: 3, b: 0.5, on: true, kind: "raft", list: [1, 4, 2] };
  const names = { value: (n: string) => { if (Object.hasOwn(V, n)) return V[n]!; throw new Error(`no ${n}`); }, functions: { twice: (x: PyValue) => Number(x) * 2 } as never };
  it.each<[string, PyValue]>([
    ["a * 2 if on else 0", 6], ["1 + 2 * 3 ** 2", 19], ["-2 ** 2", -4], ["7 // 2 + 7 % 4", 6], ["-7 % 4", 1], ["round(2.5) + round(3.5)", 6], ["round(0.125 * 3, 2)", 0.38],
    ["max(list) + min(2, a)", 6], ["'raft' if kind == 'raft' and not a > 5 else 'no'", "raft"], ["kind in ('raft', 'brim')", true], ["kind not in ['skirt']", true], ["0 < b < 1", true],
    ["any(x > 3 for x in list)", true], ["sum([x * 2 for x in list if x != 4])", 6], ["sum(map(twice, list))", 14], ["list[-1]", 2], ["math.ceil(a / 2) + int('4')", 6], ["on == 1", true], ["False or a", 3], ["len([[0, 1], [2, 3]])", 2], ["(a)", 3], ["1e-3 * 1000", 1],
  ])("%s", (e, v) => expect(evaluate(e, names)).toEqual(v));
  it("refuses what it doesn't know, by name, and gives no value", () => {
    expect(() => evaluate("open('x')", names)).toThrow("open()");
    expect(() => evaluate("constructor()", names)).toThrow("constructor()");
    expect(() => evaluate("toString", names)).toThrow("no toString");
    expect(() => evaluate("a.b(1)", names)).toThrow("a.b()");
    expect(() => evaluate("lambda x: x", names)).toThrow("isn't understood");
    expect(() => evaluate("a / 0", names)).toThrow("division by zero");
    expect(() => evaluate("kind * 2", names)).toThrow("a number was expected");
  });
  it("writes values as Python does", () => expect([true, 0.5, [[1, 2]], ["a"]].map(pyText)).toEqual(["True", "0.5", "[[1, 2]]", "['a']"]));
});

describe("Cura's files", () => {
  it("reads values that go on over lines, and names as Cura writes them", () => {
    expect(readIni("[values]\na = =x == 1\ngcode = G28\n\tG1 X0\nb=2\n")).toEqual({ values: { a: "=x == 1", gcode: "G28\nG1 X0", b: "2" } });
    expect(idOfFile("/x/ELEGOO+NEPTUNE+3+Pro_user.inst.cfg")).toBe("ELEGOO NEPTUNE 3 Pro_user");
    expect(idOfFile("elegoo_extruder_0+%232.extruder.cfg")).toBe("elegoo_extruder_0 #2");
  });
  const { res, own, printer } = standIn(join(top, "profiles"));
  const profiles = () => new CuraProfiles(res, own), prefs = readFileSync(join(own, "cura.cfg"), "utf8");
  it("lists the printer, its nozzle, what is chosen and what may be", () => {
    expect(profiles().printers(prefs)).toEqual([{ name: "My Little", definition: "little", nozzle: "0.4 mm", extruders: 1, now: { material: "Generic PLA", quality: "Fast", intent: "Quick" }, materials: [{ name: "Generic PETG", qualities: ["Fast"] }, { name: "Generic PLA", qualities: ["Fast", "Fine"] }], active: true, bed: { x: 100, y: 100, z: 80, round: false, middle: false } }]);
  });
  it("the bed as the person set it up", () => {
    const f = join(own, "definition_changes/My+Little_settings.inst.cfg"), was = readFileSync(f, "utf8");
    writeFileSync(f, `${was}machine_width = 235\nmachine_shape = elliptic\n`);
    try { expect(profiles().printers(prefs)[0]!.bed).toEqual({ x: 235, y: 100, z: 80, round: true, middle: false }); } finally { writeFileSync(f, was); }
  });
  it("gives every setting its value from the first place that has it", () => {
    const r = profiles().resolve({}, prefs);
    expect(r).toMatchObject({ printer: "My Little", material: "Generic PLA", quality: "Fast", intent: "Quick", density: 1.25, diameter: 1.75, bed: { x: 100, y: 100, z: 80, round: false, middle: false } });
    // The printer's quality, `resolve`, the machine's own bed temperature in the material.
    expect(r.global).toMatchObject({ layer_height: "0.3", adhesion_type: "none", material_bed_temperature: "55" });
    // The intent over the quality; the nozzle; an expression over both; the printer's layer height seen from the extruder.
    expect(r.extruder).toMatchObject({ infill_sparse_density: "10", machine_nozzle_size: "0.4", infill_line_distance: "4", material_print_temperature: "210", material_diameter: "1.75", support_enable: "False", layer_seen: "0.6", material_guid: "guid-PLA" });
    // A raft is printed by the extruder, so its value counts for the whole print; without that, the printer's own.
    expect(r.global["raft_speed"]).toBe("11");
    expect(profiles().resolve({ quality: "fine" }, prefs).global["raft_speed"]).toBe("21");
    // The start code heats both itself, so the engine isn't told to.
    expect(r.global).toMatchObject({ machine_start_gcode: "M109 S215 ;hot\nM140 S55", material_print_temp_prepend: "False", material_bed_temp_prepend: "False" });
  });
  it("takes another quality or material by its name, without the intent that went with the old one", () => {
    const fine = profiles().resolve({ quality: "fine" }, prefs);
    expect([fine.quality, fine.intent, fine.global["layer_height"], fine.extruder["infill_sparse_density"], fine.global["adhesion_type"]]).toEqual(["Fine", undefined, "0.1", "25", "skirt"]);
    const petg = profiles().resolve({ material: "PETG" }, prefs);
    expect([petg.material, petg.extruder["material_print_temperature"], petg.extruder["infill_sparse_density"], petg.density]).toEqual(["Generic PETG", "240", "20", undefined]);
  });
  it("a material of the person's own that is chosen now is in the list with its quality, and takes its type's profiles", () => {
    const e = join(own, "extruders/My+Little_e0.extruder.cfg"), was = readFileSync(e, "utf8"), g = join(own, "machine_instances/My+Little.global.cfg"), wasG = readFileSync(g, "utf8"), mine = join(own, "materials/mine_%231.xml.fdm_material");
    const xml = (type: string) => `<fdmmaterial><metadata><name><brand>Mine</brand><material>${type}</material><color>Red</color></name><GUID>guid-mine</GUID></metadata><properties><diameter>1.75</diameter></properties><settings><setting key="print temperature">190</setting></settings></fdmmaterial>`;
    try {
      put(mine, xml("PLA"));
      writeFileSync(e, was.replace("generic_pla_little_0.4", "mine_#1"));
      const p = profiles().printers(prefs)[0]!;
      expect(p.now.material).toBe("Mine Red PLA");
      expect(p.materials).toContainEqual({ name: "Mine Red PLA", qualities: ["Fast", "Fine"] });
      expect(profiles().resolve({}, prefs)).toMatchObject({ material: "Mine Red PLA", quality: "Fast", intent: "Quick" });
      expect(profiles().resolve({ material: "Mine Red PLA", quality: "Fine" }, prefs)).toMatchObject({ quality: "Fine", extruder: { material_print_temperature: "200", infill_sparse_density: "25" } });
      // A type the slicer has no profile for: what is chosen now can still be sliced, as Cura does with "Not supported".
      put(mine, xml("Wax"));
      writeFileSync(e, was.replace("generic_pla_little_0.4", "mine_#1").replace("pla_fast", "empty_quality").replace("= quick", "= empty_intent"));
      writeFileSync(g, wasG.replace("g_fast", "empty_quality"));
      expect(profiles().printers(prefs)[0]).toMatchObject({ now: { material: "Mine Red Wax", quality: "Not supported" }, materials: expect.arrayContaining([{ name: "Mine Red Wax", qualities: ["Not supported"] }]) });
      expect(profiles().resolve({}, prefs)).toMatchObject({ material: "Mine Red Wax", quality: "Not supported", other: false, extruder: { material_print_temperature: "190" } });
    } finally { writeFileSync(e, was); writeFileSync(g, wasG); rmSync(mine, { force: true }); }
  });
  it("two materials with one name: both to be chosen, told apart by their files", () => {
    const mine = join(own, "materials/copy.xml.fdm_material");
    try {
      put(mine, readFileSync(join(res, "materials/generic_pla.xml.fdm_material"), "utf8").replace(">200<", ">195<"));
      const p = profiles().printers(prefs)[0]!;
      expect([p.now.material, p.materials.map((m) => m.name).sort()]).toEqual(["Generic PLA (generic_pla)", ["Generic PETG", "Generic PLA (copy)", "Generic PLA (generic_pla)"]]);
      expect(profiles().resolve({ material: "Generic PLA (copy)" }, prefs).extruder["material_print_temperature"]).toBe("205");
      expect(profiles().resolve({ material: "Generic PLA (generic_pla)" }, prefs)).toMatchObject({ other: false, material: "Generic PLA (generic_pla)" });
      expect(() => profiles().resolve({ material: "Generic PLA" }, prefs)).toThrow('could be more than one material. Cura has: Generic PLA');
    } finally { rmSync(mine, { force: true }); }
  });
  it("the printer last used is known by its id, also after a new name", () => {
    printer("Second", 1);
    const g = join(own, "machine_instances/My+Little.global.cfg"), was = readFileSync(g, "utf8");
    try {
      writeFileSync(g, was.replace("name = My Little", "name = Kitchen"));
      expect(profiles().printers(prefs).map((p) => [p.name, p.active])).toEqual([["Kitchen", true], ["Second", false]]);
      expect(profiles().resolve({}, prefs).printer).toBe("Kitchen");
    } finally { writeFileSync(g, was); rmSync(join(own, "machine_instances/Second.global.cfg")); rmSync(join(own, "extruders/Second_e0.extruder.cfg")); }
  });
  it("a material whose file is gone isn't taken for another with a like name", () => {
    const e = join(own, "extruders/My+Little_e0.extruder.cfg"), was = readFileSync(e, "utf8");
    try {
      writeFileSync(e, was.replace("generic_pla_little_0.4", "generic_pla_silk"));
      expect(profiles().printers(prefs)[0]!.now.material).toBeUndefined();
      expect(() => profiles().resolve({}, prefs)).toThrow('Which material? The one chosen in Cura for My Little ("generic_pla_silk") isn\'t there any more.');
    } finally { writeFileSync(e, was); }
  });
  it("a printer without qualities of its own takes Cura's general ones", () => {
    const d = join(res, "definitions/plain.def.json"), q = ["draft", "normal"].map((id) => join(res, `quality/${id}.inst.cfg`)), e = join(own, "extruders/My+Little_e0.extruder.cfg"), was = readFileSync(e, "utf8"), g = join(own, "machine_instances/My+Little.global.cfg"), wasG = readFileSync(g, "utf8");
    try {
      put(d, JSON.stringify({ name: "Plain", version: 2, inherits: "fdmprinter", metadata: {}, overrides: {} }));
      q.forEach((f, i) => put(f, cfg({ general: { version: "4", name: ["Draft", "Normal"][i]!, definition: "fdmprinter" }, metadata: { type: "quality", quality_type: ["draft", "normal"][i]!, global_quality: "True" }, values: { layer_height: ["0.2", "0.1"][i]! } })));
      writeFileSync(e, was.replace("pla_fast", "draft").replace("= quick", "= empty_intent").replace("generic_pla_little_0.4", "generic_pla"));
      writeFileSync(g, wasG.replace("g_fast", "draft").replace("= little", "= plain"));
      const p = profiles().printers(prefs)[0]!;
      expect(p.now).toEqual({ material: "Generic PLA", quality: "Draft" });
      expect(p.materials).toContainEqual({ name: "Generic PLA", qualities: ["Draft", "Normal"] });
      expect(profiles().resolve({}, prefs)).toMatchObject({ quality: "Draft", global: { layer_height: "0.2" } });
      expect(profiles().resolve({ quality: "normal" }, prefs)).toMatchObject({ quality: "Normal", global: { layer_height: "0.1" } });
    } finally { writeFileSync(e, was); writeFileSync(g, wasG); for (const f of [d, ...q]) rmSync(f, { force: true }); }
  });
  it("asks when a name isn't there or could be several, and what a material has no profile for", () => {
    expect(() => profiles().resolve({ material: "nylon" }, prefs)).toThrow('No material called "nylon". Cura has: Generic PETG; Generic PLA.');
    expect(() => profiles().resolve({ material: "generic" }, prefs)).toThrow("could be more than one");
    expect(() => profiles().resolve({ material: "petg", quality: "fine" }, prefs)).toThrow('No quality called "fine". Cura has: Fast.');
  });
  it("what the person set themself comes first, also before a `resolve`", () => {
    const f = join(own, "user/My+Little_user.inst.cfg"), was = readFileSync(f, "utf8");
    writeFileSync(f, `${was}adhesion_type = raft\n`);
    try { expect(profiles().resolve({}, prefs).global["adhesion_type"]).toBe("raft"); } finally { writeFileSync(f, was); }
  });
  it("says what the person changed themself, also when it goes along to another material, and names a profile of their own", () => {
    expect(profiles().resolve({}, prefs)).toMatchObject({ changed: [], other: false });
    const f = join(own, "user/My+Little_eu.inst.cfg"), was = readFileSync(f, "utf8"), g = join(own, "machine_instances/My+Little.global.cfg"), wasG = readFileSync(g, "utf8"), q = join(own, "quality_changes/strong.inst.cfg");
    writeFileSync(f, `${was}infill_sparse_density = 100\n`);
    try {
      expect(profiles().resolve({}, prefs)).toMatchObject({ changed: ["Infill Density 100 %"], other: false });
      expect(profiles().resolve({ material: "petg" }, prefs)).toMatchObject({ changed: ["Infill Density 100 %"], other: true });
      put(q, cfg({ general: { version: "4", name: "Strong", definition: "little" }, metadata: { type: "quality_changes", quality_type: "fast" }, values: { adhesion_type: "raft" } }));
      writeFileSync(g, wasG.replace("empty_quality_changes", "strong"));
      const r = profiles().resolve({}, prefs);
      expect([r.quality, r.profile, r.global["adhesion_type"]]).toEqual(["Fast", "Strong", "raft"]);
      expect(profiles().printers(prefs)[0]!.now).toMatchObject({ quality: "Fast", profile: "Strong" });
    } finally { writeFileSync(f, was); writeFileSync(g, wasG); rmSync(q, { force: true }); }
  });
  it("an expression it can't work out stops the slice and names the setting", () => {
    const f = join(own, "user/My+Little_eu.inst.cfg"), was = readFileSync(f, "utf8");
    writeFileSync(f, `${was}speed_travel = =secret(1)\n`);
    try { expect(() => profiles().resolve({}, prefs)).toThrow(/one setting couldn't be worked out.*speed_travel \(the function secret\(\)/); } finally { writeFileSync(f, was); }
  });
  it("several printers and none named as last used: asks; two extruders: says it can't yet", () => {
    printer("Twin", 2);
    expect(() => profiles().resolve({}, undefined)).toThrow("Which printer? Cura has: My Little; Twin.");
    expect(() => profiles().resolve({ printer: "twin" }, prefs)).toThrow("2 extruders in use");
    rmSync(join(own, "machine_instances/Twin.global.cfg"));
  });
  it("only the second extruder in use: says it can't yet, rather than slicing for the first", () => {
    printer("Twin", 2);
    const f = join(own, "extruders/Twin_e0.extruder.cfg"), was = readFileSync(f, "utf8");
    try {
      expect(was).toContain("enabled = True");
      writeFileSync(f, was.replace("enabled = True", "enabled = False"));
      expect(() => profiles().resolve({ printer: "twin" }, prefs)).toThrow("prints with extruder 2 in Cura");
    } finally { rmSync(join(own, "machine_instances/Twin.global.cfg")); for (const i of [0, 1]) rmSync(join(own, `extruders/Twin_e${i}.extruder.cfg`)); }
  });
  it("reads a material's text, entities and yes / no", () => {
    const m = readMaterial("x.xml.fdm_material", `<fdmmaterial><metadata><name><brand>A &amp; B</brand><material>PLA</material><color>Red</color></name></metadata><properties/><settings><cura:setting key="k">yes</cura:setting></settings></fdmmaterial>`);
    expect(m).toMatchObject({ name: "A & B Red PLA", common: { k: "True" }, machines: [] });
    expect(m.density).toBeUndefined();
  });
});

describe("the engine", () => {
  it("is given each setting as an argument of its own, whatever is in it", () => {
    const a = engineArgs({ global: { machine_start_gcode: "G28; rm -rf $(x)\nM1", layer_height: "0.2" }, extruder: { speed: "5" } }, "/r", ["/t/m.stl", "/t/n.stl"], "/t/o.gcode");
    expect(a[a.indexOf("-s") + 1]).toBe("machine_start_gcode=G28; rm -rf $(x)\nM1");
    expect(a.slice(-9)).toEqual(["-e0", "-l", "/t/m.stl", "-s", "center_object=False", "-s", "extruder_nr=0", "-l", "/t/n.stl", "-s", "center_object=False", "-s", "extruder_nr=0"].slice(-9));
    expect(a.slice(a.indexOf("-o"), a.indexOf("-o") + 3)).toEqual(["-o", "/t/o.gcode", "-e0"]);
  });
  it("gives no time when it said none", () => expect(readSaid("[t] [info] Starting slice...")).toBeUndefined());
  it("layers: a raft's apart, and the top is where something was laid, not the lift after", async () => {
    const f = join(top, "l.gcode");
    writeFileSync(f, ";LAYER:-1\nG1 X1 Y1 Z0.2 E1\n;LAYER:0\nG0 X0 Y0 Z0.4\nG1 X1 Y1 E2\nG1 Z20 F300\n");
    expect(await readLayers(f)).toEqual({ layers: 1, raft: 1, top: 0.4, laid: { lo: [0, 0, 0], hi: [1, 1, 0.4], length: 2, off: false } });
  });
  const bed = { x: 100, y: 80, z: 50, round: false, middle: false };
  it.each<[string, Bed, string, boolean]>([
    ["inside a bed with its zero in the corner", bed, "G0 X0 Y80 Z1\nG1 X100 E1", false], ["past its right edge", bed, "G0 X0 Y80 Z1\nG1 X100.1 E1", true], ["left of its zero", bed, "G0 X-0.1 Y8 Z1\nG1 X10 E1", true],
    ["past its back", bed, "G0 X1 Y80.1 Z1\nG1 X10 E1", true], ["higher than it goes", bed, "G0 X1 Y8 Z50.2\nG1 X10 E1", true], ["a move beside it that lays nothing", bed, "G0 X200 Y200 Z1\nG0 X1 Y1\nG1 X10 E1", false],
    ["the zero in its middle", { ...bed, middle: true }, "G0 X-50 Y-40 Z1\nG1 X50 E1", false], ["the zero in its middle, too far", { ...bed, middle: true }, "G0 X0 Y0 Z1\nG1 X60 E1", true],
    ["a corner a round bed doesn't have", { ...bed, y: 100, round: true, middle: true }, "G0 X0 Y0 Z1\nG1 X40 Y40 E1", true], ["on a round bed", { ...bed, y: 100, round: true, middle: true }, "G0 X0 Y0 Z1\nG1 X35 Y35 E1", false],
    ["the end code after the last layer's time", bed, "G0 X1 Y1 Z1\nG1 X10 E1\n;TIME_ELAPSED:9.5\nG1 X500 E9", false],
  ])("what is laid against the bed: %s", async (_, b, moves, off) => {
    const f = join(top, "bed.gcode");
    writeFileSync(f, `;LAYER:0\n${moves}\n`);
    expect((await readLayers(f, b)).laid!.off).toBe(off);
  });
  it("the top of the file gets the real time, filament and size, and each body its name, as Cura writes them", async () => {
    const f = join(top, "h.gcode"), to = join(top, "h2.gcode"), v = { seconds: 8587, metres: 19.322767, laid: { lo: [82.864, 85.721, 0.3], hi: [152.131, 149.276, 75.125] } as never, names: { "/t/0.stl": "Case: base\n;x", "/t/1.stl": "Case: lid" } };
    const rest = "M140 S70\n;LAYER:0\n;MESH:/t/0.stl\nG1 X1 E1\n;TIME:6666\n;MESH:NONMESH\n;MESH:/t/1.stl\n";
    writeFileSync(f, `;FLAVOR:Marlin\n;TIME:6666\n;Filament used: 0m\n;Layer height: 0.3\n;MINX:2.14748e+06\n;MINY:2.14748e+06\n;MINZ:2.14748e+06\n;MAXX:-2.14748e+06\n;MAXY:-2.14748e+06\n;MAXZ:-2.14748e+06\n;TARGET_MACHINE.NAME:N\n\n;Generated with Cura_SteamEngine 5.8.1\n${rest}`);
    expect(await fillHead(f, to, v)).toBe(true);
    expect(readFileSync(to, "utf8")).toBe(`;FLAVOR:Marlin\n;TIME:8587\n;Filament used: 19.3228m\n;Layer height: 0.3\n;MINX:82.864\n;MINY:85.721\n;MINZ:0.3\n;MAXX:152.131\n;MAXY:149.276\n;MAXZ:75.125\n;TARGET_MACHINE.NAME:N\n;Generated with Cura_SteamEngine 5.8.1\n${rest.replace("/t/0.stl", "Case: base ;x").replace("/t/1.stl", "Case: lid")}`);
    writeFileSync(f, `;TIME:6666\n;MATERIAL:6666\n${rest}`); // another kind of head: not passed off as filled in
    expect(await fillHead(f, to, v)).toBe(false);
  });
});

describe("the layers, for the 3D window", () => {
  const set = { global: { line_width: "0.4", layer_height: "0.2", layer_height_0: "0.3", machine_nozzle_size: "0.4" }, extruder: { wall_line_width_0: "0.35", infill_line_width: "0.5", raft_base_line_width: "0.8", raft_surface_layers: "1", raft_surface_line_width: "0.45" } };
  const bed: Bed = { x: 100, y: 200, z: 300, round: false, middle: false };
  const read = (g: string, most?: number) => { const f = join(top, "g.gcode"); writeFileSync(f, g); return readPaths(f, set, 100, most); };
  const RAFT = "M82\nG1 X5 Y5 Z1 E9\nG92 E0\n;LAYER:-2\nG0 X0 Y0 Z0.3\n;TYPE:SUPPORT\nG1 X10 E1\n;LAYER:-1\nG0 X0 Y0 Z0.5\nG1 X10 E2\n;LAYER:0\nG0 X0 Y0 Z1.0\n;TYPE:WALL-OUTER\nG1 F1500 X10 E3\nG1 Y10 E4\nG1 E3.5\nG0 X0 Y0\nG1 E4\nG1 Y5 E5\n;TYPE:FILL\nG1 X2 E6\n;LAYER:1\nG0 X1 Y1 Z1.2\nG1 X2 E7\nG1 X9 Y9\n;TYPE:ODD\nG0 Z50\n";
  it("only what lays plastic down, by layer and kind, as wide as set", async () => {
    const p = (await read(RAFT))!;
    expect(p.raft).toBe(2);
    expect(p.bottom).toBeCloseTo(0.7, 9); // the first layer is 0.3 high on a gap of 0.2 over the raft
    expect(p.layers.map(({ until: _, ...l }) => l)).toEqual([
      { z: 0.3, height: 0.3, runs: [5, 0.8, 2] }, { z: 0.5, height: 0.2, runs: [5, 0.45, 2] },
      { z: 1, height: 0.3, runs: [0, 0.35, 3, 0, 0.35, 2, 3, 0.5, 2] }, { z: 1.2, height: 0.2, runs: [3, 0.5, 2] },
    ]);
    const { data, ends } = sliceSegments({ ...p, at: [100, 0, -0.7], bed });
    expect(ends).toEqual([1, 2, 6, 7]);
    const round = (i: number) => [...data.slice(8 * i, 8 * i + 8)].map((v) => +v.toFixed(3));
    expect(round(2)).toEqual([100, 0, 110, 0, 0.15, 0.3, 0.35, 0]);
    expect(round(5)).toEqual([100, 5, 102, 5, 0.15, 0.3, 0.5, 3]);
  });
  it("E said for each move (M83) reads the same", async () => {
    const p = (await read("M83\n;LAYER:0\nG0 X0 Y0 Z0.3\n;TYPE:SKIN\nG1 X4 E1\nG1 X8 E0.5\nG1 X9 E-2\nG1 X20 Y20\n"))!;
    expect(p.layers).toMatchObject([{ z: 0.3, height: 0.3, runs: [2, 0.4, 3] }]);
  });
  it("when each line is laid: by length and speed, travel too, stretched to the slicer's own times", async () => {
    // 10 mm at 10 mm/s, 10 mm of travel at 20, 5 mm at 10: 2 s by the numbers, which the slicer says take 4.
    const g = "M83\n;LAYER:0\nG0 F600 X0 Y0 Z0.3\nG1 X10 E1\nG0 F1200 X10 Y10\nG1 F600 X15 E1\n;TIME_ELAPSED:4\n;LAYER:1\nG0 F600 X15 Y10 Z0.6\nG1 X5 E1\n;TIME_ELAPSED:9.5\nG0 X0 Y200\n";
    const at = (p: NonNullable<Awaited<ReturnType<typeof read>>>) => [...sliceSegments({ ...p, at: [0, 0, 0], bed }).times].map((v) => +v.toFixed(2));
    const p = (await read(g))!;
    expect(p.layers.map((l) => l.until)).toEqual([4, 9.5]);
    expect(at(p)).toEqual([0.01, 0.51, 0.75, 1, 0.03, 1]); // the first hundredths: down to the layer
    // Without its times the layers share the whole print's 100 s by their moves.
    const q = (await read(g.replace(/;TIME.*\n/g, "")))!;
    expect(q.layers[1]!.until).toBeCloseTo(100, 1);
    expect(q.layers[0]!.until).toBeGreaterThan(0); expect(q.layers[0]!.until).toBeLessThan(100);
  });
  it("too many lines, or nothing it knows: none", async () => {
    expect(await read(RAFT, 5)).toBeUndefined();
    expect(await read("G1 X1 Y1 E1\n")).toBeUndefined();
  });
  it("a bed bigger than 16 bits of 0.01 mm: coarser steps, still in place", async () => {
    const p = (await read(";LAYER:0\nG0 X-400 Y0 Z0.3\nG1 X400 E1\n"))!;
    const { data } = sliceSegments({ ...p, at: [0, 0, 0], bed });
    expect(data[0]).toBeCloseTo(-400, 1); expect(data[2]).toBeCloseTo(400, 1);
  });
  it("stands where the part does, for either kind of printer", () => {
    const l = { layers: [], raft: 0, unit: 0.01, points: "", times: "", bottom: 0.7 }, box = { lo: [2, 4, 6], hi: [12, 24, 46] } as never;
    expect(onPart(l, box, bed)).toEqual({ layers: [], raft: 0, unit: 0.01, points: "", times: "", bed, at: [-43, -86, 5.3] });
    expect(onPart(l, box, { ...bed, middle: true }).at).toEqual([7, 14, 5.3]);
  });
});

describe("slicing a part, with a stand-in for Cura", () => {
  const dir = join(top, "slice"), seen = join(dir, "seen.json");
  let s: ReturnType<typeof standIn>;
  const agent = { is: false }, shape = { is: "m" };
  /** A box, and with `lid` another body on it, 5 mm along from the box's corner. */
  const ctx = (up?: [number, number, number], size: [number, number, number] = [10, 20, 40], lid = false) => slicerHandlers({ mesh: async () => ({ title: "Box", parts: [{ name: "Box: base", mesh: box(...size) }, ...(lid ? [{ name: "Box: lid", mesh: box(10, 20, 3), transform: { translate: [5, 0, size[2]] as [number, number, number], rotate: [0, 0, 0, 1] as [number, number, number, number] } }] : [])], ...(up ? { up } : {}) }), mark: async () => shape.is, isAgent: () => agent.is, keep: async (item, name, from) => { const to = join(dir, "kept", item, name); mkdirSync(dirname(to), { recursive: true }); cpSync(from, to); return `${item}/${name}`; } });
  const saw = () => JSON.parse(readFileSync(seen, "utf8")) as { args: string[]; stl: string; stls: string[]; cwd: string; kb: string | null };
  beforeAll(() => { s = standIn(dir); });
  const use = (path: string | undefined = s.app) => {
    if (path === undefined) delete process.env["QIXI_CURA"]; else process.env["QIXI_CURA"] = path;
    process.env["QIXI_CURA_SETTINGS"] = s.own; process.env["ZHINU_CONFIG_DIR"] = join(dir, "config"); process.env["ZHINU_CACHE_DIR"] = join(dir, "cache"); process.env["STAND_IN_SEEN"] = seen; delete process.env["STAND_IN"];
  };
  afterEach(() => { agent.is = false; delete process.env["STAND_IN"]; restore(); });

  it("lists the slicer's printers", async () => {
    use();
    const v = await ctx()["slicer.get"]({});
    expect(v).toMatchObject({ program: "Cura 9.9.9", path: s.app, printers: [{ name: "My Little" }] });
    expect(v.text).toContain("My Little (last used), nozzle 0.4 mm: now Generic PLA, Fast, Quick. Materials and their qualities: Generic PETG (Fast); Generic PLA (Fast, Fine).");
  });
  it("gives the slicer's time, weight and layers, and what it was sliced with", async () => {
    use();
    const { result: r, text } = await ctx()["slicer.slice"]({ item: "box", by: "Ben" });
    expect(r).toMatchObject({ program: "Cura 9.9.9", printer: "My Little", material: "Generic PLA", quality: "Fast", seconds: 3725, filament: 10000, grams: 12.5, layers: 2, raft: 1, top: 0.6, size: [10, 20, 40], warnings: ["a thin wall was left out"], used: { layerHeight: 0.3, infill: 10, supports: false, bed: "none", nozzleTemperature: 210, bedTemperature: 55 } });
    expect(r!.metres).toBeCloseTo(10000 / (Math.PI * 0.875 ** 2) / 1000, 6);
    expect(text).toContain("Box: 1 h 2 min and 12.5 g of Generic PLA (4.16 m), as Cura 9.9.9 estimates it, 2 layers of 0.3 mm on a raft of 1.");
    const a = saw();
    expect(a.args).toContain("layer_height=0.3");
    expect(a.kb).toBeNull();
    expect(existsSync(a.cwd)).toBe(false); // its folder went with it
  });
  it("tells the person what they changed in Cura, and that it was kept for another material", async () => {
    use();
    const f = join(s.own, "user/My+Little_eu.inst.cfg"), was = readFileSync(f, "utf8");
    writeFileSync(f, `${was}infill_sparse_density = 100\n`);
    try {
      const a = await ctx()["slicer.slice"]({ item: "box", by: "Ben" });
      expect(a.text).toContain("\nChanged by you in Cura: Infill Density 100 %.\n");
      expect(a.result!.changed).toEqual(["Infill Density 100 %"]);
      expect((await ctx()["slicer.slice"]({ item: "box", material: "PETG", by: "Ben" })).text).toContain("Infill Density 100 %. Cura has another material or quality chosen now, and these were kept");
    } finally { writeFileSync(f, was); }
  });
  it("stands the part the way it is made, or the way asked", async () => {
    use();
    const h = ctx([1, 0, 0]);
    expect((await h["slicer.slice"]({ item: "box", by: "Ben" })).result!.size.map((x) => +x.toFixed(6))).toEqual([40, 20, 10]);
    const span = (k: number) => { const v = readStl(new Uint8Array(Buffer.from(saw().stl, "base64"))).flat().map((p) => p[k]!); return +(Math.max(...v) - Math.min(...v)).toFixed(4); };
    expect([span(0), span(1), span(2)]).toEqual([40, 20, 10]);
    expect((await h["slicer.slice"]({ item: "box", up: [0, 0, -1], by: "Ben" })).result!.size).toEqual([10, 20, 40]);
  });
  const span = (points: number[][]) => [0, 1, 2].map((k) => [Math.min(...points.map((p) => p[k]!)), Math.max(...points.map((p) => p[k]!))].map((v) => +v.toFixed(3) + 0));
  it("hands the engine each body by itself, all moved together from the bed's middle and down on it", async () => {
    use();
    const stls = () => saw().stls.map((s) => span(readStl(new Uint8Array(Buffer.from(s, "base64"))).flat()));
    await ctx(undefined, [10, 20, 40], true)["slicer.slice"]({ item: "box", by: "Ben" });
    expect(stls()).toEqual([[[-7.5, 2.5], [-10, 10], [0, 40]], [[-2.5, 7.5], [-10, 10], [40, 43]]]);
    expect(saw().args.filter((a) => a.startsWith("center_object"))).toEqual(["center_object=False", "center_object=False"]);
    await ctx([1, 0, 0], [10, 20, 40], true)["slicer.slice"]({ item: "box", by: "Ben" });
    expect(stls()).toEqual([[[-18.5, 21.5], [-10, 10], [0, 10]], [[-21.5, -18.5], [-10, 10], [5, 15]]]); // on its side, still together
  });
  it("plastic beside the bed: refused, in words", async () => {
    use();
    process.env["STAND_IN"] = "beside";
    await expect(ctx()["slicer.slice"]({ item: "box", by: "Ben" })).rejects.toThrow("Printed this way, Box goes outside what My Little can reach: it lays plastic from X 50 to 50, Y 50 to 100.5, up to Z 0.4 mm, and the bed is X 0 to 100, Y 0 to 100, up to Z 80 mm.");
  });
  it("turning keeps the shape's handedness, so it is never mirrored", () => {
    for (const up of [[1, 0, 0], [0, -1, 0], [0, 0, -1], [1, 2, -3]] as [number, number, number][]) {
      const p = standing([{ name: "t", mesh: { position: [1, 0, 0, 0, 1, 0, 0, 0, 1], index: [0, 1, 2] } as never }], up)[0]!.mesh.position as number[];
      const [a, b, c] = [p.slice(0, 3), p.slice(3, 6), p.slice(6, 9)] as [number[], number[], number[]];
      expect(a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)).toBeCloseTo(1, 9);
      const l = Math.hypot(...up);
      expect((a[2]! * up[0] + b[2]! * up[1] + c[2]! * up[2]) / l).toBeCloseTo(1, 9);
    }
  });
  it("no density in the material: no weight, and it says so", async () => {
    use();
    const { result, text } = await ctx()["slicer.slice"]({ item: "box", material: "PETG", by: "Ben" });
    expect(result!.grams).toBeUndefined();
    expect(text).toContain("The weight isn't given");
  });
  it("a name the slicer doesn't have: asks, slices nothing", async () => {
    use();
    rmSync(seen, { force: true });
    const a = await ctx()["slicer.slice"]({ item: "box", quality: "superb", by: "Ben" });
    expect(a).toMatchObject({ ask: { options: ["Fast", "Fine"] } });
    expect(a.result).toBeUndefined();
    expect(existsSync(seen)).toBe(false);
  });
  it("too big for the printer: says by how much, before slicing", async () => {
    use();
    await expect(ctx(undefined, [10, 150, 10])["slicer.slice"]({ item: "box", by: "Ben" })).rejects.toThrow("Box stands 10 × 150 × 10 mm this way up; My Little prints 100 × 100 × 80 mm");
  });
  it("the engine's failure in its words", async () => {
    use();
    process.env["STAND_IN"] = "fail";
    await expect(ctx()["slicer.slice"]({ item: "box", by: "Ben" })).rejects.toThrow("didn't finish the slice: the model is upside down");
  });
  it("opens the part in the slicer's own window, the way up it is made", async () => {
    use();
    const display = process.env["DISPLAY"], got = join(dir, "window.txt");
    await expect(ctx()["slicer.open"]({ item: "box", by: "Ben" })).rejects.toThrow("window isn't beside");
    const win = join(s.app, "UltiMaker-Cura");
    writeFileSync(win, `#!/bin/sh\necho "$ZHINU_KB|$#|$1" > '${got}.part'\nmv '${got}.part' '${got}'\n`);
    chmodSync(win, 0o755);
    try {
      process.env["DISPLAY"] = ":stand-in";
      const a = await ctx([1, 0, 0])["slicer.open"]({ item: "box", by: "Ben" });
      for (let i = 0; i < 1000 && !existsSync(got); i++) await new Promise((ok) => setTimeout(ok, 25));
      expect(readFileSync(got, "utf8")).toBe(`|1|${a.file}\n`);
      expect(a.file).toBe(join(dir, "cache/slicers/open/box/Box.3mf"));
      expect(readFileSync(a.file).subarray(0, 2).toString()).toBe("PK");
      if (process.platform === "linux" && !process.env["WAYLAND_DISPLAY"]) { delete process.env["DISPLAY"]; await expect(ctx()["slicer.open"]({ item: "box", by: "Ben" })).rejects.toThrow("has no screen"); }
    } finally { if (display === undefined) delete process.env["DISPLAY"]; else process.env["DISPLAY"] = display; }
  });
  it("the part opens in the middle of the bed and down on it, its bodies as they were to each other, for either kind of printer", async () => {
    use();
    const win = join(s.app, "UltiMaker-Cura"), f = join(s.own, "definition_changes/My+Little_settings.inst.cfg"), was = readFileSync(f, "utf8"), display = process.env["DISPLAY"];
    writeFileSync(win, "#!/bin/sh\n");
    chmodSync(win, 0o755);
    const opened = async (up?: [number, number, number]) => {
      const { file } = await ctx(up, [10, 20, 40], true)["slicer.open"]({ item: "box", by: "Ben" }), model = readFileSync(file, "latin1"); // kept, not packed
      expect(model).not.toContain("transform=");
      return [...model.matchAll(/<object .*?<\/object>/gs)].map((o) => span([...o[0].matchAll(/<vertex x="(.+?)" y="(.+?)" z="(.+?)"/g)].map((v) => v.slice(1).map(Number))));
    };
    try {
      process.env["DISPLAY"] = ":stand-in";
      // Cura takes half the bed off each 3MF, for a printer with its zero in the middle too (ThreeMFReader.py).
      for (const kind of ["False", "True"]) {
        writeFileSync(f, `${was}machine_width = 235\nmachine_center_is_zero = ${kind}\n`);
        expect(await opened()).toEqual([[[110, 120], [40, 60], [0, 40]], [[115, 125], [40, 60], [40, 43]]]);
        expect(await opened([1, 0, 0])).toEqual([[[99, 139], [40, 60], [0, 10]], [[96, 99], [40, 60], [5, 15]]]);
      }
    } finally { writeFileSync(f, was); if (display === undefined) delete process.env["DISPLAY"]; else process.env["DISPLAY"] = display; }
  });
  /** The stand-in with a head as this kind of printer's G-code has it, so it can be saved. */
  const sliceToSave = async (name?: string) => {
    use();
    process.env["STAND_IN"] = "head";
    return (await ctx()["slicer.slice"]({ item: "box", by: "Ben", ...(name ? { quality: name } : {}) }));
  };
  it("the G-code of a slice is saved by the part, its material and layer height, and is the one that was sliced", async () => {
    const a = await sliceToSave(), f = await ctx()["slicer.save"]({ item: "box", gcode: a.gcode!, by: "Ben" });
    expect(f).toMatchObject({ file: "box/Box_Generic-PLA_0.3mm.gcode", name: "Box_Generic-PLA_0.3mm.gcode" });
    expect(f.text).toContain("Nothing was sent to a printer.");
    const text = readFileSync(join(dir, "kept", f.file), "utf8");
    expect(text).toMatch(/^;FLAVOR:Marlin\n;TIME:3725\n;Filament used: 4\.\d+m\n/);
    expect(f.bytes).toBe(Buffer.byteLength(text));
    // The same again: the older one is replaced.
    const b = await sliceToSave();
    expect((await ctx()["slicer.save"]({ item: "box", gcode: b.gcode!, by: "Ben" })).file).toBe(f.file);
    expect(readdirSync(join(dir, "kept/box"))).toEqual(["Box_Generic-PLA_0.3mm.gcode"]);
  });
  it("the part changed since, another part's, or gone: nothing is saved, and it says so", async () => {
    const a = await sliceToSave();
    await expect(ctx()["slicer.save"]({ item: "other", gcode: a.gcode!, by: "Ben" })).rejects.toThrow("slice the part again");
    await expect(ctx()["slicer.save"]({ item: "box", gcode: "../../etc/passwd", by: "Ben" })).rejects.toThrow("slice the part again");
    shape.is = "n";
    try { await expect(ctx()["slicer.save"]({ item: "box", gcode: a.gcode!, by: "Ben" })).rejects.toThrow("Box changed since it was sliced"); } finally { shape.is = "m"; }
    await expect(ctx()["slicer.save"]({ item: "box", gcode: a.gcode!, by: "Ben" })).rejects.toThrow("slice the part again");
  });
  it("a head it doesn't know: no G-code to save, and why; the last few are kept, no more", async () => {
    use();
    process.env["STAND_IN"] = "otherhead";
    const a = await ctx()["slicer.slice"]({ item: "box", by: "Ben" });
    expect(a).not.toHaveProperty("gcode");
    expect(a.noGcode).toContain("open the part in Cura and save it there");
    const first = await sliceToSave();
    for (let i = 0; i < 4; i++) await sliceToSave();
    await expect(ctx()["slicer.save"]({ item: "box", gcode: first.gcode!, by: "Ben" })).rejects.toThrow("isn't kept any more");
    expect(readdirSync(join(dir, "cache/slicers/made"))).toHaveLength(4);
  });
  it("the chat's tool saves only when told to, and names the file for the person", async () => {
    use();
    process.env["STAND_IN"] = "head";
    const h = ctx(), t = SLICER_TOOLS.find((x) => x.name === "niulang_slice")!, asked: string[] = [];
    const call = (async (m: string, p: object) => { asked.push(m); return (h as never as Record<string, (p: object) => Promise<unknown>>)[m]!({ ...p, by: "agent" }); }) as never;
    const plain = await t.run({ item: "box" } as never, call);
    expect(asked).toEqual(["slicer.slice"]);
    expect(plain).not.toMatch(FILE_FOR_YOU_RE);
    const saved = await t.run({ item: "box", save: true } as never, call) as string;
    expect(asked.slice(1)).toEqual(["slicer.slice", "slicer.save"]);
    expect(FILE_FOR_YOU_RE.exec(saved)![1]).toBe("box/Box_Generic-PLA_0.3mm.gcode");
    expect(saved.startsWith(plain as string)).toBe(true); // what it answers without a file stays whole
  });
  it("an agent never opens the window, by the method or by its tool", async () => {
    use();
    agent.is = true;
    await expect(ctx()["slicer.open"]({ item: "box", by: "agent" })).rejects.toThrow("press Open in Cura");
    const t = SLICER_TOOLS.find((x) => x.name === "niulang_slice")!, asked: string[] = [];
    expect(t.input).not.toHaveProperty("open");
    await t.run({ item: "box", open: true } as never, (async (m: string) => { asked.push(m); return { text: "" }; }) as never);
    expect(asked).toEqual(["slicer.slice"]);
  });
  it("a browser test's server never opens one either", async () => {
    use();
    delete process.env["QIXI_CURA"];
    const was = [process.env["VITEST"], process.env["ZHINU_E2E_TMP"]];
    put(join(dir, "config/slicer.json"), JSON.stringify({ schemaVersion: 1, path: s.app }));
    try {
      delete process.env["VITEST"]; process.env["ZHINU_E2E_TMP"] = dir;
      await expect(ctx()["slicer.open"]({ item: "box", by: "Ben" })).rejects.toThrow("only the stand-in");
    } finally { ["VITEST", "ZHINU_E2E_TMP"].forEach((k, i) => { if (was[i] === undefined) delete process.env[k]; else process.env[k] = was[i]; }); rmSync(join(dir, "config/slicer.json")); }
  });
  it("never opens a Cura a test didn't name: its window writes the person's settings", async () => {
    use();
    delete process.env["QIXI_CURA"];
    await ctx()["slicer.set"]({ path: s.app, by: "Ben" });
    try { await expect(ctx()["slicer.open"]({ item: "box", by: "Ben" })).rejects.toThrow("only the stand-in"); } finally { rmSync(join(dir, "config/slicer.json")); } // not set to null: that looks for a real one
  });
  it("shows as a job and can be stopped", async () => {
    use();
    process.env["STAND_IN"] = "hang";
    const run = ctx()["slicer.slice"]({ item: "box", by: "Ben" });
    const end = expect(run).rejects.toThrow("slicing Box was stopped by Ben");
    let job;
    for (let i = 0; i < 1000 && !(job = jobs.list().find((j) => j.label === "slicing Box" && j.state === "running")); i++) await new Promise((ok) => setTimeout(ok, 25));
    expect(job).toMatchObject({ kind: "slicer", by: "Ben" });
    expect(await ctx()["slicer.stop"]({ by: "Ada" })).toEqual({ stopped: 0 }); // only one's own
    expect(await ctx()["slicer.stop"]({ item: "lid", by: "Ben" })).toEqual({ stopped: 0 }); // nor another part's
    expect(await ctx()["slicer.stop"]({ by: "Ben" })).toEqual({ stopped: 1 });
    await end;
  });
  it("one at a time: the next waits, and can be stopped while it waits", async () => {
    use();
    process.env["STAND_IN"] = "hang";
    const running = () => jobs.list().filter((j) => j.label === "slicing Box" && j.state === "running").length;
    const until = async (is: () => boolean) => { for (let i = 0; i < 1000 && !is(); i++) await new Promise((ok) => setTimeout(ok, 25)); };
    const first = expect(ctx()["slicer.slice"]({ item: "box", by: "Ben" })).rejects.toThrow("stopped by Ben");
    await until(() => running() === 1);
    delete process.env["STAND_IN"];
    const second = expect(ctx()["slicer.slice"]({ item: "box", by: "Ada" })).rejects.toThrow("The slice was stopped by Ada"), third = ctx()["slicer.slice"]({ item: "box", by: "Kim" });
    const waits = async (by: string) => (await ctx()["slicer.now"]({ item: "box", by })).waiting;
    for (let i = 0; i < 1000 && !((await waits("Ada")) && (await waits("Kim"))); i++) await new Promise((ok) => setTimeout(ok, 25));
    expect(running()).toBe(1);
    expect([await waits("Ben"), await waits("Ada"), await waits("Kim")]).toEqual([false, true, true]);
    expect(await ctx()["slicer.stop"]({ by: "Ada" })).toEqual({ stopped: 1 });
    await second; // while the first still runs
    expect(running()).toBe(1);
    await ctx()["slicer.stop"]({ by: "Ben" });
    await first;
    expect((await third).result!.seconds).toBe(3725);
  });
  it("stops before there is an engine to stop: at once, and while the part's triangles are made", async () => {
    use();
    rmSync(seen, { force: true });
    const early = expect(ctx()["slicer.slice"]({ item: "box", by: "Ben" })).rejects.toThrow("The slice was stopped by Ben");
    expect(await ctx()["slicer.stop"]({ item: "box", by: "Ben" })).toEqual({ stopped: 1 });
    expect(await ctx()["slicer.stop"]({ item: "box", by: "Ben" })).toEqual({ stopped: 0 }); // counted once
    await early;
    let go!: () => void, asked!: () => void;
    const wait = new Promise<void>((ok) => { go = ok; }), meshing = new Promise<void>((ok) => { asked = ok; });
    const h = slicerHandlers({ mesh: async () => { asked(); await wait; return { title: "Box", parts: [{ name: "b", mesh: box(10, 20, 40) }] }; }, mark: async () => "m", isAgent: () => false, keep: async () => "" });
    const late = expect(h["slicer.slice"]({ item: "box", by: "Ben" })).rejects.toThrow("The slice was stopped by Ben");
    await meshing;
    expect(await h["slicer.stop"]({ by: "Ben" })).toEqual({ stopped: 1 });
    go();
    await late;
    expect(existsSync(seen)).toBe(false);
  });
  it("where it is: a person gives it, never an agent; only something that is a Cura", async () => {
    use();
    delete process.env["QIXI_CURA"];
    agent.is = true;
    await expect(ctx()["slicer.set"]({ path: s.app, by: "agent" })).rejects.toThrow("for the person to say");
    agent.is = false;
    await expect(ctx()["slicer.set"]({ path: "/bin/sh", by: "Ben" })).rejects.toThrow("isn't a Cura AppImage");
    await expect(ctx()["slicer.set"]({ path: join(dir, "nowhere"), by: "Ben" })).rejects.toThrow("There is no");
    expect(await ctx()["slicer.set"]({ path: s.app, by: "Ben" })).toMatchObject({ given: s.app, program: "Cura 9.9.9" });
    expect(JSON.parse(readFileSync(join(dir, "config/slicer.json"), "utf8"))).toEqual({ schemaVersion: 1, path: s.app });
  });
  it("on Windows: says it isn't there yet before anything else, and asks for no path", async () => {
    use();
    const was = Object.getOwnPropertyDescriptor(process, "platform")!, words = "isn't there on Windows yet";
    Object.defineProperty(process, "platform", { ...was, value: "win32" });
    try {
      for (const path of [s.app, join(dir, "nowhere")]) {
        use(path);
        const v = await ctx()["slicer.get"]({});
        expect(v).toMatchObject({ notHere: true, printers: [] });
        expect(v.text).toContain(words);
        expect(v.text).not.toMatch(/path/i);
        await expect(ctx()["slicer.slice"]({ item: "box", by: "Ben" })).rejects.toThrow(words);
        await expect(ctx()["slicer.open"]({ item: "box", by: "Ben" })).rejects.toThrow(words);
        await expect(ctx()["slicer.set"]({ path, by: "Ben" })).rejects.toThrow(words);
      }
    } finally { Object.defineProperty(process, "platform", was); }
  });
  it("a program is Cura by the word, not by the letters in another one", () => {
    expect(["UltiMaker-Cura-5.8.1-linux-X64.AppImage", "Ultimaker_Cura-4.13.AppImage", "UltimakerCura.AppImage", "cura.AppImage", "UltiMaker Cura.app"].filter((n) => !isCuraName(n))).toEqual([]);
    expect(["Accurate-9.AppImage", "Curator.AppImage", "Obscura.app"].filter(isCuraName)).toEqual([]);
  });
  /** The first use of Cura by a server whose cache and temporary folder are these. */
  const firstUse = async (cache: string, temp: string) => {
    const was = process.env["TMPDIR"];
    use();
    process.env["ZHINU_CACHE_DIR"] = cache; process.env["TMPDIR"] = temp;
    try { await ctx()["slicer.get"]({}); } finally { if (was === undefined) delete process.env["TMPDIR"]; else process.env["TMPDIR"] = was; }
  };
  /** A file whose own time and whose folder's are some hours ago. */
  const aged = (f: string, hours: number) => { put(f, "x"); const t = Date.now() / 1000 - hours * 3600; utimesSync(f, t, t); utimesSync(dirname(f), t, t); return f; };
  const MONTH = 24 * 31;
  it("clears what an interrupted unpacking or slice left, and old copies for the window; nothing recent", async () => {
    const cache = join(dir, "cache-left"), temp = join(dir, "temp"), open = join(cache, "slicers/open");
    const old = [aged(join(cache, "slicers/.unpacking-aaaaaa/x"), 2), aged(join(temp, "qixi-slice-aaaaaa/x"), 2), aged(join(open, "box/Box.3mf"), MONTH)];
    const kept = [aged(join(cache, "slicers/.unpacking-bbbbbb/x"), 0), aged(join(temp, "qixi-slice-bbbbbb/x"), 0), aged(join(temp, "other/x"), 99), aged(join(open, "lid/Lid.3mf"), 24), aged(join(open, "mixed/notes.txt"), MONTH)];
    old.push(aged(join(open, "mixed/Mixed.3mf"), MONTH));
    const gcode = (n: number, hours: number) => aged(join(cache, `slicers/made/0000000${n}-0000-4000-8000-000000000000.gcode`), hours);
    old.push(gcode(1, 25)); kept.push(gcode(2, 23)); // G-code nobody saved
    await firstUse(cache, temp);
    expect([old.filter(existsSync), kept.filter((d) => !existsSync(d))]).toEqual([[], []]);
    expect(existsSync(join(open, "box"))).toBe(false); // its folder went with its last file
  });
  it("a copy written again just now stays, however old its folder is", async () => {
    const cache = join(dir, "cache-again"), f = aged(join(cache, "slicers/open/box/Box.3mf"), MONTH), was = statSync(dirname(f)).mtimeMs;
    writeFileSync(f, "again");
    expect(statSync(dirname(f)).mtimeMs).toBe(was); // writing a file again doesn't change its folder's time
    await firstUse(cache, join(dir, "temp"));
    expect(existsSync(f)).toBe(true);
  });
  it("never deletes through a link: slicers, open, or a part's folder", async () => {
    const theirs = join(dir, "theirs"), temp = join(dir, "temp"), files = ["a/plan.3mf", "open/a/plan.3mf", ".unpacking-x/plan.3mf"].map((f) => aged(join(theirs, f), MONTH));
    const link = (at: string, to: string) => { mkdirSync(dirname(at), { recursive: true }); symlinkSync(to, at); };
    link(join(dir, "cache-a/slicers"), theirs);
    link(join(dir, "cache-b/slicers/open"), theirs);
    link(join(dir, "cache-c/slicers/open/a"), join(theirs, "a"));
    link(join(dir, "cache-c/slicers/.unpacking-y"), theirs);
    for (const c of ["cache-a", "cache-b", "cache-c"]) await firstUse(join(dir, c), temp);
    expect(files.filter((f) => !existsSync(f))).toEqual([]);
  });
  it("none there: says what to do instead", async () => {
    use(join(dir, "nowhere"));
    expect((await ctx()["slicer.get"]({})).text).toContain("export a 3MF");
    await expect(ctx()["slicer.slice"]({ item: "box", by: "Ben" })).rejects.toThrow("No Cura was found");
  });
  it("an AppImage: only what slicing needs is unpacked, once", async () => {
    // A stand-in AppImage: a program that "unpacks" the stand-in above and counts how often it was asked.
    const image = join(dir, "Cura-9.9.9.AppImage"), log = join(dir, "asked.txt");
    writeFileSync(image, `#!/bin/sh\necho "$2" >> '${log}'\nuntil mkdir taken 2>/dev/null; do sleep 0.05; done\nmkdir -p squashfs-root\ncp -r '${s.app}/.' squashfs-root/\nrmdir taken\n`);
    chmodSync(image, 0o755);
    use(image);
    expect((await ctx()["slicer.slice"]({ item: "box", by: "Ben" })).result!.seconds).toBe(3725);
    const asked = readFileSync(log, "utf8").trim().split("\n");
    expect(asked).toContain("CuraEngine");
    expect(asked).not.toContain("UltiMaker-Cura");
    await ctx()["slicer.get"]({});
    expect(readFileSync(log, "utf8").trim().split("\n")).toHaveLength(asked.length);
    expect(readdirSync(join(dir, "cache/slicers")).filter((d) => d !== "open" && d !== "made")).toHaveLength(1); // "open": the files for its window, "made": G-code to save
  });
  it("the mark of a part is another one when its shape or way up changed, not for its material or a file beside it", async () => {
    const kb = join(dir, "kb-mark"), item = "ecc83-enclosure";
    cpSync(FIXTURE, kb, { recursive: true });
    const h = makeHandlers(kb), mark = async () => (await h["slicer.now"]({ item, mark: true, by: "test" })).shape;
    const first = await mark(), step = join(kb, (await h["item.get"]({ item })).bodies[0]!.step);
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    await h["params.set"]({ item, material: "pc", by: "test" });
    put(join(dirname(step), "note.txt"), "a note");
    expect(await mark()).toBe(first);
    appendFileSync(step, "\n");
    const second = await mark();
    expect(second).not.toBe(first);
    await h["params.set"]({ item, making: { process: "fdm", up: [1, 0, 0] }, by: "test" } as never);
    expect(await mark()).not.toBe(second);
  });
  it("is the owner's: it runs a program of this computer", () => {
    expect(["get", "set", "slice", "open", "stop", "now", "save"].map((m) => niulangAccess(`niulang.slicer.${m}`, {}))).toEqual(Array(7).fill("owner"));
  });
  it("time in words", () => expect([42, 537, 3600, 3725].map(timeWords)).toEqual(["1 min", "9 min", "1 h 0 min", "1 h 2 min"]));
});

/** Where a Cura and a printer set up in it are on this computer; QIXI_NO_REAL_CURA=1 leaves it out. */
const real = process.platform === "linux" && process.env["QIXI_NO_REAL_CURA"] !== "1" && !!findCura() && existsSync(join(homedir(), ".local/share/cura"));
describe.skipIf(!real)("with the Cura on this computer", () => {
  it("slices the ECC83 enclosure, and a finer quality takes longer", async () => {
    process.env["ZHINU_CONFIG_DIR"] = join(top, "real-config"); process.env["ZHINU_CACHE_DIR"] = join(top, "real-cache");
    const kb = join(top, "kb");
    cpSync(FIXTURE, kb, { recursive: true });
    const h = makeHandlers(kb), v = await h["slicer.get"]({}), p = v.printers.find((x) => x.active) ?? v.printers[0]!;
    expect(v.program).toMatch(/^Cura \d/);
    const a = await h["slicer.slice"]({ item: "ecc83-enclosure", printer: p.name, by: "test" });
    if (process.env["QIXI_SHOW"]) writeFileSync(process.env["QIXI_SHOW"], `${v.text}\n\n${a.text}\n`);
    expect(a.result!.seconds).toBeGreaterThan(60);
    // Its top is the part's height, and a raft's and a gap's under it, to a layer or two.
    expect(a.result!.top!).toBeGreaterThan(a.result!.size[2] - 2 * a.result!.used.layerHeight);
    const file = (await h["export.mesh"]({ item: "ecc83-enclosure", format: "stl", by: "test" })).file, at = readStl(new Uint8Array(readFileSync(join(kb, file)))).flat();
    const partBox = { lo: [0, 1, 2].map((k) => Math.min(...at.map((q) => q[k]!))), hi: [0, 1, 2].map((k) => Math.max(...at.map((q) => q[k]!))) };
    // The layers lie where the part is: the outer walls' own edges on its box, and its top at its top; also on its side.
    for (const up of [undefined, [1, 0, 0]] as const) {
      const b = await h["slicer.slice"]({ item: "ecc83-enclosure", printer: p.name, paths: true, ...(up ? { up: [...up] } : {}), by: "test" }), { data, times } = sliceSegments(b.paths!);
      const box = up ? { lo: [partBox.lo[1], partBox.lo[2], partBox.lo[0]], hi: [partBox.hi[1], partBox.hi[2], partBox.hi[0]] } : partBox, size = [0, 1, 2].map((k) => box.hi[k]! - box.lo[k]!);
      expect(b.paths!.layers.at(-1)!.until).toBeCloseTo(b.result!.seconds, -1);
      expect(times.every((v) => v >= 0 && v <= 1)).toBe(true);
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < data.length; i += SEGMENT) if (data[i + 7] === 0) for (const e of [0, 2]) {
        const w = data[i + 6]! / 2, z = data[i + 4]!, t = data[i + 5]! / 2;
        for (const [dx, dy, dz] of [[-w, -w, -t], [w, w, t]] as const) { [data[i + e]! + dx, data[i + e + 1]! + dy, z + dz].forEach((v, k) => { lo[k] = Math.min(lo[k]!, v); hi[k] = Math.max(hi[k]!, v); }); }
      }
      if (process.env["QIXI_SHOW"]) appendFileSync(process.env["QIXI_SHOW"], `\n${up ?? "Z"} up: walls ${lo.map((v) => v.toFixed(2))} to ${hi.map((v) => v.toFixed(2))}, ${data.length / SEGMENT} lines, ${b.paths!.points.length} characters; part ${JSON.stringify(partBox)}\n`);
      if (up) for (const n of [Math.max(size[0]!, size[1]!), Math.min(size[0]!, size[1]!)]) expect([0, 1].some((k) => Math.abs(hi[k]! - lo[k]! - n) < 0.9)).toBe(true);
      else for (const k of [0, 1, 2]) { expect(Math.abs(lo[k]! - box.lo[k]!)).toBeLessThan(0.45); expect(Math.abs(hi[k]! - box.hi[k]!)).toBeLessThan(0.45); }
    }
    const own = p.materials.find((m) => m.name === p.now.material)!;
    // Every quality it offers works out and slices.
    const all = [];
    for (const quality of own.qualities) all.push((await h["slicer.slice"]({ item: "ecc83-enclosure", printer: p.name, quality, by: "test" })).result!);
    const by = all.sort((x, y) => x.used.layerHeight - y.used.layerHeight);
    if (by.length > 1) expect(by[0]!.seconds).toBeGreaterThan(by.at(-1)!.seconds);
    // And every material with each of its qualities works out.
    const cura = await readyCura(findCura()!), profiles = new CuraProfiles(cura.resources, cura.settings!);
    for (const m of p.materials) for (const quality of m.qualities) expect(profiles.resolve({ printer: p.name, material: m.name, quality }, cura.preferences)).toMatchObject({ material: m.name, quality });
  }, 180_000);
});
