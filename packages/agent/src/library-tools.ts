/**
 * Agents walk the cell's library stack (D0206 rule 6, D0213): find a part by kind, parameters
 * and pins through the stack (libraries.find), place the first one the stack's policy allows
 * (libraries.place), and when nothing matches, place a generic part or an n-port block with the
 * pins it needs (D0212), record why on the part (its binding's `why` and the edit's provenance),
 * and keep going. Never stop to ask about a missing part (Ben, 2026-11-24: "fall back to default
 * library generic nport block so it can get it on the schematic first without blocking up asking
 * user"). list_fallbacks says afterwards what was filled in that way, for the person to bind to
 * real parts.
 *
 * All through the session's command API, so MCP agents get the same tools (D0004).
 */
import {
  FILL_COLOURS, findFreeSpot, parseMembers, cellPackages, GENERIC_LIBRARY, parsePinTable, pinRoot, symbolFromPinTable, genericVariant, libSymbolBox, type LibraryCell, type LibSymbol, nportFromParameters, NPORT_CELL, type PadsUsed, PartKind,
  type PartMatch, type PartQuery, PIN_TYPES, type Point, type PortSpec, portsText, type Project, type StackEntry,
} from "@zhinu/core";
import { z } from "zod";
import { BLOCK_FIELD, blockParts, blockSpot, findBlock } from "./sketch-tools.ts";
import { choiceText, nameAsValue } from "./part-value.ts";
import { partFromPolicy, policyText, standInPorts } from "./datasheet-first.ts";
import { checkOnPage, fmtPt, pageMode, pinsText, snapMm, stubbedPlace, type ToolContext, type ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

async function design(ctx: ToolContext): Promise<Project> {
  const p = await ctx.project();
  if (!p) throw new Error("No cell is open. Use list_cells and open_cell first (or create_cell).");
  return p;
}

const Port = z.object({
  name: z.string().describe('Pin name, e.g. "VBUS", "SDA", "OUT"'),
  type: z.enum(PIN_TYPES as [string, ...string[]]).optional().describe("Electrical type (default passive; power-looking names: power_in)"),
  side: z.enum(["left", "right", "top", "bottom"]).optional().describe("Side of the block (default: inputs and passives left, outputs right, power top, ground bottom)"),
});
type Port = z.infer<typeof Port>;

const isGround = (n: string) => /^(A|D|P)?GND\w*$|^VSS\w*$/i.test(n);
const isSupply = (n: string) => /^(A|D)?V(CC|DD|IN|BAT|BUS)\w*$|^\+\d/i.test(n);

/** Ports with a side each (as planBoxSymbol picks one, FITTED): power on top, ground at the bottom, outputs right, the rest left. */
export function portsOf(ports: readonly Port[]): PortSpec[] {
  return ports.map((p) => {
    const t = p.type as PortSpec["type"];
    const side = p.side ?? (isGround(p.name) ? "bottom" : isSupply(p.name) || t === "power_in" ? "top" : t === "output" || t === "power_out" || t === "open_collector" ? "right" : "left");
    return { name: p.name, side, ...(t ? { type: t } : {}) };
  });
}
/** Pins by name only: split over the left and right sides (power top, ground bottom). */
const portsFromNames = (names: readonly string[]): PortSpec[] => {
  const plain = names.filter((n) => !isGround(n) && !isSupply(n));
  const half = Math.ceil(plain.length / 2);
  return names.map((n) => ({ name: n, side: isGround(n) ? "bottom" : isSupply(n) ? "top" : plain.indexOf(n) < half ? "left" : "right" }));
};

const stackText = (s: readonly StackEntry[]) => s.map((e) => `${e.library} (${e.policy})`).join(" → ");
const queryText = (q: PartQuery) =>
  [q.kind, q.parameters?.["value"], q.parameters?.["package"] && `package ${q.parameters["package"]}`, q.text && `"${q.text}"`, typeof q.pins === "number" ? `${q.pins} pins` : q.pins?.length ? `pins ${q.pins.join(", ")}` : ""].filter(Boolean).join(", ");

const Place = {
  at: z.object({ x: z.number(), y: z.number() }).optional().describe("Anchor in mm (snapped to 1.27); default: free space beside the circuit, or inside the sketch block's box"),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0),
  reference: z.string().optional().describe("Designator; default the next free one"),
  sheet: z.string().optional(),
  block: z.string().optional().describe("Sketch block id (expand_sketch): tags the part and places it in the block's box"),
  pads: z.enum(["maker", "kicad"]).optional().describe("Whose footprint: the maker's pads from its datasheet where the part has them (default), or KiCad's"),
};
type PlaceArgs = { at?: Point | undefined; rotation: 0 | 90 | 180 | 270; reference?: string | undefined; sheet?: string | undefined; block?: string | undefined; pads?: "maker" | "kicad" | undefined };

/** Where a symbol goes: `at`, else inside its sketch block's box, else free space beside the circuit (as place_part). */
async function spotFor(ctx: ToolContext, project: Project, symbol: LibSymbol, a: PlaceArgs): Promise<{ file: string; at: Point; wires: { type: string; args: Record<string, unknown> }[]; note: string }> {
  if (a.block && !findBlock(project, a.block)) throw new Error(`No sketch block ${a.block}. expand_sketch lists them.`);
  const spot = a.block && !a.at ? blockSpot(project, a.block, blockParts(project).get(a.block)?.length ?? 0) : undefined;
  const file = a.sheet ?? spot?.file ?? project.rootFile;
  const doc = project.sheets[file];
  if (!doc) throw new Error(`No sheet ${file}`);
  const bounded = (await pageMode(ctx)) === "bounded";
  const b0 = libSymbolBox(symbol, { x: 0, y: 0 }, a.rotation, null);
  let at: Point;
  if (a.at) at = { x: snapMm(a.at.x), y: snapMm(a.at.y) };
  else if (spot && spot.file === file) at = { x: snapMm(spot.at.x - (b0.min.x + b0.max.x) / 2), y: snapMm(spot.at.y - (b0.min.y + b0.max.y) / 2) };
  else {
    const free = findFreeSpot(doc, b0.max.x - b0.min.x, b0.max.y - b0.min.y + 5, bounded);
    if (!free) throw new Error("No free room on the page (bounded). Make the circuit more compact, or use another sheet.");
    at = { x: snapMm(free.x - b0.min.x), y: snapMm(free.y - b0.min.y + 2.5) };
  }
  // Never pin end straight on pin end: out by a stub, with a wire (D0359).
  const stub = stubbedPlace(doc, file, symbol, at, a.rotation);
  at = stub.at;
  checkOnPage(doc, bounded, libSymbolBox(symbol, at, a.rotation, null), `${symbol.libId} at ${fmtPt(at)}`);
  return { file, at, wires: stub.wires, note: stub.note };
}

