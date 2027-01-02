/** An agent moves a part's text, or puts it back (D0584): move_part with text. */
import { type Actor, Engine, fieldBox, genericLibrary, placeCell, type Project, SCHEMA_VERSION } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { runTool, type ToolContext } from "./tools.ts";

const agent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const S = "root.kicad_sch";

function session() {
  let n = 0;
  const e = new Engine({
    schemaVersion: SCHEMA_VERSION, name: "t", rootFile: S, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { [S]: { file: S, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project, { now: () => "2027-01-01T12:00:00Z", newId: () => `id-${++n}` });
  for (const [cell, x] of [["R", 101.6], ["GND", 127]] as const) {
    const p = placeCell(genericLibrary(), genericLibrary().cells[cell]!, {});
    e.dispatch(agent, { type: "libraries.place", args: { sheet: S, libSymbol: p.symbol, at: { x, y: 76.2 }, rotation: cell === "R" ? 90 : 0, fields: p.fields, binding: p.binding } });
  }
  const call = async (method: string, p: Record<string, unknown>): Promise<unknown> => {
    if (method === "query.resolve") return { anchors: e.state.sheets[S]!.symbols.filter((x) => x.fields["Reference"] === p["target"]).map((s) => ({ type: "symbol", id: s.uuid })) };
    if (method === "dispatch") return { created: e.dispatch(agent, p["commands"] as never).created };
    throw new Error(`not in this test: ${method}`);
  };
  return { e, run: (args: unknown, tool = "move_part") => runTool(tool, args, { call: call as ToolContext["call"], project: async () => e.state }) };
}
const middle = (e: Engine, ref: string, name: string) => {
  const s = e.state.sheets[S]!.symbols.find((x) => x.fields["Reference"] === ref)!, b = fieldBox(s, s.fieldStyles[name]!, s.fields[name]!);
  return { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
};

describe("move_part with text", () => {
  it("moves one text's middle there, and auto puts it back; the part stays", async () => {
    const { e, run } = session();
    const was = e.state.sheets[S]!.symbols[0]!;
    const r = await run({ ref: "R1", text: "value", at: { x: 101.6, y: 80.01 } });
    expect(r.isError, r.text).toBe(false);
    expect(middle(e, "R1", "Value").x).toBeCloseTo(101.6, 3);
    expect(middle(e, "R1", "Value").y).toBeCloseTo(80.01, 3);
    expect(e.state.sheets[S]!.symbols[0]!.at).toEqual(was.at);
    expect(r.text).toContain("(101.6, 80.01)");
    await run({ ref: "R1", text: "auto" });
    expect(e.state.sheets[S]!.symbols[0]!.fieldStyles).toEqual(was.fieldStyles);
  });

  it("says what it shows when asked for a text it hasn't, and where a text is when no place is given", async () => {
    const { e, run } = session();
    const seq = e.log.length;
    expect((await run({ ref: "R1", text: "Footprint", at: { x: 1, y: 1 } })).text).toMatch(/shows no text "Footprint"\. It shows: .*Value/);
    expect((await run({ ref: "R1", text: "Value" })).text).toMatch(/Say where/);
    expect((await run({ ref: "R1", text: "Value", at: { x: 1, y: 1 }, turn: "mirrorX" })).isError).toBe(true);
    expect(e.log.length).toBe(seq);
  });

  it("check_readability names a covered rail's reference, and the tool that moves its text", async () => {
    const { e, run } = session();
    const ref = e.state.sheets[S]!.symbols[1]!.fields["Reference"]!;
    await run({ ref, text: "Value", at: { x: 101.6, y: middle(e, "R1", "Value").y } });
    const t = (await run({}, "check_readability")).text;
    expect(t).toContain(ref);
    expect(t).toContain("move_part with text");
  });
});
