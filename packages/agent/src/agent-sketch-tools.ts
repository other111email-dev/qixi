/**
 * Agents sketch too (D0128), anywhere a person can draw (D0107, D0142): on a sheet, the board, a
 * whiteboard, a text file's lines, a PDF page, or any window (a plot, a table, the browser…), as a short list of shapes in the place's units, optionally anchored to parts,
 * pins and nets so the sketch follows the cell. Its ink is ordinary ink with its own colour
 * and provenance; the person draws over it to answer (get_ink reads both, by author). Ink never
 * changes the cell: an agent's block diagram becomes a schematic only through
 * sketch_from_drawing + expansion, always as a proposal. Registered in tools.ts with one line.
 */
import { type AgentShape, agentInkScale, agentStrokes, computeNetlist, describeInk, FILE_CHAR_PX, FILE_LINE_PX, fileLinesBox, findSymbols, findWhiteboard, freeWhiteboardName, inkAnchor, type InkSpace, inkSpaceKey, type Overlay, pinLocation, type Project, sheetInstances, type StrokeAnchor, symbolBox, kbRootOf } from "@zhinu/core";
import { z } from "zod";
import { kbClearSketch, kbSketch } from "./kb-sketch.ts";
import type { ToolContext, ToolDef } from "./tools.ts";
import { appName, isKbTarget, type ToolTarget, toolTarget } from "./window-target.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

async function design(ctx: ToolContext): Promise<Project> {
  const p = await ctx.project();
  if (!p) throw new Error("No cell is open. Use list_cells and open_cell first (or ask the user to open one in Qixi).");
  return p;
}

type Pt = { x: number; y: number };
const P = z.object({ x: z.number(), y: z.number() });
/** A point, or a part/pin on the sheet ("U3", "U3.5"): its centre, or the pin's end. */
const Where = z.union([P, z.string()]).describe('A point {x, y}; on a sheet a part or pin ("U3", "U3.5"); in a file a line ("L2": just right of line 2\'s text)');
/** In a text file: the lines to go round. */
const Lines = z.tuple([z.number().int().min(1), z.number().int().min(1)]).optional().describe('In a file (place "file"): go round lines [first, last], e.g. [2, 2] to circle line 2');
const Anchor = z.string().optional().describe('Part, pin or net this shape is about ("U3", "U3.5", "VBUS"): a part or pin anchor makes it follow the part when it moves');

const OnPicture = z.boolean().optional().describe("On a whiteboard: positions and sizes are fractions (0–1) of the picture placed in this call, else the whiteboard's newest picture (x 0 = its left edge, 1 = right; y 0 = top, 1 = bottom; w, h of its width and height), so you can mark what you see on it");

const Shape = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("box"), at: P.optional().describe("Top-left corner"), w: z.number().positive().optional(), h: z.number().positive().optional(), around: z.array(z.string()).optional().describe('Parts to draw the box round instead of at/w/h ("U3", "C5"); anchored to the first'), lines: Lines, label: z.string().optional().describe("Words inside the box"), anchor: Anchor, picture: OnPicture }),
  z.object({ kind: z.literal("ellipse"), at: P.optional(), w: z.number().positive().optional(), h: z.number().positive().optional(), around: z.array(z.string()).optional(), lines: Lines, label: z.string().optional(), anchor: Anchor, picture: OnPicture }),
  z.object({ kind: z.literal("arrow"), from: Where, to: Where, label: z.string().optional().describe("Words beside it, e.g. a signal name"), anchor: Anchor, picture: OnPicture }),
  z.object({ kind: z.literal("line"), from: Where, to: Where, label: z.string().optional(), anchor: Anchor, picture: OnPicture }),
  z.object({ kind: z.literal("text"), at: Where, text: z.string().min(1), size: z.number().positive().optional(), anchor: Anchor, picture: OnPicture }),
  z.object({ kind: z.literal("step"), at: Where, n: z.number().int().positive(), anchor: Anchor, picture: OnPicture }),
  z.object({ kind: z.literal("freehand"), points: z.array(P).min(2).max(200), anchor: Anchor, picture: OnPicture }),
  z.object({
    kind: z.literal("image"),
    image: z.string().max(40).optional().describe("A picture sent in the chat: its id from the message (e.g. img-3k2f)"),
    file: z.string().optional().describe("Or a picture file in the cell's folder (photos/board.jpg)"),
    at: P.optional().describe("Top-left corner, mm (default: right of what's on the whiteboard)"),
    w: z.number().positive().optional().describe("Width, mm (default 160 at most; the height follows the picture's shape)"),
    alt: z.string().max(200).optional().describe("What it shows"),
  }).describe("Whiteboard only: put a picture on it (kept in the whiteboard, like one the person pasted), then draw over it with picture: true"),
]);
type ShapeIn = z.infer<typeof Shape>;
type InkShapeIn = Exclude<ShapeIn, { kind: "image" }>;

