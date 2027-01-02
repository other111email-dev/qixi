/**
 * Deleting, for agents (batch 14 items 10 and 17, D0327, D0330): the same deletes a person has, through the
 * same commands. Schematic objects go through `object.delete` (and are proposals like any agent edit, D0041);
 * files, folders and a cell's layout through `files.delete` / `layout.remove`, where a record (designs,
 * knowledge, units, libraries) waits for the person's Keep / Drop and derived files (exports, the index,
 * caches; simulation runs are records since Q0016) go straight to the trash. Nothing is removed for good at once: everything can be
 * restored, in a private knowledge base on a server for 30 days (Q0590).
 */
import type { DeleteResult, Project } from "@zhinu/core";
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
  if (!p) throw new Error("No cell is open. Use list_cells and open_cell first.");
  return p;
}
const dispatch = (ctx: ToolContext, commands: unknown[], why: string) => ctx.call("dispatch", { commands: commands as never, why });

/** A delete's outcome in words, for the agent to tell its person. */
export function describeDelete(r: DeleteResult): string {
  const report = r.report.text;
  if (r.status === "confirm") return `Not deleted yet: ${r.report.paths.join(", ")}.\n${report}`;
  if (r.status === "trashed") return `Moved to the trash (${r.trash.id}): ${r.trash.paths.join(", ")}. Restore with restore_from_trash.\n${report}`;
  return [
    ...(r.trash ? [`Derived files moved to the trash now (${r.trash.id}): ${r.trash.paths.join(", ")}.`] : []),
    `Proposed deleting ${r.proposal.paths.join(", ")} (${r.proposal.id}): nothing is deleted until your person keeps it (Files › Trash, or the toast). Tell them what links to it:`,
    report,
  ].join("\n");
}

