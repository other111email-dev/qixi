/**
 * Notes are knowledge, shown on the sheet and picked per export (Qixi Q0026, batch 33 m3): design format v30 lifts sheet
 * text into `note` nodes with a place; note.* commands edit, move, hide and pick them; Make it knowledge turns Draw
 * ink's words into one; the knowledge file is v2 only when a node has a place.
 */
import { describe, expect, it } from "vitest";
import { Engine, markImported } from "./engine.ts";
import { readKnowledgeFile } from "./knowledge-jsonl.ts";
import type { Project } from "./model.ts";
import { exportNotesId, hasSheetText, liftSheetText, noteAsKicad, notePickOf, notesForExport, proposeNotePick, readKicadText, shownNotes } from "./sheet-notes.ts";
import { loadProject, saveProject, saveProjectV24 } from "./storage.ts";

const TEXT = `(text "DNP on the 5 V build\\nR5" (exclude_from_sim no) (at 50.8 30.48 0) (effects (font (size 1.524 1.524)) (justify left bottom)) (uuid "11111111-2222-4333-8444-555555555555"))`;
const BOX = `(text_box "keep this loop short" (exclude_from_sim no) (at 100 60 0) (size 30.48 10.16) (margins 0.9525 0.9525 0.9525 0.9525) (stroke (width 0) (type solid)) (fill (type none)) (effects (font (size 1.27 1.27)) (justify left top)) (uuid "66666666-7777-4888-8999-aaaaaaaaaaaa"))`;

const project = (): Project => ({
  schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
});
const ben = { kind: "human", id: "Ben" } as const;
const agent = { kind: "agent", id: "a1", model: "test-model", provider: "test", onBehalfOf: "Ben" } as const;
const engine = (p = project()) => {
  let n = 0;
  return new Engine(p, { now: () => "2026-12-12T00:00:00Z", newId: () => `00000000-0000-4000-8000-00000000000${++n}` });
};

/** A KiCad page as the importer leaves it: its text in notes and in the pass-through copy, a drawing beside. */
const kicadPage = (): Project => {
  const p = project();
  const d = p.sheets["r.kicad_sch"]!;
  d.notes = [
    { kind: "text", at: { x: 50.8, y: 30.48 }, text: "DNP on the 5 V build\nR5", style: { size: 1.524, angle: 0, h: "left", v: "bottom", hidden: false, bold: false, italic: false } },
    { kind: "polyline", pts: [{ x: 0, y: 0 }, { x: 10, y: 0 }], width: 0.2 },
  ];
  d.kicad = { head: [], libSymbols: {}, items: {}, passthrough: [TEXT, BOX, "(image (at 1 1) (data \"x\"))"] };
  return p;
};

describe("KiCad text read for notes (parseSchText / parseSchTextBoxContent)", () => {
  it("reads a text and a text box", () => {
    const t = readKicadText(TEXT)!;
    expect(t).toMatchObject({ kind: "text", text: "DNP on the 5 V build\nR5", at: { x: 50.8, y: 30.48 }, uuid: "11111111-2222-4333-8444-555555555555" });
    expect(t.style).toMatchObject({ size: 1.524, h: "left", v: "bottom" });
    const b = readKicadText(BOX)!;
    expect(b).toMatchObject({ kind: "text_box", text: "keep this loop short", at: { x: 100, y: 60 }, box: { x: 30.48, y: 10.16 } });
    expect(b.style.size).toBe(1.27);
    expect(readKicadText("(image (at 1 1))")).toBeUndefined();
    expect(readKicadText('(text "a \\"q\\" \\\\ b" (at 1 2 90) (effects (font (size 2 2))))')).toMatchObject({ text: 'a "q" \\ b', style: { angle: 90, h: "center", v: "center" } });
  });
});

