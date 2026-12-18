/**
 * Batch 35 k7 (D0512's thresholds retuned on real schematics): `read_labels_only` looks at small parts only.
 * An IC's pins out to named labels is how people draw an MCU, FPGA or connector page (the KiCad demos video and
 * vme-wren scored 0 before); resistors joined to each other only by labels is the switching demo's look.
 * Through the command API.
 */
import { describe, expect, it } from "vitest";
import { Engine, type Host } from "./engine.ts";
import type { LibSymbol, Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { checkReadability } from "./readability.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const S = "root.kicad_sch";
function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-12-12T23:30:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}
function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: S, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { [S]: { file: S, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 420, y: 297 } } },
  } as unknown as Project;
}
const pin = (number: string, x: number, y: number, angle: number) => ({ number, name: "~", type: "passive", at: { x, y }, angle, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }) as LibSymbol["pins"][number];
/** A part with pins on the left (pointing right, ends at x = -7.62) and the right (ends at x = 7.62), 2.54 mm apart. */
function block(libId: string, n: number): LibSymbol {
  const pins = Array.from({ length: n }, (_, i) => (i < n / 2 ? pin(String(i + 1), -7.62, 2.54 * i, 0) : pin(String(i + 1), 7.62, 2.54 * (i - n / 2), 180)));
  return { libId, fields: { Reference: "U", Value: libId }, power: "none", unitCount: 1, pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false, pins, graphics: [{ kind: "rect", a: { x: -5.08, y: -2.54 }, b: { x: 5.08, y: 2.54 * (n / 2) }, unit: 0, bodyStyle: 0, width: 0.254, fill: "background" }] } as unknown as LibSymbol;
}

/** Two parts on one page, every pin of the first joined to the same pin of the second only by a pair of local labels on short stubs. */
function labelledPair(lib: LibSymbol, refs: [string, string]): Project {
  const e = new Engine(project(), host());
  const at = [{ x: 60, y: 60 }, { x: 260, y: 60 }];
  refs.forEach((reference, k) => e.dispatch(ben, { type: "symbol.place", args: { sheet: S, libSymbol: lib, at: at[k]!, rotation: 0, reference } }));
  for (const a of at) {
    for (const p of lib.pins) {
      const end = { x: a.x + p.at.x, y: a.y + p.at.y };
      const out = { x: end.x + (p.at.x < 0 ? -5.08 : 5.08), y: end.y };
      e.dispatch(ben, [
        { type: "wire.add", args: { sheet: S, a: end, b: out } },
        { type: "label.add", args: { sheet: S, kind: "local", text: `N${p.number}`, at: out } },
      ]);
    }
  }
  return e.state;
}

describe("read_labels_only counts small parts only (batch 35 k7)", () => {
  it("an IC's pins out to labels (to another IC on the page) is a normal page", () => {
    const r = checkReadability(labelledPair(block("Test:MCU", 16), ["U1", "U2"]));
    expect(r.findings.filter((f) => f.rule === "read_labels_only")).toEqual([]);
  });

  it("small parts joined to each other only by labels still read as labels only", () => {
    const r = checkReadability(withMore());
    const f = r.findings.filter((x) => x.rule === "read_labels_only");
    expect(f).toHaveLength(1);
    expect(f[0]!.message).toMatch(/small parts/);
    expect(r.score).toBeLessThan(80);
  });
});

/** Four resistors in a row, each joined to the next only by labels: the switching demo's look. */
function withMore(): Project {
  const e = new Engine(project(), host());
  const R = block("Test:R", 2);
  for (let i = 0; i < 4; i++) {
    const a = { x: 60 + 50 * i, y: 100 };
    e.dispatch(ben, { type: "symbol.place", args: { sheet: S, libSymbol: R, at: a, rotation: 0, reference: `R${i + 1}` } });
    for (const p of R.pins) {
      const end = { x: a.x + p.at.x, y: a.y + p.at.y };
      const out = { x: end.x + (p.at.x < 0 ? -5.08 : 5.08), y: end.y };
      // R(i).2 and R(i+1).1 share a net name; the chain's two ends share one too, so every pin has a partner on the page.
      const net = p.number === "2" ? `n${i}` : `n${(i + 3) % 4}`;
      e.dispatch(ben, [
        { type: "wire.add", args: { sheet: S, a: end, b: out } },
        { type: "label.add", args: { sheet: S, kind: "local", text: net, at: out } },
      ]);
    }
  }
  return e.state;
}
