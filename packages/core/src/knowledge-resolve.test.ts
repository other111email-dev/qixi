/**
 * Phase 4 knowledge layer through the command API (D0086, D0087): group
 * inheritance and precedence, out-of-date reasons, re-confirm / retire /
 * suggest, the provenance filter, the release check, and the format.
 */
import { describe, expect, it } from "vitest";
import { enrichedNetlist } from "./enrich.ts";
import { Engine } from "./engine.ts";
import { DEFAULT_FILTER, explainFact, factHeadline, netInWords, passesFilter, resolveKnowledge, staleReason, staleSubjects } from "./knowledge-resolve.ts";
import { type LibSymbol, type Project, SCHEMA_VERSION } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { releaseCheck, releaseText } from "./release.ts";
import { batchTransactions } from "./history.ts";
import { loadProject, saveProjectV24 } from "./storage.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };

const pin = (number: string, y: number) => ({ number, name: "", type: "passive" as const, at: { x: 0, y }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const lib = (libId: string): LibSymbol => ({ libId, fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: [pin("1", 10), pin("2", 0)] });
const sym = (uuid: string, ref: string, libId: string, value: string, x: number) => ({
  uuid, libId, at: { x, y: 0 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: value }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false,
  annotations: [{ path: "/root", reference: ref, unit: 1 }],
});
const label = (uuid: string, text: string, x: number, y: number) => ({ uuid, kind: "local" as const, text, at: { x, y }, angle: 0, size: 1.27 });

/** U1 (pin 1 on 3V3, pin 2 on GND) with decoupling caps C1 and C2 between 3V3 and GND. */
function design(): Project {
  return {
    schemaVersion: SCHEMA_VERSION, name: "decoupling", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": {
        file: "r.kicad_sch", uuid: "root",
        libSymbols: { "Device:C": lib("Device:C"), "Chip:U": lib("Chip:U") },
        symbols: [sym("c1", "C1", "Device:C", "100n", 0), sym("c2", "C2", "Device:C", "100n", 20), sym("u1", "U1", "Chip:U", "MCU", 40)],
        labels: [0, 20, 40].flatMap((x) => [label(`v${x}`, "3V3", x, -10), label(`g${x}`, "GND", x, 0)]),
        wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      },
    },
  };
}
let n = 0;
const host = () => ({ now: () => "2026-11-18T10:00:00Z", newId: () => `id-${++n}` });
const fact = (target: object, extra: object = {}) => ({ type: "knowledge.add", args: { target, kind: "role", text: "decouples U1's supply", ...extra } });
const expected = (target: object, nominal: number, extra: object = {}) =>
  fact(target, { kind: "expected", text: `${nominal} V across it`, expected: { quantity: "DC voltage", unit: "V", nominal, method: "calculated" }, ...extra });

/** The PLAN demo: a "decoupling" group with C1 and C2, facts on the group, one own fact on C1. */
function demo() {
  const e = new Engine(design(), host());
  const g = e.dispatch(agent, { type: "knowledge.group.create", args: { name: "U1 decoupling", kind: "decoupling", members: [{ type: "symbol", id: "c1" }, { type: "symbol", id: "c2" }] } }).created[0]!;
  const [role, volts] = e.dispatch(agent, [fact({ type: "group", id: g }), expected({ type: "group", id: g }, 3.3)], { why: "explaining the supply" }).created as [string, string];
  return { e, g, role, volts };
}

