/**
 * Porting a schematic from a PDF or a picture, through the chat (batch 32 g11, D0509; claims Q0018's
 * exemption: the whole point is that nobody traces the drawing by hand). The person drops files,
 * pictures or a folder path into the chat; the agent ports each design into one project, page by
 * page, exactly as drawn, checks every page with the deterministic drawing check and the netlist
 * check, and answers with a short report. No window of its own: the person looks at Zhinü's
 * schematic beside the original wherever they have it (Ben, 2026-12-10).
 *
 * Tools: schematic_porting_guide (the steps), look_at_original (a page or a tile as a picture, with a
 * PDF's own words placed on the sheet), compare_to_original (the drawing check: plain code, a score,
 * what's off, a difference picture), compare_netlist (connectivity against a second reading or
 * another cell), set_page_size (a page at the original's size).
 */
import { PAPER_MAX_MM, PAPER_MIN_MM } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef, ToolOutput } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string | ToolOutput>): ToolDef => ({
  name,
  description,
  input: z.object(shape),
  run: run as ToolDef["run"],
});

export const SCHEMATIC_PORTING_GUIDE = `# Porting a schematic from a PDF or a picture (D0509, D0512)

The person gives you PDFs, pictures (PNG, JPEG, photos, scans) or a folder of them. You port every design
by yourself, exactly as drawn, check each page with plain code, and answer in the chat with a short report.
Work in small steps and check after every page; that is what makes this work for small local models too.

## 0. What you were given
- A folder path: look_at_original with the folder lists the PDFs and pictures in it (three levels down).
  Group them into designs: one PDF is one design; pictures of one design's pages (page1.jpg, page2.jpg) are one.
- A picture sent in the chat: its id (img-…) works wherever a path does (\`image\`).
- Long lists: keep going while the person is away; don't stop to ask. Say at the end what you left out and why.

## 1. One project per design, one cell per design, one page per page
- create_cell with \`project\` = the design's name for the first, the same project for the rest of that design.
  Never one project per page or per cell.
- A multi-page original is ONE cell with several pages: add_page for page 2, 3, … Sheet symbols on a page
  (hierarchy boxes) are sub-sheets as drawn.

## 2. Each page, in this order
1. look_at_original (whole page): the picture, its size, and the **page mapping** (sheet mm = x, y + k × page unit).
   Use that one mapping for everything on this page, in every tool. A PDF lands at its true size
   (k = 25.4/72 mm per point): if the page is bigger than the cell's paper, set_page_size first (A3, B, …),
   then look again so the mapping is 1:1.
   A picture has no true size: choose k so a resistor or a pin pitch drawn on it comes out at Zhinü's size
   (a resistor body 7.62 mm long, pins on a 2.54 mm pitch), pass that mapping to every tool, and
   set_page_size so the drawing fits.
   A PDF printed scaled (OrCAD and Altium often fit the sheet to the paper): measure an IC's pin pitch with
   \`lines: true\`; if it isn't 2.54 mm, set k = 25.4/72 × 2.54 / pitch, and pick x, y so the wires and junctions
   land on the 1.27 mm grid. Then pass that mapping everywhere.
   A picture dropped in the chat is shrunk to about 1600 px: for a big scan, ask for its path instead.
2. Big or dense pages: look again in tiles (tile "2x2:1" … "2x2:4", or "3x3:…"); read one tile at a time.
   A PDF with real text gives every word with where it lands on the sheet (mm): use those positions and words
   (references, values, net names, pin numbers) exactly; don't guess what the text says.
   With \`lines: true\` it also lists the straight strokes (wires, pin sticks, box edges) and junction dots in
   sheet mm, measured by plain code: take wire ends, bends and part positions from those numbers, not by eye
   (snap to the 1.27 mm grid when the mapping is true size). On a hand drawing the strokes are only a guide
   (wobbly lines break up, and dots are over-reported): trust the picture.
3. Symbols: one per KIND of part on the page (same meaning and pins), not one per drawn instance.
   - **Common parts come from Zhinü's generic library** (D0512), even when the drawing's shape differs a little:
     resistor, capacitor (polarised too), inductor, diode, LED, switch (poles × throws), fuse, battery, V and I
     sources, ground and rails. place_part / place_library_part with the kind and value; the person's symbol
     style (ANSI / IEC) is used. The rule: its **pins must land where the drawn pins are** (same places, same
     rotation; turn or mirror it until they do, and pick the size whose pin spacing matches: a 2-pin part's
     pins on the drawn wire ends). The wires stay as drawn. If no rotation puts the pins on the drawn ones,
     trace it instead.
   - Trace only what has no common form: ICs, connectors, modules, transformers, odd parts. Make one symbol
     shaped like the original (edit_library_symbol for a cell's own symbol view, or make_symbol with \`at\` for
     each pin and \`shapes\` for the body; pins are squares, sticks only where drawn). Reuse it for every instance.
   - Hand-drawn traced parts of one kind share a symbol; don't copy wobbles.
   - A traced symbol's pin numbers are as printed (an LED's A and C stay A and C). A generic part has its
     library's numbers (place_part lists them: a generic LED is 1 = K, 2 = A); use those in your second reading.
     The netlist is compared pin by pin.
   - make_symbol with \`library\` (create_library makes one for the project, e.g. "<design>-ported") saves it at
     once, unverified, for place_library_part; place_part takes \`unit\` for the other halves of a multi-unit part;
     set_field Value gives a power symbol its net (a GND drawn as three lines is power:Earth with Value GND).
   - KiCad's PWR_FLAG and other symbols that only feed a check aren't drawn (mark_powered marks the net).
4. Place every part where it is on the page (its centre through the mapping, snapped to 1.27 mm), with the
   drawn rotation, reference and value as printed. Spaghetti stays spaghetti: don't tidy yet.
5. Wire as drawn: draw_wire through every bend of each drawn wire; junction dots where drawn; labels,
   power symbols (add_power), no-connects and page connectors at their drawn places.
   **Notes** printed or written on the page (variants, "DNP on the 5 V build", values, warnings, in any
   language): sketch each as words on the sheet (sketch, place "sheet", a text shape) where the original has it,
   in the original words and script, title "ported note". They are pen notes for the person to check, not part
   of the schematic yet (step 8).
6. **compare_to_original** for the page (same mapping). Fix what it lists (it says the move that would fit),
   then run it again. Stop when the score stops improving; aim for the parts and wires all on (0 off).
   A part from the generic library or KiCad's libraries is on when its pins and its box land on the drawn
   ones; its shape isn't scored. A traced symbol is scored by its ink. Your sketched notes count where they
   stand: a note's words cover the original's words there, and a note with nothing written under it is off.
   Places it calls missing are drawn things you haven't ported (or a title block or a logo: leave those out
   with \`ignore\`, fractions of the page). PWR_FLAG symbols aren't drawn in Zhinü: their places stay missing,
   say so. Look at its difference picture: red = only in the original, blue = only yours.
7. Second reading, independently: go over the original net by net (from the picture, not from what you drew)
   and write each net's pins as REF.PIN; compare_netlist with those nets. Every difference is either your
   drawing's mistake (fix it) or your reading's (say which), else it goes in the report as a place to look.

## 3. The report (in the chat, short, per design)
- What was ported: the project and cell, pages, parts, nets.
- Which parts are generic library parts instead of traces ("R1–R4, C1, D1: generic; U1, J1: traced").
- The notes you ported, each with a translation when it isn't in the person's language.
- "Drawing matches the original: 97 %, 2 places off: …" (compare_to_original's numbers, every page).
- "Connectivity: your second reading agrees (or: 3 nets differ: …)" (compare_netlist).
- What you aren't sure of, with where to look (page, part, net), and anything left out.
- Everything you made is unverified: the person checks it by looking at Zhinü's schematic beside the original.

## 4. Notes become knowledge, after the person has checked the port
When the person says the port is right (or asks for it), each ported note becomes knowledge: add_knowledge
about what it concerns (the nearby parts or nets, else the cell), the statement in the original words, a
translation beside them when the note isn't in English, and "ported from <file> page N"; it stays unverified
until the person verifies it. A note that describes a variant ("5V version: R5 not fitted") becomes a proposed
config row instead (set_config). Then clear the sketched note (clear_sketch). If the person wants a note kept
in view, say so in the knowledge node; don't keep the sketch. Don't turn notes into knowledge before the check.

## 5. Tidying, only when the person asks
- A cleaner look (check_readability scores it; schematic_drawing_guide has the rules) is a new page or cell.
- Keep the as-ported page. Draw the neat version as a new page or a second cell in the same project.
- compare_netlist with \`cell\` (the as-ported cell) must say the connectivity is the same; say so.
- Offer binding to real library parts and footprints (bind_part, assign_footprint) in the same step.
`;

