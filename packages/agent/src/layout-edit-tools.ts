/**
 * Agent tools for Zhinü's own layout editor (D0260, D0261): everything the placement editor's GUI does,
 * in mm and words (AI first, Ben 2026-11-26: "want make sure ui is just as good if not better on ai
 * agent side"). Each goes through the session's `layout.*` methods (D0004); an agent's edits are
 * proposals the person keeps or drops (D0041) unless they let it edit directly.
 */
import { boxGeom, describePlacementDb, type Geom, type Layout, type PlaceOp, ratsnestSummary } from "@zhinu/board";
import type { CellLayoutPart, LayoutProposal } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const nm = (mm: number) => Math.round(mm * 1e6);
const P = (p: { x: number; y: number }) => ({ x: nm(p.x), y: nm(p.y) });
const parts = z.array(z.string()).min(1).describe("Designators / instance names, e.g. [\"R1\", \"C3\"]");

/** The pending proposals as text. */
export function describeLayoutProposals(list: LayoutProposal[]): string {
  const pending = list.flatMap((p) => p.parts.filter((x) => x.status === "pending").map((x) => ({ p, x })));
  const ops = list.filter((p) => p.opsStatus === "pending");
  if (!pending.length && !ops.length) return "No pending proposals.";
  return [
    ...pending.map(({ p, x }) => `[pending, ${p.by.kind === "agent" ? p.by.model : p.by.id}] ${x.name} → (${x.at.x / 1e6}, ${x.at.y / 1e6}) mm, ${x.rotation}°${x.side ? `, ${x.side} side` : ""}${x.rule ? ` [${x.rule}]` : ""}: ${x.why}`),
    ...ops.map((p) => `[pending ${p.id.slice(0, 8)}, ${p.by.kind === "agent" ? p.by.model : p.by.id}] ${p.nets?.length ? `route of ${p.nets.join(", ")}: ` : ""}${p.ops?.length ?? 0} edits${p.stacksOn?.length ? ` (stacks on ${p.stacksOn.map((x) => x.slice(0, 8)).join(", ")} for the same nets)` : ""}: ${p.why}`),
  ].join("\n");
}

/** The cell's own layout, or undefined. */
async function own(ctx: ToolContext): Promise<{ layout: Layout; proposals: LayoutProposal[]; pours?: string; cells?: CellLayoutPart[] } | undefined> {
  try {
    const s = await ctx.call("layout.get", {});
    return s.layout ? { layout: s.layout, proposals: s.proposals, ...(s.pours ? { pours: s.pours } : {}), ...(s.cells ? { cells: s.cells } : {}) } : undefined;
  } catch {
    return undefined;
  }
}

export function describeOwnBoard(l: Layout, proposals: LayoutProposal[], names?: string[], pours?: string): string {
  // The live ratsnest, copper counted (D0324): the same value the layout window's status line shows (e6, D0492).
  return `${describePlacementDb(l, names ? { names } : {})}\n${ratsnestSummary(l).text}\n${pours ? `Pours: ${pours}\n` : ""}Proposals: ${describeLayoutProposals(proposals)}\nCoordinates: mm, y down, from the board's origin; angles counter-clockwise.`;
}

const Action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("move_to"), part: z.string(), x: z.number(), y: z.number(), rotation: z.number().optional() }),
  z.object({ action: z.literal("move"), parts, dx: z.number(), dy: z.number() }).describe("the parts alone: their tracks stay where they are (KiCad's Move)"),
  z.object({ action: z.literal("drag"), parts, dx: z.number(), dy: z.number() }).describe("PCB: move the parts with the tracks on their pads following, bent at 45° (KiCad's Drag); tracks between two dragged parts move whole"),
  z.object({ action: z.literal("rotate"), parts, by: z.number().describe("degrees, counter-clockwise; one part turns about its anchor, several about their centre") }),
  z.object({ action: z.literal("flip"), parts }).describe("PCB: to the other side (KiCad's Flip)"),
  z.object({ action: z.literal("mirror"), parts }).describe("IC: mirror an instance"),
  z.object({ action: z.literal("lock"), parts, locked: z.boolean() }),
  z.object({ action: z.literal("align"), parts, to: z.enum(["left", "right", "top", "bottom", "centre-x", "centre-y"]) }),
  z.object({ action: z.literal("distribute"), parts, axis: z.enum(["x", "y"]) }),
  z.object({
    action: z.literal("move_text"), part: z.string(), text: z.enum(["reference", "value"]).default("reference"),
    x: z.number().optional(), y: z.number().optional(), dx: z.number().optional(), dy: z.number().optional(), rotation: z.number().optional().describe("degrees, absolute"), size: z.number().positive().optional().describe("text height, mm"),
  }).describe("PCB: move, turn or resize one part's reference or value text on its own (it then keeps its place relative to the part; moving the part carries it)"),
  z.object({ action: z.literal("place_texts"), parts, only_misplaced: z.boolean().optional() }).describe("PCB: put the parts' reference above (else below / beside) the part and the value below, readable, clear of pads and other texts"),
]);

