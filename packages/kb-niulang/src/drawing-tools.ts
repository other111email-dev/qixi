/**
 * The agent tools for drawings (add-on `drawings`, Niulang D0174–D0178), part of NIULANG_TOOLS (tools.ts). The
 * agent makes and edits drawings, places dimensions by named refs and writes the files; the person sees the
 * same drawing in its window (the app's Drawing window) and clicks two lines for a dimension there.
 */
import { VIEW_KINDS } from "@niulang/core";
import { z } from "zod";
import type { NiulangTool } from "./tools.ts";

const DRAWING = z.string().describe("The drawing: its id (e.g. drawing-floss-pick) or title. niulang_drawing with list: true lists them.");
const VIEWS = z.array(z.enum(VIEW_KINDS)).describe("Standard views: front (looking along +Y), top (down −Z), right (from +X), left, bottom, rear, iso. Default front, top, right, iso");
const ANCHOR = z.union([z.object({ ref: z.string() }), z.object({ point: z.tuple([z.number(), z.number(), z.number()]) }), z.object({ line: z.number().int() })]);
const PLACE = z.union([z.object({ ref: z.string() }), z.object({ point: z.tuple([z.number(), z.number(), z.number()]) }), z.object({ line: z.number().int(), view: z.string().optional() }), z.object({ at: z.tuple([z.number(), z.number()]), view: z.string().optional() })]);

