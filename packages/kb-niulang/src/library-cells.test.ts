/**
 * Niulang in library cells (Niulang 0229, batch 33 n4), through the session with the real engine, on a made-up part in a
 * throwaway knowledge base: "ZT-01", a small push solenoid bought as one piece (a frame and a plunger, two bodies of its
 * own) that comes with a made-up plug housing "PHR-T2" (a library cell of its own, with its own part number).
 *
 * - Niulang takes a library cell's id: features go into the cell's own `views/3d/3d.jsonl` (several bodies), and
 *   Niulang's Items list the cell once it has bodies (a library cell with none isn't listed).
 * - The cell's assembly view places its own bodies (where they were modelled) next to an instance of PHR-T2 marked
 *   supplied with it: the parts list has no line for either; marked not supplied, PHR-T2 is a line.
 * - The file is assembly format v4 (instances with `body` / `supplied`); an older file is backed up first.
 * - `niulang.library.add` on the cell itself saves its 3D (both bodies and the housing) as its stored model; its
 *   symbol is kept; saving the library cell again keeps Niulang's files; the same 3D again changes nothing.
 *   The STEP is in the cell, `ZT-01/views/3d/imported/ZT-01-3d.step` (batch 36 f1, Niulang 0234's rule), never in
 *   the library's `models/`; another 3D replaces it, the earlier one going to the Qixi trash; a save from before f1 in
 *   `models/` goes to the trash too, and `models/` with it once empty.
 * - `models3d.add` (`add_model_file`) takes a library cell: the STEP becomes PHR-T2's 3D model; a Niulang-built model
 *   on a footprint is refused.
 * - Placed in another assembly, ZT-01's parts list says PHR-T2 is supplied with it, and it never contains itself.
 * - All of it with `_kb/ownership.md` in `mode: block` and Niulang's rules (batch 34 k2, Qixi Q0027): every write into
 *   the library cells is in its home.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bomOf, type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, loadLibrary, type Methods } from "@zhinu/core";
import { readLibraryFolderFiles } from "@zhinu/kb-host";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";
import { libraryCellMeta } from "./kb.ts";
import { withNiulangRules } from "./fixture.ts";

/** Batch 34 k2 (Qixi Q0027): the shipped rules with Niulang's kinds, in block mode, so a write into a library cell
 * outside its home would be refused and fail the test. */
const blockOwnership = (shipped: string) => {
  const t = withNiulangRules(shipped).replace(/^mode: warn$/m, "mode: block");
  if (!/^mode: block$/m.test(t) || !t.includes('"libraries/**/views/3d/**"')) throw new Error("the ownership file isn't in block mode with library homes");
  return t;
};

const ben: Actor = { kind: "human", id: "Ben" };
type S = Methods & NiulangSessionMethods;
const sketch = (w: number, h: number) => (({ id: _i, ...s }) => s)(rectangleSketch({ id: "x", width: w, height: h }));

/** A library names a cell's file without the ending of its folder; on the disk it has it (Qixi Q0578). */
const onDisk = (file: string) => file.replace("/", ".cell/");

describe("bomOf (Niulang 0229)", () => {
  it("leaves out the cell's own bodies and what comes with it; counts the rest by cell", () => {
    const cells: Record<string, { title: string; partNumber?: string }> = { screw: { title: "M3 screw", partNumber: "ISO 4762 M3x8" }, phr: { title: "PHR-T2" } };
    const b = bomOf("zt", [{ item: "zt", body: "zt-frame" }, { item: "zt", body: "zt-plunger" }, { item: "screw" }, { item: "screw" }, { item: "phr", supplied: true }], (c) => cells[c]);
    expect(b).toEqual({ lines: [{ cell: "screw", title: "M3 screw", qty: 2, partNumber: "ISO 4762 M3x8" }], supplied: [{ cell: "phr", title: "PHR-T2", qty: 1 }] });
  });
});

describe("libraryCellMeta", () => {
  it("reads a library cell's README identity as a Niulang cell (revision a number, board off)", () => {
    expect(libraryCellMeta({ id: "parts-zt-01", kind: "cell", schemaVersion: 3, library: "parts", name: "ZT-01", revision: 2, board: "off" })).toEqual({ library: "parts", meta: { id: "parts-zt-01", kind: "cell", schemaVersion: 3, library: "parts", name: "ZT-01", title: "ZT-01", revision: "r2" } });
    expect(libraryCellMeta({ id: "bracket", kind: "cell", schemaVersion: 3, title: "Bracket" })).toBeUndefined();
  });
});

