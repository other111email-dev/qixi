/**
 * The block view (PLAN §5.8 item 3): a clean block diagram that is a linked view of the design,
 * not a separate drawing. Blocks are the blocks of the design's schematic sketches; each block's
 * parts are the symbols whose Block field names it (the `BlockRef` of §5.8 item 6), so the view
 * zooms down to them and back. Links are the sketch's drawn links *and* the nets that really
 * join the parts of two blocks, so the view shows what the schematic does, not only what was
 * drawn. A block's status says how far it has come: only sketched, built as a proposal not yet
 * kept, or built.
 *
 * Layout is done by ELK in the host (elkjs, PLAN §9); this file builds ELK's input graph and
 * reads its answer, with no ELK import, so core stays portable (D0019).
 */
import type { NetlistResult } from "./connectivity.ts";
import type { Project } from "./model.ts";
import { isOpen } from "./proposals.ts";
import { BLOCK_FIELD, type Sketch, type StrokeAuthor } from "./sketch.ts";
import { blockGraph, guessRole } from "./sketch-recognize.ts";
import { followStrokes } from "./agent-ink.ts";
import { inkDiagram, type InkDiagram } from "./ink-describe.ts";
import { sheetInstances } from "./connectivity.ts";
import { freeWhiteboardName, hasBlocks, type SketchShape, sheetSketch, type Stroke } from "./sketch.ts";

export type BlockStatus = "sketch" | "proposed" | "built";

export interface ViewBlock {
  id: string;
  label: string;
  role?: string;
  /** The sketch it was drawn in, and that sketch's sheet (hierarchy path), if drawn on one. */
  sketch: string;
  sheet?: string;
  /** Who drew it (D0128): an agent's block expands only as a proposal. */
  by?: StrokeAuthor;
  /** Designators of its parts (Block field = id). */
  parts: string[];
  /** Symbol uuids of its parts, for selecting and zooming to them. */
  uuids: string[];
  status: BlockStatus;
}

export interface ViewLink {
  id: string;
  from: string;
  to: string;
  /** The drawn link's name, or the nets that join the two blocks. */
  label?: string;
  /** Nets that really connect parts of the two blocks. */
  nets: string[];
  /** Drawn in the sketch (else found only in the schematic). */
  drawn: boolean;
}

export interface BlockView {
  blocks: ViewBlock[];
  links: ViewLink[];
  /** Parts that belong to no block. */
  loose: string[];
}

const GROUND = /^(GND|GNDA|GNDD|VSS|0)$/i;