export const DRAWING_TOOLS: NiulangTool[] = [
  {
    name: "niulang_drawing",
    method: "drawing.get",
    description: "Drawings of a part (2D views by hidden-line removal on a sheet with a title block; they follow the part as it changes). Make one (create: true, item: the part; views, sheet A4/A3/A2/A1, projection third (ASME, default) or first (ISO), scale (default the largest standard one that fits), titleBlock {title, number, material, revision}); read one (drawing): its views, scale and dimensions, lost ones with why; list them (list: true); change one (drawing + set: {...}, scale null = fit again; set.notes replaces the general notes); add a general note (drawing + note: 'Break sharp edges 0.2' / '未注倒角 C0.5': numbered in the notes block beside the title block; Chinese, Japanese and Korean are fine, the PDF embeds the font); delete (drawing + remove: true). A flattened harness drawing (nail board, Niulang 0235): create: true with item: the assembly and route: the cable route (its ref W1, title or id; niulang_routes lists them): the route's tree laid flat, each branch at its true length and dimensioned, breakouts as joints, each connector's face and the wire list from the cable cell's schematic (Zhinü's Netlist, Connector grouping; zhinu-link on, else it says so); angles: straight (default) or kept (as routed, seen flat); set: {angles} changes it. The person sees it in its own window and can click lines to dimension (a harness's lengths come dimensioned). Answers in words.",
    input: {
      drawing: DRAWING.optional(),
      create: z.boolean().optional(),
      item: z.string().optional().describe("create / list: the part's cell id (a harness drawing: the assembly's)"),
      route: z.string().optional().describe("create: a cable route of the assembly (W1, its title or id) → its flattened harness drawing"),
      angles: z.enum(["straight", "kept"]).optional().describe("A harness drawing: branches straight (default) or turned as routed"),
      title: z.string().optional(),
      views: VIEWS.optional(),
      sheet: z.enum(["A4", "A3", "A2", "A1"]).optional(),
      projection: z.enum(["third", "first"]).optional(),
      scale: z.number().optional().describe("e.g. 2 for 2:1, 0.5 for 1:2"),
      titleBlock: z.record(z.string(), z.string()).optional(),
      notes: z.array(z.string()).optional().describe("create: the general notes, in order"),
      note: z.string().optional().describe("Add one general note to the drawing"),
      list: z.boolean().optional(),
      set: z.record(z.string(), z.unknown()).optional(),
      remove: z.boolean().optional(),
    },
    run: async (a, call) => {
      if (a.list) {
        const l = await call("drawing.list", a.item ? { item: String(a.item) } : {});
        return l.length ? l.map((d) => (d.route ? `${d.id} "${d.title}" of ${d.item}: harness of route ${d.route}` : `${d.id} "${d.title}" of ${d.item}: views ${d.views.join(", ")}; ${d.dimensions} dimensions`)).join("\n") : "No drawings yet.";
      }
      if (a.create) {
        if (!a.item) return "Say which part (item: its cell id) to draw.";
        const r = await call("drawing.create", { item: String(a.item), ...(a.route ? { route: String(a.route) } : {}), ...(a.angles ? { angles: a.angles as never } : {}), ...(a.title ? { title: String(a.title) } : {}), ...(a.views ? { views: a.views as never } : {}), ...(a.sheet ? { sheet: a.sheet as never } : {}), ...(a.projection ? { projection: a.projection as never } : {}), ...(typeof a.scale === "number" ? { scale: a.scale } : {}), ...(a.titleBlock ? { titleBlock: a.titleBlock as never } : {}), ...(Array.isArray(a.notes) ? { notes: a.notes.map(String) } : {}) });
        if (r.harness) return `Made. ${r.text} niulang_drawing_export writes it as PDF / DXF / SVG.`;
        return `Made. ${r.text} Refs to dimension by: niulang_show lists them; faces seen edge-on in a view (a plane) or holes (a cylinder) work.`;
      }
      if (!a.drawing) return "Say which drawing (or list: true, or create: true with item).";
      if (a.remove || a.set || a.note || a.angles) {
        const set = { ...(a.set ?? {}), ...(a.angles ? { angles: a.angles } : {}) };
        const r = await call("drawing.edit", { drawing: String(a.drawing), ...(Object.keys(set).length ? { set: set as never } : {}), ...(a.note ? { addNote: String(a.note) } : {}), ...(a.remove ? { remove: true } : {}) });
        return "removed" in r ? `Deleted drawing ${r.removed}.` : r.text;
      }
      return (await call("drawing.get", { drawing: String(a.drawing) })).text;
    },
  },
  {
    name: "niulang_drawing_dimension",
    method: "drawing.dimension",
    description: "Add a dimension to a drawing's view, kept against named refs so it follows the part: linear between two things parallel in that view (two faces seen edge-on: a thickness, a width; a face and a hole's axis; two holes' axes, with orient horizontal / vertical / aligned), diameter or radius of a hole or round face ({ref} of the cylinder; in a view along its axis it gets a leader). a / b: {ref} (id or name), {point: [x,y,z]} or {line: n} (a line of the view, as the person picked it). Not in the isometric. remove: a dimension's id takes it off. Answers with the value.",
    input: {
      drawing: DRAWING,
      view: z.string().optional().describe("front, top, right, … (the view's id)"),
      type: z.enum(["linear", "diameter", "radius"]).optional().describe("Default: linear with b, diameter without"),
      a: ANCHOR.optional(),
      b: ANCHOR.optional(),
      orient: z.enum(["horizontal", "vertical", "aligned"]).optional(),
      offset: z.number().optional().describe("Linear: mm from the view's edge to the dimension line; Ø / R: the leader's angle in degrees"),
      remove: z.string().optional(),
    },
    run: async (a, call) => {
      const r = await call("drawing.dimension", a as never);
      if (a.remove) return `Removed ${String(a.remove)}. ${r.text}`;
      return `Added ${r.added!.id}: ${r.added!.text} mm in the ${r.added!.view} view. ${r.text}`;
    },
  },
  {
    name: "niulang_drawing_view",
    method: "drawing.view",
    description: "Sections, details and broken-out sections of a part's drawing (Niulang 0245), made from one of its views, and a scale per view. add: 'section': the part cut through something seen in the view `of`, hatched, lettered (SECTION A-A), with the cut's line and arrows on that view: through: {ref} (a hole's or shaft's cylinder, so it follows the part; best), {point: [x,y,z]} or {at: [x,y]} (the view's own 2D, model mm); line vertical (default; looked at from the right) or horizontal (from above; in the top view from the front, so the part stands upright); a shaft or hole seen from the side is cut along its axis when no line is said; to: a second thing, the line then goes through both; flip: true looks from the other side. add: 'detail': a circle around a {ref} or place, radius in mm on the part, drawn larger (scale, default the next standard one at twice the view's). add: 'breakout' (broken-out section): cut away inside outline (points [x,y] in the view's 2D, model mm, one loop) or a circle (around, radius), down to depth ({ref} or {point}; default the part's middle). Change one with view (its id or letter): scale (any view, also front or iso; null = default), letter, through / to / line / flip, around / radius. remove: its id or letter (a cut-away: b1). Dimensions go in them like in any view (niulang_drawing_dimension, view: 'section-a'). Prefer refs; use a section to show what hidden lines would hide, and say what it cuts. Answers in words, with the area of material cut.",
    input: {
      drawing: DRAWING,
      add: z.enum(["section", "detail", "breakout"]).optional(),
      of: z.string().optional().describe("add: the view it is made from (default front)"),
      view: z.string().optional().describe("Change this view: its id (section-a, detail-b, front, iso) or letter"),
      through: PLACE.optional(),
      to: PLACE.optional(),
      line: z.enum(["vertical", "horizontal"]).optional(),
      flip: z.boolean().optional(),
      around: PLACE.optional(),
      radius: z.number().optional().describe("mm on the part"),
      outline: z.array(z.tuple([z.number(), z.number()])).optional(),
      depth: PLACE.optional(),
      scale: z.number().nullable().optional().describe("e.g. 5 for 5:1, 0.5 for 1:2; null = the default"),
      letter: z.string().optional().describe("Default: the next free one"),
      remove: z.string().optional(),
    },
    run: async (a, call) => {
      const r = await call("drawing.view", a as never);
      return `${a.remove ? `Removed ${String(a.remove)}.` : r.added ? `${a.add ? "Added" : "Changed"} ${r.added}.` : "Changed."} ${r.text}`;
    },
  },
  {
    name: "niulang_drawing_export",
    method: "drawing.export",
    description: "Write a drawing out next to the part (<cell>/views/drawing/derived/<id>.svg | .pdf | .dxf, the cell's Drawing view): SVG to look at, PDF to print or send (A-size sheet, vector), DXF (R12, mm) for CAD and laser cutters. Says the path; lost dimensions are left out and named.",
    input: { drawing: DRAWING, format: z.enum(["svg", "pdf", "dxf"]) },
    run: async (a, call) => (await call("drawing.export", { drawing: String(a.drawing), format: a.format as "svg" | "pdf" | "dxf" })).text,
  },
];