/** The symbol a placement will put down (for finding room): the cell's, or its connector / n-port variant. */
export function symbolFor(cell: LibraryCell, parameters: Record<string, string>, pins?: number): LibSymbol {
  if (cell.kind === "nport") return nportFromParameters(parameters, pins).symbol;
  if (pins !== undefined && cell.kind === "connector") return genericVariant(cell, pins).symbol;
  return cell.symbol;
}

interface PlaceRequest extends PlaceArgs {
  library: string;
  cell: string;
  package?: string | undefined;
  parameters: Record<string, string>;
  pins?: number | undefined;
  why: string;
}

/** Whose pads a part got, for one that has its maker's (D0556). */
export const padsText = (p: PadsUsed | undefined): string =>
  !p ? "" : p.by === "maker" ? ` Footprint: the maker's pads (datasheet page ${p.page})${p.notes?.length ? `; ${p.notes.join("; ")}` : ""}.` : ` Footprint: KiCad's (${p.page ? "asked for; the cell has the maker's too" : `the cell's maker's pads aren't complete: ${p.why}`}).`;

/** Place a library cell through the session (libraries.place): its symbol, fields and binding, with `why` on the binding. */
async function placeCellTool(ctx: ToolContext, asked: PlaceRequest): Promise<{ ref: string; text: string; proposed: boolean }> {
  const project = await design(ctx);
  const { cell } = await ctx.call("libraries.cell", { library: asked.library, cell: asked.cell });
  const { value, ...others } = asked.parameters, unsaid = nameAsValue(cell, value);
  const r = unsaid ? { ...asked, parameters: others as Record<string, string> } : asked;
  const symbol = symbolFor(cell, r.parameters, r.pins);
  const { file, at, wires, note } = await spotFor(ctx, project, symbol, r);
  const placed = await ctx.call("libraries.place", {
    sheet: file, library: r.library, cell: r.cell, at, rotation: r.rotation, why: r.why,
    // The stub wires (D0359) in the same command: one undo step with the part.
    ...(wires.length ? { wires: wires.map((w) => w.args as { a: Point; b: Point }) } : {}),
    ...(r.package ? { package: r.package } : {}), ...(Object.keys(r.parameters).length ? { parameters: r.parameters } : {}), ...(r.pins !== undefined ? { pins: r.pins } : {}), ...(r.reference ? { reference: r.reference } : {}), ...(r.pads ? { footprint: r.pads } : {}),
  });
  if (r.block && placed.uuid) await ctx.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: placed.uuid, name: BLOCK_FIELD, value: r.block } }] as never, why: `part of sketch block ${r.block}` });
  const p2 = await design(ctx);
  const ref = placed.reference ?? Object.values(p2.sheets).flatMap((d) => d.symbols).find((s) => s.uuid === placed.uuid)?.annotations[0]?.reference ?? "";
  if (!placed.uuid || !ref) return { ref: "", proposed: true, text: `Proposed ${r.library}:${r.cell} at ${fmtPt(at)} (your edits are proposals the person reviews; it's on the sheet once kept).${unsaid ?? ""}` };
  // Off-board (Qixi Q0023, b6): kept off the layout; the board-side mate is its own part with its own BOM line.
  const off = placed.offBoard ? ` Off-board (Exclude from board: not on the layout or the pick-and-place, still on the BOM)${placed.offBoard.plugsInto ? `; it plugs into ${placed.offBoard.plugsInto}` : ""}${placed.offBoard.mate ? `: place the board-side mate ${placed.offBoard.mate.library}:${placed.offBoard.mate.cell} (place_library_part) and wire its pins to ${ref}'s nets` : placed.offBoard.plugsInto ? ": place the board-side connector it mates with" : ""}.` : "";
  return { ref, proposed: false, text: `${ref} (${r.library}:${r.cell}${r.parameters["value"] && cell.kind !== "nport" ? ` ${r.parameters["value"]}` : ""}${placed.fallback ? ", from a fallback library" : ""}) at ${fmtPt(at)}.${unsaid ?? ""}${placed.uuid ? note : ""}${off}${padsText(placed.pads)} Pins: ${pinsText(p2, ref)}` };
}

const choicesText = (m: PartMatch) => Object.entries(m.choices ?? {}).map(([name, c]) => ` · ${choiceText(name, c)}`).join("");

const matchLine = (m: PartMatch, i: number) =>
  `${i + 1}. ${m.library}:${m.cell} (${m.kind}) ${m.description}${m.package ? ` · package ${m.package}${m.footprint ? ` → ${m.footprint}` : ""}` : ""} · ${m.pinCount} pins${m.mpn ? ` · MPN ${m.mpn}` : m.generic ? " · generic" : ""}${m.lcsc ? ` · LCSC ${m.lcsc}` : ""}${m.fallback ? " · fallback library" : ""}${m.allowed ? "" : " · NOT ALLOWED (stack says never)"} · ${m.verification}${choicesText(m)}`;

