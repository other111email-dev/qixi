import { describe, expect, it } from "vitest";
import before from "./technologies/before-b21j.test.json" with { type: "json" };
import { clockAmpBoard } from "./route-fixtures.ts";
import { testLedBoard } from "./join-fixtures.ts";
import { opampBoard } from "./multilayer-fixtures.ts";
import { gf180RuleBreakers } from "./drc-cells.ts";
import { runDrc } from "./drc.ts";
import { resolveRules } from "./rules.ts";
import { LAYOUT_SCHEMA_VERSION, type Layout, migrateLayout, Technology } from "./model.ts";
import { GF180MCU, JLC_2LAYER, JLC_2LAYER_2OZ, JLC_4LAYER, JLC_6LAYER, SHIPPED_TECHNOLOGY_FILES, TECHNOLOGIES } from "./tech.ts";
import { applyTechProposal, parseTechLength, readTechnologyFile, readTechnologyHeader, refreshCheck, TECH_FILE_SCHEMA_VERSION, techChecked, writeTechnologyFile } from "./tech-file.ts";
import { JLC_CAPABILITIES_2026_12_01 as PAGE } from "./jlc-page-fixture.ts";

/** The technologies as tech.ts had them in code before batch 21 item J (D0410), parsed. */
const OLD = (before as unknown[]).map((t) => Technology.parse(t));
const oldOf = (id: string) => OLD.find((t) => t.id === id)!;
/** The code's technologies with what was decided since: JLC's multilayer plated slot 0.5 → 0.35 mm (Ben, 2026-12-01: "use 0.35, jlc's page is the source"). */
const MULTI_SLOT = new Set(["jlc-4layer-1.6mm", "jlc-6layer-1.6mm"]);
const decidedOf = (id: string) => {
  const t = oldOf(id);
  return MULTI_SLOT.has(id) ? { ...t, rules: t.rules.map((r) => (r.id === "plated-slot" ? { ...r, min: 350_000, source: TECHNOLOGIES.find((x) => x.id === id)!.rules.find((x) => x.id === "plated-slot")!.source } : r)) } : t;
};
/** Rows added in batch 22 item D (D0414–D0416): the old code objects don't have them, and the DRC comparison with the old objects leaves them out. */
const ADDED = new Set(["npth-slot-width", "pth-to-track", "same-net-spacing", "castellated-drill", "castellated-hole-to-hole", "inner-via-hole-to-copper", "inner-pth-hole-to-copper"]);
const withoutAdded = <T extends { rules: { id: string }[] }>(t: T): T => ({ ...t, rules: t.rules.filter((r) => !ADDED.has(r.id)) });
/** GF180 rule ids recalled in batch 21 → the PDK deck's own ids (batch 22 item G, D0423). */
const GF180_DECK_IDS: Record<string, string> = { "COMP.1": "DF.1a_3.3V", "COMP.2": "DF.3a_3.3V", "PL.1": "PL.1_3.3V", "PL.3": "PL.3a_3.3V", "CO.2": "CO.2a" };
const deckIds = (t: Technology): Technology => ({ ...t, rules: t.rules.map((r) => ({ ...r, id: GF180_DECK_IDS[r.id] ?? r.id })) });
const by = { by: "test", origin: "ai" as const, at: "2026-12-01T00:00:00Z", newId: (() => { let n = 0; return () => `p${++n}`; })() };

