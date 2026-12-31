/**
 * One Draw for the whole app (D0107): splitting a stroke drawn over several
 * windows into one piece per place, anchoring each piece, describing ink in
 * places that aren't on the design, and the format (v10) through the command API.
 */
import { describe, expect, it } from "vitest";
import { describeInk, describePlace } from "./ink-describe.ts";
import { Engine } from "./engine.ts";
import { inkAnchor, inkCrossings, inkLifetime, inkSpaceKey, type InkPlaces, placeName, splitStroke, strokeOrigin, webInkUrl, wholeStroke, wordsInBox } from "./ink-places.ts";
import { type Project, SCHEMA_VERSION } from "./model.ts";
import type { Actor } from "./provenance.ts";
import type { InkSpace, Stroke } from "./sketch.ts";
import { loadProject, saveProjectV24 } from "./storage.ts";

const ben: Actor = { kind: "human", id: "Ben" };

/**
 * Two windows side by side with a 10 px gap: a sheet on the left (x 0–100 px, 2 px per mm,
 * origin at its corner) and the board on the right (x 110–300 px, 4 px per mm, origin at x 110).
 * Above y = 200: the app header (screen).
 */
const places: InkPlaces = {
  at: (p) => (p.y > 200 ? undefined : p.x >= 0 && p.x < 100 ? "sheet" : p.x >= 110 && p.x < 300 ? "board" : undefined),
  space: (k): InkSpace => (k === "sheet" ? { type: "sheet", path: "/root" } : k === "board" ? { type: "board", side: "top" } : { type: "screen" }),
  toSpace: (k, p) => (k === "sheet" ? { x: p.x / 2, y: p.y / 2 } : k === "board" ? { x: (p.x - 110) / 4, y: p.y / 4 } : p),
  pxPerUnit: (k) => (k === "sheet" ? 2 : k === "board" ? 4 : 1),
};
const stroke = (points: { x: number; y: number; p?: number }[], extra: Partial<Stroke> = {}): Stroke => ({ id: "s1", points, width: 4, color: "red", tool: "pen", ...extra });
const line = (from: { x: number; y: number }, to: { x: number; y: number }, n = 30) => Array.from({ length: n + 1 }, (_, i) => ({ x: from.x + ((to.x - from.x) * i) / n, y: from.y + ((to.y - from.y) * i) / n }));

