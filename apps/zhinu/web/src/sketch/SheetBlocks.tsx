/**
 * Blocks drawn on the schematic sheet itself (D0077, replacing the ✎ Sketch
 * panel of D0075): in ✎ Draw, the ⬚ Blocks toggle sends strokes to the
 * sheet's schematic sketch, and plain code (recognizeSketch) turns boxes into
 * blocks and arrows into links as they're drawn. Coordinates are sheet mm,
 * so expansion places each block's parts where it was drawn.
 *
 * Blocks and links are drawn over the sheet; while drawing blocks, their
 * label, role and signal name are typed in place. Every change is a sketch.*
 * command, so it's undoable and has the person's name on it; a stroke and
 * what it was recognised as are one undo step.
 */
import "./sketch.css";
import { blockGraph, type BlockShape, guessRole, type LinkShape, recognizeSketch, type Sketch, type SketchShape, SKETCH_ROLES, type SessionClient, type Stroke } from "@zhinu/core";
import { useEffect, useMemo, useRef, useState } from "react";
import type { InkShapes } from "@qixi/workbench";

type Pt = { x: number; y: number };
const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

/** Commands that empty a sketch: all its strokes, then any shapes left (typed ones have no strokes). */
export function clearSketch(k: Sketch): unknown[] {
  return [
    ...(k.strokes.length ? [{ type: "sketch.strokes.remove", args: { sketch: k.id, ids: k.strokes.map((s) => s.id) } }] : []),
    ...(k.shapes.length ? [{ type: "sketch.shapes.remove", args: { sketch: k.id, ids: k.shapes.map((s) => s.id) } }] : []),
  ];
}

/** Run commands as the person; failures become a toast. */
export function runner(client: SessionClient | undefined) {
  return (commands: unknown[], why?: string) =>
    client ? client.call("dispatch", { commands: commands as never, ...(why ? { why } : {}) }).catch((e: Error) => (toast(e.message), undefined)) : Promise.resolve(undefined);
}

/**
 * The ⬚ Blocks mode of a sheet's ink toolbar: strokes go to the sheet's
 * sketch (made with the first stroke, tied to the sheet), recognised as they
 * arrive. Strokes still on their way to the session stay shown.
 */
/**
 * Strokes on their way to the session, with the shapes they were read as.
 * The next stroke is recognised against the sketch *with* them, so a quick
 * arrowhead finds the link its shaft made a moment ago; and they stay shown
 * until the session has them (a ref, not only state: two strokes can land
 * before React renders).
 */
export function useInflight(k: Sketch | undefined) {
  const ref = useRef<{ stroke: Stroke; shapes: SketchShape[] }[]>([]);
  const [, bump] = useState(0);
  const have = new Set(k?.strokes.map((s) => s.id));
  if (ref.current.some((x) => have.has(x.stroke.id))) ref.current = ref.current.filter((x) => !have.has(x.stroke.id));
  const base = (): { strokes: Stroke[]; shapes: SketchShape[] } => {
    const shapes = new Map((k?.shapes ?? []).map((s) => [s.id, s]));
    for (const x of ref.current) for (const s of x.shapes) shapes.set(s.id, s);
    return { strokes: [...(k?.strokes ?? []), ...ref.current.map((x) => x.stroke)], shapes: [...shapes.values()] };
  };
  return {
    base,
    add(stroke: Stroke, shapes: SketchShape[]) {
      ref.current = [...ref.current, { stroke, shapes }];
      bump((n) => n + 1);
    },
    drop(id: string) {
      ref.current = ref.current.filter((x) => x.stroke.id !== id);
      bump((n) => n + 1);
    },
  };
}

/**
 * Recognition sizes for a sheet seen at `pxPerMm`: what counts as a box or
 * reaches a box is about what the person sees (as in the sketch panel at its
 * default zoom: 24 px boxes, 16 px reach), not sheet mm, so it works zoomed
 * in or out.
 */
export const sheetRecognition = (pxPerMm: number) => ({ minBlock: Math.max(0.5, 24 / pxPerMm), reach: Math.max(0.5, 16 / pxPerMm) });

