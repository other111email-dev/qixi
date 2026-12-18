import { describe, expect, it } from "vitest";
import { compareRevision, contextPrompt, type DesignCandidate, matchBoardDesign, matchDesigns, mergeContext, normalizeRevision, parseScan, UnitContext } from "./unit-context.ts";

const at = "2026-11-14T10:00:00.000Z";
const scan = (raw: string) => ({ raw, at, via: "wedge" as const });

describe("parseScan", () => {
  it("a plain ID is looked up as is", () => {
    const p = parseScan("SN-000123\r");
    expect(p).toMatchObject({ id: "SN-000123", structured: false });
  });

  it("key=value pairs carry unit, step, boards and extras", () => {
    const p = parseScan("SN=U-77;PN=PSU-100;REV=C;STEP=ICT;STATION=ICT-2;board1.sn=B-1;board1.design=psu-main;board1.rev=C;board1.fw=1.4.2;ORDER=4711");
    expect(p.id).toBe("U-77");
    expect(p.structured).toBe(true);
    expect(p.patch!.unit).toEqual({ serial: "U-77", product: "PSU-100", revision: "C" });
    expect(p.patch!.productionStep).toEqual({ name: "ICT", station: "ICT-2" });
    expect(p.patch!.boards).toEqual([{ serial: "B-1", design: "psu-main", revision: "C", firmware: "1.4.2", position: "board 1" }]);
    expect(p.patch!.extra).toEqual({ ORDER: "4711" });
  });

  it("GS-separated and colon pairs, as Data Matrix labels often are", () => {
    expect(parseScan("SN:U-1\u001dREV:B").patch!.unit).toEqual({ serial: "U-1", revision: "B" });
  });

  it("JSON in the model's own shape, or flat", () => {
    const p = parseScan(JSON.stringify({ sn: "U-9", boards: [{ serial: "B-9", design: "x", rev: "A" }], productionStep: { name: "burn-in" } }));
    expect(p).toMatchObject({ id: "U-9", structured: true, patch: { boards: [{ serial: "B-9", design: "x", revision: "A" }], productionStep: { name: "burn-in" } } });
  });

  it("a single pair that isn't a serial stays an ID (e.g. a URL-like or odd label)", () => {
    expect(parseScan("LOT:5").structured).toBe(false);
  });
});

describe("mergeContext", () => {
  it("barcode first, then adapters fill gaps; corrections win; boards join by serial", () => {
    const fromCode = parseScan("SN=U-1;REV=C", at).patch!;
    const ctx = mergeContext(scan("SN=U-1;REV=C"), "U-1", [
      fromCode,
      { unit: { revision: "B", product: "PSU-100" }, boards: [{ serial: "B-1", design: "psu", revision: "C" }], productionStep: { name: "ICT" }, source: { adapter: "local-file", ref: "units.json", origin: "imported" } },
      { boards: [{ serial: "B-1", firmware: "1.0" }], source: { adapter: "test-logs", origin: "imported" } },
      { unit: { product: "PSU-100X" }, source: { adapter: "manual", origin: "human", by: "Ben" } },
    ]);
    expect(UnitContext.parse(ctx)).toBeTruthy();
    expect(ctx.unit).toMatchObject({ serial: "U-1", revision: "C", product: "PSU-100X", source: { adapter: "manual", by: "Ben" } });
    expect(ctx.boards).toHaveLength(1);
    expect(ctx.boards[0]).toMatchObject({ design: "psu", firmware: "1.0" });
    expect(ctx.productionStep).toMatchObject({ name: "ICT", source: { adapter: "local-file" } });
  });
});

describe("revisions", () => {
  it("normalises and orders", () => {
    expect(normalizeRevision("Rev. c")).toBe("C");
    expect(normalizeRevision("r1.2")).toBe("1.2");
    expect(normalizeRevision("REVB")).toBe("REVB"); // no separator: left alone (not guessed)
    expect(["C", "A", "AA", "B", "Z"].sort(compareRevision)).toEqual(["A", "B", "C", "Z", "AA"]);
    expect(["1.10", "1.2", "1.9"].sort(compareRevision)).toEqual(["1.2", "1.9", "1.10"]);
    expect(compareRevision("rev B", "b")).toBe(0);
  });

  const designs: DesignCandidate[] = [
    { designId: "my/psu-a", label: "PSU main", boards: ["psu-main"], revision: "A" },
    { designId: "my/psu-b", label: "PSU main", boards: ["psu-main"], revision: "B" },
    { designId: "my/psu-b-eu", label: "PSU main", boards: ["psu-main"], revision: "B", variant: "EU" },
  ];

  it("exact revision and variant", () => {
    expect(matchBoardDesign({ serial: "1", design: "psu-main", revision: "rev B" }, designs)).toMatchObject({ designId: "my/psu-b", exact: true });
    expect(matchBoardDesign({ serial: "1", design: "psu-main", revision: "B", variant: "eu" }, designs)).toMatchObject({ designId: "my/psu-b-eu", exact: true });
  });

  it("newer board than any design: closest earlier one, with a visible warning", () => {
    const m = matchBoardDesign({ serial: "B-1", design: "PSU-MAIN", revision: "C" }, designs);
    expect(m).toMatchObject({ designId: "my/psu-b", exact: false, warning: "board B-1 is rev C, newest design here is rev B" });
  });

  it("missing revision in between, unknown design, no revision", () => {
    expect(matchBoardDesign({ serial: "2", design: "psu-main", revision: "A1" }, designs).warning).toContain("no rev A1 design here, showing rev A");
    expect(matchBoardDesign({ serial: "3", design: "nope", revision: "A" }, designs).warning).toContain("no design for it");
    expect(matchBoardDesign({ serial: "4", design: "psu-main" }, designs)).toMatchObject({ exact: false });
  });

  it("warnings land on the context and in the agent's text", () => {
    const ctx = matchDesigns(mergeContext(scan("U"), "U", [{ boards: [{ serial: "B-1", design: "psu-main", revision: "C" }], source: { adapter: "local-file", origin: "imported" } }], { id: "tech1", level: "2", role: "technician", preferences: { answers: "short" }, source: { adapter: "profile", origin: "human", at } }), designs);
    expect(ctx.warnings).toEqual(["board B-1 is rev C, newest design here is rev B"]);
    const text = contextPrompt(ctx);
    expect(text).toContain("Board B-1: psu-main rev C → design my/psu-b rev B (not an exact match) [local-file]");
    expect(text).toContain("level 2. Preferences: answers: short");
    expect(text).toContain("Warning: board B-1 is rev C");
  });
});