const Query = {
  kind: PartKind.optional().describe("What the part is: resistor, capacitor, led, opamp, mosfet-n, connector, ic, …"),
  value: z.string().optional().describe('Value, e.g. "330", "100n", "4.7u"'),
  package: z.string().optional().describe('Package, e.g. "0603", "SOT-23"'),
  parameters: z.record(z.string(), z.string()).optional().describe("Other parameters the part must have"),
  pins: z.union([z.number().int().min(1), z.array(z.string()).min(1)]).optional().describe("Pin count, or pin names that must all be there"),
  text: z.string().optional().describe('Words in its name or description, e.g. an MPN "USB2514B"'),
};
type QueryArgs = { kind?: PartKind | undefined; value?: string | undefined; package?: string | undefined; parameters?: Record<string, string> | undefined; pins?: number | string[] | undefined; text?: string | undefined };
const queryOf = (a: QueryArgs): PartQuery => {
  const parameters = { ...(a.parameters ?? {}), ...(a.value ? { value: a.value } : {}), ...(a.package ? { package: a.package } : {}) };
  return { ...(a.kind ? { kind: a.kind } : {}), ...(Object.keys(parameters).length ? { parameters } : {}), ...(a.pins !== undefined ? { pins: a.pins } : {}), ...(a.text ? { text: a.text } : {}) };
};

/** Placement parameters for a match: the query's (without package, which goes separately). */
const paramsFor = (q: PartQuery) => Object.fromEntries(Object.entries(q.parameters ?? {}).filter(([k]) => k !== "package"));

/** A cell in a line: name, kind, symbol, footprint, sourcing, verification. */
const cellLine = (library: string, c: LibraryCell) =>
  `${library}:${c.name} (${c.kind}) ${c.description} · symbol ${c.symbol.libId}, ${c.symbol.pins.length} pins · ${Object.entries(cellPackages(c)).map(([k, v]) => `package ${k} → ${v.footprint}`).join(", ") || "no footprint"}${c.sourcing?.mpn ? ` · ${c.sourcing.manufacturer ? `${c.sourcing.manufacturer} ` : ""}MPN ${c.sourcing.mpn}` : ""}${c.sourcing?.lcsc ? ` · LCSC ${c.sourcing.lcsc}` : ""} · ${c.provenance.verification.level}`;

