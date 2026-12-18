import { describe, expect, it } from "vitest";
import { answerTemplates, groundNet, maskForTranslation, matchQuestion, renderAnswer, unmaskTranslation, type AnswerText, type RenderInputs } from "./answers.ts";
import { chainsProject } from "./chains.fixture.ts";
import { draftFromTrace, resolveChains, resolveDraft, stagesFrom } from "./chains.ts";
import { computeNetlist } from "./connectivity.ts";
import { CommandError, Engine } from "./engine.ts";
import { FaultLibrary, FaultRow } from "./faults.ts";
import { fmeaAtStage, fmeaRowsToWrite } from "./fmea.ts";
import { readKnowledge, writeKnowledge } from "./knowledge-jsonl.ts";
import type { Actor } from "./provenance.ts";
import { tracePath } from "./trace.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud) via Claude Code", onBehalfOf: "Ben" };
let n = 0;
const host = () => ({ now: () => "2026-12-15T00:00:00Z", newId: () => `id-${++n}` });

const row = (ref: string, mode: string, occ: number) => FaultRow.parse({
  id: `${ref}.${mode}`, fault: { kind: mode === "short" ? "short" : "open", refs: [ref] }, mode: `resistor.${mode}`, origin: "part", partClass: "resistor",
  effects: { local: `${ref} ${mode}`, board: "no output" }, severity: 6, occurrence: { bringup: occ }, detection: { by: ["rail.OUT"], score: 4 },
  method: "simulated", basis: "b1", by: "zhinu generator", circuit: { file: "sims/faults/n1.cir", section: `${ref}_${mode}`, line: 3 },
});
const lib = FaultLibrary.parse({ faultsSchemaVersion: 3, design: "t", designHash: "h", rows: [row("R1", "open", 0.3), row("R2", "open", 0.3), row("R3", "open", 0.1), row("R3", "short", 0.4)], generatedAt: "2026-12-15T00:00:00Z" });

/** IN -R1- A -R2- B -R3- OUT, stages input / middle / output; readings on /A and /B; FMEA rows synced. */
function cell(): Engine {
  const e = new Engine({ ...chainsProject(), knowledgeNodes: {} as never }, host());
  const p = e.state;
  const t = tracePath(computeNetlist(p).nets, "R1.1", "R3.2")!;
  const d = draftFromTrace(p, { chain: "signal", title: "Main signal", text: "IN to OUT.", steps: t.steps });
  let k = 0;
  const stages = stagesFrom(resolveDraft(p, d.path), [{ name: "input", from: "R1", to: "/A" }, { name: "middle", from: "R2", to: "/B" }, { name: "output", from: "R3", to: "R3.2" }], () => `s${++k}`);
  e.dispatch(agent, { type: "chain.write", args: { id: "chain-1", chain: d.chain, title: d.title, text: d.text, path: d.path, side: d.side, branches: d.branches, stages } });
  e.dispatch(agent, { type: "knowledge.add", args: { target: { type: "net", name: "/A" }, kind: "expected", text: "half of IN, simulated", expected: { quantity: "DC voltage", unit: "V", nominal: 2.5, min: 2.4, max: 2.6, condition: "IN = 5 V", method: "calculated" } } });
  e.dispatch(agent, { type: "knowledge.add", args: { target: { type: "net", name: "/B" }, kind: "expected", text: "a quarter of IN", expected: { quantity: "DC voltage", unit: "V", method: "calculated" } } });
  e.dispatch(ben, { type: "fmea.sync", args: { rows: fmeaRowsToWrite(e.state, lib, { all: true }), present: lib.rows.map((r) => r.id) } });
  return e;
}

const words: AnswerText = {
  question: "no output at {stage}",
  intro: "No output at {stage} on {chain}: walk back.",
  step: "{n}. Measure {net} ({probeStage}): expect {expected} ({conditions}). Right there: the fault is in {nextStage}.",
  causes: "Causes in {causeStage}: {causes}.{cases}",
  outro: "Then check the next stage.",
};
const write = (e: Engine, who: Actor = ben, extra: Record<string, unknown> = {}) => e.dispatch(who, { type: "answer.template.write", args: { id: "answer-template:no-output", title: "No output", chain: "chain-1", ...words, ...extra } });

function inputs(e: Engine, extra: Partial<RenderInputs> = {}): RenderInputs {
  const c = resolveChains(e.state)[0]!;
  return { fmea: (id) => fmeaAtStage(e.state, c, id, lib), ground: groundNet(computeNetlist(e.state)), ...extra };
}