describe("knowledge inheritance and precedence (D0086)", () => {
  it("members inherit a group's facts, with where they came from", () => {
    const { e, g, role, volts } = demo();
    const r = resolveKnowledge(e.state, { type: "symbol", id: "c1" });
    expect(r.title).toBe("C1");
    expect(r.groups.map((x) => [x.group.name, x.member, x.stale])).toEqual([["U1 decoupling", "C1", false]]);
    expect(r.facts.map((x) => [x.fact.uuid, x.source])).toEqual([
      [role, { via: "group", group: g, name: "U1 decoupling", kind: "decoupling", member: "C1", memberType: "symbol", size: 2, depth: 1, chain: ["U1 decoupling"] }],
      [volts, { via: "group", group: g, name: "U1 decoupling", kind: "decoupling", member: "C1", memberType: "symbol", size: 2, depth: 1, chain: ["U1 decoupling"] }],
    ]);
    expect(r.facts[0]).toMatchObject({ origin: "ai", level: "unverified", stale: false, by: "claude-opus-5-5 via anthropic (cloud) (chat-1)" });
    // U1 is not in the group: nothing inherited.
    expect(resolveKnowledge(e.state, { type: "symbol", id: "u1" }).facts).toEqual([]);
    // "Why is this here?"
    const why = explainFact(e.state, r, r.facts[0]!);
    expect(why[0]).toBe('Inherited from group "U1 decoupling" (decoupling): C1 is one of its 2 members, and a group\'s facts apply to every member.');
    expect(why).toContain("Reason given: explaining the supply");
    expect(why).toContain("Not verified by anyone yet.");
  });

  it("a member's own fact on the same topic replaces the inherited one; other facts add up", () => {
    const { e, volts } = demo();
    const own = e.dispatch(ben, expected({ type: "symbol", id: "c1" }, 3.0, { text: "3.0 V: sits after the LDO's drop" })).created[0]!;
    const c1 = resolveKnowledge(e.state, { type: "symbol", id: "c1" });
    expect(c1.facts[0]!.fact.uuid).toBe(own); // own first
    expect(c1.facts.find((x) => x.fact.uuid === volts)!.overriddenBy).toBe(own);
    expect(c1.facts.find((x) => x.fact.kind === "role")!.overriddenBy).toBeUndefined();
    expect(explainFact(e.state, c1, c1.facts.find((x) => x.fact.uuid === volts)!)).toContain(`Replaced here by #${own.slice(0, 8)} (C1's own fact) on the same topic (expected:dc voltage): more specific facts take precedence (own, then part, then the nearest and smallest group).`);
    // C2 still gets the group's value.
    expect(resolveKnowledge(e.state, { type: "symbol", id: "c2" }).facts.find((x) => x.fact.uuid === volts)!.overriddenBy).toBeUndefined();
  });

  it("between groups the smaller (more specific) one wins; explicit topics work for any kind", () => {
    const { e, g } = demo();
    const all = e.dispatch(agent, { type: "knowledge.group.create", args: { name: "All 3V3 caps", kind: "decoupling", members: [{ type: "symbol", id: "c1" }, { type: "symbol", id: "c2" }, { type: "symbol", id: "u1" }] } }).created[0]!;
    const [wide, narrow] = e.dispatch(agent, [
      fact({ type: "group", id: all }, { kind: "note", text: "X7R, 10 V", topic: "Dielectric" }),
      fact({ type: "group", id: g }, { kind: "note", text: "X5R, 6.3 V", topic: "dielectric" }),
    ]).created as [string, string];
    const c1 = resolveKnowledge(e.state, { type: "symbol", id: "c1" });
    expect(c1.facts.find((x) => x.fact.uuid === wide)!.overriddenBy).toBe(narrow);
    expect(c1.facts.find((x) => x.fact.uuid === narrow)!.overriddenBy).toBeUndefined();
  });

  it("a pin inherits its part's facts and the groups that list it", () => {
    const e = new Engine(design(), host());
    const part = e.dispatch(agent, fact({ type: "symbol", id: "u1" }, { text: "the MCU" })).created[0]!;
    const g = e.dispatch(agent, { type: "knowledge.group.create", args: { name: "Supply pins", kind: "power", members: [{ type: "pin", id: "u1", pin: "1" }] } }).created[0]!;
    const gf = e.dispatch(agent, fact({ type: "group", id: g }, { text: "needs 3.3 V ± 5 %" })).created[0]!;
    const p1 = resolveKnowledge(e.state, { type: "pin", id: "u1", pin: "1" });
    expect(p1.title).toBe("U1.1");
    expect(p1.facts.map((x) => [x.fact.uuid, x.source.via])).toEqual([[part, "part"], [gf, "group"]]);
    expect(resolveKnowledge(e.state, { type: "pin", id: "u1", pin: "2" }).facts.map((x) => x.fact.uuid)).toEqual([part]);
    // The enriched netlist lists inherited facts where they apply.
    const en = enrichedNetlist(e.state);
    const u1 = en.parts.find((x) => x.ref === "U1")!;
    expect(en.version).toBe(2);
    expect(u1.pins.find((x) => x.pin === "1")!.inherited).toMatchObject([{ uuid: gf, from: "group Supply pins" }]);
    expect(u1.inherited).toEqual([]);
  });

  it("the enriched netlist includes facts parts inherit from groups, with precedence", () => {
    const { e, volts } = demo();
    const own = e.dispatch(ben, expected({ type: "symbol", id: "c1" }, 3.0)).created[0]!;
    const en = enrichedNetlist(e.state);
    const c1 = en.parts.find((x) => x.ref === "C1")!, c2 = en.parts.find((x) => x.ref === "C2")!;
    expect(c1.facts.map((f) => f.uuid)).toEqual([own]);
    expect(c1.inherited.map((f) => [f.text, f.from, f.overriddenBy])).toEqual([
      ["decouples U1's supply", "group U1 decoupling", undefined],
      ["3.3 V across it", "group U1 decoupling", own],
    ]);
    expect(c2.inherited.find((f) => f.uuid === volts)).toMatchObject({ topic: "expected:dc voltage" });
    expect(c2.inherited.find((f) => f.uuid === volts)!.overriddenBy).toBeUndefined();
  });
});

