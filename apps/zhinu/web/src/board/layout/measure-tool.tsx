/**
 * Measure in the layout view (batch 28 e11, D0495): a 2D Niulang Measure (Niulang D0101, D0121–D0123, D0138).
 *
 *   - **Drag** (press, move, release): the quick ruler, gone on release.
 *   - **Click, click**: a kept measurement (`layout.measure.keep`), stored with the layout view's knowledge, kept
 *     against what each end snapped to, re-measured on every read, drawn in every window on the cell. Shift on the
 *     second click: a third click gives the angle at the second point (Niulang's three-point angle).
 *   - **Snapping** (`@zhinu/board` measure.ts, after KiCad's grid helper): pad centres and edges, track ends and centre
 *     lines, vias, outline and polygon corners and edges, courtyards, within `SNAP_PX`; a dot shows the point. Alt: no snap.
 *   - **The corner card** while measuring: the first pick, then the distance with Δx / Δy and the angle.
 *   - **Kept ones are objects**: Select picks one by its line or label (Shift adds), its card shows the value, both ends,
 *     what each is on and who kept it; Delete removes it; the Workspace tree lists them under the layout. Allowed in
 *     view only: they aren't changes to the board (e3).
 *   - **The label**: 14 px on a dark pill at the line's middle, beside it, on the side that covers less of the text, pads
 *     and parts nearby (weighted as e8's probes, D0490); only the distance. Δx / Δy go in the cards.
 */
import { clockTime } from "@qixi/workbench";
import { boardFromLayout, type LabelBox, type Layout, type LayoutMeasurement, type MeasureAnchor, measureBetween, angleAt, type NmPoint, placeMeasureLabel, snapMeasurePoint } from "@zhinu/board";
import type { SessionClient } from "@zhinu/core";
import { OBSTACLE_WEIGHT } from "@zhinu/render";
import { useEffect, useSyncExternalStore } from "react";
import type { OverlayView } from "../api.ts";
import { boardProbeObstacles } from "../probe-obstacles.ts";
import { type EditorState, type EditorStore, toMm } from "./store.ts";
import { registerLayoutCardRow, registerLayoutOverlay, registerLayoutTool, type ToolContext } from "./tools.ts";
import type { CardModel } from "./layout-card.ts";

/** Snap radius in screen px (FITTED: KiCad's `snapSize` is 25 px; a busy board at our zoom wants less). */
export const SNAP_PX = 10;
/** A press that moves more than this is a drag (the quick ruler), else a click. */
const DRAG_PX = 4;
/** The label's font: the shared UI's size (D0222). */
const LABEL_FONT = "600 14px system-ui, -apple-system, 'Segoe UI', 'Noto Sans', sans-serif";

export interface MeasurePick { at: NmPoint; anchor: MeasureAnchor; words: string; snapped: boolean }

/** What the tool is doing in one window (keyed by the window's store `get`, so two windows don't share a ruler). */
interface Live {
  hover?: MeasurePick;
  /** Click, click: the picks so far. */
  picks: MeasurePick[];
  /** Shift on the second click: wait for a third. */
  angle?: boolean;
  /** A press: where, and whether it became a drag. */
  press?: { pick: MeasurePick; screen: { x: number; y: number }; drag: boolean };
  /** The quick ruler while dragging. */
  quick?: { a: MeasurePick; b: MeasurePick };
  /** The last kept measurement's numbers, shown in the card until the next pick. */
  kept?: string;
}
const lives = new WeakMap<object, Live>();
const live = (ctx: Pick<ToolContext, "state">): Live => {
  let l = lives.get(ctx.state);
  if (!l) lives.set(ctx.state, (l = { picks: [] }));
  return l;
};

// The corner card reads the live state of the window in front through this tiny store (a drag doesn't render the editor).
let cardTick = 0;
const cardListeners = new Set<() => void>();
const bump = () => ((cardTick += 1), cardListeners.forEach((f) => f()));
const useCardTick = () => useSyncExternalStore((f) => (cardListeners.add(f), () => void cardListeners.delete(f)), () => cardTick, () => cardTick);

