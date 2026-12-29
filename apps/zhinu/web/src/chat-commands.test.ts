/** Chat commands (D0137): checks and actions answered by plain code, with no model. */
import { type Actor, type CommandCall, computeNetlist, diffObjects, Engine, type LibSymbol, type Project, SCHEMA_VERSION } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { commandName, isChatCommand, modelText, runChatCommand, subjectOf } from "./chat-commands.ts";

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
/** Uuid-like ids whose first 8 characters differ, so the short `#id`s are unique. */
let n = 0;
const host = () => ({ now: () => "2026-11-18T10:00:00Z", newId: () => `${(++n).toString(16).padStart(8, "a")}-0000-4000-8000-000000000000` });
const short = (u: string) => `#${u.slice(0, 8)}`;

/** A group with C1 and C2 holding an agent's fact, an agent's own fact on C1, an agent's proposal and comment. */
function world() {
  const e = new Engine(design(), host());
  const g = e.dispatch(agent, { type: "knowledge.group.create", args: { name: "U1 decoupling", kind: "decoupling", members: [{ type: "symbol", id: "c1" }, { type: "symbol", id: "c2" }] } }).created[0]!;
  const outer = e.dispatch(agent, { type: "knowledge.group.create", args: { name: "Power", kind: "power", members: [{ type: "symbol", id: "u1" }] } }).created[0]!;
  const groupFact = e.dispatch(agent, { type: "knowledge.add", args: { target: { type: "group", id: g }, kind: "role", text: "decouples U1's supply" } }).created[0]!;
  const own = e.dispatch(agent, { type: "knowledge.add", args: { target: { type: "symbol", id: "c1" }, kind: "note", text: "local bypass" } }).created[0]!;
  const comment = e.dispatch(agent, { type: "comment.add", args: { text: "Is 100 nF enough here?", anchor: { type: "symbol", id: "c1" } } }).created[0]!;
  // What the session does for an agent in "propose" mode (as proposals.test.ts in core).
  const before = e.state;
  const r = e.dispatch(agent, { type: "label.add", args: { sheet: "r.kicad_sch", kind: "local", text: "VIN", at: { x: 60, y: 0 } } });
  const proposal = e.dispatch(agent, { type: "proposal.record", args: { title: "add VIN", change: { seq: r.txn.seq, summary: ["label VIN"], ...diffObjects(before, e.state) } } }).created[0]!;
  return { e, g, outer, groupFact, own, comment, proposal };
}
const ctx = (e: Engine, extra: object = {}) => ({ project: e.state, netlist: computeNetlist(e.state), ...extra });
const run = (e: Engine, text: string, extra: object = {}) => runChatCommand(text, ctx(e, extra));
const only = (res: ReturnType<typeof runChatCommand>): CommandCall => {
  expect(res.error).toBeFalsy();
  expect(res.commands).toHaveLength(1);
  return res.commands![0]!;
};

describe("isChatCommand and help", () => {
  it("is a command only when it starts with / and a letter", () => {
    expect(isChatCommand("/check")).toBe(true);
    expect(isChatCommand("/why C1  ")).toBe(true);
    expect(isChatCommand("why is C1 here?")).toBe(false);
    expect(isChatCommand("/ check")).toBe(false);
    expect(isChatCommand("/3V3 is low")).toBe(false);
    expect(isChatCommand("")).toBe(false);
  });

  it("// and a space before the / send the text to the model (D0148)", () => {
    expect(isChatCommand("//usr/share is empty?")).toBe(false);
    expect(modelText("//usr/share is empty?")).toBe("/usr/share is empty?");
    expect(isChatCommand(" /usr/share is empty?")).toBe(false);
    expect(modelText(" /usr/share is empty?")).toBe("/usr/share is empty?");
    expect(modelText("  why is C1 here? ")).toBe("why is C1 here?");
    expect(commandName("/Unit SN-1")).toBe("unit");
    expect(commandName("hello")).toBeUndefined();
  });

  it("/help lists the commands; an unknown one says how to reach the model", () => {
    const { e } = world();
    expect(run(e, "/help").reply).toContain("**Chat commands**");
    expect(run(e, "/commands").reply).toContain("/check");
    const bad = run(e, "/frobnicate now");
    expect(bad.error).toBe(true);
    expect(bad.reply).toContain("Not a command: `/frobnicate`");
    expect(bad.reply).toContain("start with `//`");
    expect(run(e, "/help").reply).toContain("start with `//`");
    expect(bad.commands).toBeUndefined();
  });
});