export function useSheetBlocks(o: { client: SessionClient | undefined; sketch: Sketch | undefined; path: string; sheetName: string; on: boolean; setOn(on: boolean): void; pxPerMm: number }): InkShapes {
  const run = runner(o.client);
  /** The sketch being made by the first stroke, until the session has it. */
  const making = useRef<{ id: string; path: string } | undefined>(undefined);
  const k = o.sketch;
  if (k && making.current?.path === o.path) making.current = undefined;
  const inflight = useInflight(k);
  const strokes = inflight.base().strokes;

  /** The sketch id to draw into, and the command that makes it if it's new. */
  const target = (): { id: string; create: unknown[] } => {
    if (k) return { id: k.id, create: [] };
    if (making.current?.path === o.path) return { id: making.current.id, create: [] };
    const id = newId();
    making.current = { id, path: o.path };
    return { id, create: [{ type: "sketch.create", args: { id, name: `Blocks on ${o.sheetName}`, kind: "schematic", sheet: o.path } }] };
  };
  const failed = () => (making.current = undefined);

  return {
    label: "Blocks",
    title: "Draw blocks: boxes become blocks, lines or arrows between them links (plain code, no AI); name them in place. The chat can expand them into parts placed where you drew them.",
    on: o.on,
    toggle: o.setOn,
    strokes,
    onStroke(s) {
      const t = target();
      const now = inflight.base();
      const r = recognizeSketch({ strokes: [...now.strokes, s], shapes: now.shapes }, sheetRecognition(o.pxPerMm));
      inflight.add(s, r.shapes);
      const cmds: unknown[] = [...t.create, { type: "sketch.strokes.add", args: { sketch: t.id, strokes: [s] } }];
      if (r.shapes.length) cmds.push({ type: "sketch.shapes.put", args: { sketch: t.id, shapes: r.shapes } });
      void run(cmds, r.shapes.length ? `drew ${r.shapes.map((x) => `a ${x.kind}`).join(", ")} on the sheet` : "drew on the sheet's sketch").then((res) => {
        if (!res) (failed(), inflight.drop(s.id));

      });
    },
    onErase(ids) {
      if (k) void run([{ type: "sketch.strokes.remove", args: { sketch: k.id, ids } }], "erased sketch ink");
    },
    hasShapes: !!k?.shapes.length,
    clear() {
      if (k && (k.strokes.length || k.shapes.length)) void run(clearSketch(k), "cleared the blocks drawn on this sheet");
    },
    adoptLabel: "Ink → blocks",
    adopt(ink) {
      const base = k ?? { strokes: [], shapes: [] };
      const r = recognizeSketch({ strokes: [...base.strokes, ...ink], shapes: base.shapes }, sheetRecognition(o.pxPerMm));

      const inkIds = new Set(ink.map((s) => s.id));
      const used = new Set(r.shapes.flatMap((s) => s.strokes).filter((id) => inkIds.has(id)));
      if (!used.size) return void toast("No boxes or arrows between boxes in the ink here.");
      const t = target();
      return {
        used: [...used],
        commands: [...t.create, { type: "sketch.strokes.add", args: { sketch: t.id, strokes: ink.filter((s) => used.has(s.id)) } }, { type: "sketch.shapes.put", args: { sketch: t.id, shapes: r.shapes } }],
      };
    },
  };
}

/** A label/role editor that commits on Enter or leaving the field. */
function Field({ value, placeholder, label, list, className, onCommit }: { value: string; placeholder: string; label: string; list?: string; className?: string; onCommit(v: string): void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => text.trim() !== value && onCommit(text.trim());
  return (
    <input
      className={className}
      value={text}
      placeholder={placeholder}
      aria-label={label}
      {...(list ? { list } : {})}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        // Leaving the field commits (once).
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setText(value);
      }}
    />
  );
}

/** Where a line from a box's centre towards `p` leaves the box. */
function edgePoint(b: BlockShape["box"], p: Pt): Pt {
  const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const dx = p.x - c.x, dy = p.y - c.y;
  if (!dx && !dy) return c;
  const t = Math.min(dx ? b.w / 2 / Math.abs(dx) : Infinity, dy ? b.h / 2 / Math.abs(dy) : Infinity);
  return { x: c.x + dx * t, y: c.y + dy * t };
}

/** A link's points on screen: along the drawn path, ending on the boxes' edges. */
function linkPoints(l: LinkShape, f: BlockShape, t: BlockShape, toScreen: (p: Pt) => Pt): Pt[] {
  const mid = l.path.length > 2 ? l.path.slice(1, -1) : [];
  const fc = { x: f.box.x + f.box.w / 2, y: f.box.y + f.box.h / 2 }, tc = { x: t.box.x + t.box.w / 2, y: t.box.y + t.box.h / 2 };
  return [edgePoint(f.box, mid[0] ?? tc), ...mid, edgePoint(t.box, mid.at(-1) ?? fc)].map(toScreen);
}

/**
 * The sheet's blocks and links over the schematic. `editing` (drawing
 * blocks): labels, roles and signal names are fields in place, and blocks
 * and links can be removed; otherwise they're just drawn, and the schematic
 * underneath takes the clicks.
 */