describe("out of date, re-confirm, retire, suggest (D0086)", () => {
  it("says what changed: changing C1's value makes its facts and the group's out of date", () => {
    const { e, g, role } = demo();
    const own = e.dispatch(agent, fact({ type: "symbol", id: "c1" }, { text: "local bypass" })).created[0]!;
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: "c1", name: "Value", value: "1u" } });
    const c1 = resolveKnowledge(e.state, { type: "symbol", id: "c1" });
    expect(c1.facts.find((x) => x.fact.uuid === own)).toMatchObject({ stale: true, staleWhy: "value changed: 100n → 1u" });
    expect(c1.facts.find((x) => x.fact.uuid === role)).toMatchObject({ stale: true, staleWhy: "C1: value changed: 100n → 1u" });
    expect(c1.groups[0]).toMatchObject({ stale: true, staleWhy: "C1: value changed: 100n → 1u" });
    // C2 sees the group's facts out of date too.
    expect(resolveKnowledge(e.state, { type: "symbol", id: "c2" }).facts.every((x) => x.stale)).toBe(true);
    expect(staleSubjects(e.state).map((s) => [s.title, s.facts.length])).toEqual([["C1", 3], ["C2", 2]]);
    expect(explainFact(e.state, c1, c1.facts.find((x) => x.fact.uuid === own)!)).toContain("Out of date: value changed: 100n → 1u. A person can re-confirm it if it still holds, or retire it.");
    // Wiring: moving C2's 3V3 label off its pin.
    e.dispatch(ben, { type: "label.move", args: { uuid: "v20", at: { x: 25, y: -10 } } });
    const net = e.dispatch(agent, fact({ type: "net", name: "/GND" }, { text: "ground" })).created[0]!;
    expect(e.state.knowledge[net]).toBeDefined();
    expect(resolveKnowledge(e.state, { type: "group", id: g }).facts.every((x) => x.stale)).toBe(true);
  });

  it("only a person re-confirms or retires; an agent suggests, and the person decides", () => {
    const { e, g, role, volts } = demo();
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: "c1", name: "Value", value: "1u" } });
    expect(() => e.dispatch(agent, { type: "knowledge.reconfirm", args: { target: role } })).toThrow(/only be done by a human/);
    expect(() => e.dispatch(agent, { type: "knowledge.retire", args: { target: role } })).toThrow(/only be done by a human/);
    expect(() => e.dispatch(agent, { type: "knowledge.suggest", args: { target: role, action: "retire" } })).toThrow(/Say why/);
    e.dispatch(agent, { type: "knowledge.suggest", args: { target: volts, action: "retire", why: "1 µF changes nothing about the voltage, but the group should be split" } });
    e.dispatch(agent, { type: "knowledge.suggest", args: { target: role, action: "reconfirm", why: "a bigger cap still decouples" } });
    expect(e.state.knowledge[role]!.suggestion).toMatchObject({ action: "reconfirm", by: "claude-opus-5-5 (chat-1)" });
    expect(() => e.dispatch(ben, { type: "knowledge.suggest", args: { target: role, action: "retire", why: "x" } })).toThrow(/People re-confirm or retire directly/);

    // Ben re-confirms the role: up to date again, verified by him, old basis kept, suggestion gone.
    e.dispatch(ben, { type: "knowledge.reconfirm", args: { target: role, note: "1 µF is fine" } });
    const f = e.state.knowledge[role]!;
    expect(f.reconfirmed).toEqual([{ by: "Ben", at: "2026-11-18T10:00:00Z", from: "Device:C|100n ; Device:C|100n", note: "1 µF is fine" }]);
    expect(f.suggestion).toBeUndefined();
    expect(e.state.provenance[role]!.verification).toMatchObject({ level: "verified", history: [{ by: "Ben", note: "re-confirmed after a change: 1 µF is fine" }] });
    const c1 = resolveKnowledge(e.state, { type: "symbol", id: "c1" });
    expect(c1.facts.find((x) => x.fact.uuid === role)!.stale).toBe(false);
    expect(() => e.dispatch(ben, { type: "knowledge.reconfirm", args: { target: role } })).toThrow(/isn't out of date/);
    // The group itself.
    e.dispatch(ben, { type: "knowledge.reconfirm", args: { target: g } });
    expect(resolveKnowledge(e.state, { type: "symbol", id: "c1" }).groups[0]!.stale).toBe(false);

    // Ben retires the voltage fact: kept, hidden by the default filter, out of the release check.
    e.dispatch(ben, { type: "knowledge.retire", args: { target: volts, note: "split the group instead" } });
    const r = resolveKnowledge(e.state, { type: "symbol", id: "c1" }).facts.find((x) => x.fact.uuid === volts)!;
    expect(r).toMatchObject({ retired: true });
    expect(passesFilter(r, DEFAULT_FILTER)).toBe(false);
    expect(passesFilter(r, { ...DEFAULT_FILTER, retired: true })).toBe(true);
    expect(releaseCheck(e.state).blockers.filter((b) => b.id === volts)).toEqual([]);
    e.dispatch(ben, { type: "knowledge.retire", args: { target: volts, restore: true } });
    expect(e.state.knowledge[volts]!.retired).toBeUndefined();
  });

  it("filters by origin and verification level", () => {
    const { e, role } = demo();
    const mine = e.dispatch(ben, fact({ type: "symbol", id: "c1" }, { text: "Ben's note" })).created[0]!;
    e.dispatch(ben, { type: "provenance.verify", args: { target: role } });
    const facts = resolveKnowledge(e.state, { type: "symbol", id: "c1" }).facts;
    const shown = (origins: ("human" | "ai" | "imported")[], levels: ("unverified" | "verified")[] = []) => facts.filter((x) => passesFilter(x, { ...DEFAULT_FILTER, origins, levels })).map((x) => x.fact.uuid).sort();
    expect(shown(["human"])).toEqual([mine]);
    expect(shown(["ai"])).toHaveLength(2);
    expect(shown(["ai"], ["unverified"])).toHaveLength(1); // "everything an AI added that no human verified"
    expect(shown([], ["verified"])).toEqual([role]);
    expect(shown(["imported"])).toEqual([]);
  });
});

