/** Agent bus tools (D0089): "connect D0..D7 from U1 to U2 through a bus", then nets as KiCad's. */
import { type Actor, computeNetlist, Engine, type LibPin, type LibSymbol, type Project } from "@zhinu/core";
import { expect, it } from "vitest";
import { runTool, type ToolContext } from "./tools.ts";

const agent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const pin = (n: number, side: 1 | -1): LibPin => ({ number: String(n + 1), name: `D${n}`, type: "bidirectional", at: { x: 7.62 * side, y: 8.89 - 2.54 * n }, angle: side === 1 ? 180 : 0, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const chip = (id: string, side: 1 | -1): LibSymbol => ({ libId: id, fields: { Reference: "U" }, power: "none", unitCount: 1, graphics: [], pins: [0, 1, 2, 3, 4, 5, 6, 7].map((n) => pin(n, side)), pinNames: { offset: 0.5, hidden: false }, pinNumbersHidden: false });
const part = (uuid: string, ref: string, libId: string, x: number) => ({ uuid, libId, at: { x, y: 60.96 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] });

function session() {
  const p: Project = {
    schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: { "X:Out": chip("X:Out", 1), "X:In": chip("X:In", -1) }, symbols: [part("u1", "U1", "X:Out", 50.8), part("u2", "U2", "X:In", 127)], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
  let n = 0;
  const e = new Engine(p, { now: () => "2026-11-18T12:00:00Z", newId: () => `id-${++n}` });
  const ctx: ToolContext = {
    call: (async (method: string, params: { commands: never; why?: string }) => {
      if (method === "prefs.get") return {};
      if (method !== "dispatch") throw new Error(`not in this test: ${method}`);
      const r = e.dispatch(agent, params.commands, params.why ? { why: params.why } : {});
      return { created: r.created, seq: r.txn.seq };
    }) as ToolContext["call"],
    project: async () => e.state,
  };
  return { e, ctx };
}

const pins = (ref: string) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${ref}.${n}`);

it("connect D0..D7 from U1 to U2 through a bus: one undo step, nets D0..D7", async () => {
  const { e, ctx } = session();
  const r = await runTool("connect_bus", { name: "D[0..7]", from: pins("U1"), to: pins("U2") }, ctx);
  expect(r.isError, r.text).toBe(false);
  const doc = e.state.sheets["root.kicad_sch"]!;
  expect(doc.buses).toHaveLength(1);
  expect(doc.busEntries).toHaveLength(16);
  const nets = computeNetlist(e.state).nets;
  for (let i = 0; i < 8; i++) expect(nets.find((x) => x.name === `/D${i}`)?.nodes.map((x) => `${x.ref}.${x.pin}`)).toEqual([`U1.${i + 1}`, `U2.${i + 1}`]);
  expect(e.log).toHaveLength(1);
  // Everything is labelled as the agent's.
  expect(Object.values(e.state.provenance).every((p) => p.createdBy.kind === "agent")).toBe(true);
});

it("draws a bus and breaks members out one by one; refuses members the bus doesn't carry", async () => {
  const { e, ctx } = session();
  expect((await runTool("draw_bus", { points: [{ x: 88.9, y: 48.26 }, { x: 88.9, y: 76.2 }], name: "{SDA SCL}" }, ctx)).isError).toBe(false);
  expect((await runTool("bus_breakout", { member: "SDA", pin: "U1.1" }, ctx)).isError).toBe(false);
  expect((await runTool("bus_breakout", { member: "SDA", pin: "U2.1" }, ctx)).isError).toBe(false);
  const bad = await runTool("bus_breakout", { member: "MISO", pin: "U1.2" }, ctx);
  expect(bad.isError).toBe(true);
  expect(bad.text).toMatch(/isn't on this bus.*SDA, SCL/);
  expect(computeNetlist(e.state).nets.find((x) => x.name === "/SDA")?.nodes.map((x) => `${x.ref}.${x.pin}`)).toEqual(["U1.1", "U2.1"]);
  const notBus = await runTool("connect_bus", { name: "DATA", from: ["U1.1"] }, ctx);
  expect(notBus.text).toMatch(/isn't a bus name/);
});
