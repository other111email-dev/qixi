/**
 * Agents name nets (batch 30 e8, D0502), on a real session: the "draw an RC low-pass" eval passes only when no net
 * joining parts is left with KiCad's automatic name, and check_cell lists such nets as info (not an error).
 */
import { describe, expect, it } from "vitest";
import type { Actor } from "@zhinu/core";

const actor: Actor = { kind: "agent", id: "eval-recorded", model: "recorded reply", provider: "fixtures (not an AI)", onBehalfOf: "eval" };

describe("the naming eval (D0502)", () => {
  it("an RC low-pass with vin and vout named passes; one with vout left unnamed fails, and check_cell lists it", async () => {
    const { readCases, recordedModel, readRecorded, runEvals } = await import("./agent-eval.ts");
    const cases = readCases().filter((c) => c.id === "rc-lowpass-names");
    expect(cases).toHaveLength(1);
    const good = await runEvals({ cases, model: recordedModel(), actor });
    expect(good[0]).toMatchObject({ pass: true, misses: [] });
    let events: { type: string; name?: string; text?: string }[] = [];
    const bad = await runEvals({ cases, model: recordedModel({ "rc-lowpass-names": readRecorded("rc-lowpass-unnamed") }), actor, onEvents: (_c, e) => (events = e as never) });
    expect(bad[0]!.pass).toBe(false);
    expect(bad[0]!.misses.join("; ")).toMatch(/1 net left unnamed: unnamed net \((R1|C1) pin [12]\)/);
    const check = events.find((e) => e.type === "tool_result" && /Info:/.test(e.text ?? ""));
    expect(check?.text).toMatch(/Info: 1 unnamed net joins parts \(not an error; .*add_label names one\):\n- unnamed net \((R1|C1) pin [12]\): (R1\.2 C1\.1|C1\.1 R1\.2)/);
  }, 120_000);
});