describe("release check (D0087)", () => {
  it("counts the system netlist's problems like ERC's (D0125)", () => {
    const { e } = demo();
    const sys = [
      { severity: "error", code: "item-missing", path: "A2", message: "A2: no design at products/gone" },
      { severity: "warn", code: "block-stale", path: "A1", message: "A1 (main): the board's connectors changed" },
      { severity: "info", code: "unconnected-interface", path: "A1", message: "A1 pin J1.3 isn't connected" },
    ] as const;
    const r = releaseCheck(e.state, undefined, [...sys]);
    expect(r.blockers.map((b) => b.kind)).toEqual(["system-error"]);
    expect(r.blockers[0]!).toMatchObject({ where: ["A2"], text: "System error: A2: no design at products/gone" });
    expect(r.warnings.filter((w) => w.kind === "system-warning").map((w) => w.text)).toEqual(["System warning: A1 (main): the board's connectors changed", "System note: A1 pin J1.3 isn't connected"]);
    expect(releaseCheck(e.state).blockers).toEqual([]);
  });
  it("lists what blocks a release; critical parts are set by people only", () => {
    const { e, role } = demo();
    expect(releaseCheck(e.state)).toMatchObject({ ok: true, critical: [], block: false });
    expect(releaseCheck(e.state).warnings.filter((w) => w.kind !== "erc-warning").map((w) => w.kind)).toEqual(["unverified-ai", "unverified-ai"]);

    expect(() => e.dispatch(agent, { type: "release.rules.set", args: { critical: [] } })).toThrow(/only be done by a human/);
    e.dispatch(ben, { type: "release.rules.set", args: { critical: [{ type: "symbol", id: "c1" }] } });
    let r = releaseCheck(e.state);
    expect(r.ok).toBe(false);
    expect(r.critical).toEqual(["C1"]);
    expect(r.blockers.map((b) => [b.kind, b.where])).toEqual([["unverified-ai-critical", ["C1"]], ["unverified-ai-critical", ["C1"]]]);

    // Ben verifies those; then changes C1's value, an agent disputes nothing but leaves a comment and a proposal.
    e.dispatch(ben, Object.keys(e.state.knowledge).map((target) => ({ type: "provenance.verify", args: { target } })));
    expect(releaseCheck(e.state).ok).toBe(true);
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: "c1", name: "Value", value: "1u" } });
    e.dispatch(agent, { type: "comment.add", args: { text: "Is 1 µF right here?", anchor: { type: "symbol", id: "c1" } } });
    e.dispatch(ben, { type: "provenance.dispute", args: { target: role, note: "not only U1" } });
    r = releaseCheck(e.state);
    expect(r.blockers.map((b) => b.kind).sort()).toEqual(["comment", "disputed", "stale-fact", "stale-fact", "stale-group"]);
    expect(r.blockers.find((b) => b.kind === "stale-group")!.text).toBe('Group "U1 decoupling" is out of date: C1: value changed: 100n → 1u');
    expect(releaseText(r)).toMatch(/^Release check: 5 blockers \(warn only; a person can make them stop exports\)\.\nCritical parts: C1\./);

    // A critical group makes every member critical; block = stop exports.
    e.dispatch(ben, { type: "release.rules.set", args: { critical: [{ type: "group", id: Object.keys(e.state.groups)[0]! }], block: true } });
    expect(releaseCheck(e.state)).toMatchObject({ critical: ["C1", "C2"], block: true });
  });

  it("includes ERC errors and agents' open suggestions", () => {
    const { e, role } = demo();
    e.dispatch(agent, { type: "knowledge.suggest", args: { target: role, action: "retire", why: "duplicate" } });
    // Two outputs on one net: an ERC error.
    const s = e.state.sheets["r.kicad_sch"]!.libSymbols["Chip:U"]!;
    const p = JSON.parse(JSON.stringify(e.state)) as Project;
    p.sheets["r.kicad_sch"]!.libSymbols["Chip:U"] = { ...s, pins: [{ ...s.pins[0]!, type: "output" }, s.pins[1]!] };
    p.sheets["r.kicad_sch"]!.libSymbols["Device:C"] = { ...s, libId: "Device:C", pins: [{ ...s.pins[0]!, type: "output" }, s.pins[1]!] };
    const kinds = releaseCheck(p).blockers.map((b) => b.kind);
    expect(kinds).toContain("suggestion");
    expect(kinds).toContain("erc-error");
  });
});

