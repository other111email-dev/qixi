/**
 * Pins as click targets and their ends on the symbol (batch 18 item 10, D0385; batch 19 item 5, D0390: no type
 * markers, KiCad's dangling circle, squares by setting).
 * Plain code, sheet millimetres.
 *
 * - **Hit test**, from KiCad 9.0.8 eeschema/sch_pin.cpp SCH_PIN::HitTest(const VECTOR2I&, int): the pin is hit
 *   inside its bounding box grown by the accuracy, with a floor of a quarter of the pin symbol size. Here the box is
 *   the pin's line plus its end square only, not its name and number (they sit inside or along the body, where a click
 *   should still pick the part): FITTED. The end wins over the line, and the nearest end over a farther one.
 * - **End square**: half its side is KiCad's TARGET_PIN_RADIUS (eeschema/sch_pin.h, 15 mil), the radius KiCad draws
 *   its dangling-pin target with (sch_painter.cpp SCH_PAINTER::drawPinDanglingIndicator); a square instead of a circle
 *   on a connected end, as Cadence Virtuoso draws pin ends (Ben, 2026-11-28); KiCad's circle on a dangling one.
 * - **Type names** as KiCad's property list (sch_pin.cpp, ENUM_MAP<ELECTRICAL_PINTYPE> in the SCH_PIN_DESC
 *   registration), except "Unconnected" said as "not connected" and "Free" as KiCad's file token "free". Shown on the
 *   pin card only; on the sheet, only KiCad's cross on a not-connected pin.
 */
import { BoxGrid, placedLibPins, type PinType, type Project } from "@zhinu/core";
import type { Scene } from "@zhinu/render";

type Pt = { x: number; y: number };

/** KiCad's TARGET_PIN_RADIUS (eeschema/sch_pin.h): 15 mil. */
export const TARGET_PIN_RADIUS = 15 * 0.0254;

/** One pin drawn on the sheet: `end` is where wires connect, `root` where it meets the body. */
export interface ScenePin {
  /** The part's uuid. */
  id: string;
  pin: string;
  name: string;
  type: PinType;
  /** The part's designator on this sheet ("R1"), or "" when it has none. */
  ref: string;
  end: Pt;
  root: Pt;
  /** A pin of length 0 (D0507): only its square, always drawn. */
  stub?: boolean;
}

/** A pin's selection id: the part's uuid and the pin number. */
export const pinKey = (id: string, pin: string) => `${id}:${pin}`;
/** The part's uuid and pin number of a selection id made by pinKey (pin numbers may hold ":"; uuids don't). */
export function parsePinKey(key: string): { id: string; pin: string } | undefined {
  const i = key.indexOf(":");
  return i > 0 ? { id: key.slice(0, i), pin: key.slice(i + 1) } : undefined;
}

/** KiCad's words for each type (sch_pin.cpp ENUM_MAP<ELECTRICAL_PINTYPE>), lower case as Zhinü writes them. */
export const PIN_TYPE_WORDS: Record<PinType, string> = {
  input: "input",
  output: "output",
  bidirectional: "bidirectional",
  tri_state: "tri-state",
  passive: "passive",
  free: "free",
  unspecified: "unspecified",
  power_in: "power input",
  power_out: "power output",
  open_collector: "open collector",
  open_emitter: "open emitter",
  no_connect: "not connected",
};

/**
 * The pins drawn on this scene: each shown pin's line, and (batch 32 g3, D0507) each shown pin of length 0 on a part
 * that isn't a power symbol, as a `stub` whose end and root are its point: its square is its click target and is
 * always drawn (a pin with no stick is never invisible, whatever Pin ends says). Hidden pins aren't targets.
 */
