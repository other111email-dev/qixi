/**
 * The system level for agents (D0114): a robot or any assembly is an ordinary
 * design whose boards, cables and sub-assemblies are blocks (their connector
 * pins are the block's pins). The system netlist joins them all.
 */
import { blockText } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

/**
 * How an agent ports an old, messy paper wiring diagram into a Zhinü system
 * design (D0126). There is no importer on purpose: formats and data quality
 * differ per company, so an agent does it ad hoc (or writes a script for a
 * company that has many).
 */
export const PORTING_GUIDE = `# Porting a wiring diagram / harness drawing into a Zhinü system cell

Most Zhinü cells never need this: a native system cell already has its boards, cables and wiring.
It is for people bringing an old, undocumented paper or PDF wiring diagram in. There is no importer
(every company's format and data quality differ); you do it, and a person verifies it.

1. Read the drawing (PDF/image) page by page: the boards/assemblies, the cables (part numbers, what each
   is: power, data, ribbon, coax, length), and which header connects to which on each cable end.
2. Find each board's cell in the knowledge base (system_cells). Where a board only exists on paper, ask
   whether to create it; do not invent its schematic. Cells made for one task (its boards, cables and the
   system cell) go in ONE project named for the task: create_cell with project "Robot arm" on the first,
   the same project on the rest. Never one project per cell. Use the boards' enriched netlists and their
   connector pins (get_part, get_net) to infer connections the drawing leaves out, and say it was inferred.
3. Build a REAL system cell, not a table: place_board for every board and cable, then link_connectors for
   each connector-to-connector link: ONE line between two connector pins (each placed part shows one square
   per connector, its contacts inside it, D0508), contact 1 to 1, 2 to 2, …; a cable that crosses wires does
   it in its own schematic. Give each cable's symbol a wire colour (edit_library_symbol fill "Bus" or "Wire",
   or the symbol window's Fill) so it stands apart from the boards: nothing enforces it, but it reads best. A cable is a cell with its connectors wired to each other; if there is
   none, create it (a Y cable has 3 connectors; a splice is one net on several pins). A cable cell placed
   with place_board gets a W ref (W1); a board gets an A ref. Link each board connector to the cable end it
   plugs into (A1.J1 → W1.J1, W1.J2 → A3.J1), connectors of the same pin count; a Y cable's split lives
   inside its own schematic. After drawing, look at the sheet (get_block_view or a screenshot) and move
   anything drawn on top of something else: labels, buses, parts.
4. Describe every cable with describe_cable (cable "W1", part number, description such as "power, 2-pin,
   300 mm"): this writes the cable and its one knowledge-base entry per part number. Do not create an entry twice.
5. Record where every link came from in link_connectors' \`source\` ("PDF p.3, inferred from the netlists",
   "PDF p.3, drawn"). Everything you make is unverified; you cannot verify. Where the drawing disagrees with a
   schematic, do not pick one: dispute_interconnect_row with a note saying both.
   Name things the way the table does: a part is its reference designator and its board's name,
   "A3 (Power board) J1.2". W refs are only for cables (wire, cable, harness); two connectors that plug
   straight into each other (a card in a slot, a mezzanine, board-to-board headers) are "Mated" and have no
   designator of their own: the connector pair names them ("A1 (Main) J3 ↔ A2 (Power) P1, mated").
6. Run interconnect_table (overview, one connection's pins, one cable's pin table) and system_netlist
   (problems: net name mismatches, pin-count mismatches). The Netlist window grouped by connector
   (scope The system) is then the person's row-by-row verification checklist against the original drawing; it
   shows verification because the links' \`source\` marks the cell as ported (D0517).
7. If the company has hundreds of such drawings, write them a script around the same tools (the CLI:
   \`zhinu system <kb> <design> interconnect [csv]\` prints the derived table as JSON or CSV).
`;