describe("splitting a stroke across windows (D0107)", () => {
  it("cuts a freehand stroke at each window's edge, each piece in its own units, sharing the stroke's id", () => {
    const pieces = splitStroke(stroke(line({ x: 20, y: 50 }, { x: 200, y: 50 })), places);
    expect(pieces.map((p) => p.key)).toEqual(["sheet", "board"]);
    const [a, b] = pieces as [(typeof pieces)[0], (typeof pieces)[0]];
    expect(a.stroke.id).toBe("s1.1");
    expect(b.stroke.id).toBe("s1.2");
    expect(strokeOrigin(b.stroke.id)).toBe("s1");
    // Sheet mm: from x 10 to the window's edge (x 100 px = 50 mm); widths in each place's units.
    expect(a.stroke.points[0]).toEqual({ x: 10, y: 25 });
    expect(a.stroke.points.at(-1)!.x).toBeCloseTo(50, 0);
    expect(a.stroke.width).toBe(2);
    // Board mm: starts at the board window's edge (x 110 px = 0 mm), ends at 90 px / 4.
    expect(b.stroke.points[0]!.x).toBeCloseTo(0, 0);
    expect(b.stroke.points.at(-1)).toEqual({ x: 22.5, y: 12.5 });
    expect(b.stroke.width).toBe(1);
    expect(pieces[0]!.space).toEqual({ type: "sheet", path: "/root" });
  });

  it("keeps a stroke in one window whole, with its id and pen pressure", () => {
    const pieces = splitStroke(stroke([{ x: 10, y: 10, p: 0.2 }, { x: 40, y: 30, p: 0.8 }]), places);
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.stroke).toMatchObject({ id: "s1", points: [{ x: 5, y: 5, p: 0.2 }, { x: 20, y: 15, p: 0.8 }] });
  });

  it("a stroke given whole to one place keeps its id and every point, also those outside it (Qixi Q0088)", () => {
    const p = wholeStroke(stroke([{ x: 210, y: 50, p: 0.4 }, { x: 110, y: 50 }, { x: 30, y: 50 }]), places, "board");
    expect(p).toMatchObject({ key: "board", space: { type: "board" }, stroke: { id: "s1", width: 1, points: [{ x: 25, y: 12.5, p: 0.4 }, { x: 0, y: 12.5 }, { x: -20, y: 12.5 }] } });
  });

  it("an arrow keeps its head on the piece with the tip; the rest is a line", () => {
    const pieces = splitStroke(stroke([{ x: 30, y: 40 }, { x: 250, y: 40 }], { shape: "arrow" }), places);
    expect(pieces.map((p) => [p.key, p.stroke.shape])).toEqual([["sheet", "line"], ["board", "arrow"]]);
    expect(pieces[1]!.stroke.points[1]).toEqual({ x: 35, y: 10 });
  });

  it("rectangles, steps and text go whole to the window their middle is in", () => {
    const rect = splitStroke(stroke([{ x: 80, y: 10 }, { x: 160, y: 60 }], { shape: "rect" }), places);
    expect(rect).toHaveLength(1);
    expect(rect[0]!.key).toBe("board"); // middle at x 120
    expect(rect[0]!.stroke.points[0]).toEqual({ x: -7.5, y: 2.5 }); // the far corner maps outside the board window
    const text = splitStroke(stroke([{ x: 20, y: 20 }], { shape: "text", text: "hot?", size: 16 }), places);
    expect(text[0]!.stroke).toMatchObject({ id: "s1", size: 8, points: [{ x: 10, y: 10 }] });
  });

  it("drops bits in the gap between windows; a stroke in no window goes to the fallback", () => {
    expect(splitStroke(stroke(line({ x: 101, y: 50 }, { x: 108, y: 60 })), places)).toEqual([]);
    const header = splitStroke(stroke(line({ x: 20, y: 250 }, { x: 60, y: 260 })), places, "screen");
    expect(header.map((p) => [p.key, p.stroke.id])).toEqual([["screen", "s1"]]);
  });

  it("a short bit over a window's toolbar between two views is passing through, not a piece", () => {
    // x 100–110 is a toolbar this time (a minor place); a stroke over it from the sheet to the board.
    const withBar: InkPlaces = { ...places, at: (p) => (p.x >= 100 && p.x < 110 && p.y <= 200 ? "bar" : places.at(p)), space: (k) => (k === "bar" ? { type: "panel", panel: "board", view: "board" } : places.space(k)), toSpace: (k, p) => (k === "bar" ? p : places.toSpace(k, p)), pxPerUnit: (k) => (k === "bar" ? 1 : places.pxPerUnit(k)) };
    const s = stroke(line({ x: 20, y: 50 }, { x: 200, y: 50 }));
    expect(splitStroke(s, withBar).map((p) => p.key)).toEqual(["sheet", "bar", "board"]);
    expect(splitStroke(s, withBar, undefined, { minor: (k) => k === "bar" }).map((p) => p.key)).toEqual(["sheet", "board"]);
    // A stroke only over the toolbar still lands there.
    expect(splitStroke(stroke(line({ x: 101, y: 50 }, { x: 108, y: 90 })), withBar, undefined, { minor: (k) => k === "bar" }).map((p) => p.key)).toEqual(["bar"]);
  });

  it("a stroke that leaves a window and comes back is two pieces there", () => {
    const pts = [...line({ x: 50, y: 50 }, { x: 150, y: 50 }, 20), ...line({ x: 150, y: 60 }, { x: 50, y: 60 }, 20)];
    expect(splitStroke(stroke(pts), places).map((p) => p.key)).toEqual(["sheet", "board", "sheet"]);
  });
});