export function actionToOp(a: z.infer<typeof Action>): PlaceOp {
  switch (a.action) {
    case "move_to":
      return { op: "move_to", name: a.part, at: P(a), ...(a.rotation !== undefined ? { rotation: a.rotation } : {}) };
    case "move":
      return { op: "move", names: a.parts, by: { x: nm(a.dx), y: nm(a.dy) } };
    case "drag":
      return { op: "drag", names: a.parts, by: { x: nm(a.dx), y: nm(a.dy) } };
    case "rotate":
      return { op: "rotate", names: a.parts, by: a.by };
    case "flip":
      return { op: "flip", names: a.parts };
    case "mirror":
      return { op: "mirror", names: a.parts };
    case "lock":
      return { op: "lock", names: a.parts, locked: a.locked };
    case "align":
      return { op: "align", names: a.parts, to: a.to };
    case "distribute":
      return { op: "distribute", names: a.parts, axis: a.axis };
    case "move_text":
      return {
        op: "move_label", name: a.part, which: a.text,
        ...(a.x !== undefined && a.y !== undefined ? { at: P({ x: a.x, y: a.y }) } : {}),
        ...(a.dx !== undefined || a.dy !== undefined ? { by: P({ x: a.dx ?? 0, y: a.dy ?? 0 }) } : {}),
        ...(a.rotation !== undefined ? { rotation: a.rotation } : {}),
        ...(a.size !== undefined ? { size: nm(a.size) } : {}),
      };
    case "place_texts":
      return { op: "place_labels", names: a.parts, ...(a.only_misplaced ? { only: "misplaced" as const } : {}) };
  }
}

const Pt = z.object({ x: z.number(), y: z.number() });

