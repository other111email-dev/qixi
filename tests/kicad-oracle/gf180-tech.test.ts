/**
 * GF180MCU's technology file against the installed open PDK (D0410, D0248 §4 corrected): every rule's value equals
 * the KLayout deck rule its cite names (the deck's "# Rule <id>: … is <v>µm" line and its check), and every layer's
 * GDS number equals gf180mcu.drc's polygons(…) table. Needs the PDK at ~/.cache/zhinu/pdks/gf180mcu_fd_pr (or
 * ZHINU_GF180_PDK); skips otherwise.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GF180MCU } from "@zhinu/board";

const PDK = process.env.ZHINU_GF180_PDK ?? join(homedir(), ".cache/zhinu/pdks/gf180mcu_fd_pr");
const DRC = join(PDK, "rules/klayout/drc");
const has = existsSync(join(DRC, "gf180mcu.drc"));

describe.skipIf(!has)("GF180MCU technology file vs the installed PDK deck", () => {
  it("each rule's value is the deck's (by the cited deck rule; the rule id is the deck rule id)", () => {
    const diffs: string[] = [];
    for (const r of GF180MCU.rules) {
      const c = r.cite!;
      expect(c.source).toBe("gf180-deck");
      expect(r.id).toBe(c.deckRule);
      const text = readFileSync(join(DRC, "rule_decks", c.file!), "utf8");
      const at = text.indexOf(`# Rule ${c.deckRule}:`);
      if (at < 0) {
        diffs.push(`${r.id}: no rule ${c.deckRule} in ${c.file}`);
        continue;
      }
      // The rule's block: its comment line and the check (e.g. metal1.width(0.23.um, …), with_area(nil, 0.1444.um)).
      const block = text.slice(at, text.indexOf("# Rule", at + 8) > 0 ? text.indexOf("# Rule", at + 8) : undefined);
      const nums = [...block.matchAll(/\b(\d+(?:\.\d+)?)\.um\b/g)].map((m) => Number(m[1]));
      const want = r.check === "area" ? (r.min ?? 0) / 1e6 : (r.min ?? 0) / 1e3;
      // A zero enclosure is a plain "inside" check in the deck (via1.not(metal1)).
      if (want === 0 ? !/\.not\(/.test(block) : !nums.some((n) => Math.abs(n - want) < 1e-9)) diffs.push(`${r.id} (${c.deckRule}): file ${want} µm${r.check === "area" ? "²" : ""}, deck has ${nums.join(", ") || "no value"}`);
    }
    expect(diffs).toEqual([]);
  });

  it("each layer's GDS number is gf180mcu.drc's", () => {
    const deck = readFileSync(join(DRC, "gf180mcu.drc"), "utf8");
    const table = new Map([...deck.matchAll(/^(\w+)\s*=\s*polygons\(\s*(\d+)\s*,\s*(\d+)\s*\)/gm)].map((m) => [m[1]!.toLowerCase(), { layer: +m[2]!, datatype: +m[3]! }]));
    const name = (id: string) => ({ comp: "comp", poly2: "poly2", contact: "contact", metaltop: "metaltop", pad: "pad", pr_bndry: "pr_bndry" })[id.toLowerCase()] ?? id.toLowerCase();
    const diffs = GF180MCU.layers.filter((l) => l.gds).map((l) => [l.id, l.gds, table.get(name(l.id))] as const).filter(([, a, b]) => !b || a!.layer !== b.layer || a!.datatype !== b.datatype).map(([id, a, b]) => `${id}: file ${a!.layer}/${a!.datatype}, deck ${b ? `${b.layer}/${b.datatype}` : "none"}`);
    expect(diffs).toEqual([]);
  });
});