export const DELETE_TOOLS: ToolDef[] = [
  tool(
    "delete_objects",
    "Delete things from the schematic in one undo step (a proposal the person keeps or drops): parts and power symbols by reference (R1, #PWR03), sub-sheet boxes by their name or file (their sheet file stays in the cell), wires, labels and buses by id (from get_part / get_net / cell_items). Wires to a deleted part stay unless you list them.",
    { refs: z.array(z.string()).optional(), ids: z.array(z.string()).optional(), why: z.string().optional() },
    async ({ refs, ids, why }, ctx) => {
      const p = await design(ctx);
      const uuids: string[] = [], said: string[] = [], missing: string[] = [];
      for (const ref of refs ?? []) {
        const box = Object.values(p.sheets).flatMap((s) => s.sheets).find((x) => x.name === ref || x.file === ref || x.file === `${ref}.kicad_sch`);
        if (box) {
          uuids.push(box.uuid);
          said.push(`sheet box ${box.name}`);
          continue;
        }
        const a = (await ctx.call("query.resolve", { target: ref }).catch(() => ({ anchors: [] }))).anchors[0];
        if (a && "id" in a && (a.type === "symbol" || a.type === "wire" || a.type === "label")) {
          uuids.push(a.id);
          said.push(ref);
        } else missing.push(ref);
      }
      for (const id of ids ?? []) {
        const full = Object.values(p.sheets).flatMap((s) => [...s.symbols, ...s.wires, ...s.labels, ...(s.buses ?? []), ...(s.busEntries ?? []), ...s.sheets]).find((o) => o.uuid === id || (o.uuid && id.length >= 8 && o.uuid.startsWith(id)));
        if (full?.uuid) (uuids.push(full.uuid), said.push(id));
        else missing.push(id);
      }
      if (!uuids.length) throw new Error(`Nothing to delete${missing.length ? `: no ${missing.join(", ")}` : ""}`);
      await dispatch(ctx, [...new Set(uuids)].map((uuid) => ({ type: "object.delete", args: { uuid } })), why ?? `deleted ${said.join(", ")}`);
      return `Deleted ${said.join(", ")} (one undo step).${missing.length ? ` Not found: ${missing.join(", ")}.` : ""}`;
    },
  ),
  tool(
    "clear_schematic",
    "Delete everything drawn on one sheet (default: the top sheet): parts, power symbols, wires, labels, buses, sub-sheet boxes, junctions, no-connects, in one undo step (a proposal the person keeps or drops). The sheet itself, the knowledge and the history stay. Ask the person first.",
    { sheet: z.string().optional(), why: z.string().optional() },
    async ({ sheet, why }, ctx) => {
      const p = await design(ctx);
      const file = sheet ?? p.rootFile;
      const doc = p.sheets[file] ?? Object.values(p.sheets).find((s) => s.file === `${file}.kicad_sch`);
      if (!doc) throw new Error(`No sheet ${file}: ${Object.keys(p.sheets).join(", ")}`);
      const objects = [...doc.symbols, ...doc.wires, ...doc.labels, ...(doc.buses ?? []), ...(doc.busEntries ?? []), ...doc.sheets].filter((o) => o.uuid).map((o) => o.uuid!);
      const cmds: unknown[] = objects.map((uuid) => ({ type: "object.delete", args: { uuid } }));
      for (const at of doc.noConnects) cmds.push({ type: "noconnect.toggle", args: { sheet: doc.file, at } });
      for (const at of doc.junctions) cmds.push({ type: "junction.remove", args: { sheet: doc.file, at } });
      if (!cmds.length) return `${doc.file} is empty already.`;
      await dispatch(ctx, cmds, why ?? `cleared ${doc.file}`);
      return `Cleared ${doc.file}: ${doc.symbols.length} parts and symbols, ${doc.wires.length} wires, ${doc.labels.length} labels, ${doc.sheets.length} sheet boxes, ${doc.junctions.length} junctions, ${doc.noConnects.length} no-connects (one undo step).`;
    },
  ),
  tool(
    "remove_schematic",
    "Remove the open cell's whole schematic (D0489): every part, wire, label, bus, sub-sheet box, junction and no-connect on every page, and the extra pages, in one undo step (a proposal in Manual mode). The cell, its layout, its other views, its knowledge and history stay. Use clear_schematic for one sheet. Ask the person first; if they have the schematic open view only, say you're changing a cell they have open view only.",
    { why: z.string().optional() },
    async ({ why }, ctx) => (await ctx.call("schematic.remove", { ...(why ? { why } : {}) })).text,
  ),
  tool(
    "delete_files",
    "Delete files or folders of the knowledge base (paths relative to it; root 'design' for paths in the open cell's folder, e.g. 'exports'). Shows what links to them first. Exports, the index and caches go straight to the trash; designs, knowledge, units, libraries and simulation runs (kept records, Q0016) are a proposal your person keeps or drops. Never removes anything for good, and never a cell's history alone.",
    { paths: z.array(z.string()).min(1), root: z.enum(["kb", "design", "workspace"]).optional().describe('"kb" (default): paths in the knowledge base ("workspace", its old name, works too); "design": in the open cell\'s folder'), why: z.string().optional() },
    async ({ paths, root, why }, ctx) => describeDelete(await ctx.call("files.delete", { paths, ...(root ? { root } : {}), ...(why ? { why } : {}) })),
  ),
  tool(
    "list_trash",
    "What is in the trash (deleted files with who deleted them and why) and the deletes waiting for a person's Keep / Drop.",
    {},
    async (_a, ctx) => {
      const { entries, proposals, erasedAfterDays: days } = await ctx.call("files.trash", {});
      if (!entries.length && !proposals.length) return "The trash is empty and no delete is waiting.";
      return [
        ...proposals.map((p) => `[waiting] ${p.id}: ${p.paths.join(", ")} (proposed by ${p.by}${p.why ? `: ${p.why}` : ""})`),
        ...entries.map((e) => `[trash] ${e.id}: ${e.paths.join(", ")} (deleted by ${e.by} at ${e.at}${e.why ? `: ${e.why}` : ""})`),
        ...(days && entries.length ? [`This knowledge base is private: each is erased for good ${days} days after it was deleted, unless something here still uses it.`] : []),
      ].join("\n");
    },
  ),
  tool(
    "restore_from_trash",
    "Put a trash entry's files back where they were (by its id from list_trash). Refuses if something is there now.",
    { id: z.string() },
    async ({ id }, ctx) => {
      const { entry } = await ctx.call("files.restore", { id });
      return `Restored ${entry.paths.join(", ")}.`;
    },
  ),
];

export const BOARD_DELETE_TOOLS: ToolDef[] = [
  tool(
    "remove_layout",
    "Remove the open cell's layout (its own layout and attached board files) to the trash; the schematic stays. A proposal your person keeps or drops; layout_undo or restore_from_trash brings it back. Use this, not layout_start, when the person wants the layout gone.",
    { why: z.string().optional() },
    async ({ why }, ctx) => {
      const r = await ctx.call("layout.remove", { ...(why ? { why } : {}) });
      return `${r.text}\n${describeDelete(r)}`;
    },
  ),
];