const nm = (p: { x: number; y: number }): NmPoint => ({ x: Math.round(p.x * 1e6), y: Math.round(p.y * 1e6) });

/** Where a pointer at board mm `p` measures from: the snap point, else the grid (Alt: exactly where it is). */
export function pickAt(ctx: ToolContext, p: { x: number; y: number }, free = false): MeasurePick {
  if (!free) {
    const hit = snapMeasurePoint(ctx.layout(), nm(p), SNAP_PX * ctx.mmPerPx() * 1e6);
    if (hit) return { at: hit.at, anchor: hit.anchor, words: hit.words, snapped: true };
  }
  const at = free ? nm(p) : ctx.snap(p);
  return { at, anchor: { on: "point", at }, words: "a free point", snapped: false };
}

/** "4.300 mm" in the layout's unit. */
export const lengthText = (ctx: Pick<ToolContext, "unit">, v: number, digits = 3) => `${((v / 1e6) * ctx.unit().perMm).toFixed(digits)} ${ctx.unit().name}`;
const deltas = (ctx: ToolContext, a: NmPoint, b: NmPoint) => {
  const n = measureBetween(a, b);
  return { n, text: `Δx ${lengthText(ctx, n.dx)}, Δy ${lengthText(ctx, n.dy)}, ${n.angle.toFixed(1)}°` };
};

// ---- Kept measurements in the store ---------------------------------------------------------------------------------

/** Read the kept measurements into a window's store. */
export async function loadMeasures(client: SessionClient, store: EditorStore): Promise<void> {
  try {
    const r = await client.call("layout.measure.get", {});
    const ids = new Set(r.measurements.map((m) => m.id));
    store.set({ measures: r.measurements, measureSel: (store.get().measureSel ?? []).filter((i) => ids.has(i)) });
  } catch {
    store.set({ measures: [] });
  }
}

/** The editor's hook: read them when the layout loads and whenever someone keeps or removes one on the cell. */
export function useMeasures(client: SessionClient | undefined, store: EditorStore, layout: Layout | null, fixed: boolean): void {
  const designId = store.get().designId;
  useEffect(() => {
    if (!client || fixed || !layout) return;
    void loadMeasures(client, store);
    return client.on("layoutMeasure", (e) => {
      if (e.designId === store.get().designId) void loadMeasures(client, store);
    });
    // A new layout revision re-measures (parts moved): the server measures on read.
  }, [client, store, designId, fixed, layout]);
}

/** Keep one through the session (D0004); every window hears `layoutMeasure` and reads them again. */
async function keep(ctx: ToolContext, picks: MeasurePick[]): Promise<void> {
  // A board file shown as it is (no cell layout behind it): measured, not kept.
  if (!ctx.client || !ctx.state().designId) {
    const n = measureBetween(picks[0]!.at, picks[1]!.at);
    live(ctx).kept = `${lengthText(ctx, n.distance)} (not kept: this board isn't a cell's own layout)`;
    return void bump();
  }
  try {
    const r = await ctx.client.call("layout.measure.keep", { a: picks[0]!.anchor, b: picks[1]!.anchor, ...(picks[2] ? { c: picks[2].anchor } : {}) });
    const m = r.measurement;
    live(ctx).kept = `${m.name} kept: ${m.angle !== undefined ? `${m.angle.toFixed(2)}°` : lengthText(ctx, m.numbers.distance)}`;
    ctx.set({ note: live(ctx).kept });
    bump();
  } catch (e) {
    ctx.toast((e as Error).message);
  }
}

/** Remove kept measurements (Delete, the card's Remove, the tree's menu). */
export async function removeMeasures(client: SessionClient | undefined, store: { set(patch: Partial<EditorState>): void }, ids: string[]): Promise<void> {
  if (!client || !ids.length) return;
  try {
    const r = await client.call("layout.measure.remove", { ids });
    store.set({ measures: r.measurements, measureSel: [], note: `${r.removed} measurement${r.removed === 1 ? "" : "s"} removed` });
  } catch (e) {
    window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: (e as Error).message }));
  }
}

// ---- Hit testing (Select) -------------------------------------------------------------------------------------------