/** The root sheet's path, "/<uuid>". */
const rootPath = (p: Project) => `/${p.sheets[p.rootFile]!.uuid}`;

const VIEWS = ["plot", "table", "browser", "chat", "explorer", "agents", "layout", "simulate", "units", "lab", "bringup", "faults", "session", "companion"] as const;

const Place = {
  place: z
    .enum(["sheet", "board", "whiteboard", "scratch", "file", "pdf", "view"])
    .default("sheet")
    .describe('Where to draw, like a person can: "sheet" (default): a schematic sheet, sheet mm; "board": the layout, mm; "whiteboard": a named whiteboard for ideas (block diagrams, alternatives, timing sketches; a new name makes one), mm; "file": a text file\'s lines (a .cir, .json, .md…), opened for the person at those lines; "pdf": a page of a PDF (a datasheet), px of the page at 100 %; "view": any window by kind (a plot, a table, the browser, the chat…), px from its top-left corner. "scratch" is the old name of "whiteboard".'),
  sheet: z.string().optional().describe("Sheet file or path; default the top sheet"),
  side: z.enum(["top", "bottom"]).default("top").describe("Board side"),
  whiteboard: z.string().optional().describe('Whiteboard name or id; a new name makes a new whiteboard (default "Ideas")'),
  page: z.string().optional().describe("Old name of whiteboard"),
  file: z.string().optional().describe('file: path in the cell folder (sims/tran.cir) or, with root "kb", the knowledge base; pdf: a PDF in the cell folder'),
  root: z.enum(["design", "kb", "workspace"]).optional().describe('"workspace": the old name of "kb", still accepted'),
  url: z.string().optional().describe("pdf: its web address instead of a file"),
  pdfPage: z.number().int().min(1).optional().describe("pdf: page number (default 1)"),
  view: z.enum(VIEWS).optional().describe('view: which window ("plot", "table", …): the one the person has open'),
  window: z.string().optional().describe("Only when you aren't in one window's chat and the tool says it's ambiguous: the window to draw in, by its handle (chat.windows / your context lists them)"),
};

/**
 * From a host app's chat (Niulang, D0349): only its whiteboards (kept with the open item); the shapes in whiteboard mm,
 * with no parts, lines or pictures to refer to.
 */