describe("sheet text → notes (v30)", () => {
  it("lifts a KiCad page's text and text box into note nodes, ticked for KiCad only", () => {
    const p = kicadPage();
    expect(hasSheetText(p)).toBe(true);
    const made = liftSheetText(p);
    expect(made.sort()).toEqual(["11111111-2222-4333-8444-555555555555", "66666666-7777-4888-8999-aaaaaaaaaaaa"]);
    const d = p.sheets["r.kicad_sch"]!;
    expect(d.notes).toEqual([{ kind: "polyline", pts: [{ x: 0, y: 0 }, { x: 10, y: 0 }], width: 0.2 }]);
    expect(d.kicad!.passthrough).toEqual(["(image (at 1 1) (data \"x\"))"]);
    const notes = shownNotes(p);
    expect(notes.map((n) => n.text)).toEqual(["DNP on the 5 V build\nR5", "keep this loop short"]);
    expect(notes[1]!.place.box).toEqual({ x: 30.48, y: 10.16 });
    // Where each item stood among the page's pass-through items, so an unchanged note is written back there (D0482).
    expect(notes.map((n) => n.kicad!.index)).toEqual([0, 1]);
    expect(notePickOf(p, "kicad")!.notes).toEqual(made.sort());
    expect(notePickOf(p, "pdf")).toBeUndefined();
    expect(hasSheetText(p)).toBe(false);
    // Idempotent.
    const again = JSON.parse(JSON.stringify(p)) as Project;
    liftSheetText(again);
    expect(again).toEqual(p);
  });

  it("lifts text from other importers (no KiCad copy) with a stable id", () => {
    const p = project();
    p.sheets["r.kicad_sch"]!.notes = [{ kind: "text", at: { x: 5, y: 6 }, text: "电源 5 V", style: { size: 1.27, angle: 0, h: "left", v: "bottom", hidden: false, bold: false, italic: false } }];
    const q = JSON.parse(JSON.stringify(p)) as Project;
    const [id] = liftSheetText(p);
    expect(liftSheetText(q)).toEqual([id]);
    expect(p.knowledgeNodes![id!]).toMatchObject({ kind: "note", text: "电源 5 V", place: { page: "r.kicad_sch", at: { x: 5, y: 6 } }, from: "sheet-text" });
  });

  it("an import lifts with provenance imported", () => {
    const p = markImported(kicadPage(), ben, "2026-12-12T00:00:00Z", "r.kicad_sch");
    expect(p.provenance["11111111-2222-4333-8444-555555555555"]).toMatchObject({ origin: "imported", source: { type: "import" } });
    expect(shownNotes(p)).toHaveLength(2);
  });

  it("a v29 save with sheet text opens as notes and saves them as knowledge (file v2)", () => {
    const old = saveProjectV24(kicadPage());
    const { project: p } = loadProject(old);
    expect(shownNotes(p)).toHaveLength(2);
    // Every lifted note has provenance (M review fix 7): imported, unverified.
    for (const n of shownNotes(p)) expect(p.provenance[n.id], n.id).toMatchObject({ origin: "imported", source: { type: "import" }, verification: { level: "unverified" } });
    const files = saveProject(p);
    expect(files["schematic.jsonl"]).not.toContain('"kind":"text"');
    const k = readKnowledgeFile(files["knowledge/knowledge.jsonl"]!);
    expect(k.header.schemaVersion).toBe(2);
    expect(k.nodes.filter((n) => n.place)).toHaveLength(2);
    // And read back the same.
    const back = loadProject(files).project;
    expect(shownNotes(back)).toEqual(shownNotes(p));
    expect(notePickOf(back, "kicad")!.notes).toHaveLength(2);
  });

  it("a knowledge file without placed nodes stays v1", () => {
    const e = engine();
    e.dispatch(ben, { type: "knowledge.node.add", args: { kind: "observation", text: "warm", about: [], fields: {}, links: [] } });
    const k = readKnowledgeFile(saveProject(e.state)["knowledge/knowledge.jsonl"]!);
    expect(k.header.schemaVersion).toBe(1);
  });
});

describe("noteAsKicad's uuid (M review nit)", () => {
  it("keeps a UUID id and turns any other into a stable UUID", () => {
    const n = (id: string) => ({ id, kind: "note", text: "x", place: { page: "r.kicad_sch", at: { x: 1, y: 2 } }, audience: "everyone", holder: "node", about: [], retired: false }) as never;
    expect(noteAsKicad(n("11111111-2222-4333-8444-555555555555"))).toContain('(uuid "11111111-2222-4333-8444-555555555555")');
    const odd = noteAsKicad(n('k:"q" 1'));
    expect(odd).toMatch(/\(uuid "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}"\)/);
    expect(noteAsKicad(n('k:"q" 1'))).toBe(odd);
  });
});

