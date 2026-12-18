/**
 * The agent tools for draw to model (Niulang D0043–D0046), part of NIULANG_TOOLS (tools.ts). AI first (Ben,
 * 2026-11-26: "i want it ai first"): an agent reads a person's drawing the way the app does (code: face,
 * shapes, arrow, readings), proposes its own readings using what the person said ("M3 standoffs here"),
 * has code check each against the strokes, and adds the best as a proposal with its guesses listed as
 * inferred and its reason (D0033, Zhinü D0134, D0016: unverified until the person keeps it).
 */
import type { DrawParams, FeatureDraft } from "@niulang/core";
import { z } from "zod";
import type { NiulangTool } from "./tools.ts";

const PX = z.object({ x: z.number(), y: z.number() });
const DRAWING = {
  item: z.string().describe("The part drawn on (cell id; niulang_cells lists them)"),
  strokes: z.array(z.array(PX)).describe("The strokes, px of the view as drawn (y down): the 3D view's ink as get_ink gives it (a view ink space's strokes)"),
  camera: z.object({ position: z.array(z.number()), target: z.array(z.number()), up: z.array(z.number()).optional(), fov: z.number().optional() }).describe("The camera of the ink's view space (mm, three.js conventions, fov vertical in degrees, default 40)"),
  size: z.tuple([z.number(), z.number()]).describe("The view's size when drawn: the ink space's size [w, h] px"),
  words: z.string().optional().describe("What the person said with the drawing"),
};
const drawing = (a: Record<string, unknown>): DrawParams => ({ item: String(a.item), strokes: a.strokes as DrawParams["strokes"], camera: a.camera as DrawParams["camera"], size: a.size as [number, number], ...(a.words ? { words: String(a.words) } : {}) });

export const DRAW_TOOLS: NiulangTool[] = [
  {
    name: "niulang_draw_read",
    method: "draw.read",
    description: "Read a drawing on a part's 3D view by code (no model): a straight line between two snap points (corners, edge middles, hole centres) as \"a line from corner (x, y, z) to corner (…)\" with the distance (measure between those two points); the flat face it's on (its plane and thickness there), each stroke as a shape on that plane (circle, rectangle, outline; sizes in mm), the arrow (out of the face = pad, into it = pocket, on a bare face = push/pull) and its length, directions (an arrow lying along the face, or any double arrow ↔, is a direction in model axes, e.g. 'a double arrow through Top face, along Z (both ways)': no reading; ask or use the person's words for what it's for: a hole's axis, a slide, how it's held), and up to three readings with every number code chose marked inferred. Start here, then use the person's words to choose or improve (niulang_draw_check, then niulang_feature_add with reason and inferred, or niulang_draw_keep).",
    input: DRAWING,
    run: async (a, call) => {
      const r = await call("draw.read", drawing(a));
      return `${r.text}${r.face ? `\nFace plane (for your own sketch): ${JSON.stringify(r.face.plane)}` : ""}${r.readings.map((x) => `\nReading ${x.rank} feature: ${JSON.stringify(x.feature)}`).join("")}`;
    },
  },
  {
    name: "niulang_draw_check",
    method: "draw.check",
    description: "Check your candidate features for a drawing against the strokes, by code: on the drawn face's plane, profile closed and near the strokes, pad for an arrow out / pocket for an arrow in, distance near the arrow's length (or through for a pocket about as deep as the part). Give up to three candidates as niulang_feature_add takes `feature` (pad/pocket with an inline sketch on the face plane from niulang_draw_read; or {feature:'direct', op:'push-pull', faces:[ref], params:{distance}}). Best first. Nothing is written.",
    input: { ...DRAWING, candidates: z.array(z.record(z.string(), z.unknown())).min(1).max(3) },
    run: async (a, call) => (await call("draw.check", { ...drawing(a), candidates: a.candidates as FeatureDraft[] })).text,
  },
  {
    name: "niulang_draw_keep",
    method: "draw.keep",
    description: "Add one of code's readings of a drawing (niulang_draw_read's numbering, default 1) to the part, with `set` overriding numbers ({length} / {distance} / {type:'through-all'|'length'}). Yours is a proposal the person keeps or drops; give `reason` (e.g. what they said). For a reading of your own, use niulang_feature_add instead.",
    input: { ...DRAWING, reading: z.number().int().min(1).max(3).optional(), set: z.object({ length: z.number().optional(), distance: z.number().optional(), type: z.enum(["length", "through-all"]).optional() }).optional(), title: z.string().optional(), reason: z.string().optional() },
    run: async (a, call) => {
      const r = await call("draw.keep", { ...drawing(a), ...(a.reading ? { reading: Number(a.reading) } : {}), ...(a.set ? { set: a.set as never } : {}), ...(a.title ? { title: String(a.title) } : {}), ...(a.reason ? { reason: String(a.reason) } : {}) } as never);
      return `${r.reading.title}: added.\n${r.text}`;
    },
  },
];