/** Kept measurements' last drawn label boxes (screen px), per window: clicking a label picks it too. */
const labelBoxes = new WeakMap<object, Map<string, LabelBox>>();

function segDist(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const vx = b.x - a.x, vy = b.y - a.y, l2 = vx * vx + vy * vy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t));
}

/** The kept measurement under a board point (mm): its line within 5 px, or its label. */
export function measurementAt(ctx: ToolContext, p: { x: number; y: number }): string | undefined {
  const ms = (ctx.state().measures ?? []).filter((m) => !m.hidden);
  const tol = 5 * ctx.mmPerPx();
  let best: { id: string; d: number } | undefined;
  for (const m of ms) {
    const pts = [m.from, m.to, ...(m.third ? [m.third] : [])].map(toMm);
    for (let i = 0; i + 1 < pts.length; i++) {
      const d = segDist(p, pts[i]!, pts[i + 1]!);
      if (d <= tol && (!best || d < best.d)) best = { id: m.id, d };
    }
  }
  if (best) return best.id;
  const boxes = labelBoxes.get(ctx.state);
  const sp = lastView.get(ctx.state)?.project(p);
  if (boxes && sp) for (const [id, b] of boxes) if (sp.x >= b.x && sp.x <= b.x + b.w && sp.y >= b.y && sp.y <= b.y + b.h) return id;
  return undefined;
}
const lastView = new WeakMap<object, OverlayView>();

// ---- Drawing --------------------------------------------------------------------------------------------------------

const css = (name: string, fallback: string) => {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  } catch {
    return fallback;
  }
};

const boards = new WeakMap<Layout, ReturnType<typeof boardFromLayout>>();
const boardFor = (l: Layout) => {
  let b = boards.get(l);
  if (!b) boards.set(l, (b = boardFromLayout(l)));
  return b;
};

/** Obstacles near a line (screen px), weighted as the probes' (D0490), for the label. */
function obstaclesFor(ctx: ToolContext, v: OverlayView, a: NmPoint, b: NmPoint, reachPx: number): LabelBox[] {
  try {
    const mid = { x: (a.x + b.x) / 2e6, y: (a.y + b.y) / 2e6 };
    const obs = boardProbeObstacles(boardFor(ctx.layout()), (q) => v.project(q), [toMm(a), toMm(b), mid], reachPx / Math.max(v.scale, 1e-9));
    return obs.map((o) => ({ x: o.box.min.x, y: o.box.min.y, w: o.box.max.x - o.box.min.x, h: o.box.max.y - o.box.min.y, weight: OBSTACLE_WEIGHT[o.kind] }));
  } catch {
    return [];
  }
}