describe("a library cell's 3D and assembly views, through the session", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "niulang-cache-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-libcells-"));
    for (const [p, t] of Object.entries(newKbFiles("Library cells test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), p === "_kb/ownership.md" ? blockOwnership(t) : t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // the server may still be writing its last file
  });

  it("models a bought part's bodies in its library cell, places them with the housing it comes with, and saves the 3D as its model", async () => {
    const b = await connectSession<S>(url, ben, WebSocket as never);
    try {
      await b.call("libraries.create", { name: "parts", title: "Parts" });
      const zt = (await b.call("libraries.addPart", { library: "parts", name: "ZT-01", description: "Made-up 5 V push solenoid (test part)", pins: [{ name: "1" }, { name: "2" }] })).cell;
      const phr = (await b.call("libraries.addPart", { library: "parts", name: "PHR-T2", description: "Made-up 2-pin plug housing (test part)", pins: [{ name: "1" }, { name: "2" }] })).cell;
      await b.call("libraries.addPart", { library: "parts", name: "R-NONE", pins: [{ name: "1" }, { name: "2" }] });
      const ztId = zt.id!, phrId = phr.id!;
      const ztDir = join(dir, "libraries", "parts", "ZT-01.cell");

      // Niulang takes the library cell's id: two bodies in the cell's own 3D view.
      await b.call("niulang.feature.add", { item: ztId, feature: { feature: "pad", title: "Frame", sketch: sketch(20, 12), length: 16 } as never });
      const plunger = await b.call("niulang.feature.add", { item: ztId, newBody: true, feature: { feature: "pad", title: "Plunger", sketch: sketch(4, 4), length: 30 } as never });
      expect(plunger.tree.body).not.toBe(`${ztId}-body`);
      await b.call("niulang.feature.add", { item: phrId, feature: { feature: "pad", title: "Housing", sketch: sketch(6, 4.5), length: 6 } as never });
      expect(existsSync(join(ztDir, "views", "3d", "3d.jsonl"))).toBe(true);
      const items = await b.call("niulang.items.list", {});
      expect(items.find((i) => i.id === ztId)!.dir).toBe("libraries/parts/ZT-01.cell"); // nothing made in a project
      expect(items.map((i) => i.id)).toEqual(expect.arrayContaining([ztId, phrId]));
      expect(items.some((i) => i.title === "R-NONE")).toBe(false); // no bodies: Zhinü's, not Niulang's
      const ztItem = items.find((i) => i.id === ztId)!;
      expect(ztItem.cellKind).toBe("mechanical");
      const bodies = (await b.call("niulang.item.get", { item: ztId })).bodies.map((x) => x.body.id);
      expect(bodies).toHaveLength(2);

      // The assembly view: its own bodies where they were modelled, and the housing supplied with it.
      const made = await b.call("niulang.assembly.create", { title: "ZT-01", id: ztId, parts: [{ body: "Frame" }, { body: plunger.tree.body }, { item: phrId, supplied: true }] });
      expect(made.text).toMatch(/Parts list: no lines of its own; supplied with it \(no lines\): PHR-T2 × 1/);
      const asmFile = join(ztDir, "views", "assembly", "assembly.jsonl");
      const lines = readFileSync(asmFile, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
      expect(lines[0]).toMatchObject({ kind: "assembly", schemaVersion: 5 });
      expect(lines.filter((l) => l.kind === "instance" && l.body).map((l) => l.cell)).toEqual([ztId, ztId]);
      expect(lines.find((l) => l.kind === "instance" && l.cell === phrId)).toMatchObject({ supplied: true });
      const v = await b.call("niulang.assembly.get", { item: ztId });
      expect(v.item.cellKind).toBe("assembly");
      expect(v.instances.filter((i) => i.body).map((i) => i.view.bodies.length)).toEqual([1, 1]);
      expect(v.instances.find((i) => i.body === plunger.tree.body)!.transform.translate).toEqual([0, 0, 0]);
      expect(v.instances.filter((i) => i.body).map((i) => i.alias).sort()).toEqual(["Frame", "Plunger"]);
      expect(v.bom).toEqual({ lines: [], supplied: [{ cell: phrId, title: "PHR-T2", qty: 1 }] });
      expect(v.item.children).toHaveLength(1); // never itself
      expect(v.item.children[0]).toMatchObject({ cell: phrId, qty: 1, supplied: true }); // (the session also sends the old `item` one more version)
      await expect(b.call("niulang.assembly.add", { assembly: ztId, body: "Frame" })).rejects.toThrow(/placed already/);
      await expect(b.call("niulang.assembly.add", { assembly: ztId, item: ztId })).rejects.toThrow(/can't contain itself/);
      await expect(b.call("niulang.assembly.supplied", { assembly: ztId, instance: "Frame", supplied: true })).rejects.toThrow(/own bodies/);
      // Bought on its own, it is a line; supplied again, it isn't.
      const own = await b.call("niulang.assembly.supplied", { assembly: ztId, instance: phrId, supplied: false });
      expect(own.text).toMatch(/Parts list: 1 line: PHR-T2 × 1/);
      await b.call("niulang.assembly.supplied", { assembly: ztId, instance: phrId, supplied: true });
      expect((await b.call("niulang.mates.get", { assembly: ztId })).mates).toEqual([]);

      // Saved as the cell's 3D model: the whole thing, its symbol kept, Niulang's files kept by the library's own save.
      const saved = await b.call("niulang.library.add", { item: ztId });
      expect(saved).toMatchObject({ library: "parts", cell: "ZT-01", revised: true });
      const lib = () => loadLibrary(readLibraryFolderFiles(join(dir, "libraries", "parts")));
      const cell = lib().cells["ZT-01"]!;
      expect(cell.symbol.pins).toHaveLength(2);
      const stored = cell.views.model3d!.stored!;
      // In the cell (batch 36 f1, Niulang 0234's rule), never the library's shared models/.
      expect(stored.file).toBe("ZT-01/views/3d/imported/ZT-01-3d.step");
      expect(existsSync(join(dir, "libraries", "parts", "models"))).toBe(false);
      const step = readFileSync(join(dir, "libraries", "parts", onDisk(stored.file)), "utf8");
      expect(step).toMatch(/^ISO-10303-21/);
      expect((step.match(/PRODUCT\('/g) ?? []).length).toBeGreaterThanOrEqual(3); // frame, plunger, housing
      const out = await b.call("libraries.output", { library: "parts", cell: "ZT-01" });
      expect(out.model3d).toMatchObject({ source: "stored", file: `libraries/parts/${onDisk(stored.file)}` });
      expect(existsSync(join(ztDir, "views", "3d", "3d.jsonl"))).toBe(true);
      expect(existsSync(asmFile)).toBe(true);
      const again = await b.call("niulang.library.add", { item: ztId });
      expect(again).toMatchObject({ revised: false });
      expect(again.text).toMatch(/unchanged/);
      // Another 3D (a colour set): it replaces the first in the cell, the first going to the Qixi trash (restorable).
      const trashOf = (rel: string) => (existsSync(join(dir, "_kb", "local", "trash")) ? readdirSync(join(dir, "_kb", "local", "trash")) : []).filter((n) => existsSync(join(dir, "_kb", "local", "trash", n, "files", rel)));
      const ztStepRel = `libraries/parts/${onDisk(stored.file)}`;
      const first = readFileSync(join(dir, ztStepRel), "utf8");
      await b.call("niulang.colour.set", { item: ztId, colour: "red" });
      const second = await b.call("niulang.library.add", { item: ztId });
      expect(second).toMatchObject({ revised: true, revision: saved.revision + 1 });
      expect(second.text).toMatch(/earlier one is in the trash/);
      expect(lib().cells["ZT-01"]!.views.model3d!.stored).toMatchObject({ file: stored.file });
      expect(lib().cells["ZT-01"]!.views.model3d!.stored!.hash).not.toBe(stored.hash);
      expect(readFileSync(join(dir, ztStepRel), "utf8")).not.toBe(first);
      const t1 = trashOf(ztStepRel);
      expect(t1).toHaveLength(1);
      expect(readFileSync(join(dir, "_kb", "local", "trash", t1[0]!, "files", ztStepRel), "utf8")).toBe(first);
      expect(existsSync(join(dir, "libraries", "parts", "models"))).toBe(false);
      // The Library view's 3D reads the new one.
      expect((await b.call("libraries.output", { library: "parts", cell: "ZT-01" })).model3d).toMatchObject({ source: "stored", file: ztStepRel });
      // A save from before f1 (`models/ZT-01-3d-<hash>.step`): the next save goes into the cell, the old file to the
      // trash, and models/ goes when that leaves it empty.
      const oldRel = "models/ZT-01-3d-0badc0de.step";
      mkdirSync(join(dir, "libraries", "parts", "models"), { recursive: true });
      writeFileSync(join(dir, "libraries", "parts", oldRel), first);
      const c0 = JSON.parse(JSON.stringify(lib().cells["ZT-01"]));
      await b.call("libraries.putCell", { library: "parts", cell: { ...c0, views: { ...c0.views, model3d: { stored: { file: oldRel, hash: "0badc0de0badc0de" } } } } });
      expect(lib().cells["ZT-01"]!.views.model3d!.stored!.file).toBe(oldRel);
      const third = await b.call("niulang.library.add", { item: ztId });
      expect(third).toMatchObject({ revised: true });
      expect(lib().cells["ZT-01"]!.views.model3d!.stored!.file).toBe(stored.file);
      expect(trashOf(`libraries/parts/${oldRel}`)).toHaveLength(1);
      expect(trashOf(ztStepRel)).toHaveLength(2); // the in-cell one it replaced too
      expect(existsSync(join(dir, "libraries", "parts", "models"))).toBe(false);
      // Review A: a stored file naming something outside models/ (`..`, a library file someone else wrote) is never moved.
      const sentinel = join(dir, "libraries", "parts", "keep-me.step");
      writeFileSync(sentinel, first);
      const c1 = JSON.parse(JSON.stringify(lib().cells["ZT-01"]));
      await b.call("libraries.putCell", { library: "parts", cell: { ...c1, views: { ...c1.views, model3d: { stored: { file: "models/ZT-01-x/../../keep-me.step", hash: "0badc0de0badc0de" } } } } });
      await b.call("niulang.colour.set", { item: ztId, colour: "blue" });
      expect(await b.call("niulang.library.add", { item: ztId })).toMatchObject({ revised: true });
      expect(lib().cells["ZT-01"]!.views.model3d!.stored!.file).toBe(stored.file);
      expect(readFileSync(sentinel, "utf8")).toBe(first);
      rmSync(sentinel);
      await b.call("niulang.colour.set", { item: ztId, colour: null });
      // A Zhinü save of the cell (a description changed) leaves Niulang's views alone.
      await b.call("libraries.putCell", { library: "parts", cell: { ...JSON.parse(JSON.stringify(lib().cells["ZT-01"])), description: "Made-up push solenoid, 5 V (test part)" } });
      expect(existsSync(join(ztDir, "views", "3d", "3d.jsonl"))).toBe(true);
      expect(existsSync(asmFile)).toBe(true);
      expect((await b.call("niulang.assembly.get", { item: ztId })).instances).toHaveLength(3);

      // add_model_file takes a library cell: a STEP built in Niulang becomes PHR-T2's 3D model; not a footprint's.
      const exp = await b.call("niulang.export.mesh", { item: phrId, format: "step" });
      const src = { kind: "niulang-from-datasheet" as const, note: "made-up test part" };
      await expect(b.call("models3d.add", { footprint: "Connector_JST:JST_PH_B2B-PH-K_1x02_P2.00mm_Vertical", name: "phr.step", path: exp.file, source: src })).rejects.toThrow(/belongs to its library cell/);
      const rec = await b.call("models3d.add", { cell: phrId, name: "phr.step", path: exp.file, source: src });
      expect(rec).toMatchObject({ reused: false, record: { source: { kind: "niulang-from-datasheet" }, status: "candidate" } });
      expect(lib().cells["PHR-T2"]!.views.model3d!.stored!.file).toBe(rec.record.file.replace("libraries/parts/", "").replace(".cell/", "/"));
      expect(JSON.parse(readFileSync(join(dir, "libraries", "parts", "PHR-T2.cell", "views", "3d", "model3d-source.json"), "utf8"))).toMatchObject({ source: { kind: "niulang-from-datasheet" } });
      expect((await b.call("models3d.add", { cell: phrId, name: "phr.step", path: exp.file, source: src })).reused).toBe(true);
      // Niulang 0234 (kbSchemaVersion 16): the STEP lives in the cell, never in the library's shared models/.
      expect(rec.record.file).toBe("libraries/parts/PHR-T2.cell/views/3d/imported/PHR-T2.step");
      expect(lib().cells["PHR-T2"]!.views.model3d!.stored!.hash).toBe(rec.record.sha256.slice(0, 16));
      // Another STEP for the cell: the earlier one goes to the Qixi trash (restorable), never overwritten.
      const other = await b.call("models3d.add", { cell: phrId, name: "other.step", path: join(dir, "libraries", "parts", onDisk(lib().cells["ZT-01"]!.views.model3d!.stored!.file)), source: src });
      expect(other.record.file).toBe(rec.record.file);
      const trashed = readdirSync(join(dir, "_kb", "local", "trash")).filter((n) => existsSync(join(dir, "_kb", "local", "trash", n, "files", "libraries", "parts", "PHR-T2.cell", "views", "3d", "imported", "PHR-T2.step")));
      expect(trashed).toHaveLength(1);
      expect(readFileSync(join(dir, "_kb", "local", "trash", trashed[0]!, "files", rec.record.file), "utf8")).toBe(readFileSync(exp.file.startsWith("/") ? exp.file : join(dir, exp.file), "utf8"));
      // And back (the test goes on with PHR-T2's own model).
      expect((await b.call("models3d.add", { cell: phrId, name: "phr.step", path: exp.file, source: src })).reused).toBe(false);
      await expect(b.call("models3d.add", { cell: "parts-nothing", name: "x.step", path: exp.file, source: src })).rejects.toThrow(/no library cell parts-nothing/);

      // A cell made in Zhinü taking a project part's STEP as it came (no feature tree): in the cell too (batch 36 f1),
      // and another such part replaces it, the first going to the trash. R-NONE has no 3D of its own.
      const stepData = (rel: string) => readFileSync(rel.startsWith("/") ? rel : join(dir, rel)).toString("base64");
      const boughtA = await b.call("niulang.step.import", { title: "Bought A", file: "bought-a.step", data: stepData(exp.file) });
      const inA = await b.call("niulang.library.add", { item: boughtA.item, library: "parts", cell: "R-NONE" });
      expect(inA).toMatchObject({ revised: true });
      const rnone = () => lib().cells["R-NONE"]!.views.model3d!.stored!;
      expect(rnone().file).toBe("R-NONE/views/3d/imported/R-NONE-3d.step");
      expect(lib().cells["R-NONE"]!.symbol.pins).toHaveLength(2);
      expect(existsSync(join(dir, "libraries", "parts", "models"))).toBe(false);
      const rnoneRel = `libraries/parts/${onDisk(rnone().file)}`;
      const aText = readFileSync(join(dir, rnoneRel), "utf8");
      expect((await b.call("niulang.library.add", { item: boughtA.item, library: "parts", cell: "R-NONE" })).revised).toBe(false);
      const boughtB = await b.call("niulang.step.import", { title: "Bought B", file: "bought-b.step", data: stepData(ztStepRel) });
      await b.call("niulang.library.add", { item: boughtB.item, library: "parts", cell: "R-NONE" });
      expect(rnone().file).toBe("R-NONE/views/3d/imported/R-NONE-3d.step");
      expect(readFileSync(join(dir, rnoneRel), "utf8")).not.toBe(aText);
      const tA = trashOf(rnoneRel);
      expect(tA).toHaveLength(1);
      expect(readFileSync(join(dir, "_kb", "local", "trash", tA[0]!, "files", rnoneRel), "utf8")).toBe(aText);
      expect(existsSync(join(dir, "libraries", "parts", "models"))).toBe(false);

      // Placed in a rig of the project's own: ZT-01 is one line; PHR-T2 comes with it.
      const rig = await b.call("niulang.assembly.create", { title: "Test rig", parts: [{ item: ztId }] });
      const rv = await b.call("niulang.assembly.get", { item: rig.item.id });
      expect(rv.bom!.lines).toEqual([{ cell: ztId, title: "ZT-01", qty: 1 }]);

      // The agent's tools say the same.
      expect(NIULANG_TOOLS.map((t) => t.name)).toContain("niulang_assembly_supplied");
    } finally {
      b.close();
    }
  }, 240_000);
});
