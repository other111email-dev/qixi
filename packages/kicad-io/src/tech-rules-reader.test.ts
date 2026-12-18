import { describe, expect, it } from "vitest";
import { JLC_2LAYER, JLC_4LAYER, readTechnologyFile, writeTechnologyFile } from "@zhinu/board";
import { druWithTechnology, technologyKicadRules } from "./tech-rules-writer.ts";
import { technologyFromKicadRules } from "./tech-rules-reader.ts";

/** A technology's KiCad files as Zhinü's export writes them (tech-rules-writer.ts, D0408). */
function kicadFiles(t: typeof JLC_2LAYER) {
  const k = technologyKicadRules(t);
  return { dru: { name: "board.kicad_dru", text: druWithTechnology("(version 1)\n(rule \"Mine\" (constraint length (max 50mm)) (condition \"A.NetClass == 'Fast'\"))\n", k.dru) }, pro: { name: "board.kicad_pro", text: JSON.stringify({ board: { design_settings: { rules: k.setup } } }) } };
}
const pick = (t: typeof JLC_2LAYER, ids: string[]) => t.rules.filter((r) => ids.includes(r.id)).map(({ id, check, layer, min }) => ({ id, check, layer, min }));

describe(".kicad_dru → technology (D0411)", () => {
  it("round trips: the rules the .kicad_dru carries come back as they were, and writing again gives the same KiCad files", () => {
    for (const t of [JLC_2LAYER, JLC_4LAYER]) {
      const files = kicadFiles(t);
      const r = technologyFromKicadRules({ id: `${t.id}-from-kicad`, name: "From KiCad", base: t, ...files, read: "2026-12-01" });
      const carried = ["npth-drill", "pad-hole-to-hole", "pad-to-silk", "plated-slot"];
      expect(pick(r.technology, carried)).toEqual(pick(t, carried));
      // .kicad_pro minimums: what KiCad checks, max(KiCad default, the technology's).
      expect(r.technology.rules.find((x) => x.id === "min-track-width")).toMatchObject({ check: "width", layer: "*.Cu", min: t.rules.find((x) => x.id === "track-width")!.min });
      expect(r.technology.rules.find((x) => x.id === "min-via-diameter")!.min).toBe(500_000);
      // A net class's rule stays a KiCad rule.
      expect(r.notCarried).toEqual([expect.stringMatching(/rule "Mine" \(length\).*stays a KiCad rule/)]);
      // Fixed point: the technology read back writes the same .kicad_dru block and board setup.
      const again = technologyKicadRules(r.technology), first = technologyKicadRules(t);
      expect(again.setup).toEqual(first.setup);
      expect(again.dru.replaceAll(r.technology.id, t.id)).toBe(first.dru);
      // Each record cites its KiCad text, and the whole thing is a valid technology file.
      expect(r.technology.rules.find((x) => x.id === "pad-to-silk")!.cite).toMatchObject({ source: "kicad-dru", quote: expect.stringContaining("silk_clearance") });
      expect(readTechnologyFile(writeTechnologyFile({ technology: r.technology, proposals: [] })).technology).toEqual(r.technology);
    }
  });

  it("reads a community rule file: units, comments, vias, what it can't carry listed", () => {
    const dru = `(version 1)
# A fab's published rules
(rule "Track width" (constraint track_width (min 5mil)))
(rule "Clearance" (constraint clearance (min 0.127mm)))
(rule "Via hole" (condition "A.Type == 'Via'") (constraint hole_size (min 0.3mm)))
(rule "NPTH" (condition "A.Type == 'Pad' && !A.isPlated()") (constraint hole_size (min 0.5mm)))
(rule "Board edge" (constraint edge_clearance (min 0.3mm)))
(rule "Power" (condition "A.NetClass == 'Power'") (constraint clearance (min 0.3mm)))
(rule "Pair" (constraint diff_pair_gap (min 0.1mm) (max 0.2mm)))
`;
    const r = technologyFromKicadRules({ id: "fab-x", name: "Fab X", base: JLC_2LAYER, dru: { name: "fabx.kicad_dru", text: dru }, url: "https://example.com/fabx.kicad_dru", read: "2026-12-01" });
    expect(r.technology.rules.map(({ id, check, layer, min }) => ({ id, check, layer, min }))).toEqual([
      { id: "track-width", check: "width", layer: "*.Cu", min: 127_000 },
      { id: "clearance", check: "spacing", layer: "*.Cu", min: 127_000 },
      { id: "via-hole", check: "drill", layer: undefined, min: 300_000 },
      { id: "npth", check: "drill", layer: "npth", min: 500_000 },
      { id: "board-edge", check: "edge", layer: "*.Cu", min: 300_000 },
    ]);
    expect(r.notCarried).toHaveLength(2);
    expect(r.technology.layers).toEqual(JLC_2LAYER.layers);
    expect(r.technology.sources).toEqual([{ id: "kicad-dru", title: "fabx.kicad_dru", file: "fabx.kicad_dru", url: "https://example.com/fabx.kicad_dru", checked: "2026-12-01", note: "KiCad custom design rules" }]);
  });
});
