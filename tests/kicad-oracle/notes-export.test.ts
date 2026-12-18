/**
 * Notes in the KiCad export (Qixi Q0026, batch 33 m3): a KiCad page's text becomes notes on import; the export writes
 * only the notes picked for KiCad (an import ticks its own text, so a round trip keeps it), derived from the nodes;
 * kicad-cli reads the regenerated text and text box items (when it's installed).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Engine, liftSheetText, readKicadText, shownNotes } from "@zhinu/core";
import { exportKicadSchematic, importKicadSchematic } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const FIXTURE = join(import.meta.dirname, "../../fixtures/kicad/rc_filter/rc_filter.kicad_sch");
const TEXT = `\t(text "DNP on the 5 V build"\n\t\t(exclude_from_sim no)\n\t\t(at 50.8 30.48 0)\n\t\t(effects\n\t\t\t(font\n\t\t\t\t(size 1.27 1.27)\n\t\t\t)\n\t\t\t(justify left bottom)\n\t\t)\n\t\t(uuid "11111111-2222-4333-8444-555555555555")\n\t)\n`;
const BOX = `\t(text_box "中文 注释"\n\t\t(exclude_from_sim no)\n\t\t(at 100 60 0)\n\t\t(size 30.48 10.16)\n\t\t(margins 0.9525 0.9525 0.9525 0.9525)\n\t\t(stroke\n\t\t\t(width 0)\n\t\t\t(type solid)\n\t\t)\n\t\t(fill\n\t\t\t(type none)\n\t\t)\n\t\t(effects\n\t\t\t(font\n\t\t\t\t(size 1.27 1.27)\n\t\t\t)\n\t\t\t(justify left top)\n\t\t)\n\t\t(uuid "66666666-7777-4888-8999-aaaaaaaaaaaa")\n\t)\n`;

/** The fixture with the two items before its sheet instances, as the importer reads it (no lift). */
async function raw() {
  const src = readFileSync(FIXTURE, "utf8");
  const at = src.lastIndexOf("(sheet_instances");
  const text = `${src.slice(0, at)}${TEXT.trimStart()}\t${BOX.trimStart()}\t${src.slice(at)}`;
  return importKicadSchematic("rc_filter.kicad_sch", async () => text);
}
async function imported() {
  const p = await raw();
  let n = 0;
  return Engine.fromImport(p, { kind: "human", id: "Ben" }, { now: () => "2026-12-12T00:00:00Z", newId: () => `id-${++n}` }, "rc_filter.kicad_sch");
}
const texts = (s: string) => s.split("\n").filter((l) => /^\t\((text|text_box) "/.test(l));

describe("notes in the KiCad export (Q0026)", () => {
  it("an import's text is notes ticked for KiCad: a round trip keeps it as it was", async () => {
    const e = await imported();
    expect(shownNotes(e.state).map((n) => n.text).sort()).toEqual(["DNP on the 5 V build", "中文 注释"]);
    expect(e.state.sheets["rc_filter.kicad_sch"]!.kicad!.passthrough.some((p) => !!readKicadText(p))).toBe(false);
    const out = exportKicadSchematic(e.state)["rc_filter.kicad_sch"]!;
    expect(texts(out)).toEqual(['\t(text "DNP on the 5 V build"', '\t(text_box "中文 注释"']);
    expect(out).toContain('(uuid "66666666-7777-4888-8999-aaaaaaaaaaaa")');
    // Byte for byte the importer's own export: unchanged notes go back where they stood among the page's items (D0482).
    expect(out).toEqual(exportKicadSchematic(await raw())["rc_filter.kicad_sch"]);
  });

  it("writes none with nothing picked, one when one is picked, and an edited note from the node", async () => {
    const e = await imported();
    const ben = { kind: "human" as const, id: "Ben" };
    e.dispatch(ben, { type: "note.pick", args: { target: "kicad", notes: [] } });
    expect(texts(exportKicadSchematic(e.state)["rc_filter.kicad_sch"]!)).toEqual([]);
    e.dispatch(ben, { type: "note.pick", args: { target: "kicad", notes: ["11111111-2222-4333-8444-555555555555"] } });
    e.dispatch(ben, { type: "note.edit", args: { id: "11111111-2222-4333-8444-555555555555", text: "DNP on the 5 V build (R5, R6)" } });
    const out = exportKicadSchematic(e.state)["rc_filter.kicad_sch"]!;
    expect(texts(out)).toEqual(['\t(text "DNP on the 5 V build (R5, R6)" (exclude_from_sim no) (at 50.8 30.48 0) (effects (font (size 1.27 1.27)) (justify left bottom)) (uuid "11111111-2222-4333-8444-555555555555"))']);
    // Given ids win over the remembered pick (one export only).
    expect(texts(exportKicadSchematic(e.state, { notes: [] })["rc_filter.kicad_sch"]!)).toEqual([]);
  });

  it("a page exported before it was lifted still writes its own text (direct import → export)", async () => {
    const src = readFileSync(FIXTURE, "utf8");
    const at = src.lastIndexOf("(sheet_instances");
    const p = await importKicadSchematic("rc_filter.kicad_sch", async () => `${src.slice(0, at)}${TEXT.trimStart()}\t${src.slice(at)}`);
    expect(texts(exportKicadSchematic(p)["rc_filter.kicad_sch"]!)).toEqual(['\t(text "DNP on the 5 V build"']);
    liftSheetText(p);
    expect(texts(exportKicadSchematic(p)["rc_filter.kicad_sch"]!)).toEqual(['\t(text "DNP on the 5 V build"']);
  });

  it("text with a quote in it is written once, before and after lifting (batch 33 oracle fix)", async () => {
    const src = readFileSync(FIXTURE, "utf8");
    const at = src.lastIndexOf("(sheet_instances");
    const quoted = TEXT.replace('"DNP on the 5 V build"', '"Decoupling for \\"S5933\\" \\\\ C1"');
    const file = `${src.slice(0, at)}${quoted.trimStart()}\t${src.slice(at)}`;
    const p = await importKicadSchematic("rc_filter.kicad_sch", async () => file);
    const direct = exportKicadSchematic(p)["rc_filter.kicad_sch"]!;
    expect(texts(direct)).toEqual(['\t(text "Decoupling for \\"S5933\\" \\\\ C1"']);
    liftSheetText(p);
    expect(exportKicadSchematic(p)["rc_filter.kicad_sch"]).toEqual(direct);
  });

  it.skipIf(!hasKicadCli)("kicad-cli reads an edited note and a moved text box (sch export netlist)", async () => {
    const e = await imported();
    const ben = { kind: "human" as const, id: "Ben" };
    e.dispatch(ben, { type: "note.edit", args: { id: "11111111-2222-4333-8444-555555555555", text: "DNP \"5 V\" build\nR5, R6" } });
    e.dispatch(ben, { type: "note.place", args: { id: "66666666-7777-4888-8999-aaaaaaaaaaaa", place: { page: "rc_filter.kicad_sch", at: { x: 120.65, y: 63.5 } } } });
    const out = exportKicadSchematic(e.state)["rc_filter.kicad_sch"]!;
    expect(out).toContain("(text_box \"中文 注释\" (exclude_from_sim no) (at 120.65 63.5 0) (size 30.48 10.16)");
    const dir = mkdtempSync(join(tmpdir(), "zhinu-m3-notes-"));
    try {
      writeFileSync(join(dir, "rc_filter.kicad_sch"), out);
      kicadCliSync(["sch", "export", "netlist", "-o", join(dir, "n.net"), join(dir, "rc_filter.kicad_sch")]);
      expect(readFileSync(join(dir, "n.net"), "utf8")).toContain("(export");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
