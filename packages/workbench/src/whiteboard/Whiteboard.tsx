/**
 * The shared whiteboard panel (Zhinü D0142, D0173; shared in batch 9, D0228): named whiteboards in tabs,
 * ＋ Whiteboard, rename by clicking the name, Select and Draw. Draw is the app's one Draw (the ink layer,
 * D0107): ink on a whiteboard is kept by the app's `InkStore` in the whiteboard's place (`scratch`).
 * Select: click selects (Shift adds), drag moves, drag on empty space pans, Shift-drag selects a box,
 * the wheel zooms, Delete removes. Right-click gives a drawing its meaning (Make block…, Text note);
 * double-click edits a note's or a block's words, or puts a note on empty space.
 *
 * For an app whose whiteboards are kept through a `WhiteboardStore` (Niulang: `kb.whiteboard.*`). Zhinü's
 * whiteboard panel has more (board shapes, parts, nets, sheets, pictures, links) and edits through design
 * commands; it shares the drawing (draw.ts, view.ts), the ink layer and the look.
 */
import { bbox, type InkSpace, type KbWhiteboard, type Pt, type SketchShape, type StrokeAuthor, strokeOutline } from "@zhinu/core";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { InkMark, InkStore, WhiteboardStore } from "../adapters.ts";
import { designTarget } from "../ink/design-target.ts";
import { distanceToStroke, drawStroke } from "../ink/draw.ts";
import { drawMode, useDrawing, useDrawTarget } from "../ink/draw-mode.ts";
import type { InkMapping } from "../ink/InkLayer.tsx";
import { usePlaybackFrame } from "../ink/playback.ts";
import { Refused, takesFocus, useBox } from "../keep-typed.tsx";
import { sameWords } from "./shape-words.ts";
import { type DrawBoardShapes, drawWhiteboard, hitWhiteboard, shapesIn } from "./draw.ts";
import { whiteboardEditor } from "./editor.ts";
import { lostWords } from "../settings/not-saved.ts";
import { colors, toScreen, toSpace, type View } from "./view.ts";

const noMarks: InkMark[] = [];
const noSub = () => () => undefined;
type Menu = { x: number; y: number; at: Pt } & ({ on: "shape"; shape: SketchShape } | { on: "ink"; mark: InkMark } | { on: "empty" });

export interface WhiteboardProps {
  store: WhiteboardStore;
  /** Where Draw's ink on a whiteboard is kept (its `scratch` place). */
  ink?: InkStore | undefined;
  /** Who makes new shapes (the session stamps it again, D0016). */
  by: StrokeAuthor;
  dark: boolean;
  /** A unique id for this window (its draw target). */
  panelId: string;
  canEdit?: boolean;
  /** Board shapes, if the app draws them. */
  drawBoard?: DrawBoardShapes;
  onTitle?: (t: string) => void;
  toast?: (text: string) => void;
  /**
   * Show this board (Niulang's Items opens a board by name, Niulang D0215): a new `n` each time it is asked, so the
   * same board asked again after the person picked another still comes to the front. The list is read again first
   * (the board may have just been made).
   */
  pick?: { id: string; n: number } | undefined;
  /**
   * The app is still opening a cell for this window (Niulang: a cell asked for, its open not finished): the panel shows
   * that it is loading, never "Open a cell" (batch 36 f2).
   */
  opening?: boolean | undefined;
  /** The cell the app is moving the store to (its `home` once the app's effect has run): loading until it has. */
  home?: string | undefined;
}