export const LAYOUT_EDIT_TOOLS: ToolDef[] = [
  tool(
    "layout_start",
    "Give the open cell a layout of its own, edited in Zhinü (the layout database; PCB or IC). from 'board': its attached or KiCad .kicad_pcb as it is; 'schematic': every part with a footprint, laid out beside an outline (size in mm, else the board sketch's, else 100 × 80), nets from the schematic (place by schematic); 'blank': an empty cell in a technology ('jlc-2layer-1.6mm', 'jlc-4layer-1.6mm', 'jlc-6layer-1.6mm' or 'gf180mcu'; change a board's later with set_layout_technology). Ask the person before replacing one (replace: true; layout_undo brings the old one back). To get rid of a layout, use remove_layout, not this.",
    { from: z.enum(["board", "schematic", "blank"]), technology: z.string().optional(), width: z.number().positive().optional(), height: z.number().positive().optional(), replace: z.boolean().optional() },
    async ({ from, technology, width, height, replace }, ctx) => (await ctx.call("layout.start", { from, ...(technology ? { technology } : {}), ...(width && height ? { size: { w: width, h: height } } : {}), ...(replace ? { replace } : {}) })).text,
  ),
  tool(
    "set_layout_technology",
    "Change the cell's own layout's technology: its stackup and fab rules (D0322). By copper layer count (layers: 2, 4 or 6: JLCPCB 1.6 mm, JLC04161H-7628 / JLC06161H-3313) or by id (jlc-2layer-1.6mm, jlc-4layer-1.6mm, jlc-6layer-1.6mm). Going up adds empty inner layers (In1.Cu, In2.Cu …); everything on F.Cu / B.Cu stays. Going down is refused while inner layers have copper (the message says what). The layout rules' layer count and dielectric follow. One undo step; a proposal unless the person lets you edit directly. For planes after: add_pour on In1.Cu with outline \"board\" (a plane).",
    { layers: z.number().int().positive().optional(), technology: z.string().optional(), why: z.string() },
    async ({ layers, technology, why }, ctx) => {
      const r = await ctx.call("layout.setTechnology", { ...(technology ? { technology } : {}), ...(layers !== undefined ? { layers } : {}), why });
      return r.proposal ? `${r.text}\nThe person keeps it in the layout view (Ctrl+Enter); add the planes once it's kept.` : r.text;
    },
  ),
  tool(
    "get_layout_parts",
    "The cell's own layout: technology, outline, every placed part (position mm, rotation, side, locked, size), ratsnest length, and pending proposals. Use before placing, and after, to check.",
    { parts: z.array(z.string()).optional().describe("Only these parts") },
    async ({ parts: names }, ctx) => {
      const o = await own(ctx);
      const cells = o?.cells?.length ? `\nParts that are cells (place_cell_layout): ${o.cells.map((c) => `${c.part} is ${c.cell}, ${c.state === "cannot" ? "its layout can't be placed" : c.state === "not placed" ? "its layout is not placed" : c.state === "current" ? "its layout placed, up to date" : c.state === "old" ? "its layout placed, OUT OF DATE" : "its layout placed, can't be compared"}${c.why ? `: ${c.why}` : ""}`).join("; ")}.` : "";
      return o ? describeOwnBoard(o.layout, o.proposals, names, o.pours) + cells : "The cell has no layout of its own yet (layout_start).";
    },
  ),
  tool(
    "place_parts",
    "Move, rotate, flip (PCB: other side), mirror (IC), lock, align or distribute parts on the cell's own layout, and move or place their reference / value texts (each part's texts travel with it; move_text moves one alone, place_texts puts them readable by their parts): one undo step for the whole list. mm, y down; rotation degrees counter-clockwise. Your edits are proposals (ghosts the person keeps or drops) unless they let you edit directly; say why.",
    { actions: z.array(Action).min(1), why: z.string() },
    async ({ actions, why }, ctx) => (await ctx.call("layout.edit", { ops: actions.map(actionToOp), why })).text,
  ),
  tool(
    "draw_layout_shape",
    "Draw a general shape on a layer of the cell's own layout (PCB and IC alike): box (two corners), polygon (points), path (points + width: a track or a wire), circle (centre + radius), text (at + text + size), or a via (PCB: at, diameter, drill, from/to layers, net). mm. A proposal unless the person allows direct edits.",
    {
      kind: z.enum(["box", "polygon", "path", "circle", "text", "via"]),
      layer: z.string().optional().describe("Layer id, e.g. F.Cu, Metal1 (not for vias)"),
      points: z.array(Pt).optional(),
      width: z.number().optional(),
      radius: z.number().optional(),
      text: z.string().optional(),
      size: z.number().optional(),
      net: z.string().optional(),
      diameter: z.number().optional(),
      drill: z.number().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      why: z.string(),
    },
    async (a, ctx) => {
      const pts = (a.points ?? []).map(P);
      let op: PlaceOp;
      if (a.kind === "via") {
        if (!pts[0]) throw new Error("A via needs points: [its centre]");
        op = { op: "add_via", via: { at: pts[0], net: a.net ?? null, diameter: nm(a.diameter ?? 0.6), drill: nm(a.drill ?? 0.3), from: a.from ?? "F.Cu", to: a.to ?? "B.Cu", tented: [] } };
      } else {
        if (!a.layer) throw new Error("Which layer? (layer: e.g. F.Cu or Metal1)");
        let geom: Geom;
        if (a.kind === "box") {
          if (pts.length < 2) throw new Error("A box needs two corners in points");
          geom = boxGeom(pts[0]!, pts[1]!);
        } else if (a.kind === "polygon") geom = { type: "polygon", points: pts, width: 0, filled: true };
        else if (a.kind === "path") geom = { type: "path", points: pts, width: nm(a.width ?? 0.25), ends: "round" };
        else if (a.kind === "circle") geom = { type: "circle", center: pts[0] ?? { x: 0, y: 0 }, radius: nm(a.radius ?? 1), width: nm(a.width ?? 0), filled: !a.width };
        else geom = { type: "text", at: pts[0] ?? { x: 0, y: 0 }, text: a.text ?? "", size: nm(a.size ?? 1), rotation: 0, mirrored: false };
        op = { op: "add_shape", shape: { layer: a.layer, purpose: a.kind === "path" && a.net ? "track" : "drawing", ...(a.net ? { net: a.net } : {}), geom } };
      }
      return (await ctx.call("layout.edit", { ops: [op], why: a.why })).text;
    },
  ),
  tool(
    "layout_undo",
    "Undo (or redo) the last change to the cell's own layout: one whole step (a drag, a list of place_parts actions, a kept proposal).",
    { redo: z.boolean().optional() },
    async ({ redo }, ctx) => (await ctx.call(redo ? "layout.redo" : "layout.undo", {})).text,
  ),
  tool(
    "update_layout_nets",
    "After a schematic change (a pin tied to GND, a net renamed, a value or footprint changed, a part added or deleted): bring the board up to date, as KiCad's Update PCB from Schematic does. Pads get the schematic's nets; a changed value follows; a changed footprint is swapped in the same place, turn and side (its 3D model now comes from the new footprint: a model chosen for the old one doesn't carry over); a new part is added below the board edge (off the board); a part gone from the schematic is removed (locked parts stay, with a warning; keepRemoved leaves unused parts). Tracks and vias are never changed: the result says which ones are left ending at a removed part; run_drc after and route again. In Manual it is a proposal for the person.",
    { why: z.string().optional(), keepRemoved: z.boolean().optional() },
    async ({ why, keepRemoved }, ctx) => (await ctx.call("layout.syncNets", { ...(why ? { why } : {}), ...(keepRemoved ? { keepRemoved } : {}) })).text,
  ),
  tool(
    "place_by_schematic",
    "Lay the parts that aren't on the board yet (outside its outline) in rows beside it, grouped by schematic sheet: the start of a placement. Or name parts to lay out.",
    { parts: z.array(z.string()).optional() },
    async ({ parts: names }, ctx) => (await ctx.call("layout.placeBySchematic", names ? { names } : {})).text,
  ),
  tool(
    "place_cell_layout",
    "Place the layout of a cell that is a part of this cell's schematic (a system block, or a part whose Design field names a cell) in this cell's layout, as one block: its tracks, vias, pours and parts, as Virtuoso places a layout instance. Its pins' nets become this board's; its inner nets and parts get names of their own (A1/SENSE, A1/R1). That cell's layout may hold cells' layouts itself (A1/B1/R1). It moves, turns and flips to the other side of the board as one with place_parts, by the part's name. update: true brings placed ones up to date with their originals and the schematic, in place (get_layout_parts says which are out of date); one that changed deeper inside is updated in the cell that holds it first, then here. Without parts: every one not placed yet (or out of date). mm. PCB only, the same technology and layer count; a refusal says why. Its edge isn't copied. Refill the pours and run_drc after.",
    { parts: z.array(z.string()).optional().describe("The parts, e.g. A1"), at: Pt.optional().describe("Where its middle goes (one part); default: beside the outline"), rotation: z.number().optional().describe("Degrees counter-clockwise"), update: z.boolean().optional(), why: z.string() },
    async ({ parts: names, at, rotation, update, why }, ctx) =>
      (update ? await ctx.call("layout.updateCells", { ...(names ? { parts: names } : {}), why }) : await ctx.call("layout.placeCells", { ...(names ? { parts: names } : {}), ...(at ? { at } : {}), ...(rotation !== undefined ? { rotation } : {}), why })).text,
  ),
  tool(
    "export_layout_kicad",
    "Write the cell's own layout as a .kicad_pcb (exports/layout/), each library part's own 3D shape beside it, and, with drc, run KiCad's own DRC on it (kicad-cli pcb drc): violations by type and the unconnected count (unrouted connections, expected before routing). format step: the board and its parts' 3D shapes as one STEP assembly instead, for mechanical CAD.",
    { drc: z.boolean().default(true), format: z.enum(["kicad", "step"]).default("kicad") },
    async ({ drc, format }, ctx) => {
      if (format === "step") return (await ctx.call("layout.exportStep", {})).text;
      const r = await ctx.call("layout.exportKicad", { drc });
      return `Wrote ${r.file}.${r.warnings.length ? ` Warnings: ${r.warnings.slice(0, 6).join("; ")}.` : ""}${r.drc ? `\n${r.drc.text}` : ""}`;
    },
  ),
];