/** Library authoring (batch 10 item 6, D0231): agents make libraries and add real parts through the session, never by scripts. */
const AUTHOR_TOOLS: ToolDef[] = [
  tool(
    "create_library",
    "Make a new part library in the knowledge base (libraries/<name>/: a README and a folder per cell, Qixi Q0009), e.g. \"parts\" (the knowledge base's own approved parts) or a vendor's name. add_to_stack also puts it in this cell's library stack (prefer, before the generic library), so place_library_part and bind_part find its parts. Then add parts with add_library_cell.",
    {
      name: z.string().describe('Folder name: letters, digits, ".", "_" and "-", e.g. "parts"'),
      title: z.string().optional().describe('What people see, e.g. "Real parts"'),
      description: z.string().optional(),
      add_to_stack: z.boolean().default(true).describe("Also add it to the open cell's library stack (prefer)"),
    },
    async (a, ctx) => {
      const info = await ctx.call("libraries.create", { name: a.name, ...(a.title ? { title: a.title } : {}), ...(a.description ? { description: a.description } : {}) });
      let stackNote = "";
      if (a.add_to_stack && (await ctx.project())) {
        const next = await addToStack(ctx, a.name, `add the new library ${a.name} to the stack`);
        if (next) stackNote = ` Added to this cell's stack: ${stackText(next)}.`;
      }
      return `Made library ${info.name} (${info.location}).${stackNote} Add parts with add_library_cell.`;
    },
  ),

  tool(
    "add_library_cell",
    "Add a part to a knowledge base library (D0231) in one call. With only an `mpn` (and maybe `datasheet`), the symbol and footprint are made in the knowledge base's parts policy order (D0238: from the datasheet first; the symbol's pins and the generated footprint are proposals the person keeps). Otherwise the symbol comes from `symbol` (a KiCad libId found with search_parts, e.g. \"Amplifier_Operational:AD817\"), from `pins` (a box with these pins, drawn like an n-port block), or from `part` (a part on the open cell, e.g. \"R4\": its symbol, footprint, MPN and model). Sourcing comes from `key` (a search_distributors result: manufacturer, MPN, LCSC and distributor numbers, datasheet) and/or the fields given. Give the footprint (a KiCad id, search_footprints). The cell is saved unverified (only a person verifies it); say so. Never write a script against the session to do this.",
    {
      library: z.string().describe("Library name (create_library makes one)"),
      name: z.string().optional().describe("Cell name; default the MPN"),
      kind: PartKind.optional().describe("What it is: opamp, crystal, ic, resistor, …; default guessed from the symbol"),
      key: z.string().optional().describe("A search_distributors result's key"),
      symbol: z.string().optional().describe('KiCad symbol libId, e.g. "Oscillator:SiT8008B-xx"'),
      pins: z.array(Port.extend({ number: z.string().optional().describe('Its pad number, e.g. "A9" (default: its place in the list, 1…n)') })).max(400).optional().describe("Or: the pins of a box symbol, pin 1 first; give each pin's pad number (A9, B12…) when the footprint's pads aren't 1…n"),
      part: z.string().optional().describe('Or: a placed part to save as a cell, e.g. "R4"'),
      footprint: z.string().optional().describe('KiCad footprint id, e.g. "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm"'),
      package: z.string().optional().describe('Package name for that footprint, e.g. "SOIC-8"; default the distributor\'s package'),
      value: z.string().optional().describe("Value on the schematic; default the MPN"),
      description: z.string().optional(),
      datasheet: z.string().optional().describe("Datasheet URL (or a PDF in the cell's folder): read first when the symbol comes from the parts policy"),
      datasheet_pdf: z.string().optional().describe("The datasheet PDF's own address when it expires (JLC / LCSC give signed links good for minutes): downloaded now and kept with the cell (its datasheet view, views/datasheet/, Q0023); `datasheet` stays the part's page (G41)"),
      manufacturer: z.string().optional(),
      mpn: z.string().optional(),
      lcsc: z.string().optional().describe('LCSC / JLC number, e.g. "C25804"'),
      replace: z.boolean().default(false).describe("Replace a cell of the same name"),
      off_board: z.boolean().optional().describe("A bought part that isn't soldered to the board (a solenoid, a panel, a fan, a motor; Qixi Q0023): no footprint on it; placed with Exclude from board, still on the BOM. A footprint given is never thrown away (Zhinü D0515): the mate's own isn't kept twice, else it becomes its own connector cell (a proposal) the mate points at; one that isn't a connector's is refused: ask the person"),
      off_board_footprint: z.enum(["cell", "trash"]).optional().describe("Only when the person chose, after a refusal: an off-board part's footprint that isn't a connector's becomes its own cell, or goes to the Qixi trash. The answer and the revision note say an agent passed it"),
      plugs_into: z.string().optional().describe('For an off-board part: the connector its lead ends in, in words ("JST PH 2-pin header")'),
      mate: z.string().optional().describe('For an off-board part: the board-side mate\'s cell as library:cell ("parts:B2B-PH-K-S"), offered for placing beside it'),
      why: z.string().optional(),
    },
    async (a, ctx) => {
      // No symbol given: made in the parts policy's order from the MPN (D0238, D0243): the datasheet's pins, the generated footprint.
      let policyNote = "";
      if (!a.symbol && !a.pins?.length && !a.part && a.mpn) {
        const pol = await partFromPolicy(ctx, { mpn: a.mpn, ...(a.package ? { package: a.package } : {}), ...(a.datasheet ? { datasheet: a.datasheet } : {}) });
        policyNote = policyText(pol);
        if (pol.symbol.libId) a.symbol = pol.symbol.libId;
        else if (pol.symbol.proposal) a.pins = standInPorts(pol.symbol.proposal) as Port[];
        if (!a.footprint && pol.footprint.libId) a.footprint = pol.footprint.libId;
        if (!a.package && pol.package) a.package = pol.package;
        a.why = [a.why, policyNote].filter(Boolean).join(" ");
      }
      const sourcing = { ...(a.manufacturer ? { manufacturer: a.manufacturer } : {}), ...(a.mpn ? { mpn: a.mpn } : {}), ...(a.lcsc ? { lcsc: a.lcsc } : {}) };
      // G41 (D0409): an expiring PDF link is downloaded now, the copy kept in the workspace, the part's page as its source.
      let datasheetFile: { path: string; sha256: string; url?: string; name?: string } | undefined;
      let keptNote = "";
      if (a.datasheet_pdf) {
        const page = a.datasheet ?? a.datasheet_pdf;
        const read = await ctx.call("datasheet.read", { url: a.datasheet_pdf, makerUrl: page, ...(a.mpn ? { mpn: a.mpn } : {}), ...(a.manufacturer ? { manufacturer: a.manufacturer } : {}) });
        const src = read.datasheet.source;
        if (src.kept && src.sha256) {
          datasheetFile = { path: src.kept, sha256: src.sha256, url: page, name: src.name };
          keptNote = `Datasheet PDF kept at ${src.kept} (from ${page}).`;
        }
        if (!a.datasheet) a.datasheet = page;
      }
      const r = await ctx.call("libraries.addPart", {
        ...(datasheetFile ? { datasheetFile } : {}),
        library: a.library, ...(a.name ? { name: a.name } : {}), ...(a.kind ? { kind: a.kind } : {}), ...(a.key ? { key: a.key } : {}), ...(a.symbol ? { symbol: a.symbol } : {}),
        ...(a.pins?.length ? { pins: a.pins } : {}), ...(a.part ? { part: a.part } : {}), ...(a.footprint ? { footprint: a.footprint } : {}), ...(a.package ? { package: a.package } : {}),
        ...(a.value ? { value: a.value } : {}), ...(a.description ? { description: a.description } : {}), ...(a.datasheet ? { datasheet: a.datasheet } : {}),
        ...(Object.keys(sourcing).length ? { sourcing } : {}), ...(a.replace ? { replace: true } : {}), ...(a.why ? { why: a.why } : {}),
        ...(a.off_board ? { board: "off" as const } : {}),
        ...(a.off_board && a.off_board_footprint ? { offBoardFootprint: a.off_board_footprint } : {}),
        ...(a.off_board && (a.plugs_into || a.mate) ? { plugsInto: { connector: a.plugs_into ?? a.mate!, ...(a.mate && a.mate.includes(":") ? { mate: { library: a.mate.slice(0, a.mate.indexOf(":")), cell: a.mate.slice(a.mate.indexOf(":") + 1) } } : {}) } } : {}),
      });
      return [`Added ${cellLine(a.library, r.cell)}.`, ...(keptNote ? [keptNote] : []), ...(policyNote ? [policyNote] : []), ...r.warnings.map((w) => `Note: ${w}.`), "It's unverified until the person checks it in the Library view."].join("\n");
    },
  ),
];

/** The Fill palette's words (D0508) → a body fill: Default, Bus, Wire, None or "#rrggbb[aa]". */
function withFill(sym: LibSymbol, fill: string | undefined): LibSymbol {
  if (!fill) return sym;
  const f = fill.trim();
  const named: Record<string, string> = { bus: FILL_COLOURS.bus, wire: FILL_COLOURS.wire };
  const colour = named[f.toLowerCase()] ?? (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(f) ? f : undefined);
  const kind = /^none$/i.test(f) ? "none" : /^default$/i.test(f) ? "background" : colour ? "color" : undefined;
  if (!kind) throw new Error(`fill "${fill}": use Default, Bus, Wire, None or a colour like #1f3fbf`);
  let done = false;
  return { ...sym, graphics: sym.graphics.map((g) => (done || g.kind !== "rect" ? g : ((done = true), { ...g, fill: kind, ...(colour ? { fillColor: colour } : {}) }))) };
}

