import { describe, expect, it } from "vitest";
import { isCanonicalJsonl, jsonlConflicts, mergeJsonl } from "./jsonl.ts";
import { buildIndex, planWrite, type FileEntry } from "./index.ts";
import { ASSEMBLY_SPEC, decode3d, decodeAssembly, encode3d, encodeAssembly, stableOrders, THREE_D_SPEC, upgradeAssemblyText, view3dFileFor } from "./view-3d.ts";

// e18 / Niulang 0226: 3d.jsonl and assembly.jsonl on Q0011's writer.
const prov = { origin: "ai", by: "claude-opus-5-5", model: "claude-opus-5-5", on_behalf_of: "Ben", date: "2026-11-29T00:22:55.318Z", verification: { level: "unverified" } };
const pad = { id: "p-pad-1", kind: "feature", feature: "pad", sketch: "s-1", length: 60, title: "Body", typeName: "Pad 1", body: "p-body", schemaVersion: 3, reasons: [], about: [{ subject: "body:p-body" }], provenance: prov };
const pocket = { id: "p-pocket-1", kind: "feature", feature: "pocket", sketch: "s-2", length: 55, title: "Bore", typeName: "Pocket 1", body: "p-body", schemaVersion: 3, reasons: [], about: [], provenance: prov };
const tree = { id: "tree-p-body", kind: "body-tree", schemaVersion: 3, body: "p-body", bodyKind: "brep", history: true, features: ["p-pad-1", "p-pocket-1"], result: { status: "ok", volume: 25132.7 }, about: [], provenance: prov };
const params = { id: "params-p", kind: "parameters", schemaVersion: 1, item: "p", parameters: [{ name: "d", value: 30 }], about: [{ subject: "cell:p" }], provenance: prov };
const sketch = { id: "s-1", kind: "sketch", schemaVersion: 3, title: "Outline", plane: { xDir: [1, 0, 0], origin: [0, 0, 0], normal: [0, 0, 1] }, elements: [], constraints: [], external: [], provenance: prov };
const ref = { id: "ref-p-1", kind: "named-ref", is: { ref: "ref-p-1" }, name: "End face", aliases: [], body: "p-body", role: "other", geometry: { type: "plane", origin: [0, 0, 60], normal: [0, 0, 1] }, faces: [{ surface: "plane", area: 706.86, centroid: [0, 0, 60], normal: [0, 0, 1] }], provenance: prov };

describe("3d.jsonl (e18)", () => {
  it("puts the parameters and each body's feature order in the header, the rest one per line sorted by id", () => {
    const { text, results } = encode3d([ref, pocket, tree, sketch, pad, params]);
    const lines = text.trimEnd().split("\n");
    const header = JSON.parse(lines[0]!);
    expect(header).toMatchObject({ kind: "3d", schemaVersion: 2, unit: "mm", parameters: { id: "params-p", item: "p" }, bodies: { "p-body": { id: "tree-p-body", features: ["p-pad-1", "p-pocket-1"] } } });
    expect(header.bodies["p-body"].result).toBeUndefined();
    expect(results).toEqual({ "p-body": { status: "ok", volume: 25132.7 } });
    expect(lines.slice(1).map((l) => JSON.parse(l).id)).toEqual(["p-pad-1", "p-pocket-1", "ref-p-1", "s-1"]);
    // Provenance on the line (Q0011), unverified and default fields left out.
    const line = JSON.parse(lines[1]!);
    expect(line.prov).toEqual({ by: "claude-opus-5-5", for: "Ben", at: "2026-11-29T00:22:55.318Z", model: "claude-opus-5-5", origin: "ai" });
    expect(Object.keys(line).at(-1)).toBe("prov");
    expect(JSON.parse(lines[3]!).aliases).toBeUndefined();
  });

  it("reads back what it wrote, and writes it again the same (no diff)", () => {
    const { text, results } = encode3d([ref, pocket, tree, sketch, pad, params]);
    const back = decode3d(text, results);
    expect(back.nodes["tree-p-body"]).toEqual(tree);
    expect(back.nodes["ref-p-1"]).toEqual(ref);
    expect(back.nodes["p-pad-1"]).toEqual(pad);
    expect(back.nodes["params-p"]).toEqual(params);
    expect(encode3d(Object.values(back.nodes)).text).toBe(text);
  });

  it("refuses a unit or a version it doesn't read", () => {
    expect(() => decode3d('{"kind":"3d","schemaVersion":2,"unit":"in"}\n')).toThrow(/unit "in"/);
    expect(() => decode3d('{"kind":"3d","schemaVersion":9,"unit":"mm"}\n')).toThrow(/newer/);
  });

  it("merges two branches changing different features' values; two inserts into one body are one conflict", () => {
    const base = encode3d([pad, pocket, tree]).text;
    const ours = encode3d([{ ...pad, length: 61 }, pocket, tree]).text;
    const theirs = encode3d([pad, { ...pocket, length: 50 }, tree]).text;
    const m = mergeJsonl(base, ours, theirs, THREE_D_SPEC, { now: "2026-12-06T00:00:00Z" })!;
    expect(m.conflicts).toEqual([]);
    const merged = decode3d(m.text).nodes;
    expect(merged["p-pad-1"]!.length).toBe(61);
    expect(merged["p-pocket-1"]!.length).toBe(50);

    const fillet = { ...pocket, id: "p-fillet-1", feature: "fillet", title: "Fillet" };
    const chamfer = { ...pocket, id: "p-chamfer-1", feature: "chamfer", title: "Chamfer" };
    const a = encode3d([pad, pocket, fillet, { ...tree, features: ["p-pad-1", "p-fillet-1", "p-pocket-1"] }]).text;
    const b = encode3d([pad, pocket, chamfer, { ...tree, features: ["p-pad-1", "p-pocket-1", "p-chamfer-1"] }]).text;
    const c = mergeJsonl(base, a, b, THREE_D_SPEC, { now: "2026-12-06T00:00:00Z" })!;
    expect(c.conflicts.length).toBe(1);
    const recs = jsonlConflicts(c.text, THREE_D_SPEC);
    expect(recs[0]!.fields[0]!.path).toEqual(["bodies", "p-body", "features"]);
    // The file still reads (ours kept, the conflict returned apart for the Before / After card).
    const d = decode3d(c.text);
    expect(d.nodes["tree-p-body"]!.features).toEqual(["p-pad-1", "p-fillet-1", "p-pocket-1"]);
    expect(d.conflicts.length).toBe(1);
  });
});

