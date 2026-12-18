/** Connector pins (batch 32 g6, D0508): members, the width check, the expanded (KiCad) form and the v27 migration. */
import { describe, expect, it } from "vitest";
import { collapseBlockSymbol, collapseSystemSheets, isContactBlock } from "./bundle-blocks.ts";
import { bundleMarks, bundleProblems, expandBundles, expandSymbol, labelsForNewWires, memberSuffixes, parseMembers } from "./bundles.ts";
import { computeNetlist } from "./connectivity.ts";
import { loadProject, saveProject } from "./storage.ts";
import type { LibPin, LibSymbol, Project, SheetDoc, SymbolInstance } from "./model.ts";

const ROOT = "r.kicad_sch";
const pin = (number: string, name: string, x: number, y: number, angle: number, extra: Partial<LibPin> = {}): LibPin => ({
  number, name, type: "passive", at: { x, y }, angle, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 1, bodyStyle: 1, ...extra,
});
/** A block as D0114 drew it: one pin per contact ("J1.1"), on its left (or right) side. */
const contactBlock = (id: string, conns: { ref: string; nets: string[]; right?: boolean }[], cable = false): LibSymbol => {
  const pins: LibPin[] = [];
  const rows = { l: 0, r: 0 };
  for (const c of conns) {
    for (const [k, n] of c.nets.entries()) {
      const side = c.right ? "r" : "l";
      pins.push(pin(`${c.ref}.${k + 1}`, n, c.right ? 10.16 : -10.16, 5.08 - 2.54 * rows[side], c.right ? 180 : 0));
      rows[side]++;
    }
    rows[c.right ? "r" : "l"]++;
  }
  return {
    libId: `Zhinu_Blocks:${id}`, fields: { Reference: cable ? "W" : "A", Value: id, Description: `${cable ? "Cable" : "Board/assembly"} block drawn by Zhinü` }, power: "none", unitCount: 1, pins,
    graphics: [{ kind: "rect", a: { x: -7.62, y: 7.62 }, b: { x: 7.62, y: -20 }, unit: 0, bodyStyle: 1, width: 0.254, fill: "background" }],
    pinNames: { offset: 1.016, hidden: false }, pinNumbersHidden: false,
  };
};
const place = (uuid: string, lib: LibSymbol, ref: string, x: number, y: number): SymbolInstance => ({
  uuid, libId: lib.libId, at: { x, y }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: lib.fields.Value!, Zhinu_Item: `cells/${ref}` }, fieldStyles: {},
  inBom: false, onBoard: false, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }],
});
const sheet = (over: Partial<SheetDoc>): SheetDoc => ({
  file: ROOT, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], notes: [], paper: { x: 297, y: 210 }, busAliases: {}, ...over,
});
const project = (doc: SheetDoc): Project => ({ schemaVersion: 30, name: "sys", rootFile: ROOT, sheets: { [ROOT]: doc }, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {} });
const nets = (p: Project) => computeNetlist(p).nets.filter((n) => n.nodes.length > 1).map((n) => `${n.name}: ${n.nodes.map((x) => `${x.ref}.${x.pin}`).join(" ")}`).sort();

