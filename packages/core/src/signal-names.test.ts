/**
 * Signal names (batch 30 e8, D0502): paths from the simulated cell, the tree / chip / hover formats, the
 * separator in one constant, reading every written form back, and the unnamed nets check_cell lists.
 */
import { describe, expect, it } from "vitest";
import {
  chipName,
  chipOfTrace,
  badgeOf,
  currentDirection,
  CURRENT_SIGN_NOTE,
  flatOfTrace,
  signalHoverText,
  designSignals,
  fromTraceName,
  followRenamedNets,
  traceAnchors,
  netSignal,
  pathOfTrace,
  contextFromNets,
  pinSignal,
  resolveSignal,
  SIGNAL_PATH_SEP,
  signalHover,
  signalPath,
  treeLabel,
  unnamedNetLabel,
  unnamedSignalNets,
  type SignalContext,
} from "./signal-names.ts";

const ctx: SignalContext = {
  sheetOf: (ref) => (ref === "R3" ? "/amp/" : "/"),
  pinsOf: (ref) =>
    ({
      R1: [{ number: "1" }, { number: "2" }],
      R3: [{ number: "1" }, { number: "2" }],
      U1: [{ number: "1", name: "IN+" }, { number: "2", name: "~" }, { number: "3", name: "OUT" }],
    })[ref],
};