describe("places and anchors (D0107)", () => {
  it("anchors each piece in its place; window ink is kept for the visit, the rest is saved", () => {
    const pts = [{ x: 1, y: 2 }, { x: 5, y: 8 }];
    expect(inkAnchor({ type: "sheet", path: "/r" }, { points: pts })).toEqual({ type: "region", a: { x: 1, y: 2 }, b: { x: 5, y: 8 }, path: "/r" });
    expect(inkAnchor({ type: "pdf", doc: "disk:design:ds/lm317.pdf", page: 3 }, { points: pts })).toEqual({ type: "page", doc: "disk:design:ds/lm317.pdf", page: 3, at: { x: 3, y: 5 } });
    expect(inkAnchor({ type: "panel", panel: "table:bom", view: "table" }, { points: pts })).toEqual({ type: "screen", panel: "table:bom", at: { x: 3, y: 5 } });
    expect(inkLifetime({ type: "pdf", doc: "x", page: 1 })).toBe("persisted");
    expect(inkLifetime({ type: "panel", panel: "p", view: "table" })).toBe("session");
    expect(inkSpaceKey({ type: "pdf", doc: "x.pdf", page: 2 })).toBe("pdf:x.pdf#2");
  });

  it("ink on a 3D view (D0224 §5, D0227): kept with its camera, anchored to the view of the item, named by it", () => {
    const pts = [{ x: 1, y: 2 }, { x: 5, y: 8 }];
    const view: InkSpace = { type: "view", item: "lid", camera: { position: [1.234, 2, 3], target: [0, 0, 0], up: [0, 1, 0] }, size: [640, 480] };
    expect(inkSpaceKey(view)).toBe("view:lid@1.23,2,3,0,0,0");
    expect(inkAnchor(view, { points: pts })).toEqual({ type: "screen", panel: "view:lid", at: { x: 3, y: 5 } });
    expect(inkLifetime(view)).toBe("persisted");
    expect(placeName(view)).toBe("the 3D view of lid");
    expect(placeName({ ...view, title: "the bad enclosure" })).toBe("the 3D view of the bad enclosure");
  });

  it("says which strokes cross from one place into another", () => {
    expect(inkCrossings([{ name: "the top sheet", strokes: [{ id: "a.1" }, { id: "b" }] }, { name: "the board (top side)", strokes: [{ id: "a.2" }] }])).toBe("One stroke goes from the top sheet to the board (top side).");
    expect(inkCrossings([{ name: "the top sheet", strokes: [{ id: "b" }] }])).toBe("");
  });

  it("describes ink on a PDF page by shape, position and the words under it", () => {
    const space: InkSpace = { type: "pdf", doc: "lm317.pdf", name: "lm317.pdf", page: 3 };
    // A loop near the top left of a 600 × 800 page, round the words "Absolute Maximum Ratings".
    const loop = Array.from({ length: 41 }, (_, i) => ({ x: 100 + 60 * Math.cos((i / 40) * 2.1 * Math.PI), y: 100 + 30 * Math.sin((i / 40) * 2.1 * Math.PI) }));
    const d = describePlace(space, [stroke(loop)], { size: { w: 600, h: 800 }, wordsIn: (b) => (b.min.x < 100 && b.max.x > 100 ? ["Absolute  Maximum Ratings"] : []) });
    expect(d.text).toBe(`On page 3 of lm317.pdf: circled "Absolute Maximum Ratings" near the top left.`);
    expect(d.anchors).toEqual([{ type: "page", doc: "lm317.pdf", page: 3, at: expect.objectContaining({ x: expect.closeTo(100, 0) }) }]);
    // No words to read (a 3D view): the shape and where it is.
    const w = describePlace({ type: "panel", panel: "board-3d:board", view: "3d", title: "board in 3D" }, [stroke(line({ x: 500, y: 700 }, { x: 560, y: 760 }), { shape: undefined })], { size: { w: 600, h: 800 } });
    expect(w.text).toBe("On the board in 3D window: drew a line near the bottom right.");
  });

  it("describeInk takes ink from every place, the design's and the others, place by place", () => {
    const project = loadProject(saveProjectV24(new Engine(emptyProject(), host()).state, [])).project;
    const d = describeInk(project, [{ space: { type: "screen" }, strokes: [stroke([{ x: 5, y: 5 }])] }, { space: { type: "panel", panel: "table:bom", view: "table", title: "BOM table" }, strokes: [stroke([{ x: 5, y: 5 }, { x: 5.1, y: 5 }])] }], { itemNets: new Map() });
    expect(d.text).toBe("On the app window: put a dot. On the BOM table window: put a dot.");
  });
});

