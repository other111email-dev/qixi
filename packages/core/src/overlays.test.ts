import { describe, expect, it } from "vitest";
import type { Net } from "./connectivity.ts";
import { CommandError, Engine } from "./engine.ts";
import { batchTransactions } from "./history.ts";
import type { Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { resolveTarget } from "./resolve.ts";
import { ercAnchor, runErc } from "./erc.ts";
import { findWalkthroughs, isOrphaned } from "./overlays.ts";
import { loadProject, saveProject } from "./storage.ts";
import { type CrossNet, instancePaths, qualify, traceAcrossBoards } from "./system.ts";
import { tracePath } from "./trace.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)" };
const other: Actor = { kind: "agent", id: "chat-2", model: "claude-opus-5-5", provider: "anthropic (cloud)" };

function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": {
        file: "r.kicad_sch", uuid: "root", libSymbols: {
          "Device:R": { libId: "Device:R", fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
            pins: ["1", "2"].map((n) => ({ number: n, name: "", type: "passive" as const, at: { x: 0, y: 0 }, angle: 0, length: 1, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })) },
        },
        symbols: [{ uuid: "r1", libId: "Device:R", at: { x: 0, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: "R1" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: "R1", unit: 1 }] }],
        wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      },
    },
  };
}
let n = 0;
const host = () => ({ now: () => "t", newId: () => `id-${++n}` });
const highlight = (extra = {}) => ({ type: "overlay.add", args: { kind: "highlight", anchor: { type: "symbol", id: "r1" }, ...extra } });

describe("overlays", () => {
  it("records who drew an overlay, and keeps overlays off the design's undo stack", () => {
    const e = new Engine(project(), host());
    e.dispatch(ben, { type: "symbol.move", args: { uuid: "r1", at: { x: 5, y: 5 } } });
    const { created } = e.dispatch(agent, highlight({ text: "input divider" }), { why: "explaining the input stage" });
    expect(e.state.provenance[created[0]!]).toMatchObject({ origin: "ai", createdBy: agent, why: "explaining the input stage" });
    // Undo reverts Ben's move, not the agent's highlight.
    e.undo(ben);
    expect(e.state.sheets["r.kicad_sch"]!.symbols[0]!.at).toEqual({ x: 0, y: 0 });
    expect(Object.keys(e.state.overlays)).toEqual(created);
  });

  it("lets agents change only their own overlays; people can change any", () => {
    const e = new Engine(project(), host());
    const mine = e.dispatch(agent, highlight()).created[0]!;
    expect(() => e.dispatch(other, { type: "overlay.remove", args: { uuid: mine } })).toThrow(CommandError);
    expect(() => e.dispatch(other, { type: "overlay.update", args: { uuid: mine, text: "x" } })).toThrow(CommandError);
    // overlay.clear by another agent silently skips overlays that aren't theirs
    e.dispatch(other, { type: "overlay.clear", args: {} });
    expect(e.state.overlays[mine]).toBeDefined();
    e.dispatch(ben, { type: "overlay.remove", args: { uuid: mine } });
    expect(e.state.overlays[mine]).toBeUndefined();
  });

  it("a person removing one note can undo it; an agent's removal stays off the undo stack (D0170)", () => {
    const e = new Engine(project(), host());
    const [a, b] = e.dispatch(agent, [highlight({ text: "Fuel sender" }), highlight({ text: "keep me" })]).created;
    e.dispatch(ben, { type: "overlay.remove", args: { uuid: a! } });
    expect(e.state.overlays[a!]).toBeUndefined();
    e.undo(ben);
    expect(e.state.overlays[a!]?.text).toBe("Fuel sender");
    expect(e.state.overlays[b!]).toBeDefined();
    // The agent removes its own note: not a step anyone's Ctrl+Z brings back.
    e.dispatch(agent, { type: "overlay.remove", args: { uuid: b! } });
    expect(e.undo(ben)).toBeUndefined();
    expect(e.state.overlays[b!]).toBeUndefined();
  });

  it("clears by group", () => {
    const e = new Engine(project(), host());
    e.dispatch(agent, [highlight({ group: "trace:1" }), highlight({ group: "trace:1" }), highlight({ group: "other" })]);
    e.dispatch(agent, { type: "overlay.clear", args: { group: "trace:1" } });
    expect(Object.values(e.state.overlays).map((o) => o.group)).toEqual(["other"]);
  });

  it("notes about a deleted part are orphaned, come back with undo, and can be cleared on their own (D0083)", () => {
    const e = new Engine(project(), host());
    // An ERC note the way check_cell makes it: anchored to the pin, not a spot.
    const v = runErc(e.state).find((x) => x.rule === "pin_not_connected" && x.items[0]?.text === "R1.1")!;
    expect(ercAnchor(e.state, v)).toEqual({ type: "pin", id: "r1", pin: "1", path: v.sheetPath });
    const note = e.dispatch(other, { type: "overlay.add", args: { kind: "comment", text: "Pin not connected (R1.1)", anchor: ercAnchor(e.state, v), group: "erc" } }).created[0]!;
    const spot = e.dispatch(other, { type: "overlay.add", args: { kind: "comment", text: "look here", anchor: { type: "point", at: { x: 1, y: 1 }, path: "/root" } } }).created[0]!;
    expect(isOrphaned(e.state, e.state.overlays[note]!)).toBe(false);
    e.dispatch(ben, { type: "object.delete", args: { uuid: "r1" } });
    expect(isOrphaned(e.state, e.state.overlays[note]!)).toBe(true);
    expect(isOrphaned(e.state, e.state.overlays[spot]!)).toBe(false);
    // Undoing the delete brings the part back, and the note is about it again.
    e.undo(ben);
    expect(isOrphaned(e.state, e.state.overlays[note]!)).toBe(false);
    e.redo(ben);
    // Clearing orphans leaves everything else alone; an agent only clears its own.
    e.dispatch(agent, { type: "overlay.clear", args: { orphaned: true } });
    expect(e.state.overlays[note]).toBeDefined();
    e.dispatch(ben, { type: "overlay.clear", args: { orphaned: true } });
    expect(Object.keys(e.state.overlays)).toEqual([spot]);
  });

  it("saves only persisted overlays, and all walkthroughs", () => {
    const e = new Engine(project(), host());
    e.dispatch(agent, [highlight({ lifetime: "ephemeral" }), highlight({ lifetime: "persisted", text: "keep me" })]);
    e.dispatch(agent, { type: "walkthrough.create", args: { title: "Input stage", steps: [{ anchor: { type: "pin", id: "r1", pin: "1" }, text: "Signal enters here" }] } });
    const files = saveProject(e.state, batchTransactions(e.log, e.state, 1));
    const back = loadProject(files).project;
    expect(Object.values(back.overlays).map((o) => o.text)).toEqual(["keep me"]);
    expect(Object.values(back.walkthroughs)[0]!.title).toBe("Input stage");
    expect(Object.entries(files).find(([k]) => k.startsWith("history/"))?.[1]).toContain("drew highlight on R1");
  });
});

