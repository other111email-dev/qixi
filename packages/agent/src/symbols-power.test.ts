/**
 * Batch 14 items 19, 20 and 22 through the agent's tools (D0331–D0335): parts from the library stack in
 * the person's style, rails upright and clear of parts, powered nets instead of PWR_FLAGs, KiCad parts
 * bound to "KiCad 9 (installed)". Engine only, no model; the session methods are stood in for here.
 */
import { type Actor, bareJoins, Engine, findParts, genericLibrary, KICAD_LIBRARY, type LibSymbol, librariesOf, placeCell, type Project, powerLints, styleFor, type SymbolStyle, withInstalled } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { runTool, type ToolContext } from "./tools.ts";

const agent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const SHEET = "root.kicad_sch";
const xo32: LibSymbol = {
  libId: "Oscillator:XO32", fields: { Reference: "X", Value: "XO32", Footprint: "Oscillator:Oscillator_SMD_EuroQuartz_XO32-4Pin_3.2x2.5mm" }, power: "none", unitCount: 1,
  pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: ["1", "2", "3", "4"].map((n, i) => ({ number: n, name: ["EN", "GND", "OUT", "VDD"][i]!, type: (["input", "power_in", "output", "power_in"] as const)[i]!, at: { x: i < 2 ? -7.62 : 7.62, y: i % 2 ? -2.54 : 2.54 }, angle: i < 2 ? 0 : 180, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })),
  graphics: [{ kind: "rect", a: { x: -5.08, y: -5.08 }, b: { x: 5.08, y: 5.08 }, width: 0.254, fill: "background", unit: 0, bodyStyle: 0 }],
};

/** Conn_01x02 as KiCad draws it (pins on the left, wires leave to the left), like J1 on Ben's test clock amp. */
const conn: LibSymbol = {
  libId: "Connector_Generic:Conn_01x02", fields: { Reference: "J", Value: "Conn_01x02" }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: ["1", "2"].map((n, i) => ({ number: n, name: `Pin_${n}`, type: "passive" as const, at: { x: -5.08, y: -2.54 * i }, angle: 0, length: 3.81, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })),
  graphics: [{ kind: "rect", a: { x: -1.27, y: 1.27 }, b: { x: 1.27, y: -3.81 }, width: 0.254, fill: "background", unit: 0, bodyStyle: 0 }],
};
const plusRail = (name: string): LibSymbol => ({
  libId: `power:${name}`, fields: { Reference: "#PWR", Value: name }, power: "global", unitCount: 1, pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true,
  pins: [{ number: "1", name, type: "power_in", at: { x: 0, y: 0 }, angle: 90, length: 0, hidden: true, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }],
  graphics: [{ kind: "polyline", pts: [{ x: 0, y: 0 }, { x: 0, y: 1.27 }], width: 0, fill: "none", unit: 0, bodyStyle: 0 }],
});