export function scenePins(scene: Scene, project: Project): ScenePin[] {
  const doc = project.sheets[scene.file];
  if (!doc) return [];
  const syms = new Map(doc.symbols.map((s) => [s.uuid, s]));
  const out: ScenePin[] = [];
  for (const q of scene.prims) {
    if (q.t !== "line" || q.role !== "pin" || !q.ref || q.ref.pin === undefined || q.pts.length < 2) continue;
    const s = syms.get(q.ref.id);
    if (!s) continue; // inside an exploded box: another sheet's part (view-only, D0081)
    const ann = s.annotations.find((a) => a.path === scene.path);
    const lp = doc.libSymbols[s.libId]?.pins.find((p) => p.number === q.ref!.pin && (p.unit === 0 || p.unit === (ann?.unit ?? s.unit)));
    out.push({ id: s.uuid, pin: q.ref.pin, name: lp?.name && lp.name !== "~" ? lp.name : "", type: lp?.type ?? "unspecified", ref: ann?.reference ?? s.fields["Reference"] ?? "", end: q.pts[0]!, root: q.pts[1]! });
  }
  // Pins of length 0 (D0507): KiCad draws no line for them (sch_painter.cpp draws the pin's line from its position
  // over GetLength()), so they come from the part's library pins at their placed points.
  const drawn = new Set(scene.prims.flatMap((q) => (q.ref?.kind === "symbol" || q.ref?.kind === "pin" ? [q.ref.id] : [])));
  for (const s of doc.symbols) {
    const lib = doc.libSymbols[s.libId];
    if (!lib || lib.power !== "none" || !drawn.has(s.uuid)) continue;
    const ann = s.annotations.find((a) => a.path === scene.path);
    const ref = ann?.reference ?? s.fields["Reference"] ?? "";
    if (ref.startsWith("#")) continue;
    for (const { pin, at } of placedLibPins(lib, { ...s, unit: ann?.unit ?? s.unit })) {
      if (pin.length > 0 || pin.hidden) continue;
      out.push({ id: s.uuid, pin: pin.number, name: pin.name && pin.name !== "~" ? pin.name : "", type: pin.type, ref, end: at, root: at, stub: true });
    }
  }
  return out;
}

/**
 * The pins on the instances drawn on this scene (batch 25 c19, D0455): a sub-sheet box's pins (KiCad's sheet pins), as
 * ScenePins so their ends get the same marks as a part's (D0390, D0452 §4: "pins on an instance get the square").
 * `id` is the box's uuid, `pin` and `name` the pin's name, `ref` the box's name ("Board_B", so "Board_B.OUT"), `end`
 * where wires connect (the shape's point on the box edge), `root` the shape's far end inside the box. Their type is
 * "unspecified": a sheet pin's shape (input, output…) stays its own marker and is never "not connected".
 * KiCad 9.0.8 eeschema/sch_painter.cpp SCH_PAINTER::draw(const SCH_SHEET*) draws each SCH_SHEET_PIN as an
 * SCH_HIERLABEL, whose draw puts drawDanglingIndicator at GetTextPos() when IsDangling() and nothing when connected;
 * Zhinü instead draws KiCad's pin circle when dangling and the Virtuoso square when connected, as for a part's pins.
 * Pins of boxes inside an exploded box are another sheet's (view-only, D0081) and left out, as scenePins does.
 */
export function sceneSheetPins(scene: Scene, project: Project): ScenePin[] {
  const doc = project.sheets[scene.file];
  if (!doc) return [];
  const boxes = new Map(doc.sheets.map((s) => [s.uuid, s]));
  const out: ScenePin[] = [];
  for (const q of scene.prims) {
    if (q.t !== "line" || q.role !== "sheetPin" || !q.ref || q.ref.pin === undefined || q.pts.length < 3) continue;
    const box = boxes.get(q.ref.id);
    if (!box || !box.pins.some((p) => p.name === q.ref!.pin)) continue;
    out.push({ id: box.uuid, pin: q.ref.pin, name: q.ref.pin, type: "unspecified", ref: box.name, end: q.pts[0]!, root: q.pts[2]! });
  }
  return out;
}

