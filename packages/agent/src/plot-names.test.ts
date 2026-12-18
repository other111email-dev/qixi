/**
 * arrange_plot takes people's names (batch 30 e8, D0502): V(IN), /IN, IN, amp/FB, I(R1), U1/OUT become the run's
 * trace names; a trace name, a source's signal or an unknown name stays as written.
 */
import { describe, expect, it } from "vitest";
import { traceNameFor } from "./plot-tools.ts";

const plot = { traces: [{ name: "V(/IN)", unit: "V", y: [] }, { name: "V(/amp/FB) dB", unit: "dB", y: [] }, { name: "V(/amp/FB)", unit: "V", y: [] }, { name: "I(R1)", unit: "A", y: [] }, { name: "I(U1.3)", unit: "A", y: [] }, { name: "CH1", unit: "V", y: [] }] };

describe("arrange_plot names (D0502)", () => {
  it("maps every written form to the run's trace", () => {
    for (const n of ["V(IN)", "/IN", "IN", "v(/in)", "V(/IN)"]) expect(traceNameFor(n, plot)).toBe("V(/IN)");
    expect(traceNameFor("V(amp/FB)", plot)).toBe("V(/amp/FB)");
    expect(traceNameFor("V(amp/FB) dB", plot)).toBe("V(/amp/FB) dB");
    expect(traceNameFor("I(R1)", plot)).toBe("I(R1)");
    expect(traceNameFor("U1.3", plot)).toBe("I(U1.3)");
    expect(traceNameFor("a:V(/IN)", plot)).toBe("a:V(/IN)");
    expect(traceNameFor("CH1", plot)).toBe("CH1");
    expect(traceNameFor("nope", plot)).toBe("nope");
  });

  it("with the cell's pins, I(U1/OUT) is U1's pin 3 (review fix 3)", () => {
    const ctx = { pinsOf: (r: string) => (r === "U1" ? [{ number: "1", name: "IN+" }, { number: "2", name: "IN-" }, { number: "3", name: "OUT" }] : undefined) };
    expect(traceNameFor("I(U1/OUT)", plot, ctx)).toBe("I(U1.3)");
    expect(traceNameFor("I(U1/OUT)", plot)).toBe("I(U1/OUT)"); // without the pins it can't be found
  });
});