export function Whiteboard({ store, ink, by, dark, panelId, canEdit = true, drawBoard, onTitle, toast = () => undefined, pick, opening = false, home }: WhiteboardProps) {
  const drawing = useDrawing();
  const frame = usePlaybackFrame();
  const editor = useMemo(() => whiteboardEditor(store, by), [store, by.kind, by.id, by.model]);
  const [list, setList] = useState<{ id: string; name: string; group?: string }[]>([]);
  /** The list as read for this store (an empty list still loading isn't "none"). */
  const [listed, setListed] = useState<{ store: WhiteboardStore; home: string | undefined }>();
  const [chosen, setChosen] = useState<string>();
  const [wb, setWb] = useState<KbWhiteboard>();
  /** The home `wb` was read from: copied cells share whiteboard ids. */
  const [wbHome, setWbHome] = useState<string>();
  const [version, setVersion] = useState(0);
  useEffect(() => store.subscribe?.(() => setVersion((n) => n + 1)), [store]);
  // A board asked for by name (Niulang D0215) is the one wanted: no first board is made beside it for this home, and
  // the list is read again before anything counts it (the board may have just been made).
  const [pickedHome, setPickedHome] = useState<string>();
  useEffect(() => {
    if (!pick) return;
    setChosen(pick.id);
    setPickedHome(store.home);
    setListed(undefined);
    setVersion((n) => n + 1);
  }, [pick?.n]);
  useEffect(() => {
    let live = true;
    // The home it was listed for (a store's home can change: Niulang's open item, D0080).
    const home = store.home;
    void store.list().then((l) => live && (setList(l), setListed({ store, home })), (e: Error) => toast(e.message));
    return () => void (live = false);
  }, [store, version]);
  const own = list.filter((b) => !b.group);
  // The store's own first, then the ones kept elsewhere (Niulang: the knowledge base's, D0080), under their heading.
  const shown = [...own, ...list.filter((b) => b.group)];
  const id = list.find((b) => b.id === chosen)?.id ?? own[0]?.id ?? shown[0]?.id;
  useEffect(() => {
    let live = true;
    if (!id) return setWb(undefined);
    const home = store.home;
    void store.get(id).then((b) => live && (setWb(b), setWbHome(home)), (e: Error) => toast(e.message));
    return () => void (live = false);
  }, [store, id, version]);
  // Still loading (batch 36 f2): a cell being opened, the list not yet read for this store and home, or the board in
  // front not yet read. Until then the panel says it is loading, not "Open a cell" or "no whiteboard yet".
  const loading = opening || (home !== undefined && store.home !== home) || listed?.store !== store || listed.home !== store.home || (!!id && (wb?.id !== id || wbHome !== store.home));
  useEffect(() => onTitle?.(wb ? `Whiteboard: ${wb.name}` : "Whiteboards"), [wb?.name]);
  /** Every edit saves, then the board is read again (another window may have changed it too). */
  const run = (p: Promise<unknown>) => void p.then(() => setVersion((n) => n + 1), (e: Error) => toast(e.message));

  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<View>({ k: 4, ox: -10, oy: -10 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  useEffect(() => setSelected(new Set()), [wb?.id]);
  const [redraws, setRedraws] = useState(0);
  // Shown on screen (a dock keeps an inactive tab mounted but hidden): the first board is made when the window is opened, not on page load.
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setOnScreen(el.clientWidth > 0 && el.clientHeight > 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The board being named, by id (batch 35 t8): ＋ Whiteboard names the new board, not the one still in front while
  // the store catches up (a slower store, Niulang's over the session, showed the input on the old board, which got the name).
  const [naming, setNaming] = useState<{ id: string; text: string }>();
  // Open until the board's store has its words (batch 47 item 7); one per whiteboard.
  const { box: editing, open: setEditing, send: saveEdit } = useBox<{ shape: SketchShape; at: Pt; text: string; fromInk?: InkMark; fresh?: boolean }>(wb && `${wbHome ?? ""}\u0001${wb.id}`, (b) => b.fromInk?.id ?? b.shape.id);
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

  // Draw's ink on this whiteboard (its place: `scratch`, by the whiteboard's id).
  const space: InkSpace | undefined = wb ? { type: "scratch", page: wb.id, name: wb.name } : undefined;
  const marks = useSyncExternalStore(ink?.subscribe ?? noSub, ink ? () => ink.marks() : () => noMarks, () => noMarks);
  const here = useMemo(() => (space ? marks.filter((m) => m.space.type === "scratch" && m.space.page === space.page) : []), [marks, space?.type === "scratch" ? space.page : ""]);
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
    [space?.type === "scratch" ? space.page : "", view, size],
  );
  useDrawTarget(
    space && mapping
      ? { ...designTarget({ id: `scratch:${panelId}`, el: () => root.current?.querySelector(".scratch-area"), canvas: () => canvas.current, space, mapping, name: `whiteboard "${wb!.name}"`, describe: () => ({ where: `on whiteboard "${wb!.name}"`, marks: [], text: "", anchors: [] }) })!, describe: undefined, info: () => ({ name: `whiteboard "${wb!.name}"`, size: { w: size.w / view.k, h: size.h / view.k } }) }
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
    drawWhiteboard(ctx, wb, view, colors(dark), dark, selected, () => setRedraws((n) => n + 1), drawBoard);
    for (const s of wb.strokes) drawStroke(ctx, s, (p) => toScreen(view, p), view.k, dark);
    if (!drawing) for (const m of here) for (const s of ink?.shown?.(m) ?? m.strokes) drawStroke(ctx, s, (p) => toScreen(view, p), view.k, dark);
  }, [here, wb, view, size, drawing, dark, frame, selected, redraws]);

  // ---------- Pointer: select, move, pan, box-select ----------
  const gesture = useRef<{ kind: "pan" | "move" | "box"; start: Pt; at: Pt; view: View } | undefined>(undefined);
  const [rubber, setRubber] = useState<{ a: Pt; b: Pt }>();
  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const ctx2d = () => canvas.current!.getContext("2d")!;
  const onDown = (e: React.PointerEvent) => {
    if (drawing || e.button !== 0 || !wb || boxOpen) return;
    const p = local(e);
    (e.target as Element).setPointerCapture?.(e.pointerId);
    root.current?.querySelector<HTMLElement>(".scratch-area")?.focus();
    const hit = hitWhiteboard(wb, view, p, ctx2d());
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
    if (g.kind === "move") {
      const dx = b.x - a.x, dy = b.y - a.y;
      const ids = [...selected].filter((id) => wb.shapes.some((s) => s.id === id && s.kind !== "link"));
      if (canEdit && Math.hypot(dx, dy) * view.k > 3 && ids.length) run(editor.move(wb.id, ids, dx, dy));
    } else if (g.kind === "box") setSelected(new Set([...selected, ...shapesIn(wb, { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }, ctx2d(), view)]));
  };
  const onWheel = (e: React.WheelEvent) => {
    const p = local(e);
    const k = Math.min(40, Math.max(0.3, view.k * Math.exp(-e.deltaY * 0.0015)));
    const at = toSpace(view, p);
    setView({ k, ox: at.x - p.x / k, oy: at.y - p.y / k });
  };
  /** Draw's ink under a canvas point, topmost first. */
  const inkAt = (p: Pt): InkMark | undefined => {
    const q = toSpace(view, p), reach = 8 / view.k;
    return [...here].reverse().find((m) => m.strokes.some((s) => distanceToStroke(q, s) <= reach + s.width / 2 || ((s.shape === "rect" || s.shape === "ellipse") && inBox(q, bbox(s.points)))));
  };
  const editShape = (s: SketchShape) => {
    if (s.kind === "sticky") setEditing({ shape: s, at: toScreen(view, s.at), text: s.text });
    else if (s.kind === "block") setEditing({ shape: s, at: toScreen(view, { x: s.box.x, y: s.box.y }), text: s.label });
  };
  // Its id from the start: sent again after an answer that never came, it is the same note, not a second one.
  const noteAt = (p: Pt) => setEditing({ shape: { id: globalThis.crypto?.randomUUID?.() ?? String(Date.now()), kind: "sticky", at: toSpace(view, p), text: "", w: 40, h: 30, color: "yellow", strokes: [], source: "typed", by }, at: p, text: "", fresh: true });
  const onDouble = (e: React.MouseEvent) => {
    if (!wb || drawing || !canEdit || boxOpen) return;
    const p = local(e);
    const hit = hitWhiteboard(wb, view, p, ctx2d());
    if (hit) editShape(hit);
    else noteAt(p);
  };
  const finishEdit = (keep: boolean) => {
    const ed = editing;
    if (!ed || !wb) return;
    const s = ed.shape;
    const text = s.kind === "sticky" ? ed.text : ed.text.trim();
    if (!ed.fresh && sameWords(wb.shapes, s, text, ed.why)) return setEditing(undefined);
    const save = (f: () => Promise<unknown>) => void saveEdit(() => f().then(() => setVersion((n) => n + 1)));
    if (keep && s.kind === "sticky" && text.trim()) save(() => editor.words(wb.id, s, text, ed.fresh));
    // A block made from a drawing: the ink goes with the same edit.
    else if (keep && s.kind === "block") save(() => editor.words(wb.id, s, text, ed.fresh).then(() => { if (ed.fromInk && ink) run(ink.erase([ed.fromInk.id])); }));
    else setEditing(undefined);
  };
  /** Make block… from Draw's ink: a block in the drawing's box, named by the person. */
  const blockFrom = (m: InkMark) => {
    setMenu(undefined);
    const r = bbox(m.strokes.flatMap((s) => strokeOutline(s)));
    const box = { x: r.x, y: r.y, w: Math.max(r.w, 4), h: Math.max(r.h, 4) };
    const words = m.strokes.find((s) => s.shape === "text")?.text ?? "";
    setEditing({ shape: { id: globalThis.crypto?.randomUUID?.() ?? String(Date.now()), kind: "block", box, label: "", strokes: [], source: "drawn", by }, at: toScreen(view, { x: box.x, y: box.y }), text: words, fromInk: m, fresh: true });
  };
  const onMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!wb || boxOpen || !canEdit) return;
    if (drawing) drawMode.set(false);
    const p = local(e);
    const base = { x: e.clientX, y: e.clientY, at: p };
    const shape = hitWhiteboard(wb, view, p, ctx2d());
    if (shape) {
      if (!selected.has(shape.id)) setSelected(new Set([shape.id]));
      return setMenu({ ...base, on: "shape", shape });
    }
    const m = inkAt(p);
    setMenu(m ? { ...base, on: "ink", mark: m } : { ...base, on: "empty" });
  };
  useEffect(() => {
    if (!menu) return;
    const doc = root.current?.ownerDocument ?? document;
    const away = (e: Event) => !(e.target as Element | null)?.closest?.(".whiteboard-menu") && setMenu(undefined);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(undefined);
    doc.addEventListener("pointerdown", away, true);
    doc.addEventListener("keydown", esc, true);
    return () => (doc.removeEventListener("pointerdown", away, true), doc.removeEventListener("keydown", esc, true));
  }, [!!menu]);

  const newBoard = () => run(editor.create().then((nid) => (setChosen(nid), setNaming({ id: nid, text: "" }))));
  // Never made by opening the window (Qixi Q0031, superseding D0348 here): a whiteboard is a view of the cell, made on
  // purpose (＋ Whiteboard, the Workspace's Add a view… › Whiteboard, or the agent's sketch tools).
  const rename = (id: string, name: string) => {
    setNaming(undefined);
    const k = shown.find((x) => x.id === id);
    if (k && name.trim() && name.trim() !== k.name) run(editor.rename(k.id, name).catch((e: Error) => lostWords(name, `The whiteboard is still called “${k.name}”: ${e.message}`)));
  };
  const removeSelected = () => wb && selected.size && (run(editor.removeShapes(wb.id, [...selected])), setSelected(new Set()));

  return (
    <div className="scratch-panel whiteboard-panel" ref={root}>
      <div className="scratch-bar" role="toolbar" aria-label="Whiteboards">
        {shown.map((k, i) => [
          k.group && k.group !== shown[i - 1]?.group ? <span key={`g:${k.group}`} className="scratch-hint" data-testid="whiteboard-group">{k.group}:</span> : null,
          k.id === wb?.id && naming?.id === k.id ? (
            <input key={k.id} className="whiteboard-edit" autoFocus aria-label="Whiteboard name" defaultValue={naming.text || k.name} onKeyDown={(e) => (e.key === "Enter" ? rename(k.id, e.currentTarget.value) : e.key === "Escape" && setNaming(undefined))} onBlur={(e) => rename(k.id, e.currentTarget.value)} />
          ) : k.id === wb?.id && canEdit ? (
            <button key={k.id} className="name-edit" onClick={() => setNaming({ id: k.id, text: k.name })} aria-label={`${k.name}: rename`} title="Click to rename this whiteboard">{k.name} <span aria-hidden>✎</span></button>
          ) : (
            <button key={k.id} className={`chip${k.id === wb?.id ? " on" : ""}`} aria-pressed={k.id === wb?.id} onClick={() => setChosen(k.id)}>{k.name}</button>
          ),
        ])}
        {canEdit && store.home && <button className="mini" onClick={newBoard} title="A new whiteboard (a page of this cell's whiteboard view)">＋ Whiteboard</button>}
        {wb && (
          <span className="whiteboard-modes" role="group" aria-label="Whiteboard tools">
            <button className={`chip${drawing ? "" : " on"}`} aria-pressed={!drawing} onClick={() => drawMode.set(false)} title="Click to select (Shift adds), drag to move, Shift-drag on empty space to select a box; right-click for what to do with it">Select</button>
            <button className={`chip${drawing ? " on" : ""}`} aria-pressed={drawing} onClick={() => drawMode.set(!drawing)} title="Draw on the whiteboard: pen, shapes, text. Then right-click a drawing to make it a block or a note">✎ Draw</button>
          </span>
        )}
        {selected.size > 0 && <span className="scratch-hint">{selected.size} selected · Delete removes · right-click for what to do</span>}
      </div>
      {wb ? (
        <div
          className="scratch-area"
          tabIndex={0}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onWheel={onWheel}
          onDoubleClick={onDouble}
          onContextMenu={onMenu}
          onKeyDown={(e) => {
            if ((e.key === "Delete" || e.key === "Backspace") && canEdit && !boxOpen) (e.preventDefault(), removeSelected());
          }}
        >
          <canvas ref={canvas} className="scratch-canvas" aria-label={`Whiteboard ${wb.name}`} style={{ width: size.w, height: size.h }} />
          {rubber && <div className="whiteboard-rubber" style={{ left: Math.min(rubber.a.x, rubber.b.x), top: Math.min(rubber.a.y, rubber.b.y), width: Math.abs(rubber.b.x - rubber.a.x), height: Math.abs(rubber.b.y - rubber.a.y) }} />}
          <Refused why={editing?.why} at={editing?.at} under={editing?.shape.kind === "sticky" ? 120 : 36} />
          {editing && (
            editing.shape.kind === "sticky" ? (
              <textarea key={editing.key} className="whiteboard-edit sticky" autoFocus={takesFocus(editing.why, root.current?.ownerDocument)} readOnly={!!editing.waiting} style={{ left: editing.at.x, top: editing.at.y }} value={editing.text} placeholder="A note" aria-label="Sticky note" onChange={(e) => setEditing({ ...editing, text: e.target.value })} onKeyDown={(e) => (e.stopPropagation(), e.key === "Escape" ? finishEdit(false) : e.key === "Enter" && (e.ctrlKey || e.metaKey) && finishEdit(true))} onBlur={() => finishEdit(true)} onPointerDown={(e) => e.stopPropagation()} />
            ) : (
              <input key={editing.key} className="whiteboard-edit" autoFocus={takesFocus(editing.why, root.current?.ownerDocument)} readOnly={!!editing.waiting} style={{ left: editing.at.x, top: editing.at.y }} value={editing.text} placeholder="Block name" aria-label="Block name" onChange={(e) => setEditing({ ...editing, text: e.target.value })} onKeyDown={(e) => (e.stopPropagation(), e.key === "Escape" ? finishEdit(false) : e.key === "Enter" && finishEdit(true))} onBlur={() => finishEdit(true)} onPointerDown={(e) => e.stopPropagation()} />
            )
          )}
          {!wb.shapes.length && !wb.strokes.length && !here.length && !editing && (
            <div className="whiteboard-empty">Draw on it (✎ Draw), then right-click a drawing to make it a block or a note. Double-click empty space for a note. Agents draw here too.</div>
          )}
        </div>
      ) : loading ? (
        <div className="panel-empty muted" aria-busy="true" data-testid="whiteboard-loading">Opening the whiteboard…</div>
      ) : (
        <div className="panel-empty">{store.home ? "This cell has no whiteboard yet." : "Open a cell: a whiteboard is a view of a cell."}{canEdit && store.home && <> <button className="mini" onClick={newBoard}>＋ Whiteboard</button></>}</div>
      )}
      {menu && (
        <div className="ctx-menu whiteboard-menu" role="menu" aria-label="Whiteboard" style={{ left: menu.x, top: menu.y }}>
          {menu.on === "ink" && (
            <>
              <button role="menuitem" onClick={() => blockFrom(menu.mark)}>Make block…</button>
              <button role="menuitem" onClick={() => (setMenu(undefined), noteAt(menu.at))}>Text note</button>
              <button role="menuitem" onClick={() => (setMenu(undefined), ink && run(ink.erase([menu.mark.id])))}>Erase the drawing</button>
            </>
          )}
          {menu.on === "shape" && (
            <>
              {(menu.shape.kind === "sticky" || menu.shape.kind === "block") && <button role="menuitem" onClick={() => (setMenu(undefined), editShape(menu.shape))}>Edit the words</button>}
              <button role="menuitem" onClick={() => (setMenu(undefined), removeSelected())}>Remove{selected.size > 1 ? ` ${selected.size}` : ""}</button>
            </>
          )}
          {menu.on === "empty" && <button role="menuitem" onClick={() => (setMenu(undefined), noteAt(menu.at))}>Text note</button>}
        </div>
      )}
    </div>
  );
}

const inBox = (q: Pt, b: { x: number; y: number; w: number; h: number }) => q.x >= b.x && q.x <= b.x + b.w && q.y >= b.y && q.y <= b.y + b.h;
