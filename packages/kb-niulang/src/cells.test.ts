/**
 * A part as a library cell (batch 24 item 7, Niulang D0216), through the session with the real engine: a 40 × 20
 * bracket padded `length`, saved as cell "Bracket" with length 20 / 30 / 40 (revision 1, a function snapshot and a
 * preview STEP in libraries/my-parts/, listed by libraries.list as mechanical and by the session's
 * libraries.output as a stored model); placed at 20 and 30 into an assembly (each built from the tree with its
 * length: volumes 40 × 20 × L), placing 20 again reuses the part; a hole added to the bracket makes revision 2 and
 * both placed parts "would change"; saving again unchanged keeps r2. A length outside the choices is refused in
 * words; the agent's tools do the same, and niulang_import_step imports a STEP by path and saves it as a stored cell.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, genericLibrary, LIBRARY_SCHEMA_VERSION, loadLibrary, type Methods, readLibraryReadme } from "@zhinu/core";
import { readLibraryFolderFiles } from "@zhinu/kb-host";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renameFunction, workspaceLibraries } from "./cells.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";
import { readNodeMap as readNodes, writeNodeMap } from "./view-store.ts";
// A view file's nodes, loosely typed for the assertions (as JSON.parse gave them before e18).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readNodeMap = (root: string, rel: string) => readNodes(root, rel) as Record<string, any>;

const ben: Actor = { kind: "human", id: "Ben" };
type S = Methods & NiulangSessionMethods;
const join_ = (url: string, a: Actor) => connectSession<S>(url, a, WebSocket as never);
const { id: _id, ...plate } = rectangleSketch({ id: "x", width: 40, height: 20 });
const { id: _id2, ...hole } = rectangleSketch({ id: "y", width: 40, height: 20, holes: [{ center: [10, 10], diameter: 5 }] });

describe("renameFunction", () => {
  it("renames ids that contain the source item as a part, prefixes the rest, follows references", () => {
    const out = renameFunction({
      "features.json": { "bracket-pad-1": { id: "bracket-pad-1", kind: "feature", body: "bracket-body", sketch: "outline", about: [{ subject: "item:bracket" }, { subject: "body:bracket-body" }] } },
      "sketches.json": { outline: { id: "outline", kind: "sketch" } },
      "parameters.json": { "params-bracket": { id: "params-bracket", kind: "parameters", item: "bracket" } },
    }, "bracket", "bracket-20");
    expect(out["features.json"]).toEqual({ "bracket-20-pad-1": { id: "bracket-20-pad-1", kind: "feature", body: "bracket-20-body", sketch: "bracket-20-outline", about: [{ subject: "item:bracket-20" }, { subject: "body:bracket-20-body" }] } });
    expect(Object.keys(out["sketches.json"]!)).toEqual(["bracket-20-outline"]);
    expect(out["parameters.json"]!["params-bracket-20"]).toMatchObject({ item: "bracket-20" });
  });
  it("leaves values that only look like ids alone (review 8: item `one`, sideType one-side)", () => {
    const out = renameFunction({
      "features.json": { "one-pad-1": { id: "one-pad-1", kind: "feature", body: "one-body", sideType: "one-side", title: "one-off" }, "tree-one-body": { id: "tree-one-body", kind: "body-tree", body: "one-body", features: ["one-pad-1"] } },
    }, "one", "copy");
    expect(out["features.json"]!["copy-pad-1"]).toMatchObject({ body: "copy-body", sideType: "one-side", title: "one-off" });
    expect(out["features.json"]!["tree-copy-body"]).toMatchObject({ body: "copy-body", features: ["copy-pad-1"] });
  });
});

describe("libraries/testbenches/ is no library for Niulang either (Qixi Q0045, fixT review)", () => {
  it("not listed even when its README claims to be a library", () => {
    const root = mkdtempSync(join(tmpdir(), "niulang-tb-"));
    const lib = (name: string) => `---\nformat: zhinu-library\nschemaVersion: ${LIBRARY_SCHEMA_VERSION}\nid: library-${name}\nkind: library\nname: ${name}\ntitle: ${name}\n---\n# ${name}\n`;
    for (const n of ["parts", "testbenches"]) {
      mkdirSync(join(root, "libraries", n), { recursive: true });
      writeFileSync(join(root, "libraries", n, "README.md"), lib(n));
    }
    expect(workspaceLibraries(root)).toEqual(["parts"]);
    rmSync(root, { recursive: true, force: true });
  });
});

describe("a part as a library cell, through the session", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "niulang-cache-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-cells-"));
    for (const [p, t] of Object.entries(newKbFiles("Cells test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("saves a bracket as a cell, places two lengths, and a changed tree makes r2 that would change both", async () => {
    const b = await join_(url, ben);
    try {
      await b.call("niulang.feature.add", { item: "bracket", itemTitle: "Bracket", feature: { feature: "pad", title: "Plate", sketch: plate, length: 5 } as never });
      await b.call("niulang.params.set", { item: "bracket", set: { length: "20 mm" } });
      await b.call("niulang.feature.edit", { feature: "bracket-pad-1", set: { length: "length" } });

      // No such parameter, and an unused one, are refused in words.
      await expect(b.call("niulang.library.add", { item: "bracket", inputs: [{ name: "width" }] })).rejects.toThrow(/has no parameter width/);

      const a = await b.call("niulang.library.add", { item: "bracket", inputs: [{ name: "length", choices: ["20", "30", "40"] }] });
      expect(a).toMatchObject({ library: "my-parts", cell: "Bracket", revision: 1, created: true, revised: true });
      expect(a.text).toMatch(/Saved Bracket as Bracket r1 in My parts/);
      const lib = join(dir, "libraries", "my-parts");
      // Library format v5 (Qixi Q0009): the library's README, the cell's folder.
      expect(readLibraryReadme(readFileSync(join(lib, "README.md"), "utf8"))).toMatchObject({ format: "zhinu-library", schemaVersion: LIBRARY_SCHEMA_VERSION, name: "my-parts", title: "My parts" });
      expect(existsSync(join(lib, "Bracket", "views", "3d", "model3d.json"))).toBe(true);
      const cell = JSON.parse(JSON.stringify(loadLibrary(readLibraryFolderFiles(lib)).cells["Bracket"]));
      expect(cell).toMatchObject({ name: "Bracket", revision: 1, parameters: { length: { type: "choice", choices: ["20", "30", "40"], default: "20", unit: "mm" } }, views: { model3d: { generator: { id: "niulang.feature-tree", version: 1, settings: { function: "functions/Bracket/r1.json", source: { item: "bracket" } } }, stored: { file: "models/Bracket-r1.step", inputs: { length: "20" } } } } });
      expect(existsSync(join(lib, "functions", "Bracket", "r1.json"))).toBe(true);
      expect(readFileSync(join(lib, "models", "Bracket-r1.step"), "utf8")).toMatch(/^ISO-10303-21/);

      // The shared library: listed as mechanical, its output a stored preview (what both apps' Library views show).
      const libs = await b.call("libraries.list", {});
      expect(libs.libraries.find((l) => l.name === "my-parts")).toMatchObject({ mechanical: true, builtin: false, cells: 1 });
      const out = await b.call("libraries.output", { library: "my-parts", cell: "Bracket", inputs: { length: "30" } });
      expect(out.model3d).toMatchObject({ source: "stored", file: "libraries/my-parts/models/Bracket-r1.step", preview: true, at: { length: "20" }, revision: 1 });
      const model = await b.call("footprint.model", { path: "libraries/my-parts/models/Bracket-r1.step" });
      expect(model.found).toBe(true);

      // Placed twice into an assembly: each built from the tree with its length; 20 again reuses the part.
      await expect(b.call("niulang.library.place", { cell: "Bracket", inputs: { length: "25" }, assemblyTitle: "Brackets" })).rejects.toThrow(/length must be one of 20, 30, 40|length 25/);
      const p20 = await b.call("niulang.library.place", { cell: "Bracket", inputs: { length: "20" }, assemblyTitle: "Brackets" });
      expect(p20).toMatchObject({ item: "bracket-20", built: true, pin: { library: "my-parts", cell: "Bracket", revision: 1, inputs: { length: "20" }, generator: "niulang.feature-tree" } });
      const asm = p20.assembly!.assembly.id;
      const p30 = await b.call("niulang.library.place", { cell: "Bracket", inputs: { length: "30" }, assembly: asm });
      expect(p30).toMatchObject({ item: "bracket-30", built: true });
      const vol = async (item: string) => (await b.call("niulang.body.get", { item })).tree.result?.volume;
      expect(await vol("bracket-20")).toBeCloseTo(40 * 20 * 20, 1);
      expect(await vol("bracket-30")).toBeCloseTo(40 * 20 * 30, 1);
      expect(await vol("bracket")).toBeCloseTo(40 * 20 * 20, 1); // the source is untouched
      const again = await b.call("niulang.library.place", { cell: "Bracket", inputs: { length: "20" }, assembly: asm });
      expect(again.built).toBe(false);

      // Unchanged: the same revision.
      const same = await b.call("niulang.library.add", { item: "bracket", inputs: [{ name: "length", choices: ["20", "30", "40"] }] });
      expect(same).toMatchObject({ revision: 1, revised: false });

      // The tree changes (a hole): r2, and both placed parts would change.
      await b.call("niulang.feature.edit", { feature: "bracket-pad-1", set: { sketch: hole } });
      const uses = await b.call("niulang.library.uses", { cell: "Bracket" });
      expect(uses).toMatchObject({ revision: 1, sourceChanged: true });
      expect(uses.uses.map((u) => [u.item, u.wouldChange])).toEqual([["bracket-20", false], ["bracket-30", false]]);
      const r2 = await b.call("niulang.library.add", { item: "bracket", inputs: [{ name: "length", choices: ["20", "30", "40"] }], note: "a Ø5 hole" });
      expect(r2).toMatchObject({ revision: 2, revised: true, created: false });
      expect(r2.uses.filter((u) => u.wouldChange).map((u) => u.item)).toEqual(["bracket-20", "bracket-30"]);
      expect(r2.text).toMatch(/Would change with r2: Bracket length 20 \(r1, length 20, in Brackets\); Bracket length 30/);
      expect(existsSync(join(lib, "functions", "Bracket", "r2.json"))).toBe(true);
      // Placing now builds r2 (its own part), the r1 parts stay as they were.
      const p40 = await b.call("niulang.library.place", { cell: "Bracket", inputs: { length: "40" }, assembly: asm });
      expect(p40).toMatchObject({ item: "bracket-40-r2", pin: { revision: 2 } });
      expect(await vol("bracket-40-r2")).toBeCloseTo((40 * 20 - Math.PI * 2.5 ** 2) * 40, 0);
      expect(await vol("bracket-20")).toBeCloseTo(40 * 20 * 20, 1);
    } finally {
      b.close();
    }
  }, 240_000);

  it("the agent's tools: find lists the cell, add a revision, import a STEP by path and save it as a stored cell", async () => {
    const tool = (name: string) => NIULANG_TOOLS.find((t) => t.name === name)!;
    expect(tool("niulang_library_add").method).toBe("library.add");
    expect(tool("niulang_import_step").method).toBe("step.import");
    const b = await join_(url, ben);
    const call = ((m: string, p: unknown) => b.call(`niulang.${m}` as never, p as never)) as never;
    try {
      expect(await tool("niulang_library_find").run({ text: "bracket" }, call)).toMatch(/The knowledge base's own parts:\n- Bracket \(library my-parts, r2\).*length 20\/30\/40 mm/s);
      // A STEP on this computer → a part → a stored cell, placed as it is.
      const step = join(dir, "libraries", "my-parts", "models", "Bracket-r1.step");
      const outside = join(mkdtempSync(join(tmpdir(), "niulang-step-")), "bought-bracket.step");
      writeFileSync(outside, readFileSync(step));
      expect(await tool("niulang_import_step").run({ path: outside, title: "Bought bracket" }, call)).toMatch(/Imported Bought bracket as part bought-bracket/);
      await expect(tool("niulang_import_step").run({ path: join(dir, "nope.step") }, call)).rejects.toThrow(/no file/);
      expect(await tool("niulang_library_add").run({ cell: "bought-bracket" }, call)).toMatch(/Saved Bought bracket as Bought bracket r1 in My parts.*its STEP as the model/);
      await expect(tool("niulang_library_add").run({ cell: "bought-bracket", inputs: [{ name: "length" }] }, call)).rejects.toThrow(/no feature tree/);
      const placed = await tool("niulang_library_place").run({ cell: "Bought bracket", inputs: {}, assemblyTitle: "Bought" }, call);
      expect(placed).toMatch(/Bought bracket \(Bought bracket r1 from my-parts\): built \(bought-bracket-\w*\)?/);
    } finally {
      b.close();
    }
  }, 240_000);

  it("review fixes: names, taken cells, uses with proposals, units, preview inputs, own cells first, edited parts, paths", async () => {
    const b = await join_(url, ben);
    const lib = join(dir, "libraries", "my-parts");
    try {
      const part = async (item: string, len: string) => {
        await b.call("niulang.feature.add", { item, itemTitle: item, feature: { feature: "pad", title: "Plate", sketch: plate, length: 5 } as never });
        await b.call("niulang.params.set", { item, set: { length: `${len} mm` } });
        await b.call("niulang.feature.edit", { feature: `${item}-pad-1`, set: { length: "length" } });
      };
      await part("rv-a", "20");
      await part("rv-b", "25");
      // 1: two names that would share a file are refused; a non-ASCII name gets its own function and model folder.
      await b.call("niulang.library.add", { item: "rv-a", cell: "Plate A" });
      await expect(b.call("niulang.library.add", { item: "rv-b", cell: "Plate_A" })).rejects.toThrow(/same folder/);
      await b.call("niulang.library.add", { item: "rv-a", cell: "支架" });
      await expect(b.call("niulang.library.add", { item: "rv-b", cell: "外壳" })).rejects.toThrow(/same folder/);
      const zh = JSON.parse(JSON.stringify(loadLibrary(readLibraryFolderFiles(lib)).cells["支架"]));
      expect(zh.views.model3d.generator.settings.function).toMatch(/^functions\/_-[0-9a-f]{8}\/r1\.json$/);
      // 2: a taken name of a cell that isn't this part's is refused (another part's stored cell); a cell Zhinü made (an
      // electrical cell) takes the part as its 3D view instead, with no inputs, its symbol kept (Niulang 0229).
      await b.call("libraries.putCell", { library: "my-parts", cell: { ...genericLibrary().cells["R"]!, name: "R10" } });
      await expect(b.call("niulang.library.add", { item: "rv-a", cell: "R10", inputs: [{ name: "length", choices: ["20"] }] })).rejects.toThrow(/is an electrical cell of its own/);
      await b.call("niulang.library.add", { item: "rv-a", cell: "R10" });
      const r10 = JSON.parse(JSON.stringify(loadLibrary(readLibraryFolderFiles(lib)).cells["R10"]));
      expect(r10.symbol.pins.length).toBe(genericLibrary().cells["R"]!.symbol.pins.length);
      expect(r10.views.model3d.generator.settings.source.item).toBe("rv-a");
      await expect(b.call("niulang.library.add", { item: "rv-b", cell: "Plate A" })).rejects.toThrow(/made from rv-a/);
      // 4: a range in mm is checked; unparseable ends, empty choices and a default outside the domain are refused.
      await b.call("niulang.library.add", { item: "rv-a", cell: "Ranged", inputs: [{ name: "length", min: "10 mm", max: "60 mm" }] });
      expect(JSON.parse(JSON.stringify(loadLibrary(readLibraryFolderFiles(lib)).cells["Ranged"])).parameters.length).toMatchObject({ type: "range", min: "10", max: "60" });
      await expect(b.call("niulang.library.place", { cell: "Ranged", inputs: { length: "80" }, assemblyTitle: "RV" })).rejects.toThrow(/at most 60/);
      await expect(b.call("niulang.library.add", { item: "rv-a", cell: "Bad1", inputs: [{ name: "length", min: "ten" }] })).rejects.toThrow(/isn't a number/);
      await expect(b.call("niulang.library.add", { item: "rv-a", cell: "Bad2", inputs: [{ name: "length", type: "choice", choices: [] }] })).rejects.toThrow(/no choices/);
      await expect(b.call("niulang.library.add", { item: "rv-a", cell: "Bad3", inputs: [{ name: "length", choices: ["20", "30"], default: "50" }] })).rejects.toThrow(/default/);
      // 5: the preview is labelled with the values it was built at (25), not the default (20).
      await b.call("niulang.library.add", { item: "rv-b", cell: "Labelled", inputs: [{ name: "length", choices: ["20", "30"] }] });
      expect(JSON.parse(JSON.stringify(loadLibrary(readLibraryFolderFiles(lib)).cells["Labelled"])).views.model3d.stored.inputs).toEqual({ length: "25" });
      // 6: a cell of the knowledge base's own named like standard hardware is found first.
      await b.call("niulang.library.add", { item: "rv-a", cell: "Washer" });
      expect((await b.call("niulang.library.place", { cell: "Washer", assemblyTitle: "RV washer" })).pin.library).toBe("my-parts");
      // 7: a placed part edited by hand isn't reused as the cell's: placing again makes a fresh copy.
      const p1 = await b.call("niulang.library.place", { cell: "Ranged", inputs: { length: "30" }, assemblyTitle: "RV2" });
      await b.call("niulang.feature.edit", { feature: `${p1.item}-pad-1`, set: { sketch: hole } });
      const p2 = await b.call("niulang.library.place", { cell: "Ranged", inputs: { length: "30" }, assembly: p1.assembly!.assembly.id });
      expect(p2.item).not.toBe(p1.item);
      expect(p2.built).toBe(true);
      // 3: uses works while the source part has an unkept proposal (only saving refuses).
      const ff = join(dir, readdirSync(join(dir, "projects"), { recursive: true, encoding: "utf8" }).map((f) => join("projects", f)).find((f) => f.replace(/\\/g, "/").endsWith("rv-a/views/3d/3d.jsonl"))!);
      const before = readFileSync(ff, "utf8");
      const rel = ff.slice(dir.length + 1);
      const j = readNodeMap(dir, rel);
      j["rv-a-pad-1"]!.proposal = { by: "claude-opus-5-5", at: "2026-12-02T00:00:00Z", action: "edit" };
      writeNodeMap(dir, rel, j);
      await expect(b.call("niulang.library.uses", { cell: "Ranged" })).resolves.toMatchObject({ cell: "Ranged" });
      writeFileSync(ff, before);
      // 9: a library name that leaves libraries/ is refused; Zhinü won't place a 3D-only cell on a schematic.
      await expect(b.call("niulang.library.place", { library: "../..", cell: "x", assemblyTitle: "RV3" })).rejects.toThrow(/library name/);
      await expect(b.call("niulang.library.uses", { library: "../..", cell: "x" })).rejects.toThrow(/library name/);
      await b.call("cell.create", { name: "rv-design" });
      await expect(b.call("libraries.place", { library: "my-parts", cell: "Ranged", at: { x: 10, y: 10 } } as never)).rejects.toThrow(/no schematic symbol/);
    } finally {
      b.close();
    }
  }, 240_000);

  it("batch 25 c6: a revision that only changes the source's value of an input doesn't change placed parts; another value does", async () => {
    const b = await join_(url, ben);
    try {
      await b.call("niulang.feature.add", { item: "vo", itemTitle: "Values only", feature: { feature: "pad", title: "Plate", sketch: plate, length: 5 } as never });
      await b.call("niulang.params.set", { item: "vo", set: { length: "20 mm", spare: "3 mm" } });
      await b.call("niulang.feature.edit", { feature: "vo-pad-1", set: { length: "length" } });
      await b.call("niulang.library.add", { item: "vo", cell: "Valued", inputs: [{ name: "length", choices: ["20", "30"] }] });
      const p = await b.call("niulang.library.place", { cell: "Valued", inputs: { length: "30" }, assemblyTitle: "Valued parts" });
      // The source part tried at 30 and saved again: the feature's number, the parameter and the preview all moved (r2).
      await b.call("niulang.params.set", { item: "vo", set: { length: "30 mm" } });
      const r2 = await b.call("niulang.library.add", { item: "vo", cell: "Valued", inputs: [{ name: "length", choices: ["20", "30"] }] });
      expect(r2).toMatchObject({ revision: 2, revised: true });
      expect(r2.uses.map((u) => [u.item, u.revision, u.wouldChange])).toEqual([[p.item, 1, false]]);
      expect(r2.text).toMatch(/None would change with r2/);
      // A value that isn't an input (spare) is part of what the placed part gets: r3 would change it.
      await b.call("niulang.params.set", { item: "vo", set: { spare: "4 mm" } });
      const r3 = await b.call("niulang.library.add", { item: "vo", cell: "Valued", inputs: [{ name: "length", choices: ["20", "30"] }] });
      expect(r3).toMatchObject({ revision: 3 });
      expect(r3.uses.map((u) => [u.item, u.wouldChange])).toEqual([[p.item, true]]);
    } finally {
      b.close();
    }
  }, 240_000);
});