describe("assembly.jsonl (e18)", () => {
  const asm = {
    id: "asm-a", kind: "assembly", schemaVersion: 1, provenance: prov,
    instances: [
      { id: "rod", item: "rod", alias: "Piston", transform: { translate: [0, 0, 10], rotate: [0, 0, 0, 1] } },
      { id: "cyl", item: "cyl", alias: "Cylinder", transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] } },
    ],
  };
  const mate = { id: "mate-a-1", kind: "mate", schemaVersion: 2, mate: "concentric", title: "Rod in bore", a: { instance: "rod", ref: "ref:r1" }, b: { instance: "cyl", ref: "ref:c1" }, state: "kept", provenance: prov };
  const drive = { id: "drive-a-1", kind: "drive-limits", schemaVersion: 1, joint: "mate:mate-a-1", min: 0, max: 25, about: [{ item: "a" }], provenance: prov };

  it("names each instance's cell by id (the old words go on disk), with the assembly's id in its line id", () => {
    const text = encodeAssembly([drive, mate, asm]);
    const lines = text.trimEnd().split("\n").map((l) => JSON.parse(l));
    expect(lines[0]).toMatchObject({ kind: "assembly", schemaVersion: 5, unit: "mm", assembly: "asm-a" });
    expect(lines[1]).toEqual({ id: "asm-a.cyl", kind: "instance", cell: "cyl", name: "Cylinder", order: 1 });
    expect(lines[2]).toMatchObject({ id: "asm-a.rod", kind: "instance", cell: "rod", name: "Piston", transform: { translate: [0, 0, 10], rotate: [0, 0, 0, 1] } });
    expect(lines[2].order).toBeUndefined(); // the first (it stays put when mates solve): 0, left out
    expect(lines.map((l) => l.id).slice(1)).toEqual(["asm-a.cyl", "asm-a.rod", "drive-a-1", "mate-a-1"]);
  });

  it("reads back what it wrote, and writes it again the same", () => {
    const text = encodeAssembly([drive, mate, asm]);
    const back = decodeAssembly(text);
    expect(back.nodes["asm-a"]).toEqual(asm); // instances in their order, not the lines' (sorted by id)
    expect(back.nodes["mate-a-1"]).toEqual(mate);
    expect(encodeAssembly(Object.values(back.nodes))).toBe(text);
  });

  it("v3 (Q0025): a cable route is a line like a mate, read back as written; a v2 file upgrades by its header only, once", () => {
    const route = { id: "asm-a.route-w1", kind: "route", schemaVersion: 1, title: "W1 leads", cable: "w1", ends: [{ id: "J1", at: { instance: "rod", ref: "ref:r1" } }, { id: "J2", point: [0, 0, 50] }], points: [], branches: [{ id: "b1", path: ["J1", "J2"] }], bendRadius: 12, about: [], provenance: prov };
    const text = encodeAssembly([asm, route]);
    const line = text.trimEnd().split("\n").map((l) => JSON.parse(l)).find((l) => l.kind === "route");
    expect(Object.keys(line)).toEqual(["id", "kind", "title", "cable", "ends", "branches", "bendRadius", "prov"]); // defaults left out
    expect(decodeAssembly(text).nodes["asm-a.route-w1"]).toEqual({ ...route, state: "kept" }); // v2 lines (batch 33 n2): kept unless said
    // A v2 line keeps its state and length proposal; "kept" is left out like any default.
    const v2line = { ...route, id: "asm-a.route-w2", schemaVersion: 2, state: "proposed", lengthProposal: { cable: "w1", proposed: 320, value: "320 mm", needed: 312, from: "a", level: "warn", text: "t", state: "proposed", by: "claude-opus-5-5", at: "2026-12-12T00:00:00Z" } };
    const text2 = encodeAssembly([asm, v2line]);
    expect(decodeAssembly(text2).nodes["asm-a.route-w2"]).toEqual(v2line);
    expect(encodeAssembly([asm, { ...v2line, state: "kept" }])).not.toMatch(/"state":"kept"/);
    const v2 = text.replace('"schemaVersion":5', '"schemaVersion":2').replace(/\n\{"id":"asm-a\.route-w1".*\n/, "\n");
    const up = upgradeAssemblyText(v2);
    expect(up).toMatchObject({ changed: true, from: 2 });
    expect(up.text).toBe(encodeAssembly([asm]));
    expect(upgradeAssemblyText(up.text)).toEqual({ text: up.text, changed: false, from: 5 });
    expect(() => upgradeAssemblyText(v2.replace('"schemaVersion":2', '"schemaVersion":6'))).toThrow(/newer than this build reads/);
  });

  it("v5 (Niulang 0243): a v1 mate line comes up to v2 with the header, or on reading; new mate fields and poses read back as written", () => {
    const text = encodeAssembly([drive, mate, asm]);
    const v4 = text.replace('"schemaVersion":5', '"schemaVersion":4').split("\n").map((l) => (l.includes('"kind":"mate"') ? l.replace('"schemaVersion":2', '"schemaVersion":1') : l)).join("\n");
    expect(v4).not.toBe(text);
    expect(upgradeAssemblyText(v4)).toEqual({ text, changed: true, from: 4 });
    expect(decodeAssembly(v4).nodes["mate-a-1"]).toEqual(mate);
    expect(decodeAssembly(v4).nodes["drive-a-1"]).toEqual(drive); // only mates have a new version
    const gear = { ...mate, id: "mate-a-2", mate: "gear", ratio: [20, 40], phase: 0.25 };
    const width = { ...mate, id: "mate-a-3", mate: "width", a2: { instance: "rod", ref: "ref:r2" }, b2: { instance: "cyl", ref: "ref:c2" } };
    const posed = { ...asm, instances: asm.instances.map((i) => (i.id === "cyl" ? { ...i, poses: { "gear-a": { translate: [1, 2, 3], rotate: [0, 0, 0, 1] } } } : i)) };
    const back = decodeAssembly(encodeAssembly([gear, width, posed]));
    expect(back.nodes["mate-a-2"]).toEqual(gear);
    expect(back.nodes["mate-a-3"]).toEqual(width);
    expect(back.nodes["asm-a"]).toEqual(posed);
  });

  it("v4 (Niulang 0229): an instance of the cell's own body and one supplied with it read back as written; a v3 file upgrades by its header only, once", () => {
    const own = { id: "asm-a", kind: "assembly", schemaVersion: 1, instances: [{ id: "frame", item: "parts-zt-01", alias: "Frame", body: "parts-zt-01-body", transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] } }, { id: "housing", item: "parts-phr", alias: "Housing", supplied: true, transform: { translate: [5, 0, 0], rotate: [0, 0, 0, 1] } }], provenance: prov };
    const text = encodeAssembly([own]);
    const lines = text.trimEnd().split("\n").map((l) => JSON.parse(l));
    expect(lines[0]).toMatchObject({ schemaVersion: 5 });
    expect(Object.keys(lines.find((l) => l.id === "asm-a.frame"))).toEqual(["id", "kind", "cell", "body", "name"]); // where it was modelled: no order or transform
    expect(Object.keys(lines.find((l) => l.id === "asm-a.housing"))).toEqual(["id", "kind", "cell", "name", "supplied", "order", "transform"]);
    expect(decodeAssembly(text).nodes["asm-a"]).toEqual(own);
    const v3 = text.replace('"schemaVersion":5', '"schemaVersion":3');
    const up = upgradeAssemblyText(v3);
    expect(up).toMatchObject({ changed: true, from: 3 });
    expect(up.text).toBe(text);
    expect(upgradeAssemblyText(up.text).changed).toBe(false);
  });

  it("says which view file an old map file went to", () => {
    expect(view3dFileFor("features.json")).toBe("3d.jsonl");
    expect(view3dFileFor("mates.json")).toBe("assembly.jsonl");
    expect(view3dFileFor("measurements.json")).toBeUndefined();
  });
});