/** The design as blocks (PLAN §5.8): every whiteboard's blocks (D0142), their parts, drawn links and real nets between them. */
export function blockView(project: Project, netlist?: Pick<NetlistResult, "nets">, sketchIds?: string[]): BlockView {
  const sketches = Object.values(project.sketches).filter((k): k is Sketch => (sketchIds ? sketchIds.includes(k.id) : hasBlocks(k)));
  // Which block each part is in.
  const partsOf = new Map<string, { refs: string[]; uuids: string[] }>();
  const blockOfRef = new Map<string, string>();
  const allRefs = new Set<string>();
  for (const doc of Object.values(project.sheets))
    for (const s of doc.symbols) {
      const ref = s.annotations[0]?.reference ?? s.fields["Reference"] ?? "?";
      if (ref.startsWith("#")) continue; // power symbols and flags
      allRefs.add(ref);
      const b = s.fields[BLOCK_FIELD];
      if (!b) continue;
      const e = partsOf.get(b) ?? { refs: [], uuids: [] };
      e.refs.push(ref);
      e.uuids.push(s.uuid);
      partsOf.set(b, e);
      blockOfRef.set(ref, b);
    }
  // Parts in a pending proposal change.
  const pending = new Set<string>();
  for (const p of Object.values(project.proposals)) if (isOpen(p)) for (const c of p.changes) if (c.decision.status === "pending") for (const o of c.objects) if (o.kind === "symbol" && o.after) pending.add(o.uuid);

  const blocks: ViewBlock[] = [];
  const drawn: ViewLink[] = [];
  for (const k of sketches) {
    // Reading order (left to right, top to bottom), like expansion.
    const g = blockGraph(k);
    for (const sh of g.blocks) {
      const parts = partsOf.get(sh.id) ?? { refs: [], uuids: [] };
      const status: BlockStatus = !parts.uuids.length ? "sketch" : parts.uuids.some((u) => pending.has(u)) ? "proposed" : "built";
      blocks.push({ id: sh.id, label: sh.label, ...(sh.role ? { role: sh.role } : {}), sketch: k.id, ...(k.sheet ? { sheet: k.sheet } : {}), ...(sh.by ? { by: sh.by } : {}), parts: parts.refs.sort(byRef), uuids: parts.uuids, status });
    }
    for (const sh of g.links) drawn.push({ id: sh.id, from: sh.from, to: sh.to, ...(sh.label ? { label: sh.label } : {}), nets: [], drawn: true });
  }
  const ids = new Set(blocks.map((b) => b.id));
  const links = drawn.filter((l) => ids.has(l.from) && ids.has(l.to));
  // Nets between the parts of two blocks (ground joins everything: left out).
  const between = new Map<string, Set<string>>();
  for (const n of netlist?.nets ?? []) {
    if (GROUND.test(n.name.replace(/^\//, ""))) continue;
    const bs = [...new Set(n.nodes.map((x) => blockOfRef.get(x.ref)).filter((x): x is string => !!x && ids.has(x)))];
    for (let i = 0; i < bs.length; i++)
      for (let j = i + 1; j < bs.length; j++) {
        const key = [bs[i]!, bs[j]!].sort().join("\u0001");
        if (!between.has(key)) between.set(key, new Set());
        between.get(key)!.add(n.name.replace(/^\//, ""));
      }
  }
  for (const [key, nets] of between) {
    const [a, b] = key.split("\u0001") as [string, string];
    const l = links.find((x) => (x.from === a && x.to === b) || (x.from === b && x.to === a));
    if (l) l.nets = [...nets].sort();
    else links.push({ id: `net:${a}:${b}`, from: a, to: b, label: [...nets].sort().join(", "), nets: [...nets].sort(), drawn: false });
  }
  const loose = [...allRefs].filter((r) => !blockOfRef.has(r) || !ids.has(blockOfRef.get(r)!)).sort(byRef);
  return { blocks, links, loose };
}

function byRef(a: string, b: string): number {
  const pa = a.match(/^([A-Za-z#]+)(\d*)/), pb = b.match(/^([A-Za-z#]+)(\d*)/);
  return (pa?.[1] ?? a).localeCompare(pb?.[1] ?? b) || Number(pa?.[2] ?? 0) - Number(pb?.[2] ?? 0);
}

// ---------- ELK (layout in the host) ----------

/** The part of ELK's JSON graph we use (elkjs `ElkNode`), so core needn't import elkjs. */
export interface ElkGraph {
  id: string;
  layoutOptions?: Record<string, string>;
  children?: { id: string; width: number; height: number; x?: number; y?: number; labels?: { text: string }[] }[];
  edges?: { id: string; sources: string[]; targets: string[]; labels?: { text: string; width: number; height: number; x?: number; y?: number }[]; sections?: { startPoint: { x: number; y: number }; endPoint: { x: number; y: number }; bendPoints?: { x: number; y: number }[] }[] }[];
}
export interface ElkLike {
  layout(graph: ElkGraph): Promise<ElkGraph>;
}

export interface PlacedBlocks {
  /** Block id → its box, in the units asked for (px for the view, mm for a sheet). */
  boxes: Map<string, { x: number; y: number; w: number; h: number }>;
  /** Link id → its route as points (orthogonal), and where its label goes. */
  routes: Map<string, { points: { x: number; y: number }[]; label?: { x: number; y: number } }>;
  width: number;
  height: number;
}

/** Size of a block in the view: room for its label, role and parts line (px). FITTED by eye. */
export function blockSize(b: Pick<ViewBlock, "label" | "role" | "parts">): { w: number; h: number } {
  const text = Math.max(b.label.length, (b.role ?? "").length + 2, Math.min(28, b.parts.join(", ").length));
  return { w: Math.max(120, Math.min(260, text * 7.5 + 28)), h: b.parts.length ? 70 : 54 };
}

/**
 * ELK's input for a block view: a layered diagram left to right (signal flow), orthogonal
 * links with their names as labels. `size` gives each block's box (px, or mm for placing
 * blocks on a sheet).
 */
export function elkGraph(view: Pick<BlockView, "blocks" | "links">, size: (b: ViewBlock) => { w: number; h: number } = blockSize, spacing = 40): ElkGraph {
  return {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.spacing.nodeNodeBetweenLayers": String(spacing * 1.5),
      "elk.spacing.nodeNode": String(spacing),
      "elk.spacing.edgeLabel": "4",
      "elk.edgeLabels.inline": "false",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
    },
    children: view.blocks.map((b) => {
      const s = size(b);
      return { id: b.id, width: s.w, height: s.h };
    }),
    edges: view.links.map((l) => ({ id: l.id, sources: [l.from], targets: [l.to], ...(l.label ? { labels: [{ text: l.label, width: Math.min(160, l.label.length * 6.5 + 6), height: 14 }] } : {}) })),
  };
}

/** Read ELK's answer: block boxes and link routes. */
export function readElk(out: ElkGraph): PlacedBlocks {
  const boxes = new Map<string, { x: number; y: number; w: number; h: number }>();
  let width = 0, height = 0;
  for (const c of out.children ?? []) {
    const b = { x: c.x ?? 0, y: c.y ?? 0, w: c.width, h: c.height };
    boxes.set(c.id, b);
    width = Math.max(width, b.x + b.w);
    height = Math.max(height, b.y + b.h);
  }
  const routes = new Map<string, { points: { x: number; y: number }[]; label?: { x: number; y: number } }>();
  for (const e of out.edges ?? []) {
    const s = e.sections?.[0];
    if (!s) continue;
    const points = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint];
    for (const p of points) (width = Math.max(width, p.x)), (height = Math.max(height, p.y));
    const lab = e.labels?.[0];
    routes.set(e.id, { points, ...(lab && lab.x !== undefined && lab.y !== undefined ? { label: { x: lab.x, y: lab.y } } : {}) });
  }
  return { boxes, routes, width, height };
}

/** Lay out a block view with an ELK instance (elkjs `new ELK()` in the web app or the server). */
export async function layoutBlocks(view: Pick<BlockView, "blocks" | "links">, elk: ElkLike, size?: (b: ViewBlock) => { w: number; h: number }, spacing?: number): Promise<PlacedBlocks> {
  return readElk(await elk.layout(elkGraph(view, size, spacing)));
}

// ---------- A drawn diagram becomes the sheet's sketch ----------

/** Ink drawn on each sheet, by sheet path, where it is now (anchored strokes follow their parts). */
export function sheetInk(project: Project): Map<string, Stroke[]> {
  const out = new Map<string, Stroke[]>();
  for (const o of Object.values(project.overlays)) {
    if (o.kind !== "ink" || o.ink?.space.type !== "sheet") continue;
    const path = o.ink.space.path;
    out.set(path, [...(out.get(path) ?? []), ...followStrokes(project, o.ink.strokes)]);
  }
  return out;
}

/** Sheets with a drawn block diagram (D0084: boxes with words in them, arrows between). */
export function drawnDiagrams(project: Project): { path: string; diagram: InkDiagram; strokes: Stroke[] }[] {
  return [...sheetInk(project)].map(([path, strokes]) => ({ path, strokes, diagram: inkDiagram(strokes) })).filter((x) => x.diagram.blocks.length);
}

/**
 * The commands that turn the block diagram drawn on a sheet into that sheet's schematic sketch, by
 * plain code (D0084, D0075): each box with words a block named by them (role guessed from the
 * words), each arrow between two boxes a link. Who drew each box is kept (D0128). The drawing stays.
 */
export function sketchFromDrawing(project: Project, path: string, newId: string): { sketch: string; commands: { type: string; args: unknown }[]; diagram: InkDiagram; ids: Map<string, string> } | undefined {
  const d = drawnDiagrams(project).find((x) => x.path === path);
  if (!d) return undefined;
  const have = sheetSketch(project.sketches, path);
  const id = have?.id ?? newId;
  const author = new Map(d.strokes.map((s) => [s.id, s.by]));
  const ids = new Map(d.diagram.blocks.map((b, i) => [b.id, `b-ink-${i + 1}-${b.id.slice(0, 8)}`]));
  const shapes: SketchShape[] = [
    ...d.diagram.blocks.map((b): SketchShape => {
      const role = guessRole(b.label);
      const by = author.get(b.id);
      return { id: ids.get(b.id)!, kind: "block", box: { x: b.box.min.x, y: b.box.min.y, w: b.box.max.x - b.box.min.x, h: b.box.max.y - b.box.min.y }, label: b.label, ...(role ? { role } : {}), strokes: [], source: "drawn", ...(by ? { by } : {}) };
    }),
    ...d.diagram.links.map((l, i): SketchShape => ({ id: `l-ink-${i + 1}-${l.from.slice(0, 4)}${l.to.slice(0, 4)}`, kind: "link", from: ids.get(l.from)!, to: ids.get(l.to)!, ...(l.label ? { label: l.label } : {}), path: [], strokes: [], source: "drawn" })),
  ];
  const name = sheetInstances(project).find((i) => i.path === path)?.file ?? path;
  return {
    sketch: id,
    diagram: d.diagram,
    ids,
    commands: [...(have ? [] : [{ type: "sketch.create", args: { id, name: freeWhiteboardName(project.sketches, `Blocks on ${name}`, false), sheet: path } }]), { type: "sketch.shapes.put", args: { sketch: id, shapes } }],
  };
}