/** Two collapsed blocks A1 (J1 on its right) and A2 (J1 on its left), each J1 a connector pin of `w` contacts. */
function collapsedPair(wa = 3, wb = 3, label?: string) {
  const la = collapseBlockSymbol(contactBlock("a", [{ ref: "J1", nets: ["vin", "sda", "gnd"].slice(0, wa), right: true }]));
  const lb = collapseBlockSymbol(contactBlock("b", [{ ref: "J1", nets: ["vin", "sda", "gnd", "x"].slice(0, wb) }]));
  const A = place("a0000000-0000-4000-8000-000000000001", la, "A1", 50.8, 50.8), B = place("b0000000-0000-4000-8000-000000000002", lb, "A2", 101.6, 50.8);
  const pa = { x: 50.8 + la.pins[0]!.at.x, y: 50.8 - la.pins[0]!.at.y }, pb = { x: 101.6 + lb.pins[0]!.at.x, y: 50.8 - lb.pins[0]!.at.y };
  const mid = { x: 76.2, y: pa.y };
  const wires = [{ uuid: "w1", a: pa, b: mid }, { uuid: "w2", a: mid, b: { x: 76.2, y: pb.y } }, { uuid: "w3", a: { x: 76.2, y: pb.y }, b: pb }];
  return project(sheet({ libSymbols: { [la.libId]: la, [lb.libId]: lb }, symbols: [A, B], wires, labels: label ? [{ uuid: "l1", kind: "local", text: label, at: { x: pa.x + 6.35, y: pa.y }, angle: 0, size: 1.27 }] : [] }));
}