AUTHOR_TOOLS.push(tool(
  "edit_library_symbol",
  "Make or replace a symbol from a pin table (D0233): a library cell's (give `library`), or a cell of the person's own: its symbol view (no `library`; `cell` its id, default the open cell; D0507). As the person's symbol window does with Paste pins…: one pin a line, \"number name type side unit\" (type input/output/io/power/passive…, side left/right/top/bottom, unit A/B… for multi-unit parts like a dual op amp; supply pins of a multi-unit part go in their own unit). Pins are squares on the box's edge (KiCad pins of length 0) unless `sticks` asks for 2.54 mm sticks (D0507). Checked (pins, numbers, units, KiCad's reader) before saving; saved unverified. update_parts also updates the parts using it in the open cell: a library cell's parts bound to it, or an own cell's parts whose Design field names it (pins kept by number; a proposal like your other edits). For a free-form drawing, the person uses the symbol window (Workspace → the cell's Symbol, or Library view → Edit symbol).",
  {
    library: z.string().optional().describe("The library; leave out for a cell's own symbol view"),
    cell: z.string().optional().describe("Library: the cell name (new or existing). Own cell: its id (my/…), default the open cell"),
    pin_table: z.string().describe("The pins, one a line: number name [type] [side] [unit]"),
    sticks: z.boolean().default(false).describe("Give every pin a 2.54 mm stick (KiCad's usual pin); default: squares only (length 0)"),
    fill: z.string().optional().describe('The body\'s fill (D0508): "Default" (the theme\'s part colour), "Bus" or "Wire" (light wire colours: give cables one), "None", or a colour "#rrggbb"'),
    kind: PartKind.optional().describe("For a new library cell: what it is (opamp, ic, …)"),
    description: z.string().optional(),
    check: z.boolean().optional().describe("Only check, don't save"),
    update_parts: z.boolean().default(false),
    why: z.string().optional(),
  },
  async (a, ctx) => {
    const rows = parsePinTable(a.pin_table);
    const boxed = symbolFromPinTable(rows, { name: a.cell ?? "Symbol" });
    // A square, a stick only if asked (D0507): each pin's point moved to where its stick met the box, length 0.
    const plain: LibSymbol = a.sticks ? boxed : { ...boxed, pins: boxed.pins.map((p) => ({ ...p, at: pinRoot(p), length: 0 })) };
    // A name typed as a range or a list (D<0:7>, sda,scl,int_n) is a connector pin (D0508); the body takes `fill`.
    const symbol: LibSymbol = withFill({ ...plain, pins: plain.pins.map((p) => { const m = parseMembers(p.name); return m ? { ...p, members: m } : p; }) }, a.fill);
    if (!a.library) {
      const r = await ctx.call("cell.saveSymbol", { ...(a.cell ? { id: a.cell } : {}), symbol, ...(a.check ? { check: true } : {}), ...(a.why ? { why: a.why } : {}) });
      const bad = r.checks.filter((c) => !c.ok);
      const lines = [
        r.saved ? `Saved the symbol view of ${a.cell ?? "the open cell"}: ${symbol.pins.length} pins in ${symbol.unitCount} unit(s)${a.sticks ? "" : ", squares without sticks"}; unverified until the person checks it.` : bad.some((c) => c.level === "error") ? `Not saved: ${bad.filter((c) => c.level === "error").map((c) => c.message).join("; ")}.` : `Checks pass (${symbol.pins.length} pins); not saved (check only).`,
        ...bad.filter((c) => c.level === "warning").map((c) => `Check: ${c.message}`),
      ];
      // Parts of the open cell that are this cell (batch 33 c6): updated if asked, else named.
      if (r.saved && a.cell) {
        const stale = (await ctx.call("cell.symbol", { id: a.cell }).catch(() => undefined))?.usedIn.filter((u) => u.current === false) ?? [];
        if (stale.length && a.update_parts) {
          const u = await ctx.call("cell.updateParts", { id: a.cell, ...(a.why ? { why: a.why } : {}) });
          lines.push(`Updated ${u.updated.map((x) => `${x.reference}${x.removed.length ? ` (pins gone: ${x.removed.join(", ")})` : ""}`).join(", ")}.`);
        } else if (stale.length) lines.push(`Used in the open cell with an older symbol: ${stale.map((x) => x.reference).join(", ")} (update_parts updates them).`);
      }
      return lines.join("\n");
    }
    if (!a.cell) throw new Error("Give the cell's name in the library");
    const r = await ctx.call("libraries.saveSymbol", { library: a.library, cell: a.cell, symbol, ...(a.kind ? { kind: a.kind } : {}), ...(a.description ? { description: a.description } : {}), ...(a.check ? { check: true } : {}), ...(a.why ? { why: a.why } : {}) });
    const bad = r.checks.filter((c) => !c.ok);
    const lines = [
      r.saved ? `${r.isNew ? "Made" : "Changed"} ${a.library}:${a.cell}: ${symbol.pins.length} pins in ${symbol.unitCount} unit(s); unverified until the person checks it.` : bad.some((c) => c.level === "error") ? `Not saved: ${bad.filter((c) => c.level === "error").map((c) => c.message).join("; ")}.` : `Checks pass (${symbol.pins.length} pins, ${symbol.unitCount} unit(s)); not saved (check only).`,
      ...bad.filter((c) => c.level === "warning").map((c) => `Check: ${c.message}`),
    ];
    if (r.saved && r.parts.length) {
      if (a.update_parts) {
        const u = await ctx.call("libraries.updateParts", { library: a.library, cell: a.cell, ...(a.why ? { why: a.why } : {}) });
        lines.push(`Updated ${u.updated.map((x) => `${x.reference}${x.removed.length ? ` (pins gone: ${x.removed.join(", ")})` : ""}`).join(", ")}.${u.notes?.length ? ` ${u.notes.join(" ")}` : ""}`);
      } else lines.push(`Bound to it in this cell: ${r.parts.map((x) => x.reference).join(", ")} (update_parts updates them).`);
    }
    return lines.join("\n");
  },
));

