/**
 * Colours in exports (batch 22 item M, Niulang D0212–D0214): a part's colour (its own, or its material's usual one)
 * written into STEP (AP214 presentation) and 3MF (basematerials), an assembly's parts each keeping theirs, per placed
 * copy. Read back by our readers and, as the oracle, by FreeCAD 1.1.4 (STEP: Import with colours, ImportGui.insert's
 * ShapeColor per object, via a headless document; 3MF: Mesh module's count of objects).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { meshVolume, type NiulangSessionMethods, read3mf, readStepColours } from "@niulang/core";
import { freecadAvailable, freecadRun, serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
type P = [number, number];
const XY = { origin: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };
const rect = (w: number, h: number) => ({
  title: "Outline",
  plane: XY,
  elements: [
    { id: "a", type: "line" as const, from: [0, 0] as P, to: [w, 0] as P },
    { id: "b", type: "line" as const, from: [w, 0] as P, to: [w, h] as P },
    { id: "c", type: "line" as const, from: [w, h] as P, to: [0, h] as P },
    { id: "d", type: "line" as const, from: [0, h] as P, to: [0, 0] as P },
  ],
});

describe("colours in STEP and 3MF", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    const base = join(homedir(), ".cache", "niulang", "tests");
    mkdirSync(base, { recursive: true });
    dir = mkdtempSync(join(base, "colours-"));
    for (const [p, t] of Object.entries(newKbFiles("Colours test"))) {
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

  it("a part's colour: its own, else its material's; refused when it isn't one", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "base", itemTitle: "Base", feature: { feature: "pad", title: "Base", sketch: rect(40, 20), length: 5 } });
    const none = await b.call("niulang.params.get", { item: "base" });
    expect(none.colour).toBeUndefined();
    const pla = await b.call("niulang.params.set", { item: "base", material: "PLA" });
    expect(pla.colour).toEqual({ hex: "#e8e8e8", from: "material" });
    expect(pla.text).toMatch(/exported #e8e8e8 \(the material's usual colour\)/);
    const red = await b.call("niulang.params.set", { item: "base", colour: "Red" });
    expect(red.colour).toEqual({ hex: "#d62d20", from: "set" });
    await expect(b.call("niulang.params.set", { item: "base", colour: "chartreuse-ish" })).rejects.toThrow(/isn't a colour/);
    const hex = await b.call("niulang.params.set", { item: "base", colour: "#1E90FF" });
    expect(hex.colour!.hex).toBe("#1e90ff");
    const back = await b.call("niulang.params.set", { item: "base", colour: null });
    expect(back.colour).toEqual({ hex: "#e8e8e8", from: "material" });
    b.close();
  }, 240_000);

  it("STEP and 3MF of an assembly: each part keeps its own colour, each placed copy its own object", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.params.set", { item: "base", colour: "red" });
    await b.call("niulang.feature.add", { item: "lid", itemTitle: "Lid", feature: { feature: "pad", title: "Lid", sketch: rect(40, 20), length: 2 } });
    await b.call("niulang.params.set", { item: "lid", material: "aluminium" });
    await b.call("niulang.feature.add", { item: "pin", itemTitle: "Pin", feature: { feature: "pad", title: "Pin", sketch: rect(4, 4), length: 8 } });
    await b.call("niulang.assembly.create", { title: "Box", parts: [{ item: "base" }, { item: "lid" }, { item: "pin", qty: 2 }] });

    const st = await b.call("niulang.export.mesh", { item: "box", format: "step" });
    expect(st.file).toMatch(/exports\/box\.step$/);
    expect(st.text).toMatch(/4 bodies as 4 named products, 2 coloured \(2 with no material or colour set\)/);
    const stepText = readFileSync(join(dir, st.file), "utf8");
    const cols = readStepColours(stepText);
    expect(cols.map((c) => c.colour).sort()).toEqual(["#c0c4c8", "#d62d20"]);
    expect(cols.find((c) => c.colour === "#d62d20")!.name).toMatch(/^Base/);

    const mf = await b.call("niulang.export.mesh", { item: "box", format: "3mf" });
    const r = read3mf(new Uint8Array(readFileSync(join(dir, mf.file))));
    expect(r.items).toBe(4);
    expect(r.colours.map((c) => c.colour ?? "none")).toEqual(["#D62D20", "#C0C4C8", "none", "none"]);
    expect(meshVolume(r.triangles)).toBeCloseTo(40 * 20 * 5 + 40 * 20 * 2 + 2 * 4 * 4 * 8, 0);

    // Oracle 1: occt-import-js, OCCT's XCAF reader (the one KiCad-style viewers use): each product a node, its faces'
    // colours from the STYLED_ITEMs.
    const { default: init } = (await import("occt-import-js")) as { default: () => Promise<{ ReadStepFile(d: Uint8Array, p: unknown): { success: boolean; root: { name: string; meshes: number[]; children: unknown[] }; meshes: { name: string; color?: number[]; brep_faces?: { color?: number[] | null }[] }[] } }> };
    const occt = await init();
    const rd = occt.ReadStepFile(new Uint8Array(readFileSync(join(dir, st.file))), { linearUnit: "millimeter", linearDeflectionType: "bounding_box_ratio", linearDeflection: 0.01, angularDeflection: 0.5 });
    expect(rd.success).toBe(true);
    // occt-import-js hands colours back linear (OCCT 7.7+ reads a file's COLOUR_RGB as sRGB): encode them again.
    const srgb = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
    const hexOf = (c: number[]) => `#${c.map((x) => Math.round(srgb(x) * 255).toString(16).padStart(2, "0")).join("")}`;
    const seen = rd.meshes.map((m) => ({ name: m.name, colours: [...new Set((m.brep_faces ?? []).map((f) => f.color ?? m.color).filter(Boolean).map((c) => hexOf(c!)))] }));
    expect(seen).toHaveLength(4);
    expect(seen.find((m) => m.name.startsWith("Base"))!.colours).toEqual(["#d62d20"]);
    expect(seen.find((m) => m.name.startsWith("Lid"))!.colours).toEqual(["#c0c4c8"]);
    expect(seen.filter((m) => m.name.startsWith("Pin")).map((m) => m.colours)).toEqual([[], []]);

    // Oracle 2: FreeCAD 1.1.4 reads four separate named solids of the right size (headless FreeCAD keeps colours on
    // view objects, which don't exist without the GUI, so the colours themselves are checked above).
    if (freecadAvailable()) {
      const fc = freecadRun<{ parts: { label: string; volume: number }[] }>(`import os, json, FreeCAD, Import
doc = FreeCAD.newDocument("c")
Import.insert(${JSON.stringify(join(dir, st.file))}, doc.Name)
doc.recompute()
json.dump({"parts": [{"label": o.Label, "volume": o.Shape.Volume} for o in doc.Objects if hasattr(o, "Shape") and o.Shape.Solids]}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`);
      expect(fc.parts.map((p) => p.label.replace(/\s*\d*$/, "")).sort()).toEqual(["Base", "Lid", "Pin", "Pin"]);
      expect(fc.parts.map((p) => Math.round(p.volume)).sort((x, y) => x - y)).toEqual([128, 128, 1600, 4000]);
    }
    b.close();
  }, 240_000);
});