describe("/play (D0171: walkthroughs, once in the Agents window)", () => {
  it("lists walkthroughs, plays one by number or title, and says when there are none", () => {
    const e = new Engine(design(), host());
    expect(run(e, "/play").reply).toMatch(/no walkthroughs yet/);
    const step = { anchor: { type: "symbol", id: "c1" }, text: "bypass", highlight: [] };
    const a = e.dispatch(agent, { type: "walkthrough.create", args: { title: "Power supply", steps: [step] } }).created[0]!;
    const one = run(e, "/play");
    expect(one.play).toBe(a); // the only one: just play it
    const b = e.dispatch(agent, { type: "walkthrough.create", args: { title: "Decoupling", steps: [step, step] } }).created[0]!;
    const list = run(e, "/play");
    expect(list.play).toBeUndefined();
    expect(list.reply).toContain("2. Decoupling (2 steps)");
    expect(run(e, "/play 2").play).toBe(b);
    expect(run(e, "/play power").play).toBe(a);
    expect(run(e, "/play nope").error).toBe(true);
  });
});

describe("/check", () => {
  it("says when the system problems couldn't be read, instead of only 'nothing blocks'", () => {
    const e = new Engine(design(), host());
    const r = run(e, "/check", { systemError: "timeout" });
    expect(r.reply).toContain("System check couldn't run (timeout): the boards this cell places weren't checked.");
    expect(run(e, "/check").reply).not.toContain("System check couldn't run");
  });
  it("nothing blocks a clean design; an unverified AI fact is only a warning, listed by /check all", () => {
    const e = new Engine(design(), host());
    const f = e.dispatch(agent, { type: "knowledge.add", args: { target: { type: "symbol", id: "c1" }, kind: "note", text: "local bypass" } }).created[0]!;
    const r = run(e, "/check");
    expect(r.error).toBeFalsy();
    expect(r.reply).toContain("**Release check: nothing blocks a release.**");
    expect(r.reply).toContain("Critical parts: none set");
    expect(r.reply).toMatch(/\d+ warnings? \(unverified AI work elsewhere, ERC warnings\): `\/check all` lists them\./);
    expect(r.reply).not.toContain(short(f));
    const all = run(e, "/check all");
    expect(all.reply).toMatch(/Warnings \(\d+\):/);
    expect(all.reply).toContain(short(f));
  });

  it("an out-of-date fact after C1's value changed blocks, with its short id", () => {
    const e = new Engine(design(), host());
    const f = e.dispatch(agent, { type: "knowledge.add", args: { target: { type: "symbol", id: "c1" }, kind: "note", text: "local bypass" } }).created[0]!;
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: "c1", name: "Value", value: "1u" } });
    const r = run(e, "/check");
    expect(r.reply).toMatch(/\*\*Release check: \d+ to settle\*\* \(exports only warn\)\./);
    expect(r.reply).toContain(`Out of date ${short(f)} "local bypass": value changed: 100n → 1u`);
    // The id is in the text already: not repeated.
    expect(r.reply.split(short(f)).length - 1).toBe(1);
  });

  it("an unverified AI fact on a critical part blocks; block on says exports stop", () => {
    const e = new Engine(design(), host());
    const f = e.dispatch(agent, { type: "knowledge.add", args: { target: { type: "symbol", id: "c1" }, kind: "note", text: "local bypass" } }).created[0]!;
    e.dispatch(ben, { type: "release.rules.set", args: { critical: [{ type: "symbol", id: "c1" }], block: true } });
    const r = run(e, "/check");
    expect(r.reply).toContain("(exports are stopped until then)");
    expect(r.reply).toContain("Critical parts: C1.");
    expect(r.reply).toContain(`Unverified AI fact on critical C1: ${short(f)} "local bypass"`);
  });

  it("proposals and comments block, with their short ids appended", () => {
    const { e, proposal, comment } = world();
    const r = run(e, "/check");
    expect(r.reply).toContain(`\`${short(proposal)}\``);
    expect(r.reply).toContain(`\`${short(comment)}\``);
  });
});

