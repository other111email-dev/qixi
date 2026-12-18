/**
 * Recognising a drawn block diagram with a vision model (PLAN §5.8 item 2, D0134): optional. A
 * picture of the ink on a sheet goes to the person's configured model (local or cloud) with the
 * prompt below; it answers with a block graph as JSON. Plain code (inkDiagram, D0084; the
 * stroke recogniser, D0075) still runs and always wins on *where* things are: a model's boxes
 * are only used to name a block plain code also found (by overlap), or to add a block plain code
 * couldn't see (handwriting, a box that isn't a rectangle shape). With no model, or a model that
 * fails or answers nonsense, it is plain code alone, and the person is told so (D0009).
 *
 * Portable (D0019): the host sends the picture and returns the model's text.
 */
import { z } from "zod";
import type { InkDiagram } from "./ink-describe.ts";
import { guessRole, SKETCH_ROLES } from "./sketch-recognize.ts";
import type { SketchShape, StrokeAuthor } from "./sketch.ts";

export const VISION_PROMPT = `This picture is a hand-drawn block diagram of an electronic circuit, drawn on a schematic sheet. Read it as blocks and the links between them.
Answer with JSON only, no other words, in exactly this form:
{"blocks":[{"id":"b1","label":"USB-C","role":"usb-c","box":[x0,y0,x1,y1]}],"links":[{"from":"b1","to":"b2","label":"VBUS"}]}
- label: the words written in or on the block, as written.
- role: what the block is, one of ${SKETCH_ROLES.map((r) => r.role).join(", ")}, or a short lowercase word if none fits.
- box: where the block is, as fractions of the picture's width and height (0 = left/top, 1 = right/bottom).
- links: arrows or lines between two blocks, "from" the tail "to" the head; label is the words written beside it (a signal or rail name like VBUS, 3V3, CAN), if any.
If there is no block diagram, answer {"blocks":[],"links":[]}.`;

export const VisionGraph = z.object({
  blocks: z.array(z.object({ id: z.string(), label: z.string().default(""), role: z.string().optional(), box: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional() })).max(60),
  links: z.array(z.object({ from: z.string(), to: z.string(), label: z.string().optional() })).max(120).default([]),
});
export type VisionGraph = z.infer<typeof VisionGraph>;

/** The model's answer as a block graph: the first JSON object in its text, checked. Undefined when it isn't one. */
export function parseVisionGraph(text: string): VisionGraph | undefined {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const r = VisionGraph.safeParse(JSON.parse(text.slice(start, end + 1)));
    return r.success ? r.data : undefined;
  } catch {
    return undefined;
  }
}

type Box = { min: { x: number; y: number }; max: { x: number; y: number } };
const area = (b: Box) => Math.max(0, b.max.x - b.min.x) * Math.max(0, b.max.y - b.min.y);
function iou(a: Box, b: Box): number {
  const i = area({ min: { x: Math.max(a.min.x, b.min.x), y: Math.max(a.min.y, b.min.y) }, max: { x: Math.min(a.max.x, b.max.x), y: Math.min(a.max.y, b.max.y) } });
  return i / Math.max(1e-9, area(a) + area(b) - i);
}

export interface VisionMerge {
  shapes: SketchShape[];
  /** What the model added or changed, in words. */
  notes: string[];
  /** Block id (sketch) for each model block id. */
  ids: Map<string, string>;
}

/**
 * The sketch's shapes from what plain code found and what the model read. `crop` is the sheet
 * area the picture shows (sheet mm), to map the model's fractional boxes back. Plain-code blocks
 * keep their place; the model names them when a model box overlaps one (IoU ≥ 0.3); model blocks
 * with no match are added where it saw them. Links come from plain code when it found any, else
 * from the model. `by` records who drew the ink (D0128).
 */