describe("signal names (D0502)", () => {
  it("names a top-sheet net: tree IN, chip V(IN), hover /IN", () => {
    const s = netSignal("/IN");
    expect(signalPath(s)).toBe("/IN");
    expect(treeLabel(s)).toBe("IN");
    expect(chipName(s)).toBe("V(IN)");
    expect(signalHover(s)).toEqual({ path: "/IN", what: "net IN, top sheet · voltage", sim: "ngspice: v(/in)" });
  });

  it("names a sub-sheet net with its sheet: FB, V(amp/FB), /amp/FB", () => {
    const s = netSignal("/amp/FB");
    expect(signalPath(s)).toBe("/amp/FB");
    expect(treeLabel(s)).toBe("FB");
    expect(chipName(s)).toBe("V(amp/FB)");
    expect(signalHover(s).what).toBe("net FB, sheet amp · voltage");
  });

  it("names a global net and an unnamed one", () => {
    expect(chipName(netSignal("GND"))).toBe("V(GND)");
    expect(signalHover(netSignal("GND")).what).toBe("net GND, global · voltage");
    expect(signalHover(netSignal("GND")).path).toBe("/GND"); // D0505: every flat name starts with /
    const u = netSignal("Net-(J1-Pin_1)");
    expect(treeLabel(u)).toBe("unnamed net (J1 pin 1)");
    expect(unnamedNetLabel("Net-(R1-Pad2)")).toBe("unnamed net (R1 pin 2)");
    expect(unnamedNetLabel("Net-(U1-OUT-Pad6)")).toBe("unnamed net (U1 pin OUT, 6)");
    expect(unnamedNetLabel("unconnected-(U1-NC-Pad5)")).toBe("unconnected pin (U1 pin NC, 5)");
    expect(unnamedNetLabel("/IN")).toBe("/IN");
  });

  it("names a pin with a name, and one without (its number)", () => {
    const out = pinSignal("U1", "3", ctx);
    expect(signalPath(out)).toBe("/U1.OUT");
    expect(treeLabel(out)).toBe("U1.OUT");
    expect(chipName(out)).toBe("I(U1.OUT)");
    expect(signalHover(out).what).toBe("pin OUT (3) of U1 · current");
    const tilde = pinSignal("U1", "2", ctx);
    expect(signalPath(tilde)).toBe("/U1.2");
    expect(chipName(tilde)).toBe("I(U1.2)");
  });

  it("a two-terminal part's current: one row R1, path /R1; on a sub-sheet /amp/R3 but still I(R3) (D0505)", () => {
    const r1 = fromTraceName("I(R1)", ctx)!;
    expect(signalPath(r1)).toBe("/R1");
    expect(treeLabel(r1)).toBe("R1");
    expect(chipName(r1)).toBe("I(R1)");
    expect(signalHover(r1).sim).toBe("ngspice: @r1[i]");
    const r3 = fromTraceName("I(R3)", ctx)!;
    expect(signalPath(r3)).toBe("/amp/R3");
    expect(chipName(r3)).toBe("I(R3)");
    expect(signalHover(fromTraceName("I(V1)")!).sim).toBe("ngspice: i(v1)");
  });

  it("reads stored trace names (old runs and views keep working): V(/IN), V(/OUT) dB, I(U1.3)", () => {
    expect(chipOfTrace("V(/IN)")).toBe("V(IN)");
    expect(chipOfTrace("V(/OUT) dB")).toBe("V(OUT) dB");
    expect(pathOfTrace("V(/OUT) phase")).toBe("/OUT phase");
    expect(chipOfTrace("I(U1.3)", ctx)).toBe("I(U1.OUT)");
    expect(pathOfTrace("I(U1.3)", ctx)).toBe("/U1.OUT");
    // Not a design signal: shown as it is.
    expect(chipOfTrace("CH1")).toBe("CH1");
    expect(chipOfTrace("V(XU1.7)")).toBe("V(XU1.7)");
  });

  it("keeps the separator in one constant", () => {
    expect(SIGNAL_PATH_SEP).toBe("/");
    expect(chipName(netSignal("/amp/FB"))).toBe(`V(amp${SIGNAL_PATH_SEP}FB)`);
  });

  it("reads every form an agent may write", () => {
    const nets = [
      { name: "/IN", nodes: [{ ref: "R1", pin: "1" }, { ref: "J1", pin: "1" }] },
      { name: "/OUT", nodes: [{ ref: "R1", pin: "2" }, { ref: "U1", pin: "1", pinName: "IN+" }] },
      { name: "/amp/FB", nodes: [{ ref: "R3", pin: "1" }, { ref: "U1", pin: "3", pinName: "OUT" }] },
      { name: "/filt/FB", nodes: [{ ref: "R3", pin: "2" }] },
      { name: "GND", nodes: [{ ref: "J1", pin: "2" }] },
    ];
    const all = designSignals(nets, ctx);
    const path = (t: string) => {
      const r = resolveSignal(t, all);
      return r.found ? signalPath(r.found) : r.ambiguous ? `ambiguous: ${r.ambiguous.map(signalPath).join(" ")}` : "none";
    };
    for (const t of ["V(IN)", "V(/IN)", "/IN", "IN", "in", "v(/in)"]) expect(path(t)).toBe("/IN");
    expect(path("amp/FB")).toBe("/amp/FB");
    expect(path("V(amp/FB)")).toBe("/amp/FB");
    expect(path("FB")).toBe("ambiguous: /amp/FB /filt/FB");
    expect(path("I(R1)")).toBe("/R1");
    expect(path("@r1[i]")).toBe("/R1");
    expect(path("I(U1/OUT)")).toBe("/U1.OUT");
    expect(path("U1.3")).toBe("/U1.OUT");
    expect(path("i(u1:3)")).toBe("/U1.OUT");
    // The flat forms (D0505), as chips show them.
    expect(path("/U1.OUT")).toBe("/U1.OUT");
    expect(path("U1.OUT")).toBe("/U1.OUT");
    expect(path("/R1")).toBe("/R1");
    expect(path("/amp/R3")).toBe("/amp/R3");
    expect(path("GND")).toBe("/GND");
    expect(path("NOPE")).toBe("none");
  });

  it("a renamed net keeps its trace: the view's anchor finds the run's new name", () => {
    // The view keeps V(/IN) and its net's anchor (the net's first pin, Q0012); the label is renamed VIN and the
    // next run has V(/VIN): the anchor's pin is on /VIN now, so the view's V(/IN) and V(/IN) dB follow.
    const anchors = traceAnchors(["V(/IN)", "V(/IN) dB", "I(R1)", "CH1"], (net) => (net === "/IN" ? "net:r1-uuid.1" : undefined));
    expect(anchors).toEqual({ "V(/IN)": "net:r1-uuid.1" });
    const now = (a: string) => (a === "net:r1-uuid.1" ? "/VIN" : undefined);
    expect(followRenamedNets(["V(/IN)", "V(/IN) dB", "V(/OUT)", "I(R1)"], ["V(/VIN)", "V(/VIN) dB", "V(/OUT)", "I(R1)"], anchors, now)).toEqual({ "V(/IN)": "V(/VIN)", "V(/IN) dB": "V(/VIN) dB" });
    // The run still has the old name: nothing moves.
    expect(followRenamedNets(["V(/IN)"], ["V(/IN)", "V(/VIN)"], anchors, now)).toEqual({});
    expect(chipName(fromTraceName("V(/VIN)")!)).toBe("V(VIN)");
  });

  it("lists unnamed nets that join two or more parts (check_cell's info)", () => {
    const nets = [
      { name: "Net-(R1-Pad2)", nodes: [{ ref: "R1" }, { ref: "C1" }], power: false },
      { name: "Net-(R2-Pad1)", nodes: [{ ref: "R2" }], power: false },
      { name: "unconnected-(U1-NC-Pad5)", nodes: [{ ref: "U1" }, { ref: "U2" }], power: false },
      { name: "/OUT", nodes: [{ ref: "R1" }, { ref: "C1" }], power: false },
    ];
    expect(unnamedSignalNets(nets).map((n) => n.name)).toEqual(["Net-(R1-Pad2)"]);
  });
});