describe("format v7", () => {
  it("saves release rules and the new fact fields, and loads v6 saves", () => {
    const { e, role } = demo();
    const d = e.dispatch(agent, fact({ type: "symbol", id: "c1" }, { kind: "decision", text: "Two 100 nF instead of one 220 nF", decision: { title: "Two 100 nF caps", alternatives: ["one 220 nF"], context: "lower ESL" } })).created[0]!;
    const withWhy = e.dispatch(agent, fact({ type: "symbol", id: "c1" }, { text: "close to U1 pin 1", because: [d] })).created[0]!;
    expect(() => e.dispatch(agent, fact({ type: "symbol", id: "c1" }, { because: [role] }))).toThrow(/not a decision fact/);
    expect(() => e.dispatch(agent, fact({ type: "symbol", id: "c1" }, { kind: "decision" }))).toThrow(/needs `decision`/);
    e.dispatch(ben, { type: "release.rules.set", args: { critical: [{ type: "symbol", id: "u1" }], block: true } });
    const files = saveProjectV24(e.state);
    expect(JSON.parse(files["knowledge/release.json"]!)).toEqual({ block: true, critical: [{ id: "u1", type: "symbol" }] });
    const back = loadProject(files).project;
    expect(back.release).toEqual(e.state.release);
    expect(back.knowledge).toEqual(e.state.knowledge);
    const c1 = resolveKnowledge(back, { type: "symbol", id: "c1" });
    expect(explainFact(back, c1, c1.facts.find((x) => x.fact.uuid === withWhy)!)).toContain(`Decision behind it: "Two 100 nF caps" (#${d.slice(0, 8)}, unverified).`);

    // A v6 save (no new fields) loads as v7.
    const old: Record<string, string> = { ...files, "project.json": JSON.stringify({ ...JSON.parse(files["project.json"]!), schemaVersion: 6 }) };
    const v6 = { ...old };
    delete v6["knowledge/release.json"];
    const facts = JSON.parse(v6["knowledge/facts.json"]!) as Record<string, Record<string, unknown>>;
    for (const f of Object.values(facts)) for (const k of ["topic", "decision", "because", "reconfirmed", "retired", "suggestion"]) delete f[k];
    v6["knowledge/facts.json"] = JSON.stringify(facts);
    const p6 = loadProject(v6).project;
    expect(p6.schemaVersion).toBe(SCHEMA_VERSION);
    expect(p6.knowledge[role]).toMatchObject({ because: [], reconfirmed: [] });
    expect(p6.release).toBeUndefined();
  });
});