export function mergeVision(code: InkDiagram, model: VisionGraph, crop: { x: number; y: number; w: number; h: number }, opts: { by?: Map<string, StrokeAuthor | undefined> } = {}): VisionMerge {
  const notes: string[] = [];
  const ids = new Map<string, string>();
  const toSheet = (b: [number, number, number, number]): Box => ({ min: { x: crop.x + Math.min(b[0], b[2]) * crop.w, y: crop.y + Math.min(b[1], b[3]) * crop.h }, max: { x: crop.x + Math.max(b[0], b[2]) * crop.w, y: crop.y + Math.max(b[1], b[3]) * crop.h } });
  const shapes: SketchShape[] = [];
  const used = new Set<string>();
  const codeId = (id: string, i: number) => `b-ink-${i + 1}-${id.slice(0, 8)}`;
  // Plain-code blocks first, named by the model where it agrees on the place.
  code.blocks.forEach((cb, i) => {
    const m = model.blocks.filter((v) => v.box && !used.has(v.id)).map((v) => ({ v, o: iou(toSheet(v.box!), cb.box) })).sort((a, b) => b.o - a.o)[0];
    const hit = m && m.o >= 0.3 ? m.v : undefined;
    if (hit) used.add(hit.id), ids.set(hit.id, codeId(cb.id, i));
    const label = cb.label || hit?.label || "";
    const role = hit?.role && SKETCH_ROLES.some((r) => r.role === hit.role) ? hit.role : guessRole(label) ?? hit?.role;
    if (hit && hit.label && hit.label !== cb.label) notes.push(`"${cb.label || "(no words)"}" read by the model as "${hit.label}"${cb.label ? " (kept the typed words)" : ""}`);
    const by = opts.by?.get(cb.id);
    shapes.push({ id: codeId(cb.id, i), kind: "block", box: { x: cb.box.min.x, y: cb.box.min.y, w: cb.box.max.x - cb.box.min.x, h: cb.box.max.y - cb.box.min.y }, label, ...(role ? { role } : {}), strokes: [], source: hit ? "recognized" : "drawn", ...(by ? { by } : {}) });
  });
  // Blocks only the model saw (handwriting, freehand boxes).
  model.blocks.filter((v) => !used.has(v.id) && v.box).forEach((v, i) => {
    const b = toSheet(v.box!);
    const id = `b-vis-${i + 1}-${v.id.replace(/[^A-Za-z0-9]/g, "").slice(0, 8)}`;
    ids.set(v.id, id);
    const role = v.role && SKETCH_ROLES.some((r) => r.role === v.role) ? v.role : guessRole(v.label) ?? v.role;
    shapes.push({ id, kind: "block", box: { x: b.min.x, y: b.min.y, w: b.max.x - b.min.x, h: b.max.y - b.min.y }, label: v.label, ...(role ? { role } : {}), strokes: [], source: "recognized" });
    notes.push(`added "${v.label || v.id}", which only the model saw`);
  });
  // Links: plain code's when it found any (exact ends), else the model's.
  const blockOf = new Map(code.blocks.map((b, i) => [b.id, codeId(b.id, i)]));
  if (code.links.length) {
    code.links.forEach((l, i) => {
      const label = l.label ?? model.links.find((m) => ids.get(m.from) === blockOf.get(l.from) && ids.get(m.to) === blockOf.get(l.to))?.label;
      shapes.push({ id: `l-ink-${i + 1}-${l.from.slice(0, 4)}${l.to.slice(0, 4)}`, kind: "link", from: blockOf.get(l.from)!, to: blockOf.get(l.to)!, ...(label ? { label } : {}), path: [], strokes: [], source: l.label ? "drawn" : "recognized" });
    });
  } else {
    model.links.forEach((l, i) => {
      const from = ids.get(l.from), to = ids.get(l.to);
      if (!from || !to || from === to) return;
      shapes.push({ id: `l-vis-${i + 1}`, kind: "link", from, to, ...(l.label ? { label: l.label } : {}), path: [], strokes: [], source: "recognized" });
    });
    if (model.links.length) notes.push(`links from the model (${model.links.length})`);
  }
  return { shapes, notes, ids };
}