describe("unnamed nets from the session's netlist (D0502)", () => {
  it("reads nodes given as R1.2", () => {
    expect(unnamedSignalNets([{ name: "Net-(R1-Pad2)", nodes: ["R1.2", "C1.1"], power: false }, { name: "Net-(R2-Pad1)", nodes: ["R2.1", "R2.2"], power: false }]).map((n) => n.name)).toEqual(["Net-(R1-Pad2)"]);
  });
});

describe("paths read back (an exported CSV's headers, D0502)", () => {
  it("/IN with unit V is the net, /U1/OUT with unit A the pin", () => {
    expect(chipName(fromTraceName("/IN", {}, "V")!)).toBe("V(IN)");
    expect(chipName(fromTraceName("/amp/FB dB", {}, "V")!)).toBe("V(amp/FB) dB");
    expect(chipName(fromTraceName("/U1/OUT", ctx, "A")!)).toBe("I(U1.OUT)");
    // The flat form an export writes since D0505.
    expect(fromTraceName("/U1.OUT", ctx, "A")!.pin).toBe("3");
    expect(signalPath(fromTraceName("/amp/U1.OUT", {}, "A")!)).toBe("/amp/U1.OUT");
    expect(fromTraceName("/U1/OUT", ctx, "A")!.pin).toBe("3");
    expect(chipName(fromTraceName("/R1/1", ctx, "A")!)).toBe("I(R1)");
    expect(fromTraceName("/IN")).toBeUndefined();
  });
});

describe("review fixes (batch 30 N review)", () => {
  it("1: a path with spaces reads back whole; only known variants are a suffix", () => {
    expect(signalPath(fromTraceName("/Power Supply/VIN", {}, "V")!)).toBe("/Power Supply/VIN");
    const db = fromTraceName("/Power Supply/VIN dB", {}, "V")!;
    expect([signalPath(db), db.suffix]).toEqual(["/Power Supply/VIN", " dB"]);
    const sweep = fromTraceName("/amp/OUT (2) R5=2k", {}, "V")!;
    expect([signalPath(sweep), sweep.suffix]).toEqual(["/amp/OUT", " (2) R5=2k"]);
  });

  it("2: a part's current exported as /R1 (no pins known) reads back as I(R1)", () => {
    expect(pathOfTrace("I(R1)", {}, "A")).toBe("/R1");
    expect(chipOfTrace("/R1", {}, "A")).toBe("I(R1)");
    expect(chipOfTrace("/amp/R3", {}, "A")).toBe("I(R3)");
    expect(chipOfTrace("/R1", ctx, "A")).toBe("I(R1)");
    expect(chipOfTrace("/U1/OUT", ctx, "A")).toBe("I(U1.OUT)");
  });

  it("5: a global GND and a top-sheet /GND stay apart: exact KiCad name wins; CSV keeps V(GND)", () => {
    const all = [netSignal("GND"), netSignal("/GND")];
    expect(resolveSignal("GND", all).found!.net).toBe("GND");
    expect(resolveSignal("/GND", all).found!.net).toBe("/GND");
    expect(resolveSignal("V(GND)", all).found!.net).toBe("GND");
    expect(pathOfTrace("V(GND)")).toBe("V(GND)");
    expect(pathOfTrace("V(/GND)")).toBe("/GND");
    expect(fromTraceName(pathOfTrace("V(GND)"))!.global).toBe(true);
  });

  it("6: P3.3V, V3.3 and VCC3.3 are nets, U1.3 a pin", () => {
    const all = designSignals([{ name: "P3.3V", nodes: [{ ref: "U1", pin: "1" }] }, { name: "V3.3", nodes: [{ ref: "U1", pin: "2" }] }, { name: "/VCC3.3", nodes: [{ ref: "U1", pin: "3" }] }], ctx);
    for (const [q, want] of [["P3.3V", "/P3.3V"], ["V3.3", "/V3.3"], ["VCC3.3", "/VCC3.3"], ["U1.3", "/U1.OUT"]] as const) expect(signalPath(resolveSignal(q, all).found!)).toBe(want);
  });

  it("7: KiCad's escapes stay in exported paths, so a comma or slash in a name reads back as the same net", () => {
    expect(pathOfTrace("V(/A{comma}B)")).toBe("/A{comma}B");
    expect(pathOfTrace("V(/A{slash}B)")).toBe("/A{slash}B");
    const back = fromTraceName("/A{slash}B", {}, "V")!;
    expect(back.net).toBe("/A{slash}B");
    expect(chipName(back)).toBe("V(A/B)");
  });

  it("8: an unannotated part's net names the pin, not half a UUID", () => {
    expect(unnamedNetLabel("Net-(6f2c1a3e-1b2c-4d5e-8f90-123456789abc-Pad2)")).toBe("unnamed net (unannotated part, pin 2)");
  });

  it("3: pins from the session's nets name I(U1/OUT)", () => {
    const c = contextFromNets([{ nodes: ["U1.3", "R1.1"] }, { nodes: [{ ref: "U1", pin: "1", pinName: "IN+" }] }]);
    expect(c.pinsOf!("U1")).toEqual([{ number: "3" }, { number: "1", name: "IN+" }]);
  });
});

