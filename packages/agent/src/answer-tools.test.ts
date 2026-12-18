import { type AnswerStep, Engine } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { chainsProject } from "../../core/src/chains.fixture.ts";
import { runTool, type ToolContext } from "./tools.ts";

const steps: AnswerStep[] = [
  { n: 1, kind: "probe", stage: "middle", next: "output", net: "/B", expected: [], probe: { net: "/B", black: "GND", instrument: "dc_volts", conditions: [] }, causes: [], text: "1. Measure B." },
  { n: 2, kind: "probe", stage: "input", next: "middle", net: "/A", expected: [{ text: "half", reading: "2.5 V", fact: "f1" }], probe: { net: "/A", black: "GND", instrument: "dc_volts", expected: { unit: "V", value: 2.5 }, conditions: ["IN = 5 V"] }, causes: [{ id: "fmea:R2.open", row: "R2.open", ref: "R2", mode: "open", cause: "", severity: 6, verification: "unverified", cases: [] }], text: "2. Measure A." },
  { n: 3, kind: "causes", stage: "input", expected: [], causes: [], text: "Causes in input." },
];

function session(withTemplate: boolean) {
  const e = new Engine(chainsProject(), { now: () => "2026-12-15T01:00:00Z", newId: () => `id-${Math.random()}` });
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const ctx: ToolContext = {
    call: (async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === "answers.ask") {
        return withTemplate
          ? { answered: "template", cache: "new", answer: { template: "answer-template:no-output", templateTitle: "No output", chainTitle: "Main", stageName: "output", lang: "en", words: { from: "template", reviewed: true }, text: "No output at output.\n1. Measure B.\n2. Measure A.\nCauses in input.", steps } }
          : { answered: "none", why: "No template's question pattern fits these words", context: { chain: "c", chainTitle: "Main", stage: "s3", stageName: "output", steps } };
      }
      if (method === "dispatch") return { created: [] };
      throw new Error(`not in this test: ${method}`);
    }) as ToolContext["call"],
    project: async () => e.state,
  };
  return { calls, ctx };
}

describe("technician answer tools (Q0039, H4)", () => {
  it("gives a template's answer as it is and shows one step's probes", async () => {
    const { calls, ctx } = session(true);
    const r = await runTool("technician_answer", { question: "no output at output", show: 2 }, ctx);
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toMatch(/^From template "No output"/);
    expect(r.text).toContain("R2.open (S6), unverified");
    expect(calls[0]).toMatchObject({ method: "answers.ask", params: { question: "no output at output", agent: true } });
    const show = calls.find((c) => c.method === "dispatch")!.params.commands as { type: string; args: Record<string, unknown> }[];
    expect(show).toEqual([{ type: "probe.show", args: { red: { anchor: { type: "net", name: "/A" } }, black: { anchor: { type: "net", name: "GND" } }, instrument: "dc_volts", expected: { unit: "V", value: 2.5 }, conditions: ["IN = 5 V"], note: "2. input", replace: true } }]);
  });

  it("without a template, gives the chain as context and says the answer is the agent's; show all puts every probe up", async () => {
    const { calls, ctx } = session(false);
    const r = await runTool("technician_answer", { question: "R3 is hot", show: "all" }, ctx);
    expect(r.text).toMatch(/No template answers this .* say the answer is yours/);
    const show = calls.find((c) => c.method === "dispatch")!.params.commands as { args: { replace: boolean } }[];
    expect(show.map((c) => c.args.replace)).toEqual([true, false]);
  });
});