describe("connector pins (D0508)", () => {
  it("reads ranges and lists typed as a pin's name", () => {
    expect(parseMembers("D<0:3>")!.map((m) => m.name)).toEqual(["D0", "D1", "D2", "D3"]);
    expect(parseMembers("A<3:0>")!.map((m) => m.name)).toEqual(["A3", "A2", "A1", "A0"]);
    expect(parseMembers("J1<1:3>")!.map((m) => m.name)).toEqual(["J1.1", "J1.2", "J1.3"]);
    expect(parseMembers("D[0..1]")!.map((m) => m.name)).toEqual(["D0", "D1"]);
    expect(parseMembers("sda, scl, int_n")!.map((m) => m.name)).toEqual(["sda", "scl", "int_n"]);
    expect(parseMembers("{sda scl}")!.map((m) => m.name)).toEqual(["sda", "scl"]);
    expect(parseMembers("VIN")).toBeUndefined();
    expect(parseMembers("a, a")).toBeUndefined();
  });

  it("collapses a contact block to one connector pin per connector, contacts in order", () => {
    const lib = contactBlock("h", [{ ref: "J1", nets: ["v12", "gnd", "sda"] }, { ref: "J2", nets: ["v12", "gnd"], right: true }, { ref: "J3", nets: ["sda"], right: true }], true);
    expect(isContactBlock(lib)).toBe(true);
    const c = collapseBlockSymbol(lib);
    expect(c.pins.map((p) => [p.number, p.members!.map((m) => `${m.number}=${m.name}`).join(" "), p.angle, p.length])).toEqual([
      ["J1", "J1.1=v12 J1.2=gnd J1.3=sda", 0, 0], ["J2", "J2.1=v12 J2.2=gnd", 180, 0], ["J3", "J3.1=sda", 180, 0],
    ]);
    expect(c.graphics[0]).toMatchObject({ kind: "rect", fill: "color", fillColor: "#1f3fbf33" });
    // Expanded again: one pin per contact, KiCad's form.
    expect(expandSymbol(c).pins.map((p) => p.number)).toEqual(["J1.1", "J1.2", "J1.3", "J2.1", "J2.2", "J3.1"]);
  });

  it("a line between two connector pins of one width joins member i to member i, named by the line's first end", () => {
    const p = collapsedPair();
    expect(nets(p)).toEqual(["/A1_J1.P1: A1.J1.1 A2.J1.1", "/A1_J1.P2: A1.J1.2 A2.J1.2", "/A1_J1.P3: A1.J1.3 A2.J1.3"]);
    expect(bundleProblems(p)).toEqual([]);
    const [m] = bundleMarks(p.sheets[ROOT]!);
    expect(m).toMatchObject({ width: 3, label: "A1_J1{P1 P2 P3}", members: ["A1_J1.P1", "A1_J1.P2", "A1_J1.P3"] });
  });

  it("a bus label on the line names the nets", () => {
    expect(nets(collapsedPair(3, 3, "LINK{a b c}"))).toEqual(["/LINK.a: A1.J1.1 A2.J1.1", "/LINK.b: A1.J1.2 A2.J1.2", "/LINK.c: A1.J1.3 A2.J1.3"]);
  });

  it("different widths join nothing and are reported", () => {
    const p = collapsedPair(3, 4);
    expect(nets(p)).toEqual([]);
    expect(bundleProblems(p)).toHaveLength(1);
    expect(bundleProblems(p)[0]!.message).toMatch(/different widths.*A1\.J1 \(3\), A2\.J1 \(4\)/);
    expect(computeNetlist(p).warnings.some((w) => /different widths/.test(w))).toBe(true);
  });

  it("the expanded (KiCad) form has the same nets, and only some parts can be expanded for the view", () => {
    for (const label of [undefined, "LINK{a b c}"]) {
      const p = collapsedPair(3, 3, label);
      const ex = expandBundles(p);
      const doc = ex.sheets[ROOT]!;
      expect(doc.libSymbols["Zhinu_Blocks:a"]!.pins.map((q) => q.number)).toEqual(["J1.1", "J1.2", "J1.3"]);
      expect(doc.buses.length).toBeGreaterThanOrEqual(3);
      expect(doc.busEntries).toHaveLength(6);
      expect(nets(ex)).toEqual(nets(p));
      // A view with only A2 expanded: its library symbol gets its own id, A1 stays one square.
      const view = expandBundles(p, { which: (s) => s.annotations[0]!.reference === "A2", newIds: true }).sheets[ROOT]!;
      expect(view.symbols.map((s) => s.libId)).toEqual(["Zhinu_Blocks:a", "Zhinu_Blocks:b~contacts"]);
      expect(view.busEntries).toHaveLength(3);
    }
  });

  it("migrates a system sheet drawn the old way (one bus per link) to one line per link, nets unchanged; a second run changes nothing", () => {
    const la = contactBlock("a", [{ ref: "J1", nets: ["vin", "sda", "gnd"], right: true }]);
    const lb = contactBlock("b", [{ ref: "J1", nets: ["vin", "sda", "gnd"] }]);
    const A = place("a0000000-0000-4000-8000-000000000001", la, "A1", 50.8, 50.8), B = place("b0000000-0000-4000-8000-000000000002", lb, "A2", 101.6, 50.8);
    // As link_connectors drew it before D0508: a bus column outside each block, a join below, an entry + wire + label per contact.
    const pa = la.pins.map((q) => ({ x: 50.8 + q.at.x, y: 50.8 - q.at.y })), pb = lb.pins.map((q) => ({ x: 101.6 + q.at.x, y: 50.8 - q.at.y }));
    const xa = pa[0]!.x + 7.62, xb = pb[0]!.x - 7.62, top = pa[0]!.y - 5.08, yJoin = pa[2]!.y + 7.62;
    const label = "A1_J1{P1 P2 P3}";
    const doc = sheet({
      libSymbols: { [la.libId]: la, [lb.libId]: lb }, symbols: [A, B],
      buses: [{ uuid: "b1", a: { x: xa, y: top }, b: { x: xa, y: yJoin } }, { uuid: "b2", a: { x: xa, y: yJoin }, b: { x: xb, y: yJoin } }, { uuid: "b3", a: { x: xb, y: yJoin }, b: { x: xb, y: top } }],
      labels: [{ uuid: "bl", kind: "local", text: label, at: { x: xa, y: top }, angle: 0, size: 1.27 }],
    });
    for (const [ps, bx] of [[pa, xa], [pb, xb]] as const) ps.forEach((p, i) => {
      const side = p.x < bx ? -1 : 1;
      const end = { x: bx + 2.54 * side, y: p.y };
      doc.busEntries.push({ uuid: `e${bx}${i}`, at: { x: bx, y: p.y - 2.54 }, size: { x: 2.54 * side, y: 2.54 } });
      doc.wires.push({ uuid: `w${bx}${i}`, a: p, b: end });
      doc.labels.push({ uuid: `m${bx}${i}`, kind: "local", text: `A1_J1.P${i + 1}`, at: end, angle: 0, size: 1.27 });
    });
    const p = project(doc);
    const before = nets(p);
    expect(before).toEqual(["/A1_J1.P1: A1.J1.1 A2.J1.1", "/A1_J1.P2: A1.J1.2 A2.J1.2", "/A1_J1.P3: A1.J1.3 A2.J1.3"]);
    const r = collapseSystemSheets(p);
    expect(r).toEqual([{ file: ROOT, blocks: ["A1", "A2"], lines: 1 }]);
    const d = p.sheets[ROOT]!;
    expect(d.buses).toEqual([]);
    expect(d.busEntries).toEqual([]);
    expect(d.labels.map((l) => l.text)).toEqual([label]);
    expect(d.libSymbols[la.libId]!.pins.map((q) => q.number)).toEqual(["J1"]);
    expect(nets(p)).toEqual(before);
    expect(nets(expandBundles(p))).toEqual(before);
    expect(collapseSystemSheets(p)).toEqual([]); // idempotent
    // Saved and read back (v27): the same.
    expect(nets(loadProject(saveProject(p)).project)).toEqual(before);

    // Something else on a contact: the sheet stays as it was, with the reason.
    const q = project({ ...doc, noConnects: [pa[0]!] });
    const left = collapseSystemSheets(q);
    expect(left[0]!.left).toMatch(/no-connect/);
    expect(q.sheets[ROOT]!.buses).toHaveLength(3);
  });

  it("a v26 file is collapsed when read, and says so in the design's warnings", () => {
    const la = contactBlock("a", [{ ref: "J1", nets: ["vin"], right: true }]);
    const p = project(sheet({ libSymbols: { [la.libId]: la }, symbols: [place("a0000000-0000-4000-8000-000000000001", la, "A1", 50.8, 50.8)] }));
    const files = saveProject(p);
    const v26 = { ...files, "schematic.jsonl": files["schematic.jsonl"]!.replace('"schemaVersion":30', '"schemaVersion":26') };
    expect(v26["schematic.jsonl"]).toContain('"schemaVersion":26');
    const got = loadProject(v26).project;
    expect(got.sheets[ROOT]!.libSymbols[la.libId]!.pins.map((x) => x.number)).toEqual(["J1"]);
    expect(got.warnings.join(" ")).toMatch(/Format v27 \(D0508\)/);
    // Already v27: left alone.
    expect(loadProject(files).project.sheets[ROOT]!.libSymbols[la.libId]!.pins.map((x) => x.number)).toEqual(["J1.1"]);
  });
});

