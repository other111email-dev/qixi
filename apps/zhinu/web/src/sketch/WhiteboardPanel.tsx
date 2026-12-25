/**
 * Whiteboards (D0142, superseding D0073's three sketch kinds and D0128's scratch pages): named,
 * endless pages for exchanging ideas, like a whiteboard in a meeting. Anything goes on one, mixed:
 * ink (Draw: pen, shapes, text; agents draw here too), sticky notes, pictures (pasted, dropped or
 * chosen), links to parts, nets and files, sketched blocks (expand the selected ones into a
 * schematic, D0133) and board shapes (an outline and regions; place a board from the selected
 * regions, D0094). Everyone connected sees the same whiteboard as it's drawn: the session shares it.
 *
 * Mouse: click selects (Shift adds), drag moves the selection, drag on empty space pans, Shift-drag
 * on empty space selects a box, the wheel zooms. Delete removes the selection. Stored as
 * whiteboards/<name>.json; never exported to KiCad.
 *
 * No tool buttons (D0173, changing D0142/D0161; Ben: "you just draw a generic shape, then right click
 * and can turn into block if want to"): the bar has the whiteboards, ＋ Whiteboard, Select and Draw.
 * Meaning is given by right-click: on something drawn, Make block…, Board outline, Board region for…,
 * Link to… and Text note turn it into that shape (one undoable edit); on empty space, Insert photo…
 * (paste, a file, or a picture from the design's files) and Text note; on a shape, what it can do
 * (Expand into schematic, Connect, Place from these, Remove); on a whiteboard's tab, The board's
 * whiteboard, Rename and Delete. Double-click edits a sticky, a block, a region or Draw text (D0175).
 *
 * Opening Whiteboards on a design with none makes "Whiteboard 1" (D0161, like Simulate's first sim file,
 * D0140): one undoable edit by the person, only for people who may edit. Ctrl+V while a whiteboard is the
 * view in front (the one last clicked, its title included) puts a pasted picture on it, at the last
 * pointer position over it or its centre, whatever has the focus (except a text field), Draw on or not;
 * pasted text becomes a sticky note.
 */
import { bbox, describeInk, findSymbols, findWhiteboard, freeWhiteboardName, type InkSpace, type Project, sheetInstances, type SketchShape, type Stroke, strokeOutline, type Overlay, whiteboards } from "@zhinu/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fromBase64 } from "../board/open-files.ts";
import { distinctFiles, useZhinu } from "../context.tsx";
import { designTarget } from "@qixi/workbench";
import { distanceToStroke, drawStroke, inkColor, thin } from "@qixi/workbench";
import { drawMode, useDrawTarget, useDrawing } from "@qixi/workbench";
import { drawInk, type InkMapping, inkIn } from "@qixi/workbench";
import { Refused, sameWords, shapeNow, takesFocus, usePlaybackFrame, useBox, withWords } from "@qixi/workbench";
import { can } from "../role.ts";
import { showOnSchematic } from "../show.ts";
import { colors, drawSketch, toScreen, toSpace, type View } from "./board-draw.ts";
import { drawWhiteboard, hitWhiteboard, shapesIn } from "@qixi/workbench";
import "./sketch.css";

type Pt = { x: number; y: number };
/** Something drawn with Draw on the whiteboard: its overlay and stroke. */
type InkHit = { o: Overlay; s: Stroke };
/** The right-click menu: on a shape, on something drawn, on empty space (`photo`: Insert photo's choices), or on a whiteboard's tab. */
type Menu = { x: number; y: number; at: Pt } & ({ on: "shape"; shape: SketchShape } | { on: "ink"; hit: InkHit } | { on: "empty"; photo?: boolean } | { on: "tab"; board: string });
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", svg: "image/svg+xml" };

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
const typed = { strokes: [] as string[], source: "typed" as const };

/** What someone typed in a Link: a file (has a "/" or an extension, optionally ":line"), a part in the design, else a net. */
function refTarget(p: Project, text: string): Extract<SketchShape, { kind: "ref" }>["to"] {
  const t = text.trim();
  const file = t.match(/^(.+\.[A-Za-z0-9_]+)(?::(\d+))?$/);
  if (file && (t.includes("/") || !findSymbols(p, t)[0])) return { type: "file", path: file[1]!, ...(file[2] ? { line: Number(file[2]) } : {}) };
  if (findSymbols(p, t)[0]) return { type: "part", ref: t };
  return { type: "net", name: t };
}

/** The whiteboard window in front (D0161): pastes go to it. The last one clicked (or opened); clicking another window clears it. */
let frontBoard: string | undefined;

/** Where a paste is typed rather than put on a whiteboard. */
const typing = (t: EventTarget | null) => t instanceof Element && !t.closest("[data-paste-catcher]") && !!t.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])");

