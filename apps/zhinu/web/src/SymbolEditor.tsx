/**
 * The symbol editor's drawing (D0166 §5, D0233; rebuilt in batch 32 g3, D0507). Ben, 2026-12-10: "why pin so
 * complicated? for text, why can't just click and have text box? drawing tool already does that. can you try reusing
 * drawing tool stuff, and just add option for pins? refdes, or maybe a name thing...". It edits a library symbol
 * (library mm, y up, as KiCad's) through core symbol-edit.ts's typed edits, so undo / redo walk a history of states the
 * same edits made (D0004) and the window, Add a part's Make symbol and tests share one model.
 *
 * - **Tools:** the Draw toolbar's chips (workbench DrawTools: Select, the Shapes menu with Line / Rectangle / Circle /
 *   Arc, Text: click, type, Enter), then Pin, Reference and Name. Keys V, R (shapes), T, P.
 * - **Pins** (Ben: "the reason why i prefer just the red square for pin because it gives you flexibility to not have
 *   to draw the sticks"): stored as KiCad's pin (a point with a straight stick of length ≥ 0), edited as Virtuoso's.
 *   Pin drops only a square (length 0), on an edge or inside the box; a small box takes name, Tab, number, Enter (the
 *   next free number offered; the next pin's square is offered one grid step on). Dragging out of a square draws its
 *   stick (snapped to the four directions; back into the square removes it). Dragging the stick or the name moves the
 *   pin. The pin card: Name, Number, Kind (guessed, never asked up front), Stick.
 * - **Reference and Name** (the Value field) are text placed and dragged like Text; their places are kept (`fieldAt`,
 *   library format v6). Double-click one to change its words.
 * - Right-click on the canvas: Paste pins… (D0233's "pin table in, box out"), Add a unit, Fit.
 * - Grid 1.27 mm (Alt: 0.254 mm). Wheel zooms around the pointer; middle-drag or Space-drag pans.
 */
import { FILL_COLOURS, parseMembers, type CellPin, defaultFieldAt, type DrawnShape, guessPinType, type LibGraphic, type LibPin, type LibSymbol, nextPinNumber, parsePinTable, PIN_TYPES, pinAngleAt, pinRoot, pinStickTo, type PinType, type SymbolEdit, symbolEdit, symbolFromPinTable, type SymbolHistory, type SymbolItem, symbolRedo, symbolUndo, unitName } from "@zhinu/core";
import { DrawTools } from "@qixi/workbench";
import { useEffect, useMemo, useRef, useState } from "react";

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
/** The default drawing area, mm: ±22.86 across, ±15.24 up and down. */
const W = 22.86, H = 15.24;
/** A pin's square, mm: about Virtuoso's red pin square at the symbol grid's scale. */
const SQ = 0.9;

type Shape = "line" | "rect" | "circle" | "arc";
type Tool = "select" | Shape | "text" | "pin" | "reference" | "name" | "fill";
/** The Fill tool's colour (D0508): the theme's part colour, none (outline only), or a colour of the symbol's own. */
type FillPick = { kind: "default" } | { kind: "none" } | { kind: "color"; color: string; name?: string };
const RECENT_KEY = "zhinu.symbolFill.recent";
const readRecent = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(x)).slice(0, 6) : [];
  } catch {
    return [];
  }
};
/** Shapes the bucket fills: rectangles, circles, and lines that close on themselves (KiCad fills those). */
const closedShape = (g: LibGraphic) => g.kind === "rect" || g.kind === "circle" || ((g.kind === "polyline" || g.kind === "bezier") && g.pts.length > 2 && g.pts[0]!.x === g.pts.at(-1)!.x && g.pts[0]!.y === g.pts.at(-1)!.y);
/** What a swatch shows for a fill. */
const swatchStyle = (f: FillPick) => (f.kind === "color" ? { background: f.color } : f.kind === "default" ? { background: "var(--sym-fill, color-mix(in srgb, var(--accent) 10%, transparent))" } : {});
const SHAPES: { tool: Shape; label: string }[] = [
  { tool: "line", label: "Line" },
  { tool: "rect", label: "Rectangle" },
  { tool: "circle", label: "Circle" },
  { tool: "arc", label: "Arc" },
];
/** The fields placed with Reference and Name (Name is KiCad's Value field). */
const FIELD_OF: Record<"reference" | "name", string> = { reference: "Reference", name: "Value" };
const KIND_CHIPS: [PinType, string][] = [["input", "Input"], ["output", "Output"], ["power_in", "Power"]];
const DIR_WORD: Record<number, string> = { 0: "left", 180: "right", 90: "down", 270: "up" };
type Pt = { x: number; y: number };
const key = (i: SymbolItem) => `${i.kind}${i.index}`;

/** A graphic's points (for box selection and its outline). */
function pointsOf(g: LibGraphic): Pt[] {
  switch (g.kind) {
    case "polyline": case "bezier": return g.pts;
    case "rect": return [g.a, g.b];
    case "circle": return [{ x: g.center.x - g.radius, y: g.center.y - g.radius }, { x: g.center.x + g.radius, y: g.center.y + g.radius }];
    case "arc": return [g.start, g.mid, g.end];
    case "text": return [g.at];
  }
}