describe("flat names, tree names and the hover (D0505, batch 31 f2)", () => {
  const amp: SignalContext = {
    sheetOf: (ref) => (ref === "U1" || ref === "R3" ? "/amp/" : "/"),
    pinsOf: (ref) => ({ V1: [{ number: "1", name: "+" }, { number: "2", name: "-" }], U1: [{ number: "1", name: "IN+" }, { number: "3", name: "OUT" }, { number: "4", name: "V+" }] })[ref],
  };
  it("flat: always from /, / between sheets, . between part and pin, no V( ) / I( )", () => {
    expect(flatOfTrace("V(/IN)")).toBe("/IN");
    expect(flatOfTrace("V(/amp/FB)")).toBe("/amp/FB");
    expect(flatOfTrace("V(GND)")).toBe("/GND");
    expect(flatOfTrace("I(V1)", amp)).toBe("/V1");
    expect(flatOfTrace("I(U1.3)", amp)).toBe("/amp/U1.OUT");
    expect(flatOfTrace("V(/OUT) dB")).toBe("/OUT dB");
    expect(flatOfTrace("CH1")).toBe("CH1");
  });
  it("tree: local names, a two-pin part as one row, a pin as U1.OUT; badge V or I", () => {
    expect(treeLabel(fromTraceName("V(/amp/FB)")!)).toBe("FB");
    expect(treeLabel(fromTraceName("I(V1)", amp)!)).toBe("V1");
    expect(treeLabel(fromTraceName("I(U1.3)", amp)!)).toBe("U1.OUT");
    expect(badgeOf(fromTraceName("I(U1.3)", amp)!)).toBe("I");
    expect(badgeOf(fromTraceName("V(/IN)")!)).toBe("V");
  });
  it("a current's hover says its direction and SPICE's sign", () => {
    const v1 = fromTraceName("I(V1)", amp)!;
    expect(currentDirection(v1, amp)).toBe("Current into V1's pin 1 (+), through V1, out of pin 2 (-).");
    const h = signalHoverText(v1, { ctx: amp });
    expect(h.split("\n")[0]).toBe("/V1");
    expect(h).toContain(CURRENT_SIGN_NOTE);
    expect(currentDirection(fromTraceName("I(U1.3)", amp)!, amp)).toBe("Current into U1's pin 3 (OUT).");
    expect(currentDirection(fromTraceName("V(/IN)")!)).toBeUndefined();
  });
  it("reads /amp/U1.OUT and older forms to the same signal", () => {
    const all = [pinSignal("U1", "3", amp), pinSignal("U1", "1", amp), netSignal("/amp/FB")];
    for (const q of ["/amp/U1.OUT", "amp/U1.OUT", "U1.OUT", "I(U1/OUT)", "U1/OUT", "U1.3", 'I(U1.3)']) expect(signalPath(resolveSignal(q, all).found!)).toBe("/amp/U1.OUT");
  });
});