describe("nested knowledge groups (D0106)", () => {
  /** "power supply" contains "decoupling" (C1, C2), which is inside it; U1 is a direct member of "power supply". */
  function nested() {
    const e = new Engine(design(), host());
    const ps = e.dispatch(ben, { type: "knowledge.group.create", args: { name: "power supply", kind: "power supply", members: [{ type: "symbol", id: "u1" }] } }).created[0]!;
    const dec = e.dispatch(agent, { type: "knowledge.group.create", args: { name: "decoupling", kind: "decoupling", members: [{ type: "symbol", id: "c1" }, { type: "symbol", id: "c2" }] } }).created[0]!;
    const reg = e.dispatch(agent, { type: "knowledge.group.create", args: { name: "regulator", kind: "LDO", members: [{ type: "symbol", id: "c2" }], parent: ps } }).created[0]!;
    e.dispatch(agent, { type: "knowledge.group.setParent", args: { uuid: dec, parent: ps } });
    const [psRole, psVolts] = e.dispatch(ben, [fact({ type: "group", id: ps }, { text: "powers the board" }), expected({ type: "group", id: ps }, 3.3)]).created as [string, string];
    return { e, ps, dec, reg, psRole, psVolts };
  }

  it("members inherit through two levels, and Why shows the chain", () => {
    const { e, ps, dec, psRole } = nested();
    // Three levels: "power supply" inside "board".
    const board = e.dispatch(ben, { type: "knowledge.group.create", args: { name: "board", kind: "board", members: [] } }).created[0]!;
    e.dispatch(ben, { type: "knowledge.group.setParent", args: { uuid: ps, parent: board } });
    const boardRole = e.dispatch(ben, fact({ type: "group", id: board }, { text: "the whole board" })).created[0]!;
    const c1 = resolveKnowledge(e.state, { type: "symbol", id: "c1" });
    expect(c1.groups.map((g) => [g.group.name, g.depth, g.chain.join(" → ")])).toEqual([["decoupling", 1, "decoupling"], ["power supply", 2, "decoupling → power supply"], ["board", 3, "decoupling → power supply → board"]]);
    const inherited = c1.facts.find((r) => r.fact.uuid === psRole)!;
    expect(inherited.source).toMatchObject({ via: "group", group: ps, depth: 2, chain: ["decoupling", "power supply"], member: "C1", size: 3 });
    expect(c1.facts.some((r) => r.fact.uuid === boardRole)).toBe(true);
    expect(explainFact(e.state, c1, inherited)[0]).toBe('Inherited through nested groups: C1 → decoupling → power supply. "power supply" (power supply) has 3 members counting the groups inside it, and a group\'s facts apply to every member at every level.');
    // A group inherits from the groups it's inside.
    const g = resolveKnowledge(e.state, { type: "group", id: dec });
    expect(g.facts.map((r) => r.fact.uuid)).toContain(psRole);
    expect(g.groups.map((x) => x.group.name)).toEqual(["power supply", "board"]);
    // Out-of-date facts on the outer group mark the inner group's members.
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: "u1", name: "Value", value: "MCU2" } });
    expect(staleSubjects(e.state).map((s) => s.title).sort()).toEqual(["C1", "C2", "U1"]);
    expect(enrichedNetlist(e.state).groups.find((x) => x.name === "decoupling")!.parent).toBe("power supply");
  });

  it("precedence: nearer group beats an outer one; at the same depth the smaller wins", () => {
    const { e, dec, reg, psVolts } = nested();
    const decVolts = e.dispatch(agent, expected({ type: "group", id: dec }, 3.0)).created[0]!;
    const c1 = resolveKnowledge(e.state, { type: "symbol", id: "c1" });
    expect(c1.facts.find((r) => r.fact.uuid === psVolts)!.overriddenBy).toBe(decVolts);
    expect(c1.facts.find((r) => r.fact.uuid === decVolts)!.overriddenBy).toBeUndefined();
    // C2 is in "decoupling" (2 members) and "regulator" (1) directly: the smaller wins at depth 1.
    const regVolts = e.dispatch(agent, expected({ type: "group", id: reg }, 3.1)).created[0]!;
    const c2 = resolveKnowledge(e.state, { type: "symbol", id: "c2" });
    expect(c2.facts.find((r) => r.fact.uuid === decVolts)!.overriddenBy).toBe(regVolts);
    expect(c2.facts.find((r) => r.fact.uuid === psVolts)!.overriddenBy).toBe(regVolts);
    // Own still beats everything.
    const own = e.dispatch(ben, expected({ type: "symbol", id: "c2" }, 3.29)).created[0]!;
    expect(resolveKnowledge(e.state, { type: "symbol", id: "c2" }).facts.find((r) => r.fact.uuid === regVolts)!.overriddenBy).toBe(own);
  });

  it("refuses cycles and unknown parents; agents move only their own groups", () => {
    const { e, ps, dec } = nested();
    expect(() => e.dispatch(ben, { type: "knowledge.group.setParent", args: { uuid: ps, parent: dec } })).toThrow(/can't contain itself/);
    expect(() => e.dispatch(ben, { type: "knowledge.group.setParent", args: { uuid: ps, parent: ps } })).toThrow(/can't contain itself/);
    expect(() => e.dispatch(ben, { type: "knowledge.group.setParent", args: { uuid: dec, parent: "nope" } })).toThrow(/No group nope/);
    expect(() => e.dispatch(agent, { type: "knowledge.group.setParent", args: { uuid: ps } })).toThrow(/only move their own/);
    expect(e.state.groups[ps]!.parent).toBeUndefined();
  });

  it("undo and redo; removing a group moves its groups up; it saves and loads", () => {
    const { e, ps, dec, reg, psRole } = nested();
    e.dispatch(ben, { type: "knowledge.group.setParent", args: { uuid: dec } });
    expect(e.state.groups[dec]!.parent).toBeUndefined();
    expect(resolveKnowledge(e.state, { type: "symbol", id: "c1" }).facts.some((r) => r.fact.uuid === psRole)).toBe(false);
    e.undo(ben);
    expect(e.state.groups[dec]!.parent).toBe(ps);
    expect(resolveKnowledge(e.state, { type: "symbol", id: "c1" }).facts.some((r) => r.fact.uuid === psRole)).toBe(true);
    e.redo(ben);
    expect(e.state.groups[dec]!.parent).toBeUndefined();
    e.undo(ben);
    expect(e.state.groups[dec]!.parent).toBe(ps);

    const back = loadProject(saveProjectV24(e.state)).project;
    expect(back.groups[dec]!.parent).toBe(ps);

    // Removing "regulator"'s parent group moves it to the top; nested inside "decoupling" first, it moves up to "power supply".
    e.dispatch(agent, { type: "knowledge.group.setParent", args: { uuid: reg, parent: dec } });
    e.dispatch(agent, { type: "knowledge.group.remove", args: { uuid: dec } });
    expect(e.state.groups[reg]!.parent).toBe(ps);
    e.dispatch(ben, { type: "knowledge.group.remove", args: { uuid: ps } });
    expect(e.state.groups[reg]!.parent).toBeUndefined();

    // The saved history describes them (a group with no members of its own, too).
    e.dispatch(ben, { type: "knowledge.group.create", args: { name: "board", kind: "board" } });
    const text = batchTransactions(e.unsaved, e.state, 1).flatMap((b) => b.changes.map((l) => l.text)).join("\n");
    expect(text).toContain('created group "board" (board)');
    expect(text).toMatch(/took group "[^"]+" out of its group/);
  });
});