let n = 0;
const host = () => ({ now: () => "2026-11-18T10:00:00Z", newId: () => `id-${++n}` });
function emptyProject(): Project {
  return {
    schemaVersion: SCHEMA_VERSION, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
}

describe("ink anywhere through the command API, format v10 (D0107, D0013)", () => {
  it("adds ink on a PDF page and over a window; the page's is saved, the window's isn't", () => {
    const e = new Engine(emptyProject(), host());
    const pdf: InkSpace = { type: "pdf", doc: "disk:design:datasheets/lm317.pdf", name: "lm317.pdf", page: 2 };
    const win: InkSpace = { type: "panel", panel: "table:bom", view: "table", title: "BOM table" };
    const add = (space: InkSpace, s: Stroke) => ({ type: "overlay.add", args: { kind: "ink", anchor: inkAnchor(space, s), lifetime: inkLifetime(space), group: "ink", ink: { strokes: [s], space } } });
    const r = e.dispatch(ben, [add(pdf, stroke([{ x: 10, y: 10 }, { x: 30, y: 20 }])), add(win, stroke([{ x: 1, y: 1 }], { id: "s2" }))], { why: "ink" });
    expect(r.created).toHaveLength(2);
    expect(e.state.overlays[r.created[0]!]).toMatchObject({ anchor: { type: "page", page: 2 }, lifetime: "persisted", ink: { space: pdf } });
    expect(e.state.provenance[r.created[1]!]).toMatchObject({ createdBy: ben });
    const back = loadProject(saveProjectV24(e.state, [])).project;
    expect(Object.values(back.overlays).map((o) => o.ink?.space.type)).toEqual(["pdf"]);
    expect(back.schemaVersion).toBe(SCHEMA_VERSION);
  });

  it("loads v9 and v8 saves with ink on a sheet unchanged", () => {
    const e = new Engine(emptyProject(), host());
    const sheet: InkSpace = { type: "sheet", path: "/root" };
    const s = stroke([{ x: 1, y: 1 }, { x: 4, y: 4 }]);
    e.dispatch(ben, { type: "overlay.add", args: { kind: "ink", anchor: inkAnchor(sheet, s), lifetime: "persisted", group: "ink", ink: { strokes: [s], space: sheet } } });
    const files = saveProjectV24(e.state, []);
    for (const v of [9, 8]) {
      const old = { ...files, "project.json": JSON.stringify({ ...JSON.parse(files["project.json"]!), schemaVersion: v }) };
      const back = loadProject(old).project;
      expect(back.schemaVersion).toBe(SCHEMA_VERSION);
      expect(Object.values(back.overlays)[0]).toMatchObject({ anchor: { type: "region", path: "/root" }, ink: { space: sheet, strokes: [{ id: "s1" }] } });
    }
  });
});

describe("ink on a web page in the desktop app's browser tile, format v16 (D0146, D0013)", () => {
  const web: InkSpace = { type: "web", url: "https://www.ti.com/product/LM317", title: "LM317 data sheet" };
  it("is one place per address (without #…), anchored by address and page position, saved with the design", () => {
    expect(inkSpaceKey(web)).toBe(inkSpaceKey({ type: "web", url: "https://www.ti.com/product/LM317#features" }));
    expect(inkSpaceKey(web)).not.toBe(inkSpaceKey({ type: "web", url: "https://www.ti.com/product/LM337" }));
    expect(webInkUrl("https://a.example/p?q=1#x")).toBe("https://a.example/p?q=1");
    expect(inkLifetime(web)).toBe("persisted");
    expect(inkAnchor(web, stroke([{ x: 100, y: 1200 }, { x: 300, y: 1400 }]))).toEqual({ type: "webPage", url: "https://www.ti.com/product/LM317", at: { x: 200, y: 1300 } });
    expect(placeName(web)).toBe('the web page "LM317 data sheet" (https://www.ti.com/product/LM317)');
  });

  it("adds web ink through the command API; it saves, loads, and a v15 save loads unchanged", () => {
    const e = new Engine(emptyProject(), host());
    const s = stroke([{ x: 40, y: 900 }, { x: 160, y: 960 }]);
    const r = e.dispatch(ben, { type: "overlay.add", args: { kind: "ink", anchor: inkAnchor(web, s), lifetime: inkLifetime(web), group: "ink", ink: { strokes: [s], space: web } } }, { why: "ink" });
    expect(e.state.overlays[r.created[0]!]).toMatchObject({ anchor: { type: "webPage" }, lifetime: "persisted", ink: { space: web } });
    const files = saveProjectV24(e.state, []);
    const back = loadProject(files).project;
    expect(Object.values(back.overlays)[0]?.ink).toMatchObject({ space: web, strokes: [{ id: "s1", points: [{ x: 40, y: 900 }, { x: 160, y: 960 }] }] });
    // A v15 save (no web ink could be in one): loads as it was, now v16.
    const sheet: InkSpace = { type: "sheet", path: "/root" };
    const e2 = new Engine(emptyProject(), host());
    e2.dispatch(ben, { type: "overlay.add", args: { kind: "ink", anchor: inkAnchor(sheet, s), lifetime: "persisted", group: "ink", ink: { strokes: [s], space: sheet } } });
    const f2 = saveProjectV24(e2.state, []);
    const v15 = { ...f2, "project.json": JSON.stringify({ ...JSON.parse(f2["project.json"]!), schemaVersion: 15 }) };
    const old = loadProject(v15).project;
    expect(old.schemaVersion).toBe(SCHEMA_VERSION);
    expect(Object.values(old.overlays)[0]?.ink).toMatchObject({ space: sheet });
  });

  it("refuses a web place that isn't an address", () => {
    const e = new Engine(emptyProject(), host());
    const s = stroke([{ x: 1, y: 1 }]);
    expect(() => e.dispatch(ben, { type: "overlay.add", args: { kind: "ink", anchor: { type: "webPage", url: "x", at: { x: 1, y: 1 } }, lifetime: "persisted", group: "ink", ink: { strokes: [s], space: { type: "web", url: "not a url" } } } })).toThrow();
  });

  it("reads the words under ink from the page's words and boxes, and describes it with the address", () => {
    const words = [
      { t: "Absolute", x: 100, y: 1000, w: 60, h: 14 },
      { t: "Maximum", x: 165, y: 1000, w: 60, h: 14 },
      { t: "Ratings", x: 230, y: 1001, w: 50, h: 14 },
      { t: "Vin", x: 100, y: 1030, w: 20, h: 14 },
      { t: "40 V", x: 300, y: 1030, w: 30, h: 14 },
      { t: "elsewhere", x: 100, y: 3000, w: 60, h: 14 },
    ];
    expect(wordsInBox(words, { min: { x: 90, y: 990 }, max: { x: 290, y: 1050 } })).toEqual(["Absolute Maximum Ratings", "Vin"]);
    const loop = stroke(Array.from({ length: 25 }, (_, i) => ({ x: 190 + 100 * Math.cos((i / 24) * 2 * Math.PI), y: 1010 + 20 * Math.sin((i / 24) * 2 * Math.PI) })));
    const d = describePlace(web, [loop], { name: placeName(web), size: { w: 1200, h: 6000 }, wordsIn: (b) => wordsInBox(words, b) });
    expect(d.text).toContain('On the web page "LM317 data sheet" (https://www.ti.com/product/LM317): circled "Absolute Maximum Ratings"');
    expect(d.anchors[0]).toMatchObject({ type: "webPage", url: "https://www.ti.com/product/LM317" });
  });
});