describe("technician answer templates (Q0039, H4)", () => {
  it("writes a template as knowledge, checks its slots, and keeps a person's from an agent", () => {
    const e = cell();
    write(e);
    const [t] = answerTemplates(e.state);
    expect(t).toMatchObject({ id: "answer-template:no-output", kind: "answer-template", chain: "chain-1", lang: "en", about: [{ subject: "chain:chain-1" }] });
    expect(e.state.provenance["answer-template:no-output"]?.createdBy).toMatchObject({ kind: "human", id: "Ben" });
    expect(() => e.dispatch(ben, { type: "answer.template.write", args: { title: "Bad", question: "dead at {place}", step: "{n}", causes: "{causes}" } })).toThrow(/unknown slot \{place\}|must name \{stage\}/);
    expect(() => write(e, agent, { intro: "changed" })).toThrow(CommandError);
    expect(() => e.dispatch(ben, { type: "answer.template.write", args: { title: "x", chain: "nope", ...words } })).toThrow(/No chain nope/);
  });

  it("matches a question to a template and a chain stage, and says why when nothing fits", () => {
    const e = cell();
    expect(matchQuestion(e.state, "no output at middle").why).toMatch(/no answer templates/);
    write(e);
    const m = matchQuestion(e.state, "  No   output at the OUTPUT stage? ");
    expect(m.match?.stage.name).toBe("output");
    expect(m.match?.params.stage).toBe("the output stage");
    expect(matchQuestion(e.state, "no output at the moon").why).toMatch(/no stage of its chain \(input, middle, output\)/);
    expect(matchQuestion(e.state, "smoke from R3").why).toMatch(/No template's question pattern fits/);
  });

  it("renders by walking the chain back: readings from the knowledge, FMEA rows most likely first; the same inputs give the same text", () => {
    const e = cell();
    write(e);
    const m = matchQuestion(e.state, "no output at output").match!;
    const a = renderAnswer(e.state, m, inputs(e));
    expect(a.steps.map((s) => [s.kind, s.stage, s.net, s.next])).toEqual([["probe", "middle", "/B", "output"], ["probe", "input", "/A", "middle"], ["causes", "input", undefined, undefined]]);
    // Numbers only as recorded: /A's simulated reading; /B has none, so none is shown and the probe has no expected value.
    expect(a.steps[1]!.text).toBe("2. Measure A (input): expect 2.5 V (2.4–2.6 V) (half of IN, simulated) (IN = 5 V). Right there: the fault is in middle.");
    expect(a.steps[1]!.probe).toEqual({ net: "/A", black: "GND", instrument: "dc_volts", expected: { unit: "V", min: 2.4, max: 2.6 }, conditions: ["IN = 5 V"] });
    expect(a.steps[0]!.probe?.expected).toBeUndefined();
    // A probe with no source (Qixi Q0042): no number, said as Missing, with its words.
    expect(a.steps[0]!.text).toContain("expect Missing: no value from its source yet (a quarter of IN)");
    // Causes in the stage after the probe point when its reading is right: R3 short (0.4) before R3 open (0.1).
    expect(a.steps[0]!.causes.map((c) => c.row)).toEqual(["R3.short", "R3.open"]);
    expect(a.text.split("\n")[0]).toBe("No output at output on Main signal: walk back.");
    expect(a.text.split("\n").at(-1)).toBe("Then check the next stage.");
    expect(renderAnswer(e.state, m, inputs(e))).toEqual(a);
    // Past cases on units point to their rows.
    const withCase = renderAnswer(e.state, m, inputs(e, { cases: [{ unit: "SN7", id: "dx-1", row: "R1.open", repaired: true }] }));
    expect(withCase.steps.at(-1)!.text).toContain("SN7 (dx-1: R1 resistor.open, repaired)");
    expect(withCase.key).not.toBe(a.key);
  });

  it("names its inputs: a changed reading, FMEA judgement or template changes the key", () => {
    const e = cell();
    write(e);
    const key = () => renderAnswer(e.state, matchQuestion(e.state, "no output at output").match!, inputs(e)).key;
    const k0 = key();
    expect(key()).toBe(k0);
    e.dispatch(ben, { type: "fmea.write", args: { row: "R3.short", severity: 9 } });
    const k1 = key();
    expect(k1).not.toBe(k0);
    e.dispatch(ben, { type: "knowledge.add", args: { target: { type: "net", name: "/B" }, kind: "expected", text: "measured on SN1", expected: { quantity: "DC voltage", unit: "V", nominal: 1.2, method: "measured" } } });
    const k2 = key();
    expect(k2).not.toBe(k1);
    write(e, ben, { outro: "" });
    expect(key()).not.toBe(k2);
  });

  it("a hand-corrected answer replaces the text with its reason, and shows when its answer changed under it", () => {
    const e = cell();
    write(e);
    const m = matchQuestion(e.state, "no output at output").match!;
    const a = renderAnswer(e.state, m, inputs(e));
    e.dispatch(ben, { type: "answer.override", args: { template: m.template.id, chain: "chain-1", stage: m.stage.id, text: "Check J2 first: it is often loose.", reason: "J2 loose on three units", inputs: a.key } });
    const b = renderAnswer(e.state, m, inputs(e));
    expect(b.text).toBe("Check J2 first: it is often loose.");
    expect(b.override).toMatchObject({ reason: "J2 loose on three units", by: "Ben", current: true });
    expect(b.steps).toEqual(a.steps);
    e.dispatch(ben, { type: "fmea.write", args: { row: "R3.short", severity: 9 } });
    expect(renderAnswer(e.state, m, inputs(e)).override?.current).toBe(false);
    expect(() => e.dispatch(agent, { type: "answer.override", args: { template: m.template.id, chain: "chain-1", stage: m.stage.id, text: "x", reason: "y" } })).toThrow(/A person corrected/);
  });

  it("stores reviewed translations; a question in that language matches; an agent's waits for a person", () => {
    const e = cell();
    write(e);
    const es = { question: "sin salida en {stage}", intro: "Sin salida en {stage}.", step: "{n}. Mida {net} ({probeStage}): espere {expected} ({conditions}). Si está bien, la falla está en {nextStage}.", causes: "Causas en {causeStage}: {causes}.{cases}", outro: "Luego revise la siguiente etapa." };
    e.dispatch(agent, { type: "answer.template.write", args: { id: "answer-template:no-output", lang: "es", ...es } });
    expect(answerTemplates(e.state)[0]!.translations?.es).toMatchObject({ origin: "ai", reviewed: false, by: "claude-opus-5-5" });
    e.dispatch(ben, { type: "answer.template.write", args: { id: "answer-template:no-output", lang: "es", ...es } });
    expect(answerTemplates(e.state)[0]!.translations?.es).toMatchObject({ origin: "human", reviewed: true, by: "Ben" });
    expect(() => e.dispatch(agent, { type: "answer.template.write", args: { id: "answer-template:no-output", lang: "es", ...es, intro: "otro" } })).toThrow(/A person wrote the es translation/);
    expect(() => e.dispatch(ben, { type: "answer.template.write", args: { id: "answer-template:no-output", lang: "vi", ...es, step: "{n} {net}" } })).toThrow(/must keep the template's slots \(missing \{probeStage\} \{expected\}/);
    const m = matchQuestion(e.state, "Sin salida en middle");
    expect(m.match).toMatchObject({ lang: "es" });
    expect(m.match?.stage.name).toBe("middle");
    const t = answerTemplates(e.state)[0]!;
    const a = renderAnswer(e.state, m.match!, inputs(e, { words: { lang: "es", text: t.translations!.es!, from: "translation", reviewed: true, by: "Ben" } }));
    expect(a.text).toContain("Mida A (input): espere 2.5 V (2.4–2.6 V)");
    expect(a.lang).toBe("es");
  });

  it("keeps numbers out of a model's translation and fills them by code after", () => {
    const t: AnswerText = { ...words, intro: "Wait 30 s after power on; {stage} needs 2.5 V." };
    const { masked, numbers } = maskForTranslation(t);
    expect(masked.intro).toBe("Wait {#0} s after power on; {stage} needs {#1} V.");
    expect(numbers).toEqual(["30", "2.5"]);
    expect(JSON.stringify(masked)).not.toMatch(/\d(?![^{]*\})/);
    const back = unmaskTranslation(masked, { ...masked, intro: "Espere {#0} s tras encender; {stage} necesita {#1} V." }, numbers);
    expect(back.text?.intro).toBe("Espere 30 s tras encender; {stage} necesita 2.5 V.");
    expect(unmaskTranslation(masked, { ...masked, intro: "Espere 45 s; {stage} necesita {#1} V." }, numbers).problems.join()).toMatch(/slots changed|number of its own/);
    expect(unmaskTranslation(masked, { ...masked, intro: "Espere {#0} {#0} s; {stage} {#1} V, 3 veces." }, numbers).problems.join()).toMatch(/slots changed/);
  });

  it("saves templates and corrected answers in the cell's knowledge file and reads them back", () => {
    const e = cell();
    write(e);
    const m = matchQuestion(e.state, "no output at output").match!;
    e.dispatch(ben, { type: "answer.override", args: { template: m.template.id, chain: "chain-1", stage: m.stage.id, text: "Check J2.", reason: "loose" } });
    const text = writeKnowledge(e.state)!;
    expect(text).toContain('"kind":"answer-template"');
    expect(text).toContain('"kind":"answer-override"');
    const back = readKnowledge(text);
    expect(back.knowledgeNodes["answer-template:no-output"]).toEqual(e.state.knowledgeNodes!["answer-template:no-output"]);
    expect(back.knowledgeNodes["answer-override:no-output.s3.en"]).toEqual(e.state.knowledgeNodes!["answer-override:no-output.s3.en"]);
  });

  it("a new template can't take the id of something else (fixE)", () => {
    const e = cell();
    const taken = Object.keys(e.state.provenance).find((k) => !e.state.knowledgeNodes?.[k])!; // a part, a page…
    expect(taken).toBeDefined();
    const before = JSON.stringify(e.state.provenance[taken]);
    expect(() => e.dispatch(agent, { type: "answer.template.write", args: { id: taken, title: "No output", chain: "chain-1", ...words } })).toThrow(/already the id of something else/);
    expect(JSON.stringify(e.state.provenance[taken])).toBe(before);
  });
});