describe("/review", () => {
  it("lists the agent's proposal, comment and unverified facts with short ids", () => {
    const { e, proposal, comment, own, groupFact } = world();
    const r = run(e, "/review").reply;
    expect(r).toMatch(/^\*\*\d+ waiting for a person:\*\*/);
    expect(r).toContain(`- proposal \`${short(proposal)}\` "add VIN" by chat-1: 1 change (\`/keep\` · \`/drop\`)`);
    expect(r).toContain(`- comment \`${short(comment)}\` by AI claude-opus-5-5: "Is 100 nF enough here?"`);
    expect(r).toContain(`- fact \`${short(own)}\` by AI claude-opus-5-5: local bypass`);
    expect(r).toContain(`- fact \`${short(groupFact)}\` by AI claude-opus-5-5: decouples U1's supply`);
    // Order: proposals, then comments, then facts.
    expect(r.indexOf("proposal")).toBeLessThan(r.indexOf("comment"));
    expect(r.indexOf("comment")).toBeLessThan(r.indexOf("- fact"));
  });

  it("says when nothing waits", () => {
    expect(run(new Engine(design(), host()), "/review").reply).toBe("Nothing waits for a person.");
  });
});

describe("/why", () => {
  it("shows C1's own and inherited facts, its group, and why they are out of date", () => {
    const { e, own, groupFact, g } = world();
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: "c1", name: "Value", value: "1u" } });
    const r = run(e, "/why C1");
    expect(r.error).toBeFalsy();
    expect(r.reply).toContain("**C1**: 1 own, 1 inherited.");
    expect(r.reply).toContain("- in group **U1 decoupling** (decoupling) as C1");
    expect(r.reply).toContain(`**out of date:** C1: value changed: 100n → 1u \`${short(g)}\``);
    expect(r.reply).toContain("**Own**");
    expect(r.reply).toContain('**From group "U1 decoupling"**');
    expect(r.reply).toContain(`- \`${short(own)}\` *note*: local bypass — unverified · AI`);
    expect(r.reply).toContain(`- \`${short(groupFact)}\` *role*: decouples U1's supply`);
    expect(r.reply).toContain("**out of date:** value changed: 100n → 1u (`/still-right` · `/retire`)");
    expect(r.reply).toContain("**out of date:** C1: value changed: 100n → 1u (`/still-right` · `/retire`)");
  });

  it("without a selection or a name it errors; with a selection it uses it", () => {
    const { e } = world();
    const none = run(e, "/why");
    expect(none.error).toBe(true);
    expect(none.reply).toContain("Select something");
    const sel = run(e, "/why", { selection: { type: "symbol", id: "c2" } });
    expect(sel.error).toBeFalsy();
    expect(sel.reply).toContain("**C2**: 0 own, 1 inherited.");
    expect(run(e, "/inspect", { selection: { type: "symbol", id: "c2" } }).reply).toBe(sel.reply);
  });

  it("on reference chips (Ask about this, D0165): what each is, who made it, then what's known about what it points at", () => {
    const { e } = world();
    const erc = { id: "erc:pin_not_connected:SW_MAIN.BR:10,20:0", kind: "ERC", label: "ERC: Pin not connected (U1.2)", text: "Pin not connected (U1.2)", by: "Zhinü's electrical check (plain code)", anchor: { type: "pin" as const, id: "u1", pin: "2" } };
    const note = { id: "ov-1", kind: "agent note", label: "agent note: check C1", text: "check C1", by: "AI · claude-opus-5-5", anchor: { type: "symbol" as const, id: "c1" } };
    const r = run(e, "/why", { refs: [erc, note], selection: { type: "symbol", id: "c2" } });
    expect(r.error).toBeFalsy();
    expect(r.reply).toContain("**⟨ERC: Pin not connected (U1.2)⟩**: ERC, made by Zhinü's electrical check (plain code)");
    expect(r.reply).toContain("> Pin not connected (U1.2)");
    expect(r.reply).toContain("**U1.2**");
    expect(r.reply).toContain("**⟨agent note: check C1⟩**: agent note, made by AI · claude-opus-5-5 `ov-1`");
    expect(r.reply).toContain("**C1**: 1 own, 1 inherited.");
    // The chips win over the selection; a name given still wins over the chips.
    expect(r.reply).not.toContain("**C2**");
    expect(run(e, "/why C2", { refs: [erc] }).reply).toContain("**C2**");
  });

  it("an unknown name errors", () => {
    const { e } = world();
    const r = run(e, "/why R99");
    expect(r.error).toBe(true);
    expect(r.reply).toContain("Nothing called “R99”");
  });

  it("works for a net, a group and a pin", () => {
    const { e, g, outer } = world();
    e.dispatch(ben, { type: "knowledge.add", args: { target: { type: "net", name: "/3V3" }, kind: "note", text: "the supply rail" } });
    const net = run(e, "/why net 3V3");
    expect(net.error).toBeFalsy();
    expect(net.reply).toContain("the supply rail");
    expect(run(e, "/why 3V3").reply).toBe(net.reply);

    const grp = run(e, "/why group: U1 decoupling");
    expect(grp.error).toBeFalsy();
    expect(grp.reply).toContain("decouples U1's supply");
    expect(grp.reply).not.toContain("Inside group");
    e.dispatch(ben, { type: "knowledge.group.setParent", args: { uuid: g, parent: outer } });
    expect(run(e, "/why group: U1 decoupling").reply).toContain('Inside group "Power".');

    const p = run(e, "/why U1.1");
    expect(p.error).toBeFalsy();
    expect(p.reply).toContain("**U1.1**");
    expect(p.reply).toContain("No knowledge recorded about it yet.");
  });
});