/** A picture as a data URL, scaled down so whiteboard files stay small (longest side 1600 px). */
async function pictureOf(file: Blob): Promise<{ src: string; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => fail(new Error("Not a picture this browser can read"));
      i.src = url;
    });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return { src: c.toDataURL(file.type === "image/jpeg" ? "image/jpeg" : "image/png", 0.9), w: img.naturalWidth, h: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function WhiteboardPanel({ panelId, page: initial, onTitle }: { panelId: string; page?: string | undefined; onTitle?: (t: string) => void }) {
  const z = useZhinu();
  const project = z.project;
  const client = z.src.client;
  const drawing = useDrawing();
  const frame = usePlaybackFrame();
  const boards = whiteboards(project?.sketches);
  const [chosen, setChosen] = useState<string | undefined>(initial);
  useEffect(() => setChosen(initial), [initial]);
  const wb = boards.find((k) => k.id === chosen) ?? (chosen ? findWhiteboard(project?.sketches, chosen) : undefined) ?? boards[0];
  const canEdit = !!client && can(client, "edit_design");
  useEffect(() => onTitle?.(wb ? `Whiteboard: ${wb.name}` : "Whiteboards"), [wb?.name]);
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // Camera: screen px = (mm − origin) · k.
  const [view, setView] = useState<View>({ k: 4, ox: -10, oy: -10 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  useEffect(() => setSelected(new Set()), [wb?.id]);
  const [redraws, setRedraws] = useState(0);
  // Typing in place (no dialogs): a new block's label, a sticky, a link, a region's part, Draw text.
  // `from`: the drawing it turns into this shape (removed in the same edit); `inkText`: Draw text being edited (D0175).
  // Open until the server has its words (batch 47 item 7); one per whiteboard of a cell (copied cells share whiteboard ids).
  const { box: editing, open: setEditing, send: saveEdit } = useBox<{ shape?: SketchShape; at: Pt; text: string; multiline?: boolean; from?: InkHit; inkText?: { hit: InkHit; px: number }; fresh?: boolean }>(wb && `${z.src.designId ?? ""}\u0001${wb.id}`, (b) => b.inkText?.hit.s.id ?? b.from?.s.id ?? b.shape?.id);
  /** A box is being typed in: the whiteboard's own clicks and keys wait. One that waits for its answer holds up nothing. */
  const boxOpen = !!editing && !editing.waiting;
  const [menu, setMenu] = useState<Menu>();
  useEffect(() => {
    const el = root.current?.querySelector(".scratch-area");
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [wb?.id]);

  const space: InkSpace | undefined = wb ? { type: "scratch", page: wb.id, name: wb.name } : undefined;
  const mapping: InkMapping | undefined = useMemo(
    () =>
      space && {
        toSpace: (cx, cy) => {
          const r = canvas.current?.getBoundingClientRect();
          return toSpace(view, { x: cx - (r?.left ?? 0), y: cy - (r?.top ?? 0) });
        },
        toScreen: (p) => toScreen(view, p),
        pxPerUnit: view.k,
        key: `${view.k},${view.ox},${view.oy},${size.w},${size.h}`,
      },
    [space?.page, view, size],
  );

  useDrawTarget(
    project && space && mapping
      ? designTarget({
          id: `scratch:${panelId}`,
          el: () => root.current?.querySelector(".scratch-area"),
          canvas: () => canvas.current,
          space,
          mapping,
          name: `whiteboard "${wb!.name}"`,
          describe: (overlays) => describeInk(project, overlays, z.netlist ?? { itemNets: new Map() }, undefined, () => ({ name: `whiteboard "${wb!.name}"`, size: { w: size.w / view.k, h: size.h / view.k } })),
        })
      : undefined,
  );

  // Draw: a dotted 10 mm grid, the shapes, the whiteboard's own strokes, then its ink (Draw's surface draws ink while drawing).
  useEffect(() => {
    const c = canvas.current;
    if (!c || !wb) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    const step = 10 * view.k;
    if (step >= 8) {
      ctx.fillStyle = getComputedStyle(c).getPropertyValue("--border").trim() || "#ccc";
      const x0 = (((-view.ox * view.k) % step) + step) % step, y0 = (((-view.oy * view.k) % step) + step) % step;
      for (let x = x0; x < size.w; x += step) for (let y = y0; y < size.h; y += step) ctx.fillRect(x - 1, y - 1, 2, 2);
    }
    drawWhiteboard(ctx, wb, view, colors(z.dark), z.dark, selected, () => setRedraws((n) => n + 1), (c2, k, v, cs) => drawSketch(c2, k, v, cs));
    for (const s of wb.strokes) drawStroke(ctx, s, (p) => toScreen(view, p), view.k, z.dark);
    if (!drawing && project && space) drawInk(ctx, inkIn(project.overlays, space), (p) => toScreen(view, p), view.k, z.dark);
  }, [project?.overlays, wb, view, size, drawing, z.dark, frame, selected, redraws]);

  /** Rejects when it isn't done; `dispatch` says why in passing instead. */
  const ask = (commands: unknown[], why: string): Promise<{ created: string[] }> =>
    client?.call("dispatch", { commands: commands as never, why }) ?? Promise.reject(new Error("Whiteboards need the session server."));
  const dispatch = (commands: unknown[], why: string): Promise<{ created: string[] } | undefined> =>
    client ? ask(commands, why).catch((e: Error) => (toast(e.message), undefined)) : Promise.resolve(undefined);
  /** The command that takes a drawing off (it became a shape, D0173): with the shape, one undoable edit. */
  const unInk = (h: InkHit | undefined) => (h ? [{ type: "ink.stroke.edit", args: { uuid: h.o.uuid, id: h.s.id, remove: true } }] : []);
  const put = (shapes: SketchShape[], why: string, from?: InkHit, by: (commands: unknown[], why: string) => Promise<{ created: string[] } | undefined> = dispatch) => {
    if (!wb) return Promise.resolve(undefined);
    // Board shapes are in mm on a whiteboard: give it a scale the first time.
    const scale = !wb.mmPerUnit && shapes.some((s) => s.kind === "outline" || s.kind === "region") ? [{ type: "sketch.scale", args: { sketch: wb.id, mmPerUnit: 1 } }] : [];
    return by([...unInk(from), ...scale, { type: "sketch.shapes.put", args: { sketch: wb.id, shapes } }], from ? `${why} (from a drawing)` : why);
  };

  // ---------- Whiteboards: new, rename, delete, the board's ----------
  const [naming, setNaming] = useState<string>();
  const newBoard = async () => {
    const name = freeWhiteboardName(project?.sketches, "Whiteboard");
    const r = await dispatch([{ type: "sketch.create", args: { name } }], `whiteboard "${name}"`);
    if (r) (setChosen(r.created[0]), setNaming(name));
  };
  // Never made by opening the window (Qixi Q0031, superseding D0161 / D0348 here): a whiteboard is a view of the cell,
  // made on purpose (Add a view… › Whiteboard, ＋ Whiteboard here, or the agent's sketch tools).
  const rename = (name: string) => {
    setNaming(undefined);
    if (wb && name.trim() && name.trim() !== wb.name) void dispatch([{ type: "sketch.rename", args: { sketch: wb.id, name: name.trim() } }], "renamed a whiteboard");
  };
  const remove = (k = wb) => {
    if (k && window.confirm(`Delete the whiteboard "${k.name}" and everything on it? (Undo brings it back.)`)) void dispatch([{ type: "sketch.remove", args: { sketch: k.id } }], "deleted a whiteboard");
  };
  const toggleBoard = (k = wb) => k && void dispatch([{ type: "sketch.setBoard", args: { sketch: k.id, board: !k.board } }], k.board ? "unmarked the board's whiteboard" : `"${k.name}" is the board's whiteboard`);

  // ---------- Pointer: select, move, pan, box-select, place ----------
  const gesture = useRef<{ kind: "pan" | "move" | "box"; start: Pt; at: Pt; view: View } | undefined>(undefined);
  const [rubber, setRubber] = useState<{ a: Pt; b: Pt }>();
  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onDown = (e: React.PointerEvent) => {
    if (drawing || e.button !== 0 || !wb || boxOpen) return;
    const p = local(e);
    (e.target as Element).setPointerCapture?.(e.pointerId);
    root.current?.querySelector<HTMLElement>(".scratch-area")?.focus();
    const ctx = canvas.current!.getContext("2d")!;
    const hit = hitWhiteboard(wb, view, p, ctx);
    if (hit) {
      const next = new Set(e.shiftKey || selected.has(hit.id) ? selected : []);
      if (e.shiftKey && next.has(hit.id)) next.delete(hit.id);
      else next.add(hit.id);
      setSelected(next);
      gesture.current = { kind: "move", start: p, at: p, view };
    } else {
      if (!e.shiftKey) setSelected(new Set());
      gesture.current = { kind: e.shiftKey ? "box" : "pan", start: p, at: p, view };
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    const p = local(e);
    g.at = p;
    if (g.kind === "pan") setView({ ...g.view, ox: g.view.ox - (p.x - g.start.x) / g.view.k, oy: g.view.oy - (p.y - g.start.y) / g.view.k });
    else setRubber({ a: g.start, b: p });
  };
  const onUp = () => {
    const g = gesture.current;
    gesture.current = undefined;
    setRubber(undefined);
    if (!g || !wb) return;
    const a = toSpace(view, g.start), b = toSpace(view, g.at);
    const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
    if (g.kind === "move") {
      const dx = b.x - a.x, dy = b.y - a.y;
      const ids = [...selected].filter((id) => wb.shapes.some((s) => s.id === id && s.kind !== "link"));
      if (Math.hypot(dx, dy) * view.k > 3 && ids.length) void dispatch([{ type: "sketch.shapes.move", args: { sketch: wb.id, ids, dx, dy } }], "moved shapes on a whiteboard");
    } else if (g.kind === "box") setSelected(new Set([...selected, ...shapesIn(wb, box, canvas.current!.getContext("2d")!, view)]));
  };
  const onWheel = (e: React.WheelEvent) => {
    const p = local(e);
    const k = Math.min(40, Math.max(0.3, view.k * Math.exp(-e.deltaY * 0.0015)));
    const at = toSpace(view, p);
    setView({ k, ox: at.x - p.x / k, oy: at.y - p.y / k });
  };
  /** Draw's ink on this whiteboard under a canvas point, topmost first: `edge` on its line (or in its text), else inside a drawn box or ellipse. */
  const inBox = (q: Pt, b: { x: number; y: number; w: number; h: number }) => q.x >= b.x && q.x <= b.x + b.w && q.y >= b.y && q.y <= b.y + b.h;
  const inkAt = (p: Pt, edge: boolean): InkHit | undefined => {
    if (!project || !space) return undefined;
    const q = toSpace(view, p), reach = 8 / view.k;
    for (const o of [...inkIn(project.overlays, space)].reverse())
      for (const s of [...(o.ink?.strokes ?? [])].reverse()) {
        if (edge ? distanceToStroke(q, s) <= reach + s.width / 2 : (s.shape === "rect" || s.shape === "ellipse") && inBox(q, bbox(s.points))) return { o, s };
      }
    return undefined;
  };
  const editInkText = (hit: InkHit) => {
    const sz = (hit.s.size ?? 3) * view.k;
    setEditing({ at: toScreen(view, hit.s.points[0]!), text: hit.s.text ?? "", inkText: { hit, px: sz } });
  };
  const onDouble = (e: React.MouseEvent) => {
    if (!wb || drawing || !project || boxOpen) return;
    const p = local(e);
    const hit = hitWhiteboard(wb, view, p, canvas.current!.getContext("2d")!);
    // Draw text: opened again in its own font, colour and size (D0175).
    const ink = inkAt(p, true);
    if (ink?.s.shape === "text") return editInkText(ink);
    if (!hit) return;
    // Follow a link; edit the words of a sticky, a block or a region.
    if (hit.kind === "ref") return follow(hit);
    editShape(hit);
  };
  const follow = (hit: Extract<SketchShape, { kind: "ref" }>) => {
    if (!project) return;
    const t = hit.to;
    if (t.type === "file") return z.openFile(z.files.find((f) => f.path === t.path)?.id ?? `disk:design:${t.path}`, t.line ? t.line - 1 : undefined, undefined, t.line ? [t.line - 1, t.line - 1] : undefined);
    if (t.type === "net") return showOnSchematic({ type: "net", name: t.name });
    const s = findSymbols(project, t.ref)[0];
    return s ? showOnSchematic({ type: "symbol", id: s.id }) : toast(`No part ${t.ref} in the cell`);
  };
  /** Edit the words of a sticky, a block's name or what a region is for. */
  const editShape = (hit: SketchShape) => {
    if (hit.kind === "sticky" || hit.kind === "block" || hit.kind === "region") {
      const at = toScreen(view, hit.kind === "sticky" ? hit.at : { x: hit.box.x, y: hit.box.y });
      setEditing({ shape: hit, at, text: hit.kind === "sticky" ? hit.text : hit.kind === "block" ? hit.label : hit.ref, multiline: hit.kind === "sticky" });
    }
  };

  const finishEdit = (keep: boolean) => {
    const ed = editing;
    if (!ed) return;
    if (!keep || !project) return setEditing(undefined);
    const text = ed.text.trim();
    if (ed.inkText) {
      // Draw text edited (D0175): one undoable edit by the editor; empty deletes it.
      const { o, s: st } = ed.inkText.hit;
      if (!ed.why && text === (st.text ?? "")) return setEditing(undefined);
      const was = st.by?.kind === "agent" ? ` (written by ${st.by.model ?? "an agent"})` : "";
      return void saveEdit(() => ask([{ type: "ink.stroke.edit", args: { uuid: o.uuid, id: st.id, text } }], text ? `edited Draw text "${st.text ?? ""}"${was} → "${text}"` : `deleted Draw text "${st.text ?? ""}"${was}`));
    }
    const s = ed.shape;
    if (!s || (!text && s.kind !== "block")) return setEditing(undefined);
    const words = s.kind === "sticky" ? ed.text : text;
    if (!ed.fresh && sameWords(wb?.shapes ?? [], s, words, ed.why)) return setEditing(undefined);
    // Only the words change, on the shape as it is now; the drawing it was made from goes the first time.
    const save = (f: (now: SketchShape) => SketchShape, why: string) =>
      void saveEdit(async () => put([f(shapeNow(wb?.shapes ?? [], s, ed.fresh))], why, wb?.shapes.some((x) => x.id === s.id) ? undefined : ed.from, ask));
    if (s.kind === "sticky") save((now) => withWords(now, words), "a sticky note on a whiteboard");
    else if (s.kind === "block") save((now) => withWords(now, words), `block "${text}" on a whiteboard`);
    else if (s.kind === "region") save((now) => withWords(now, words), `board region for ${text} on a whiteboard`);
    else if (s.kind === "ref") save((now) => (now.kind === "ref" ? { ...now, to: refTarget(project, text) } : now), `a link to ${text} on a whiteboard`);
    else setEditing(undefined);
  };

  // ---------- Right-click: give a drawing its meaning (D0173) ----------
  const onMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!wb || !project || boxOpen) return;
    // Right-clicked while drawing (Draw passes it on): the menu is for this whiteboard, so drawing stops.
    if (drawing) drawMode.set(false);
    const p = local(e), ctx = canvas.current!.getContext("2d")!;
    const base = { x: e.clientX, y: e.clientY, at: p };
    const edge = inkAt(p, true);
    const shape = edge ? undefined : hitWhiteboard(wb, view, p, ctx);
    const inside = edge || shape ? undefined : inkAt(p, false);
    if (shape) {
      if (!selected.has(shape.id)) setSelected(new Set([shape.id]));
      return setMenu({ ...base, on: "shape", shape });
    }
    const ink = edge ?? inside;
    setMenu(ink ? { ...base, on: "ink", hit: ink } : { ...base, on: "empty" });
  };
  /** Turn a drawing into a shape with a meaning: the drawing goes, the shape takes its place (one undoable edit). */
  const make = (kind: "block" | "outline" | "region" | "ref" | "sticky", h: InkHit) => {
    setMenu(undefined);
    const b = bbox(strokeOutline(h.s));
    const box = { x: b.x, y: b.y, w: Math.max(b.w, 4), h: Math.max(b.h, 4) };
    const at = toScreen(view, { x: box.x, y: box.y });
    const words = h.s.shape === "text" ? (h.s.text ?? "") : "";
    if (kind === "outline") {
      // A drawn rectangle (or anything not closed) is its box; a closed freehand loop keeps its shape.
      const pts = h.s.points, closed = !h.s.shape && pts.length >= 4 && Math.hypot(pts[0]!.x - pts.at(-1)!.x, pts[0]!.y - pts.at(-1)!.y) < Math.max(box.w, box.h) * 0.2;
      const points = closed ? thin(pts, 1).map(({ x, y }) => ({ x, y })) : [{ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y }, { x: box.x + box.w, y: box.y + box.h }, { x: box.x, y: box.y + box.h }];
      return void put([{ id: newId(), kind: "outline", points, ...typed }], `a board outline ${Math.round(box.w)}×${Math.round(box.h)} mm on a whiteboard`, h);
    }
    if (kind === "block") return setEditing({ shape: { id: newId(), kind: "block", box, label: "", ...typed }, at, text: words, from: h, fresh: true });
    if (kind === "region") return setEditing({ shape: { id: newId(), kind: "region", box, ref: "", ...typed }, at, text: words, from: h, fresh: true });
    if (kind === "ref") return setEditing({ shape: { id: newId(), kind: "ref", at: { x: box.x, y: box.y }, to: { type: "part", ref: "?" }, ...typed }, at, text: words, from: h, fresh: true });
    setEditing({ shape: { id: newId(), kind: "sticky", at: { x: box.x, y: box.y }, text: "", w: Math.max(40, box.w), h: Math.max(30, box.h), color: "yellow", ...typed }, at, text: words, multiline: true, from: h, fresh: true });
  };
  /** A sticky note typed where the menu was opened. */
  const noteAt = (p: Pt) => {
    setMenu(undefined);
    setEditing({ shape: { id: newId(), kind: "sticky", at: toSpace(view, p), text: "", w: 40, h: 30, color: "yellow", ...typed }, at: p, text: "", multiline: true, fresh: true });
  };
  const eraseInk = (h: InkHit) => (setMenu(undefined), void dispatch(unInk(h), "erased a drawing on a whiteboard"));
  // Closing the menu: a click elsewhere, Escape.
  useEffect(() => {
    if (!menu) return;
    const doc = root.current?.ownerDocument ?? document;
    const away = (e: Event) => !(e.target as Element | null)?.closest?.(".whiteboard-menu") && setMenu(undefined);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(undefined);
    doc.addEventListener("pointerdown", away, true);
    doc.addEventListener("keydown", esc, true);
    return () => (doc.removeEventListener("pointerdown", away, true), doc.removeEventListener("keydown", esc, true));
  }, [!!menu]);

  // ---------- Pictures: choose, paste, drop ----------
  const picker = useRef<HTMLInputElement>(null);
  /** Pictures at a point of the canvas (their top-left corner), else centred in the view. */
  const addPictures = async (files: Blob[], at?: Pt) => {
    if (!wb) return;
    const where = toSpace(view, at ?? { x: size.w / 2, y: size.h / 2 });
    const shapes: SketchShape[] = [];
    for (const [i, f] of files.filter((x) => x.type.startsWith("image/")).entries()) {
      try {
        const pic = await pictureOf(f);
        const w = Math.min(80, pic.w / 4), h = (w * pic.h) / pic.w;
        const name = (f as File).name;
        const x = (at ? where.x : where.x - w / 2) + i * 10, y = (at ? where.y : where.y - h / 2) + i * 10;
        shapes.push({ id: newId(), kind: "image", box: { x, y, w, h }, src: pic.src, ...(name ? { alt: name } : {}), ...typed });
      } catch (e) {
        toast((e as Error).message);
      }
    }
    if (shapes.length) void put(shapes, shapes.length === 1 ? "a picture on a whiteboard" : `${shapes.length} pictures on a whiteboard`);
  };
  /** Insert photo → Paste: what's on the clipboard (a picture, else text as a sticky), where the menu was opened. */
  const pasteFromClipboard = async (at: Pt) => {
    setMenu(undefined);
    try {
      const items = await navigator.clipboard.read();
      const pics: Blob[] = [];
      for (const it of items) {
        const type = it.types.find((t) => t.startsWith("image/"));
        if (type) pics.push(await it.getType(type));
      }
      if (pics.length) return void addPictures(pics, at);
      toast("No picture on the clipboard: copy one first (or press Ctrl+V over the whiteboard)");
    } catch {
      toast("The browser didn't let Zhinü read the clipboard: press Ctrl+V over the whiteboard instead");
    }
  };
  /** Pictures among the design's files (the explorer's), for Insert photo. */
  const pictureFiles = distinctFiles(z.files, z.designPathOf).filter((f) => IMAGE.test(f.path) && /^disk:(design|source|workspace):/.test(f.id)).slice(0, 12);
  const pictureFromFile = async (f: (typeof pictureFiles)[number], at: Pt) => {
    setMenu(undefined);
    if (!client) return;
    const [, root, ...rest] = f.id.split(":");
    try {
      const r = await client.call("files.readBytes", { root: root as "design" | "source" | "workspace", path: rest.join(":") });
      const ext = f.path.split(".").pop()!.toLowerCase();
      const bytes = fromBase64(r.base64);
      await addPictures([new File([bytes.buffer as ArrayBuffer], f.path.split("/").pop()!, { type: MIME[ext] ?? "image/png" })], at);
    } catch (e) {
      toast((e as Error).message);
    }
  };
  // Pasting (D0161): the window's paste goes to the whiteboard in front, not only to a focused canvas.
  const pointer = useRef<Pt | undefined>(undefined);
  const onPaste = (e: ClipboardEvent) => {
    if (!e.clipboardData || e.defaultPrevented || typing(e.target)) return;
    const files = [...e.clipboardData.items].filter((i) => i.type.startsWith("image/")).flatMap((i) => {
      const f = i.getAsFile();
      return f ? [f] : [];
    });
    const text = files.length ? "" : e.clipboardData.getData("text/plain").trim();
    if (!files.length && !text) return;
    e.preventDefault();
    if (!wb || !canEdit) return toast(canEdit ? "No whiteboard to paste on" : "Your role can look at whiteboards but not change them");
    if (files.length) return void addPictures(files, pointer.current);
    // Text: a sticky note, sized to the words.
    const at = toSpace(view, pointer.current ?? { x: size.w / 2 - 20 * view.k, y: size.h / 2 - 15 * view.k });
    const lines = text.split("\n");
    const w = Math.min(90, Math.max(40, Math.max(...lines.map((l) => l.length)) * 1.4));
    const h = Math.min(90, Math.max(30, (lines.length + Math.ceil(text.length / (w / 1.6))) * 3.2 + 8));
    void put([{ id: newId(), kind: "sticky", at, text: text.slice(0, 4000), w, h, color: "yellow", ...typed }], "a pasted note on a whiteboard");
  };
  const pasteRef = useRef(onPaste);
  pasteRef.current = onPaste;
  useEffect(() => {
    const el = root.current;
    const win = el?.ownerDocument.defaultView;
    if (!el || !win) return;
    frontBoard = panelId; // opening it puts it in front
    const inside = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return el.getClientRects().length > 0 && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      // Its own window (the title too) puts it in front; another window takes it away; anything over it
      // that isn't a window (Draw's ink layer, a menu) counts by where it is.
      const win = t?.closest?.(".dv-groupview");
      if (el.contains(t) || win?.contains(el)) frontBoard = panelId;
      else if (win) frontBoard = frontBoard === panelId ? undefined : frontBoard;
      else if (inside(e)) frontBoard = panelId;
    };
    const onMove = (e: PointerEvent) => {
      const c = el.querySelector(".scratch-canvas")?.getBoundingClientRect();
      if (c && e.clientX >= c.left && e.clientX <= c.right && e.clientY >= c.top && e.clientY <= c.bottom) pointer.current = { x: e.clientX - c.left, y: e.clientY - c.top };
    };
    const paste = (e: ClipboardEvent) => frontBoard === panelId && el.getClientRects().length > 0 && pasteRef.current(e);
    // Browsers fire a paste reliably only into a text field: on Ctrl+V the focus goes, for that moment,
    // to a hidden one in this window, so the paste arrives whatever had the focus (D0161).
    const catcher = el.querySelector<HTMLTextAreaElement>("[data-paste-catcher]");
    const onKeyDown = (e: KeyboardEvent) => {
      if (!catcher || frontBoard !== panelId || el.getClientRects().length === 0 || typing(e.target)) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "v") return;
      // Ours: the schematic's own Ctrl+V (paste a copied piece, which cancels the browser's paste) doesn't see it.
      e.stopPropagation();
      const before = win.document.activeElement as HTMLElement | null;
      catcher.value = "";
      catcher.focus({ preventScroll: true });
      win.setTimeout(() => {
        if (win.document.activeElement !== catcher) return;
        if (before && before !== win.document.body) before.focus({ preventScroll: true });
        else catcher.blur();
      }, 0);
    };
    win.addEventListener("keydown", onKeyDown, true);
    // Brought forward (the Whiteboards button, an agent showing one): in front again.
    const shown = () => (frontBoard = panelId);
    window.addEventListener("zhinu-scratch", shown);
    win.addEventListener("pointerdown", onDown, true);
    win.addEventListener("pointermove", onMove, true);
    win.document.addEventListener("paste", paste);
    return () => {
      win.removeEventListener("pointerdown", onDown, true);
      win.removeEventListener("pointermove", onMove, true);
      win.document.removeEventListener("paste", paste);
      window.removeEventListener("zhinu-scratch", shown);
      win.removeEventListener("keydown", onKeyDown, true);
      if (frontBoard === panelId) frontBoard = undefined;
    };
  }, [panelId, !!wb, !!project]);
  const onDrop = (e: React.DragEvent) => {
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    void addPictures(files, local(e));
  };

  // ---------- The selection: remove, connect, expand, place ----------
  const sel = wb ? wb.shapes.filter((s) => selected.has(s.id)) : [];
  const selBlocks = sel.filter((s) => s.kind === "block");
  const selBoard = sel.filter((s) => s.kind === "region" || s.kind === "connector" || s.kind === "outline");
  const sheets = useMemo(() => (project ? sheetInstances(project) : []), [project?.sheets]);
  const deleteSelected = () => {
    if (!wb || !sel.length) return;
    void dispatch([{ type: "sketch.shapes.remove", args: { sketch: wb.id, ids: sel.map((s) => s.id) } }], `removed ${sel.length} shape${sel.length === 1 ? "" : "s"} from a whiteboard`);
    setSelected(new Set());
  };
  const connect = () => {
    if (selBlocks.length !== 2) return;
    void put([{ id: newId(), kind: "link", from: selBlocks[0]!.id, to: selBlocks[1]!.id, path: [], ...typed }], "linked two blocks on a whiteboard");
  };
  const expand = async (sheet?: string, nport = false) => {
    if (!wb || !client) return;
    try {
      const r = await client.call("sketch.expand", { sketch: wb.id, blocks: selBlocks.map((b) => b.id), pace: 400, ...(sheet && !wb.sheet ? { sheet } : {}), ...(nport ? { nport: true } : {}) });
      toast(r.blocks.length ? `Built ${r.blocks.length} block${r.blocks.length === 1 ? "" : "s"} as a proposal: keep or drop it on the schematic.` : `Nothing to build${r.skipped ? ` (${r.skipped} already built)` : ""}.`);
    } catch (e) {
      toast((e as Error).message);
    }
  };
  const place = async () => {
    if (!wb || !client) return;
    try {
      const r = await client.call("layout.placement.plan", { sketch: wb.id, shapes: selBoard.map((s) => s.id) });
      toast(`Placed ${r.placed} part${r.placed === 1 ? "" : "s"}${r.unplaced ? `, ${r.unplaced} not placed` : ""}: see the layout view.`);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (boxOpen || (e.target as HTMLElement).closest("input, textarea, select")) return;
    if ((e.key === "Delete" || e.key === "Backspace") && sel.length) (e.preventDefault(), e.stopPropagation(), deleteSelected());
    else if (e.key === "Escape") setSelected(new Set());
  };

  if (!project) return <div className="panel-empty">{z.src.status || "Loading…"}</div>;
  const tabMenu = (k: { id: string }) => (e: React.MouseEvent) => (e.preventDefault(), setMenu({ x: e.clientX, y: e.clientY, at: { x: 0, y: 0 }, on: "tab", board: k.id }));
  const item = (label: string, run: () => void, title?: string, disabled?: boolean) => (
    <button role="menuitem" onClick={run} {...(title ? { title } : {})} {...(disabled ? { disabled } : {})}>{label}</button>
  );
  const menuBody = (m: Menu) => {
    if (m.on === "tab") {
      const k = boards.find((x) => x.id === m.board);
      if (!k) return null;
      return (
        <>
          <span className="menu-label">{k.name}</span>
          <button role="menuitemcheckbox" aria-checked={!!k.board} disabled={!client} onClick={() => (setMenu(undefined), toggleBoard(k))} title="The board's whiteboard: its board shapes are drawn over the layout view, and placement reads it first">
            <span className="menu-check">{k.board ? "✓" : ""}</span>The board's whiteboard
          </button>
          {canEdit && item("Rename", () => (setMenu(undefined), setChosen(k.id), setNaming(k.name)))}
          {canEdit && item("Delete whiteboard…", () => (setMenu(undefined), remove(k)))}
        </>
      );
    }
    if (!canEdit) return <span className="menu-label">Your role can look at whiteboards but not change them</span>;
    if (m.on === "ink") {
      const h = m.hit;
      return (
        <>
          <span className="menu-label">{h.s.shape === "text" ? `"${h.s.text ?? ""}"` : "A drawing"}{h.s.by?.kind === "agent" ? " (an agent's)" : ""}</span>
          {item("Make block…", () => make("block", h), "A sketched block (D0133): name it (\"buck 12→5 V\"); selected blocks expand into a schematic, or into n-port blocks")}
          {item("Board outline", () => make("outline", h), "The board's outline (D0085), in mm, from what you drew")}
          {item("Board region for…", () => make("region", h), "Where a part or block goes on the board (D0094): say which (U3 or a block's id)")}
          {item("Link to…", () => make("ref", h), "A link to a part (U3), a net (VBUS) or a file (sims/x.cir:2)")}
          {item("Text note", () => make("sticky", h), "A sticky note in its place, with the text typed in it")}
          <hr />
          {h.s.shape === "text" && item("Edit text", () => (setMenu(undefined), editInkText(h)))}
          {item("Erase", () => eraseInk(h))}
        </>
      );
    }
    if (m.on === "empty") {
      if (m.photo)
        return (
          <>
            <span className="menu-label">Insert photo</span>
            {item("Paste", () => void pasteFromClipboard(m.at), "The picture on the clipboard (Ctrl+V over the whiteboard does the same)")}
            {item("Choose a file…", () => (setMenu(undefined), (pointer.current = m.at), picker.current?.click()), "A picture or screenshot from this computer (dropping one on the whiteboard works too)")}
            {pictureFiles.length > 0 && <hr />}
            {pictureFiles.length > 0 && <span className="menu-label">From the cell's files</span>}
            {pictureFiles.map((f) => <span key={f.id} style={{ display: "contents" }}>{item(f.path.split("/").pop()!, () => void pictureFromFile(f, m.at), f.path)}</span>)}
          </>
        );
      return (
        <>
          {item("Insert photo…", () => setMenu({ ...m, photo: true }), "Paste a picture, choose a file, or pick one from the cell's files")}
          {item("Text note", () => noteAt(m.at), "A sticky note: type, then Ctrl+Enter")}
        </>
      );
    }
    // A shape: what it (and the rest of the selection) can do.
    const sh = m.shape;
    const n = sel.length || 1;
    return (
      <>
        {(sh.kind === "sticky" || sh.kind === "block" || sh.kind === "region") && item(sh.kind === "sticky" ? "Edit text" : sh.kind === "block" ? "Rename block…" : "Change what goes here…", () => (setMenu(undefined), editShape(sh)))}
        {sh.kind === "ref" && item("Open", () => (setMenu(undefined), follow(sh)))}
        {selBlocks.length === 2 && item("Connect", () => (setMenu(undefined), connect()), "An arrow from the first block to the second (a link: a net between them when expanded)")}
        {selBlocks.length > 0 && item("Expand into schematic", () => (setMenu(undefined), void expand()), "Build the selected blocks into a schematic by plain code (block templates, D0133; a block with no template becomes an n-port block), as a proposal you keep or drop")}
        {selBlocks.length > 0 && item(selBlocks.length === 1 ? "Make n-port block" : "Make n-port blocks", () => (setMenu(undefined), void expand(undefined, true)), "Each selected block as one generic box with a pin per link (D0212): on the schematic now, bound to a real part or circuit later")}
        {selBlocks.length > 0 && !wb?.sheet && sheets.slice(1).map((x) => <span key={x.path} style={{ display: "contents" }}>{item(`Expand into schematic on ${x.file}`, () => (setMenu(undefined), void expand(x.path)))}</span>)}
        {selBoard.length > 0 && item("Place from these", () => (setMenu(undefined), void place()), "Place parts from the selected board regions (and the outline), as a proposal shown on the board view (D0094)")}
        <hr />
        {item(n > 1 ? `Remove ${n} shapes` : "Remove", () => (setMenu(undefined), deleteSelected()))}
      </>
    );
  };
  return (
    <div className="scratch-panel whiteboard-panel" ref={root}>
      <textarea className="paste-catcher" data-paste-catcher tabIndex={-1} aria-hidden="true" defaultValue="" />
      <div className="scratch-bar" role="toolbar" aria-label="Whiteboards">
        {boards.length > 1 && boards.map((k) => (
          <button key={k.id} className={`chip${k.id === wb?.id ? " on" : ""}`} aria-pressed={k.id === wb?.id} onClick={() => setChosen(k.id)} onContextMenu={tabMenu(k)} title={`${k.board ? "The board's whiteboard: drawn over the layout view. " : k.sheet ? "Blocks drawn on a sheet. " : ""}Right-click: the board's whiteboard, rename, delete`}>
            {k.name}
            {k.board ? " ▭" : ""}
          </button>
        ))}
        {wb && naming !== undefined ? (
          <input autoFocus aria-label="Whiteboard name" value={naming} onChange={(e) => setNaming(e.target.value)} onBlur={() => rename(naming)} onKeyDown={(e) => (e.key === "Enter" ? rename(naming) : e.key === "Escape" ? setNaming(undefined) : undefined)} />
        ) : wb && canEdit ? (
          <button className="name-edit" onClick={() => setNaming(wb.name)} onContextMenu={tabMenu(wb)} title="Click to rename this whiteboard (undoable); right-click: the board's whiteboard, delete" aria-label={`${wb.name}: rename`}>{wb.name}{wb.board ? " ▭" : ""} <span aria-hidden>✎</span></button>
        ) : (
          wb && <b onContextMenu={tabMenu(wb)}>{wb.name}</b>
        )}
        {canEdit && <button className="mini" onClick={() => void newBoard()} title="A new whiteboard for an idea: blocks, a board, notes, pictures, anything">＋ Whiteboard</button>}
        {wb && (
          <span className="whiteboard-modes" role="group" aria-label="Whiteboard tools">
            <button className={`chip${drawing ? "" : " on"}`} aria-pressed={!drawing} onClick={() => drawMode.set(false)} title="Click to select (Shift adds), drag to move, Shift-drag on empty space to select a box; right-click for what to do with it">Select</button>
            <button className={`chip${drawing ? " on" : ""}`} aria-pressed={drawing} onClick={() => drawMode.set(!drawing)} title="Draw on the whiteboard (D): pen, shapes, text. Then right-click a drawing to make it a block, a board outline or region, a link or a note">✎ Draw</button>
          </span>
        )}
        {sel.length > 0 && <span className="scratch-hint">{sel.length} selected · right-click for what to do</span>}
        <input ref={picker} type="file" accept="image/*" multiple hidden aria-label="Pictures" onChange={(e) => (e.target.files && void addPictures([...e.target.files], pointer.current), (e.target.value = ""))} />
      </div>
      {wb ? (
        <div
          className="scratch-area"
          data-ink-menu
          tabIndex={0}
          onWheel={onWheel}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onDoubleClick={onDouble}
          onContextMenu={onMenu}
          onKeyDown={onKey}
          onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
          onDrop={onDrop}
        >
          <canvas ref={canvas} className="scratch-canvas" aria-label={`Whiteboard ${wb.name}`} style={{ width: size.w, height: size.h }} />
          {rubber && <div className="whiteboard-rubber" style={{ left: Math.min(rubber.a.x, rubber.b.x), top: Math.min(rubber.a.y, rubber.b.y), width: Math.abs(rubber.b.x - rubber.a.x), height: Math.abs(rubber.b.y - rubber.a.y) }} />}
          <Refused why={editing?.why} at={editing?.at} under={editing?.multiline ? 120 : 36} />
          {editing?.inkText ? (
            <input
              key={editing.key}
              className="ink-text whiteboard-ink-edit"
              autoFocus={takesFocus(editing.why, root.current?.ownerDocument)}
              readOnly={!!editing.waiting}
              aria-label="Edit text"
              placeholder="Empty deletes it"
              value={editing.text}
              size={Math.max(8, editing.text.length + 2)}
              style={{ left: editing.at.x - 7.5, top: editing.at.y - 3.5, color: inkColor(editing.inkText.hit.s.color, z.dark), fontSize: editing.inkText.px }}
              onChange={(e) => setEditing({ ...editing, text: e.target.value })}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") (e.preventDefault(), finishEdit(true));
                else if (e.key === "Escape") (e.preventDefault(), finishEdit(false));
              }}
              onBlur={() => finishEdit(true)}
              onPointerDown={(e) => e.stopPropagation()}
            />
          ) : (
            editing && (
              <EditBox
                key={editing.key}
                at={editing.at}
                multiline={!!editing.multiline}
                value={editing.text}
                placeholder={editing.shape?.kind === "ref" ? "U3, VBUS or sims/x.cir:2" : editing.shape?.kind === "region" ? "U3 or a block's id" : editing.shape?.kind === "block" ? "What the block is" : "Write…"}
                onChange={(text) => setEditing({ ...editing, text })}
                onDone={finishEdit}
                waiting={!!editing.waiting}
                focus={takesFocus(editing.why, root.current?.ownerDocument)}
              />
            )
          )}
          {!wb.shapes.length && !wb.strokes.length && !inkIn(project.overlays, space!).length && !editing && (
            <div className="whiteboard-empty">Draw on it (✎ Draw, or D), then right-click a drawing to make it a block, a board outline or region, a link or a note. Right-click empty space to insert a photo or a text note; Ctrl+V pastes a picture or text, and you can drop a picture. Agents draw here too. Not exported to KiCad.</div>
          )}
        </div>
      ) : (
        <div className="panel-empty">
          {canEdit
            ? "This cell has no whiteboard. A whiteboard is a view of the cell, made on purpose: ＋ Whiteboard here, or the Workspace's Add a view… › Whiteboard."
            : "No whiteboards in this cell: someone who can edit the cell makes one (Add a view… › Whiteboard; an agent can too, when it sketches an idea)."}
          {canEdit && <> <button className="mini" onClick={() => void newBoard()}>＋ Whiteboard</button></>}
        </div>
      )}
      {menu && createPortal(
        <div
          className="ctx-menu whiteboard-menu"
          role="menu"
          aria-label="Whiteboard"
          style={{ left: menu.x, top: menu.y }}
          ref={(el) => {
            // Kept on screen.
            if (!el) return;
            const r = el.getBoundingClientRect(), win = el.ownerDocument.defaultView ?? window;
            if (r.right > win.innerWidth) el.style.left = `${Math.max(4, win.innerWidth - r.width - 4)}px`;
            if (r.bottom > win.innerHeight) el.style.top = `${Math.max(4, win.innerHeight - r.height - 4)}px`;
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {menuBody(menu)}
        </div>,
        root.current?.ownerDocument.body ?? document.body,
      )}
    </div>
  );
}

function EditBox({ at, multiline, value, placeholder, onChange, onDone, waiting, focus }: { waiting: boolean; focus: boolean; at: Pt; multiline: boolean; value: string; placeholder: string; onChange(v: string): void; onDone(keep: boolean): void }) {
  const style = { left: at.x, top: at.y };
  const keys = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") (e.preventDefault(), onDone(false));
    else if (e.key === "Enter" && (!multiline || e.ctrlKey || e.metaKey)) (e.preventDefault(), onDone(true));
  };
  return multiline ? (
    <textarea className="whiteboard-edit sticky" autoFocus={focus} readOnly={waiting} style={style} value={value} placeholder={placeholder} aria-label="Sticky note" onChange={(e) => onChange(e.target.value)} onKeyDown={keys} onBlur={() => onDone(true)} onPointerDown={(e) => e.stopPropagation()} />
  ) : (
    <input className="whiteboard-edit" autoFocus={focus} readOnly={waiting} style={style} value={value} placeholder={placeholder} aria-label={placeholder} onChange={(e) => onChange(e.target.value)} onKeyDown={keys} onBlur={() => onDone(true)} onPointerDown={(e) => e.stopPropagation()} />
  );
}
