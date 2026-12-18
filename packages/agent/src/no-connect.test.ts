/** The no_connect tool: flags on open pins (KiCad's Q), not toggled off by asking twice, removable. */
import { type Actor, Engine, type LibSymbol, pinLocation, type Project } from "@zhinu/core";
import { expect, it } from "vitest";
import { runTool, type ToolContext } from "./tools.ts";

const agent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const pin = (number: string, y: number) => ({ number, name: "~", type: "passive" as const, at: { x: 0, y }, angle: 270, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const R: LibSymbol = { libId: "Device:R", fields: {}, power: "none", unitCount: 1, graphics: [], pins: [pin("1", 3.81), pin("2", -3.81)], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false };

function session() {
  const p: Project = {
    schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: { "Device:R": R }, symbols: [{ uuid: "r1", libId: "Device:R", at: { x: 50, y: 50 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: "R1", Value: "10k" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: "R1", unit: 1 }] }], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
  let n = 0;
  const e = new Engine(p, { now: () => "2026-11-18T12:00:00Z", newId: () => `id-${++n}` });
  const ctx: ToolContext = {
    call: (async (method: string, params: { commands: never; why?: string }) => {
      if (method !== "dispatch") throw new Error(`not in this test: ${method}`);
      const r = e.dispatch(agent, params.commands, params.why ? { why: params.why } : {});
      return { created: r.created, seq: r.txn.seq };
    }) as ToolContext["call"],
    project: async () => e.state,
  };
  return { e, ctx };
}

it("puts no-connect flags on pins, leaves existing ones, and takes them off", async () => {
  const { e, ctx } = session();
  const flags = () => e.state.sheets["root.kicad_sch"]!.noConnects;
  const at1 = pinLocation(e.state, "R1", "1")!.at, at2 = pinLocation(e.state, "R1", "2")!.at;

  const r = await runTool("no_connect", { pins: ["R1.1", "R1.2"] }, ctx);
  expect(r.isError, r.text).toBe(false);
  expect(flags()).toEqual([at1, at2]);
  // Asking again doesn't toggle them off.
  expect((await runTool("no_connect", { pins: ["R1.1"] }, ctx)).text).toMatch(/already had one/);
  expect(flags()).toHaveLength(2);
  // Off again.
  await runTool("no_connect", { pins: ["R1.2"], remove: true }, ctx);
  expect(flags()).toEqual([at1]);
  // A pin that doesn't exist is an error the agent can read.
  const bad = await runTool("no_connect", { pins: ["R1.9"] }, ctx);
  expect(bad.isError).toBe(true);
  expect(bad.text).toMatch(/No pin R1\.9/);
});