describe("subjectOf", () => {
  it("reads designators, pins, nets, groups and #ids", () => {
    const { e, g, own } = world();
    const nl = computeNetlist(e.state);
    expect(subjectOf(e.state, nl, "C1")).toEqual({ type: "symbol", id: "c1" });
    expect(subjectOf(e.state, nl, "U1.2")).toEqual({ type: "pin", id: "u1", pin: "2" });
    // The pin forms Find reads (D0339).
    for (const q of ["u1 pin 2", "U1-2", "U1pin2", "u1:2"]) expect(subjectOf(e.state, nl, q)).toEqual({ type: "pin", id: "u1", pin: "2" });
    expect(subjectOf(e.state, nl, "c1")).toEqual({ type: "symbol", id: "c1" });
    expect(subjectOf(e.state, nl, "gnd")).toEqual({ type: "net", name: "/GND" });
    expect(subjectOf(e.state, nl, "net GND")).toEqual({ type: "net", name: "/GND" });
    expect(subjectOf(e.state, nl, 'group: "U1 decoupling"')).toEqual({ type: "group", id: g });
    expect(subjectOf(e.state, nl, "u1 decoupling")).toEqual({ type: "group", id: g });
    expect(subjectOf(e.state, nl, short(own))).toEqual({ type: "symbol", id: "c1" });
    expect(subjectOf(e.state, nl, short(g))).toEqual({ type: "group", id: g });
    expect(subjectOf(e.state, nl, "")).toBeUndefined();
    expect(subjectOf(e.state, nl, "nothing")).toBeUndefined();
  });
});

describe("/stale", () => {
  it("says nothing is out of date, then lists facts with what changed", () => {
    const { e, own, groupFact } = world();
    expect(run(e, "/stale").reply).toBe("Nothing is out of date.");
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: "c1", name: "Value", value: "1u" } });
    const r = run(e, "/stale").reply;
    expect(r).toContain("**Out of date**");
    // Short reasons (D0229); a group's fact once, under its group.
    expect(r).toContain(`- C1: \`${short(own)}\` local bypass — value now 1u (was 100n)`);
    expect(r).toContain(`\`${short(groupFact)}\` decouples U1's supply — C1: value now 1u (was 100n)`);
    expect(r.split(short(groupFact)).length).toBe(2);
  });
});

