/**
 * Probes on the layout lean as on the schematic (D0490): the board viewer gives the one portable placement
 * (packages/render probe-place.ts `placeProbesAmong`) what is drawn near each tip, projected to the screen, so the 2D
 * view (top or bottom, mirrored) and the 3D view (any camera) place the same way, in screen px.
 *
 * Obstacles, weighted as on the schematic: silkscreen text (as text), part bodies (courtyard, else fab or silk, else
 * the pads' box: geometry.ts `footprintPolygon`), pads (as pins), tracks (as wires). Only what lies within a probe's
 * reach of a tip is projected. The result is kept until the board, the markers or the view's scale or turn change; a
 * pan reuses it (everything moves together on screen).
 *
 * Before D0490 the lean was fixed by polarity (red right, black left), so probes on R1's two pads, red on the left one
 * and black on the right one, leaned toward each other and crossed over R1. A `lean` set on a marker is still kept.
 */
import type { Board, Footprint, Point, Shape } from "@zhinu/board";
import { type Box, obstacle, PROBE, PROBE_SCALE, type Polarity, type ProbeObstacle, type ProbePlacement, placeProbesAmong } from "@zhinu/render";
import { footprintPolygon, padCorners } from "./geometry.ts";

/** A probe to place on the board: its tip in board mm, and in screen px now. */
export interface BoardProbe {
  at: Point;
  screen: Point;
  polarity: Polarity;
  /** Label width in px at the glyph's font (0: none). */
  labelWidth: number;
  /** The part whose pad it touches ("R1"), when known. */
  part?: string;
  /** A lean someone set (radians, screen y down): kept. */
  angle?: number;
}

type Project = (p: Point) => { x: number; y: number } | undefined;

const boxOf = (pts: ({ x: number; y: number } | undefined)[]): Box | undefined => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (!p) return undefined;
    x0 = Math.min(x0, p.x), y0 = Math.min(y0, p.y), x1 = Math.max(x1, p.x), y1 = Math.max(y1, p.y);
  }
  return Number.isFinite(x0) ? { min: { x: x0, y: y0 }, max: { x: x1, y: y1 } } : undefined;
};
const near = (b: Box, p: Point, r: number) => b.min.x - r <= p.x && p.x <= b.max.x + r && b.min.y - r <= p.y && p.y <= b.max.y + r;

/** Board-mm boxes of each footprint (body polygon and pads), once per board. */
const fpBoxes = new WeakMap<Board, Map<Footprint, Box>>();
function footprintBox(board: Board, f: Footprint): Box {
  let m = fpBoxes.get(board);
  if (!m) fpBoxes.set(board, (m = new Map()));
  let b = m.get(f);
  if (!b) m.set(f, (b = boxOf([...footprintPolygon(f, board), ...f.pads.flatMap(padCorners)]) ?? { min: f.at, max: f.at }));
  return b;
}

/** A silkscreen text's box in board mm (about 0.6 × size per character; turned text takes its larger side both ways). */
function textBoxMm(at: Point, text: string, size: number, rotation: number): Box {
  const w = text.length * size * 0.6, h = size;
  const turned = Math.abs(Math.sin((rotation * Math.PI) / 180)) > 0.1;
  const [hw, hh] = turned ? (Math.abs(Math.cos((rotation * Math.PI) / 180)) > 0.1 ? [Math.max(w, h) / 2, Math.max(w, h) / 2] : [h / 2, w / 2]) : [w / 2, h / 2];
  return { min: { x: at.x - hw, y: at.y - hh }, max: { x: at.x + hw, y: at.y + hh } };
}