describe("writing a node into a Q0011 object file (planWrite, e18)", () => {
  const ix = async (files: Record<string, string>) => {
    const entries: FileEntry[] = Object.entries(files).map(([path, t]) => ({ path, size: t.length, stamp: `${t.length}:${t}` }));
    return buildIndex(entries, async (p) => files[p]!, { kb: { format: "zhinu-kb", kbSchemaVersion: 7 } });
  };
  const f = "p/views/3d/3d.jsonl";
  const text = encode3d([pad, pocket, tree]).text;

  it("replaces a line by id, or adds one, and writes the file canonically", async () => {
    const index = await ix({ [f]: text });
    const p = planWrite(index, { path: f, node: {} }, { ...pocket, length: 50 }, text);
    expect(p.ok && p.created).toBe(false);
    if (!p.ok) throw new Error(p.reason);
    expect(decode3d(p.text).nodes["p-pocket-1"]!.length).toBe(50);
    expect(isCanonicalJsonl(p.text, THREE_D_SPEC)).toBe(true);
    const added = planWrite(index, { path: f, node: {} }, { id: "p-fillet-1", kind: "feature", feature: "fillet", body: "p-body" }, text);
    expect(added.ok && Object.keys(decode3d(added.text).nodes)).toContain("p-fillet-1");
  });

  it("refuses a conflict record, and leaves other .jsonl files append-only logs", async () => {
    const index = await ix({ [f]: text, "u/log.jsonl": '{"id":"l1","kind":"rework"}\n' });
    expect(planWrite(index, { path: f, node: {} }, { id: "conflict:p-pad-1", kind: "conflict" }, text)).toMatchObject({ ok: false });
    expect(planWrite(index, { path: "u/log.jsonl", node: {} }, { id: "l1", kind: "repair" }, '{"id":"l1","kind":"rework"}\n')).toMatchObject({ ok: false });
  });
});