describe("actions return commands to run as the person", () => {
  it("/verify and /dispute", () => {
    const { e, own } = world();
    const v = run(e, `/verify ${short(own)}`);
    expect(only(v)).toEqual({ type: "provenance.verify", args: { target: own } });
    expect(v.done).toContain(short(own));
    expect(only(run(e, `/dispute ${own.slice(0, 8)}`))).toEqual({ type: "provenance.dispute", args: { target: own } });
  });

  it("/still-right, /reconfirm, /retire, /restore, /dismiss", () => {
    const { e, own, g } = world();
    expect(only(run(e, `/still-right ${short(own)}`))).toEqual({ type: "knowledge.reconfirm", args: { target: own } });
    expect(only(run(e, `/reconfirm ${short(g)}`))).toEqual({ type: "knowledge.reconfirm", args: { target: g } });
    expect(only(run(e, `/retire ${short(own)}`))).toEqual({ type: "knowledge.retire", args: { target: own } });
    expect(only(run(e, `/restore ${short(own)}`))).toEqual({ type: "knowledge.retire", args: { target: own, restore: true } });
    expect(only(run(e, `/dismiss ${short(own)}`))).toEqual({ type: "knowledge.suggest", args: { target: own, action: "clear" } });
    const groupRetire = run(e, `/retire ${short(g)}`);
    expect(groupRetire.error).toBe(true);
    expect(groupRetire.commands).toBeUndefined();
  });

  it("/keep and /drop a proposal, /resolve and /reply a comment", () => {
    const { e, proposal, comment } = world();
    expect(only(run(e, `/keep ${short(proposal)}`))).toEqual({ type: "proposal.decide", args: { proposal, changes: "all", decision: "accepted" } });
    expect(only(run(e, `/drop ${short(proposal)}`))).toEqual({ type: "proposal.decide", args: { proposal, changes: "all", decision: "rejected" } });
    expect(only(run(e, `/resolve ${short(comment)}`))).toEqual({ type: "comment.resolve", args: { uuid: comment } });
    expect(only(run(e, `/reply ${short(comment)} yes, 100 nF is fine`))).toEqual({ type: "comment.add", args: { text: "yes, 100 nF is fine", replyTo: comment } });
    const empty = run(e, `/reply ${short(comment)}`);
    expect(empty.error).toBe(true);
    expect(empty.reply).toContain("Say something");
  });

  it("/critical with a name, off, and the selection; /block on|off", () => {
    const { e, g } = world();
    expect(only(run(e, "/critical C1"))).toEqual({ type: "release.rules.set", args: { critical: [{ type: "symbol", id: "c1" }] } });
    expect(only(run(e, "/critical group: U1 decoupling"))).toEqual({ type: "release.rules.set", args: { critical: [{ type: "group", id: g }] } });
    expect(only(run(e, "/critical", { selection: { type: "symbol", id: "u1" } }))).toEqual({ type: "release.rules.set", args: { critical: [{ type: "symbol", id: "u1" }] } });
    // A pin marks its part.
    expect(only(run(e, "/critical U1.1"))).toEqual({ type: "release.rules.set", args: { critical: [{ type: "symbol", id: "u1" }] } });
    expect(run(e, "/critical C1 off")).toEqual({ reply: "C1 is not critical." });

    e.dispatch(ben, { type: "release.rules.set", args: { critical: [{ type: "symbol", id: "c1" }, { type: "symbol", id: "u1" }] } });
    expect(run(e, "/critical C1")).toEqual({ reply: "C1 is already critical." });
    expect(only(run(e, "/critical C1 off"))).toEqual({ type: "release.rules.set", args: { critical: [{ type: "symbol", id: "u1" }] } });
    const none = run(e, "/critical");
    expect(none.error).toBe(true);
    expect(none.reply).toContain("Critical now: C1, U1.");
    expect(run(e, "/critical net GND").error).toBe(true);

    expect(only(run(e, "/block on"))).toEqual({ type: "release.rules.set", args: { block: true } });
    expect(only(run(e, "/block OFF"))).toEqual({ type: "release.rules.set", args: { block: false } });
    const bad = run(e, "/block maybe");
    expect(bad.error).toBe(true);
    expect(bad.reply).toContain("(now: off)");
  });

  it('/group "A" in "B", unquoted, and "A" out', () => {
    const { e, g, outer } = world();
    expect(only(run(e, '/group "U1 decoupling" in "Power"'))).toEqual({ type: "knowledge.group.setParent", args: { uuid: g, parent: outer } });
    expect(only(run(e, "/group U1 decoupling in Power"))).toEqual({ type: "knowledge.group.setParent", args: { uuid: g, parent: outer } });
    expect(only(run(e, '/group "U1 decoupling" out'))).toEqual({ type: "knowledge.group.setParent", args: { uuid: g } });
    expect(run(e, '/group "U1 decoupling" in "Nope"')).toMatchObject({ error: true, reply: "No group “Nope”." });
    expect(run(e, '/group "Nope" out').error).toBe(true);
  });

  it("bad or missing ids are errors with no commands", () => {
    const { e, own, comment, proposal } = world();
    for (const text of ["/verify", "/verify #ffffffff", "/dispute #ab", "/still-right #ffffffff", `/still-right ${short(comment)}`, "/retire", `/keep ${short(own)}`, "/drop #ffffffff", `/resolve ${short(proposal)}`, `/reply ${short(own)} hi`, "/reply"]) {
      const r = run(e, text);
      expect(r.error, text).toBe(true);
      expect(r.commands, text).toBeUndefined();
    }
  });
});

