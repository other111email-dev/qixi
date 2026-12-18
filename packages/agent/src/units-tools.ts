/**
 * Board and assembly records for agents (D0115): every tracked thing has a
 * serial and its own record; assemblies hold boards in slots (the blocks of
 * their system cell), boards can hold tracked parts. Entries are written
 * through the knowledge base engine with the agent's provenance.
 */
import { UnitEventInput, UnitStatus, UnitType } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

export const UNITS_TOOLS: ToolDef[] = [
  tool(
    "file_photo",
    "File a photo the person sent in the chat in a unit's record (D0144): saved next to its log as a \"photo\" link with who and when, so the next technician sees it. image: the photo's id from the message (e.g. img-3k2f). caption: what it shows, e.g. \"R12 rework, bodge wire to U3.7\". Do it when the person asks, or offer it.",
    { serial: z.string(), image: z.string(), caption: z.string().max(400) },
    async ({ serial, image, caption }, ctx) => (await ctx.call("units.photo", { serial, id: image, caption })).message,
  ),
  tool(
    "units_list",
    "Unit records (boards, assemblies, cables, tracked parts by serial number): status, where each is installed, rework count. Filter: cell folder (item), type, status, units with rework touching a part/pin/net (rework: 'R12'), or text in their notes and log.",
    { item: z.string().optional(), type: UnitType.optional(), status: UnitStatus.optional(), rework: z.string().optional(), text: z.string().optional() },
    async (q, ctx) => {
      const query = Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined));
      const us = await ctx.call("units.list", Object.keys(query).length ? { query } : {});
      if (!us.length) return "No units match.";
      return us.map((u) => `${u.serial}: ${u.title} (${u.type}${u.design ? `, ${u.design}` : ""}${u.revision ? ` rev ${u.revision}` : ""})${u.status ? ` ${u.status}` : ""}${u.installedIn ? `, in ${u.installedIn.parent} ${u.installedIn.slot}` : ""}${u.rework ? `, ${u.rework} rework` : ""}`).join("\n");
    },
  ),
  tool(
    "unit_get",
    "One unit's record: what it is, its status, where it's installed, what's in its slots (recursively), the rework in effect (as built vs as designed), and its full history.",
    { serial: z.string() },
    async ({ serial }, ctx) => (await ctx.call("units.get", { serial })).text,
  ),
  tool(
    "unit_create",
    "Create a record for a physical unit. Give its serial number if it has one (from its label or traveler), else a prefix and the next free number is used. item: its cell folder (default: the open cell). row: which row of the cell's table it was built as (a SKU or variant, see cell_table); required when the cell has a table.",
    { type: UnitType, serial: z.string().optional(), prefix: z.string().optional(), item: z.string().optional(), revision: z.string().optional(), row: z.string().optional(), title: z.string().optional(), notes: z.string().optional() },
    async (a, ctx) => {
      const params = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)) as typeof a;
      const r = await ctx.call("units.create", params);
      return `${r.serial}: ${r.message}`;
    },
  ),
  tool(
    "unit_log",
    "Log what happened to a unit, in its append-only log: rework (action wire/cut/value/add/remove/replace/other, with ref/from/to as parts, pins or nets of its cell, e.g. from 'U3.7' to 'R12.1'; reverts: an earlier rework's id), repair, damage, status, location, reading (target, value, unit, optional instrument), note, link (to a capture or test log). Only log what the person told you or what you measured; say who saw it in the text.",
    { serial: z.string(), event: UnitEventInput },
    async ({ serial, event }, ctx) => (await ctx.call("units.log", { serial, event })).message,
  ),
  tool(
    "unit_install",
    "Put a unit into a slot of another: a board into an assembly (slot = the board part's designator in the assembly's system cell, e.g. A2), or a tracked part into a board (slot = its designator). move: take it out of where it is now first. Checked: the slot must take that cell and be free.",
    { parent: z.string(), slot: z.string(), child: z.string(), move: z.boolean().optional(), text: z.string().optional() },
    async (a, ctx) => (await ctx.call("units.install", { parent: a.parent, slot: a.slot, child: a.child, ...(a.move ? { move: true } : {}), ...(a.text ? { text: a.text } : {}) })).message,
  ),
  tool(
    "unit_remove",
    "Take a unit out of a slot (it keeps its record and history).",
    { parent: z.string(), slot: z.string(), reason: z.string().optional() },
    async (a, ctx) => (await ctx.call("units.remove", { parent: a.parent, slot: a.slot, ...(a.reason ? { reason: a.reason } : {}) })).message,
  ),
  tool(
    "unit_as_built",
    "What one unit really is compared with its cell (D0119): the rework in effect (bodge wires, cuts, value changes, parts added/removed/replaced) placed on the cell, and with `pin` or `trace` answered on the unit's own nets ('on MB-7, U3.7 is connected to …'; a trace that goes through its bodge wires). The user sees the same marks drawn on the schematic and layout when the unit is selected. You can't change rework; propose it in the chat and the person logs it.",
    { serial: z.string(), pin: z.string().optional().describe("A pin like U3.7: where it is connected on this unit"), from: z.string().optional(), to: z.string().optional() },
    async ({ serial, pin, from, to }, ctx) => {
      const r = await ctx.call("units.asBuilt", { serial, nets: true, ...(pin ? { pin } : {}), ...(from && to ? { trace: { from, to } } : {}) });
      const lines = [`${serial} as built (cell ${r.design || "none open"}): ${r.marks.length} rework in effect`];
      if (r.designMismatch) lines.push(`Note: ${r.designMismatch}`);
      for (const m of r.marks) lines.push(`- ${m.label} [${m.id}, ${m.by}, ${m.at.slice(0, 10)}]${m.unplaced.length ? ` (not found in the cell: ${m.unplaced.join(", ")})` : ""}: ${m.text}`);
      for (const c of r.nets?.changes ?? []) lines.push(`nets: ${c.text}`);
      for (const k of r.nets?.skipped ?? []) lines.push(`not applied to nets: ${k.why}`);
      if (r.pin) lines.push(r.pin);
      if (r.trace) {
        const show = (t: typeof r.trace.result) => (t ? t.steps.map((x) => (x.kind === "net" ? `net ${x.name}` : x.kind === "part" ? `${x.ref} ${x.in}→${x.out}` : `${x.ref}.${x.pin}`)).join(" → ") : "no path");
        lines.push(`trace ${from} → ${to} on ${serial}: ${show(r.trace.result)}`, `as designed: ${show(r.trace.asDesigned)}`);
      }
      return lines.join("\n");
    },
  ),
  tool(
    "units_with_rework",
    "Which units have rework touching a part, pin or net (R12, U3.7, VIN): 'which units have this bodge?'.",
    { target: z.string() },
    async ({ target }, ctx) => {
      const r = await ctx.call("units.withRework", { target });
      return r.units.length ? r.units.map((u) => `${u.serial}${u.status ? ` (${u.status})` : ""}:\n${u.events.map((e) => `  ${e.line}`).join("\n")}`).join("\n") : `No unit has rework touching ${target}.`;
    },
  ),
  tool(
    "unit_scan",
    "Resolve a scanned traveler or barcode text to a unit (serial, JSON or key=value text; the knowledge base's serial pattern applies). Unknown serials are reported, not created: tell the person.",
    { raw: z.string() },
    async ({ raw }, ctx) => (await ctx.call("units.scan", { raw })).message,
  ),
];
