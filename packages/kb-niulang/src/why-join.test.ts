/**
 * A revised library cell's `why` (batch 37 s2, batch 36 For Ben 0): this change's reason and the reason carried from
 * before join as two sentences ("…by Ben. Before r3 the cell's reason read: …"), not run together; and the stop this
 * code adds isn't carried into the next revision.
 */
import { describe, expect, it } from "vitest";
import type { LibraryCell } from "@zhinu/core";
import { joinSentences, revisedProvenance } from "./cells.ts";

describe("joinSentences", () => {
  it("puts a full stop between two sentences", () => {
    expect(joinSentences("Saved, pre-approved by Ben", "Before r3 the cell's reason read: \"x\"")).toBe("Saved, pre-approved by Ben. Before r3 the cell's reason read: \"x\"");
  });
  it("adds none when the first already ends one", () => {
    expect(joinSentences("Done.", "Next")).toBe("Done. Next");
    expect(joinSentences("Really?", "Next")).toBe("Really? Next");
    expect(joinSentences('Ben said "ok."', "Next")).toBe('Ben said "ok." Next');
  });
  it("leaves one alone when the other is empty", () => {
    expect(joinSentences("Only this", "")).toBe("Only this");
    expect(joinSentences("", "  Only that ")).toBe("Only that");
    expect(joinSentences("", "")).toBe("");
  });
});

describe("revisedProvenance's why", () => {
  const ben = { kind: "human", id: "Ben" } as const;
  const agent = { kind: "agent", id: "claude-opus-5-5", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" } as const;
  const cell = (revision: number, why: string, notes: string[]): LibraryCell =>
    ({
      revision,
      revisions: notes.map((note, i) => ({ revision: i + 1, note })),
      provenance: { createdBy: ben, createdAt: "2026-12-01T00:00:00Z", why, verification: { level: "unverified" } },
    }) as unknown as LibraryCell;
  const writer = { kind: "agent", id: "claude-opus-5-5" } as never;

  it("joins this change's reason and the old one with a full stop, and carries the old one once", () => {
    const prev = cell(2, "Pilot pre-approved by Ben", ["first"]);
    const reason = "3D view saved as its model";
    const p1 = revisedProvenance(prev, cell(3, prev.provenance.why!, ["first", reason]), agent as never, writer, "2026-12-15T00:00:00Z", reason);
    expect(p1.why).toBe(`3D view saved as its model. Before r3 the cell's reason read: "Pilot pre-approved by Ben"`);

    // The next revision: its reason first, what was carried before kept once, no stray stop at its start.
    const r2 = "Colour changed";
    const prev2 = { ...cell(3, p1.why!, ["first", reason]) };
    const p2 = revisedProvenance(prev2, cell(4, p1.why!, ["first", reason, r2]), agent as never, writer, "2026-12-15T01:00:00Z", r2);
    expect(p2.why).toBe(`Colour changed. Before r3 the cell's reason read: "Pilot pre-approved by Ben"`);
  });

  it("reads a why written before the stop (batch 36's run-together form) the same way", () => {
    const reason = "3D view saved as its model";
    const old = `${reason} Before r3 the cell's reason read: "Pilot pre-approved by Ben"`;
    const p = revisedProvenance(cell(3, old, ["first", reason]), cell(4, old, ["first", reason, "Next"]), agent as never, writer, "2026-12-15T00:00:00Z", "Next");
    expect(p.why).toBe(`Next. Before r3 the cell's reason read: "Pilot pre-approved by Ben"`);
  });
});