const asm = () => ({ id: "asm-x", kind: "assembly", schemaVersion: 1, provenance: prov, instances: [] as unknown[] });

describe("review of e18: merges that must not conflict", () => {
  const now = { now: "2026-12-07T00:00:00Z" };
  it("one side reorders a body's features, the other sets its tip: no conflict (the tree's prov merges like a line's)", () => {
    const base = encode3d([pad, pocket, tree]).text;
    const ours = encode3d([pad, pocket, { ...tree, features: ["p-pocket-1", "p-pad-1"], provenance: { ...prov, date: "2026-12-07T01:00:00Z" } }]).text;
    const theirs = encode3d([pad, pocket, { ...tree, tip: "p-pad-1", provenance: { ...prov, date: "2026-12-07T02:00:00Z" } }]).text;
    const m = mergeJsonl(base, ours, theirs, THREE_D_SPEC, now)!;
    expect(m.conflicts).toEqual([]);
    const t = decode3d(m.text).nodes["tree-p-body"]!;
    expect(t).toMatchObject({ features: ["p-pocket-1", "p-pad-1"], tip: "p-pad-1" });
    expect((t.provenance as { date: string }).date).toBe("2026-12-07T02:00:00Z"); // the later
  });

  it("two people change different parameters (and add one each): no conflict, order kept", () => {
    const table = (ps: { name: string; expr: string }[], date = prov.date) => ({ ...params, parameters: ps, provenance: { ...prov, date } });
    const p0 = [{ name: "d", expr: "30 mm" }, { name: "h", expr: "60 mm" }, { name: "w", expr: "5 mm" }];
    const base = encode3d([pad, table(p0)]).text;
    const ours = encode3d([pad, table([{ name: "d", expr: "32 mm" }, p0[1]!, p0[2]!, { name: "a", expr: "1 mm" }], "2026-12-07T01:00:00Z")], { prev: base }).text;
    const theirs = encode3d([pad, table([p0[0]!, p0[1]!, { name: "w", expr: "6 mm" }, { name: "z", expr: "2 mm" }], "2026-12-07T02:00:00Z")], { prev: base }).text;
    const m = mergeJsonl(base, ours, theirs, THREE_D_SPEC, now)!;
    expect(m.conflicts).toEqual([]);
    const got = decode3d(m.text).nodes["params-p"]!.parameters as { name: string; expr: string }[];
    expect(got.map((x) => `${x.name}=${x.expr}`)).toEqual(["d=32 mm", "h=60 mm", "w=6 mm", "a=1 mm", "z=2 mm"]);
    // Read back and written again: the same bytes.
    expect(encode3d(Object.values(decode3d(m.text).nodes), { prev: m.text }).text).toBe(m.text);
  });

  it("two people each take a different instance out: no conflict; the others' lines don't change", () => {
    const four = { ...asm(), instances: ["a", "b", "c", "d"].map((id) => ({ id, item: id, alias: id.toUpperCase(), transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] } })) };
    const base = encodeAssembly([four]);
    const without = (id: string) => encodeAssembly([{ ...four, instances: four.instances.filter((i) => i.id !== id) }], { prev: base });
    const ours = without("a"), theirs = without("b");
    const lines = (t: string) => new Set(t.trimEnd().split("\n"));
    expect([...lines(ours)].filter((l) => !lines(base).has(l))).toEqual([]); // only a's line went
    const m = mergeJsonl(base, ours, theirs, ASSEMBLY_SPEC, now)!;
    expect(m.conflicts).toEqual([]);
    expect((decodeAssembly(m.text).nodes["asm-x"]!.instances as { id: string }[]).map((i) => i.id)).toEqual(["c", "d"]);
    // One put between c and d gets an order between theirs; c and d keep theirs.
    const kept = decodeAssembly(m.text).nodes["asm-x"]!;
    const inst = kept.instances as { id: string }[];
    const added = encodeAssembly([{ ...kept, instances: [inst[0]!, { id: "e", item: "e", alias: "E", transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] } }, inst[1]!] }], { prev: m.text });
    expect([...lines(added)].filter((l) => !lines(m.text).has(l)).map((l) => JSON.parse(l).id)).toEqual(["asm-x.e"]);
    expect((decodeAssembly(added).nodes["asm-x"]!.instances as { id: string }[]).map((i) => i.id)).toEqual(["c", "e", "d"]);
  });

  it("stableOrders keeps what still fits and slots the rest in between", () => {
    const o = stableOrders(["c", "x", "d", "y"], new Map([["c", 2], ["d", 3]]));
    expect([...o.entries()]).toEqual([["c", 2], ["x", 2.5], ["d", 3], ["y", 4]]);
    expect([...stableOrders(["d", "c"], new Map([["c", 2], ["d", 3]])).values()]).toEqual([3, 4]); // moved: c gets a new one
  });
});