/**
 * A block made by Make a symbol… with a connector pin J1 (2 contacts) above plain pins VIN and GND on the same side
 * (batch 32 review fix 2): A1 has them on its right, A2 on its left; J1 to J1, VIN to VIN, GND to GND.
 */
function mixedPair() {
  const mk = (id: string, right: boolean): LibSymbol => {
    const x = right ? 10.16 : -10.16, angle = right ? 180 : 0;
    return {
      libId: `Mixed:${id}`, fields: { Reference: "A", Value: id }, power: "none", unitCount: 1,
      pins: [pin("J1", "J1", x, 5.08, angle, { length: 0, members: [{ number: "J1.1", name: "vin" }, { number: "J1.2", name: "sda" }] }), pin("VIN", "VIN", x, 2.54, angle), pin("GND", "GND", x, 0, angle)],
      graphics: [{ kind: "rect", a: { x: -7.62, y: 7.62 }, b: { x: 7.62, y: -2.54 }, unit: 0, bodyStyle: 1, width: 0.254, fill: "background" }],
      pinNames: { offset: 1.016, hidden: false }, pinNumbersHidden: false,
    };
  };
  const la = mk("a", true), lb = mk("b", false);
  const A = place("a0000000-0000-4000-8000-000000000001", la, "A1", 50.8, 50.8), B = place("b0000000-0000-4000-8000-000000000002", lb, "A2", 101.6, 50.8);
  const row = (y: number) => ({ a: { x: 60.96, y: 50.8 - y }, b: { x: 91.44, y: 50.8 - y } });
  return project(sheet({ libSymbols: { [la.libId]: la, [lb.libId]: lb }, symbols: [A, B], wires: [{ uuid: "wj", ...row(5.08) }, { uuid: "wv", ...row(2.54) }, { uuid: "wg", ...row(0) }] }));
}