function session(prefs: { symbolStyle?: SymbolStyle } = {}) {
  let n = 0;
  const project: Project = {
    schemaVersion: 30, name: "t", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { [SHEET]: { file: SHEET, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as Project;
  const e = new Engine(project, { now: () => "2026-11-27T12:00:00Z", newId: () => `id-${++n}` });
  const libs = { generic: genericLibrary() };
  const dispatch = (commands: unknown, why?: string) => {
    const r = e.dispatch(agent, commands as never, why ? { why } : {});
    return { created: r.created, seq: r.txn.seq };
  };
  const call = async (method: string, p: Record<string, unknown>): Promise<unknown> => {
    switch (method) {
      case "query.resolve": {
        const s = e.state.sheets[SHEET]!.symbols.find((x) => x.annotations[0]?.reference === p["target"]);
        return { anchors: s ? [{ type: "symbol", id: s.uuid }] : [] };
      }
      case "prefs.get": return prefs;
      case "dispatch": return dispatch(p["commands"], p["why"] as string | undefined);
      case "libraries.find": return { matches: findParts(libs, withInstalled(librariesOf(e.state).stack, true), p as never), stack: [] };
      case "libraries.list": return { libraries: [{ name: "generic", title: "Zhinü generic parts" }], stack: [] };
      case "libraries.cell": return { cell: libs.generic.cells[p["cell"] as string] };
      case "libraries.place": {
        const cell = libs.generic.cells[p["cell"] as string]!;
        const placed = placeCell(libs.generic, cell, { ...(p["parameters"] ? { parameters: p["parameters"] as Record<string, string> } : {}), style: styleFor(cell, librariesOf(e.state).style, prefs.symbolStyle) });
        const r = dispatch([{ type: "libraries.place", args: { sheet: p["sheet"], libSymbol: placed.symbol, at: p["at"], rotation: p["rotation"] ?? 0, fields: placed.fields, binding: placed.binding } },
          // Its stub wires in the same command, as the server does (batch 17 item 7).
          ...((p["wires"] as { a: unknown; b: unknown }[] | undefined) ?? []).map((w) => ({ type: "wire.add", args: { sheet: p["sheet"], a: w.a, b: w.b } }))], p["why"] as string | undefined);
        return { uuid: r.created[0], reference: e.state.sheets[SHEET]!.symbols.find((s) => s.uuid === r.created[0])?.fields["Reference"], library: "generic", cell: cell.name, fallback: false, seq: r.seq };
      }
      case "library.get":
        if (p["libId"] === "Oscillator:XO32") return { symbol: xo32, kicad: "" };
        if (p["libId"] === "Connector_Generic:Conn_01x02") return { symbol: conn, kicad: "" };
        if (p["libId"] === "Device:R") return { symbol: { ...genericLibrary().cells["R"]!.symbol, libId: "Device:R" }, kicad: "" };
        throw new Error(`No symbol ${String(p["libId"])}`);
      default: throw new Error(`not in this test: ${method}`);
    }
  };
  const ctx: ToolContext = { call: call as ToolContext["call"], project: async () => e.state };
  return { e, ctx };
}
const ok = async (name: string, args: unknown, ctx: ToolContext) => {
  const r = await runTool(name, args, ctx);
  expect(r.isError, r.text).toBe(false);
  return r.text;
};
const parts = (e: Engine) => e.state.sheets[SHEET]!.symbols;
const byRef = (e: Engine, ref: string) => parts(e).find((s) => s.annotations[0]?.reference === ref)!;

describe("the agent places from the library stack, in the person's style (item 19, D0331)", () => {
  it("Device:R becomes the generic resistor (a zigzag), and the tool says which library", async () => {
    const { e, ctx } = session();
    const t = await ok("place_part", { part: "Device:R", value: "6k8", at: { x: 50.8, y: 50.8 } }, ctx);
    expect(t).toMatch(/From the library stack \(Zhinü generic parts\), not KiCad's Device:R/);
    expect(byRef(e, "R1").libId).toBe("Zhinu_Generic:R");
    expect(byRef(e, "R1").fields["Value"]).toBe("6k8");
    expect(librariesOf(e.state).bindings[byRef(e, "R1").uuid]).toMatchObject({ library: "generic", cell: "R" });
  });

  it("with the person's style IEC, the same cell drawn as a box", async () => {
    const { e, ctx } = session({ symbolStyle: { symbols: "iec" } });
    await ok("place_part", { part: "Device:R", at: { x: 50.8, y: 50.8 } }, ctx);
    expect(byRef(e, "R1").libId).toBe("Zhinu_Generic:R_IEC");
  });

  it("KiCad's own symbol only when asked (kicad: true)", async () => {
    const { e, ctx } = session();
    await ok("place_part", { part: "Device:R", kicad: true, at: { x: 50.8, y: 50.8 } }, ctx);
    expect(byRef(e, "R1").libId).toBe("Device:R");
  });

  it("place_array of Device:C places the stack's capacitor", async () => {
    const { e, ctx } = session();
    const t = await ok("place_array", { part: "Device:C", count: 3, value: "100n", at: { x: 50.8, y: 50.8 } }, ctx);
    expect(t).toMatch(/generic:C 100n/);
    expect(parts(e).map((s) => s.libId)).toEqual(["Zhinu_Generic:C", "Zhinu_Generic:C", "Zhinu_Generic:C"]);
  });
});

describe("add_power: rails upright, named, never on a part (items 19 and 20)", () => {
  it("+5V on a resistor's bottom pin goes beside it on a stub, pointing up; -12V uses the downward rail", async () => {
    const { e, ctx } = session();
    await ok("place_part", { part: "Device:R", at: { x: 50.8, y: 50.8 } }, ctx);
    const t = await ok("add_power", { pin: "R1.2", symbol: "+5V" }, ctx);
    expect(t).toMatch(/short wire/);
    const vcc = parts(e).find((s) => s.fields["Value"] === "+5V")!;
    expect(vcc.libId).toBe("Zhinu_Generic:VCC");
    expect(vcc.rotation).toBe(0);
    expect(vcc.fieldStyles["Value"]!.style.hidden).toBe(false);
    await ok("add_power", { pin: "R1.1", symbol: "-12V" }, ctx);
    expect(parts(e).find((s) => s.fields["Value"] === "-12V")!.libId).toBe("Zhinu_Generic:VEE");
    expect(powerLints(e.state)).toEqual([]);
  });

  it("never places PWR_FLAG; mark_powered puts it on the net", async () => {
    const { e, ctx } = session();
    expect((await runTool("add_power", { pin: "R1.1", symbol: "PWR_FLAG" }, ctx)).text).toMatch(/mark_powered/);
    expect((await runTool("place_part", { part: "power:PWR_FLAG" }, ctx)).text).toMatch(/mark the net as powered/);
    const t = await ok("mark_powered", { net: "+12V", source: "J1", why: "J1 brings +12V in" }, ctx);
    expect(t).toMatch(/\+12V is marked powered from outside \(J1 brings it in\)/);
    expect(e.state.nets?.["+12V"]?.powered).toMatchObject({ source: "J1", why: "J1 brings +12V in" });
  });
});

describe("KiCad parts are bound to KiCad 9 (installed) (item 22, D0335)", () => {
  it("place_part of a KiCad symbol binds it and says where it came from", async () => {
    const { e, ctx } = session();
    const t = await ok("place_part", { part: "Oscillator:XO32", value: "1MHz", at: { x: 101.6, y: 50.8 } }, ctx);
    expect(t).toMatch(/From KiCad 9 \(installed\) › Oscillator/);
    const y = parts(e)[0]!;
    expect(y.libId).toBe("Oscillator:XO32");
    expect(librariesOf(e.state).bindings[y.uuid]).toMatchObject({ library: KICAD_LIBRARY, cell: "Oscillator:XO32" });
  });
});

describe("every connection has a wire, so every net can be clicked (batch 16 item 10, D0359)", () => {
  const wireAt = (e: Engine, a: { x: number; y: number }, b: { x: number; y: number }) => e.state.sheets[SHEET]!.wires.some((w) => (w.a.x === a.x && w.a.y === a.y && w.b.x === b.x && w.b.y === b.y) || (w.a.x === b.x && w.a.y === b.y && w.b.x === a.x && w.b.y === a.y));
  it("+12V and a label on J1's pins each get a short wire; so does GND on a pin already pointing down", async () => {
    const { e, ctx } = session();
    await ok("place_part", { part: "Connector_Generic:Conn_01x02", kicad: true, at: { x: 62.23, y: 140.97 } }, ctx);
    await ok("add_power", { pin: "J1.1", symbol: "+12V" }, ctx);
    expect(wireAt(e, { x: 57.15, y: 140.97 }, { x: 54.61, y: 140.97 })).toBe(true);
    const t = await ok("add_label", { pin: "J1.2", name: "SIG" }, ctx);
    expect(t).toMatch(/short wire/);
    expect(e.state.sheets[SHEET]!.labels[0]).toMatchObject({ text: "SIG", at: { x: 54.61, y: 143.51 }, angle: 180 });
    await ok("place_part", { part: "Device:R", at: { x: 101.6, y: 50.8 } }, ctx);
    await ok("add_power", { pin: "R1.2", symbol: "GND" }, ctx);
    expect(wireAt(e, { x: 101.6, y: 54.61 }, { x: 101.6, y: 57.15 })).toBe(true);
    expect(bareJoins(e.state.sheets[SHEET]!)).toEqual([]);
  });

  it("R2 placed (or moved) with its pin on R1's: one grid step further, a wire between", async () => {
    const { e, ctx } = session();
    await ok("place_part", { part: "Device:R", at: { x: 50.8, y: 50.8 } }, ctx);
    const t = await ok("place_part", { part: "Device:R", at: { x: 50.8, y: 58.42 } }, ctx);
    expect(t).toMatch(/short wire/);
    expect(byRef(e, "R2").at).toEqual({ x: 50.8, y: 60.96 });
    expect(wireAt(e, { x: 50.8, y: 54.61 }, { x: 50.8, y: 57.15 })).toBe(true);
    await ok("place_part", { part: "Device:R", at: { x: 80, y: 50.8 } }, ctx);
    const m = await ok("move_part", { ref: "R3", at: { x: 50.8, y: 43.18 } }, ctx);
    expect(m).toMatch(/short wire/);
    expect(byRef(e, "R3").at).toEqual({ x: 50.8, y: 40.64 });
    expect(bareJoins(e.state.sheets[SHEET]!)).toEqual([]);
  });

  it("check_cell finds a power symbol straight on J1.1; add_net_wires adds the stub in one step", async () => {
    const { e, ctx } = session();
    await ok("place_part", { part: "Connector_Generic:Conn_01x02", kicad: true, at: { x: 62.23, y: 140.97 } }, ctx);
    e.dispatch({ kind: "human", id: "Ben" }, { type: "symbol.place", args: { sheet: SHEET, libSymbol: plusRail("+12V"), at: { x: 57.15, y: 140.97 }, rotation: 0, fields: {} } });
    const c = await ok("check_cell", { show: false }, ctx);
    expect(c).toMatch(/\+12V and J1\.1 join with no wire: net \+12V can't be clicked.*add_net_wires/);
    const t = await ok("add_net_wires", {}, ctx);
    expect(t).toMatch(/Added 1 short wire/);
    expect(bareJoins(e.state.sheets[SHEET]!)).toEqual([]);
    expect(wireAt(e, { x: 57.15, y: 140.97 }, { x: 54.61, y: 140.97 })).toBe(true);
    expect(await ok("add_net_wires", {}, ctx)).toMatch(/already has a wire/);
  });
});
