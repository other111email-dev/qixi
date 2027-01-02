/** A part's texts on their own (D0584): symbol.moveField, closer places for generic parts, power names clear, labels on their wire. */
import { describe, expect, it } from "vitest";
import { libSymbolBox } from "./bounds.ts";
import { copyObjects, pasteCommands } from "./clipboard.ts";
import { computeNetlist } from "./connectivity.ts";
import { labelTrack, onItsTrack, onTrack } from "./drag.ts";
import { Engine, type Host } from "./engine.ts";
import { genericLibrary } from "./generic-library.ts";
import { describe as say } from "./history.ts";
import { placeCell } from "./library.ts";
import { type Project, SCHEMA_VERSION } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { checkReadability, readabilityText } from "./readability.ts";
import { fieldBox } from "./text-clear.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const amy: Actor = { kind: "human", id: "Amy" };
const S = "root.kicad_sch";
type P = { x: number; y: number };

function engine(): Engine {
  let t = 0, n = 0;
  const host: Host = { now: () => `2027-01-01T12:00:${String(t++ % 60).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
  const project = {
    schemaVersion: SCHEMA_VERSION, name: "t", rootFile: S, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { [S]: { file: S, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project;
  return new Engine(project, host);
}
const args = (cell: string, at: P, value?: string, rotation = 0) => {
  const p = placeCell(genericLibrary(), genericLibrary().cells[cell]!, value ? { parameters: { value } } : {});
  return { type: "libraries.place", args: { sheet: S, libSymbol: p.symbol, at, rotation, fields: p.fields, binding: p.binding } };
};
const place = (e: Engine, ...a: Parameters<typeof args>) => e.dispatch(ben, args(...a)).created[0]!;
const sym = (e: Engine, uuid: string) => e.state.sheets[S]!.symbols.find((s) => s.uuid === uuid)!;
const wire = (a: P, b: P) => ({ type: "wire.add", args: { sheet: S, a, b } });
const box = (e: Engine, uuid: string, name = "Value") => fieldBox(sym(e, uuid), sym(e, uuid).fieldStyles[name]!, sym(e, uuid).fields[name]!);
/** Which side of its symbol's pin the net name is on. */
const side = (e: Engine, uuid: string) => {
  const b = box(e, uuid), at = sym(e, uuid).at;
  return b.min.x > at.x ? "right" : b.max.x < at.x ? "left" : b.min.y > at.y ? "below" : "above";
};

describe("symbol.moveField", () => {
  it("moves that text alone, stops automatic placing, and is one undo step", () => {
    const e = engine(), r = place(e, "R", { x: 101.6, y: 76.2 }, "10k");
    const before = sym(e, r);
    e.dispatch(ben, { type: "symbol.moveField", args: { uuid: r, name: "Value", at: { x: 105.41, y: 77.47 } } });
    const s = sym(e, r);
    expect(s.fieldStyles["Value"]!.at).toEqual({ x: 105.41, y: 77.47 });
    expect(s.fieldStyles["Reference"]).toEqual(before.fieldStyles["Reference"]);
    expect(s.at).toEqual(before.at);
    expect(s.fieldsAutoplaced).toBe(false);
    expect(say(e.log.at(-1)!, e.state)).toEqual([expect.stringMatching(/^moved R1's value to \(105\.41, 77\.47\)$/)]);
    // Turned, a text put by hand stays where it was put, as an imported part's does (D0584, open question).
    e.dispatch(ben, { type: "symbol.transform", args: { uuid: r, op: "rotateCCW" } });
    expect(sym(e, r).fieldStyles["Value"]!.at).toEqual({ x: 105.41, y: 77.47 });
    e.undo(ben);
    e.undo(ben);
    expect(sym(e, r)).toEqual(before);
  });

  it("goes as far as the part was moved by somebody else meanwhile", () => {
    const e = engine(), r = place(e, "R", { x: 101.6, y: 76.2 }, "10k");
    e.dispatch(amy, { type: "symbol.move", args: { uuid: r, at: { x: 127, y: 88.9 } } });
    e.dispatch(ben, { type: "symbol.moveField", args: { uuid: r, name: "Value", at: { x: 105.41, y: 77.47 }, partAt: { x: 101.6, y: 76.2 } } });
    expect(sym(e, r).fieldStyles["Value"]!.at).toEqual({ x: 130.81, y: 90.17 });
  });

  it("a copy keeps texts that were put by hand, and places the others itself", () => {
    const e = engine(), r = place(e, "R", { x: 101.6, y: 76.2 }, "10k"), auto = place(e, "R", { x: 50.8, y: 76.2 }, "1k");
    e.dispatch(ben, { type: "symbol.moveField", args: { uuid: r, name: "Value", at: { x: 105.41, y: 80.01 } } });
    const clip = copyObjects(e.state.sheets[S]!, [auto, r], { x: 101.6, y: 76.2 }, e.state.libraries);
    const [b, a] = e.dispatch(ben, pasteCommands(clip, S, { x: 101.6, y: 127 }) as never).created.map((u) => sym(e, u)) as [ReturnType<typeof sym>, ReturnType<typeof sym>];
    expect([a.fieldsAutoplaced, b.fieldsAutoplaced]).toEqual([true, false]);
    expect(b.fieldStyles["Value"]!.at).toEqual({ x: 105.41, y: 130.81 });
  });

  it("says no to a field that isn't there or isn't shown", () => {
    const e = engine(), r = place(e, "R", { x: 101.6, y: 76.2 }, "10k");
    for (const name of ["Nope", "toString", "Footprint"]) expect(() => e.dispatch(ben, { type: "symbol.moveField", args: { uuid: r, name, at: { x: 0, y: 0 } } })).toThrow(/no text|isn't shown/);
  });

  it("autoplace puts them back, on a power symbol too", () => {
    const e = engine(), g = place(e, "GND", { x: 101.6, y: 76.2 });
    const was = sym(e, g).fieldStyles["Value"];
    e.dispatch(ben, { type: "symbol.moveField", args: { uuid: g, name: "Value", at: { x: 120, y: 90 } } });
    e.dispatch(ben, { type: "symbol.autoplaceFields", args: { uuid: g } });
    expect(sym(e, g).fieldStyles["Value"]).toEqual(was);
    expect(sym(e, g).fieldsAutoplaced).toBe(true);
  });
});

describe("generic parts' texts stand close", () => {
  for (const cell of ["R", "C", "L", "D"])
    for (const rotation of [0, 90]) {
      it(`${cell} at ${rotation}°: near the body, near each other, over nothing`, () => {
        const e = engine(), u = place(e, cell, { x: 101.6, y: 76.2 }, undefined, rotation);
        const s = sym(e, u), body = libSymbolBox(e.state.sheets[S]!.libSymbols[s.libId]!, s.at, s.rotation, s.mirror);
        const ref = box(e, u, "Reference"), val = box(e, u);
        expect(s.fieldStyles["Value"]!.at.y - s.fieldStyles["Reference"]!.at.y).toBeCloseTo(1.905, 3);
        expect(val.min.y).toBeGreaterThan(ref.max.y);
        if ((cell === "D") !== (rotation === 90)) {
          expect(val.max.y).toBeLessThan(body.min.y);
          expect(body.min.y - val.max.y).toBeLessThan(1.3);
        } else {
          expect(val.min.x).toBeGreaterThan(body.max.x);
          expect(val.min.x - body.max.x).toBeLessThan(1.3);
        }
      });
    }
});

describe("a power symbol's net name keeps clear", () => {
  const at = { x: 101.6, y: 76.2 };
  it("below a ground and above a supply when nothing is there", () => {
    const e = engine();
    expect(side(e, place(e, "GND", at))).toBe("below");
    expect(side(e, place(e, "VCC", { x: 127, y: 76.2 }))).toBe("above");
  });

  it("placed over a wire: to the right, and to the left when that is taken too", () => {
    const e = engine();
    const probe = place(e, "GND", at), y = (box(e, probe).min.y + box(e, probe).max.y) / 2;
    e.undo(ben);
    e.dispatch(ben, wire({ x: 91.44, y }, { x: 111.76, y }));
    const g = place(e, "GND", at);
    expect(side(e, g)).toBe("right");
    e.dispatch(ben, wire({ x: at.x + 2.54, y: at.y - 2.54 }, { x: at.x + 2.54, y: at.y + 5.08 }));
    expect(side(e, g)).toBe("left");
  });

  it("a wire drawn through it later moves it, in the wire's own undo step; one that misses it doesn't", () => {
    const e = engine(), g = place(e, "GND", at);
    const was = sym(e, g).fieldStyles, y = (box(e, g).min.y + box(e, g).max.y) / 2;
    e.dispatch(ben, wire({ x: 91.44, y: y + 5.08 }, { x: 111.76, y: y + 5.08 }));
    expect(sym(e, g).fieldStyles).toBe(was);
    e.dispatch(ben, wire({ x: 91.44, y }, { x: 111.76, y }));
    expect(side(e, g)).toBe("right");
    e.undo(ben);
    expect(sym(e, g).fieldStyles).toEqual(was);
  });

  it("a wire that only touches its words counts as well (Ben's ground)", () => {
    const e = engine(), g = place(e, "GND", at);
    e.dispatch(ben, wire({ x: 91.44, y: 81.28 }, { x: 111.76, y: 81.28 }));
    expect(side(e, g)).toBe("right");
  });

  it("one placed by hand, and one that was covered before, stay", () => {
    const e = engine(), g = place(e, "GND", at);
    const y = (box(e, g).min.y + box(e, g).max.y) / 2;
    const covered = JSON.parse(JSON.stringify(e.state)) as Project;
    covered.sheets[S]!.wires.push({ uuid: "old", a: { x: 91.44, y }, b: { x: 111.76, y } });
    const e2 = new Engine(covered, { now: () => "2027-01-01T13:00:00Z", newId: () => `n-${Math.random()}` });
    e2.dispatch(ben, wire({ x: 10, y: 10 }, { x: 20, y: 10 }));
    expect(side(e2, g)).toBe("below");
    e.dispatch(ben, { type: "symbol.moveField", args: { uuid: g, name: "Value", at: sym(e, g).fieldStyles["Value"]!.at } });
    e.dispatch(ben, wire({ x: 91.44, y }, { x: 111.76, y }));
    expect(side(e, g)).toBe("below");
    // O: back to automatic, and clear of the wire.
    e.dispatch(ben, { type: "symbol.autoplaceFields", args: { uuid: g } });
    expect(side(e, g)).toBe("right");
  });
});

describe("the readability check reads a turned part's texts where they are", () => {
  it("a horizontal resistor with a long value on a wire has nothing over it, and a wire through the value is found", () => {
    const e = engine(), r = place(e, "R", at0, "100kohm", 90);
    e.dispatch(ben, [wire({ x: 91.44, y: at0.y }, { x: at0.x - 3.81, y: at0.y }), wire({ x: at0.x + 3.81, y: at0.y }, { x: 111.76, y: at0.y })]);
    const overlaps = () => checkReadability(e.state).findings.filter((f) => f.rule === "read_overlap");
    expect(overlaps()).toEqual([]);
    const y = (box(e, r).min.y + box(e, r).max.y) / 2;
    e.dispatch(ben, wire({ x: 91.44, y }, { x: 111.76, y }));
    expect(overlaps().map((f) => f.message)).toEqual([expect.stringMatching(/R1's value has a wire/)]);
    expect(readabilityText(checkReadability(e.state))).toContain("move_part with text");
  });
  it("a ground drawn over a reference is found although its own name stepped aside", () => {
    const e = engine(), r = place(e, "R", at0), ref = sym(e, r).fieldStyles["Reference"]!.at;
    const overlaps = () => checkReadability(e.state).findings.filter((f) => f.rule === "read_overlap").map((f) => f.message);
    expect(overlaps()).toEqual([]);
    place(e, "GND", { x: ref.x, y: ref.y - 1.27 });
    expect(overlaps()).toContain("R1's reference is written over power symbol GND");
  });
});
const at0 = { x: 101.6, y: 76.2 };

describe("names that stepped aside, moved and undone", () => {
  const at = { x: 101.6, y: 76.2 };
  const through = (e: Engine, g: string) => { const b = box(e, g), y = (b.min.y + b.max.y) / 2; return wire({ x: b.min.x - 5, y }, { x: b.max.x + 5, y }); };

  it("a rail moved onto a wire steps aside; moved away clear, it keeps that side; turned, its usual place again", () => {
    const e = engine(), g = place(e, "GND", { x: 50.8, y: 76.2 }), probe = place(e, "GND", at), w = through(e, probe);
    e.undo(ben);
    e.dispatch(ben, w);
    e.dispatch(ben, { type: "symbol.move", args: { uuid: g, at } });
    expect(side(e, g)).toBe("right");
    e.dispatch(ben, { type: "symbol.move", args: { uuid: g, at: { x: 50.8, y: 127 } } });
    expect(side(e, g)).toBe("right");
    e.dispatch(ben, { type: "symbol.autoplaceFields", args: { uuid: g } });
    expect(side(e, g)).toBe("below");
  });

  it("another person's wire doesn't stand in the way of undoing your own move or placing", () => {
    const e = engine(), g = place(e, "GND", { x: 50.8, y: 76.2 }), start = sym(e, g);
    e.dispatch(ben, { type: "symbol.move", args: { uuid: g, at } });
    e.dispatch(amy, through(e, g) as never);
    expect(side(e, g)).toBe("right");
    e.undo(ben);
    expect(sym(e, g)).toEqual(start);
    expect(e.state.sheets[S]!.wires).toHaveLength(1);
    e.dispatch(amy, through(e, g) as never);
    e.undo(ben);
    expect(e.state.sheets[S]!.symbols).toEqual([]);
    expect(e.state.sheets[S]!.wires).toHaveLength(2);
  });

  it("nor does a symbol somebody moved stand in the way of undoing the wire that moved its name", () => {
    const e = engine(), g = place(e, "GND", at);
    e.dispatch(ben, through(e, g) as never);
    e.dispatch(amy, { type: "symbol.move", args: { uuid: g, at: { x: 50.8, y: 127 } } });
    const now = sym(e, g);
    e.undo(ben);
    expect(sym(e, g)).toEqual(now);
    expect(e.state.sheets[S]!.wires).toEqual([]);
  });

  it("a big sheet moved whole leaves the names as they were, and is quick", () => {
    const e = engine(), cells = ["R", "C", "GND", "R"], n = 200;
    const ids = e.dispatch(ben, Array.from({ length: n }, (_, i) => args(cells[i % 4]!, { x: 12.7 + (i % 40) * 12.7, y: 12.7 + Math.floor(i / 40) * 17.78 })) as never).created;
    const was = ids.map((u) => sym(e, u));
    const t = Date.now();
    e.dispatch(ben, { type: "objects.move", args: { uuids: ids, delta: { x: 2.54, y: 2.54 } } });
    // Loose on purpose: looking at every thing for every name took minutes at ten times this size (the time is in D0584).
    expect(Date.now() - t).toBeLessThan(10_000);
    for (const [i, u] of ids.entries()) expect(sym(e, u).fieldStyles["Value"]!.at.x - was[i]!.fieldStyles["Value"]!.at.x).toBeCloseTo(2.54, 4);
  }, 30_000);
});

describe("a label dragged by itself", () => {
  const label = (e: Engine, at: P) => e.dispatch(ben, { type: "label.add", args: { sheet: S, kind: "local", text: "vout", at } }).created[0]!;
  /** The track of a label put at `at`. */
  const track = (e: Engine, at: P) => {
    const l = label(e, at);
    return labelTrack(e.state.sheets[S]!, l);
  };
  it("slides along its wire and round its bends, never off it", () => {
    const e = engine();
    e.dispatch(ben, [wire({ x: 50.8, y: 50.8 }, { x: 76.2, y: 50.8 }), wire({ x: 76.2, y: 50.8 }, { x: 76.2, y: 63.5 }), wire({ x: 60.96, y: 40.64 }, { x: 60.96, y: 60.96 })]);
    const from = { x: 55.88, y: 50.8 }, t = track(e, from)!;
    expect(t.lines).toHaveLength(2); // not the one that only crosses
    expect(onTrack(t, from, { x: 66.2, y: 44 }, 1.27)).toEqual({ x: 66.04, y: 50.8 });
    expect(onTrack(t, from, { x: 20, y: 50 }, 1.27)).toEqual({ x: 50.8, y: 50.8 });
    expect(onTrack(t, from, { x: 80, y: 60 }, 1.27)).toEqual({ x: 76.2, y: 59.69 });
  });
  it("on a wire's loose end it takes the wire along; on nothing it is free; right on a pin it stays", () => {
    const e = engine();
    e.dispatch(ben, wire({ x: 50.8, y: 50.8 }, { x: 76.2, y: 50.8 }));
    expect(track(e, { x: 76.2, y: 50.8 })).toBeUndefined();
    expect(track(e, { x: 10.16, y: 10.16 })).toBeUndefined();
    place(e, "R", { x: 101.6, y: 76.2 });
    expect(track(e, { x: 101.6, y: 72.39 })!.lines).toEqual([]);
  });

  const nets = (p: Project) => computeNetlist(p).nets.map((n) => `${n.name}: ${n.nodes.map((x) => `${x.ref}.${x.pin}`).join(" ")}`).sort();
  /** Every spot the label can be dropped on keeps the netlist as it is. */
  const everywhere = (e: Engine, uuid: string) => {
    const before = nets(e.state), l = e.state.sheets[S]!.labels.find((x) => x.uuid === uuid)!, t = labelTrack(e.state.sheets[S]!, uuid)!, seen = new Set<string>();
    for (let x = 38.1; x <= 130; x += 2.54) for (let y = 40.64; y <= 110; y += 2.54) {
      const to = onTrack(t, l.at, { x, y }, 1.27), k = `${to.x},${to.y}`;
      if (seen.has(k)) continue;
      seen.add(k);
      // The label alone is moved, without the command: that one also tidies the sheet's dots (tidyJunctions).
      const there = JSON.parse(JSON.stringify(e.state)) as Project;
      there.sheets[S]!.labels.find((q) => q.uuid === uuid)!.at = to;
      expect(nets(there), k).toEqual(before);
    }
    return seen;
  };
  it("never joins two nets: not on a crossing, not on a wire that only touches, and over a dot it goes on", () => {
    const e = engine();
    place(e, "R", { x: 50.8, y: 80.01 }); // R1.1 at (50.8, 76.2)
    place(e, "R", { x: 88.9, y: 95.25 }); // R2.1 at (88.9, 91.44)
    e.dispatch(ben, [wire({ x: 50.8, y: 76.2 }, { x: 114.3, y: 76.2 }), wire({ x: 88.9, y: 91.44 }, { x: 88.9, y: 63.5 })]);
    const l = label(e, { x: 63.5, y: 76.2 }), seen = everywhere(e, l);
    expect(seen.size).toBeGreaterThan(10);
    expect(seen.has("88.9,76.2")).toBe(false);
    expect(seen.has("91.44,76.2")).toBe(true); // past it
    // With a dot there they are one net: on the crossing and round the corner too.
    const joined = JSON.parse(JSON.stringify(e.state)) as Project;
    joined.sheets[S]!.junctions.push({ x: 88.9, y: 76.2 });
    let n = 0;
    const e2 = new Engine(joined, { now: () => "2027-01-01T13:00:00Z", newId: () => `n-${++n}` });
    const two = everywhere(e2, l);
    expect(two.has("88.9,76.2")).toBe(true);
    expect([...two].some((k) => k.startsWith("88.9,") && k !== "88.9,76.2")).toBe(true);
    // A wire's end on another's middle with no dot isn't a join.
    const tee = JSON.parse(JSON.stringify(e.state)) as Project;
    tee.sheets[S]!.wires[1]!.b = { x: 88.9, y: 76.2 };
    tee.sheets[S]!.junctions = [];
    const e3 = new Engine(tee, { now: () => "2027-01-01T13:00:00Z", newId: () => `m-${++n}` });
    expect([...everywhere(e3, l)].some((k) => k.startsWith("88.9,"))).toBe(false);
  });
  it("a label that is what joins two crossing wires stays", () => {
    const e = engine();
    e.dispatch(ben, [wire({ x: 50.8, y: 50.8 }, { x: 76.2, y: 50.8 }), wire({ x: 60.96, y: 40.64 }, { x: 60.96, y: 60.96 })]);
    expect(track(e, { x: 60.96, y: 50.8 })!.lines).toEqual([]);
  });
  it("doesn't move for a pointer that hardly did: off the grid, or in the middle of a slanted wire", () => {
    const e = engine();
    e.dispatch(ben, [wire({ x: 50.8, y: 50.8 }, { x: 76.2, y: 50.8 }), wire({ x: 50.8, y: 76.2 }, { x: 76.2, y: 101.6 }), wire({ x: 101.6, y: 50.8 }, { x: 127, y: 63.5 })]);
    const off = { x: 64.135, y: 50.8 }, t = track(e, off)!;
    expect(onTrack(t, off, { x: 64.185, y: 50.82 }, 1.27)).toEqual(off);
    const mid = { x: 63.5, y: 88.9 }, s = track(e, mid)!;
    expect(onTrack(s, mid, { x: 63.55, y: 88.9 }, 1.27)).toEqual(mid);
    expect(onTrack(s, mid, { x: 68.6, y: 94 }, 1.27)).toEqual({ x: 68.58, y: 93.98 });
    const flat = { x: 114.3, y: 57.15 }, f = track(e, flat)!, to = onTrack(f, flat, { x: 120, y: 60 }, 1.27);
    expect(onItsTrack(f, to)).toBe(true);
    expect(Math.hypot(to.x - 120, to.y - 60)).toBeLessThan(1);
  });
  it("a bus's name slides along the bus", () => {
    const e = engine();
    e.dispatch(ben, { type: "bus.add", args: { sheet: S, a: { x: 50.8, y: 50.8 }, b: { x: 76.2, y: 50.8 } } });
    const from = { x: 55.88, y: 50.8 }, u = e.dispatch(ben, { type: "label.add", args: { sheet: S, kind: "local", text: "D[0..7]", at: from } }).created[0]!;
    expect(onTrack(labelTrack(e.state.sheets[S]!, u)!, from, { x: 66, y: 60 }, 1.27)).toEqual({ x: 66.04, y: 50.8 });
  });
});
