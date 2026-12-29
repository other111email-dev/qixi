/**
 * Agent tools for schematic sketches (D0075): read the person's hand-drawn
 * block diagram, label what plain code couldn't read, and expand it into a
 * schematic as a proposal (D0041), block by block. Registered in tools.ts
 * with one line.
 *
 * Images: tool results are text here, so read_sketch gives the strokes as
 * compact geometry (simplified polylines) that text-only models can read too.
 * When the chat can attach images (D0074), 💬 Show the chat sends a picture
 * of the sketch with the message instead.
 */
import { blockView, computeNetlist, drawnDiagrams, sketchFromDrawing, blockGraph, type BlockShape, guessRole, type LinkShape, type Project, recognizeSketch, sheetInstances, simplify, type Sketch, type SketchShape, SKETCH_ROLES, type Stroke, strokesBox } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

async function design(ctx: ToolContext): Promise<Project> {
  const p = await ctx.project();
  if (!p) throw new Error("No cell is open. Use list_cells and open_cell first (or ask the user to open one in Zhinü).");
  return p;
}

/** The field each placed part gets, naming the sketch block it came from (so the board sketch can map blocks to parts). */
export { BLOCK_FIELD } from "@zhinu/core";
import { BLOCK_FIELD } from "@zhinu/core";

/** The sheet a sketch was drawn on (D0077): its path and file; undefined for sketches from the old sketch panel. */
export function sketchSheet(project: Project, k: Sketch): { path: string; file: string } | undefined {
  if (!k.sheet) return undefined;
  const inst = sheetInstances(project).find((i) => i.path === k.sheet);
  return inst ? { path: inst.path, file: inst.file } : undefined;
}

/**
 * A whiteboard with blocks (D0142) by id, id prefix, name, or the sheet it's drawn on (path or file); the
 * only one with blocks when there's just one. Named whiteboards are found even before they have blocks.
 */