/** An SVG path for the arc through three points (library mm; drawn with y flipped). */
function arcPath(s: Pt, m: Pt, e: Pt): string {
  const [a, b, c] = [s, m, e].map((p) => ({ x: p.x, y: -p.y })) as [Pt, Pt, Pt];
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-9) return `M${a.x},${a.y} L${c.x},${c.y}`;
  const ux = ((a.x ** 2 + a.y ** 2) * (b.y - c.y) + (b.x ** 2 + b.y ** 2) * (c.y - a.y) + (c.x ** 2 + c.y ** 2) * (a.y - b.y)) / d;
  const uy = ((a.x ** 2 + a.y ** 2) * (c.x - b.x) + (b.x ** 2 + b.y ** 2) * (a.x - c.x) + (c.x ** 2 + c.y ** 2) * (b.x - a.x)) / d;
  const r = Math.hypot(a.x - ux, a.y - uy);
  const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const ang = (p: Pt) => Math.atan2(p.y - uy, p.x - ux);
  let sweep = ang(c) - ang(a);
  if (cross > 0) { if (sweep < 0) sweep += 2 * Math.PI; } else if (sweep > 0) sweep -= 2 * Math.PI;
  return `M${a.x},${a.y} A${r},${r} 0 ${Math.abs(sweep) > Math.PI ? 1 : 0} ${cross > 0 ? 1 : 0} ${c.x},${c.y}`;
}

/** The arc's middle point for a drag from a to b: half a circle, bulging to the drag's left. */
const arcMid = (a: Pt, b: Pt): Pt => ({ x: r4((a.x + b.x) / 2 - (b.y - a.y) / 2), y: r4((a.y + b.y) / 2 + (b.x - a.x) / 2) });

export const newPin = (sym: LibSymbol, at: Pt, name: string, number: string, unit: number, type: PinType): LibPin =>
  ({ number, name, type, at, angle: pinAngleAt(sym, at), length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit, bodyStyle: 1 });

/** Where the next pin's square is offered after one is added: one grid step on along the edge it sits on. */
function nextSpot(sym: LibSymbol, p: LibPin): Pt {
  const vertical = p.angle === 0 || p.angle === 180 || pinAngleAt(sym, p.at) === 0 || pinAngleAt(sym, p.at) === 180;
  return vertical ? { x: p.at.x, y: r4(p.at.y - 2.54) } : { x: r4(p.at.x + 2.54), y: p.at.y };
}

export interface SymbolEditorProps {
  value: SymbolHistory;
  onChange(h: SymbolHistory): void;
  /** Add a part's small drawing (D0166): no card, no menu, no units. */
  compact?: boolean;
  /** The pins the cell's schematic exposes (D0507): their kinds are the guess for a pin of the same name. */
  schematicPins?: readonly CellPin[];
}