describe("tracePath", () => {
  const node = (s: string) => ({ ref: s.split(".")[0]!, pin: s.split(".")[1]!, pinName: "", pinType: "passive" as const });
  const net = (name: string, pins: string[], power = false): Net => ({ name, nodes: pins.map(node), power });
  // IN → R1 → MID → R2 → OUT, with both resistors' other pins also on GND via C1/C2.
  const nets = [
    net("/IN", ["J1.1", "R1.1"]),
    net("/MID", ["R1.2", "R2.1", "C1.1"]),
    net("/OUT", ["R2.2", "J2.1", "C2.1"]),
    net("GND", ["C1.2", "C2.2", "J1.2", "J2.2"], true),
  ];

  it("finds the route through parts", () => {
    const r = tracePath(nets, "J1", "J2")!;
    expect(r.steps.map((s) => (s.kind === "net" ? s.name : s.kind === "part" ? s.ref : `${s.ref}.${s.pin}`))).toEqual(["J1.1", "/IN", "R1", "/MID", "R2", "/OUT", "J2.1"]);
    expect(r.parts).toBe(2);
  });

  it("doesn't take shortcuts through power nets", () => {
    // J1.2 → GND → J2.2 would be shorter; it must not be used for part-to-part traces.
    expect(tracePath(nets, "J1", "J2")!.steps.some((s) => s.kind === "net" && s.name === "GND")).toBe(false);
  });

  it("returns undefined when there is no route", () => {
    expect(tracePath([net("A", ["X.1"]), net("B", ["Y.1"])], "X", "Y")).toBeUndefined();
  });
});