/** A library into the open cell's stack, before the generic one; the new stack, or undefined when it is in there already, whatever its policy. */
export async function addToStack(ctx: ToolContext, library: string, why: string): Promise<StackEntry[] | undefined> {
  const { stack } = await ctx.call("libraries.stack", {});
  if (stack.some((e) => e.library === library)) return undefined;
  const g = stack.findIndex((e) => e.library === GENERIC_LIBRARY), next: StackEntry[] = [...stack];
  next.splice(g < 0 ? next.length : g, 0, { library, policy: "prefer" });
  await ctx.call("dispatch", { commands: [{ type: "libraries.setStack", args: { stack: next } }] as never, why });
  return next;
}

export const LIBRARY_TOOLS: ToolDef[] = [
  ...AUTHOR_TOOLS,
  tool(
    "find_library_part",
    "Find parts through this cell's library stack (D0206): libraries in priority order (each prefer / fallback / never; Zhinü's generic library is always there), by kind, value, package, pins and words. Only parts of the kind asked for, with those pins. A parameter that takes only certain values (an LED's colour) is listed with them. To place one use place_library_part (which also falls back by itself when nothing matches).",
    { ...Query, limit: z.number().int().min(1).max(50).default(10) },
    async (a, ctx) => {
      const q = queryOf(a);
      const r = await ctx.call("libraries.find", { ...q, limit: a.limit });
      if (!r.matches.length) return `Nothing in the stack (${stackText(r.stack)}) matches ${queryText(q) || "that"}. place_library_part with the same query falls back to a generic part or an n-port block, and records why.`;
      return [`Stack: ${stackText(r.stack)}.`, ...r.matches.map(matchLine)].join("\n");
    },
  ),

  tool(
    "place_library_part",
    `Place a part from the cell's library stack (D0206), never stopping for a missing part. Give what it is (kind, value, package, pins, text such as an MPN) or an exact library + cell. It places the first match the stack allows; if nothing matches it falls back and keeps going: a generic part of that kind (e.g. default package) or, for anything else, an n-port block with the pins you give in \`ports\` (or \`pins\`), and records why on the part. Don't ask the person about missing parts while drawing: finish the schematic, then call list_fallbacks and tell them what to bind to real parts. Returns the designator and pin positions for wiring. Draw so a person can read it (D0512): signal left to right, supplies up, ground down, short wires, labels only for long or crossing runs (schematic_drawing_guide); run check_readability when you finish drawing.`,
    {
      ...Query,
      library: z.string().optional().describe("Exact library (with cell)"),
      cell: z.string().optional().describe("Exact cell name in that library"),
      name: z.string().optional().describe('What it is, for an n-port fallback\'s label, e.g. "USB2514B hub"; default: text, else kind'),
      ports: z.array(Port).max(400).optional().describe("For an n-port fallback: its pins with names, types and sides, pin 1 first"),
      subckt: z.string().optional().describe("For an n-port fallback: a SPICE .subckt whose ports are the pins in order"),
      mpn: z.string().optional().describe("Manufacturer part number: with nothing in the stack, the new part is made in the knowledge base's parts policy order (D0238: datasheet symbol → generated footprint → fitted model)"),
      datasheet: z.string().optional().describe("Its datasheet (URL, or a PDF in the cell's folder as disk:design:<file>), read when there's no reading yet"),
      ...Place,
      why: z.string().optional(),
    },
    async (a, ctx) => {
      const place: PlaceArgs = { at: a.at, rotation: a.rotation, reference: a.reference, sheet: a.sheet, block: a.block, pads: a.pads };
      if (a.library || a.cell) {
        if (!a.library || !a.cell) throw new Error("Give both library and cell, or neither (and a query)");
        const q = queryOf(a);
        const r = await placeCellTool(ctx, { ...place, library: a.library, cell: a.cell, package: a.package, parameters: paramsFor(q), pins: typeof a.pins === "number" ? a.pins : undefined, why: a.why ?? `placed ${a.library}:${a.cell}` });
        return `Placed ${r.text}`;
      }
      const q = queryOf(a);
      if (!Object.keys(q).length && !a.ports) throw new Error("Say what the part is: kind, value, package, pins or text (or library + cell)");
      const found = await ctx.call("libraries.find", { ...q, limit: 5 });
      const stack = found.stack;
      // With an MPN, a generic cell (no MPN) isn't the part asked for: it stays the fallback after the parts policy
      // (D0243). Since g12 (D0510) the generic library has cells of kind "ic" (logic gates), which matched any IC.
      const hit = found.matches.find((m) => m.allowed && !(a.mpn && m.generic));
      if (hit) {
        const r = await placeCellTool(ctx, { ...place, library: hit.library, cell: hit.cell, package: hit.package, parameters: paramsFor(q), pins: typeof a.pins === "number" ? a.pins : undefined, why: a.why ?? `placed ${hit.library}:${hit.cell} for ${queryText(q)} (first match in the stack)` });
        return `Placed ${r.text}`;
      }
      // Nothing matched, but would without the extra parameters? Then they're ones the part doesn't have: say so,
      // naming them, rather than falling back to a generic part without the package (dry run 2's G39, D0407).
      const extra = Object.keys(a.parameters ?? {}).filter((k) => k !== "value" && k !== "package");
      if (extra.length) {
        const plain = Object.fromEntries(Object.entries(q.parameters ?? {}).filter(([k]) => !extra.includes(k)));
        const without = (await ctx.call("libraries.find", { ...q, parameters: plain, limit: 5 })).matches.find((m) => m.allowed);
        if (without) throw new Error(`${without.library}:${without.cell} matches ${queryText({ ...q, parameters: plain })} but has no parameter ${extra.join(", ")}: leave ${extra.length === 1 ? "it" : "them"} out (or put the words in text), or name a part that has ${extra.length === 1 ? "it" : "them"}`);
      }
      // Nothing matched. A new part with an MPN: made in the parts policy's order (D0238, D0243).
      let missed = `nothing in the library stack (${stackText(stack)}) matched ${queryText(q)}`;
      if (a.mpn) {
        const pol = await partFromPolicy(ctx, { mpn: a.mpn, ...(a.package ? { package: a.package } : {}), ...(a.datasheet ? { datasheet: a.datasheet } : {}) });
        const said = policyText(pol);
        if (pol.symbol.libId) {
          const { runTool } = await import("./tools.ts");
          const r = await runTool("place_part", { part: pol.symbol.libId, ...(a.value ? { value: a.value } : {}), ...(a.at ? { at: a.at } : {}), rotation: a.rotation ?? 0, ...(a.reference ? { reference: a.reference } : {}), ...(a.sheet ? { sheet: a.sheet } : {}), ...(a.block ? { block: a.block } : {}), why: `${missed}. ${said}${a.why ? ` For: ${a.why}.` : ""}` }, ctx);
          if (r.isError) throw new Error(r.text.replace(/^Error: /, ""));
          return `${r.text}
${said}${pol.notes.length ? `
${pol.notes.join(" ")}` : ""}`;
        }
        if (pol.symbol.proposal) {
          // A stand-in with the datasheet's pins until the person keeps the proposal (agents can't, D0016).
          const ports = standInPorts(pol.symbol.proposal);
          const why = `Datasheet first (D0238): ${missed}. ${said} Placed an n-port stand-in with the datasheet's ${ports.length} pins; bind it to ${pol.symbol.proposal.libId} once kept.${a.why ? ` For: ${a.why}.` : ""}`;
          const r = await placeCellTool(ctx, { ...place, library: GENERIC_LIBRARY, cell: NPORT_CELL, parameters: { ports: portsText(portsOf(ports as Port[])), value: a.value ?? a.mpn }, why });
          return `Placed ${r.text}
${said}
STAND-IN: the person keeps ${pol.symbol.proposal.name}${pol.footprint.proposal ? ` and ${pol.footprint.proposal.name}` : ""} (Datasheet tables in the PDF tab, or datasheet.symbol.decide / datasheet.footprint.decide), then the stand-in is bound to it.${pol.notes.length ? `
${pol.notes.join(" ")}` : ""}`;
        }
        missed += `; ${said}`;
      }
      // A generic part of that kind, without the parameters that ruled it out?
      if (a.kind && a.kind !== "nport" && !a.ports) {
        const looseQ = { kind: a.kind, ...(typeof a.pins === "number" ? { pins: a.pins } : {}), limit: 5 };
        // The package asked for is kept when a generic part of that kind has it (G39).
        const withPkg = a.package ? (await ctx.call("libraries.find", { ...looseQ, parameters: { package: a.package } })).matches.find((m) => m.allowed) : undefined;
        const loose = withPkg ?? (await ctx.call("libraries.find", looseQ)).matches.find((m) => m.allowed);
        if (loose) {
          const dropped = [!withPkg && a.package && `package ${a.package}`, a.text && `"${a.text}"`, Array.isArray(a.pins) && `pins ${a.pins.join(", ")}`].filter(Boolean).join(", ");
          const params: Record<string, string> = a.value ? { value: a.value } : {};
          const why = `Fallback (D0206): ${missed}; placed ${loose.library}:${loose.cell}${loose.package ? ` (package ${loose.package})` : ""} instead${dropped ? `, without ${dropped}` : ""}. ${a.why ? `For: ${a.why}. ` : ""}Bind it to a real part later.`;
          try {
            const r = await placeCellTool(ctx, { ...place, library: loose.library, cell: loose.cell, package: loose.package, parameters: params, pins: typeof a.pins === "number" ? a.pins : undefined, why });
            return `Placed ${r.text}\nFALLBACK: ${why} Carry on; list_fallbacks lists these at the end.`;
          } catch {
            // The generic part doesn't take those parameters: an n-port block below.
          }
        }
      }
      // An n-port block with the pins it needs (D0212).
      const ports: PortSpec[] = a.ports?.length ? portsOf(a.ports) : Array.isArray(a.pins) ? portsFromNames(a.pins) : portsOf(Array.from({ length: typeof a.pins === "number" ? a.pins : 4 }, (_, i) => ({ name: `P${i + 1}`, side: i < Math.ceil((typeof a.pins === "number" ? a.pins : 4) / 2) ? "left" : "right" })));
      const label = a.name ?? a.text ?? a.kind ?? "block";
      const why = `Fallback (D0206): ${missed}; placed an n-port block "${label}" with ${ports.length} pins so the schematic can go on. ${a.why ? `For: ${a.why}. ` : ""}Bind it to a real part later.`;
      const r = await placeCellTool(ctx, { ...place, library: GENERIC_LIBRARY, cell: NPORT_CELL, parameters: { ports: portsText(ports), value: label, ...(a.subckt ? { subckt: a.subckt } : {}) }, why });
      return `Placed ${r.text}\nFALLBACK: ${why}${a.ports?.length || Array.isArray(a.pins) ? "" : " (Its pins are P1…Pn: give `ports` with names next time.)"} Carry on; list_fallbacks lists these at the end.`;
    },
  ),

  tool(
    "place_nport",
    "Place an n-port block (D0206 rule 5, D0212): a generic box whose pins you choose, per side (all left; 4 left + 4 right; 2 top, 4 left, 5 right; …), with names and electrical types, numbered 1…n in the order given. Optionally a SPICE .subckt whose ports are the pins in order, so it simulates. For a block of a block diagram, an IC no library has yet, or an IC cell being designed. Exports to KiCad as an ordinary symbol.",
    {
      name: z.string().describe('What the block is, e.g. "USB2514B hub", "buck 12→5 V"'),
      ports: z.array(Port).min(1).max(400).optional().describe("Pins, pin 1 first"),
      pins: z.number().int().min(1).max(400).optional().describe("Or just a count: P1…Pn, half left, half right"),
      subckt: z.string().optional(),
      ...Place,
      why: z.string().optional(),
    },
    async (a, ctx) => {
      if (!a.ports?.length && !a.pins) throw new Error("Give ports (names, types, sides) or a pin count");
      const ports = a.ports?.length ? portsText(portsOf(a.ports)) : String(a.pins);
      const r = await placeCellTool(ctx, { at: a.at, rotation: a.rotation, reference: a.reference, sheet: a.sheet, block: a.block, library: GENERIC_LIBRARY, cell: NPORT_CELL, parameters: { ports, value: a.name, ...(a.subckt ? { subckt: a.subckt } : {}) }, why: a.why ?? `n-port block "${a.name}"` });
      return `Placed ${r.text}${a.subckt ? "\nModel: the subcircuit, its ports in pin order (simulate uses it inline)." : ""}`;
    },
  ),

  tool(
    "edit_nport",
    "Change a placed n-port block (D0232): its name, its pins (names, types, sides, order; add or remove) or its SPICE .subckt. The symbol is redrawn in place, one undo step: reference and position stay, wires on pins that stay follow them, a removed pin's wire is left where it was (the result lists it). To rename a pin and keep its wires, give its old name or number in `was`. People do the same from the part's card (Edit block…).",
    {
      ref: z.string().describe("Designator, e.g. U1"),
      name: z.string().optional().describe("New name (its Value)"),
      ports: z.array(Port.extend({ was: z.string().optional().describe("The pin's old name or number, when renaming it") })).min(1).max(400).optional().describe("All its pins, pin 1 first (the new layout)"),
      subckt: z.string().optional().describe('A SPICE .subckt whose ports are the pins in order; "" removes the model'),
      check: z.boolean().optional().describe("Only say what would change"),
      why: z.string().optional(),
    },
    async (a, ctx) => {
      if (!a.name && !a.ports && a.subckt === undefined) throw new Error("Say what to change: name, ports or subckt");
      const project = await design(ctx);
      const sym = Object.values(project.sheets).flatMap((d) => d.symbols.map((s) => ({ s, lib: d.libSymbols[s.libId] }))).find(({ s }) => s.annotations.some((x) => x.reference === a.ref) || s.fields["Reference"] === a.ref);
      if (!sym?.lib) throw new Error(`No part ${a.ref}`);
      const byName = new Map(sym.lib.pins.map((p) => [p.name, p.number]));
      const rows = a.ports ? portsOf(a.ports).map((p, i) => {
        const was = a.ports![i]!.was;
        return { ...p, ...(was ? { was: sym.lib!.pins.some((x) => x.number === was) ? was : byName.get(was) ?? was } : {}) };
      }) : undefined;
      const parameters: Record<string, string> = { ...(a.name ? { value: a.name } : {}), ...(a.subckt !== undefined ? { subckt: a.subckt } : {}) };
      const r = await ctx.call("libraries.reconfigure", { part: a.ref, parameters, ...(rows ? { rows } : {}), ...(a.check ? { check: true } : {}), ...(a.why ? { why: a.why } : {}) });
      const p2 = await design(ctx);
      const moved = Object.entries(r.pinMap).filter(([x, y]) => x !== y).map(([x, y]) => `${x}→${y}`).join(", ");
      return [
        `${r.applied ? "Changed" : "Would change"} ${r.reference}.${moved ? ` Pins renumbered: ${moved}.` : ""}`,
        r.added.length ? `New pins: ${r.added.join(", ")}.` : "",
        r.removed.length ? `Removed pins: ${r.removed.map((x) => `${x.number} ${x.name}${x.wired ? " (its wire is left unconnected)" : ""}`).join(", ")}.` : "",
        ...r.warnings.filter((w) => !/is gone; its wire/.test(w)).map((w) => `Check: ${w}`),
        r.applied ? `Pins: ${pinsText(p2, r.reference)}` : "",
      ].filter(Boolean).join("\n");
    },
  ),

  tool(
    "list_fallbacks",
    "What in this cell is still a placeholder (D0206 rule 6): n-port blocks, generic parts (no real part number) and parts from libraries the stack marks fallback, each with why it was placed that way. Call it when a schematic is done, tell the person, and offer to find real parts for them (search_distributors, datasheet_read, make_symbol); they bind them, you don't verify them.",
    {},
    async (_a, ctx) => {
      const project = await design(ctx);
      const { stack, bindings } = await ctx.call("libraries.stack", {});
      const policy = new Map(stack.map((e) => [e.library, e.policy]));
      const refOf = new Map(Object.values(project.sheets).flatMap((d) => d.symbols.map((s) => [s.uuid, { ref: s.annotations[0]?.reference ?? s.fields["Reference"] ?? "?", value: s.fields["Value"] ?? "", power: d.libSymbols[s.libId]?.power !== "none" && d.libSymbols[s.libId]?.power !== undefined }] as const)));
      const rows: { group: string; line: string }[] = [];
      for (const [uuid, b] of Object.entries(bindings)) {
        const s = refOf.get(uuid);
        if (!s || s.power) continue;
        const group = b.cell === NPORT_CELL && b.library === GENERIC_LIBRARY ? "n-port blocks" : b.library === GENERIC_LIBRARY ? "generic parts" : policy.get(b.library) === "fallback" ? "from fallback libraries" : "";
        if (!group) continue;
        rows.push({ group, line: `  ${s.ref} ${s.value}${b.library === GENERIC_LIBRARY ? "" : ` (${b.library}:${b.cell})`}${b.why ? `: ${b.why}` : ""}` });
      }
      if (!rows.length) return `Nothing placeholder: every bound part is from a preferred library (stack ${stackText(stack)}).`;
      const groups = ["n-port blocks", "generic parts", "from fallback libraries"];
      return [`${rows.length} part(s) to bind to real ones (stack ${stackText(stack)}):`, ...groups.flatMap((g) => {
        const rs = rows.filter((r) => r.group === g);
        return rs.length ? [`${g[0]!.toUpperCase()}${g.slice(1)} (${rs.length}):`, ...rs.map((r) => r.line)] : [];
      }), "Offer to find real parts for these; the person decides and binds them."].join("\n");
    },
  ),
];