export function SymbolEditor({ value, onChange, compact, schematicPins }: SymbolEditorProps) {
  const sym = value.now;
  const svg = useRef<SVGSVGElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [tool, setTool] = useState<Tool>(compact ? "rect" : "select");
  const [lastShape, setLastShape] = useState<Shape>("rect");
  const [menu, setMenu] = useState(false);
  const [unit, setUnit] = useState(sym.unitCount > 1 ? 1 : 0);
  const [sel, setSel] = useState<SymbolItem[]>([]);
  const [clip, setClip] = useState<SymbolItem[]>([]);
  const [view, setView] = useState({ x: -W, y: -H, w: 2 * W, h: 2 * H });
  const [drag, setDrag] = useState<{ kind: "draw" | "box" | "move" | "pan" | "stick" | "field"; a: Pt; b: Pt; screen?: Pt; pin?: number; field?: string; moved?: boolean }>();
  /** Typing at a point: a Text's words, or a new pin's name and number. */
  const [typing, setTyping] = useState<{ kind: "text"; at: Pt; text: string } | { kind: "pin"; at: Pt; name: string; number: string } | { kind: "field"; name: string; at: Pt; text: string }>();
  /** The next pin's square, offered one grid step on after Enter. */
  const [offer, setOffer] = useState<Pt>();
  const [ctx, setCtx] = useState<{ x: number; y: number }>();
  const [paste, setPaste] = useState<string>();
  const [fillPick, setFillPick] = useState<FillPick>({ kind: "color", color: FILL_COLOURS.bus, name: "Bus" });
  const [palette, setPalette] = useState(false);
  const [recent, setRecent] = useState<string[]>(readRecent);
  const [hex, setHex] = useState("");
  const takeColour = (color: string, name?: string) => {
    setFillPick({ kind: "color", color, ...(name ? { name } : {}) });
    if (!name) {
      const next = [color, ...recent.filter((c) => c !== color)].slice(0, 6);
      setRecent(next);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {
        /* a private window: recent colours for this window only */
      }
    }
  };
  /** The bucket: a closed shape takes the Fill colour, one undo step. */
  const fillShape = (i: number, e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const g = sym.graphics[i]!;
    if (!closedShape(g)) return;
    const { fillColor: _old, ...rest } = g;
    const next: LibGraphic = fillPick.kind === "color" ? { ...rest, fill: "color", fillColor: fillPick.color } : { ...rest, fill: fillPick.kind === "none" ? "none" : "background" };
    run({ op: "setGraphic", index: i, graphic: next });
  };
  const fine = useRef(false);
  const space = useRef(false);
  const numberBox = useRef<HTMLInputElement>(null);
  const run = (e: SymbolEdit) => onChange(symbolEdit(value, e));
  const pick1 = (t: Tool) => (setTool(t), setMenu(false), setTyping(undefined), setOffer(undefined), SHAPES.some((s) => s.tool === t) && setLastShape(t as Shape));
  const snapV = (v: number) => {
    const g = fine.current ? 0.254 : 1.27;
    return r4(Math.round(v / g) * g);
  };
  /** Pointer → library mm (y up), snapped. */
  const toMm = (e: { clientX: number; clientY: number }, snapped = true): Pt => {
    const m = svg.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return snapped ? { x: snapV(p.x), y: snapV(-p.y) } : { x: p.x, y: -p.y };
  };
  /** Library mm → pixels in the editor's frame (for the boxes typed into and the card). */
  const toPx = (p: Pt): Pt => {
    const m = svg.current?.getScreenCTM();
    const r = wrap.current?.getBoundingClientRect();
    if (!m || !r) return { x: 0, y: 0 };
    const q = new DOMPoint(p.x, -p.y).matrixTransform(m);
    return { x: q.x - r.left, y: q.y - r.top };
  };
  const unitOk = (u: number) => u === 0 || unit === 0 || u === unit;
  const hint = (name: string) => schematicPins?.find((p) => p.name === name)?.type;
  const places = { ...defaultFieldAt(sym), ...sym.fieldAt };

  // Keys: tools, undo / redo, delete, copy / paste / duplicate, Alt for the fine grid, Space to pan.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      fine.current = e.altKey;
      if (e.key === " ") space.current = true;
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select") || !wrap.current?.matches(":hover, :focus-within")) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") (e.preventDefault(), onChange(e.shiftKey ? symbolRedo(value) : symbolUndo(value)), setSel([]));
      else if (mod && e.key.toLowerCase() === "y") (e.preventDefault(), onChange(symbolRedo(value)));
      else if ((e.key === "Delete" || e.key === "Backspace") && sel.length) (e.preventDefault(), run({ op: "delete", items: sel }), setSel([]));
      else if (mod && e.key.toLowerCase() === "c" && sel.length) (e.preventDefault(), setClip(sel));
      else if (mod && e.key.toLowerCase() === "v" && clip.length) (e.preventDefault(), run({ op: "duplicate", items: clip, dx: 2.54, dy: -2.54 }));
      else if (mod && e.key.toLowerCase() === "d" && sel.length) (e.preventDefault(), run({ op: "duplicate", items: sel, dx: 2.54, dy: -2.54 }));
      else if (e.key === "Escape") (setSel([]), setOffer(undefined), setCtx(undefined));
      else if (!mod && !e.altKey && e.key.length === 1) {
        const k = e.key.toLowerCase();
        if (k === "v") pick1("select");
        else if (k === "r") (pick1(lastShape), setMenu(true));
        else if (k === "t") pick1("text");
        else if (k === "p") pick1("pin");
        else if (k === "f" && !compact) pick1("fill");
      }
    };
    const up = (e: KeyboardEvent) => {
      fine.current = e.altKey;
      if (e.key === " ") space.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => (window.removeEventListener("keydown", down), window.removeEventListener("keyup", up));
  });

  /** A pin's or a drawing's pointer-down in Select: pick it, and drag to move. */
  const pick = (item: SymbolItem, e: React.PointerEvent) => {
    if (tool !== "select") return;
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault(); // no text selection or native drag, which would cancel the pointer
    const on = sel.some((x) => key(x) === key(item));
    const next = e.shiftKey ? (on ? sel.filter((x) => key(x) !== key(item)) : [...sel, item]) : on ? sel : [item];
    setSel(next);
    wrap.current?.setPointerCapture?.(e.pointerId);
    const p = toMm(e);
    setDrag({ kind: "move", a: p, b: p });
  };
  /** A pin's square: dragging out of it draws its stick (Select or Pin); a click picks the pin. */
  const square = (i: number, e: React.PointerEvent) => {
    if (tool !== "select" && tool !== "pin") return;
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault(); // no text selection or native drag, which would cancel the pointer
    wrap.current?.setPointerCapture?.(e.pointerId);
    const p = toMm(e);
    setDrag({ kind: "stick", a: p, b: p, pin: i });
  };
  /** Reference or Name: drag to move; double-click to change its words. */
  const field = (name: string, e: React.PointerEvent) => {
    if (tool !== "select") return;
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault(); // no text selection or native drag, which would cancel the pointer
    wrap.current?.setPointerCapture?.(e.pointerId);
    const p = toMm(e);
    setDrag({ kind: "field", a: p, b: p, field: name });
  };
  const down = (e: React.PointerEvent) => {
    fine.current = e.altKey;
    setCtx(undefined);
    if (e.button === 2) return;
    if (e.button === 1 || space.current) {
      wrap.current?.setPointerCapture?.(e.pointerId);
      return setDrag({ kind: "pan", a: toMm(e, false), b: toMm(e, false), screen: { x: e.clientX, y: e.clientY } });
    }
    const p = toMm(e);
    // No text selection or native drag (either cancels the pointer mid-drag); the box typed into takes the focus.
    e.preventDefault();
    if (tool === "pin") {
      const at = offer && Math.hypot(offer.x - p.x, offer.y - p.y) < 1 ? offer : p;
      setOffer(undefined);
      return setTyping({ kind: "pin", at, name: "", number: nextPinNumber(sym.pins) });
    }
    if (tool === "text") return setTyping({ kind: "text", at: p, text: "" });
    if (tool === "reference" || tool === "name") {
      run({ op: "placeField", name: FIELD_OF[tool], at: p });
      return pick1("select");
    }
    wrap.current?.setPointerCapture?.(e.pointerId);
    if (tool === "select") setSel([]);
    setDrag({ kind: tool === "select" ? "box" : "draw", a: p, b: p });
  };
  const move = (e: React.PointerEvent) => {
    fine.current = e.altKey;
    if (!drag) return;
    if (drag.kind === "pan" && drag.screen) {
      const k = view.w / svg.current!.getBoundingClientRect().width;
      setView((v) => ({ ...v, x: v.x - (e.clientX - drag.screen!.x) * k, y: v.y - (e.clientY - drag.screen!.y) * k }));
      return setDrag({ ...drag, screen: { x: e.clientX, y: e.clientY } });
    }
    const b = toMm(e);
    setDrag({ ...drag, b, moved: drag.moved || b.x !== drag.a.x || b.y !== drag.a.y });
  };
  const up = () => {
    if (!drag) return;
    const { a, b, kind } = drag;
    setDrag(undefined);
    if (kind === "pan") return;
    if (kind === "stick") {
      const i = drag.pin!;
      if (!drag.moved) return setSel([{ kind: "pin", index: i }]);
      setSel([{ kind: "pin", index: i }]);
      return run({ op: "stick", index: i, to: b });
    }
    if (kind === "field") {
      const f = places[drag.field!]!;
      return drag.moved ? run({ op: "placeField", name: drag.field!, at: { x: f.at.x + b.x - a.x, y: f.at.y + b.y - a.y } }) : undefined;
    }
    if (kind === "move") return (a.x !== b.x || a.y !== b.y) && sel.length ? run({ op: "move", items: sel, dx: r4(b.x - a.x), dy: r4(b.y - a.y) }) : undefined;
    if (kind === "box") {
      const [x0, x1, y0, y1] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
      const inside = (p: Pt) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
      return setSel([
        ...sym.pins.flatMap((p, i) => (unitOk(p.unit) && inside(p.at) ? [{ kind: "pin" as const, index: i }] : [])),
        ...sym.graphics.flatMap((g, i) => (unitOk(g.unit) && pointsOf(g).every(inside) ? [{ kind: "graphic" as const, index: i }] : [])),
      ]);
    }
    if (a.x === b.x && a.y === b.y) return;
    const base = { unit, bodyStyle: 1, width: 0.254 } as const;
    if (tool === "rect") run({ op: "addGraphic", graphic: { kind: "rect", a, b, ...base, fill: "background" } });
    else if (tool === "line") run({ op: "addGraphic", graphic: { kind: "polyline", pts: [a, b], ...base, fill: "none" } });
    else if (tool === "circle") run({ op: "addGraphic", graphic: { kind: "circle", center: a, radius: r4(Math.hypot(b.x - a.x, b.y - a.y)), ...base, fill: "none" } });
    else if (tool === "arc") run({ op: "addGraphic", graphic: { kind: "arc", start: a, mid: arcMid(a, b), end: b, ...base, fill: "none" } });
  };
  const wheel = (e: React.WheelEvent) => {
    const p = toMm(e, false);
    const k = e.deltaY > 0 ? 1.15 : 1 / 1.15;
    setView((v) => {
      const w = Math.min(400, Math.max(4, v.w * k)), h = (w * v.h) / v.w;
      return { x: p.x - ((p.x - v.x) * w) / v.w, y: -p.y - ((-p.y - v.y) * h) / v.h, w, h };
    });
  };

  /** Enter in a box typed into: the Text, the new pin (and offer the next one), or the field's words. */
  const finish = () => {
    const t = typing;
    setTyping(undefined);
    if (!t) return;
    if (t.kind === "text") {
      if (t.text.trim()) run({ op: "addGraphic", graphic: { kind: "text", at: t.at, text: t.text.trim(), style: { size: 1.27, angle: 0, h: "center", v: "center", hidden: false, bold: false, italic: false }, unit, bodyStyle: 1, width: 0, fill: "none" } });
      return;
    }
    if (t.kind === "field") {
      if (t.text.trim() !== (sym.fields[t.name] ?? "")) run({ op: "setField", name: t.name, value: t.text.trim() });
      return;
    }
    // A range (D<0:7>, J1<1:8>) or a list (sda, scl, int_n) typed as the name: one connector pin for all of them (D0508).
    const members = parseMembers(t.name);
    const name = members ? t.name.trim().replace(/\s+/g, "") : t.name.trim().replace(/\s+/g, "_");
    if (!name) return;
    const pin: LibPin = members
      ? { ...newPin(sym, t.at, name, t.number.trim() || name, unit, "passive"), members }
      : newPin(sym, t.at, name, t.number.trim() || nextPinNumber(sym.pins), unit, guessPinType(name, hint(name)));
    run({ op: "addPin", pin });
    setSel([{ kind: "pin", index: sym.pins.length }]);
    setOffer(nextSpot(sym, pin));
  };

  const dx = drag?.kind === "move" ? drag.b.x - drag.a.x : 0, dy = drag?.kind === "move" ? drag.b.y - drag.a.y : 0;
  const isSel = (kind: SymbolItem["kind"], i: number) => sel.some((x) => x.kind === kind && x.index === i);
  const grid = useMemo(() => {
    const out: number[] = [];
    const step = view.w > 120 ? 12.7 : 2.54;
    for (let v = Math.floor(Math.min(view.x, view.y) / step) * step; v <= Math.max(view.x + view.w, view.y + view.h) + step; v += step) out.push(r4(v));
    return out;
  }, [view]);
  const shape = (g: LibGraphic, k: string | number, cls: string, off: Pt = { x: 0, y: 0 }) => {
    const t = (p: Pt) => ({ x: p.x + off.x, y: -(p.y + off.y) });
    // Its own fill colour (D0508), else the theme's body colour, or none.
    const fs = g.fill === "color" && g.fillColor ? { fill: g.fillColor } : undefined;
    if (g.kind === "rect") { const a = t(g.a), b = t(g.b); return <rect key={k} className={`se-${g.fill === "none" ? "line" : "body"} ${cls}`} style={fs} data-fill={g.fill === "color" ? g.fillColor ?? "color" : g.fill} x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(b.x - a.x)} height={Math.abs(b.y - a.y)} />; }
    if (g.kind === "polyline" || g.kind === "bezier") return <polyline key={k} className={`se-${g.fill === "none" || !closedShape(g) ? "line" : "body"} ${cls}`} style={fs} data-fill={g.fill === "color" ? g.fillColor ?? "color" : g.fill} points={g.pts.map((p) => { const q = t(p); return `${q.x},${q.y}`; }).join(" ")} />;
    if (g.kind === "circle") { const c = t(g.center); return <circle key={k} className={`se-${g.fill === "none" ? "line" : "body"} ${cls}`} style={fs} data-fill={g.fill === "color" ? g.fillColor ?? "color" : g.fill} cx={c.x} cy={c.y} r={g.radius} />; }
    if (g.kind === "arc") { const m = (p: Pt) => ({ x: p.x + off.x, y: p.y + off.y }); return <path key={k} className={`se-line ${cls}`} d={arcPath(m(g.start), m(g.mid), m(g.end))} />; }
    const a = t(g.at);
    return <text key={k} className={`se-text ${cls}`} x={a.x} y={a.y} fontSize={g.style.size} textAnchor="middle" dominantBaseline="middle">{g.text}</text>;
  };
  const ghost = drag?.kind === "draw"
    ? tool === "rect" ? { kind: "rect" as const, a: drag.a, b: drag.b }
      : tool === "line" ? { kind: "polyline" as const, pts: [drag.a, drag.b] }
      : tool === "circle" ? { kind: "circle" as const, center: drag.a, radius: Math.hypot(drag.b.x - drag.a.x, drag.b.y - drag.a.y) }
      : tool === "arc" && (drag.a.x !== drag.b.x || drag.a.y !== drag.b.y) ? { kind: "arc" as const, start: drag.a, mid: arcMid(drag.a, drag.b), end: drag.b } : undefined
    : undefined;
  const setPin = (i: number, patch: Partial<LibPin>) => run({ op: "setPin", index: i, patch });
  const units = Array.from({ length: sym.unitCount }, (_, i) => i + 1);
  const one = sel.length === 1 && sel[0]!.kind === "pin" ? sel[0]!.index : undefined;
  const card = one !== undefined && !compact ? sym.pins[one] : undefined;

  const pastePins = () => {
    try {
      const rows = parsePinTable(paste ?? "");
      if (!rows.length) return;
      const box = symbolFromPinTable(rows, { name: sym.fields["Value"] || "Symbol", reference: sym.fields["Reference"] ?? "U" });
      const empty = !sym.pins.length && !sym.graphics.length;
      run({ op: "replace", symbol: empty ? { ...box, libId: sym.libId, fields: sym.fields, ...(sym.fieldAt ? { fieldAt: sym.fieldAt } : {}) } : { ...sym, unitCount: Math.max(sym.unitCount, box.unitCount), pins: [...sym.pins, ...box.pins], graphics: [...sym.graphics, ...box.graphics] } });
      setPaste(undefined);
    } catch (e) {
      window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: (e as Error).message }));
    }
  };

  // Focus the box typed into once it is shown (after the click that made it has finished).
  const firstBox = useRef<HTMLInputElement>(null);
  const typingKey = typing ? `${typing.kind}:${typing.at.x},${typing.at.y}` : "";
  useEffect(() => {
    if (!typingKey) return;
    const id = requestAnimationFrame(() => firstBox.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [typingKey]);
  const typingAt = typing ? toPx(typing.at) : undefined;
  return (
    <div className={`symbol-editor${compact ? " symbol-editor-compact" : ""}`} tabIndex={-1}>
      <div className="chooser-make-row se-tools" role="toolbar" aria-label="Symbol drawing tools">
        <DrawTools<Tool>
          tool={tool}
          onTool={pick1}
          shapes={SHAPES}
          lastShape={lastShape}
          menu={menu}
          onMenu={setMenu}
          keyHint={(t) => (t === "select" ? <kbd aria-hidden>V</kbd> : t === "shapes" ? <kbd aria-hidden>R</kbd> : t === "text" ? <kbd aria-hidden>T</kbd> : null)}
          titles={{ select: "Pick a pin, a drawing, Reference or Name to move it; drag out of a pin's square for a stick", shapes: "Line, rectangle, circle or arc" }}
        />
        <span className="wb-sep" />
        <button type="button" className={`chip${tool === "pin" ? " on" : ""}`} aria-pressed={tool === "pin"} onClick={() => pick1("pin")} title="Click: a pin's square (on an edge or inside the box); type its name, Tab, its number, Enter. Drag out of a square for a stick">Pin <kbd aria-hidden>P</kbd></button>
        {!compact && <button type="button" className={`chip${tool === "reference" ? " on" : ""}`} aria-pressed={tool === "reference"} onClick={() => pick1("reference")} title="Click where the reference (U?) goes; drag it later with Select">Reference</button>}
        {!compact && <button type="button" className={`chip${tool === "name" ? " on" : ""}`} aria-pressed={tool === "name"} onClick={() => pick1("name")} title="Click where the symbol's name goes; drag it later with Select">Name</button>}
        {!compact && (
          // Fill (D0508): a paint bucket. Its chip shows the colour; ▾ opens the palette.
          <span className="bundle-chips">
            <button type="button" className={`chip${tool === "fill" ? " on" : ""}`} aria-pressed={tool === "fill"} onClick={() => pick1("fill")} title="Fill: click a closed shape (the body, a circle, an inner box) to fill it with this colour; Undo takes it back">
              Fill <span className={`swatch-box${fillPick.kind === "none" ? " none" : ""}`} style={swatchStyle(fillPick)} aria-hidden /> <kbd aria-hidden>F</kbd>
            </button>
            <button type="button" className="mini" aria-label="Fill colours" aria-expanded={palette} onClick={() => setPalette((v) => !v)} title="Fill colours">▾</button>
          </span>
        )}
        <span className="wb-sep" />
        <button type="button" className="mini" disabled={!value.past.length} onClick={() => (onChange(symbolUndo(value)), setSel([]))} title="Undo (Ctrl+Z)">Undo</button>
        <button type="button" className="mini" disabled={!value.future.length} onClick={() => onChange(symbolRedo(value))} title="Redo (Ctrl+Shift+Z)">Redo</button>
        {sel.length > 0 && <button type="button" className="mini" onClick={() => (run({ op: "delete", items: sel }), setSel([]))} title="Delete the selection (Delete)">Delete</button>}
      </div>
      {sym.unitCount > 1 && (
        <div className="chooser-make-row" role="group" aria-label="Unit">
          <button type="button" className={`chip${unit === 0 ? " on" : ""}`} aria-pressed={unit === 0} onClick={() => setUnit(0)} title="Shared by every unit (KiCad unit 0)">All</button>
          {units.map((u) => <button key={u} type="button" className={`chip${unit === u ? " on" : ""}`} aria-pressed={unit === u} onClick={() => setUnit(u)}>{unitName(u)}</button>)}
        </div>
      )}
      <div
        ref={wrap}
        className="se-wrap"
        data-drag={drag ? `${drag.kind}${drag.moved ? ":moved" : ""}` : ""}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => setDrag(undefined)}
        onContextMenu={(e) => {
          if (compact) return;
          e.preventDefault();
          const r = wrap.current!.getBoundingClientRect();
          setCtx({ x: e.clientX - r.left, y: e.clientY - r.top });
        }}
      >
        <svg
          ref={svg}
          className={`se-canvas se-tool-${tool}`}
          viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label="Symbol drawing"
          data-view={JSON.stringify(view)}
          onPointerDown={down}
          onWheel={wheel}
        >
          {grid.map((v) => <line key={`v${v}`} className="se-grid" x1={v} y1={view.y - 50} x2={v} y2={view.y + view.h + 50} />)}
          {grid.map((v) => <line key={`h${v}`} className="se-grid" x1={view.x - 50} y1={v} x2={view.x + view.w + 50} y2={v} />)}
          <line className="se-origin" x1={-1} y1={0} x2={1} y2={0} />
          <line className="se-origin" x1={0} y1={-1} x2={0} y2={1} />
          {sym.graphics.map((g, i) => (
            <g key={`g${i}`} data-graphic={i} className={unitOk(g.unit) ? "" : "se-other"} onPointerDown={(e) => unitOk(g.unit) && (tool === "fill" ? fillShape(i, e) : pick({ kind: "graphic", index: i }, e))}>
              {shape(g, i, isSel("graphic", i) ? "se-sel" : "", isSel("graphic", i) ? { x: dx, y: dy } : undefined)}
            </g>
          ))}
          {ghost && shape({ ...ghost, unit: 0, bodyStyle: 1, width: 0.254, fill: "none" } as LibGraphic, "ghost", "se-ghost")}
          {!compact && (["Reference", "Value"] as const).map((name) => {
            const f = places[name];
            if (!f || f.hidden || !(name in sym.fields)) return null;
            const live = drag?.kind === "field" && drag.field === name ? { x: drag.b.x - drag.a.x, y: drag.b.y - drag.a.y } : { x: 0, y: 0 };
            const text = name === "Reference" ? `${(sym.fields["Reference"] ?? "U").replace(/\?$/, "")}?` : sym.fields["Value"] || "(name)";
            return (
              <text
                key={name}
                className="se-field"
                data-field={name}
                x={f.at.x + live.x}
                y={-(f.at.y + live.y)}
                fontSize={1.27}
                textAnchor={f.h === "left" ? "start" : f.h === "right" ? "end" : "middle"}
                dominantBaseline="middle"
                onPointerDown={(e) => field(name, e)}
                onDoubleClick={() => setTyping({ kind: "field", name, at: f.at, text: sym.fields[name] ?? "" })}
              >
                {text}
              </text>
            );
          })}
          {sym.pins.map((p, i) => {
            const off = isSel("pin", i) ? { x: dx, y: dy } : { x: 0, y: 0 };
            const stick = drag?.kind === "stick" && drag.pin === i && drag.moved ? pinStickTo(p, drag.b) : p;
            const at = { x: stick.at.x + off.x, y: stick.at.y + off.y };
            const root = pinRoot({ ...stick, at });
            const a = (stick.angle * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a);
            const nameAt = { x: root.x + ux * (sym.pinNames.offset + 0.3), y: root.y + uy * (sym.pinNames.offset + 0.3) };
            const mid = stick.length > 0 ? { x: (at.x + root.x) / 2 - uy * 0.7, y: (at.y + root.y) / 2 + ux * 0.7 } : { x: at.x - uy * 1.0 + ux * 0.2, y: at.y + ux * 1.0 + uy * 0.2 };
            const anchor = Math.abs(ux) > 0.5 ? (ux > 0 ? "start" : "end") : "middle";
            return (
              <g key={`p${i}`} className={`se-pin${isSel("pin", i) ? " se-sel" : ""}${unitOk(p.unit) ? "" : " se-other"}`} data-pin={p.number} data-length={stick.length}>
                {stick.length > 0 && <line className="se-stick" x1={at.x} y1={-at.y} x2={root.x} y2={-root.y} onPointerDown={(e) => unitOk(p.unit) && pick({ kind: "pin", index: i }, e)} />}
                <text className="se-pin-name" x={nameAt.x} y={-nameAt.y} fontSize={1.1} textAnchor={anchor} dominantBaseline="middle" transform={Math.abs(uy) > 0.5 ? `rotate(-90 ${nameAt.x} ${-nameAt.y})` : undefined} onPointerDown={(e) => unitOk(p.unit) && pick({ kind: "pin", index: i }, e)}>{p.name}{p.hidden ? " (hidden)" : ""}</text>
                {p.members?.length ? (
                  // A connector pin (D0508): its width beside the square, outside the body.
                  <text className="se-pin-number se-pin-width" x={at.x - ux * 1.4} y={-(at.y - uy * 1.4) - 0.9} fontSize={0.95} textAnchor="middle" dominantBaseline="middle">{p.members.length}</text>
                ) : <text className="se-pin-number" x={mid.x} y={-mid.y} fontSize={0.85} textAnchor="middle" dominantBaseline="middle">{p.number}</text>}
                <rect className="se-square" x={at.x - SQ / 2} y={-at.y - SQ / 2} width={SQ} height={SQ} onPointerDown={(e) => unitOk(p.unit) && square(i, e)}>
                  <title>{`Pin ${p.number} ${p.name}: drag out of the square for a stick`}</title>
                </rect>
                {isSel("pin", i) && <rect className="se-square-sel" x={at.x - SQ} y={-at.y - SQ} width={SQ * 2} height={SQ * 2} />}
              </g>
            );
          })}
          {typing?.kind === "pin" && <rect className="se-square-ghost" x={typing.at.x - SQ / 2} y={-typing.at.y - SQ / 2} width={SQ} height={SQ} />}
          {offer && tool === "pin" && !typing && <rect className="se-square-ghost" data-offer x={offer.x - SQ / 2} y={-offer.y - SQ / 2} width={SQ} height={SQ} />}
          {drag?.kind === "box" && <rect className="se-marquee" x={Math.min(drag.a.x, drag.b.x)} y={-Math.max(drag.a.y, drag.b.y)} width={Math.abs(drag.b.x - drag.a.x)} height={Math.abs(drag.b.y - drag.a.y)} />}
        </svg>
        {typing && typingAt && (
          <span className="se-typing" style={{ left: typingAt.x + 10, top: typingAt.y - 12 }} onPointerDown={(e) => e.stopPropagation()}>
            {typing.kind === "pin" ? (
              <>
                <input
                  ref={firstBox}
                  autoFocus
                  aria-label="New pin name"
                  placeholder="name"
                  value={typing.name}
                  size={Math.max(6, typing.name.length + 1)}
                  onChange={(e) => setTyping({ ...typing, name: e.target.value })}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Tab") (e.preventDefault(), numberBox.current?.focus(), numberBox.current?.select());
                    else if (e.key === "Enter") finish();
                    else if (e.key === "Escape") setTyping(undefined);
                  }}
                />
                <input
                  ref={numberBox}
                  aria-label="New pin number"
                  value={typing.number}
                  size={Math.max(3, typing.number.length + 1)}
                  onChange={(e) => setTyping({ ...typing, number: e.target.value })}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") finish();
                    else if (e.key === "Escape") setTyping(undefined);
                    else if (e.key === "Tab" && e.shiftKey) e.preventDefault();
                  }}
                />
                <span className="muted">Tab · Enter</span>
              </>
            ) : (
              <input
                ref={firstBox}
                autoFocus
                aria-label={typing.kind === "text" ? "Symbol text" : `${typing.name === "Value" ? "Name" : typing.name} words`}
                value={typing.text}
                size={Math.max(8, typing.text.length + 2)}
                onChange={(e) => setTyping({ ...typing, text: e.target.value })}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") finish();
                  else if (e.key === "Escape") setTyping(undefined);
                }}
                onBlur={finish}
              />
            )}
          </span>
        )}
        {palette && !compact && (
          <div className="fill-palette" role="dialog" aria-label="Fill colours" style={{ right: 8, top: 8 }} onPointerDown={(e) => e.stopPropagation()}>
            <div className="muted">Fill, then click a shape</div>
            {([
              ["Default", { kind: "default" }, "the theme's part colour"],
              ["Bus", { kind: "color", color: FILL_COLOURS.bus, name: "Bus" }, "wire colours"],
              ["Wire", { kind: "color", color: FILL_COLOURS.wire, name: "Wire" }, ""],
              ["None", { kind: "none" }, "outline only"],
            ] as [string, FillPick, string][]).map(([label, f, note]) => {
              const on = JSON.stringify(f) === JSON.stringify(fillPick);
              return (
                <button key={label} type="button" className={`pal-row${on ? " on" : ""}`} aria-pressed={on} onClick={() => (setFillPick(f), setTool("fill"), setPalette(false))}>
                  <span className={`swatch-box${f.kind === "none" ? " none" : ""}`} style={swatchStyle(f)} />
                  <span>{label}</span>
                  <span className="muted">{note}</span>
                </button>
              );
            })}
            {recent.length > 0 && (
              <div className="recent" role="group" aria-label="Recent colours">
                <span className="muted">Recent</span>
                {recent.map((c) => <button key={c} type="button" className="chip" aria-label={`Recent ${c}`} title={c} onClick={() => (setFillPick({ kind: "color", color: c }), setTool("fill"), setPalette(false))}><span className="swatch-box" style={{ background: c }} /></button>)}
              </div>
            )}
            <div className="any">
              <span>Any colour…</span>
              <input type="color" aria-label="Pick a colour" value={fillPick.kind === "color" ? fillPick.color.slice(0, 7) : "#1f3fbf"} onChange={(e) => (takeColour(e.target.value), setTool("fill"))} />
              <input
                type="text"
                aria-label="Colour as #hex"
                placeholder="#rrggbb"
                value={hex}
                onChange={(e) => setHex(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex.trim())) (takeColour(hex.trim().toLowerCase()), setTool("fill"), setPalette(false));
                }}
              />
            </div>
          </div>
        )}
        {card && one !== undefined && (
          // On the side away from the pin, so it never covers the square being dragged.
          <div className={`se-card${toPx(card.at).x < (wrap.current?.clientWidth ?? 0) / 2 ? " se-card-right" : ""}`} role="group" aria-label={`Pin ${card.number} ${card.name}`} onPointerDown={(e) => e.stopPropagation()}>
            <b>Pin {card.number} · {card.name}</b>
            <div className="se-card-grid">
              <span className="muted">Name</span>
              <input aria-label="Pin name" value={card.name} onChange={(e) => setPin(one, { name: e.target.value.replace(/\s+/g, "_") })} />
              <span className="muted">Number</span>
              <input aria-label="Pin number" value={card.number} onChange={(e) => setPin(one, { number: e.target.value.replace(/\s+/g, "_") })} />
              <span className="muted">Pin</span>
              <span className="se-card-chips" role="group" aria-label="One contact or a connector">
                <button type="button" className={`chip${card.members?.length ? "" : " on"}`} aria-pressed={!card.members?.length} onClick={() => setPin(one, { members: undefined })} title="One contact">One</button>
                <button type="button" className={`chip${card.members?.length ? " on" : ""}`} aria-pressed={!!card.members?.length} onClick={() => !card.members?.length && setPin(one, { members: parseMembers(card.name) ?? [{ number: card.number, name: card.name }] })} title="A connector pin: one square for many contacts, in order (type a range D<0:7> or a list as its name)">Connector</button>
              </span>
              <span className="muted">Kind</span>
              <span className="se-card-chips">
                {KIND_CHIPS.map(([t, w]) => <button key={t} type="button" className={`chip${card.type === t ? " on" : ""}`} aria-pressed={card.type === t} onClick={() => setPin(one, { type: t })}>{w}</button>)}
                <select aria-label="Pin kind" value={card.type} onChange={(e) => setPin(one, { type: e.target.value as PinType })} title="Every kind KiCad has">
                  {PIN_TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, " ")}</option>)}
                </select>
              </span>
              <span className="muted">Stick</span>
              <span>
                {card.length > 0 ? <>{card.length} mm, {DIR_WORD[((card.angle % 360) + 360) % 360] ?? `${card.angle}°`} <button type="button" className="mini" onClick={() => run({ op: "stick", index: one, to: pinRoot(card) })}>Remove</button></> : <span className="muted">none: drag out of the square</span>}
              </span>
              {sym.unitCount > 1 && (
                <>
                  <span className="muted">Unit</span>
                  <select aria-label="Pin unit" value={card.unit} onChange={(e) => setPin(one, { unit: Number(e.target.value) })}>
                    <option value={0}>all</option>
                    {units.map((u) => <option key={u} value={u}>{unitName(u)}</option>)}
                  </select>
                </>
              )}
            </div>
            {card.members?.length ? (
              <>
                <div className="muted">Contacts, in order{schematicPins?.some((x) => x.name === card.name && x.members) ? ` (from ${card.name} in this cell's schematic)` : ""}: {card.members.length}</div>
                <div className="pin-members" aria-label={`Contacts of ${card.name}`}>
                  {card.members.map((m, k) => <div key={k}><span>{k + 1}</span><span>{m.name}</span>{m.number !== m.name && <span className="muted">{m.number}</span>}</div>)}
                </div>
              </>
            ) : null}
            <div className="muted se-card-note">{card.members?.length ? "A connector pin: one square for all its contacts. Typed by hand: D<0:7> or a list. " : ""}{hint(card.name) ? `${card.type.replace(/_/g, " ")}: from the schematic's ${card.name}.` : "Kind guessed from the name; change it here."} Drag out of a square for a stick; drag the stick back into the square to remove it.</div>
          </div>
        )}
        {ctx && (
          <div className="ctx-menu se-ctx" role="menu" style={{ position: "absolute", left: ctx.x, top: ctx.y }} onPointerDown={(e) => e.stopPropagation()}>
            <button type="button" role="menuitem" onClick={() => (setPaste(""), setCtx(undefined))}>Paste pins…</button>
            <button type="button" role="menuitem" onClick={() => (run({ op: "setUnits", count: sym.unitCount + 1 }), setUnit(sym.unitCount + 1), setCtx(undefined))}>Add a unit</button>
            {sym.unitCount > 1 && <button type="button" role="menuitem" onClick={() => (run({ op: "setUnits", count: sym.unitCount - 1 }), setUnit((u) => Math.min(u, sym.unitCount - 1)), setCtx(undefined))}>Remove the last unit</button>}
            <button type="button" role="menuitem" onClick={() => (setView({ x: -W, y: -H, w: 2 * W, h: 2 * H }), setCtx(undefined))}>Fit</button>
          </div>
        )}
      </div>
      {paste !== undefined && (
        <div className="se-paste" role="group" aria-label="Paste pins">
          <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={6} autoFocus aria-label="Pin table" placeholder={"Paste the datasheet's pin list, one a line:\n1 OUTA output A\n2 -INA input A\n3 +INA input A\n4 V- power\n…"} />
          <div className="chooser-make-row">
            <button type="button" className="primary" onClick={pastePins} disabled={!parsePinTableSafe(paste)}>Add the box</button>
            <button type="button" className="mini" onClick={() => setPaste(undefined)}>Cancel</button>
            <span className="muted">{parsePinTableSafe(paste) ? `${parsePinTableSafe(paste)} pins` : "number name [type] [side] [unit]"}</span>
          </div>
        </div>
      )}
    </div>
  );
}

