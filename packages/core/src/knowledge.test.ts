import { describe, expect, it } from "vitest";
import { enrichedNetlist, isStale } from "./enrich.ts";
import { CommandError, Engine } from "./engine.ts";
import type { Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { loadProject, saveProject } from "./storage.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud) via Claude Code", onBehalfOf: "Ben" };
const other: Actor = { kind: "agent", id: "chat-2", model: "qwen3-coder-30b", provider: "ollama (local)" };

/** R1 between two labelled nets, IN and OUT. */
function project(): Project {
  const pin = (n: string, y: number) => ({ number: n, name: "", type: "passive" as const, at: { x: 0, y }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
  return {
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": {
        file: "r.kicad_sch", uuid: "root",
        libSymbols: { "Device:R": { libId: "Device:R", fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: [pin("1", 0), pin("2", 10)] } },
        symbols: [{ uuid: "r1", libId: "Device:R", at: { x: 0, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: "R1", Value: "100k" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: "R1", unit: 1 }] }],
        labels: [
          { uuid: "l1", kind: "local", text: "IN", at: { x: 0, y: 0 }, angle: 0, size: 1.27 },
          { uuid: "l2", kind: "local", text: "OUT", at: { x: 0, y: -10 }, angle: 0, size: 1.27 }, // library y is up: pin 2 lands at y = -10
        ],
        wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      },
    },
  };
}
let n = 0;
const host = () => ({ now: () => "t", newId: () => `id-${++n}` });
const fact = (target: object, extra = {}) => ({ type: "knowledge.add", args: { target, kind: "role", text: "grid leak", ...extra } });

