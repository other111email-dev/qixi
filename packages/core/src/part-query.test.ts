/** Loose words for part searches (batch 7 item E, D0219): kind words select, value words compare, the rest rank. */
import { describe, expect, it } from "vitest";
import { type PartCandidate, partQueryScore, partQueryWords } from "./part-query.ts";

// Shaped like KiCad 9's symbols (made-up text, not KiCad's files).
const R: PartCandidate = { kind: "resistor", name: "Device:R", text: "Resistor R res resistor" };
const RPACK: PartCandidate = { kind: "resistor-array", name: "Device:R_Pack04", text: "4 resistor network, 330 or any value" };
const C: PartCandidate = { kind: "capacitor", name: "Device:C", text: "Unpolarized capacitor cap capacitor" };
const MUN: PartCandidate = { kind: "transistor", name: "Transistor_BJT:MUN5330DW1", text: "Complementary Bias Resistor Transistors, R1 = 1kohms, SOT-363" };
const ALL = { R, RPACK, C, MUN };
const best = (query: string) => {
  const q = partQueryWords(query);
  return Object.entries(ALL).map(([k, c]) => [k, partQueryScore(q, c)] as const).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).map(([k]) => k);
};

describe("part query words", () => {
  it("reads kind, value, package and other words", () => {
    expect(partQueryWords("10k resistor")).toMatchObject({ kinds: ["resistor"], values: ["10k"], packages: [], words: [] });
    expect(partQueryWords("100n 0603 cap")).toMatchObject({ kinds: ["capacitor"], values: ["100n"], packages: ["0603"], words: [] });
    expect(partQueryWords("R 330")).toMatchObject({ kinds: ["resistor"], values: ["330"], words: [] });
    expect(partQueryWords("LM358 SOIC-8 dual")).toMatchObject({ kinds: [], values: [], packages: ["soic-8"], words: ["lm358", "dual"] });
    // Part numbers aren't values.
    expect(partQueryWords("2N3904 1N4148 74HC595").values).toEqual([]);
  });

  it('"10k resistor" finds the resistor symbol (every word used to have to match: none did)', () => {
    expect(best("10k resistor")).toEqual(["R"]);
  });

  it('"100n 0603 cap" finds the capacitor, nothing else', () => {
    expect(best("100n 0603 cap")).toEqual(["C"]);
  });

  it('"R 330" finds the resistor and never the transistor array whose name has 330 (D0209)', () => {
    expect(best("R 330")).toEqual(["R"]);
    // Without a kind word, "330" still matches text, as before (D0209's part filter hides it for R1).
    expect(best("330")).toEqual(expect.arrayContaining(["MUN", "RPACK"]));
    expect(best("330")).not.toContain("R");
  });

  it("other words rank instead of all being required; a word nothing has finds nothing", () => {
    expect(best("bias transistors nonsense")).toEqual(["MUN"]);
    expect(best("nonsense")).toEqual([]);
    expect(best("0603")).toEqual([]);
  });

  it("a known value that differs leaves a result out; equal values match whatever the spelling", () => {
    const q = partQueryWords("100n cap");
    expect(partQueryScore(q, { kind: "capacitor", name: "C1", text: "", values: ["100nF"] })).toBeGreaterThan(0);
    expect(partQueryScore(q, { kind: "capacitor", name: "C1", text: "", values: ["0.1u"] })).toBeGreaterThan(0);
    expect(partQueryScore(q, { kind: "capacitor", name: "C2", text: "", values: ["10u"] })).toBe(0);
    expect(partQueryScore(partQueryWords("10k"), { name: "RC0603FR-0710KL", text: "RES 10K OHM 1% 0603", values: ["10 kOhms"] })).toBeGreaterThan(0);
  });
});
