/**
 * What the server keeps under a cell's id goes on when the cell gets its own (Qixi Q0084). The checks' part is in
 * drc.test.ts, a running program's in code/runs.test.ts.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Layout } from "@zhinu/board";
import { cellReadmeText } from "@zhinu/kb";
import { expect, it } from "vitest";
import { ChatHost } from "./chat.ts";
import { poursFilled, pourStates, renamePours } from "./pour-state.ts";

it("how a layout's pours stand", () => {
  const db = { top: "t", technology: { id: "t", kind: "pcb", layers: [{ id: "F.Cu", role: "conductor", order: 1 }], rules: [] }, cells: [{ name: "t", shapes: [], pads: [], instances: [], zones: [{ id: "gnd", layer: "F.Cu", layers: ["F.Cu"], net: "GND", outline: [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }], fills: [] }] }] } as unknown as Layout;
  poursFilled("fixture/tiny", db, [0]);
  expect(pourStates(db, "fixture/tiny")).toEqual({ gnd: "current" });
  renamePours("fixture/tiny", "tiny");
  expect(pourStates(db, "tiny")).toEqual({ gnd: "current" });
  expect(pourStates(db, "fixture/tiny")).toEqual({});
});

it("Claude Code's own conversation of a cell's old chat", () => {
  const kb = mkdtempSync(join(tmpdir(), "zhinu-carried-"));
  try {
    for (const [dir, id] of [["projects/amp/amp", "amp"], ["projects/other/amp", "other-amp"]] as const) {
      mkdirSync(join(kb, dir), { recursive: true });
      writeFileSync(join(kb, dir, "README.md"), cellReadmeText({ id, kind: "cell", schemaVersion: 3, title: id }, `# ${id}\n`));
    }
    mkdirSync(join(kb, "_kb"));
    writeFileSync(join(kb, "_kb/kb.json"), JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 21, name: "t" }));
    const conv = (id: string, at: string) => ({ id, model: "m", at });
    const kept: Record<string, unknown> = { "Ben\u0000projects/amp/amp": conv("early", "2026-12-01"), "Ben\u0000my/other": conv("no", "2026-12-20"), "Mei\u0000projects/amp/amp": conv("hers", "2026-12-21") };
    const saved = (key: string, cell: string) => (ChatHost.prototype as unknown as { savedFor(k: string, c: string): { id: string } | undefined }).savedFor.call({ resumable: () => kept, kb: () => kb }, key, cell)?.id;
    expect(saved("Ben\u0000amp", "amp")).toBe("early");
    expect(saved("Ben\u0000other-amp", "other-amp")).toBeUndefined();
    kept["Ben\u0000amp"] = conv("today", "2026-12-26");
    expect(saved("Ben\u0000amp", "amp")).toBe("today");
  } finally {
    rmSync(kb, { recursive: true, force: true });
  }
});