export const SYSTEM_TOOLS: ToolDef[] = [
  tool("system_porting_guide", "How to port an old paper/PDF wiring diagram or harness drawing into a Zhinü system cell (one line per connector pair, cable part numbers, sources, unverified rows). Read it before doing that job.", {}, async () => PORTING_GUIDE),
  tool(
    "system_cells",
    "Cells in the knowledge base that can be placed as parts in a system (an assembly, a robot): boards, cables (a cable is a small cell with its connectors wired together) and sub-assemblies, with how many connectors each has.",
    {},
    async (_a, ctx) => {
      const items = await ctx.call("system.items", {});
      if (!items.length) return "No cells in the knowledge base.";
      return items.map((i) => `${i.item}: ${i.name}, ${i.connectors} connector(s), ${i.pins} pin(s)${i.system ? ", a system itself" : ""}${i.open ? " (the open cell)" : ""}`).join("\n");
    },
  ),
  tool(
    "place_board",
    "Place a board, cable or sub-assembly on the open cell as a part with one connector pin per connector (a square, J1, whose contacts J1.1 … are its members, D0508). Boards and sub-assemblies get A refs (A1), cables W refs (W1): a cable is a cell whose connectors are wired to each other, so make its schematic first; don't rename refs to fix the letter. A cable's box comes filled in a light bus colour; keep cables in a wire colour (Bus or Wire) so they stand apart from boards (nothing enforces it). Then join connectors with link_connectors (one line per connector pair). The open cell becomes a system: no special sheet type, just a netlist one layer up.",
    { cell: z.string().describe("The cell folder from system_cells, e.g. projects/robot/mainboard/views/schematic"), x: z.number().optional(), y: z.number().optional() },
    async ({ cell: item, x, y }, ctx) => {
      const r = await ctx.call("system.placeBlock", { item, ...(x !== undefined && y !== undefined ? { at: { x, y } } : {}) });
      return `Placed ${item} as ${r.ref}${r.ref.startsWith("W") ? " (a cable: describe it with describe_cable, cable \"" + r.ref + "\")" : ""}.`;
    },
  ),
  tool(
    "update_blocks",
    "Rebuild placed boards and cables (parts) whose connectors changed since they were placed (system_netlist reports them as stale).",
    { item: z.string().optional() },
    async ({ item }, ctx) => {
      const r = await ctx.call("system.updateBlocks", item ? { item } : {});
      return r.updated.length ? `Updated ${r.updated.join(", ")}. Check that the wires still reach the pins.` : "All placed boards and cables are up to date.";
    },
  ),
  tool(
    "system_netlist",
    "The open system's netlist: every net that crosses boards (board nets joined through connectors, cables and the system sheet), and problems: stale parts, missing cells, power nets joined to ground, interface pins wired nowhere.",
    {},
    async (_a, ctx) => (await ctx.call("system.netlist", {})).text,
  ),
  tool(
    "other_end",
    "What's on the other end of a board net or connector pin across the system: e.g. part A1's VBAT is A2 (Motor board)'s VIN, and the connection that carries it (\"A1 (Main) J1 ↔ A2 (Motor board) J5, through W1\" or \", mated\"). With `block` left out and a board open (not a system), it looks one layer up: the system in the knowledge base that places this board (pass `system` if several do).",
    { block: z.string().optional().describe('Part path: "A1", or "A1/A3" for a part inside a sub-assembly; "" for the open cell itself when it is a system. Leave out when a board is open to look up into the system that contains it.'), what: z.string().describe("A board net (VBAT) or connector pin (J1.3)"), system: z.string().optional() },
    async ({ block, what, system }, ctx) => (block === undefined ? (await ctx.call("system.upstream", { what, ...(system ? { system } : {}) })).text : (await ctx.call("system.otherEnd", { path: block, what })).text),
  ),
  tool(
    "interconnect_table",
    "The open system's interconnect table: each board (its ref and name, \"A3 (Power board)\"), its connectors, and what each connects to: through a cable (its W ref, part number, type, source and length) or mated (two connectors plugged straight into each other: a card in a slot, a mezzanine, board-to-board connectors; named by its connector pair), and the pin by pin list of one connection (near pin, near net, cable conductor, far pin, far net, how well the two net names match: exact / similar / different / unnamed) with each row's verification. Derived from the schematics and the system wiring. For porting an old wiring diagram into Zhinü, read system_porting_guide first. Only a person can verify a row; you can dispute one with `dispute_interconnect_row`. The person sees it as the Netlist window grouped by Connector / board, scope The system (D0517; open_tab table \"interconnect\" opens it so); its verification shows there only when the cell is ported (imported, links read from a drawing, or rows already checked).",
    { connection: z.string().optional().describe('A connection key from the table ("A1.J1>A2.J5"); with it, the pin list. Leave out for the overview.'), cable: z.string().optional().describe('A cable ref ("W1" or "A6"): its pin table, one row per conductor and one column group per end (Y cables, splices, conductors not reaching every end)') },
    async ({ connection, cable }, ctx) => {
      const r = await ctx.call("interconnect.get", {});
      const t = r.table;
      if (cable) {
        const ct = t.cableTables.find((x) => x.cable.ref === cable);
        if (!ct) return `No cable ${cable}. Cables: ${t.cableTables.map((x) => x.cable.ref).join(", ") || "none"}`;
        return [`${ct.cable.ref} ${ct.cable.name}: ${[ct.cable.partNumber, ct.cable.description].filter(Boolean).join(" — ") || "no part number or description yet (describe_cable)"}`, `Ends: ${ct.ends.map((e) => `${e.connector} → ${e.mates.join(", ") || "nothing"}`).join(" | ")}`, ...ct.rows.map((row) => `${row.conductor}: ${row.cells.map((c, i) => `${ct.ends[i]!.connector}[${c.pins.join(",") || "–"}${c.mates.length ? ` → ${c.mates.join(",")} pin ${c.matePins.join(",")} ${c.nets.join("/")}` : ""}]`).join("  ")}`)].join("\n");
      }
      if (!t.connections.length) return "No connections between boards: the open cell is not a system, or its boards aren't wired together.";
      const cab = new Map(t.cables.map((c) => [c.ref, c]));
      const via = (v: string[]) => (v.length ? ` through ${v.map((x) => { const c = cab.get(x); return `${x}${c ? ` (${[c.partNumber, c.description, c.type, c.source, c.length].filter(Boolean).join(", ") || c.name})` : ""}`; }).join(" + ")}` : " mated");
      const pair = (c: (typeof t.connections)[number]) => `${blockText(c.near.ref, c.near.board)} ${c.near.connector} ↔ ${blockText(c.far.ref, c.far.board)} ${c.far.connector},`;
      if (connection) {
        const c = t.connections.find((x) => x.key === connection || x.key.startsWith(`${connection}~`));
        if (!c) return `No connection ${connection}. Keys: ${t.connections.map((x) => x.key).join(", ")}`;
        return [`${pair(c)}${via(c.via)}`, ...c.pins.map((p) => `${c.near.connector}.${p.nearPin} [${p.nearNet || "unnamed"}]${p.conductor ? ` — ${p.conductor} —` : " —"} ${c.far.connector}.${p.farPin} [${p.farNet || "unnamed"}]  name: ${p.match}  row ${p.key}: ${r.states[p.key]?.level ?? "unverified"}${r.states[p.key]?.reset ? ` (${r.states[p.key]!.reset})` : ""}`)].join("\n");
      }
      return [`${r.progress.verified} of ${r.progress.total} pins verified, ${r.progress.disputed} disputed.`, ...t.connections.map((c) => `${c.key}: ${pair(c)}${via(c.via)}, ${c.pins.length} pins, ${c.pins.filter((p) => p.match === "different" || p.match === "unnamed").length} with different/unnamed net names`)].join("\n");
    },
  ),
  tool(
    "describe_cable",
    "Set a cable's part number and description (\"power, 2-pin, 300 mm\"), and its length (Cable_Length) and stock lengths, on its part, and write the part number's one knowledge-base entry (parts/cables/<part number>.md; a part number used by several cables has a single entry). Name the cable the way get_part and interconnect_table do: its reference designator (W1), as it is now, after any rename. Cable symbols read best in a wire colour (the Bus or Wire colour) so they stand apart from boards; nothing enforces it.",
    {
      cable: z.string().optional().describe('The cable part\'s reference designator, e.g. "W1" (or its uuid)'),
      uuid: z.string().optional().describe("The cable part's uuid, instead of `cable`"),
      partNumber: z.string().optional(),
      description: z.string().optional(),
      length: z.string().optional().describe('Cable_Length, e.g. "320 mm" (Niulang\'s niulang_route_length proposes it from the cable\'s routes)'),
      stock: z.string().optional().describe('For a bought cable: its stock lengths, e.g. "150, 300, 500 mm" (Cable_Stock_Lengths; the length proposal picks the next one long enough)'),
    },
    async ({ cable, uuid, partNumber, description, length, stock }, ctx) => {
      // Batch 32 g5: it only took a uuid, which no other answer gave, so "No such block" after the A2 → W1 rename. Now the ref as it is now.
      const name = (cable ?? uuid ?? "").trim();
      if (!name) throw new Error("Give the cable's reference designator (cable: \"W1\").");
      const t = (await ctx.call("interconnect.get", {})).table;
      const found = t.cables.find((c) => c.ref === name || c.uuid === name);
      const board = found ? undefined : t.boards.find((b) => b.ref === name || b.uuid === name);
      if (!found && board && !uuid) throw new Error(`${board.ref} (${board.name}) is a board, not a cable: a cable is a cell whose connectors are wired to each other. Cables: ${t.cables.map((c) => c.ref).join(", ") || "none"}.`);
      const id = found?.uuid ?? board?.uuid;
      if (!id) throw new Error(`No cable ${name} on the open cell. Cables: ${t.cables.map((c) => `${c.ref} (${c.name})`).join(", ") || "none"}${t.boards.length ? `; boards: ${t.boards.map((b) => b.ref).join(", ")}` : ""}.`);
      const ref = found?.ref ?? board?.ref ?? name;
      const r = await ctx.call("interconnect.setCable", { uuid: id, ...(partNumber !== undefined ? { partNumber } : {}), ...(description !== undefined ? { description } : {}), ...(length !== undefined ? { length } : {}), ...(stock !== undefined ? { stock } : {}) });
      return r.node ? `${ref} described; knowledge entry ${r.node}${r.note ? ` (${r.note})` : ""}.` : `${ref}'s fields set (no part number yet, so no knowledge entry).`;
    },
  ),
  tool(
    "dispute_interconnect_row",
    "Mark one interconnect pin row disputed with a reason (you cannot verify rows; only a person can). Use the row key from interconnect_table, e.g. A1.J1>A2.J5#3.",
    { row: z.string(), note: z.string().describe("Why you doubt it") },
    async ({ row, note }, ctx) => {
      const r = await ctx.call("interconnect.get", {});
      const pin = r.table.connections.flatMap((c) => c.pins).find((p) => p.key === row);
      if (!pin) throw new Error(`No row ${row}`);
      await ctx.call("dispatch", { commands: { type: "interconnect.check", args: { key: pin.key, hash: pin.hash, level: "disputed", note } } as never });
      return `Disputed ${row}: ${note}`;
    },
  ),
];