async function sketchInKb(t: ToolTarget, a: PlaceArgs & { shapes: ShapeIn[]; replace: boolean; title?: string | undefined }, ctx: ToolContext): Promise<string> {
  const app = appName(t.app);
  if (a.place !== "whiteboard" && a.place !== "scratch") throw new Error(`From the ${app} window's chat you draw on ${t.item ? `${t.item.title}'s` : "the knowledge base's"} whiteboards: place "whiteboard" (a new name makes one). The 3D view's ink is the person's (Draw); sheets, boards, files and PDFs belong to the main window: use its chat for those.`);
  for (const x of a.shapes) {
    if (x.kind === "image") throw new Error(`Pictures on the ${app} window's whiteboards aren't supported yet: draw the shapes`);
    if (x.picture) throw new Error("picture: true needs a picture on the whiteboard; draw in whiteboard mm instead");
    if (x.anchor || ("around" in x && x.around?.length) || ("lines" in x && x.lines)) throw new Error("On a whiteboard give positions in mm: anchors, around and lines are for sheets and files");
  }
  const space: InkSpace = { type: "scratch", page: "", name: a.whiteboard ?? a.page ?? "Ideas" };
  const { shapes } = toShapes(undefined as unknown as Project, a.shapes as InkShapeIn[], space);
  return kbSketch(ctx, t, { whiteboard: a.whiteboard ?? a.page, replace: a.replace, title: a.title }, shapes);
}
type PlaceArgs = { place: "sheet" | "board" | "whiteboard" | "scratch" | "file" | "pdf" | "view"; sheet?: string | undefined; side: "top" | "bottom"; whiteboard?: string | undefined; page?: string | undefined; file?: string | undefined; root?: "design" | "kb" | "workspace" | undefined; url?: string | undefined; pdfPage?: number | undefined; view?: (typeof VIEWS)[number] | undefined };

/** What a place needs beyond its space: the file's lines (to size boxes round them), and what to open for the person. */
type PlaceInfo = { space: InkSpace; created?: string; lines?: string[]; open?: () => Promise<unknown> };

/** The ink space for the place arguments; a whiteboard that doesn't exist yet is created when `create`. */
async function placeOf(ctx: ToolContext, p: Project, a: PlaceArgs, create: boolean): Promise<PlaceInfo> {
  switch (a.place) {
    case "board":
      return { space: { type: "board", side: a.side } };
    case "whiteboard":
    case "scratch": {
      const name = (a.whiteboard ?? a.page)?.trim() || "Ideas";
      const have = findWhiteboard(p.sketches, name);
      const show = (id: string) => () => ctx.call("view.openTab", { tab: "whiteboard", whiteboard: id });
      if (have) return { space: { type: "scratch", page: have.id, name: have.name }, open: show(have.id) };
      if (!create) throw new Error(`No whiteboard "${name}". Whiteboards: ${Object.values(p.sketches).map((k) => `"${k.name}"`).join(", ") || "none"}`);
      const fresh = freeWhiteboardName(p.sketches, name, false);
      const r = await ctx.call("dispatch", { commands: [{ type: "sketch.create", args: { name: fresh } }] as never, why: `whiteboard "${fresh}" for an idea` });
      return { space: { type: "scratch", page: r.created[0]!, name: fresh }, created: fresh, open: show(r.created[0]!) };
    }
    case "file": {
      if (!a.file) throw new Error('place "file" needs file, e.g. "sims/tran.cir"');
      const file = a.file.replace(/^\/+/, "");
      // The cell's folder first, then the knowledge base (unless root says which).
      const roots = a.root ? [kbRootOf(a.root)] : (["design", "kb"] as const);
      let text: string | undefined, root: "design" | "kb" = roots[0]!;
      for (const r of roots) {
        text = await ctx.call("files.read", { root: r, path: file }).then((x) => x.text, () => undefined);
        if (text !== undefined) {
          root = r;
          break;
        }
      }
      if (text === undefined) throw new Error(`No file ${file} in the cell's folder${a.root ? "" : " or the knowledge base"}`);
      // File ids keep "disk:workspace:" for the knowledge base: they are stored in ink (D0467 left them as they are).
      return { space: { type: "file", path: `disk:${root === "kb" ? "workspace" : root}:${file}`, name: file }, lines: text.split("\n"), open: () => ctx.call("view.openFile", { file, root }) };
    }
    case "pdf": {
      if (!a.file && !a.url) throw new Error('place "pdf" needs file (in the cell folder) or url');
      const doc = a.file ? `disk:design:${a.file.replace(/^\/+/, "")}` : a.url!;
      const page = a.pdfPage ?? 1;
      return { space: { type: "pdf", doc, name: a.file?.split("/").pop() ?? a.url!, page }, open: () => ctx.call("view.openTab", { tab: "pdf", ...(a.file ? { file: a.file } : { url: a.url! }), page }) };
    }
    case "view": {
      if (!a.view) throw new Error(`place "view" needs view: one of ${VIEWS.join(", ")}`);
      // The person's window of that kind, whichever it is: their page draws "view:<kind>" ink over it (session only, like their own window ink).
      return { space: { type: "panel", panel: `view:${a.view}`, view: a.view, title: a.view } };
    }
    default: {
      if (!a.sheet) return { space: { type: "sheet", path: rootPath(p) } };
      const inst = sheetInstances(p).find((i) => i.path === a.sheet || i.file === a.sheet);
      if (!inst) throw new Error(`No sheet ${a.sheet}. Sheets: ${sheetInstances(p).map((i) => `${i.file} (${i.path})`).join(", ")}`);
      return { space: { type: "sheet", path: inst.path } };
    }
  }
}

/** A part's box on the sheet (mm). */
function partBox(p: Project, ref: string): { min: Pt; max: Pt; id: string } {
  const hit = findSymbols(p, ref)[0];
  if (!hit) throw new Error(`No part ${ref}`);
  const doc = p.sheets[hit.file]!;
  const s = doc.symbols.find((x) => x.uuid === hit.id)!;
  return { ...symbolBox(doc, s), id: hit.id };
}

/** "U3.5" → the pin's end; "U3" → the part's centre (sheet mm). */
function pointOf(p: Project, w: Pt | string): Pt {
  if (typeof w !== "string") return w;
  const m = w.match(/^(.+?)[.:](\w+)$/);
  if (m) {
    const at = pinLocation(p, m[1]!, m[2]!)?.at;
    if (at) return at;
  }
  const b = partBox(p, w);
  return { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
}

/** "U3" / "U3.5" / "VBUS" → a stroke anchor (D0128). */
function anchorOf(p: Project, ref: string): StrokeAnchor {
  const m = ref.match(/^(.+?)[.:](\w+)$/);
  if (m && findSymbols(p, m[1]!)[0]) {
    const loc = pinLocation(p, m[1]!, m[2]!);
    if (!loc) throw new Error(`${m[1]} has no pin ${m[2]}`);
    return { to: { type: "pin", id: loc.id, pin: m[2]! } };
  }
  const hit = findSymbols(p, ref)[0];
  if (hit) return { to: { type: "symbol", id: hit.id } };
  const nets = computeNetlist(p).nets.map((n) => n.name);
  const net = nets.find((n) => n === ref) ?? nets.find((n) => n.replace(/^\//, "") === ref);
  if (net) return { to: { type: "net", name: net } };
  throw new Error(`Nothing called ${ref} to anchor to (a part like U3, a pin like U3.5, or a net name)`);
}

/** The agent's shape arguments as plain shapes, with anchors. */
function toShapes(p: Project, shapes: InkShapeIn[], space: InkSpace, lines?: string[]): { shapes: AgentShape[]; anchors: (StrokeAnchor | undefined)[] } {
  const onSheet = space.type === "sheet";
  const lineOf = (n: number) => {
    if (!lines) throw new Error("Lines are for a file (place \"file\")");
    if (n > lines.length) throw new Error(`The file has ${lines.length} lines`);
    return lines[n - 1]!;
  };
  const ref = (w: Pt | string) => {
    const l = typeof w === "string" && lines ? w.match(/^L?(\d+)$/i) : null;
    if (l) {
      const n = Number(l[1]);
      return { x: (lineOf(n).replace(/\s+$/, "").length + 2) * FILE_CHAR_PX, y: (n - 0.5) * FILE_LINE_PX };
    }
    if (typeof w === "string" && !onSheet) throw new Error(`"${w}": parts can only be named on a sheet${lines ? ', lines in a file as "L2"' : ""}; give x/y on this place`);
    return pointOf(p, w);
  };
  const out: AgentShape[] = [];
  const anchors: (StrokeAnchor | undefined)[] = [];
  for (const s of shapes) {
    let anchor = s.anchor ? anchorOf(p, s.anchor) : undefined;
    if (anchor && !onSheet) throw new Error("Anchors to parts, pins and nets are for sheet ink");
    switch (s.kind) {
      case "box":
      case "ellipse": {
        let at = s.at, w = s.w, h = s.h;
        if (s.lines) {
          const [a, b] = [Math.min(...s.lines), Math.max(...s.lines)];
          for (let n = a; n <= b; n++) lineOf(n);
          const cols = Math.max(...Array.from({ length: b - a + 1 }, (_, i) => lineOf(a + i).replace(/\s+$/, "").length));
          const box = fileLinesBox(a, b, cols);
          // An ellipse needs more room than a box to clear the words at its ends.
          const grow = s.kind === "ellipse" ? { x: box.w * 0.08, y: FILE_LINE_PX * 0.35 } : { x: 0, y: 0 };
          at = { x: box.x - grow.x, y: box.y - grow.y };
          w = box.w + 2 * grow.x;
          h = box.h + 2 * grow.y;
        } else if (s.around?.length) {
          if (!onSheet) throw new Error("`around` names parts: only on a sheet");
          const boxes = s.around.map((r) => partBox(p, r));
          const pad = 2.54;
          const x0 = Math.min(...boxes.map((b) => b.min.x)) - pad, y0 = Math.min(...boxes.map((b) => b.min.y)) - pad;
          const x1 = Math.max(...boxes.map((b) => b.max.x)) + pad, y1 = Math.max(...boxes.map((b) => b.max.y)) + pad;
          at = { x: x0, y: y0 };
          w = x1 - x0;
          h = y1 - y0;
          anchor ??= { to: { type: "symbol", id: boxes[0]!.id } };
        }
        if (!at || !w || !h) throw new Error(`A ${s.kind} needs at + w + h, around (parts) or lines (in a file)`);
        out.push({ kind: s.kind, at, w, h, ...(s.label ? { label: s.label } : {}) });
        break;
      }
      case "arrow":
      case "line":
        out.push({ kind: s.kind, from: ref(s.from), to: ref(s.to), ...(s.label ? { label: s.label } : {}) });
        break;
      case "text":
        out.push({ kind: "text", at: ref(s.at), text: s.text, ...(s.size ? { size: s.size } : {}) });
        break;
      case "step":
        out.push({ kind: "step", at: ref(s.at), n: s.n });
        break;
      case "freehand":
        out.push({ kind: "freehand", points: s.points });
        break;
    }
    anchors.push(anchor);
  }
  return { shapes: out, anchors };
}

/** A shape given in fractions of a picture (`picture: true`) → whiteboard mm in that picture's box. */
type Frame = { x: number; y: number; w: number; h: number };
function onPicture(s: InkShapeIn, f: Frame): InkShapeIn {
  const pt = (w: Pt | string): Pt => {
    if (typeof w === "string") throw new Error(`"${w}": with picture: true give positions as fractions {x, y} of the picture`);
    return { x: f.x + w.x * f.w, y: f.y + w.y * f.h };
  };
  switch (s.kind) {
    case "box":
    case "ellipse":
      if (s.around || s.lines) throw new Error("picture: true takes at/w/h as fractions, not around or lines");
      return { ...s, ...(s.at ? { at: pt(s.at) } : {}), ...(s.w ? { w: s.w * f.w } : {}), ...(s.h ? { h: s.h * f.h } : {}) };
    case "arrow":
    case "line":
      return { ...s, from: pt(s.from), to: pt(s.to) };
    case "text":
    case "step":
      return { ...s, at: pt(s.at) };
    case "freehand":
      return { ...s, points: s.points.map(pt) };
  }
}

/** Ink overlays in a place, by who drew them. */
function inkIn(p: Project, space: InkSpace): Overlay[] {
  const key = inkSpaceKey(space);
  return Object.values(p.overlays).filter((o) => o.kind === "ink" && o.ink && inkSpaceKey(o.ink.space) === key);
}

/** Drawn by an agent (any; the server decides which are the caller's own). */
const byAgent = (o: Overlay, p: Project) => p.provenance[o.uuid]?.createdBy.kind === "agent";

const SKETCH_GUIDE = `You can draw anywhere in Qixi, like the person: a sheet, the layout, a whiteboard, a text file's lines (circle line 2 of sims/x.cir: place "file", an ellipse with lines [2, 2]), a PDF page, a plot or any other window. When a sketch helps more than words: where something could go, how blocks could be split or joined, an alternative to compare (on a whiteboard, "A" and "B" side by side), what a waveform should look like, which line of a file you mean. Keep it simple: a few labelled boxes and arrows. Say what you're drawing as you draw it ("first the supply… then the MCU here"); call sketch once per step so the person watches it build. Your ink is drawn in your own colour and labelled as yours; the person can draw over it to answer (get_ink reads their reply), hide it or clear it. Ink never changes the cell: to make an agent block diagram real, sketch_from_drawing then expand it as a proposal.`;

export const AGENT_SKETCH_TOOLS: ToolDef[] = [
  tool(
    "sketch",
    `Draw to show the person an idea or point at something (D0128, D0142), anywhere they can draw: boxes, ellipses, arrows, lines, words and numbered steps, in the place's units (sheet and layout: mm, x right, y down; whiteboard: mm on an endless page; file: px, a line is ${FILE_LINE_PX} px high and a character about ${FILE_CHAR_PX} px wide, but give \`lines\` and "L2" points instead; pdf page and windows: px from the top-left). On a sheet, points may be part or pin names ("U3", "U3.5"), a box can go \`around\` parts, and \`anchor\` ties a shape to a part, pin or net so it follows the part. A file or PDF is opened for the person at that place before you draw. On a whiteboard an image shape puts a picture there (one the person sent in the chat, by its id, or a picture file of the cell), and shapes with picture: true are drawn over it in fractions of the picture: "circle the fuse box" is an image shape then an ellipse with picture: true. A box with a label is a block; arrows between blocks are links, so a block diagram you draw can later become a schematic (sketch_from_drawing, then expand: always a proposal). Use replace to redraw your sketch in that place. From a 3D window's chat it draws on the open cell's whiteboards there (place "whiteboard"), never in a schematic open elsewhere. ${SKETCH_GUIDE}`,
    {
      ...Place,
      shapes: z.array(Shape).min(1).max(40),
      replace: z.boolean().default(false).describe("First remove your own earlier ink in this place"),
      title: z.string().optional().describe('What the sketch is, e.g. "option B: LDO after the buck"'),
    },
    async (a, ctx) => {
      // The chat's own window (D0349): from Niulang's chat, its item's whiteboards, never the Zhinü design open elsewhere.
      const t = await toolTarget(ctx, a.window);
      if (isKbTarget(t)) return sketchInKb(t, a, ctx);
      const p = await design(ctx);
      const { space, created, lines, open } = await placeOf(ctx, p, a, true);
      const pictures = a.shapes.filter((x): x is Extract<ShapeIn, { kind: "image" }> => x.kind === "image");
      if (pictures.length && space.type !== "scratch") throw new Error('Pictures go on a whiteboard: place "whiteboard" (a new name makes one)');
      // Show the person the place first (the file at those lines, the PDF page, the whiteboard), so they watch it drawn.
      if (open) {
        const box = space.type === "file" ? a.shapes.flatMap((x) => ("lines" in x && x.lines ? x.lines : [])) : [];
        await (space.type === "file" && box.length ? ctx.call("view.openFile", { file: space.name!, root: space.path.startsWith("disk:workspace:") ? "kb" : "design", lines: [Math.min(...box), Math.max(...box)] }) : open()).catch(() => undefined);
      }
      // Pictures first (D0161), so the ink goes over them: one undoable edit each, by this agent.
      const placed: { id: string; box: Frame; px: { w: number; h: number }; what: string }[] = [];
      for (const pic of pictures) {
        if (!pic.image === !pic.file) throw new Error("A picture needs image (its id from the chat, e.g. img-3k2f) or file (in the cell's folder)");
        const r = await ctx.call("sketch.image", { sketch: space.type === "scratch" ? space.page : "", ...(pic.image ? { image: pic.image } : { file: pic.file! }), ...(pic.at ? { at: pic.at } : {}), ...(pic.w ? { w: pic.w } : {}), ...(pic.alt ? { alt: pic.alt } : {}) });
        placed.push({ id: r.id, box: r.box, px: r.px, what: pic.image ?? pic.file! });
      }
      const now = (await ctx.project()) ?? p;
      // Marks on a picture: the one placed now, else the whiteboard's newest.
      const frame = (): Frame => {
        const f = placed.at(-1)?.box ?? (space.type === "scratch" ? now.sketches[space.page]?.shapes.filter((x) => x.kind === "image").at(-1)?.box : undefined);
        if (!f) throw new Error("picture: true needs a picture on the whiteboard: put one there first (an image shape)");
        return f;
      };
      const ink = a.shapes.filter((x): x is InkShapeIn => x.kind !== "image").map((x) => (x.picture ? onPicture(x, frame()) : x));
      const said = placed.map((x) => `Put ${x.what} on whiteboard "${space.type === "scratch" ? space.name : ""}" (${x.id}): box at (${x.box.x.toFixed(1)}, ${x.box.y.toFixed(1)}) mm, ${x.box.w.toFixed(1)} × ${x.box.h.toFixed(1)} mm (${x.px.w} × ${x.px.h} px). To mark on it, give shapes with picture: true and fractions of the picture.`);
      if (!ink.length) return [...said, ...(created ? [`(A new whiteboard "${created}".)`] : [])].join("\n");
      const { shapes, anchors } = toShapes(now, ink, space, lines);
      const scale = agentInkScale(space);
      const id = `ag-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      // Each shape (and its words) is one ink overlay, so it is drawn and played back one at a time.
      const commands: unknown[] = [];
      // The server clears only the sender's own overlays for an agent, so "replace" never touches the person's or another agent's ink.
      const old = a.replace ? inkIn(now, space).filter((o) => byAgent(o, now)).length : 0;
      if (a.replace) commands.push({ type: "overlay.clear", args: { kind: "ink", place: inkSpaceKey(space) } });
      shapes.forEach((sh, i) => {
        const strokes = agentStrokes([sh], { ...scale, idPrefix: `${id}-${i + 1}`, anchor: () => anchors[i] });
        if (!strokes.length) return;
        commands.push({ type: "overlay.add", args: { kind: "ink", anchor: inkAnchor(space, { points: strokes.flatMap((s) => s.points) }), lifetime: "persisted", group: `agent-sketch:${id}`, ...(a.title ? { label: a.title } : {}), ink: { strokes, space } } });
      });
      const r = await ctx.call("dispatch", { commands: commands as never, why: a.title ? `sketched: ${a.title}` : "sketched an idea" });
      const after = (await ctx.project()) ?? now;
      const drawn = r.created.map((u) => after.overlays[u]).filter((o): o is Overlay => !!o);
      const d = describeInk(after, drawn, computeNetlist(after));
      return [
        ...said,
        `Drew ${shapes.length} shape${shapes.length === 1 ? "" : "s"}${created ? ` on a new whiteboard "${created}"` : ""}${a.replace && old ? " (replacing your earlier ink there)" : ""}. ${d.text}`,
        `Group agent-sketch:${id}. The person sees it drawn in your colour; get_ink reads what they draw over it.`,
      ].join("\n");
    },
  ),

  tool(
    "clear_sketch",
    "Remove your own sketches (D0128): in one place (a sheet, the layout, a whiteboard, a file, a PDF page, a window), one sketch group (agent-sketch:…), or all of them. The person's ink is never touched.",
    { ...Place, place: Place.place.optional(), group: z.string().optional().describe("One sketch, by the group sketch returned") },
    async (a, ctx) => {
      const t = await toolTarget(ctx, a.window);
      if (isKbTarget(t)) return kbClearSketch(ctx, t, { whiteboard: a.place === "whiteboard" || a.place === "scratch" ? (a.whiteboard ?? a.page ?? "Ideas") : undefined });
      const p = await design(ctx);
      const space = a.place ? (await placeOf(ctx, p, a as PlaceArgs, false)).space : undefined;
      const key = space ? inkSpaceKey(space) : undefined;
      const before = Object.keys(p.overlays).length;
      await ctx.call("dispatch", { commands: [{ type: "overlay.clear", args: { kind: "ink", ...(key ? { place: key } : {}), ...(a.group ? { group: a.group } : {}) } }] as never, why: "cleared my sketch" });
      const gone = before - Object.keys(((await ctx.project()) ?? p).overlays).length;
      if (!gone) return "None of your sketches there.";
      return `Removed ${gone} sketch stroke group${gone === 1 ? "" : "s"}.`;
    },
  ),
];