const segDist = (p: Pt, a: Pt, b: Pt) => {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

/** The pin's root, moved into the body so the stick is at least `min` mm long (short pins stay clickable, D0390). */
function stickRoot(q: ScenePin, min: number): Pt {
  const len = Math.hypot(q.root.x - q.end.x, q.root.y - q.end.y);
  if (!len || len >= min) return q.root;
  const k = min / len;
  return { x: q.end.x + (q.root.x - q.end.x) * k, y: q.end.y + (q.root.y - q.end.y) * k };
}

/**
 * The pin under `p` (sheet mm), `slack` mm of reach at the zoom shown. The end square (TARGET_PIN_RADIUS + slack)
 * comes first, then the pin's line (slack, KiCad's accuracy); the nearest wins. Power symbols' pins are left to
 * their symbol (a #PWR is picked whole). `endsOnly`: only the end squares (a click on a wire picks the pin only at
 * the pin's end square, where the wire ends on it; FITTED, as Virtuoso's pin squares sit over the wire end).
 */
export function pinAt(pins: ScenePin[], p: Pt, slack: number, opts: { endsOnly?: boolean; minLen?: number } = {}): ScenePin | undefined {
  let best: { pin: ScenePin; d: number } | undefined;
  for (const q of pins) {
    if (q.ref.startsWith("#")) continue;
    const de = Math.max(Math.abs(p.x - q.end.x), Math.abs(p.y - q.end.y)); // a square
    const dl = opts.endsOnly ? Infinity : segDist(p, q.end, stickRoot(q, opts.minLen ?? 0));
    const d = de <= TARGET_PIN_RADIUS + slack ? de * 0.5 : dl <= slack ? dl + slack : undefined;
    if (d !== undefined && (!best || d < best.d)) best = { pin: q, d };
  }
  return best?.pin;
}

/**
 * KiCad's cross on a not-connected pin's end (sch_painter.cpp SCH_PAINTER::draw(SCH_PIN), PT_NC: two lines of
 * ±TARGET_PIN_RADIUS through the end). The only pin-type mark drawn on the sheet: the arrows of D0385 are gone (D0390;
 * the type is on the pin card).
 */
export function ncCross(end: Pt): Pt[][] {
  const r = TARGET_PIN_RADIUS;
  return [[{ x: end.x - r, y: end.y - r }, { x: end.x + r, y: end.y + r }], [{ x: end.x + r, y: end.y - r }, { x: end.x - r, y: end.y + r }]];
}

/** How a person wants connected pin ends drawn (D0390): "always" squares, on "hover" and selection, or "off" (default). */
export type PinEnds = "always" | "hover" | "off";
/** The stored preference as one of the three; D0385's "selected" reads as "hover", nothing as "off". */
export const pinEnds = (v: string | undefined): PinEnds => (v === "always" ? "always" : v === "hover" || v === "selected" ? "hover" : "off");

type Seg = { a: Pt; b: Pt };
const near = (p: Pt, q: Pt) => Math.abs(p.x - q.x) < 1e-3 && Math.abs(p.y - q.y) < 1e-3;

/**
 * Pins whose end touches nothing: no wire (end or along it), label, no-connect flag, junction or another pin's end
 * (KiCad's dangling test, sch_pin.cpp SCH_PIN::IsDangling / SCH_ITEM::UpdateDanglingState: a pin is dangling until
 * an item's connection point is at its end). A wire passing through the end counts (FITTED: KiCad breaks the wire
 * there when the pin is placed, so the end is a wire end). Pins of type not-connected are never dangling.
 * `allEnds`: every pin on the sheet (power symbols' zero-length pins too, which aren't ScenePins).
 * Returns pinKey()s; `flagged`: the ends under a no-connect flag (they draw only the ×).
 */
export function pinEndStates(pins: ScenePin[], doc: { wires: Seg[]; labels: { at: Pt }[]; noConnects: Pt[]; junctions: Pt[]; busEntries?: { at: Pt; size: Pt }[] }, allEnds: { id: string; pin: string; at: Pt }[] = []): { dangling: Set<string>; flagged: Set<string> } {
  const dangling = new Set<string>(), flagged = new Set<string>();
  // Everything in a grid (e15, D0487): each pin looks only at what is near its end, not at the whole sheet.
  const e = 1e-3;
  const box = (a: Pt, b: Pt = a) => ({ min: { x: Math.min(a.x, b.x) - e, y: Math.min(a.y, b.y) - e }, max: { x: Math.max(a.x, b.x) + e, y: Math.max(a.y, b.y) + e } });
  const wires = new BoxGrid<Seg>(2.54), points = new BoxGrid<Pt>(2.54), flags = new BoxGrid<Pt>(2.54), others = new BoxGrid<ScenePin>(2.54), ends = new BoxGrid<{ id: string; pin: string; at: Pt }>(2.54);
  for (const w of doc.wires) wires.add(box(w.a, w.b), w);
  for (const n of doc.noConnects) flags.add(box(n), n);
  for (const l of doc.labels) points.add(box(l.at), l.at);
  for (const j of doc.junctions) points.add(box(j), j);
  for (const b of doc.busEntries ?? []) {
    const end = { x: b.at.x + b.size.x, y: b.at.y + b.size.y };
    points.add(box(end), end);
  }
  for (const q of pins) others.add(box(q.end), q);
  for (const q of allEnds) ends.add(box(q.at), q);
  for (const p of pins) {
    const k = pinKey(p.id, p.pin);
    const here = box(p.end);
    if (flags.query(here).some((n) => near(n, p.end))) {
      flagged.add(k);
      continue;
    }
    if (p.type === "no_connect") continue;
    const touched =
      wires.query(here).some((w) => segDist(p.end, w.a, w.b) < 1e-3) ||
      points.query(here).some((q) => near(q, p.end)) ||
      others.query(here).some((q) => q !== p && near(q.end, p.end)) ||
      ends.query(here).some((q) => (q.id !== p.id || q.pin !== p.pin) && near(q.at, p.end));
    if (!touched) dangling.add(k);
  }
  return { dangling, flagged };
}

export interface PinMarkStyle {
  /** Connected ends' squares (Virtuoso-style targets). */
  square: string;
  /** A selected pin's square and line. */
  selected: string;
  /** Dangling ends' circles. */
  dangling: string;
}

type View = { scale: number; ox: number; oy: number };

export interface PinMarkShow {
  /** Connected ends that get a square. */
  squares: (p: ScenePin) => boolean;
  dangling: Set<string>;
  /** Ends under a no-connect flag: nothing of ours (the flag's × is drawn by the sheet). */
  flagged: Set<string>;
  selected: Set<string>;
}

/** What each pin's end shows: "nc" (KiCad's cross), "circle" (dangling), "square" (connected, shown), or nothing. */
function endMark(p: ScenePin, show: PinMarkShow): "nc" | "circle" | "square" | undefined {
  const k = pinKey(p.id, p.pin);
  if (show.flagged.has(k)) return undefined;
  if (p.type === "no_connect") return "nc";
  // A pin with no stick always shows its square (D0507), dangling or not, whatever Pin ends says: it is all there is of it.
  if (p.stub) return "square";
  if (show.dangling.has(k)) return "circle";
  return show.squares(p) || show.selected.has(k) ? "square" : undefined;
}

/**
 * Pin ends (D0390): KiCad's dangling circle on an unconnected end whatever the setting (sch_painter.cpp
 * SCH_PAINTER::drawPinDanglingIndicator, radius TARGET_PIN_RADIUS), a square on a connected end where `squares` says
 * so, KiCad's cross on a not-connected pin. Selected pins get their line drawn over in the selection colour and a
 * filled square. Marks stay at least 5 px across so they can be hit when zoomed out.
 */
export function drawPinMarks(ctx: CanvasRenderingContext2D, v: View, pins: ScenePin[], show: PinMarkShow, style: PinMarkStyle): void {
  const S = (p: Pt) => ({ x: p.x * v.scale + v.ox, y: p.y * v.scale + v.oy });
  ctx.save();
  ctx.lineJoin = "round";
  for (const p of pins) {
    const sel = show.selected.has(pinKey(p.id, p.pin));
    const mark = endMark(p, show);
    const e = S(p.end), h = Math.max(2.5, TARGET_PIN_RADIUS * v.scale);
    if (sel) {
      const r = S(p.root);
      ctx.strokeStyle = style.selected;
      ctx.lineWidth = Math.max(2, 0.3 * v.scale);
      ctx.beginPath();
      ctx.moveTo(e.x, e.y);
      ctx.lineTo(r.x, r.y);
      ctx.stroke();
    }
    if (mark === "nc") {
      ctx.strokeStyle = sel ? style.selected : style.square;
      ctx.lineWidth = Math.max(1, 0.15 * v.scale);
      for (const l of ncCross(p.end)) {
        ctx.beginPath();
        ctx.moveTo(S(l[0]!).x, S(l[0]!).y);
        ctx.lineTo(S(l[1]!).x, S(l[1]!).y);
        ctx.stroke();
      }
    } else if (mark === "circle") {
      ctx.strokeStyle = sel ? style.selected : style.dangling;
      ctx.lineWidth = Math.max(1, 0.15 * v.scale);
      ctx.beginPath();
      ctx.arc(e.x, e.y, h, 0, Math.PI * 2);
      ctx.stroke();
    } else if (mark === "square") {
      ctx.fillStyle = sel ? style.selected : style.square;
      ctx.globalAlpha = sel ? 1 : 0.85;
      ctx.fillRect(e.x - h, e.y - h, 2 * h, 2 * h);
      ctx.globalAlpha = 1;
    }
  }
  ctx.restore();
}

/** What the canvas says it drew, for tests and tools: "R1.1:square" (or circle, nc) per pin with an end mark. */
export function pinMarksAttr(pins: ScenePin[], show: PinMarkShow): string {
  return pins
    .flatMap((p) => {
      const m = endMark(p, show);
      return m ? [`${p.ref}.${p.pin}:${m}`] : [];
    })
    .join(" ");
}