export function findSketch(project: Project, which?: string): Sketch {
  const every = Object.values(project.sketches);
  const withBlocks = every.filter((k) => k.sheet || k.shapes.some((s) => s.kind === "block" || s.kind === "link"));
  const all = which || every.length === 1 ? every : withBlocks;
  if (!which) {
    if (all.length === 1) return all[0]!;
    throw new Error(all.length ? `Several whiteboards with blocks: ${all.map((k) => `"${k.name}" (${k.id})`).join(", ")}. Say which.` : "This cell has no schematic sketch yet. The person draws a block diagram on the schematic with Draw (rectangles with text in them, arrows between); sketch_from_drawing turns it into a sketch.");
  }
  const onSheet = (x: Sketch) => x.sheet === which || sketchSheet(project, x)?.file === which;
  const k = all.find((x) => x.id === which) ?? all.find((x) => x.name.toLowerCase() === which.toLowerCase()) ?? all.find(onSheet) ?? all.find((x) => x.id.startsWith(which));
  if (!k) throw new Error(`No whiteboard "${which}". Whiteboards: ${all.map((x) => `"${x.name}" (${x.id})`).join(", ") || "none"}`);
  return k;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const pt = (p: { x: number; y: number }) => `${r1(p.x)},${r1(p.y)}`;
const blockText = (b: BlockShape) => `${b.id}: "${b.label || "(no label yet)"}"${b.role ? ` role ${b.role}` : ""} at ${pt(b.box)} size ${r1(b.box.w)}×${r1(b.box.h)} (${b.source}, ${b.strokes.length} stroke${b.strokes.length === 1 ? "" : "s"})`;
const linkText = (l: LinkShape, name: (id: string) => string) => `${l.id}: ${name(l.from)} → ${name(l.to)}${l.label ? ` "${l.label}"` : ""} (${l.source})`;

/** A block by id in any schematic sketch, with its sketch. */
export function findBlock(project: Project, id: string): { sketch: Sketch; block: BlockShape } | undefined {
  for (const k of Object.values(project.sketches)) {
    const b = k.shapes.find((s): s is BlockShape => s.kind === "block" && s.id === id);
    if (b) return { sketch: k, block: b };
  }
  return undefined;
}

const GRID = 1.27;
const snap = (v: number) => Math.round(v / GRID) * GRID;

/**
 * Where the next part of a block goes (D0077): inside the box where the block
 * was drawn on its sheet, left to right then down, `n` parts already placed.
 * Parts are about `pitch` mm apart; when the box is full they continue below
 * it rather than on top of each other. Undefined for a sketch not drawn on a
 * sheet (no real coordinates).
 */
export function blockSpot(project: Project, blockId: string, n: number, pitch = 15.24): { file: string; at: { x: number; y: number } } | undefined {
  const hit = findBlock(project, blockId);
  const sheet = hit && sketchSheet(project, hit.sketch);
  if (!hit || !sheet) return undefined;
  const b = hit.block.box;
  const cols = Math.max(1, Math.floor(b.w / pitch));
  const col = n % cols, row = Math.floor(n / cols);
  // Centred in the box across, from the top down.
  const left = b.x + (b.w - (cols - 1) * pitch) / 2;
  return { file: sheet.file, at: { x: snap(left + col * pitch), y: snap(b.y + pitch / 2 + row * pitch) } };
}

/** Parts tagged with each block (designators), from the Block field. */
export function blockParts(project: Project): Map<string, string[]> {
  const tagged = new Map<string, string[]>();
  for (const doc of Object.values(project.sheets))
    for (const s of doc.symbols) {
      const b = s.fields[BLOCK_FIELD];
      if (b) tagged.set(b, [...(tagged.get(b) ?? []), s.annotations[0]?.reference ?? s.fields["Reference"] ?? "?"]);
    }
  return tagged;
}

/** Compact geometry of a sketch, for models (with or without vision). */
export function sketchText(k: Sketch): string {
  const { blocks, links } = blockGraph(k);
  const name = (id: string) => {
    const b = blocks.find((x) => x.id === id);
    return b ? (b.label ? `"${b.label}"` : b.id) : id;
  };
  const owner = new Map<string, string>();
  for (const s of k.shapes) for (const id of s.strokes) owner.set(id, s.id);
  const box = strokesBox(k.strokes);
  const strokeLines = k.strokes.map((s) => {
    const b = strokesBox([s]);
    const poly = simplify(s.points, Math.max(0.3, Math.max(b.w, b.h) * 0.02)).slice(0, 40);
    return `  ${s.id}${owner.has(s.id) ? ` [in ${owner.get(s.id)}]` : ""}: ${poly.map(pt).join(" ")}`;
  });
  return [
    `Sketch "${k.name}" (${k.id}), schematic: ${k.strokes.length} strokes in ${r1(box.w)}×${r1(box.h)} ${k.sheet ? `mm, drawn on sheet ${k.sheet} (sheet coordinates)` : "units"} (x right, y down).`,
    blocks.length ? `Blocks (left to right):\n${blocks.map((b) => `  ${blockText(b)}`).join("\n")}` : "No blocks yet.",
    links.length ? `Links:\n${links.map((l) => `  ${linkText(l, name)}`).join("\n")}` : "No links yet.",
    `Strokes (simplified polylines; label ink is the small strokes inside a block, read them as handwriting):\n${strokeLines.join("\n")}`,
  ].join("\n");
}

const BlockPatch = z.object({ id: z.string(), label: z.string().optional(), role: z.string().optional().describe(`What the block is, e.g. ${SKETCH_ROLES.slice(0, 10).map((r) => r.role).join(", ")}; free text is fine`) });
const LinkPatch = z.object({ id: z.string(), label: z.string().optional().describe('Signal or net name, e.g. "VBUS", "+3V3", "CAN"') });

/** Hints per role for the expansion playbook. */
const ROLE_HINTS: Record<string, string> = {
  "usb-c": "USB-C receptacle (search 'USB_C_Receptacle'); CC1/CC2 each 5.1k to GND for a sink; VBUS out; ESD on D+/D- if data is used.",
  usb: "USB connector; VBUS, D+, D-, GND; ESD on data lines.",
  buck: "Buck regulator IC with its inductor, input and output capacitors, feedback divider set for the output voltage in the label, bootstrap cap if the part needs one.",
  boost: "Boost regulator with inductor, diode (if not synchronous), input/output caps and feedback divider.",
  ldo: "LDO with input and output capacitors per its datasheet.",
  mcu: "Microcontroller: 100 nF per VDD pin plus a bulk cap, reset/boot pins pulled the right way, a programming/debug header (SWD or UART), crystal only if the label or links need one.",
  "can-transceiver": "CAN transceiver (e.g. TCAN1042/MCP2562): TXD/RXD to the MCU, CANH/CANL to a connector, 100 nF decoupling, optional 120 Ω split termination, STBY/S pin tied as the datasheet says.",
  "rs485-transceiver": "RS-485 transceiver: DI/RO/DE/RE to the MCU, A/B to a connector, decoupling, optional termination.",
  sensor: "Sensor IC on I2C or SPI as the link says: decoupling, I2C pull-ups once per bus, address pins tied.",
  memory: "Flash/EEPROM on SPI or I2C: decoupling, /WP and /HOLD pulled up.",
  crystal: "Crystal with two load capacitors sized from its load capacitance.",
  led: "LED with series resistor sized for ~2 mA from its supply.",
  button: "Button to GND with a pull-up (or the MCU's internal one) and optional debounce cap.",
  header: "Pin header (Connector_Generic:Conn_01xNN) carrying the link signals plus GND.",
  esd: "TVS/ESD array on the connector lines it protects.",
  "barrel-jack": "DC barrel jack with reverse-polarity protection (diode or P-FET) and bulk cap.",
  battery: "Battery connector, protection as needed.",
};

const PLAYBOOK = `Playbook (one block per step, in reading order):
1. For each block: search_parts for a real part fitting its role and label, then place it and its support parts (decoupling, feedback, pull-ups) with place_part and \`block\` = the block id: without \`at\` each part goes inside the box where the person drew the block, on that sheet, and is tagged with the block. (A sketch not drawn on a sheet has no real coordinates: place beside the previous block, left to right like the sketch.)
2. Every part of a block carries a "${BLOCK_FIELD}" field with the block id (place_part with \`block\` sets it; for parts placed another way call tag_block), so the board can find the parts of a block.
3. Nets come from links: a link's label is its net name ("VBUS", "+3V3", "CAN_TX"). Use add_power for supply rails (+5V, +3V3, GND) and add_label with the link's name for signals between blocks. A link with no label: name the net after what it carries (e.g. VBUS out of USB-C) and say so.
4. Decoupling per IC: 100 nF at each supply pin (place_array + connect_chain for several), plus bulk capacitance at regulator inputs/outputs.
5. Supplies: make every rail with a regulator (or take it from a connector the person drew); never make a supply rail from a resistor divider, which can't hold up under load (check_cell warns "divider_rail"). If the person didn't say how a rail is made, ask. A rail that comes in from outside (a connector, a bench supply): mark_powered on its net, with the connector as source. Never place PWR_FLAG symbols (D0332).
6. Run check_cell when every block is done, fix what it finds, then tell the person what you built, block by block, numbered like get_proposals, and ask what to keep. Everything you place is a proposal they review.
Pass why = "sketch <name>: <block label>" on each edit, so the proposal reads as the sketch.`;

export const SKETCH_TOOLS: ToolDef[] = [
  tool(
    "get_block_view",
    "The cell as blocks: each sketch block, how far it is (sketch only, proposed, built), its parts (by their Block field), and the links between blocks with the nets that really join them. Parts in no block are listed too. (The person has no Blocks window any more, D0174: they see blocks on the whiteboard.)",
    {},
    async (_a, ctx) => {
      const p = await design(ctx);
      const v = blockView(p, computeNetlist(p));
      if (!v.blocks.length) return "No sketch blocks yet. Draw boxes with text in them on a sheet (or sketch them yourself) and use sketch_from_drawing.";
      const name = (id: string) => v.blocks.find((b) => b.id === id)?.label || id;
      return [
        ...v.blocks.map((b) => `${b.id} "${b.label || "(no label)"}"${b.role ? ` (${b.role})` : ""}: ${b.status}${b.parts.length ? `, parts ${b.parts.join(", ")}` : ""}${b.by?.kind === "agent" ? " [drawn by an agent]" : ""}`),
        ...v.links.map((l) => `${name(l.from)} → ${name(l.to)}${l.label ? ` "${l.label}"` : ""}${l.drawn ? "" : " (not drawn: found in the schematic)"}${l.nets.length ? `, nets ${l.nets.join(", ")}` : l.drawn ? ", not wired yet" : ""}`),
        v.loose.length ? `In no block: ${v.loose.join(", ")}` : "",
      ].filter(Boolean).join("\n");
    },
  ),

  tool(
    "sketch_from_drawing",
    "Turn a block diagram the person drew with Draw (D0084: rectangles or ellipses with text in them, arrows or lines between) into the sheet's schematic sketch, by plain code: each box with words becomes a block labelled with them (role guessed from the label), each arrow between two boxes a link (named by text written beside it). Then read_sketch / label_sketch / expand_sketch work on it. The drawing itself stays. Without a sheet: the only sheet with such a drawing.",
    { sheet: z.string().optional().describe("Sheet path (e.g. /root-uuid/...) or file; default the only sheet with a drawn diagram") },
    async ({ sheet }, ctx) => {
      const p = await design(ctx);
      const sheets = drawnDiagrams(p).map((x) => ({ path: x.path, d: x.diagram }));
      const inst = sheet ? sheetInstances(p).find((i) => i.path === sheet || i.file === sheet) : undefined;
      const pick = sheet ? sheets.find((x) => x.path === (inst?.path ?? sheet)) : sheets.length === 1 ? sheets[0] : undefined;
      if (!pick) {
        if (!sheets.length) throw new Error("No drawn block diagram on any sheet: Draw rectangles with text in them (Shapes → Rectangle, then Text), and arrows between.");
        throw new Error(sheet ? `No drawn block diagram on sheet ${sheet}. Sheets with one: ${sheets.map((x) => x.path).join(", ")}.` : `Drawn diagrams on several sheets: ${sheets.map((x) => x.path).join(", ")}. Say which.`);
      }
      const { path, d } = pick;
      const made = sketchFromDrawing(p, path, `sketch-${Date.now().toString(36)}`)!;
      const { sketch: id, ids } = made;
      await ctx.call("dispatch", { commands: made.commands as never, why: "turned the drawn block diagram into a sketch (plain code)" });
      const label = new Map(d.blocks.map((b) => [b.id, `"${b.label}"`]));
      return [
        `Sketch ${id} on ${path}: ${d.blocks.length} block${d.blocks.length === 1 ? "" : "s"}, ${d.links.length} link${d.links.length === 1 ? "" : "s"}.`,
        ...d.links.map((l) => `  ${label.get(l.from)} → ${label.get(l.to)}${l.label ? ` (${l.label})` : ""}`),
        ...d.blocks.map((b) => `  ${ids.get(b.id)}: ${label.get(b.id)}${guessRole(b.label) ? ` role ${guessRole(b.label)}` : ""}`),
        "Check the roles with label_sketch, then expand_sketch.",
      ].join("\n");
    },
  ),

  tool(
    "read_sketch",
    "Read a hand-drawn schematic sketch (made from a drawing with sketch_from_drawing, or drawn with the old ⬚ Blocks mode): its blocks and links so far, and every stroke as a simplified polyline (label ink is the small strokes inside a block: read them as handwriting). Use it when the person asks about their sketch, then label_sketch what you read. Without a sketch id, the only schematic sketch.",
    { sketch: z.string().optional().describe("Sketch id, id prefix or name") },
    async ({ sketch }, ctx) => {
      const k = findSketch(await design(ctx), sketch);
      const pending = recognizeSketch(k);
      return [
        sketchText(k),
        pending.shapes.length ? `Plain-code recognition would add or update: ${pending.shapes.map((s) => s.id).join(", ")} (recognize_sketch does it).` : "",
        pending.unassigned.length ? `Strokes plain code can't place: ${pending.unassigned.join(", ")}.` : "",
        "(Text only: this tool doesn't return a picture. If you can see images, the person can send one with 💬 Show the chat while drawing.)",
      ].filter(Boolean).join("\n");
    },
  ),

  tool(
    "recognize_sketch",
    "Turn the sketch's ink into blocks and links by plain code (closed strokes → blocks, strokes between blocks → links, scribbles inside a block → its label ink). The schematic view does this as the person draws; use it if read_sketch says strokes are left. Blocks come without labels: read the label ink and use label_sketch.",
    { sketch: z.string().optional() },
    async ({ sketch }, ctx) => {
      const k = findSketch(await design(ctx), sketch);
      const r = recognizeSketch(k);
      if (!r.shapes.length) return `Nothing new to recognise in "${k.name}".${r.unassigned.length ? ` Strokes left: ${r.unassigned.join(", ")}.` : ""}`;
      await ctx.call("dispatch", { commands: [{ type: "sketch.shapes.put", args: { sketch: k.id, shapes: r.shapes } }] as never, why: `recognised the sketch "${k.name}"` });
      return `Recognised ${r.shapes.map((s) => `${s.kind} ${s.id}`).join(", ")}.${r.unassigned.length ? ` Strokes left: ${r.unassigned.join(", ")}.` : ""}`;
    },
  ),

  tool(
    "label_sketch",
    "Give sketch blocks labels and roles, and links signal names, from what you read in the ink or what the person said. Only changes the fields you give; the shapes stay where they are. Recorded as recognised by you (AI), for the person to check on the sheet.",

    { sketch: z.string().optional(), blocks: z.array(BlockPatch).default([]), links: z.array(LinkPatch).default([]), why: z.string().optional() },
    async ({ sketch, blocks, links, why }, ctx) => {
      const k = findSketch(await design(ctx), sketch);
      const put: SketchShape[] = [];
      for (const p of [...blocks, ...links]) {
        const s = k.shapes.find((x) => x.id === p.id);
        if (!s) throw new Error(`No shape ${p.id} in "${k.name}". read_sketch lists them.`);
        if (s.kind === "block") {
          const b = p as z.infer<typeof BlockPatch>;
          const label = b.label ?? s.label;
          const role = b.role ?? s.role ?? guessRole(label);
          put.push({ ...s, label, ...(role ? { role } : {}), source: "recognized" });
        } else if (s.kind === "link") put.push({ ...s, ...((p as z.infer<typeof LinkPatch>).label !== undefined ? { label: (p as z.infer<typeof LinkPatch>).label } : {}), source: "recognized" });
        else throw new Error(`${p.id} is a ${s.kind}, not a block or link`);
      }
      if (!put.length) return "Nothing to change.";
      await ctx.call("dispatch", { commands: [{ type: "sketch.shapes.put", args: { sketch: k.id, shapes: put } }] as never, why: why ?? `labelled the sketch "${k.name}"` });
      return `Updated ${put.map((s) => (s.kind === "block" ? `${s.id} "${s.label}"${s.role ? ` (${s.role})` : ""}` : s.kind === "link" ? `${s.id}${s.label ? ` "${s.label}"` : ""}` : s.id)).join(", ")}.`;
    },
  ),

  tool(
    "expand_sketch",
    `Start turning a schematic sketch into a schematic: returns its block graph (blocks in reading order, links with net names) and what to build for each block. Then build it yourself with search_parts / place_part / connect / add_label / add_power, one block per step; it lands as a proposal the person reviews. Tag each block's parts with tag_block. ${PLAYBOOK}`,
    {
      sketch: z.string().optional(),
      blocks: z.array(z.string()).optional().describe("Only these block ids (default: all)"),
      build: z.enum(["guide", "templates"]).default("guide").describe('"guide" (default): the plan, for you to build block by block; "templates": Zhinü builds each block from its own template by plain code (USB-C, buck, LDO, MCU, CAN transceiver, LED; other roles a header with the links), as your proposal, then you review and refine it'),
    },
    async ({ sketch, blocks: only, build }, ctx) => {
      const project = await design(ctx);
      const k = findSketch(project, sketch);
      if (build === "templates") {
        const r = await ctx.call("sketch.expand", { sketch: k.id, ...(only?.length ? { blocks: only } : {}), pace: 300 });
        return [
          `Built ${r.blocks.length} block${r.blocks.length === 1 ? "" : "s"} of "${k.name}" from templates${r.skipped ? ` (${r.skipped} already had parts)` : ""}, as a proposal${r.proposal ? ` (${r.proposal})` : ""}:`,
          ...r.blocks.map((b, i) => `${i + 1}. ${b.summary}${b.warnings.length ? `\n   ⚠ ${b.warnings.join("\n   ⚠ ")}` : ""}`),
          "Run check_cell, fix what it finds, then tell the person what was built, block by block, and that it's a proposal for them to keep or drop.",
        ].join("\n");
      }
      const g = blockGraph(k);
      if (!g.blocks.length) throw new Error(`"${k.name}" has no blocks yet. recognize_sketch, or ask the person to draw boxes.`);
      const chosen = only?.length ? g.blocks.filter((b) => only.includes(b.id)) : g.blocks;
      if (only?.length && chosen.length !== only.length) throw new Error(`No block ${only.filter((id) => !g.blocks.some((b) => b.id === id)).join(", ")} in "${k.name}"`);
      const name = (id: string) => {
        const b = g.blocks.find((x) => x.id === id);
        return b ? `${b.label || b.id}` : id;
      };
      // Parts already tagged with a block (an earlier expansion): build only what's missing.
      const tagged = blockParts(project);
      const sheet = sketchSheet(project, k);
      const unlabeled = chosen.filter((b) => !b.label && !b.role);
      const steps = chosen.map((b, i) => {
        const role = b.role ?? guessRole(b.label);
        const ins = g.links.filter((l) => l.to === b.id).map((l) => `${l.label ?? "(unnamed)"} from ${name(l.from)}`);
        const outs = g.links.filter((l) => l.from === b.id).map((l) => `${l.label ?? "(unnamed)"} to ${name(l.to)}`);
        const done = tagged.get(b.id);
        return [
          `${i + 1}. Block ${b.id} "${b.label || "(no label)"}"${role ? `, role ${role}` : ""}${done ? ` — already has parts ${done.join(", ")}` : ""}`,
          sheet ? `   drawn on ${sheet.file} at x ${r1(b.box.x)}…${r1(b.box.x + b.box.w)}, y ${r1(b.box.y)}…${r1(b.box.y + b.box.h)} mm: place_part with block "${b.id}" puts its parts there` : "",
          ins.length ? `   in: ${ins.join("; ")}` : "",
          outs.length ? `   out: ${outs.join("; ")}` : "",
          role && ROLE_HINTS[role] ? `   build: ${ROLE_HINTS[role]}` : "   build: decide from the label; ask the person if it's unclear.",
        ].filter(Boolean).join("\n");
      });
      return [
        `Expand sketch "${k.name}" (${k.id}): ${chosen.length} block${chosen.length === 1 ? "" : "s"}, ${g.links.length} link${g.links.length === 1 ? "" : "s"}${sheet ? `, drawn on ${sheet.file}` : ""}.`,
        unlabeled.length ? `Blocks without a label or role: ${unlabeled.map((b) => b.id).join(", ")}. Read their ink (read_sketch) or ask the person before building them.` : "",
        steps.join("\n"),
        PLAYBOOK,
      ].filter(Boolean).join("\n");
    },
  ),

  tool(
    "tag_block",
    `Record which sketch block parts came from: sets each part's "${BLOCK_FIELD}" field to the block id (part of your proposal). Call it after placing a block's parts during expand_sketch.`,
    { block: z.string().describe("Block id from expand_sketch"), parts: z.array(z.string()).min(1).describe("Designators, e.g. U1, C1, C2"), sketch: z.string().optional() },
    async ({ block, parts, sketch }, ctx) => {
      const project = await design(ctx);
      const k = findSketch(project, sketch);
      const b = k.shapes.find((s) => s.id === block && s.kind === "block") as BlockShape | undefined;
      if (!b) throw new Error(`No block ${block} in "${k.name}"`);
      const cmds: unknown[] = [];
      for (const ref of parts) {
        const a = (await ctx.call("query.resolve", { target: ref })).anchors[0]!;
        if (a.type !== "symbol") throw new Error(`${ref} isn't a part`);
        cmds.push({ type: "symbol.setField", args: { uuid: a.id, name: BLOCK_FIELD, value: b.id } });
      }
      await ctx.call("dispatch", { commands: cmds as never, why: `sketch ${k.name}: parts of block "${b.label || b.id}"` });
      return `${parts.join(", ")} tagged ${BLOCK_FIELD} = ${b.id} ("${b.label || b.id}").`;
    },
  ),
];