const parsePinTableSafe = (t: string) => {
  try {
    return parsePinTable(t).length;
  } catch {
    return 0;
  }
};

/** A drawn symbol as datasheet.symbol.make takes it (the old Make symbol route, D0166): its shapes and placed pins. */
export function drawnSpec(sym: LibSymbol): { shapes: DrawnShape[]; pins: { number: string; name: string; type: PinType; at: Pt; angle: number; length: number }[] } {
  const shapes: DrawnShape[] = sym.graphics.map((g): DrawnShape =>
    g.kind === "rect" ? { kind: "rect", a: g.a, b: g.b, fill: g.fill !== "none" }
    : g.kind === "polyline" || g.kind === "bezier" ? { kind: "line", pts: g.pts }
    : g.kind === "circle" ? { kind: "circle", center: g.center, radius: g.radius, fill: g.fill !== "none" }
    : g.kind === "text" ? { kind: "text", at: g.at, text: g.text, size: g.style.size }
    : { kind: "line", pts: [g.start, g.mid, g.end] });
  return { shapes, pins: sym.pins.map((p) => ({ number: p.number, name: p.name, type: p.type, at: p.at, angle: p.angle, length: p.length })) };
}

/** An empty symbol to start drawing on. */
export const blankSymbol = (name = "Symbol", reference = "U"): LibSymbol => ({
  libId: `Zhinu_Drawn:${name}`, fields: { Reference: reference, Value: name, Footprint: "", Datasheet: "", Description: "" }, power: "none", unitCount: 1, pins: [], graphics: [],
  pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false,
});