describe("review of e18: generic writes (planWrite)", () => {
  const ix = async (files: Record<string, string>) => {
    const entries: FileEntry[] = Object.entries(files).map(([path, t]) => ({ path, size: t.length, stamp: `${t.length}:${t}` }));
    return buildIndex(entries, async (p) => files[p]!, { kb: { format: "zhinu-kb", kbSchemaVersion: 7 } });
  };
  it("a body tree goes into the header with prov; a schematic.jsonl line isn't replaced (a session holds it)", async () => {
    const f = "p/views/3d/3d.jsonl", text = encode3d([pad, pocket, tree]).text;
    const index = await ix({ [f]: text });
    expect(index.nodes["tree-p-body"]?.path).toBe(f); // header nodes are indexed too
    expect(index.nodes["p-pad-1"]?.provenance).toMatchObject({ by: "claude-opus-5-5" }); // prov read as provenance
    const p = planWrite(index, { path: f, node: {} }, { ...tree, tip: "p-pad-1", provenance: { by: "Ben", date: "2026-12-07T00:00:00Z" } }, text);
    if (!p.ok) throw new Error(p.reason);
    const header = JSON.parse(p.text.split("\n")[0]!);
    expect(header.bodies["p-body"]).toMatchObject({ tip: "p-pad-1", prov: { by: "Ben", at: "2026-12-07T00:00:00Z" } });
    expect(p.text).not.toContain('"provenance"');
    const s = '{"kind":"schematic","schemaVersion":25}\n{"id":"r1","kind":"part"}\n';
    const si = await ix({ "c/views/schematic/schematic.jsonl": s });
    expect(planWrite(si, { path: "c/views/schematic/schematic.jsonl", node: {} }, { id: "r1", kind: "part", value: "1k" }, s)).toMatchObject({ ok: false });
  });
});
