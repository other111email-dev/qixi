/**
 * Technician answers through the session (Qixi Q0039, batch 37 H4): a template answers, through the cache in
 * knowledge/derived/answers/ (hit, rebuilt after a source change, cleaned); the question log in production/; no
 * template → the chain and FMEA as context; a language translated by the model (stub) with numbers kept out of it.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, computeNetlist, connectSession, draftFromTrace, needsAiOk, type Project, resolveDraft, stagesFrom, tracePath } from "@zhinu/core";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { ChatHost } from "./chat.ts";
import { serve } from "./index.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
// The configured model (a local id the stub answers as; never called for real).
writeFileSync(join(process.env.ZHINU_CONFIG_DIR, "chat.json"), JSON.stringify({ provider: "openai-compatible", model: "stub-translator", baseUrl: "http://localhost:11434/v1" }));
process.env.ZHINU_FEATURES = "faults,answers"; // the add-ons under test (D0127)
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_NGSPICE = "/nonexistent/ngspice";

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "answers-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());
afterEach(() => vi.restoreAllMocks());

const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;
const words = {
  question: "no output at {stage}",
  intro: "No output at {stage}: walk back along {chain}.",
  step: "{n}. Measure {net} ({probeStage}): expect {expected}. If right, look in {nextStage}.",
  causes: "Most likely in {causeStage}: {causes}.{cases}",
};

it("answers from a template through the cache, logs every question, and gives an agent the chain when nothing fits", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.importNetlist", { name: "answers-divider", text: part("J1", "Conn") + part("R1", "10k") + part("R2", "10k") + part("C1", "100n") + net("+12V", "J1-1", "R1-1") + net("VREF", "R1-2", "R2-1", "C1-1") + net("GND", "J1-2", "R2-2", "C1-2") });
  const p = (await s.call("state.get", {}))!.project as Project;
  const d = draftFromTrace(p, { chain: "signal", title: "Divider", text: "+12V to R2.", steps: tracePath(computeNetlist(p).nets, "R1.1", "R2.1")!.steps });
  let k = 0;
  const stages = stagesFrom(resolveDraft(p, d.path), [{ name: "feed", from: "R1", to: "VREF" }, { name: "load", from: "R2.1", to: "R2.1" }], () => `st${++k}`);
  await s.call("dispatch", { commands: [{ type: "chain.write", args: { id: "chain-d", chain: "signal", title: d.title, text: d.text, path: d.path, side: d.side, branches: d.branches, stages } }] });
  await s.call("dispatch", { commands: [{ type: "knowledge.add", args: { target: { type: "net", name: "VREF" }, kind: "expected", text: "half of +12V", expected: { quantity: "DC voltage", unit: "V", nominal: 6, min: 5.7, max: 6.3, method: "calculated" } } }] });
  await s.call("faults.generate", { all: true });
  await s.call("dispatch", { commands: [{ type: "answer.template.write", args: { id: "answer-template:no-output", title: "No output", chain: "chain-d", ...words } }] });

  const a = await s.call("answers.ask", { question: "No output at load?" });
  expect(a.answered).toBe("template");
  expect(a.cache).toBe("new");
  expect(a.answer!.steps[0]).toMatchObject({ kind: "probe", stage: "feed", net: "VREF", probe: { net: "VREF", black: "GND", instrument: "dc_volts", expected: { unit: "V", min: 5.7, max: 6.3 } } });
  expect(a.answer!.steps[0]!.text).toBe("1. Measure VREF (feed): expect 6 V (5.7–6.3 V) (half of +12V). If right, look in load.");
  // The last step: the fault is in the first stage when VREF is wrong too, its FMEA rows from the knowledge.
  expect(a.answer!.steps.at(-1)).toMatchObject({ kind: "causes", stage: "feed" });
  expect(a.answer!.steps.at(-1)!.causes.map((c) => c.ref)).toContain("R1");

  const cell = join(WS, "projects", "answers-divider", "answers-divider");
  const cache = await s.call("answers.cache", {});
  expect(cache.files).toHaveLength(1);
  expect(cache.files[0]).toMatch(/^knowledge\/derived\/answers\/no-output\//);
  const cached = JSON.parse(readFileSync(join(cell, cache.files[0]!), "utf8"));
  expect(cached.inputs).toMatchObject({ renderer: "1" });
  expect((await s.call("answers.ask", { question: "no output at load" })).cache).toBe("hit");
  // A source changed (a new reading on VREF): rebuilt, with the new words.
  await s.call("dispatch", { commands: [{ type: "knowledge.add", args: { target: { type: "net", name: "VREF" }, kind: "expected", text: "measured on SN1", expected: { quantity: "DC voltage", unit: "V", nominal: 5.9, method: "measured" } } }] });
  const b = await s.call("answers.ask", { question: "no output at load" });
  expect(b.cache).toBe("rebuilt");
  expect(b.answer!.steps[0]!.text).toContain("5.9 V (measured on SN1)");
  // Safe to delete: cleaned, then rebuilt on the next question.
  expect((await s.call("answers.cache", { clean: true })).removed).toBe(1);
  expect(existsSync(join(cell, "knowledge", "derived", "answers"))).toBe(false);
  expect((await s.call("answers.ask", { question: "no output at load" })).cache).toBe("new");

  // No template fits: the context for an agent (the stage it names, walked back), logged as the agent's.
  const ag = await connectSession(url, agent, WebSocket as never);
  const none = await ag.call("answers.ask", { question: "R2 is hot at the load", agent: true });
  expect(none.answered).toBe("none");
  expect(none.why).toMatch(/No template's question pattern fits/);
  expect(none.context).toMatchObject({ chain: "chain-d", stageName: "load" });
  expect(none.context!.steps[0]!.net).toBe("VREF");
  const fell = await s.call("answers.ask", { question: "what colour is R1" });
  expect(fell.context).toBeUndefined();

  // The question log in production/ (kept, not a cache).
  const log = await s.call("answers.log", {});
  expect(log.total).toBe(6);
  expect(log.lines.map((l) => [l.answered, l.cache ?? "", l.by])).toEqual([["template", "new", "Ben"], ["template", "hit", "Ben"], ["template", "rebuilt", "Ben"], ["template", "new", "Ben"], ["agent", "", "test-model"], ["none", "", "Ben"]]);
  expect(readFileSync(join(cell, "production", "questions.jsonl"), "utf8").trim().split("\n")).toHaveLength(6);

  // A hand-corrected answer replaces the text, says why, and is logged as such.
  await s.call("dispatch", { commands: [{ type: "answer.override", args: { template: "answer-template:no-output", chain: "chain-d", stage: "st2", text: "Check J1 is plugged in first.", reason: "most returns were unplugged", inputs: b.answer!.key } }] });
  const o = await s.call("answers.ask", { question: "no output at load" });
  expect(o.answered).toBe("override");
  expect(o.answer!.text).toBe("Check J1 is plugged in first.");
  expect(o.answer!.override).toMatchObject({ reason: "most returns were unplugged", by: "Ben" });

  expect((await s.call("answers.templates", {})).templates).toEqual([expect.objectContaining({ id: "answer-template:no-output", chainTitle: "Divider", lang: "en", by: "Ben" })]);
}, 60_000);

it("translates on the fly with the model, the numbers filled by code; a translation with a number of its own is refused", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.importNetlist", { name: "answers-es", text: part("J1", "Conn") + part("R1", "10k") + part("R2", "10k") + net("+12V", "J1-1", "R1-1") + net("VREF", "R1-2", "R2-1") + net("GND", "J1-2", "R2-2") });
  const p = (await s.call("state.get", {}))!.project as Project;
  const d = draftFromTrace(p, { chain: "signal", title: "Divider", text: "", steps: tracePath(computeNetlist(p).nets, "R1.1", "R2.1")!.steps });
  let k = 0;
  const stages = stagesFrom(resolveDraft(p, d.path), [{ name: "feed", from: "R1", to: "VREF" }, { name: "load", from: "R2.1", to: "R2.1" }], () => `st${++k}`);
  await s.call("dispatch", { commands: [{ type: "chain.write", args: { id: "chain-e", chain: "signal", title: d.title, text: d.text, path: d.path, side: d.side, branches: d.branches, stages } }] });
  await s.call("dispatch", { commands: [{ type: "knowledge.add", args: { target: { type: "net", name: "VREF" }, kind: "expected", text: "half", expected: { quantity: "DC voltage", unit: "V", nominal: 6, method: "calculated" } } }] });
  await s.call("dispatch", { commands: [{ type: "answer.template.write", args: { id: "answer-template:no-output", title: "No output", ...words, intro: "Wait 30 s, then: no output at {stage}." } }] });

  // The AI is asked with the person's own OK first (Q0420): without it nothing goes, and the answer says so in words alone.
  const second = vi.spyOn(ChatHost.prototype, "secondLook").mockRejectedValueOnce(needsAiOk({ id: "x", name: "Example AI" }));
  const no = await s.call("answers.ask", { question: "no output at load", lang: "fr" });
  expect([no.answer!.lang, no.note]).toEqual(["en", expect.stringMatching(/Example AI/)]);
  expect(no.note).not.toMatch(/qixi-asks/);
  second.mockRestore();

  const prompts: string[] = [];
  vi.spyOn(ChatHost.prototype, "askOnce").mockImplementation(async (_cfg, prompt) => {
    prompts.push(prompt);
    return JSON.stringify({ question: "sin salida en {stage}", intro: "Espere {#0} s; luego: sin salida en {stage}.", step: "{n}. Mida {net} ({probeStage}): espere {expected}. Si está bien, busque en {nextStage}.", causes: "Probablemente en {causeStage}: {causes}.{cases}" });
  });
  const a = await s.call("answers.ask", { question: "no output at load", lang: "es" });
  expect(a.note ?? "", JSON.stringify(a).slice(0, 400)).not.toMatch(/answered in en/);
  expect(prompts).toHaveLength(1);
  // Numbers never reach the model: the template's 30 went as {#0}.
  expect(prompts[0]).not.toMatch(/30/);
  expect(a.answer!.lang).toBe("es");
  expect(a.answer!.words).toMatchObject({ from: "model", reviewed: false });
  expect(a.answer!.text.split("\n")[0]).toBe("Espere 30 s; luego: sin salida en load.");
  expect(a.answer!.steps[0]!.text).toBe("1. Mida VREF (feed): espere 6 V (half). Si está bien, busque en load.");
  expect(a.note).toMatch(/not reviewed by a person/);
  // Cached: not asked again.
  await s.call("answers.ask", { question: "no output at load", lang: "es" });
  expect(prompts).toHaveLength(1);

  vi.spyOn(ChatHost.prototype, "askOnce").mockImplementation(async () => JSON.stringify({ question: "kein Ausgang bei {stage}", intro: "Warten Sie 45 s.", step: "{n} {net} {probeStage} {expected} {nextStage}", causes: "{causeStage} {causes} {cases}" }));
  const de = await s.call("answers.ask", { question: "no output at load", lang: "de" });
  expect(de.answer!.lang).toBe("en");
  expect(de.note).toMatch(/refused .*number of its own|refused .*slots changed/);
}, 60_000);