describe("the returned commands run on the engine as a person", () => {
  it("/still-right makes a stale fact current and verified", () => {
    const { e, own } = world();
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: "c1", name: "Value", value: "1u" } });
    expect(run(e, "/stale").reply).toContain(short(own));
    e.dispatch(ben, run(e, `/still-right ${short(own)}`).commands!);
    expect(run(e, "/stale").reply).not.toContain(short(own));
    expect(e.state.provenance[own]!.verification).toMatchObject({ level: "verified", stale: false });
    expect(run(e, "/why C1").reply).toContain(`- \`${short(own)}\` *note*: local bypass — verified`);
  });

  it("/keep decides the proposal and it leaves the review queue", () => {
    const { e, proposal } = world();
    e.dispatch(ben, run(e, `/keep ${short(proposal)}`).commands!);
    expect(e.state.proposals[proposal]!.changes.map((c) => c.decision)).toMatchObject([{ status: "accepted", by: "Ben" }]);
    expect(run(e, "/review").reply).not.toContain(short(proposal));
  });

  it("/drop removes the proposed label; /reply, /resolve, /critical, /block, /group and /retire apply", () => {
    const { e, proposal, comment, g, outer, own } = world();
    e.dispatch(ben, run(e, `/drop ${short(proposal)}`).commands!);
    expect(e.state.sheets["r.kicad_sch"]!.labels.some((l) => l.text === "VIN")).toBe(false);

    const reply = e.dispatch(ben, run(e, `/reply ${short(comment)} it is fine`).commands!).created[0]!;
    expect(e.state.comments[reply]).toMatchObject({ text: "it is fine", replyTo: comment });
    e.dispatch(ben, run(e, `/resolve ${short(comment)}`).commands!);
    expect(e.state.comments[comment]!.resolved).toMatchObject({ by: "Ben" });

    e.dispatch(ben, run(e, "/critical C1").commands!);
    expect(e.state.release).toEqual({ critical: [{ type: "symbol", id: "c1" }], block: false });
    expect(run(e, "/check").reply).toContain(`Unverified AI fact on critical C1: ${short(own)}`);

    e.dispatch(ben, run(e, '/group "U1 decoupling" in "Power"').commands!);
    expect(e.state.groups[g]!.parent).toBe(outer);
    e.dispatch(ben, run(e, '/group "U1 decoupling" out').commands!);
    expect(e.state.groups[g]!.parent).toBeUndefined();

    e.dispatch(ben, run(e, `/retire ${short(own)}`).commands!);
    expect(e.state.knowledge[own]!.retired).toMatchObject({ by: "Ben" });
    expect(run(e, "/why C1").reply).toContain("**C1**: 0 own, 1 inherited, 1 retired.");
    e.dispatch(ben, run(e, `/restore ${short(own)}`).commands!);
    expect(e.state.knowledge[own]!.retired).toBeUndefined();

    e.dispatch(ben, run(e, `/verify ${short(own)}`).commands!);
    expect(e.state.provenance[own]!.verification.level).toBe("verified");
  });

  // BUG: release.rules.set parses its args with `ReleaseRules.partial()`; with zod 4 a field left out
  // still gets its default, so `/block on` ({ block }) resets the critical list to [] and
  // `/critical C1` ({ critical }) resets block to false. Remove `.fails` once fixed.
  it("/block on keeps the critical parts, and /critical keeps block on", () => {
    const { e } = world();
    e.dispatch(ben, run(e, "/critical C1").commands!);
    e.dispatch(ben, run(e, "/block on").commands!);
    expect(e.state.release).toEqual({ critical: [{ type: "symbol", id: "c1" }], block: true });
    e.dispatch(ben, run(e, "/critical U1").commands!);
    expect(e.state.release).toEqual({ critical: [{ type: "symbol", id: "c1" }, { type: "symbol", id: "u1" }], block: true });
  });
});