describe("connector pins: review fixes (batch 32)", () => {
  it("fix 2: plain pins moved by a connector pin's contacts keep their wires, in KiCad's form and in the view", () => {
    const p = mixedPair();
    const before = nets(p);
    expect(before).toEqual(["/A1_J1.P1: A1.J1.1 A2.J1.1", "/A1_J1.P2: A1.J1.2 A2.J1.2", "Net-(A1-PadGND): A1.GND A2.GND", "Net-(A1-PadVIN): A1.VIN A2.VIN"]);
    expect(before.some((n) => /A1\.VIN A2\.VIN/.test(n))).toBe(true);
    expect(before.some((n) => /A1\.GND A2\.GND/.test(n))).toBe(true);
    // Every part expanded (KiCad export): both ends move alike, so the VIN and GND wires move with them.
    const ex = expandBundles(p);
    expect(nets(ex)).toEqual(before);
    expect(ex.warnings).toEqual([]);
    const vin = ex.sheets[ROOT]!.wires.find((w) => w.uuid === "wv")!;
    expect(vin.a.y).toBe(vin.b.y);
    // Only A2 shown with its contacts (the view): A2's ends get a dog-leg past its bus column, one column per pin.
    const view = expandBundles(p, { which: (s) => s.annotations[0]!.reference === "A2", newIds: true });
    // (The view is drawn, not netlisted: a line with one end collapsed and one expanded isn't read as joined. The plain pins are.)
    expect(nets(view).filter((n) => /VIN|GND/.test(n))).toEqual(before.filter((n) => /VIN|GND/.test(n)));
    expect(view.warnings).toEqual([]);
    const vw = view.sheets[ROOT]!.wires;
    const seg = (w: { a: { x: number; y: number }; b: { x: number; y: number } }) => `${w.a.x},${w.a.y}-${w.b.x},${w.b.y}`;
    // VIN (rank 0) is cut back 3 steps from A2's old pin, GND (rank 1) 4 steps; each has a leg from the pin's new place.
    expect(seg(vw.find((w) => w.uuid === "wv")!)).toBe("60.96,48.26-83.82,48.26");
    expect(seg(vw.find((w) => w.uuid === "wg")!)).toBe("60.96,50.8-81.28,50.8");
    expect(vw.map(seg)).toEqual(expect.arrayContaining(["91.44,53.34-83.82,53.34", "83.82,53.34-83.82,48.26", "91.44,55.88-81.28,55.88", "81.28,55.88-81.28,50.8"]));
  });

  it("fix 2: a wire that turns is dragged with its next segment; one drawn where the contacts go is reported, never shorted quietly", () => {
    const p = mixedPair();
    const doc = p.sheets[ROOT]!;
    // VIN leaves its pin one step and turns down: the step moves with the pin and the down run stretches to meet it.
    doc.wires = [doc.wires[0]!, { uuid: "v1", a: { x: 60.96, y: 48.26 }, b: { x: 63.5, y: 48.26 } }, { uuid: "v2", a: { x: 63.5, y: 48.26 }, b: { x: 63.5, y: 66.04 } }];
    doc.labels = [{ uuid: "lv", kind: "local", text: "VIN", at: { x: 63.5, y: 66.04 }, angle: 0, size: 1.27 }];
    const before = nets(p);
    const ex = expandBundles(p);
    expect(ex.warnings).toEqual([]);
    expect(nets(ex)).toEqual(before);
    const w = ex.sheets[ROOT]!.wires;
    expect(w.find((x) => x.uuid === "v1")).toMatchObject({ a: { x: 60.96, y: 53.34 }, b: { x: 63.5, y: 53.34 } });
    expect(w.find((x) => x.uuid === "v2")).toMatchObject({ a: { x: 63.5, y: 53.34 }, b: { x: 63.5, y: 66.04 } });
    // A wire ending where A1's bus column will be: reported.
    doc.wires.push({ uuid: "v3", a: { x: 66.04, y: 48.26 }, b: { x: 66.04, y: 38.1 } });
    expect(expandBundles({ ...p, sheets: { [ROOT]: { ...doc } } }).warnings.join(" ")).toMatch(/lies where a part's contacts are drawn/);
  });

  it("fix 3: members whose last parts repeat get different names, and a bus label naming a member twice is refused", () => {
    expect(memberSuffixes([{ number: "J1.1", name: "a" }, { number: "J1.2", name: "b" }])).toEqual(["P1", "P2"]);
    expect(memberSuffixes([{ number: "U1.1", name: "x" }, { number: "U2.1", name: "y" }])).toEqual(["U1_1", "U2_1"]);
    expect(memberSuffixes([{ number: "a b", name: "a b" }, { number: "a{b", name: "a{b" }])).toEqual(["P1", "P2"]);
    // The reviewer's case: members U1.1 and U2.1 on both ends of a line: two nets, not one.
    const p = collapsedPair();
    const doc = p.sheets[ROOT]!;
    for (const l of Object.values(doc.libSymbols)) l.pins[0]!.members = [{ number: "U1.1", name: "x" }, { number: "U2.1", name: "y" }, { number: "U3.1", name: "z" }];
    expect(nets(p)).toEqual(["/A1_J1.U1_1: A1.U1.1 A2.U1.1", "/A1_J1.U2_1: A1.U2.1 A2.U2.1", "/A1_J1.U3_1: A1.U3.1 A2.U3.1"]);
    expect(nets(expandBundles(p))).toEqual(nets(p));
    // A bus label of the line's own that repeats a member: a problem, nothing joined, not shorted.
    const q = collapsedPair(3, 3, "LINK{a a c}");
    expect(bundleProblems(q)[0]!.message).toMatch(/names LINK\.a twice/);
    expect(nets(q)).toEqual([]);
  });

  it("fix 5: a line drawn between connector pins gets its bus label written, so renaming a part keeps its nets' names", () => {
    const p = collapsedPair();
    const doc = p.sheets[ROOT]!;
    const drawn = doc.wires.map(({ a, b }) => ({ a, b }));
    const bare = { ...doc, wires: [] };
    expect(labelsForNewWires(bare, drawn)).toEqual([{ text: "A1_J1{P1 P2 P3}", at: expect.any(Object) }]);
    // Already labelled, or a single wire touching one connector pin: nothing written.
    expect(labelsForNewWires(collapsedPair(3, 3, "LINK{a b c}").sheets[ROOT]!, [{ a: { x: 0, y: 0 }, b: { x: 2.54, y: 0 } }])).toEqual([]);
    expect(labelsForNewWires(bare, drawn.slice(0, 1))).toEqual([]);
    // With the label written, renaming A1 to A9 leaves the nets' names as they were.
    const at = labelsForNewWires(bare, drawn)[0]!;
    doc.labels.push({ uuid: "l5", kind: "local", text: at.text, at: at.at, angle: 0, size: 1.27 });
    const before = nets(p);
    doc.symbols[0]!.annotations[0]!.reference = "A9";
    expect(nets(p).map((n) => n.split(":")[0])).toEqual(before.map((n) => n.split(":")[0]));
  });
});
