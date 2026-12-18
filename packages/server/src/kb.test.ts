/**
 * The knowledge base inside a Zhinü session (D0108, PLAN Phase 8 steps 3b-3d):
 * the workspace is a knowledge base, an agent's facts are checked against it,
 * and the app can ask what it knows about a part or a net.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { KB_INDEX_DIR, KB_METRICS_DIR } from "@zhinu/kb";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "kb-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("an agent's contradicting fact is reported to it and measured; the app finds both facts on the net", async () => {
  const human = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  await human.call("cell.open", { id: "fixture/rc_filter" });
  const { anchors } = await bot.call("query.resolve", { target: "R1" });
  const r1 = (anchors[0] as { id: string }).id;
  const netlist = await bot.call("query.netlist", {}).catch(() => undefined) as { nets?: { name: string; nodes: { ref: string }[] }[] } | undefined;
  const net = netlist?.nets?.find((n) => n.nodes.some((x) => x.ref === "R1") && n.nodes.some((x) => x.ref === "C1"))?.name ?? "/OUT";
  const add = (nominal: number) => bot.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "net", name: net }, kind: "expected", text: `${nominal} V here`, expected: { quantity: "DC voltage", unit: "V", nominal, method: "calculated" } } } });
  const a = await add(2.5);
  expect((await bot.call("kb.problemsFor", { ids: a.created })).codes).toEqual([]);
  const b = await add(3.3);
  const problems = await bot.call("kb.problemsFor", { ids: b.created });
  expect(problems.codes).toEqual(["contradiction"]);
  expect(problems.text).toMatch(/DC voltage/);
  expect(problems.text).toContain("2.5");
  expect(problems.text).toContain("3.3");

  const ws = process.env.ZHINU_KB!;
  expect(existsSync(join(ws, "_kb", "kb.json"))).toBe(true);
  const metrics = readFileSync(join(ws, KB_METRICS_DIR, "writes.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { by: string; codes: string[] });
  expect(metrics.map((m) => [m.by, m.codes])).toEqual([["test-model", []], ["test-model", ["contradiction"]]]);

  const onNet = await human.call("kb.about", { net });
  expect(onNet.title).toBe(`net ${net}`);
  expect(onNet.groups.find((g) => g.kind === "probe")!.items.map((i) => i.title).sort()).toEqual(["2.5 V here", "3.3 V here"]);
  expect(onNet.groups[0]!.items[0]!.path).toBe("projects/rc_filter/rc_filter/knowledge/probes.jsonl"); // the cell's knowledge (Qixi Q0037), a probe's file (Q0042)
  await bot.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "symbol", id: r1 }, kind: "role", text: "Series resistor" } } });
  const listing = await human.call("files.list", {});
  expect(listing.kb!.files.map((f) => f.path)).toEqual(expect.arrayContaining(["_kb/kb.json", "projects/rc_filter/rc_filter/views/schematic/schematic.jsonl"]));
  expect(listing.kb!.files.some((f) => f.path.startsWith(`${KB_INDEX_DIR}/`) || f.path.startsWith(`${KB_METRICS_DIR}/`))).toBe(false);
  expect(existsSync(join(ws, KB_INDEX_DIR))).toBe(true); // there, just not listed
  expect((await human.call("kb.about", { part: r1 })).groups.map((g) => g.kind)).toEqual(["role"]);
  expect((await human.call("files.read", { root: "workspace", path: "projects/rc_filter/rc_filter/knowledge/roles.jsonl" })).text).toContain("Series resistor");
  expect((await human.call("kb.check", {})).text).toMatch(/contradiction/);
  human.close();
  bot.close();
});

it("lists what points at a knowledge file: links and nothing else, each with its source file (D0120)", async () => {
  const human = await connectSession(url, ben, WebSocket as never);
  await human.call("cell.open", { id: "fixture/rc_filter" }); // makes the workspace a knowledge base
  const ws = process.env.ZHINU_KB!;
  mkdirSync(join(ws, "notes"), { recursive: true });
  writeFileSync(join(ws, "notes/rail.md"), "# 3V3 rail\n\nThe regulator feeds everything.\n");
  writeFileSync(join(ws, "notes/review.md"), "# Review\n\nSee the [rail notes](rail.md) for the regulator.\n");
  writeFileSync(join(ws, "notes/other.md"), "# Other\n\nNothing relevant here.\n");
  const r = await human.call("kb.pointsHere", { path: "notes/rail.md" });
  expect(r.pointsHere.map((p) => [p.from.path, p.via])).toEqual([["notes/review.md", "link"]]);
  expect((await human.call("kb.pointsHere", { path: "notes/other.md" })).pointsHere).toEqual([]);
  human.close();
});

it("a part's points here: only this design's R1, not mentions of R1 in other designs' files (batch 6 item 3, D0210)", async () => {
  const human = await connectSession(url, ben, WebSocket as never);
  await human.call("cell.open", { id: "fixture/rc_filter" });
  const r1 = ((await human.call("query.resolve", { target: "R1" })).anchors[0] as { id: string }).id;
  await human.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "symbol", id: r1 }, kind: "note", text: "Filter resistor" } } }); // gives the design its folder
  const ws = process.env.ZHINU_KB!;
  // Another design in the workspace, whose notes talk about its own R1.
  mkdirSync(join(ws, "projects/other/other/hardware"), { recursive: true });
  mkdirSync(join(ws, "projects/other/other/knowledge"), { recursive: true });
  writeFileSync(join(ws, "projects/other/other/hardware/project.json"), JSON.stringify({ format: "zhinu", name: "other", rootFile: "other.kicad_sch" }));
  writeFileSync(join(ws, "projects/other/other/knowledge/led.md"), "# LED current\n\nR1 sets the current of the second LED.\n");
  mkdirSync(join(ws, "projects/rc_filter/rc_filter/knowledge"), { recursive: true });
  writeFileSync(join(ws, "projects/rc_filter/rc_filter/knowledge/filter.md"), "# Filter corner\n\nR1 and C1 set the corner.\n");
  const about = await human.call("kb.about", { part: r1 });
  const from = about.pointsHere.map((p) => p.from.path);
  expect(from).toContain("projects/rc_filter/rc_filter/knowledge/filter.md");
  expect(from).not.toContain("projects/other/other/knowledge/led.md");
  human.close();
});

it("finds a knowledge file by its id, for a Markdown link whose path is stale (D0157)", async () => {
  const human = await connectSession(url, ben, WebSocket as never);
  await human.call("cell.open", { id: "fixture/rc_filter" });
  const ws = process.env.ZHINU_KB!;
  mkdirSync(join(ws, "notes/moved"), { recursive: true });
  writeFileSync(join(ws, "notes/moved/psu.md"), "---\nid: psu-notes\nkind: note\n---\n# PSU\n");
  expect(await human.call("kb.resolve", { ref: "psu-notes" })).toEqual({ path: "notes/moved/psu.md" });
  expect(await human.call("kb.resolve", { ref: "no-such-node" })).toEqual({});
  human.close();
});

it("records observations, doubts and attempts at the lowest level that holds them; kb.about and get_knowledge find them (e19, Qixi Q0012)", async () => {
  const human = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  await human.call("cell.open", { id: "fixture/rc_filter" });
  const r1 = ((await bot.call("query.resolve", { target: "R1" })).anchors[0] as { id: string }).id;
  const ws = process.env.ZHINU_KB!;
  // The schematic view: through the open cell, saved with it in its knowledge.jsonl.
  const obs = await bot.call("knowledge.record", { kind: "observation", about: [{ subject: `part:${r1}`, alias: "R1" }], text: "R1 looks scorched", fields: { method: "qualitative", instrument: "A-0412", at: "2026-03-10" } });
  expect(obs.path).toBe("projects/rc_filter/rc_filter/knowledge/notes.jsonl");
  expect((await human.call("state.get", {}))!.project.knowledgeNodes?.[obs.id]).toMatchObject({ kind: "observation", text: "R1 looks scorched" });
  // The cell (spans views) and the knowledge base (an instrument): through the engine, provenance on the line.
  const att = await bot.call("knowledge.record", { kind: "attempt", level: "cell", about: [{ subject: `part:${r1}`, alias: "R1" }], text: "Tried 4.7k", fields: { where: "tried/4k7", outcome: "too much ripple" } });
  expect(att.path).toBe("projects/rc_filter/rc_filter/knowledge/notes.jsonl");
  const doubt = await bot.call("knowledge.record", { kind: "doubt", level: "kb", about: [{ subject: "instrument:A-0412" }], text: "Out of calibration", fields: { window: ["2026-03-01", "2026-05-15"] } });
  expect(doubt.path).toBe("knowledge/notes.jsonl");
  const line = readFileSync(join(ws, att.path), "utf8").trim().split("\n").map((l) => JSON.parse(l)).find((l) => l.id === att.id);
  expect(line).toMatchObject({ kind: "attempt", where: "tried/4k7" });
  expect(JSON.stringify(line)).toContain("test-model");
  const about = await human.call("kb.about", { part: r1 });
  const kinds = about.groups.map((g) => g.kind);
  expect(kinds).toEqual(expect.arrayContaining(["observation", "attempt"]));
  await expect(bot.call("knowledge.record", { kind: "Not A Word", about: [], text: "x" })).rejects.toThrow(/plain lower-case word/);
  // Amending (Qixi Q0013, batch 28 review): people only; the agent needs the person's words, the old node must exist,
  // and the changed parts be about it.
  const amend = (fields: Record<string, unknown>, to = obs.id) => bot.call("knowledge.record", { kind: "observation", about: [{ subject: `part:${r1}`, alias: "R1" }], text: "R1 is black now", fields: { method: "qualitative", ...fields }, links: [{ rel: "amends", to }] });
  await expect(amend({ parts: [{ subject: `part:${r1}`, value: "black" }] })).rejects.toThrow(/only a person changes what was said/);
  await expect(amend({ words: "R1 went black" })).rejects.toThrow(/name the changed part/);
  await expect(amend({ words: "R1 went black", parts: [{ subject: `part:${r1}`, value: "black" }] }, "no-such-node")).rejects.toThrow(/no node "no-such-node"/);
  await expect(amend({ words: "R1 went black", parts: [{ subject: "part:elsewhere", value: "black" }] })).rejects.toThrow(/isn't about part:elsewhere/);
  const amended = await amend({ words: "R1 went black", parts: [{ subject: `part:${r1}`, value: "black" }] });
  expect((await human.call("state.get", {}))!.project.knowledgeNodes?.[amended.id]).toMatchObject({ words: "R1 went black", links: [{ rel: "amends", to: obs.id }] });
  // Review fix: no replacing someone's node by id, no retiring through fields.
  await expect(bot.call("knowledge.record", { kind: "note", level: "cell", about: [], text: "x", fields: { id: att.id } })).rejects.toThrow(/can't set id/);
  await expect(bot.call("knowledge.record", { kind: "note", level: "cell", about: [], text: "x", fields: { status: "retired" } })).rejects.toThrow(/can't set status/);
  human.close();
  bot.close();
});
