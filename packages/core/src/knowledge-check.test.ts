/** The knowledge check (Qixi Q0592): which words say nothing, and what is missing in whose work. */
import { describe, expect, it } from "vitest";
import { Engine } from "./engine.ts";
import { knowledgeGaps, saysNothing, unexplainedNumbers } from "./knowledge-check.ts";
import { type LibSymbol, type Project, SCHEMA_VERSION } from "./model.ts";
import type { Actor, Provenance } from "./provenance.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const bot: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const other: Actor = { ...bot, id: "chat-2" };
const byMe = (p: Provenance | undefined) => p?.createdBy.id === bot.id;

const pin = (number: string, y: number) => ({ number, name: "", type: "passive" as const, at: { x: 0, y }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const lib = (libId: string): LibSymbol => ({ libId, fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: [pin("1", 10), pin("2", 0)] });
const sym = (uuid: string, ref: string, libId: string, value: string, x: number) => ({
  uuid, libId, at: { x, y: 0 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: value }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false,
  annotations: [{ path: "/root", reference: ref, unit: 1 }],
});
const label = (uuid: string, text: string, x: number, y: number) => ({ uuid, kind: "local" as const, text, at: { x, y }, angle: 0, size: 1.27 });
const made = (by: Actor, why?: string): Provenance => ({ origin: by.kind === "human" ? "human" : "ai", createdBy: by, createdAt: "2027-01-01T10:00:00Z", ...(why ? { why } : {}), verification: { level: "unverified", stale: false, history: [] } }) as Provenance;

/** U1 with C1, C2 and R1, drawn by the agent; R9 is Ben's. */
function design(): Project {
  const p = { u1: made(bot, "regulates the board's supply"), c1: made(bot, "placing the parts"), c2: made(bot, "placed generic:C for Device:C (the library stack's prefer library)"), r1: made(bot, "a light that shows the supply is on"), r9: made(ben), fb: made(bot), gnd: made(bot) };
  return {
    schemaVersion: SCHEMA_VERSION, name: "supply", rootFile: "r.kicad_sch", warnings: [], provenance: p, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": {
        file: "r.kicad_sch", uuid: "root",
        libSymbols: { "Device:C": lib("Device:C"), "Device:R": lib("Device:R"), "Chip:U": lib("Chip:U") },
        symbols: [sym("u1", "U1", "Chip:U", "LM317", 0), sym("c1", "C1", "Device:C", "100n", 20), sym("c2", "C2", "Device:C", "100n", 40), sym("r1", "R1", "Device:R", "330", 60), sym("r9", "R9", "Device:R", "1k", 80)],
        labels: [label("fb", "fb", 0, -10), label("gnd", "GND", 0, 0)],
        wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      },
    },
  };
}
let n = 0;
const engine = () => new Engine(design(), { now: () => "2027-01-01T11:00:00Z", newId: () => `id-${++n}` });
const on = (id: string) => ({ type: "symbol", id });
const say = (target: object, text: string, extra: object = {}) => ({ type: "knowledge.add", args: { target, kind: "role", text, sources: [], because: [], ...extra } }) as never;
const gaps = (e: Engine) => knowledgeGaps(e.state, { mine: byMe });
const of = (e: Engine, kind: string) => gaps(e).filter((g) => g.kind === kind).map((g) => g.of);

describe("words that say nothing", () => {
  it.each([
    ["R4 is a 10k resistor", ["10k", "Device:R"]], ["10 kΩ resistor", ["10k"]], ["The LM317.", ["LM317"]], ["Placed again in its row", []], ["capacitor C3, 100 nF", ["100n"]],
    ["USB C receptacle", ["USB_C_Receptacle"]], ["net fb", ["fb"]], ["", []],
  ])("%s", (text, names) => expect(saysNothing(text, names)).toBe(true));
  it.each([
    ["limits the LED's current", ["330"]], ["feedback", ["10k"]], ["Decouples U1", ["100n"]], ["pull-up", ["10k"]], ["Not known: the drawing doesn't show it", []], ["begrenzt den Strom", ["330"]], ["限流", ["330"]], ["bias", []], ["snubber", ["100n"]],
  ])("%s says something", (text, names) => expect(saysNothing(text, names)).toBe(false));
});

it("numbers that nothing explains", () => {
  const shown = new Set(["10k", "5v"]);
  expect(unexplainedNumbers("draws 20 mA from the 5 V supply", shown)).toEqual(["20 mA"]);
  expect(unexplainedNumbers("20 mA at most (datasheet p. 4)", shown)).toEqual([]);
  expect(unexplainedNumbers("with R2 it gives 3.3 V = 5 V × 2/3", shown)).toEqual([]);
  expect(unexplainedNumbers("one of 3 alike parts", shown)).toEqual([]);
});

describe("what is missing", () => {
  it("only the agent's own, the most important first, with its reason as a draft where that says something", () => {
    const g = gaps(engine());
    expect(g.map((x) => `${x.kind} ${x.of}`)).toEqual(["overview supply", "part U1", "part C1", "part C2", "part R1", "decision U1", "net fb", "group U1, C1, C2, R1"]);
    expect(g.find((x) => x.of === "R1")!.draft).toBe("a light that shows the supply is on");
    for (const c of ["C1", "C2"]) expect(g.find((x) => x.of === c)!.draft).toBeUndefined();
    expect(knowledgeGaps(design(), { mine: (p) => p?.createdBy.id === other.id })).toEqual([]);
    expect(knowledgeGaps(design()).map((x) => x.of)).toContain("R9");
  });
  it("a part is explained by a role, by a decision, or with its like in a described group", () => {
    const e = engine();
    e.dispatch(bot, [say(on("r1"), "330 resistor"), say(on("u1"), "makes the supply")]);
    expect(of(e, "part")).toEqual(["C1", "C2", "R1"]); // the first says nothing
    e.dispatch(bot, [say(on("u1"), "the person had one lying around", { kind: "decision", decision: { title: "LM317", alternatives: [] } })]);
    expect(of(e, "decision")).toEqual([]);
    e.dispatch(bot, [{ type: "knowledge.group.create", args: { name: "Decoupling", kind: "decoupling", description: "keeps U1's supply steady", members: [on("c1"), on("c2"), on("r1")] } } as never]);
    expect(of(e, "part")).toEqual(["R1"]); // alone of its kind there
    expect(of(e, "group")).toEqual([]);
  });
  it("a fact that a change made untrue: the agent's own, and another's on a part it changed", () => {
    const e = engine();
    e.dispatch(bot, [say(on("r1"), "limits the light's current")]);
    e.dispatch(ben, [say(on("c1"), "keeps the supply steady"), say(on("r9"), "a load")]);
    expect(of(e, "stale")).toEqual([]);
    const value = (id: string, v: string) => ({ type: "symbol.setField", args: { uuid: id, name: "Value", value: v } }) as never;
    e.dispatch(ben, [value("r1", "470")]);
    e.dispatch(ben, [value("r9", "2k")]);
    e.dispatch(bot, [value("c1", "220n")]);
    expect(gaps(e).filter((g) => g.kind === "stale").map((g) => [g.of, g.fact!.again])).toEqual([["R1", true], ["C1", false]]);
  });
  it("its own numbers without a source", () => {
    const e = engine();
    e.dispatch(bot, [say(on("r1"), "limits the light to 9 mA"), say(on("c1"), "holds the 100 nF the input wants"), say(on("c2"), "stable above 1 µF", { sources: ["datasheet p. 9"] })]);
    expect(of(e, "source")).toEqual(["9 mA"]);
  });
});
