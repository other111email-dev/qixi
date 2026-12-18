/**
 * Batch 3 items 1 and 12 (D0170, D0171): an agent removes one note of its own by id while its other
 * marks stay; drawing tools say the ids and get a default group; cell_history answers who/what/when.
 */
import { type Actor, batchTransactions, Engine, type LibSymbol, type Project, resolveTarget } from "@zhinu/core";
import { expect, it } from "vitest";
import { historyLines, parseWhen } from "./history-tools.ts";
import { runTool, type ToolContext } from "./tools.ts";

const agent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const ben: Actor = { kind: "human", id: "Ben" };
const pin = (number: string, y: number) => ({ number, name: "~", type: "passive" as const, at: { x: 0, y }, angle: 270, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const R: LibSymbol = { libId: "Device:R", fields: {}, power: "none", unitCount: 1, graphics: [], pins: [pin("1", 3.81), pin("2", -3.81)], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false };
const sym = (uuid: string, ref: string, x: number) => ({ uuid, libId: "Device:R", at: { x, y: 50 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: "10k" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] });

function session() {
  const p: Project = {
    schemaVersion: 30, name: "F24", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: { "Device:R": R }, symbols: [sym("rv1", "RV1", 50), sym("m2", "M2", 80), sym("r10", "R10", 110)], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
  let n = 0;
  let clock = Date.parse("2026-11-21T10:00:00Z");
  const e = new Engine(p, { now: () => new Date((clock += 60_000)).toISOString(), newId: () => `${String(++n).padStart(8, "0")}-0000-4000-8000-000000000000` });
  const call = (async (method: string, params: Record<string, unknown>) => {
    if (method === "dispatch") {
      const r = e.dispatch(agent, params.commands as never, params.why ? { why: params.why as string } : {});
      return { created: r.created, seq: r.txn.seq };
    }
    if (method === "query.resolve") return resolveTarget(e.state, params.target as string, []);
    if (method === "query.history") return batchTransactions(e.log, e.state, 120);
    if (method === "files.list") return { design: { dir: "/home/user/Desktop/Zhinu Designs/F24", exists: true, files: [] } };
    throw new Error(`not in this test: ${method}`);
  }) as ToolContext["call"];
  return { e, ctx: { call, project: async () => e.state } satisfies ToolContext };
}

it("removes one note by id (Ben's RV1 case): the other marks stay", async () => {
  const { e, ctx } = session();
  // The note on RV1, M2 (no group given), and four amber marks Ben asked to keep.
  const r = await runTool("highlight", { targets: ["RV1", "M2"], text: "Fuel sender → gauge" }, ctx);
  expect(r.text).toMatch(/group note:RV1; ids 00000001, 00000002/);
  for (const t of ["R10", "RV1", "M2", "R10"]) await runTool("highlight", { targets: [t], color: "warn", group: "keep" }, ctx);
  const note = Object.values(e.state.overlays).find((o) => o.text === "Fuel sender → gauge")!;
  expect(note.group).toBe("note:RV1");

  // "remove please", pointing at the note: its full id comes in the reference.
  const gone = await runTool("clear_my_overlays", { ids: [note.uuid] }, ctx);
  expect(gone.isError, gone.text).toBe(false);
  expect(gone.text).toMatch(/Removed highlight "Fuel sender → gauge" \(00000001\)\. Everything else stays\./);
  expect(e.state.overlays[note.uuid]).toBeUndefined();
  expect(Object.values(e.state.overlays).filter((o) => o.group === "keep")).toHaveLength(4);
  expect(Object.keys(e.state.overlays)).toHaveLength(5); // M2's half of the first highlight stays too

  // By short id; one that isn't there, and one a person made, are said, not guessed.
  const humanNote = e.dispatch(ben, { type: "overlay.add", args: { kind: "callout", anchor: { type: "symbol", id: "m2" }, text: "mine" } }).created[0]!;
  const mixed = await runTool("clear_my_overlays", { ids: ["00000002", "deadbeef", humanNote.slice(0, 8)] }, ctx);
  expect(mixed.text).toMatch(/Removed highlight \(00000002\)/);
  expect(mixed.text).toMatch(/no overlay deadbeef/);
  expect(mixed.text).toMatch(/made by Ben, not you: the person can remove it \(× on the card\)/);
  expect(e.state.overlays[humanNote]).toBeDefined();

  // annotate and draw_arrow get groups and say their ids too; descriptions say how a person removes a note.
  expect((await runTool("annotate", { target: "R10", text: "pull-up" }, ctx)).text).toMatch(/id [0-9a-f]{8}, group note:R10/);
  expect((await runTool("draw_arrow", { from: "RV1", to: "M2" }, ctx)).text).toMatch(/group note:RV1→M2/);
  const { TOOLS } = await import("./tools.ts");
  expect(TOOLS.find((t) => t.name === "annotate")!.description).toMatch(/× on its card, right-click → Remove, or Delete/);
});

it("cell_history: who, what, when and which part, paged, with the file's path", async () => {
  const { e, ctx } = session();
  await runTool("highlight", { targets: ["RV1"], text: "Fuel sender" }, ctx);
  e.dispatch(ben, { type: "symbol.move", args: { uuid: "r10", at: { x: 120, y: 60 } } }, { why: "tidy" });
  e.dispatch(agent, { type: "symbol.move", args: { uuid: "rv1", at: { x: 60, y: 60 } } }, { why: "make room" });

  const all = await runTool("cell_history", {}, ctx);
  expect(all.text).toMatch(/^3 changes, newest first; 1–3 shown\./);
  expect(all.text).toContain("History file: /home/user/Desktop/Zhinu Designs/F24/history/YYYY-MM.jsonl");

  const rv1 = (await runTool("cell_history", { who: "ai", part: "RV1", kind: "parts" }, ctx)).text;
  expect(rv1).toMatch(/^1 change matching who=ai, kind=parts, part=RV1/);
  expect(rv1).toMatch(/#120 2026-11-21 10:0\d AI test-model: moved RV1 .*\(why: make room\)/);
  expect(rv1).not.toContain("R10");

  expect((await runTool("cell_history", { who: "Ben" }, ctx)).text).toMatch(/Ben: moved R10/);
  expect((await runTool("cell_history", { part: "R1" }, ctx)).text).toMatch(/^No changes matching part=R1/); // R1 isn't R10
  expect((await runTool("cell_history", { kind: "notes" }, ctx)).text).toMatch(/drew highlight on RV1: "Fuel sender"/);
  const paged = (await runTool("cell_history", { limit: 1 }, ctx)).text;
  expect(paged).toMatch(/1–1 shown\. Next page: offset=1\./);
  expect((await runTool("cell_history", { since: "soon" }, ctx)).text).toMatch(/isn't a time/);
});

it("reads times the way people say them", () => {
  const now = Date.parse("2026-11-22T15:00:00");
  expect(parseWhen("3h", now)).toBe(now - 3 * 3_600_000);
  expect(new Date(parseWhen("yesterday", now)!).getDate()).toBe(21);
  expect(parseWhen("2026-11-21", now)).toBe(Date.parse("2026-11-21"));
  expect(historyLines([], { since: "nope" }, now).problems).toHaveLength(1);
});