describe("technology files (D0410)", () => {
  it("the shipped files load to exactly the technologies that were code, citations aside", () => {
    expect(TECHNOLOGIES.filter((t) => t.id !== JLC_2LAYER_2OZ.id).map((t) => t.id)).toEqual(OLD.map((t) => t.id));
    for (const t0 of TECHNOLOGIES.filter((x) => x.id !== JLC_2LAYER_2OZ.id)) {
      const t = withoutAdded(t0);
      const { sources, ...rest } = t;
      expect(sources?.length).toBeGreaterThan(0);
      // GF180's description now says its rules were checked against the installed PDK (2026-12-01); the DRC doesn't use it.
      const old = t.id === GF180MCU.id ? { ...deckIds(oldOf(t.id)), source: t.source } : decidedOf(t.id);
      // GF180's six recalled rules now carry the deck's ids and a source line naming the deck rule; values, layers and checks are unchanged.
      const had = t.id === GF180MCU.id ? { ...rest, rules: rest.rules.map((r) => ({ ...r, source: old.rules.find((o) => o.id === r.id)!.source })) } : rest;
      expect({ ...had, rules: had.rules.map(({ cite, ...r }) => (expect(cite).toBeDefined(), r)) }).toEqual(old);
    }
    expect(GF180MCU.source).toMatch(/checked 2026-12-01 against the installed KLayout DRC deck/);
  });

  it("GF180's rule ids are the PDK deck's (D0423)", () => {
    for (const r of GF180MCU.rules) expect(r.id, r.id).toBe(r.cite!.deckRule);
  });

  it("gives identical DRC results to the technologies in code, on boards and the GF180 cell", () => {
    const boards: [string, Layout][] = [["clock amp", clockAmpBoard()], ["LED", testLedBoard()], ["op-amp 2L", opampBoard(JLC_2LAYER)], ["op-amp 4L", opampBoard(JLC_4LAYER)], ["op-amp 6L", opampBoard(JLC_6LAYER)], ["GF180 breakers", gf180RuleBreakers()]];
    let total = 0;
    for (const [name, db0] of boards) {
      let db = db0;
      const was = { ...db, technology: db.technology.id === GF180MCU.id ? deckIds(decidedOf(db.technology.id)) : decidedOf(db.technology.id) };
      db = { ...db, technology: withoutAdded(db.technology) };
      const strip = (r: ReturnType<typeof runDrc>) => r.findings.map((f) => JSON.stringify(f)).sort();
      const now = runDrc(db, resolveRules(db));
      expect(strip(now), name).toEqual(strip(runDrc(was, resolveRules(was))));
      // Thin tracks too, so the copper rules fire.
      total += now.findings.length;
    }
    expect(total).toBeGreaterThan(5);
    expect(GF180MCU.kind).toBe("ic");
  });

  it("writes and reads back the same technology, lengths with units", () => {
    for (const t of TECHNOLOGIES) {
      const text = writeTechnologyFile({ technology: t, proposals: [] });
      expect(readTechnologyFile(text).technology).toEqual(t);
    }
    expect(writeTechnologyFile({ technology: JLC_2LAYER, proposals: [] })).toContain('"min": "0.1 mm"');
    expect(writeTechnologyFile({ technology: GF180MCU, proposals: [] })).toContain('"min": "0.23 um"');
    expect(parseTechLength("4 mil")).toBe(101_600);
    expect(parseTechLength(" 0.22um")).toBe(220);
    expect(() => parseTechLength("0.1 inch")).toThrow(/isn't a length/);
  });

  it("reads a bare Technology (a layout's copy) as version 0, and refuses newer versions and bad citations", () => {
    expect(readTechnologyFile(JSON.stringify(oldOf("jlc-2layer-1.6mm"))).technology).toEqual(oldOf("jlc-2layer-1.6mm"));
    const raw = JSON.parse(writeTechnologyFile({ technology: JLC_2LAYER, proposals: [] }));
    expect(() => readTechnologyFile({ ...raw, schemaVersion: 4 })).toThrow(/version 4 is not one this Zhinü reads/);
    // v2 (D0449) reads as v3 (Q0010: the folder; nothing inside changed); a kind the layout doesn't read is refused here, listed by its header.
    expect(readTechnologyFile({ ...raw, format: "zhinu-technology", schemaVersion: 2 }).technology.id).toBe(raw.id);
    expect(() => readTechnologyFile({ ...raw, format: "zhinu-technology", schemaVersion: 3, kind: "sheet-metal" })).toThrow(/sheet-metal technology isn't one Zhinü's layout reads/);
    expect(readTechnologyHeader({ format: "zhinu-technology", schemaVersion: 3, id: "x", name: "X", kind: "sheet-metal" })).toMatchObject({ id: "x", kind: "sheet-metal", layout: false });
    expect(() => readTechnologyFile({ ...raw, rules: [{ ...raw.rules[0], cite: { source: "nowhere" } }] })).toThrow(/cites source "nowhere"/);
    expect(() => readTechnologyFile({ ...raw, rules: [raw.rules[0], raw.rules[0]] })).toThrow(/two rules with id/);
  });

  it("v2 (D0449): a v1 file reads unchanged; the shipped files carry their own versions (GF180 is 2 since its source note was reworded); a copy's shipped origin is written and read back", () => {
    const v1 = { ...JSON.parse(writeTechnologyFile({ technology: JLC_2LAYER, proposals: [] })), schemaVersion: 1 };
    const r = readTechnologyFile(v1);
    expect(r.technology).toEqual(JLC_2LAYER);
    expect(r.version).toBeUndefined();
    expect(SHIPPED_TECHNOLOGY_FILES.map((f) => [f.technology.id, f.version])).toEqual(TECHNOLOGIES.map((t) => [t.id, t.id === "gf180mcu" ? 2 : 1]));
    const shipped = { id: "jlc-2layer-1.6mm", version: 1, sha256: "a".repeat(64), copied: "2026-12-02T00:00:00Z" };
    const text = writeTechnologyFile({ ...SHIPPED_TECHNOLOGY_FILES[0]!, shipped });
    expect(JSON.parse(text)).toMatchObject({ schemaVersion: TECH_FILE_SCHEMA_VERSION, version: 1, shipped });
    expect(readTechnologyFile(text)).toMatchObject({ version: 1, shipped });
    expect(() => readTechnologyFile({ ...JSON.parse(text), shipped: { ...shipped, sha256: "short" } })).toThrow(/shipped/);
  });

  it("a v4 layout reads as v5 with its technology copy unchanged", () => {
    const db = { ...clockAmpBoard(), layoutSchemaVersion: 4, technology: oldOf("jlc-2layer-1.6mm") };
    const m = migrateLayout(JSON.parse(JSON.stringify(db)));
    expect(m.layoutSchemaVersion).toBe(LAYOUT_SCHEMA_VERSION);
    expect(m.technology).toEqual(oldOf("jlc-2layer-1.6mm"));
  });
});

describe("refresh check (D0412)", () => {
  it("proposes nothing for JLC 2-layer when the page says what the file says", () => {
    const r = refreshCheck(JLC_2LAYER, "jlc-capabilities", PAGE, by);
    expect(r.findings.map((f) => `${f.rule}:${f.status}`)).toEqual(JLC_2LAYER.rules.map((x) => `${x.id}:same`));
    expect(r.proposals).toEqual([]);
  });

  it("proposes the value back when a copy's value was edited, with the page's line quoted", () => {
    const copy = { ...JLC_2LAYER, rules: JLC_2LAYER.rules.map((x) => (x.id === "track-width" ? { ...x, min: 120_000 } : x)) };
    const r = refreshCheck(copy, "jlc-capabilities", PAGE, by);
    expect(r.proposals).toHaveLength(1);
    expect(r.proposals[0]).toMatchObject({ op: "set", rule: "track-width", min: 100_000, quote: "1- and 2-layer: 0.10 / 0.10 mm (4 / 4 mil)", status: "open", origin: "ai" });
    expect(applyTechProposal(copy, r.proposals[0]!, "2026-12-01").rules.find((x) => x.id === "track-width")!.min).toBe(100_000);
  });

  it("proposes a change when the page changes, and says when a line is gone", () => {
    const page = PAGE.replace("Pad Hole-to-Hole Spacing 0.45mm", "Pad Hole-to-Hole Spacing 0.5mm").replace("Pad To Silkscreen 0.15mm", "");
    const r = refreshCheck(JLC_2LAYER, "jlc-capabilities", page, by);
    expect(r.proposals.map((p) => [p.rule, p.min])).toEqual([["pad-hole-to-hole", 500_000]]);
    expect(r.findings.find((f) => f.rule === "pad-to-silk")!.status).toBe("missing");
  });

  it("JLC's multilayer plated slot is 0.35 mm as the page says (Ben decided 2026-12-01), so the refresh check proposes nothing; the code's 0.5 mm would be proposed", () => {
    for (const t of [JLC_4LAYER, JLC_6LAYER]) {
      expect(t.rules.find((r) => r.id === "plated-slot")!.min).toBe(350_000);
      const r = refreshCheck(t, "jlc-capabilities", PAGE, by);
      expect(r.proposals).toEqual([]);
      expect(r.findings.filter((f) => f.status !== "same").map((f) => f.rule)).toEqual([]);
      const was = refreshCheck({ ...t, rules: t.rules.map((x) => (x.id === "plated-slot" ? { ...x, min: 500_000 } : x)) }, "jlc-capabilities", PAGE, by);
      expect(was.proposals.map((p) => [p.rule, p.min])).toEqual([["plated-slot", 350_000]]);
    }
  });

  it("the new rows and the 2 oz file are on the page too: every rule of every JLC file is found again and none changes (D0414–D0416)", () => {
    for (const t of [JLC_2LAYER, JLC_2LAYER_2OZ, JLC_4LAYER, JLC_6LAYER]) {
      const r = refreshCheck(t, "jlc-capabilities", PAGE, by);
      expect(r.findings.filter((f) => f.status !== "same").map((f) => `${t.id}:${f.rule}`)).toEqual([]);
      expect(r.proposals).toEqual([]);
      expect(r.findings.length).toBe(t.rules.length);
    }
    // The 2 oz file's own columns: a changed 2 oz line on the page is proposed against it, not against the 1 oz file.
    const page = PAGE.replace("2-layer: 0.16 / 0.16 mm (6.5 / 6.5 mil)", "2-layer: 0.18 / 0.18 mm (7 / 7 mil)");
    expect(refreshCheck(JLC_2LAYER_2OZ, "jlc-capabilities", page, by).proposals.map((p) => [p.rule, p.min])).toEqual([["track-width", 180_000], ["track-spacing", 180_000]]);
    expect(refreshCheck(JLC_2LAYER, "jlc-capabilities", page, by).proposals).toEqual([]);
    for (const id of ADDED) expect([JLC_2LAYER, JLC_4LAYER, JLC_6LAYER].some((t) => t.rules.some((r) => r.id === id && r.cite?.quote))).toBe(true);
  });

  it("says when JLC's rules were last checked, suggesting a refresh after 90 days", () => {
    expect(techChecked(JLC_2LAYER, "2026-12-11").line).toBe("JLC rules last checked 2026-12-01 (10 days ago).");
    const old = techChecked(JLC_2LAYER, "2027-03-15");
    expect(old.stale).toBe(true);
    expect(old.line).toMatch(/^JLC rules last checked 2026-12-01 \(104 days ago\): over 90 days, a refresh check is suggested/);
    expect(techChecked(oldOf("jlc-2layer-1.6mm"), "2026-12-01").line).toMatch(/no record of when they were last checked/);
  });
});