describe("short out-of-date reasons (D0229)", () => {
  it("says KiCad's made-up net names in words", () => {
    expect(netInWords("unconnected-(U1C-F2-Pad9)")).toBe("not connected");
    expect(netInWords("Net-(U1A-G)")).toBe("the net at U1A.G");
    expect(netInWords("Net-(R1-Pad2)")).toBe("the net at R1.2");
    expect(netInWords("/amp/Net-(Q1-B)")).toBe("the net at Q1.B");
    expect(netInWords("GND")).toBe("GND");
    expect(netInWords("/GND")).toBe("GND");
    expect(netInWords("/amp/IN")).toBe("/amp/IN");
  });

  it("a fact's first sentence, cut at a word", () => {
    expect(factHeadline("Pin 9 is the heater end. It goes to 6.3 V.")).toBe("Pin 9 is the heater end.");
    expect(factHeadline("line one\nline two")).toBe("line one");
    const h = factHeadline("the upper triode follows the lower one as a cathode follower driving the tone stack");
    expect(h.endsWith("…")).toBe(true);
    expect(h.length).toBeLessThanOrEqual(61);
    expect("the upper triode follows the lower one as a cathode follower driving the tone stack".startsWith(h.slice(0, -1))).toBe(true);
    expect(h.slice(0, -1)).toMatch(/\w$/);
    expect(h).toBe("the upper triode follows the lower one as a cathode follower…");
  });

  it("counts long member lists: 30 pins joined GND", () => {
    const p = design();
    const doc = p.sheets["r.kicad_sch"]!;
    for (let i = 0; i < 30; i++) {
      const x = 100 + i * 20;
      doc.symbols.push(sym(`k${i}`, `C${10 + i}`, "Device:C", "100n", x));
      doc.labels.push(label(`kg${i}`, "GND", x, 0));
    }
    const e = new Engine(p, host());
    const g = { type: "net" as const, name: "/GND" };
    const before = "C1.2 C2.2 U1.2";
    expect(staleReason(e.state, g, before, undefined, "short")).toBe("30 pins joined GND");
    // The long form (agents, /why) keeps every pin.
    expect(staleReason(e.state, g, before)).toContain("now also C10.2, C11.2");
    expect(staleReason(e.state, g, "C1.2 C2.2 U1.2 X9.1", undefined, "short")).toBe("30 pins joined GND; X9.1 left GND");
    expect(staleReason(e.state, g, `C1.2 C2.2 U1.2 ${Array.from({ length: 30 }, (_, i) => `C${10 + i}.2`).join(" ")} X9.1 X9.2`, undefined, "short")).toBe("X9.1, X9.2 left GND");
  });

  it("parts, values and pins: short and in words", () => {
    const { e, g } = demo();
    const own = e.dispatch(agent, fact({ type: "symbol", id: "c1" }, { text: "local bypass" })).created[0]!;
    const onPin = e.dispatch(agent, fact({ type: "pin", id: "c2", pin: "1" }, { text: "C2.1 sits on 3V3" })).created[0]!;
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: "c1", name: "Value", value: "1u" } });
    const c1 = resolveKnowledge(e.state, { type: "symbol", id: "c1" });
    expect(c1.facts.find((x) => x.fact.uuid === own)).toMatchObject({ staleWhy: "value changed: 100n → 1u", staleShort: "value now 1u (was 100n)" });
    expect(c1.groups[0]).toMatchObject({ staleShort: "C1: value now 1u (was 100n)" });
    // A pin moved to KiCad's made-up net: in words.
    const pinFact = e.state.knowledge[onPin]!;
    expect(staleReason(e.state, pinFact.target, "Device:C|100n|pin 1|net Net-(U1-Pad1)", undefined, "short")).toBe("pin 1 now on 3V3");
    expect(staleReason(e.state, pinFact.target, "Device:C|100n|pin 1|net /3V3", undefined, "short")).toBeUndefined();
    expect(staleReason(e.state, pinFact.target, "Device:X|100n|pin 1|net /3V3", undefined, "short")).toBe("part now C (was X)");
    // Both members changed: named, not described one by one.
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: "c2", name: "Value", value: "10u" } });
    expect(staleReason(e.state, { type: "group", id: g }, e.state.groups[g]!.basis, undefined, "short")).toBe("C1, C2 changed");
    e.dispatch(ben, { type: "object.delete", args: { uuid: "c2" } });
    expect(staleReason(e.state, { type: "group", id: g }, e.state.groups[g]!.basis, undefined, "short")).toBe("a member was deleted");
  });
});