/** propose_placement on the cell's own layout: the rule set, or the agent's own positions. */
export async function proposeOnOwnBoard(ctx: ToolContext, a: { parts?: string[]; positions?: { part: string; x: number; y: number; rotation?: number; side?: "top" | "bottom"; why: string }[]; why?: string }): Promise<string | undefined> {
  if (!(await own(ctx))) return undefined;
  if (a.positions?.length) return (await ctx.call("layout.propose", { parts: a.positions.map((p) => ({ name: p.part, at: { x: p.x, y: p.y }, ...(p.rotation !== undefined ? { rotation: p.rotation } : {}), ...(p.side ? { side: p.side } : {}), why: p.why })), why: a.why ?? "the agent's placement" })).text;
  return (await ctx.call("layout.autoplace", { ...(a.parts ? { names: a.parts } : {}), ...(a.why ? { why: a.why } : {}) })).text;
}

export async function decideOnOwnBoard(ctx: ToolContext, a: { refs: "all" | string[]; decision: "accepted" | "rejected"; quote: string; replace?: boolean; stack?: boolean }): Promise<string | undefined> {
  const o = await own(ctx);
  if (!o || !o.proposals.length) return undefined;
  const r = await ctx.call("layout.decide", { names: a.refs, decision: a.decision, quote: a.quote, ...(a.replace ? { replace: true } : {}), ...(a.stack ? { stack: true } : {}) });
  // D0318: a keep that would route a net twice asks; one that shorts is refused. Say it to the person as it is.
  if (r.ask) return `${r.text}\nAsk the person this question, then record their answer with replace: true (or stack: true).`;
  return r.text;
}

export { own as ownBoard };
