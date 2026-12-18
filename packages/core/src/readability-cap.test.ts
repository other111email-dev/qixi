/**
 * Batch 33 review of g2 (D0512): the readability check keeps at most `maxFindings` findings and counts the rest, so a
 * page of stacked labels can't make tens of thousands of them; the score still sees every one.
 */
import { describe, expect, it } from "vitest";
import { Engine, type Host } from "./engine.ts";
import type { Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { checkReadability, readabilityText } from "./readability.ts";
import { parametricCell, genericLibrary } from "./generic-library.ts";

const ben: Actor = { kind: "human", id: "Ben" };
function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-12-12T04:30:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}
const S = "root.kicad_sch";
function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: S, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { [S]: { file: S, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
}

describe("readability findings are capped (batch 33 review)", () => {
  it("labels stacked in one place: the first 10 kept, all counted, the text says how many; 500 by default", () => {
    const e = new Engine(project(), host());
    for (let i = 0; i < 20; i++) e.dispatch(ben, { type: "label.add", args: { sheet: S, kind: "local", text: `N${i}`, at: { x: 50.8, y: 50.8 } } });
    const all = checkReadability(e.state);
    const capped = checkReadability(e.state, { maxFindings: 10 });
    expect(all.total).toBe(all.findings.length);
    expect(all.total).toBeGreaterThan(10);
    expect(capped.findings).toHaveLength(10);
    expect(capped.total).toBe(all.total);
    expect(capped.score).toBe(all.score);
    for (let i = 20; i < 40; i++) e.dispatch(ben, { type: "label.add", args: { sheet: S, kind: "local", text: `N${i}`, at: { x: 50.8, y: 50.8 } } });
    const many = checkReadability(e.state);
    expect(many.findings).toHaveLength(500);
    expect(many.total).toBeGreaterThan(500);
    expect(readabilityText(capped, 5)).toMatch(new RegExp(`^Readability \\d+ / 100: ${all.total} findings[\\s\\S]*… and ${all.total - 5} more\\.$`));
  });

  it("a source's waveform named like an Object property isn't a waveform (D0511 review)", () => {
    const v = genericLibrary().cells["V"]!;
    for (const waveform of ["constructor", "toString", "__proto__"]) expect(parametricCell(v, { waveform })).toBe(v);
  });
});
