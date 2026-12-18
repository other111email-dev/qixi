import { describe, expect, it } from "vitest";
import { BringupPlan, Diagnosis, FaultLibrary, FAULTS_SCHEMA_VERSION, observableKey } from "./faults.ts";

describe("fault library contract (D0117)", () => {
  it("parses a library with one FMEA row and a board mode", () => {
    const lib = FaultLibrary.parse({
      faultsSchemaVersion: FAULTS_SCHEMA_VERSION, design: "mainboard", designHash: "abc", generatedAt: "2026-11-19T00:00:00Z",
      rows: [{
        id: "C7.crack_short", fault: { kind: "short", refs: ["C7"] }, mode: "capacitor_ceramic.crack_short", origin: "part", partClass: "capacitor_ceramic",
        predictions: [{ observable: { type: "resistance", at: { net: "/3V3" } }, state: "unpowered", expect: { max: 1, unit: "Ω", method: "simulated" } }],
        effects: { board: "3V3 shorted to ground" }, secondary: [{ ref: "U2", reason: "regulator in current limit", power: 1.2, rating: 0.8 }],
        severity: 8, occurrence: { bringup: 0.2, field: 1 }, detection: { by: ["unpowered.3V3"], score: 2 }, method: "simulated", basis: "n1", by: "claude-opus-5-5",
      }],
      boardModes: [{ id: "3V3_out_dead", description: "no 3V3 on J1.3", causes: ["C7.crack_short"], occurrence: { field: 1 } }],
    });
    expect(lib.rows[0]!.secondary[0]!.ref).toBe("U2");
    expect(lib.ambiguityGroups).toEqual([]);
  });

  it("keys predictions and observations the same way", () => {
    const o = { type: "dc_voltage" as const, at: { pin: "U2.5" } };
    expect(observableKey(o, "powered_idle")).toBe("powered_idle|dc_voltage|pin:U2.5|gnd");
    expect(observableKey({ type: "test", id: "rail.3V3" }, "running")).toBe("running|test|rail.3V3");
  });

  it("parses a bring-up plan and a diagnosis", () => {
    BringupPlan.parse({ faultsSchemaVersion: 1, design: "d", designHash: "h", generatedAt: "t", steps: [{ id: "rail.3V3", title: "3V3 rail", phase: "power", checks: [{ observable: { type: "dc_voltage", at: { net: "/3V3" } }, state: "powered_idle", expect: { min: 3.2, max: 3.4, unit: "V" } }], supply: { rail: "VIN", volts: 5, currentLimit: 0.1 } }] });
    const d = Diagnosis.parse({ faultsSchemaVersion: 1, id: "dx1", unit: "MB-7", context: "bringup", libraryHash: "h", observations: [{ observable: { type: "sense", kind: "hot", at: "U2" }, state: "powered_idle", value: "hot", by: "Ben", at: "t" }] });
    expect(d.closed).toBe(false);
  });

  it("migrates v1 files to v2 (D0013): the version, and the solver of built-in simulated rows from their evidence", () => {
    const row = (method: string, evidence?: string) => ({ id: `R1.${method}${evidence ? ".e" : ""}`, fault: { kind: "open", refs: ["R1"] }, mode: "resistor.open", origin: "part", severity: 5, occurrence: { bringup: 0.1 }, detection: { by: [], score: 10 }, method, basis: "/#x@1", by: "zhinu-faults", ...(evidence ? { evidence } : {}) });
    const v1 = { faultsSchemaVersion: 1, design: "d", designHash: "h", generatedAt: "t", rows: [row("simulated", "built-in DC solver, 3 element(s) around R1"), row("simulated", "ngspice or the built-in DC solver, 3 element(s) around R1"), row("rules")] };
    const lib = FaultLibrary.parse(v1);
    expect(lib.faultsSchemaVersion).toBe(FAULTS_SCHEMA_VERSION);
    expect(FAULTS_SCHEMA_VERSION).toBe(3);
    expect(lib.rows.map((r) => r.solver)).toEqual(["builtin", undefined, undefined]);
    // v1 rows have no circuit file (nothing was written then) and no rules: the table says so rather than guessing.
    expect(lib.rows.every((r) => !r.circuit && !r.rules)).toBe(true);
    expect(() => FaultLibrary.parse({ ...v1, faultsSchemaVersion: 4 })).toThrow();
  });

  it("migrates v2 files to v3 (D0013, D0198): every row and board mode is at the board level", () => {
    const v2 = {
      faultsSchemaVersion: 2, design: "mainboard", designHash: "h", generatedAt: "t",
      rows: [{ id: "U1.3-U1.4.solder_bridge", fault: { kind: "solder_bridge", refs: ["U1.3", "U1.4"] }, mode: "mcu.solder_bridge", origin: "assembly", severity: 5, occurrence: { bringup: 0.1 }, detection: { by: ["inspect.visual"], score: 4 }, method: "rules", basis: "/#x@1", by: "zhinu-faults", solver: "builtin" }],
      boardModes: [{ id: "bm.1", description: "J1.3 dead", causes: ["U1.3-U1.4.solder_bridge"], occurrence: { field: 1 } }],
    };
    const lib = FaultLibrary.parse(v2);
    expect(lib.faultsSchemaVersion).toBe(3);
    expect(lib.rows[0]!.level).toBe("board");
    expect(lib.rows[0]!.solver).toBe("builtin");
    // Not grouped by the migration (the next Update groups big parts' pin pairs).
    expect(lib.rows[0]!.group).toBeUndefined();
    expect(lib.pinPairGroups).toEqual([]);
    expect(lib.boardModes[0]).toMatchObject({ block: "mainboard", level: "board", causes: ["U1.3-U1.4.solder_bridge"] });
    // A v1 file goes all the way up.
    const v1 = FaultLibrary.parse({ ...v2, faultsSchemaVersion: 1 });
    expect(v1.faultsSchemaVersion).toBe(3);
    expect(v1.rows[0]!.level).toBe("board");
    // Plans and diagnoses carry the version too.
    expect(Diagnosis.parse({ faultsSchemaVersion: 2, id: "dx", context: "field", libraryHash: "h" }).faultsSchemaVersion).toBe(3);
  });
});