describe("note commands", () => {
  it("adds, edits, moves, hides and picks a note", () => {
    const e = engine();
    const id = e.dispatch(agent, { type: "note.add", args: { text: "assembly: fit J1 last", place: { page: "r.kicad_sch", at: { x: 20, y: 20 } }, audience: "assembly" } }).created[0]!;
    expect(shownNotes(e.state)).toMatchObject([{ id, kind: "note", audience: "assembly", text: "assembly: fit J1 last" }]);
    e.dispatch(ben, { type: "note.edit", args: { id, text: "assembly: fit J1 last, after wash" } });
    e.dispatch(ben, { type: "note.place", args: { id, place: { page: "r.kicad_sch", at: { x: 40, y: 22.86 } } } });
    expect(shownNotes(e.state)[0]).toMatchObject({ text: "assembly: fit J1 last, after wash", place: { at: { x: 40, y: 22.86 } } });
    const internal = e.dispatch(ben, { type: "note.add", args: { text: "ask Ann about the price", place: { page: "r.kicad_sch", at: { x: 60, y: 20 } }, audience: "internal" } }).created[0]!;
    // Nothing goes out unless picked.
    expect(notesForExport(e.state, "pdf").notes).toEqual([]);
    e.dispatch(ben, { type: "note.pick", args: { target: "pdf", notes: [id] } });
    expect(notesForExport(e.state, "pdf").notes.map((n) => n.id)).toEqual([id]);
    // New notes start ticked for KiCad only (Q0028); the internal one isn't ticked.
    expect(notesForExport(e.state, "kicad").notes.map((n) => n.id)).toEqual([id]);
    // The proposal never takes an internal note, and says why.
    const prop = proposeNotePick(e.state, "pdf", "fab PDF: assembly notes only");
    expect(prop.notes.map((n) => n.id)).toEqual([id]);
    expect(prop.leftOut).toEqual([{ note: expect.objectContaining({ id: internal }), why: "marked internal" }]);
    // Hidden from the sheet: still knowledge, no longer shown or exported.
    e.dispatch(ben, { type: "note.place", args: { id, place: null } });
    expect(shownNotes(e.state)).toHaveLength(1);
    expect(e.state.knowledgeNodes![id]).toMatchObject({ text: "assembly: fit J1 last, after wash" });
    expect(notesForExport(e.state, "pdf")).toMatchObject({ notes: [], missing: [id] });
    expect(() => e.dispatch(ben, { type: "note.place", args: { id, place: { page: "nope.kicad_sch", at: { x: 0, y: 0 } } } })).toThrow(/No page/);
  });

  it("an internal note never leaves through a remembered pick or an agent's ids (M review fix 2)", () => {
    const e = engine();
    const at = { page: "r.kicad_sch", at: { x: 20, y: 20 } };
    const id = e.dispatch(ben, { type: "note.add", args: { text: "price is 3 $", place: at } }).created[0]!;
    const other = e.dispatch(ben, { type: "note.add", args: { text: "fit J1 last", place: { ...at, at: { x: 40, y: 20 } } } }).created[0]!;
    e.dispatch(ben, { type: "note.pick", args: { target: "kicad", notes: [id, other] } });
    e.dispatch(ben, { type: "note.pick", args: { target: "fab", notes: [id] } });
    // Marked internal: out of every pick.
    e.dispatch(ben, { type: "note.edit", args: { id, audience: "internal" } });
    expect(notePickOf(e.state, "kicad")!.notes).toEqual([other]);
    expect(notePickOf(e.state, "fab")!.notes).toEqual([]);
    expect(notesForExport(e.state, "kicad").notes.map((n) => n.id)).toEqual([other]);
    // An agent's ids leave it out and say so; an agent's pick leaves it out.
    expect(notesForExport(e.state, "fab", [id, other])).toMatchObject({ notes: [{ id: other }], withheld: [id] });
    e.dispatch(agent, { type: "note.pick", args: { target: "pdf", notes: [id, other] } });
    expect(notePickOf(e.state, "pdf")!.notes).toEqual([other]);
    // A person's tick after marking it internal is theirs to make.
    e.dispatch(ben, { type: "note.pick", args: { target: "pdf", notes: [id, other] } });
    expect(notesForExport(e.state, "pdf").notes.map((n) => n.id).sort()).toEqual([id, other].sort());
  });

  it("shows a fact on the sheet and edits its text", () => {
    const e = engine();
    const sym = { uuid: "u1", libId: "Device:R", at: { x: 10, y: 10 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: "R1", Value: "1k" }, fieldStyles: {}, annotations: [{ path: "/root", reference: "R1", unit: 1 }] };
    e.state.sheets["r.kicad_sch"]!.symbols.push(sym as never);
    const f = e.dispatch(ben, { type: "knowledge.add", args: { target: { type: "symbol", id: "u1" }, kind: "role", text: "pull-up for SDA", because: [], sources: [] } }).created[0]!;
    e.dispatch(ben, { type: "note.place", args: { id: f, place: { page: "r.kicad_sch", at: { x: 12, y: 5 } } } });
    expect(shownNotes(e.state)).toMatchObject([{ id: f, kind: "role", holder: "fact" }]);
    e.dispatch(ben, { type: "note.edit", args: { id: f, text: "pull-up for SDA (4.7k fits too)" } });
    expect(e.state.knowledge[f]!.text).toBe("pull-up for SDA (4.7k fits too)");
    // Saved and read back with its place.
    const back = loadProject(saveProject(e.state)).project;
    expect(shownNotes(back)).toMatchObject([{ id: f, place: { at: { x: 12, y: 5 } } }]);
  });

  it("Make it knowledge turns Draw ink's words into a note where they were written", () => {
    const e = engine();
    (e.state.overlays as Record<string, unknown>)["ink1"] = {
      uuid: "ink1", kind: "ink", anchor: { type: "point", at: { x: 0, y: 0 }, path: "/root" }, color: "auto", lifetime: "persisted",
      ink: { space: { type: "sheet", path: "/root" }, strokes: [
        { id: "s1", points: [{ x: 30, y: 40 }], width: 0.3, color: "ink", tool: "pen", shape: "text", text: "中文 variant B", size: 2.5 },
        { id: "s2", points: [{ x: 1, y: 2 }, { x: 3, y: 4 }], width: 0.3, color: "ink", tool: "pen" },
      ] },
    } as never;
    const id = e.dispatch(ben, { type: "note.fromInk", args: { overlay: "ink1" } }).created[0]!;
    expect(shownNotes(e.state)).toMatchObject([{ id, text: "中文 variant B", place: { page: "r.kicad_sch", at: { x: 30, y: 40 }, style: { size: 2.5 } } }]);
    // The words left the ink; the drawing stays.
    expect(Object.values(e.state.overlays)[0]!.ink!.strokes.map((s) => s.id)).toEqual(["s2"]);
  });

  it("writes a note as KiCad text; an unchanged KiCad note as it was read", () => {
    const p = kicadPage();
    liftSheetText(p);
    const [a, b] = shownNotes(p);
    expect(noteAsKicad(a!)).toBe(TEXT);
    expect(noteAsKicad(b!)).toBe(BOX);
    const moved = { ...a!, place: { ...a!.place, at: { x: 60, y: 30 } } };
    const t = noteAsKicad(moved);
    expect(readKicadText(t)).toMatchObject({ text: a!.text, at: { x: 60, y: 30 }, uuid: a!.id, style: { size: 1.524, h: "left", v: "bottom" } });
  });

  it("export-notes is remembered per target", () => {
    const p = kicadPage();
    liftSheetText(p);
    expect(p.knowledgeNodes![exportNotesId("kicad")]).toMatchObject({ kind: "export-notes", target: "kicad" });
  });
});

