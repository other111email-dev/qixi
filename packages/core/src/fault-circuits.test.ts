/**
 * The fault circuits' comments and the per-row solve summary (batch 5 items
 * 2 and 4): the deck's "good board" ohms are in ohms (they were printed in
 * volts, 1000× too low), and a row says what was solved in a few lines.
 */
import { describe, expect, it } from "vitest";
import { dividerProject } from "../../../fixtures/debug/divider.ts";
import { parseFaultDeck } from "./fault-circuits.ts";
import { generateFaultLibrary } from "./fault-generate.ts";
import { askAboutFmeaLine, explainFmeaLine, fmeaLineDetails, fmeaTable } from "./fault-report.ts";

const gen = generateFaultLibrary(dividerProject(), { now: "2026-11-23T00:00:00Z" });

describe("fault circuits: good board and summary", () => {
  it("writes an ohms section's good-board note in ohms, matching the good board's solved resistance (item 4)", async () => {
    const { library, circuits } = await gen;
    const deck = circuits.find((c) => c.file === library.rows.find((r) => r.id === "C1.open")!.circuit!.file)!;
    const lines = deck.text.split("\n");
    const notes = lines.map((l) => l.match(/^\* expect v\((\S+)\) = (\S+)\s+\((\S+) Ω; good board (\S+) Ω\)/)).filter((m) => !!m);
    expect(notes.length).toBeGreaterThan(3);
    // C1 open has no DC effect: its faulted reading is the good board's solved resistance, and the note says the same.
    const c1 = parseFaultDeck(deck.text).find((s) => s.row === "C1.open" && [...s.expect.keys()].some((k) => k.endsWith("12v")))!;
    const noteOf = (sec: string) => notes.find((m) => m[1]!.startsWith(`${sec}_`))!;
    const solvedGood = Number(noteOf(c1.id)[2]) / 1e-3; // 1 mA in: volts = kΩ
    expect(Number(noteOf(c1.id)[4])).toBeCloseTo(solvedGood, 6);
    // The divider's +12V to ground on a good board: R1 + R2 = 20 kΩ, in every ohms section of the rail.
    expect(solvedGood).toBeCloseTo(20_000, 6);
    for (const m of notes) expect(Number(m[4])).toBeCloseTo(20_000, 6);
  });

  it("sums up what was solved for a row: the change, where it was measured, good vs fault (item 2)", async () => {
    const { library } = await gen;
    const s = library.rows.find((r) => r.id === "R1.open")!.circuit!.summary!;
    expect(s[0]).toBe("Changed R1: 10 kΩ → 1 TΩ (open)");
    expect(s).toContain("Measure +12V to GND, power off: good 20 kΩ vs fault open (tells them apart)");
    expect(s.some((l) => /^Measure VREF to GND, power on: good 6 V vs fault 0 V/.test(l))).toBe(true);
    // The measurement that differs most says so (an open reads open; the 1 TΩ in the file is the open).
    expect(s.filter((l) => l.endsWith("(tells them apart)"))).toHaveLength(1);
    // A fault with no DC effect says so instead of listing nothing.
    expect(library.rows.find((r) => r.id === "C1.open")!.circuit!.summary).toEqual(expect.arrayContaining(["Power on: no net moves (good board and this fault read the same)"]));
    // A lifted pin is said in nets, not node names.
    expect(library.rows.find((r) => r.id === "C1.cold_joint")!.circuit!.summary![0]).toBe("Changed C1: VREF–GND → a lifted pin–GND");
  });

  it("opens a row on what the columns don't show; Ask gets the summary and the deck (items 1 and 3)", async () => {
    const { library } = await gen;
    const l = fmeaTable(library).find((x) => x.id === "R1.open")!;
    const d = fmeaLineDetails(l);
    const text = d.map((x) => `${x.label}: ${x.text}`).join("\n");
    expect(d.map((x) => x.label)).toContain("Measured");
    expect(text).toMatch(/FITTED/);
    // Nothing the columns already say: no scores, no RPN sum, no "caught by".
    expect(text).not.toMatch(/RPN|severity|Caught by|What fails/i);
    // The full text (narrow panel, no model) keeps everything, and now the solve too.
    expect(explainFmeaLine(l).join("\n")).toMatch(/What fails[\s\S]*RPN[\s\S]*What was solved: Changed R1/);
    const q = askAboutFmeaLine(l);
    expect(q).toContain(`ngspice deck ${l.circuit!.file}`);
    expect(q).toContain("What was solved: Changed R1: 10 kΩ → 1 TΩ (open); Measure +12V to GND, power off: good 20 kΩ vs fault open (tells them apart); Measure VREF to GND, power on: good 6 V vs fault 0 V.");
  });
});