export function SheetBlocks({ sketch, toScreen, editing, client }: { sketch: Sketch; toScreen(p: Pt): Pt; editing: boolean; client: SessionClient | undefined }) {
  const run = runner(client);
  const graph = useMemo(() => blockGraph(sketch), [sketch]);
  const byId = new Map(graph.blocks.map((b) => [b.id, b]));
  const put = (shape: SketchShape, why: string) => void run([{ type: "sketch.shapes.put", args: { sketch: sketch.id, shapes: [shape] } }], why);
  const remove = (id: string, what: string) => void run([{ type: "sketch.shapes.remove", args: { sketch: sketch.id, ids: [id] } }], `removed a ${what} (its ink stays)`);
  if (!graph.blocks.length) return null;
  return (
    <div className={`sheet-blocks${editing ? " editing" : ""}`} data-sketch={sketch.id}>
      <svg className="sheet-blocks-svg">
        <defs>
          <marker id="sheet-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" />
          </marker>
        </defs>
        {graph.blocks.map((b) => {
          const a = toScreen(b.box), c = toScreen({ x: b.box.x + b.box.w, y: b.box.y + b.box.h });
          return (
            <g key={b.id} className={`sketch-block${b.label ? "" : " unnamed"}`} data-id={b.id}>
              <rect x={a.x} y={a.y} width={c.x - a.x} height={c.y - a.y} rx={6} />
              {!editing && <text x={a.x + 4} y={a.y - 5}>{b.label || "unnamed block"}{b.role ? <tspan className="role"> · {b.role}</tspan> : null}</text>}
            </g>
          );
        })}
        {graph.links.map((l) => {
          const f = byId.get(l.from), t = byId.get(l.to);
          if (!f || !t) return null;
          const pts = linkPoints(l, f, t, toScreen);
          const m = mid(pts);
          return (
            <g key={l.id} className="sketch-link" data-id={l.id}>
              <polyline points={pts.map((p) => `${p.x},${p.y}`).join(" ")} markerEnd="url(#sheet-arrow)" />
              {!editing && l.label && <text x={m.x} y={m.y - 6} textAnchor="middle">{l.label}</text>}
            </g>
          );
        })}
      </svg>
      {editing &&
        graph.blocks.map((b) => {
          const a = toScreen(b.box), c = toScreen({ x: b.box.x + b.box.w, y: b.box.y + b.box.h });
          return (
            <div key={b.id} className="sheet-block-fields" data-block={b.id} style={{ left: a.x, top: a.y - 26, width: Math.max(150, c.x - a.x) }}>
              <Field
                className="label"
                value={b.label}
                placeholder="label, e.g. buck 12→5 V"
                label="Block label"
                onCommit={(label) => {
                  const role = b.role ?? guessRole(label);
                  put({ ...b, label, ...(role ? { role } : {}) }, `named a block "${label}"`);
                }}
              />
              <Field className="role" value={b.role ?? ""} placeholder="role" label="Block role" list="sheet-block-roles" onCommit={(role) => put(role ? { ...b, role } : (({ role: _r, ...rest }) => rest)(b), `block "${b.label}" is a ${role || "(no role)"}`)} />
              <button onPointerDown={(e) => e.stopPropagation()} onClick={() => remove(b.id, "block")} title="Remove this block (its ink stays)" aria-label="Remove block">×</button>
            </div>
          );
        })}
      {editing &&
        graph.links.map((l) => {
          const f = byId.get(l.from), t = byId.get(l.to);
          if (!f || !t) return null;
          const m = mid(linkPoints(l, f, t, toScreen));
          return (
            <div key={l.id} className="sheet-link-fields" data-link={l.id} style={{ left: m.x, top: m.y - 36 }}>
              <Field value={l.label ?? ""} placeholder="signal" label="Link signal" onCommit={(label) => put(label ? { ...l, label } : (({ label: _l, ...rest }) => rest)(l), `named a link "${label}"`)} />
              <button onPointerDown={(e) => e.stopPropagation()} onClick={() => put({ ...l, from: l.to, to: l.from, path: [...l.path].reverse() }, "reversed a link")} title="Reverse the direction" aria-label="Reverse link">Reverse</button>
              <button onPointerDown={(e) => e.stopPropagation()} onClick={() => remove(l.id, "link")} title="Remove this link (its ink stays)" aria-label="Remove link">Remove</button>
            </div>
          );
        })}
      {editing && (
        <datalist id="sheet-block-roles">
          {SKETCH_ROLES.map((r) => (
            <option key={r.role} value={r.role}>{r.label}</option>
          ))}
        </datalist>
      )}
    </div>
  );
}

const mid = (pts: Pt[]): Pt => {
  const a = pts[Math.floor(pts.length / 2) - (pts.length % 2 ? 0 : 1)]!, b = pts[Math.floor(pts.length / 2)]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};