const Mapping = z.object({ k: z.number().positive().describe("mm per page unit (PDF point or picture pixel)"), x: z.number(), y: z.number() }).describe("The page mapping: sheet mm = (x, y) + k × page unit. Leave out to use the one look_at_original reported for this page.");
const Source = {
  path: z.string().optional().describe("A PDF, PNG or JPEG anywhere on this computer, as the person named it (~/Scans/amp.pdf), or a folder (lists what's in it)"),
  image: z.string().max(40).optional().describe("Or a picture sent in the chat: its id (img-…)"),
  page: z.number().int().min(1).optional().describe("Page of a PDF (default 1)"),
};
const r2 = (n: number) => Math.round(n * 100) / 100;
const pct = (n: number) => `${Math.round(n * 1000) / 10} %`;

export const PORTING_TOOLS: ToolDef[] = [
  tool("schematic_porting_guide", "How to port a schematic from a PDF, a picture or a folder of them into Zhinü, exactly as drawn, checked page by page (D0509). Read it before porting.", {}, async () => SCHEMATIC_PORTING_GUIDE),
  tool(
    "look_at_original",
    "Look at a page of an original schematic you are porting (D0509): a PDF, PNG or JPEG the person named by path or sent in the chat, the whole page or a tile of it, as a picture; a folder lists the originals in it. Returns the page's size and the page mapping (sheet mm = x, y + k × page unit; use it in every tool for this page), and for a PDF every word printed in that part of the page with where it lands on the sheet (mm). Photos and scans are straightened first. Big pages: use tiles (\"2x2:1\" … \"3x3:9\") so details are readable. lines: true also lists the straight strokes and junction dots in sheet mm, measured by plain code.",
    {
      ...Source,
      tile: z.union([z.string().describe('"2x2:3": columns x rows : which (row by row, from 1)'), z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).describe("a box as fractions of the page")]).optional(),
      mapping: Mapping.optional(),
      sheet: z.string().optional().describe("The cell's page it will land on (its paper sets the default mapping); default the first"),
      lines: z.boolean().optional().describe("Also list the straight strokes (wires, box edges, pin sticks) and filled dots (junctions) in it, in sheet mm, found by plain code: place from these numbers rather than by eye"),
    },
    async ({ path, image, page, tile, mapping, sheet, lines }, ctx) => {
      const r = await ctx.call("port.original", { ...(path ? { path } : {}), ...(image ? { image } : {}), ...(page ? { page } : {}), ...(tile ? { tile } : {}), ...(mapping ? { mapping } : {}), ...(sheet ? { sheet } : {}), ...(lines ? { lines } : {}) });
      if (r.folder) {
        const more = r.truncated ? `\nThe listing stopped early (a big folder): name a smaller folder to see the rest.` : "";
        return (r.folder.length ? `${r.folder.length} original${r.folder.length === 1 ? "" : "s"} in ${path}:\n${r.folder.map((f) => `${f.path} (${Math.round(f.bytes / 1000)} kB)`).join("\n")}` : `No PDFs or pictures in ${path}.`) + more;
      }
      const m = r.mapping!, u = r.units!;
      const text = [
        `${r.name}: page ${r.page} of ${r.pages}, ${r.size!.w} × ${r.size!.h} ${u}${r.kind === "pdf" ? ` (${r2((r.size!.w * 25.4) / 72)} × ${r2((r.size!.h * 25.4) / 72)} mm)` : ""}${r.straightened ? `; straightened by ${r.straightened}°` : ""}.`,
        `Shown: ${r.region!.x === 0 && r.region!.y === 0 && r.region!.w === r.size!.w && r.region!.h === r.size!.h ? "the whole page" : `x ${r.region!.x}–${r2(r.region!.x + r.region!.w)}, y ${r.region!.y}–${r2(r.region!.y + r.region!.h)} ${u}`}, ${r.png!.w} × ${r.png!.h} px (${r.png!.pxPerUnit} px per ${u}).`,
        `Page mapping: sheet mm = (${r2(m.x)}, ${r2(m.y)}) + ${Math.round(m.k * 1e6) / 1e6} × ${u}; the cell's paper is ${r.paper!.x} × ${r.paper!.y} mm.${r.kind === "pdf" && Math.abs(m.k - 25.4 / 72) > 1e-6 ? " The page is bigger than the paper, so it is scaled down: set_page_size to the original's size first, so parts land at their true size." : ""}${r.kind === "picture" ? " A picture has no true size: choose k so its parts come out at Zhinü's size, and pass that mapping." : ""}`,
        ...(r.words?.length ? [`Words on it (text, then where it lands on the sheet in mm):`, ...r.words.map((w) => `${w.str} @ (${w.sheet.x}, ${w.sheet.y})`), ...(r.moreWords ? [`… and ${r.moreWords} more: look at smaller tiles.`] : [])] : r.kind === "pdf" ? ["No words in it (the PDF's text may be drawn as lines; read it from the picture)."] : []),
        ...(r.lines ? [`Straight strokes (sheet mm; horizontal ones first, then vertical):`, ...r.lines.map((l) => `(${l.x0}, ${l.y0})–(${l.x1}, ${l.y1})`), ...(r.moreLines ? [`… and ${r.moreLines} more: look at smaller tiles.`] : []), `Filled dots (junctions): ${r.dots!.length ? r.dots!.map((d) => `(${d.x}, ${d.y})`).join(" ") : "none"}`] : []),
      ].join("\n");
      return { text, images: [{ mediaType: "image/png", data: r.png!.data }] };
    },
  ),
  tool(
    "compare_to_original",
    "The drawing check for a ported page (D0509): plain code draws the open cell's page through the page mapping and lines it up with the original's page, the same way every time. Returns the match score (how much of each drawing lies on the other, within 0.5 % of the page's width), every part, label and wire stretch off by more than the tolerance (default 2 % of the page's width) with the move that fits it best, places drawn on the original that the port lacks, whether the proportions agree, and a difference picture (red: only in the original; blue: only in yours; grey: both). Text is left out (fonts never match); notes you sketched on the sheet cover the original's words where they stand. A part placed from Zhinü's generic library or KiCad's libraries is on when its pins and its box land on the drawn ones (its shape isn't scored, D0512); a traced symbol is scored by its ink. Run it after each page and fix what it reports before checking connectivity.",
    {
      ...Source,
      sheet: z.string().optional().describe("The cell's page (sheet file); default the first"),
      mapping: Mapping.optional(),
      tolerance: z.number().min(0.002).max(0.1).optional().describe("How far off counts as off, as a fraction of the page's width (default 0.02)"),
      ignore: z.array(z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })).max(20).optional().describe("Places on the original to leave out (fractions of the page): a title block, a logo"),
    },
    async ({ path, image, page, sheet, mapping, tolerance, ignore }, ctx) => {
      const r = await ctx.call("port.compare", { ...(path ? { path } : {}), ...(image ? { image } : {}), ...(page ? { page } : {}), ...(sheet ? { sheet } : {}), ...(mapping ? { mapping } : {}), ...(tolerance ? { tolerance } : {}), ...(ignore ? { ignore } : {}) });
      const p = r.proportions;
      const out: string[] = [];
      out.push(`Drawing matches the original: ${pct(r.score)} (${pct(r.portOnOriginal)} of yours lies on the original, ${pct(r.originalCovered)} of the original is covered; within ${r.scoreToleranceMm} mm). Page ${r.sheet}, mapping (${r2(r.mapping.x)}, ${r2(r.mapping.y)}) + ${Math.round(r.mapping.k * 1e6) / 1e6} × unit${r.frame ? "; the original's frame left out" : ""}${r.straightened ? `; original straightened by ${r.straightened}°` : ""}.`);
      const byPins = r.libraryParts ? ` ${r.libraryParts} part${r.libraryParts === 1 ? "" : "s"} from a library checked by pins and box (their shape isn't scored).` : "";
      const notesSaid = r.notes ? ` ${r.notes} sketched note${r.notes === 1 ? "" : "s"} checked by place.` : "";
      out.push((r.off.length ? `${r.off.length} of ${r.checked} off by more than ${r.toleranceMm} mm:` : `All ${r.checked} parts, labels, wire stretches and notes are within ${r.toleranceMm} mm of the original.`) + byPins + notesSaid);
      for (const o of r.off.slice(0, 40)) out.push(o.kind === "note" ? `- ${o.what} at (${o.at.x}, ${o.at.y}): nothing written there on the original` : `- ${o.what} at (${o.at.x}, ${o.at.y}): ${o.library ? `${o.library.pinsOn} of ${o.library.pins} pins on` : `${pct(o.match)} on the original`}${o.move ? `; fits best moved by (${o.move.x}, ${o.move.y}) mm` : o.library ? "" : "; nothing near it on the original"}`);
      if (r.off.length > 40) out.push(`… and ${r.off.length - 40} more.`);
      if (!r.missing.length) out.push("Nothing drawn on the original is missing.");
      else {
        out.push(`${r.missing.length} place${r.missing.length === 1 ? "" : "s"} drawn on the original with nothing of yours near (biggest first; sheet mm, and page fractions):`);
        for (const m of r.missing.slice(0, 15)) out.push(`- (${m.box.x}, ${m.box.y}) ${m.box.w} × ${m.box.h} mm [page ${m.page.x}, ${m.page.y}, ${m.page.w} × ${m.page.h}]`);
      }
      const where = p.shift ? `; yours sits (${p.shift.x}, ${p.shift.y}) mm away from the original's place overall: check the mapping` : "";
      out.push(`Proportions ${p.agree ? "agree" : "differ"}: original ${p.original.w} × ${p.original.h} mm, yours ${p.port.w} × ${p.port.h} mm (x${p.ratio.w} wide, x${p.ratio.h} high)${where}.`);
      const text = out.join("\n");
      return { text, images: [{ mediaType: "image/png", data: r.png.data }] };
    },
  ),
  tool(
    "compare_netlist",
    "Compare the open cell's connectivity (D0509) with your own second reading of the original (nets: each net's pins as REF.PIN, read net by net from the original, independently of what you drew) or with another cell (cell: its id, e.g. the as-ported cell when you tidied into a new one). Names don't matter, only which pins are joined. Two-pin parts drawn the other way round are listed, not counted as wrong (it matters for diodes and polarised capacitors).",
    {
      nets: z.array(z.object({ name: z.string().optional(), pins: z.array(z.string()).min(1) })).max(2000).optional(),
      cell: z.string().optional(),
    },
    async ({ nets, cell }, ctx) => {
      const r = await ctx.call("port.netlist", { ...(nets ? { nets } : {}), ...(cell ? { cell } : {}) });
      const lines = [
        r.equal ? `Connectivity is the same as ${r.against}: ${r.nets.b} nets, ${r.pins.b} pins.` : `Connectivity differs from ${r.against}: ${pct(r.score)} of joined pin pairs agree (${r.against}: ${r.nets.a} nets, ${r.pins.a} pins; the cell: ${r.nets.b} nets, ${r.pins.b} pins).`,
        ...(r.onlyInA.length ? [`Pins on a net in ${r.against} but on none in the cell: ${r.onlyInA.slice(0, 60).join(", ")}${r.onlyInA.length > 60 ? " …" : ""}`] : []),
        ...(r.onlyInB.length ? [`Pins on a net in the cell but not in ${r.against}: ${r.onlyInB.slice(0, 60).join(", ")}${r.onlyInB.length > 60 ? " …" : ""}`] : []),
        ...r.differ.slice(0, 30).map((d) => `- ${d.aName || "a net"} (${d.a.join(" ")}) is ${d.b.length > 1 ? `split in the cell: ${d.b.map((b) => `${b.name || "?"} [${b.pins.join(" ")}]`).join(" / ")}` : d.b.length ? `joined with more in the cell (${d.b[0]!.name || "?"})` : "on no net in the cell"}`),
        ...(r.differ.length > 30 ? [`… and ${r.differ.length - 30} more nets.`] : []),
        ...(r.swapped.length ? [`Drawn the other way round (pins 1 and 2 swapped): ${r.swapped.join(", ")}.`] : []),
      ];
      return lines.join("\n");
    },
  ),
  tool(
    "set_page_size",
    "Set a page's paper size (D0509), e.g. to the original's size when porting so parts land at their true size: a KiCad name (A4, A3, A2, A1, A0, A, B, C, D, E; portrait adds \" portrait\") or a width and height in mm. Nothing on the page moves.",
    {
      sheet: z.string().optional().describe("The page (sheet file); default the open cell's first page"),
      size: z.string().optional().describe('"A3", "B", "A4 portrait"'),
      // KiCad's own page limits (include/page_info.h: 1000 to 120000 mils).
      w: z.number().min(PAPER_MIN_MM).max(PAPER_MAX_MM).optional(),
      h: z.number().min(PAPER_MIN_MM).max(PAPER_MAX_MM).optional(),
    },
    async ({ sheet, size, w, h }, ctx) => {
      const p = await ctx.project();
      if (!p) throw new Error("No cell is open");
      const file = sheet ?? p.rootFile;
      if (!p.sheets[file]) throw new Error(`No page ${file}. Pages: ${Object.keys(p.sheets).join(", ")}`);
      let x = w, y = h;
      if (size) {
        const m = /^\s*([A-E]|A[0-5])\s*(portrait)?\s*$/i.exec(size);
        const PAPER: Record<string, [number, number]> = { A5: [210, 148], A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841], A: [279.4, 215.9], B: [431.8, 279.4], C: [558.8, 431.8], D: [863.6, 558.8], E: [1117.6, 863.6] };
        const s = m ? PAPER[m[1]!.toUpperCase()] : undefined;
        if (!s) throw new Error(`Unknown paper "${size}": A5–A0, A–E, optionally "portrait"; or give w and h in mm`);
        [x, y] = m![2] ? [s[1], s[0]] : s;
      }
      if (x === undefined || y === undefined) throw new Error("Give size (A3, B, …) or w and h in mm");
      await ctx.call("dispatch", { commands: [{ type: "page.paper", args: { file, x, y } }] as never, why: `set the page to ${x} × ${y} mm for a port` });
      return `Page ${file} is now ${x} × ${y} mm.`;
    },
  ),
];