function dot(g: CanvasRenderingContext2D, q: { x: number; y: number }, color: string, r = 4) {
  g.beginPath();
  g.arc(q.x, q.y, r, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
  g.lineWidth = 1.5;
  g.strokeStyle = "#101018";
  g.stroke();
}

/** One line with its ticks, and the label at its middle; returns the label's box. */
function drawLine(g: CanvasRenderingContext2D, ctx: ToolContext, v: OverlayView, a: NmPoint, b: NmPoint, text: string, o: { color: string; dash?: number[]; width?: number; others?: LabelBox[]; tag?: string }): LabelBox | undefined {
  const qa = v.project(toMm(a)), qb = v.project(toMm(b));
  if (!qa || !qb) return undefined;
  g.save();
  g.strokeStyle = o.color;
  g.lineWidth = o.width ?? 1.5;
  g.setLineDash(o.dash ?? []);
  g.beginPath();
  g.moveTo(qa.x, qa.y);
  g.lineTo(qb.x, qb.y);
  g.stroke();
  // End ticks across the line (a dimension's look).
  const len = Math.hypot(qb.x - qa.x, qb.y - qa.y) || 1, nx = -(qb.y - qa.y) / len, ny = (qb.x - qa.x) / len;
  g.setLineDash([]);
  g.beginPath();
  for (const q of [qa, qb]) (g.moveTo(q.x - nx * 6, q.y - ny * 6), g.lineTo(q.x + nx * 6, q.y + ny * 6));
  g.stroke();
  // The label: 14 px on a dark pill, at the middle, on the side that covers less.
  g.font = LABEL_FONT;
  const words = o.tag ? `${text}  ${o.tag}` : text;
  const w = g.measureText(words).width + 12, h = 20;
  const place = placeMeasureLabel(qa, qb, { w, h }, [...obstaclesFor(ctx, v, a, b, 60), ...(o.others ?? [])]);
  g.translate(place.cx, place.cy);
  g.rotate(place.angle);
  g.fillStyle = "rgba(16, 16, 24, 0.85)";
  g.beginPath();
  g.roundRect(-w / 2, -h / 2, w, h, h / 2);
  g.fill();
  g.strokeStyle = o.color;
  g.lineWidth = 1;
  g.stroke();
  g.fillStyle = "#ffffff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(words, 0, 1);
  g.restore();
  const c = Math.abs(Math.cos(place.angle)), s = Math.abs(Math.sin(place.angle));
  const bw = w * c + h * s, bh = w * s + h * c;
  return { x: place.cx - bw / 2, y: place.cy - bh / 2, w: bw, h: bh };
}

/** Kept measurements, in every tool (the editor's overlays). */
registerLayoutOverlay((g, v, ctx) => {
  lastView.set(ctx.state, v);
  const s = ctx.state();
  const ms = (s.measures ?? []).filter((m) => !m.hidden);
  const boxes = new Map<string, LabelBox>();
  labelBoxes.set(ctx.state, boxes);
  // For tests and tools: where each label went and the middle of its line (screen px).
  const placed: { id: string; box: LabelBox; mid: { x: number; y: number } }[] = [];
  const canvas = g.canvas as HTMLCanvasElement | undefined;
  if (canvas?.dataset) canvas.dataset.measureLabels = "[]";
  if (!ms.length) return;
  const accent = css("--accent", "#b393ff"), ink = css("--agent-ink", "#ff9f43"), sel = new Set(s.measureSel ?? []);
  for (const m of ms) {
    const color = m.state === "lost" ? "#e5484d" : m.origin === "ai" ? ink : accent;
    const others = [...boxes.values()];
    const text = m.angle !== undefined ? `${m.angle.toFixed(1)}°` : lengthText(ctx, m.numbers.distance);
    const style = { color, width: sel.has(m.id) ? 3 : 1.5, others, ...(m.origin === "ai" ? { tag: "AI" } : {}), ...(m.state === "lost" ? { dash: [4, 4] } : {}) };
    let box: LabelBox | undefined;
    if (m.third) {
      drawLine(g, ctx, v, m.from, m.to, "", { ...style, others: [] });
      box = drawLine(g, ctx, v, m.to, m.third, text, style);
    } else box = drawLine(g, ctx, v, m.from, m.to, text, style);
    if (box) {
      boxes.set(m.id, box);
      const [p, q] = m.third ? [m.to, m.third] : [m.from, m.to];
      const qa = v.project(toMm(p)), qb = v.project(toMm(q));
      if (qa && qb) placed.push({ id: m.id, box, mid: { x: (qa.x + qb.x) / 2, y: (qa.y + qb.y) / 2 } });
    }
    if (sel.has(m.id)) for (const p of [m.from, m.to, ...(m.third ? [m.third] : [])]) {
      const q = v.project(toMm(p));
      if (q) dot(g, q, color, 3.5);
    }
  }
  if (canvas?.dataset) canvas.dataset.measureLabels = JSON.stringify(placed);
});

// ---- The tool -------------------------------------------------------------------------------------------------------

registerLayoutTool({
  id: "measure", edits: false, title: "Measure", key: "measure", words: ["ruler", "distance", "dimension", "keep measurement", "angle"], strip: ["layout.idle"], label: "Measure",
  start: (ctx) => {
    const l = live(ctx);
    (l.picks = []), (l.quick = undefined), (l.press = undefined), (l.kept = undefined), (l.angle = false);
    bump();
  },
  stop: (ctx) => {
    const l = live(ctx);
    (l.picks = []), (l.quick = undefined), (l.press = undefined), (l.hover = undefined), (l.angle = false);
    bump();
  },
  onKey(e, ctx) {
    const l = live(ctx);
    if (e.key === "Escape" && (l.picks.length || l.quick)) {
      (l.picks = []), (l.quick = undefined), (l.angle = false);
      ctx.redraw();
      bump();
      return true;
    }
    return false;
  },
  pointer: (ctx) => ({
    cursor: "crosshair",
    hover(p) {
      live(ctx).hover = pickAt(ctx, p);
      ctx.repaint();
      bump();
    },
    down(p, e) {
      const pick = pickAt(ctx, p, e.altKey);
      const v = lastView.get(ctx.state);
      live(ctx).press = { pick, screen: v?.project(p) ?? { x: 0, y: 0 }, drag: false };
      return true;
    },
    move(p, e) {
      const l = live(ctx);
      const pick = pickAt(ctx, p, e.altKey);
      l.hover = pick;
      if (l.press) {
        const q = lastView.get(ctx.state)?.project(p);
        if (!l.press.drag && q && Math.hypot(q.x - l.press.screen.x, q.y - l.press.screen.y) > DRAG_PX) l.press.drag = true;
        if (l.press.drag) l.quick = { a: l.press.pick, b: pick };
      }
      ctx.repaint();
      bump();
    },
    up(p, e) {
      const l = live(ctx);
      const press = l.press;
      l.press = undefined;
      if (!press) return;
      if (press.drag) {
        // The quick ruler: gone on release (e11: "keep that left click click and drag feature for quick eyeball measurements").
        l.quick = undefined;
      } else {
        l.kept = undefined;
        l.picks.push(press.pick);
        if (l.picks.length === 2 && e.shiftKey) l.angle = true;
        if ((l.picks.length === 2 && !l.angle) || l.picks.length === 3) {
          const picks = l.picks;
          (l.picks = []), (l.angle = false);
          void keep(ctx, picks);
        }
      }
      void p;
      ctx.redraw();
      bump();
    },
    // Two quick clicks are click, click here: the view's double-click (Fit) would move the board under the second one.
    dblclick() {},
    cancel() {
      const l = live(ctx);
      (l.press = undefined), (l.quick = undefined);
      ctx.redraw();
    },
  }),
  draw(g, v, ctx) {
    lastView.set(ctx.state, v);
    const l = live(ctx);
    const yellow = "#ffd84a";
    // The quick ruler (drag) and a pick in progress (click, click): dashed, with the live distance.
    const pair = l.quick ? [l.quick.a, l.quick.b] : l.picks.length && l.hover ? [l.picks.at(-1)!, l.hover] : undefined;
    if (l.picks.length === 2 && l.angle) drawLine(g, ctx, v, l.picks[0]!.at, l.picks[1]!.at, "", { color: yellow, dash: [6, 4] });
    if (pair) {
      const third = l.picks.length === 2 && l.angle && !l.quick;
      const text = third ? `${angleAt(l.picks[0]!.at, l.picks[1]!.at, pair[1]!.at).toFixed(1)}°` : lengthText(ctx, measureBetween(pair[0]!.at, pair[1]!.at).distance);
      drawLine(g, ctx, v, pair[0]!.at, pair[1]!.at, text, { color: yellow, dash: [6, 4] });
    }
    // Dots: the picks (filled), and the point the pointer snaps to now (D0121).
    for (const k of [...l.picks, ...(l.quick ? [l.quick.a] : [])]) {
      const q = v.project(toMm(k.at));
      if (q) dot(g, q, yellow);
    }
    const h = l.quick?.b ?? l.hover;
    if (h?.snapped) {
      const q = v.project(toMm(h.at));
      if (q) dot(g, q, "#4ade80", 4.5);
    }
  },
});

// ---- The corner card while measuring (Niulang D0122) ---------------------------------------------------------------

/** The card in the layout view's top-right corner while Measure is on. */
export function MeasureCard({ ctx }: { ctx: ToolContext }) {
  useCardTick();
  const l = live(ctx);
  const pair = l.quick ? [l.quick.a, l.quick.b] : l.picks.length ? [l.picks.at(-1)!, l.hover] : undefined;
  let title = "Measure", lines: string[];
  if (l.picks.length === 2 && l.angle) {
    const h = l.hover;
    title = h ? `${angleAt(l.picks[0]!.at, l.picks[1]!.at, h.at).toFixed(2)}°` : "Angle";
    lines = [`Vertex: ${l.picks[1]!.words}`, "Click the third point for the angle at the second. Esc drops the picks."];
  } else if (pair && pair[1]) {
    const d = deltas(ctx, pair[0]!.at, pair[1].at);
    title = lengthText(ctx, d.n.distance);
    lines = [d.text, `From ${pair[0]!.words} to ${pair[1].words}`, l.quick ? "Release: the ruler goes. Click, click keeps one." : "Click to keep it (Shift: on to an angle). Esc drops the first point."];
  } else if (l.picks.length) {
    lines = [`From ${l.picks[0]!.words}`, "Click the second point."];
  } else {
    lines = [...(l.kept ? [l.kept] : []), "Click, click: keep a measurement. Drag: a quick look. Alt: no snapping.", ...(l.hover?.snapped ? [`Snaps to ${l.hover.words}`] : [])];
  }
  return (
    <aside className="panel info layout-measure-card" data-testid="measure-card" aria-label="Measure card" onPointerDown={(e) => e.stopPropagation()}>
      <div className="muted">Measure</div>
      <div className="info-head"><h2 data-testid="measure-value">{title}</h2></div>
      {lines.map((t, i) => <div key={i} className="muted info-line">{t}</div>)}
    </aside>
  );
}

/** The selection card (e6's, D0492) for picked kept measurements: one's value and lines, or how many. */
export function measurementCard(ctx: Pick<ToolContext, "unit">, measures: readonly LayoutMeasurement[] | undefined, sel: readonly string[] | undefined): CardModel | undefined {
  const picked = (measures ?? []).filter((m) => sel?.includes(m.id));
  if (!picked.length) return undefined;
  if (picked.length > 1) return { kind: "measurement", title: `${picked.length} measurements`, lines: picked.map((m) => `${m.name}: ${measurementLines(ctx, m).title}`) };
  const m = picked[0]!;
  const { title, lines } = measurementLines(ctx, m);
  return { kind: "measurement", title: `${m.name}: ${title}`, lines, measurement: m.id };
}

/** The card's own row for measurements: Remove (Delete does the same; allowed in view only, D0495). */
registerLayoutCardRow({
  id: "measurement",
  render(card, ctx) {
    if (card.kind !== "measurement") return null;
    const ids = ctx.state().measureSel ?? [];
    return <div className="info-line" key="measurement-row"><button type="button" className="mini" data-testid="measure-remove" onClick={() => void removeMeasures(ctx.client, ctx, ids)}>Remove</button></div>;
  },
});

/** A kept measurement's own card lines (the selection card): value, Δx / Δy, both ends, who kept it. */
export function measurementLines(ctx: Pick<ToolContext, "unit">, m: LayoutMeasurement): { title: string; lines: string[] } {
  const title = m.angle !== undefined ? `${m.angle.toFixed(2)}°` : lengthText(ctx, m.numbers.distance);
  const pt = (p: NmPoint) => `(${((p.x / 1e6) * ctx.unit().perMm).toFixed(3)}, ${((p.y / 1e6) * ctx.unit().perMm).toFixed(3)})`;
  return {
    title,
    lines: [
      ...(m.angle === undefined ? [`Δx ${lengthText(ctx, m.numbers.dx)}, Δy ${lengthText(ctx, m.numbers.dy)}, ${m.numbers.angle.toFixed(1)}°`] : []),
      `From ${m.between[0]} ${pt(m.from)}`,
      `To ${m.between[1]} ${pt(m.to)}`,
      ...(m.third ? [`And ${m.between[2]} ${pt(m.third)}`] : []),
      `${m.origin === "ai" ? `By ${m.by ?? "an agent"} (AI)` : `By ${m.by ?? "a person"}`}${m.at ? `, ${clockTime(m.at)}` : ""}`,
      ...(m.state === "lost" ? [`Lost: ${m.why}. Drawn where it was.`] : ["Re-measured now: follows the parts it's on."]),
    ],
  };
}