describe("notes written in place (Qixi Q0028, batch 34 c1)", () => {
  const at = { page: "r.kicad_sch", at: { x: 20, y: 30 } };
  it("a new note starts ticked for KiCad, unticked for PDF and the fab package", () => {
    const e = engine();
    const a = e.dispatch(ben, { type: "note.add", args: { text: "first", place: at } }).created[0]!;
    expect(notePickOf(e.state, "kicad")!.notes).toEqual([a]);
    const b = e.dispatch(ben, { type: "note.add", args: { text: "second", place: { ...at, at: { x: 40, y: 30 } } } }).created[0]!;
    expect(notePickOf(e.state, "kicad")!.notes).toEqual([a, b].sort());
    expect(notePickOf(e.state, "pdf")).toBeUndefined();
    expect(notePickOf(e.state, "fab")).toBeUndefined();
    // A person's untick stays: the next note adds itself, the unticked one stays out.
    e.dispatch(ben, { type: "note.pick", args: { target: "kicad", notes: [b] } });
    const c = e.dispatch(ben, { type: "note.add", args: { text: "third", place: at } }).created[0]!;
    expect(notePickOf(e.state, "kicad")!.notes).toEqual([b, c].sort());
  });

  it("Make it a sheet note ticks for KiCad; Back to ink keeps the words and the place and leaves every pick", () => {
    const e = engine();
    (e.state.overlays as Record<string, unknown>)["ink1"] = {
      uuid: "ink1", kind: "ink", anchor: { type: "point", at: { x: 0, y: 0 }, path: "/root" }, color: "auto", lifetime: "persisted",
      ink: { space: { type: "sheet", path: "/root" }, strokes: [{ id: "s1", points: [{ x: 30, y: 40 }], width: 0.3, color: "red", tool: "pen", shape: "text", text: "is A3's branch long enough?", size: 2.5 }] },
    } as never;
    const id = e.dispatch(ben, { type: "note.fromInk", args: { overlay: "ink1" } }).created[0]!;
    expect(notePickOf(e.state, "kicad")!.notes).toEqual([id]);
    expect(e.state.overlays["ink1"]).toBeUndefined();
    e.dispatch(ben, { type: "note.pick", args: { target: "pdf", notes: [id] } });
    const r = e.dispatch(ben, { type: "note.toInk", args: { id, color: "red" } });
    expect(shownNotes(e.state)).toEqual([]);
    // Retired, not deleted (Q0032): kept with its history, hidden from the sheet and the exports.
    expect(e.state.knowledgeNodes![id]).toMatchObject({ status: "retired", text: "is A3's branch long enough?" });
    expect((e.state.knowledgeNodes![id] as unknown as { statusHistory: unknown[] }).statusHistory).toMatchObject([{ status: "retired", by: "Ben", why: `back to ink (${r.created[0]})`, unpicked: ["kicad", "pdf"] }]);
    expect(notePickOf(e.state, "kicad")!.notes).toEqual([]);
    expect(notePickOf(e.state, "pdf")!.notes).toEqual([]);
    const ink = e.state.overlays[r.created[0]!]!;
    expect(ink).toMatchObject({ kind: "ink", lifetime: "persisted", ink: { space: { type: "sheet", path: "/root" } } });
    expect(ink.ink!.strokes).toMatchObject([{ shape: "text", text: "is A3's branch long enough?", points: [{ x: 30, y: 40 }], size: 2.5, color: "red", by: { kind: "human", id: "Ben" } }]);
  });

  it("Back to ink of a note on its baseline puts the words' top-left where they were drawn", () => {
    const e = engine();
    const id = e.dispatch(ben, { type: "note.add", args: { text: "two\nlines", place: at } }).created[0]!;
    const r = e.dispatch(ben, { type: "note.toInk", args: { id } });
    const p = e.state.overlays[r.created[0]!]!.ink!.strokes[0]!.points[0]!;
    expect(p.x).toBe(20);
    expect(p.y).toBeCloseTo(30 - 1.27 * 1.6 * 2, 6);
  });

  it("removes a note; an agent only its own; only `note` nodes", () => {
    const e = engine();
    const mine = e.dispatch(ben, { type: "note.add", args: { text: "Ben's", place: at } }).created[0]!;
    const its = e.dispatch(agent, { type: "note.add", args: { text: "the agent's", place: at } }).created[0]!;
    expect(() => e.dispatch(agent, { type: "note.remove", args: { id: mine } })).toThrow(/only change notes they/);
    expect(() => e.dispatch(agent, { type: "note.toInk", args: { id: mine } })).toThrow(/only change notes they/);
    e.dispatch(agent, { type: "note.remove", args: { id: its } });
    e.dispatch(ben, { type: "note.remove", args: { id: mine } });
    expect(shownNotes(e.state)).toEqual([]);
    expect(notePickOf(e.state, "kicad")!.notes).toEqual([]);
    expect(() => e.dispatch(ben, { type: "note.remove", args: { id: exportNotesId("kicad") } })).toThrow(/isn't a note written on the sheet/);
    // Nothing deleted (Q0032): both nodes are kept, retired, each event naming who.
    expect(e.state.knowledgeNodes![mine]).toMatchObject({ status: "retired", statusHistory: [{ status: "retired", by: "Ben", why: "removed from the sheet" }] });
    expect(e.state.knowledgeNodes![its]).toMatchObject({ status: "retired", statusHistory: [{ status: "retired", by: "test-model" }] });
    expect(() => e.dispatch(ben, { type: "note.remove", args: { id: mine } })).toThrow(/already removed/);
    expect(shownNotes(e.state, { retired: true }).map((n) => n.id).sort()).toEqual([mine, its].sort());
  });

  it("a removed note comes back with note.restore, ticked again where it was (Q0032)", () => {
    const e = engine();
    const id = e.dispatch(ben, { type: "note.add", args: { text: "fit J1 last", place: at } }).created[0]!;
    e.dispatch(ben, { type: "note.pick", args: { target: "fab", notes: [id] } });
    e.dispatch(ben, { type: "note.remove", args: { id } });
    expect(notePickOf(e.state, "fab")!.notes).toEqual([]);
    expect(() => e.dispatch(agent, { type: "note.restore", args: { id } })).toThrow(/only change notes they/);
    e.dispatch(ben, { type: "note.restore", args: { id } });
    expect(shownNotes(e.state).map((n) => n.id)).toEqual([id]);
    expect(notePickOf(e.state, "kicad")!.notes).toEqual([id]);
    expect(notePickOf(e.state, "fab")!.notes).toEqual([id]);
    expect(e.state.knowledgeNodes![id]).toMatchObject({ status: "current", statusHistory: [{ status: "retired" }, { status: "current", by: "Ben", why: "restored to the sheet" }] });
    expect(() => e.dispatch(ben, { type: "note.restore", args: { id } })).toThrow(/isn't removed/);
  });

  it("a person's edit, move, removal and back to ink are on Undo; an agent's aren't (Q0032)", () => {
    const e = engine();
    const id = e.dispatch(ben, { type: "note.add", args: { text: "first words", place: at } }).created[0]!;
    e.dispatch(ben, { type: "note.edit", args: { id, text: "second words" } });
    e.dispatch(ben, { type: "note.place", args: { id, place: { ...at, at: { x: 50, y: 60 } } } });
    e.dispatch(ben, { type: "note.remove", args: { id } });
    expect(shownNotes(e.state)).toEqual([]);
    e.undo(ben);
    expect(shownNotes(e.state)).toMatchObject([{ id, text: "second words", place: { at: { x: 50, y: 60 } } }]);
    expect(notePickOf(e.state, "kicad")!.notes).toEqual([id]);
    e.undo(ben);
    expect(shownNotes(e.state)[0]!.place.at).toEqual({ x: 20, y: 30 });
    e.undo(ben);
    expect(shownNotes(e.state)[0]!.text).toBe("first words");
    e.redo(ben);
    e.redo(ben);
    const r = e.dispatch(ben, { type: "note.toInk", args: { id } });
    e.undo(ben);
    expect(e.state.overlays[r.created[0]!]).toBeUndefined();
    expect(shownNotes(e.state).map((n) => n.id)).toEqual([id]);
    // An agent's change stays off the undo stack, like the rest of the knowledge.
    const its = e.dispatch(agent, { type: "note.add", args: { text: "agent's", place: at } }).created[0]!;
    e.dispatch(agent, { type: "note.edit", args: { id: its, text: "agent's, edited" } });
    expect(e.undo(agent)).toBeUndefined();
  });

  it("the audience stays in the data for agents and imports", () => {
    const e = engine();
    const id = e.dispatch(agent, { type: "note.add", args: { text: "fit J1 last", place: at, audience: "assembly" } }).created[0]!;
    expect(shownNotes(e.state)[0]).toMatchObject({ id, audience: "assembly" });
    const internal = e.dispatch(agent, { type: "note.add", args: { text: "price", place: at, audience: "internal" } }).created[0]!;
    expect(notePickOf(e.state, "kicad")!.notes).toEqual([id]);
    expect(notePickOf(e.state, "kicad")!.notes).not.toContain(internal);
  });
});