/** What a probe touching near `tips` (board mm) within `reachMm` should keep clear of, projected to the screen (D0490). */
export function boardProbeObstacles(board: Board, project: Project, tips: Point[], reachMm: number): ProbeObstacle[] {
  const out: ProbeObstacle[] = [];
  const close = (b: Box) => tips.some((t) => near(b, t, reachMm));
  const kind = new Map(board.layers.map((l) => [l.id, l.kind]));
  const corners = (b: Box) => [b.min, { x: b.max.x, y: b.min.y }, b.max, { x: b.min.x, y: b.max.y }].map(project);
  const addText = (layer: string, t: Shape) => {
    if (t.type !== "text" || kind.get(layer) !== "silkscreen") return;
    const mm = textBoxMm(t.at, t.text, t.size, t.rotation);
    if (!close(mm)) return;
    const b = boxOf(corners(mm));
    if (b) out.push(obstacle("text", b));
  };
  for (const f of board.footprints) {
    if (!close(footprintBox(board, f))) continue;
    const body = boxOf(footprintPolygon(f, board).map(project));
    if (body) out.push(obstacle("body", body, undefined, f.refdes));
    for (const p of f.pads) {
      const b = boxOf(padCorners(p).map(project));
      if (b) out.push(obstacle("pin", b, undefined, f.refdes));
    }
    for (const g of f.graphics) addText(g.layer, g.shape);
  }
  for (const g of board.graphics) addText(g.layer, g.shape);
  for (const t of board.tracks) {
    const mm = { min: { x: Math.min(t.a.x, t.b.x), y: Math.min(t.a.y, t.b.y) }, max: { x: Math.max(t.a.x, t.b.x), y: Math.max(t.a.y, t.b.y) } };
    if (!close(mm)) continue;
    const a = project(t.a), b = project(t.b);
    if (a && b) out.push(obstacle("wire", { min: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, max: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) } }, [a, b]));
  }
  return out;
}

/**
 * Leans for probes on a board seen through `project` at `scale` px per mm (D0490), kept per board until the probes or
 * the view's scale or turn change. `turn`: what the view's turn and mirroring look like (the screen step of one mm
 * along x and y), so a 3D camera that turns places again and a pan doesn't.
 */
const cache = new WeakMap<Board, { key: string; out: ProbePlacement[] }>();
export function placeBoardProbes(board: Board, project: Project, scale: number, probes: BoardProbe[], glyphScale = PROBE_SCALE): ProbePlacement[] {
  if (!probes.length) return [];
  const o = project(probes[0]!.at), ex = project({ x: probes[0]!.at.x + 1, y: probes[0]!.at.y }), ey = project({ x: probes[0]!.at.x, y: probes[0]!.at.y + 1 });
  const r = (v: number) => Math.round(v * 20) / 20;
  const turn = o && ex && ey ? [ex.x - o.x, ex.y - o.y, ey.x - o.x, ey.y - o.y].map((v) => r(v / Math.max(scale, 1e-9))).join(",") : "?";
  const key = `${Math.round(Math.log2(Math.max(scale, 1e-9)) * 4)}|${turn}|${probes.map((p) => `${p.at.x},${p.at.y},${p.polarity},${p.labelWidth},${p.part ?? ""},${p.angle ?? ""}`).join(";")}`;
  const hit = cache.get(board);
  if (hit?.key === key) return hit.out;
  const reachPx = (PROBE.length + 8) * glyphScale + Math.max(...probes.map((p) => p.labelWidth)) + PROBE.font * glyphScale * 1.7;
  const obstacles = boardProbeObstacles(board, project, probes.map((p) => p.at), reachPx / Math.max(scale, 1e-9));
  const out = placeProbesAmong(
    (area) => obstacles.filter((x) => x.box.min.x <= area.max.x && area.min.x <= x.box.max.x && x.box.min.y <= area.max.y && area.min.y <= x.box.max.y),
    1,
    probes.map((p) => ({ tip: p.screen, polarity: p.polarity, labelWidth: p.labelWidth, ...(p.part ? { part: p.part } : {}), ...(p.angle !== undefined ? { angle: p.angle } : {}) })),
    glyphScale,
  );
  cache.set(board, { key, out });
  return out;
}