describe("resolveTarget", () => {
  it("resolves parts, pins and nets, and explains failures", () => {
    const p = project();
    expect(resolveTarget(p, "R1.2", []).anchors).toEqual([{ type: "pin", id: "r1", pin: "2", path: "/root" }]);
    expect(resolveTarget(p, "R1", []).anchors).toEqual([{ type: "symbol", id: "r1", path: "/root" }]);
    expect(resolveTarget(p, "IN", ["/IN"]).anchors).toEqual([{ type: "net", name: "/IN" }]);
    expect(() => resolveTarget(p, "R1.9", [])).toThrow(/no pin "9"/);
    expect(() => resolveTarget(p, "R", [])).toThrow(/Did you mean: R1/);
  });
});

describe("traceAcrossBoards (D0120)", () => {
  const n = (s: string) => ({ ref: s.split(".")[0]!, pin: s.split(".")[1]!, pinName: "", pinType: "passive" as const });
  const cross = (members: { path: string; net: string }[], pins: string[], power = false): CrossNet => ({ name: members.map((m) => qualify(m.path, m.net)).join(" = "), nodes: pins.map(n), power, members });
  // Board A1: J1 → R1 → U1; cable W1 joins A1's OUT to A2's IN; board A2: J5 → U9.
  const nets = [
    cross([{ path: "A1", net: "/IN" }], ["A1:J1.1", "A1:R1.1"]),
    cross([{ path: "A1", net: "/OUT" }, { path: "A2", net: "/IN" }, { path: "", net: "/CABLE" }], ["A1:R1.2", "A1:U1.1", "A2:J5.1", "A2:U9.1"]),
    cross([{ path: "A1", net: "GND" }, { path: "A2", net: "GND" }], ["A1:J1.2", "A2:J5.2"], true),
  ];

  it("walks from a part on one board to a part on another, through the net that joins them", () => {
    const r = traceAcrossBoards(nets, "A1:J1", "A2:U9")!;
    expect(r.steps.map((s) => (s.kind === "net" ? s.name : s.kind === "part" ? s.ref : `${s.ref}.${s.pin}`))).toEqual(["A1:J1.1", "A1:/IN", "A1:R1", "A1:/OUT = A2:/IN = /CABLE", "A2:U9.1"]);
    expect(r.crossings).toHaveLength(2);
    expect(r.crossings[1]!.members.map((m) => m.path)).toEqual(["A1", "A2", ""]);
  });

  it("takes a net of another board as an end point, by any of its names", () => {
    expect(traceAcrossBoards(nets, "A1:J1", "A2:/IN")).toBeDefined();
    expect(traceAcrossBoards(nets, "A1:J1", "A2:IN")).toBeDefined();
  });

  it("finds the instances of an item and never crosses ground between boards", () => {
    expect(instancePaths({ instances: [{ path: "", item: "s", name: "s" }, { path: "A1", item: "b", name: "b" }, { path: "A2", item: "b", name: "b" }], nets: [], problems: [] }, "b")).toEqual(["A1", "A2"]);
    expect(traceAcrossBoards(nets, "A1:J1.2", "A2:J5.2")).toBeDefined(); // power only as end points
    expect(traceAcrossBoards([nets[0]!, nets[2]!], "A1:R1", "A2:U9")).toBeUndefined();
  });
});

describe("finding a walkthrough by what someone calls it", () => {
  const all = [{ id: "walk-top-1", title: "Opening the lid" }, { id: "walk-top-2", title: "Closing the lid" }, { id: "walk-top-3", title: "Walk" }];
  const find = (q: string, exact?: boolean) => findWalkthroughs(all, (w) => w.id, q, exact).map((w) => w.id);
  it("a whole title before the start of an id; a part of a title gives all that fit, never the first", () => {
    expect(find("walk")).toEqual(["walk-top-3"]);
    expect(find("closing")).toEqual(["walk-top-2"]);
    expect(find("lid")).toEqual(["walk-top-1", "walk-top-2"]);
    expect(find("walk-top")).toEqual(["walk-top-1", "walk-top-2", "walk-top-3"]);
    expect(find("lid", true)).toEqual([]);
    expect(find("closing the lid", true)).toEqual(["walk-top-2"]);
    expect(find(" ")).toEqual([]);
  });
});
