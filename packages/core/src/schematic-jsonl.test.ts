/** Design format v25 (D0482, batch 27 e16): schematic.jsonl on Q0011's writer, M5's LED example. */
import { describe, expect, it } from "vitest";
import { jsonlConflicts, mergeHistory, mergeJsonl, resolveJsonlConflict, SCHEMATIC_JSONL_SPEC } from "@zhinu/kb";
import { computeNetlist } from "./connectivity.ts";
import { Engine, type Host } from "./engine.ts";
import { genericLibrary } from "./generic-library.ts";
import { batchTransactions } from "./history.ts";
import { placeCell } from "./library.ts";
import type { Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { pinLocation } from "./resolve.ts";
import { fillKicadOrder, fromIU, provLine, provOf, SCHEMATIC_FILE, toIU } from "./schematic-jsonl.ts";
import { loadProject, saveProject } from "./storage.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "s1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
const SHEET = "led.kicad_sch";
function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-12-05T21:${String(10 + t++).padStart(2, "0")}:00Z`, newId: () => `${(++n).toString(16).padStart(4, "0")}-id` };
}
const empty = (): Project => ({
  schemaVersion: 30, name: "led", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { [SHEET]: { file: SHEET, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
});
const lib = genericLibrary();
/** M5's LED with its resistor: R1 placed by Ben, D1 by an agent for Ben, a wire and a label between them. */
function led() {
  const e = new Engine(empty(), host());
  const place = (actor: Actor, cell: string, at: { x: number; y: number }, why?: string) => {
    const p = placeCell(lib, lib.cells[cell]!, {});
    return e.dispatch(actor, { type: "libraries.place", args: { sheet: SHEET, libSymbol: p.symbol, at, rotation: 90, fields: p.fields, binding: p.binding } }, why ? { why } : {}).created[0]!;
  };
  const r1 = place(ben, "R", { x: 101.6, y: 50.8 });
  const d1 = place(agent, "LED", { x: 101.6, y: 63.5 }, "Ben asked for a power-on LED");
  const a = pinLocation(e.state, "R1", "2")!.at, b = pinLocation(e.state, "D1", "2")?.at ?? pinLocation(e.state, "D1", "A")!.at;
  e.dispatch(ben, { type: "wire.add", args: { sheet: SHEET, a, b } });
  e.dispatch(ben, { type: "label.add", args: { sheet: SHEET, kind: "local", text: "LED_A", at: a } });
  return { e, r1, d1 };
}
const lines = (files: Record<string, string>) => files[SCHEMATIC_FILE]!.trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
const netOf = (p: Project, uuid: string, pin: string) => [...computeNetlist(p).itemNets].find(([k]) => k.endsWith(`|${uuid}|${pin}`))?.[1];

describe("schematic.jsonl (D0482)", () => {
  it("uses KiCad's 100 nm schematic unit: KiCad's decimals are exact integers and read back as the same numbers", () => {
    for (const mm of [101.6, 50.8, 171.45, 173.482, 87.5792, -2.54, 0.0001, 1234.5678]) {
      expect(Number.isInteger(toIU(mm))).toBe(true);
      expect(fromIU(toIU(mm))).toBe(mm);
    }
    expect(toIU(0.00005)).toBe(1); // KiROUND: half away from zero
    expect(toIU(-0.00005)).toBe(-1);
  });

  it("writes M5's LED: a header, then one short line per object sorted by id, prov and the library binding on the line", () => {
    const { e, r1, d1 } = led();
    const files = saveProject(e.state, batchTransactions(e.log, e.state, 1));
    const ls = lines(files);
    expect(ls[0]).toMatchObject({ kind: "schematic", schemaVersion: 30, unit: "100nm", name: "led", root: SHEET });
    const ids = ls.slice(1).map((l) => String(l.id));
    expect(ids).toEqual([...ids].sort());
    const r = ls.find((l) => l.id === r1)!;
    expect(r).toMatchObject({ kind: "part", ref: "R1", lib: expect.any(String), cell: "generic/R", at: [1016000, 508000], rot: 90, prov: { by: "Ben", at: "2026-12-05T21:10:00Z" } });
    expect(r).not.toHaveProperty("page"); // one page: no page field
    expect(ls.find((l) => l.id === d1)!.prov).toMatchObject({ by: "claude-opus-5-5", for: "Ben", why: "Ben asked for a power-on LED", agent: { id: "s1", provider: "anthropic (cloud)" } });
    // Keys: id, kind first, prov last.
    expect(files[SCHEMATIC_FILE]!.split("\n")[1]).toMatch(/^\{"id":"[^"]+","kind":"[a-z-]+",.*"prov":\{"by":/);
    // Lossless and stable.
    const back = loadProject(files);
    expect(back.project).toEqual(e.state);
    expect(saveProject(back.project, back.history)).toEqual(files);
  });

  it("keys a net's properties by a pin on it, and they follow the net when it's renamed", () => {
    const { e, r1 } = led();
    const net = netOf(e.state, r1, "2")!;
    e.dispatch(ben, { type: "net.setPowered", args: { net, powered: true, why: "supplied by J1 on the parent board" } });
    const files = saveProject(e.state);
    const nets = lines(files)[0]!.nets as Record<string, { alias: string }>;
    const [key] = Object.keys(nets);
    expect(key).toMatch(/^[^.]+\.[^.]+$/);
    expect(nets[key!]!.alias).toBe(net);
    expect(loadProject(files).project.nets).toEqual(e.state.nets);
    // Renamed in the file (another branch renamed the label): the property stays on the pin's net.
    const renamed = { ...files, [SCHEMATIC_FILE]: files[SCHEMATIC_FILE]!.replace('"text":"LED_A"', '"text":"LED_ANODE"') };
    const p = loadProject(renamed).project;
    expect(Object.keys(p.nets!)).toEqual([netOf(p, r1, "2")]);
    expect(netOf(p, r1, "2")).toMatch(/LED_ANODE/);
  });

  it("provenance on the line is lossless (verification, modified by someone else, imported origin)", () => {
    const p = {
      origin: "imported" as const, createdBy: ben, createdAt: "t0", modifiedBy: agent, modifiedAt: "t1", why: "w", txn: 3, source: { type: "import" as const, ref: "x.kicad_sch" },
      verification: { level: "verified" as const, stale: true, history: [{ level: "verified" as const, by: "Ben", at: "t2", note: "ok" }] },
    };
    expect(provOf(JSON.parse(JSON.stringify(provLine(p))))).toEqual(p);
    const plain = { origin: "ai" as const, createdBy: agent, createdAt: "t0", modifiedBy: agent, modifiedAt: "t1", verification: { level: "unverified" as const, stale: false, history: [] } };
    expect(provLine(plain)).toEqual({ by: "claude-opus-5-5", agent: { id: "s1", provider: "anthropic (cloud)" }, for: "Ben", at: "t0", mod: { at: "t1" } });
    expect(provOf(provLine(plain))).toEqual(plain);
  });

  it("the qixi merge driver: different objects merge without a conflict; both moving R1 is one conflict record", () => {
    const { e, r1, d1 } = led();
    const base = saveProject(e.state)[SCHEMATIC_FILE]!;
    const edit = (f: (x: Engine) => void) => {
      const x = new Engine(loadProject(saveProject(e.state)).project, host());
      f(x);
      return saveProject(x.state)[SCHEMATIC_FILE]!;
    };
    const ours = edit((x) => x.dispatch(ben, { type: "symbol.move", args: { uuid: r1, at: { x: 106.68, y: 50.8 } } }));
    const theirs = edit((x) => x.dispatch(ben, { type: "symbol.setField", args: { uuid: d1, name: "Value", value: "red" } }));
    const m = mergeJsonl(base, ours, theirs, SCHEMATIC_JSONL_SPEC)!;
    expect(m.conflicts).toEqual([]);
    const merged = loadProject({ [SCHEMATIC_FILE]: m.text }).project.sheets[SHEET]!.symbols;
    expect(merged.find((s) => s.uuid === r1)!.at).toEqual({ x: 106.68, y: 50.8 });
    expect(merged.find((s) => s.uuid === d1)!.fields.Value).toBe("red");
    // You moved R1, Alice changed its value: both kept (field by field).
    const value = edit((x) => x.dispatch(ben, { type: "symbol.setField", args: { uuid: r1, name: "Value", value: "330" } }));
    const both = loadProject({ [SCHEMATIC_FILE]: mergeJsonl(base, ours, value, SCHEMATIC_JSONL_SPEC)!.text }).project.sheets[SHEET]!.symbols.find((s) => s.uuid === r1)!;
    expect([both.at, both.fields.Value]).toEqual([{ x: 106.68, y: 50.8 }, "330"]);
    // Both moved R1: one conflict record; the file still opens (ours), and deciding "theirs" takes the other place.
    const there = edit((x) => x.dispatch(ben, { type: "symbol.move", args: { uuid: r1, at: { x: 96.52, y: 50.8 } } }));
    const c = mergeJsonl(base, ours, there, SCHEMATIC_JSONL_SPEC)!;
    expect(c.conflicts.map((x) => x.about)).toEqual([r1]);
    expect(jsonlConflicts(c.text, SCHEMATIC_JSONL_SPEC)).toHaveLength(1);
    expect(loadProject({ [SCHEMATIC_FILE]: c.text }).project.sheets[SHEET]!.symbols.find((s) => s.uuid === r1)!.at).toEqual({ x: 106.68, y: 50.8 });
    const decided = resolveJsonlConflict(c.text, c.conflicts[0]!.id, "theirs", SCHEMATIC_JSONL_SPEC);
    expect(loadProject({ [SCHEMATIC_FILE]: decided }).project.sheets[SHEET]!.symbols.find((s) => s.uuid === r1)!.at).toEqual({ x: 96.52, y: 50.8 });
  });

  it("history lines from two branches are both kept", () => {
    const { e } = led();
    const h = batchTransactions(e.log, e.state, 1);
    const base = saveProject(e.state, h);
    const month = Object.keys(base).find((k) => k.startsWith("history/"))!;
    const more = (actor: Actor, at: string, text: string) => saveProject(e.state, [...h, { batch: 9, from: at, to: at, actor, changes: [{ text }] }])[month]!;
    const merged = mergeHistory(base[month]!, more(ben, "2026-12-05T22:00:00Z", "ours"), more(agent, "2026-12-05T22:00:01Z", "theirs"));
    const back = loadProject({ ...base, [month]: merged }).history;
    expect(back.map((b) => b.changes[0]!.text).slice(-2)).toEqual(["ours", "theirs"]);
    expect(back.map((b) => b.batch)).toEqual(back.map((_, i) => i + 1));
  });
});

describe("schematic.jsonl review fixes (batch 27 night B)", () => {
  const twoMoves = () => {
    const { e, r1 } = led();
    const base = saveProject(e.state)[SCHEMATIC_FILE]!;
    const at = (x: number) => {
      const p = new Engine(loadProject(saveProject(e.state)).project, host());
      p.dispatch(ben, { type: "symbol.move", args: { uuid: r1, at: { x, y: 50.8 } } });
      return saveProject(p.state)[SCHEMATIC_FILE]!;
    };
    return { r1, merged: mergeJsonl(base, at(106.68), at(96.52), SCHEMATIC_JSONL_SPEC)!.text };
  };

  it("1: an open conflict record survives an edit and a save, and can still be decided", () => {
    const { r1, merged } = twoMoves();
    const loaded = loadProject({ [SCHEMATIC_FILE]: merged }).project;
    expect(loaded.schematicConflicts).toHaveLength(1);
    const x = new Engine(loaded, host());
    const d1 = x.state.sheets[SHEET]!.symbols.find((s) => s.fields.Reference === "D1")!.uuid;
    x.dispatch(ben, { type: "symbol.setField", args: { uuid: d1, name: "Value", value: "green" } });
    const saved = saveProject(x.state)[SCHEMATIC_FILE]!;
    const [c] = jsonlConflicts(saved, SCHEMATIC_JSONL_SPEC);
    expect(c?.about).toBe(r1);
    const decided = loadProject({ [SCHEMATIC_FILE]: resolveJsonlConflict(saved, c!.id, "theirs", SCHEMATIC_JSONL_SPEC) }).project;
    expect(decided.sheets[SHEET]!.symbols.find((s) => s.uuid === r1)!.at).toEqual({ x: 96.52, y: 50.8 });
    expect(decided.sheets[SHEET]!.symbols.find((s) => s.uuid === d1)!.fields.Value).toBe("green");
    expect(decided.schematicConflicts).toBeUndefined();
  });

  it("2: a line whose page the header doesn't list (or that has none in a multi-page cell) opens on the root page, said in the warnings", () => {
    const { e } = led();
    const text = saveProject(e.state)[SCHEMATIC_FILE]!;
    const stray = `${text}{"id":"zz-wire","kind":"wire","page":"p2","a":[0,0],"b":[25400,0]}\n`;
    const p = loadProject({ [SCHEMATIC_FILE]: stray }).project;
    expect(p.sheets[SHEET]!.wires.some((w) => w.uuid === "zz-wire")).toBe(true);
    expect(p.warnings.join("\n")).toMatch(/page "p2", which the header doesn't list/);
    // Multi-page header, a line without page (another branch added it while the cell had one page).
    const lines = text.trim().split("\n");
    const h = JSON.parse(lines[0]!) as Record<string, unknown>;
    const multi = [JSON.stringify({ ...h, pages: [{ id: "led", file: SHEET, uuid: "root" }, { id: "p2", file: "p2.kicad_sch", uuid: "p2" }] }), ...lines.slice(1).map((l) => l.replace(/^\{("id":"[^"]+","kind":"[^"]+")/, '{$1,"page":"led"'))];
    const q = loadProject({ [SCHEMATIC_FILE]: `${multi.join("\n")}\n{"id":"zz-wire","kind":"wire","a":[0,0],"b":[25400,0]}\n` }).project;
    expect(q.sheets[SHEET]!.wires.some((w) => w.uuid === "zz-wire")).toBe(true);
    expect(Object.keys(q.sheets).sort()).toEqual([SHEET, "p2.kicad_sch"]);
  });

  it("3: a net's properties keep their pin while it is on the net; two keys on one net keep both (one in the warnings)", () => {
    const { e, r1, d1 } = led();
    const net = netOf(e.state, r1, "2")!;
    e.dispatch(ben, { type: "net.setPowered", args: { net, powered: true } });
    const pins = [...computeNetlist(e.state).itemNets].filter(([, n]) => n === net).map(([k]) => k.split("|").slice(1).join(".")).sort();
    expect(pins.length).toBeGreaterThan(1);
    // Keyed by the second pin (as if the first joined later): kept there.
    const p = { ...e.state, netAnchors: { [net]: pins[1]! } };
    const files = saveProject(p);
    expect(Object.keys(lines(files)[0]!.nets as object)).toEqual([pins[1]]);
    expect(loadProject(files).project.netAnchors).toEqual({ [net]: pins[1] });
    // Two keys resolving to one net: neither set of properties is lost.
    const h = lines(files)[0]! as Record<string, unknown> & { nets: Record<string, unknown> };
    h.nets[pins[0]!] = { alias: net, current: "2A" };
    const text = files[SCHEMATIC_FILE]!.split("\n");
    text[0] = JSON.stringify(h);
    const q = loadProject({ ...files, [SCHEMATIC_FILE]: text.join("\n") }).project;
    expect(q.nets![net]).toBeDefined();
    expect(q.warnings.join("\n")).toMatch(/two sets of net properties now on one net/);
    expect(d1).toBeTruthy();
  });

  it("6: a uuid twice on a one-page cell reads back as the same uuid", () => {
    const { e } = led();
    const p = JSON.parse(JSON.stringify(e.state)) as Project;
    const w = p.sheets[SHEET]!.wires[0]!;
    p.sheets[SHEET]!.wires.push({ ...w, a: { x: 0, y: 0 }, b: { x: 2.54, y: 0 } });
    const back = loadProject(saveProject(p)).project;
    expect(back.sheets[SHEET]!.wires.map((x) => x.uuid).sort()).toEqual([w.uuid, w.uuid]);
  });

  it("7: the KiCad order isn't rewritten on every save; once remembered, it stays", () => {
    const { e } = led();
    const p = JSON.parse(JSON.stringify(e.state)) as Project;
    p.sheets[SHEET]!.kicad = { head: [], libSymbols: {}, items: {}, passthrough: [] };
    const first = saveProject(p)["kicad/led.kicad"]!;
    p.sheets[SHEET]!.wires.push({ uuid: "w-new", a: { x: 0, y: 0 }, b: { x: 2.54, y: 0 } });
    expect(saveProject(p)["kicad/led.kicad"]).toBe(first); // no order written for a page that has none in memory
    fillKicadOrder(p);
    const withOrder = saveProject(p);
    expect(withOrder["kicad/led.kicad"]).toMatch(/\(order wires /);
    expect(saveProject(loadProject(withOrder).project)).toEqual(withOrder);
  });

  it("9: two identical batches in one second are two history lines", () => {
    const { e } = led();
    const b = { batch: 1, from: "2026-12-07T01:00:00Z", to: "2026-12-07T01:00:00Z", actor: ben, changes: [{ text: "same" }] };
    const files = saveProject(e.state, [b, { ...b, batch: 2 }]);
    expect(loadProject(files).history).toHaveLength(2);
  });

  it("10: a field on the part's anchor writes no `at`", () => {
    const { e, r1 } = led();
    const p = JSON.parse(JSON.stringify(e.state)) as Project;
    const s = p.sheets[SHEET]!.symbols.find((x) => x.uuid === r1)!;
    s.fieldStyles.Datasheet = { at: { ...s.at }, style: { size: 1.27, angle: 0, h: "center", v: "center", hidden: true, bold: false, italic: false } };
    const line = lines(saveProject(p)).find((l) => l.id === r1)! as { styles: Record<string, unknown> };
    expect(line.styles.Datasheet).toEqual({ hidden: true });
    expect(loadProject(saveProject(p)).project.sheets[SHEET]!.symbols.find((x) => x.uuid === r1)!.fieldStyles.Datasheet).toEqual(s.fieldStyles.Datasheet);
  });

  it("5: a KiCad copy a line merge broke doesn't stop the cell opening (warning; the page exports from its model)", () => {
    const { e } = led();
    const p = JSON.parse(JSON.stringify(e.state)) as Project;
    p.sheets[SHEET]!.kicad = { head: ["(version 20250114)"], libSymbols: {}, items: {}, passthrough: [] };
    const files = saveProject(p);
    const broken = { ...files, "kicad/led.kicad": `${files["kicad/led.kicad"]!}<<<<<<< ours\n(item "x" (wire\n=======\n>>>>>>> theirs\n` };
    const back = loadProject(broken).project;
    expect(back.sheets[SHEET]!.kicad).toBeUndefined();
    expect(back.warnings.join("\n")).toMatch(/kicad\/led\.kicad couldn't be read/);
  });
});