describe("knowledge facts", () => {
  it("records who wrote a fact, keeps it off the undo stack, and saves it with the design", () => {
    const e = new Engine(project(), host());
    const { created } = e.dispatch(agent, [
      fact({ type: "symbol", id: "r1" }, { block: "Input stage", sources: ["datasheet"] }),
      fact({ type: "net", name: "/IN" }, { kind: "expected", text: "0 V DC", expected: { quantity: "DC voltage", unit: "V", nominal: 0, method: "calculated" } }),
    ]);
    expect(e.state.provenance[created[0]!]).toMatchObject({ origin: "ai", createdBy: agent });
    expect(e.state.knowledge[created[0]!]!.basis).toBe("Device:R|100k");
    expect(e.state.knowledge[created[1]!]!.basis).toBe("R1.1");
    expect(e.undo(ben)).toBeUndefined(); // nothing on the undo stack

    const back = loadProject(saveProject(e.state)).project;
    expect(back.knowledge).toEqual(e.state.knowledge);
  });

  it("marks a fact out of date when its part changes value, not when it moves", () => {
    const e = new Engine(project(), host());
    const id = e.dispatch(agent, fact({ type: "symbol", id: "r1" })).created[0]!;
    e.dispatch(ben, { type: "symbol.move", args: { uuid: "r1", at: { x: 5, y: 5 } } });
    expect(isStale(e.state, e.state.knowledge[id]!)).toBe(false);
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: "r1", name: "Value", value: "1M" } });
    expect(isStale(e.state, e.state.knowledge[id]!)).toBe(true);
  });

  it("only attaches to existing parts, pins and nets; agents remove only their own", () => {
    const e = new Engine(project(), host());
    expect(() => e.dispatch(agent, fact({ type: "net", name: "/NOPE" }))).toThrow(CommandError);
    expect(() => e.dispatch(agent, fact({ type: "point", at: { x: 0, y: 0 }, path: "/root" }))).toThrow(CommandError);
    const id = e.dispatch(agent, fact({ type: "pin", id: "r1", pin: "2" })).created[0]!;
    expect(e.state.knowledge[id]!.basis).toBe("Device:R|100k|pin 2|net /OUT");
    expect(() => e.dispatch(other, { type: "knowledge.remove", args: { uuid: id } })).toThrow(/their own facts/);
    e.dispatch(ben, { type: "knowledge.remove", args: { uuid: id } });
    expect(e.state.knowledge[id]).toBeUndefined();
  });

  it("builds an enriched netlist: parts and nets with their facts and provenance", () => {
    const e = new Engine(project(), host());
    e.dispatch(agent, [fact({ type: "symbol", id: "r1" }, { block: "Input stage" }), fact({ type: "pin", id: "r1", pin: "1" }, { text: "grid side" })]);
    const en = enrichedNetlist(e.state);
    expect(en.parts[0]).toMatchObject({ ref: "R1", value: "100k", blocks: ["Input stage"], facts: [{ text: "grid leak", stale: false, origin: "ai", verification: "unverified", by: "claude-opus-5-5 (anthropic (cloud) via Claude Code) for Ben" }] });
    expect(en.parts[0]!.pins.find((p) => p.pin === "1")).toMatchObject({ net: "/IN", facts: [{ text: "grid side" }] });
    expect(en.nets.map((x) => x.name).sort()).toEqual(["/IN", "/OUT"]);
  });

  it("treats all units of a part as one part (e.g. both triodes of a dual tube)", () => {
    const p = project();
    const sheet = p.sheets["r.kicad_sch"]!;
    sheet.symbols.push({ ...sheet.symbols[0]!, uuid: "r1b", unit: 2, annotations: [{ path: "/root", reference: "R1", unit: 2 }] });
    const e = new Engine(p, host());
    e.dispatch(agent, [fact({ type: "symbol", id: "r1" }, { text: "unit A" }), fact({ type: "symbol", id: "r1b" }, { text: "unit B" })]);
    const en = enrichedNetlist(e.state);
    expect(en.parts.map((x) => x.ref)).toEqual(["R1"]);
    expect(en.parts[0]!.facts.map((f) => f.text).sort()).toEqual(["unit A", "unit B"]);
  });

  it("groups parts and nets into a function with equations; members inherit it; changes mark it out of date (D0030)", () => {
    const e = new Engine(project(), host());
    const g = e.dispatch(agent, {
      type: "knowledge.group.create",
      args: { name: "Input divider", kind: "voltage divider", members: [{ type: "symbol", id: "r1" }, { type: "net", name: "/OUT" }] },
    }).created[0]!;
    e.dispatch(agent, fact({ type: "group", id: g }, { kind: "equation", text: "Output voltage", equation: { latex: "V_{out} = V_{in}\\frac{R_2}{R_1+R_2}", where: { R_1: "R1" }, model: "ideal", assumptions: ["no load"] } }));
    expect(() => e.dispatch(agent, { type: "knowledge.group.create", args: { name: "Input divider", kind: "x", members: [{ type: "symbol", id: "r1" }] } })).toThrow(/already exists/);

    const en = enrichedNetlist(e.state);
    expect(en.groups[0]).toMatchObject({ name: "Input divider", kind: "voltage divider", members: ["R1", "net /OUT"], stale: false, facts: [{ kind: "equation", equation: { model: "ideal" } }] });
    expect(en.parts[0]!.groups).toEqual(["Input divider"]);
    expect(en.nets.find((n) => n.name === "/OUT")!.groups).toEqual(["Input divider"]);
    expect(loadProject(saveProject(e.state)).project.groups).toEqual(e.state.groups);

    e.dispatch(ben, { type: "symbol.setField", args: { uuid: "r1", name: "Value", value: "1M" } });
    expect(enrichedNetlist(e.state).groups[0]!.stale).toBe(true);
    expect(isStale(e.state, Object.values(e.state.knowledge)[0]!)).toBe(true);

    // Another agent can't remove it; a person can, together with its facts.
    expect(() => e.dispatch(other, { type: "knowledge.group.remove", args: { uuid: g } })).toThrow(/their own groups/);
    e.dispatch(ben, { type: "knowledge.group.remove", args: { uuid: g } });
    expect(e.state.groups).toEqual({});
    expect(e.state.knowledge).toEqual({});
  });

  it("lets an agent record its person's verdict from chat, with their words; not for anyone else (D0031)", () => {
    const e = new Engine(project(), host());
    const id = e.dispatch(agent, fact({ type: "symbol", id: "r1" })).created[0]!;
    e.dispatch(agent, { type: "provenance.recordVerdict", args: { target: id, level: "verified", quote: "yes, that's the grid leak" } });
    const v = e.state.provenance[id]!.verification;
    expect(v.level).toBe("verified");
    expect(v.history.at(-1)).toMatchObject({ level: "verified", by: "Ben", recordedBy: "claude-opus-5-5 (chat-1)", quote: "yes, that's the grid leak" });
    // Not without the person's words, not for an agent acting for nobody, and agents still can't verify directly.
    expect(() => e.dispatch(agent, { type: "provenance.recordVerdict", args: { target: id, level: "verified", quote: "" } })).toThrow(CommandError);
    expect(() => e.dispatch(other, { type: "provenance.recordVerdict", args: { target: id, level: "disputed", quote: "wrong" } })).toThrow(/acting for a person/);
    expect(() => e.dispatch(agent, { type: "provenance.verify", args: { target: id } })).toThrow(/own work/); // Q0040: never its own work
  });
});
