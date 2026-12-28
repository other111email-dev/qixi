/**
 * The agent's one tool for BOM & configs (Qixi Q0115, batch 54): it sets the person's window up (view, variant, how many,
 * columns, what is open, the search) and reads back what the window shows. The window says that the AI did it; Undo puts
 * back what was there. It buys nothing, and changes neither the design nor the buying file. Beside it one that writes: what
 * no view of a cell holds, added to its BOM (bom-lines.ts).
 */
import { ADDED_KINDS, BOM_COLUMNS, type BomLinesChange, BUY_GROUPS, type BomViewRequest, buyList, buyQuestions, childRows, differsInside, findInBom, stillToGet, topRow, type TreeCell, type WholeBom } from "@zhinu/core";
import { z } from "zod";
import type { ToolDef } from "./tools.ts";

const MOST = 80;
const label = (w: WholeBom, id: string) => { const p = w.parts[id]!; return `${p.name}${p.config ? ` (${p.config})` : ""}`; };
const cellWords = (w: WholeBom, c: TreeCell | null) => (!c ? "not in it" : c.unsure ? `can't be worked out: ${c.unsure}` : c.qty === 0 ? `not fitted ${label(w, c.part)}` : `${c.qty} × ${label(w, c.part)}`);

/** The lines of the tree a request shows, in words: what is found, what differs, else the first level. */
export function treeText(w: WholeBom, r: BomViewRequest): string[] {
  const variants = r.variant === "all" || r.onlyDifferences ? w.variants.map((v) => v.name) : [r.variant ?? w.variants[0]!.name];
  const found = findInBom(w, r.find ?? ""), out: string[] = [], memo = new Map<string, boolean>();
  const walk = (cells: (TreeCell | null)[], way: string[]) => {
    for (const row of childRows(w, cells)) {
      if (out.length >= MOST) return;
      const at = row.cells.find((c) => c)!, hit = !!found && row.cells.some((c) => c && found.hit(c.part, c.refs));
      if (found ? hit : r.onlyDifferences ? row.differs : true) out.push(`${[...way, `${label(w, at.part)}${at.refs.length && at.refs.join() !== w.parts[at.part]!.name ? ` [${at.refs.slice(0, 12).join(", ")}]` : ""}`].join(" › ")}: ${row.cells.map((c, i) => `${variants.length > 1 ? `${variants[i]} ` : ""}${cellWords(w, c)}`).join("; ")}`);
      const inside = found ? row.cells.some((c) => c && !c.unsure && found.inside(c.part)) : r.onlyDifferences ? differsInside(w, row.cells, memo) : r.open === "all";
      if (inside) walk(row.cells, [...way, label(w, at.part)]);
    }
  };
  walk(topRow(w, variants).cells, []);
  return out;
}

export const WHOLE_BOM_TOOLS: ToolDef[] = [
  {
    name: "set_up_bom_window",
    description: `Set up the person's BOM & configs window and read what it shows: the whole product through all its assemblies, boards and parts, in every variant. Use it for "what do I buy for one", "make me a shopping list", "how do the variants differ", "where is this part used", "show everything a buyer needs". Only when the person asked for something this window answers; the window says "Set up by the AI" with your note, and Undo puts back what they had. It buys and changes nothing.
view "tree" (What's in it: one variant, or variant "all" side by side; onlyDifferences for just what differs; find for every place a part goes) or "list" (To buy: build says how many of each variant, all added up).
columns: any of ${BOM_COLUMNS.join(", ")}; for a beginner give [] (names and numbers only) and closed ["Programs to load"]; for a buyer give all of them; leave out to keep the person's own. note: one plain sentence saying what the window shows now.
Prices are never known here: say so instead of guessing. A "?" or a line under "To check" is something that can't be worked out: tell the person. For one cell's own BOM as a table of values, get_bom; to change a variant, set_config; to add what isn't drawn (a battery, wires, glue, a phone app), change_bom_lines.`,
    input: z.object({
      cell: z.string().optional().describe("A cell id (default: the open cell)"),
      view: z.enum(["tree", "list"]),
      variant: z.string().optional().describe('tree: a variant\'s name, or "all"'),
      onlyDifferences: z.boolean().optional(),
      build: z.record(z.string(), z.number().int().min(0)).optional().describe('list: how many of each variant, e.g. {"Standard": 3, "Camera": 2}; a cell without variants has one, "As drawn"'),
      columns: z.array(z.enum(BOM_COLUMNS)).optional(),
      open: z.enum(["top", "all"]).optional().describe("tree: only the top level open (default), or everything"),
      find: z.string().optional().describe("A part's name, number, maker or designator"),
      closed: z.array(z.enum(BUY_GROUPS)).optional().describe("list: groups folded away"),
      note: z.string().describe("What the window shows now, in one plain sentence"),
    }) as unknown as z.ZodObject<z.ZodRawShape>,
    run: (async (a: BomViewRequest, ctx) => {
      const at = a.cell ? { cell: a.cell } : {};
      const sent = await ctx.call("view.bom", a), w = await ctx.call("bom.whole", at);
      const out = [sent.delivered ? `BOM & configs of ${w.title} is set up in the person's view.` : "Nobody is viewing Qixi right now, so no window was set up. This is what it would show.", `Variants: ${w.variants.map((v) => `${v.name}${v.basedOn ? ` (based on ${v.basedOn})` : ""}`).join(", ")}.`];
      const { plan } = await ctx.call("bom.plan", at);
      const build = a.view === "list" ? (a.build ?? plan.build) : Object.fromEntries((a.variant && a.variant !== "all" && !a.onlyDifferences ? [a.variant] : w.variants.map((v) => v.name)).map((v) => [v, 1]));
      const list = buyList(w, plan, build), { lines } = list, ask = buyQuestions(w, { ...plan, build }, list);
      if (a.view === "tree") {
        const t = treeText(w, a);
        out.push(...(t.length ? t : [a.find ? `Nothing in it is called "${a.find}".` : a.onlyDifferences ? "The variants don't differ." : "Nothing is in it."]), ...(t.length >= MOST ? [`Only the first ${MOST} lines are here; the window has them all.`] : []));
      } else if (!lines.length) out.push("Nothing to build yet: give build, or ask how many they are making.");
      else {
        const f = findInBom(w, a.find ?? ""), shown = f ? lines.filter((l) => f.hit(l.part)) : lines;
        for (const l of shown.slice(0, MOST)) {
          const p = w.parts[l.part]!, left = stillToGet(l, plan);
          out.push(p.kind === "program" ? `Load ${p.name} onto ${l.need}${p.runsOn ? ` (${p.runsOn})` : ""}` : `${l.unsure.length ? `${l.need || ""}?` : l.need} × ${label(w, l.part)}${p.kind === "board" ? `, ${plan.boards[p.cell!] ?? "assembled (not decided)"}` : p.kind === "make" ? `, to make${p.how ? `: ${p.how}` : ""}` : p.approved[0] ? `, ${p.approved.map((x) => [x.mpn, x.maker].filter(Boolean).join(" ")).join(" or ")}` : ""}${left === l.need || l.unsure.length ? "" : `, ${left} still to get`}${l.check.length ? ` (to check: ${l.check.join(" ")})` : ""}`);
        }
        if (shown.length > MOST) out.push(`and ${shown.length - MOST} more lines in the window.`);
        if (ask.boards.length) out.push(`To decide: do the boards ${ask.boards.join(", ")} come assembled, or does the person solder them? Until then their parts aren't on the list. The window asks this; don't decide it for them.`);
        for (const p of list.power) out.push(`To decide: what powers ${p.feeds.join(", ") || p.title} (cell ${p.cell})? ${p.sources.join(", ")} is only in the simulation. Ask the person; then change_bom_lines on that cell, with powers: true for what they name, or power "none" when nothing need be bought.`);
        if (ask.noMaker.length) out.push(`${ask.noMaker.length} parts name no maker.`);
      }
      const more = (l: string[], n: number) => (l.length > n ? [`and ${l.length - n} more like these in the window.`] : []);
      return [
        ...out, ...(list.missing.length ? [`NOT COMPLETE. These numbers aren't everything; tell the person, and don't give a total as if it were whole:`, ...list.missing.slice(0, 20).map((s) => `- ${s}`), ...more(list.missing, 20)] : []),
        ...list.said.slice(0, 12).map((s) => `To check: ${s}`), ...more(list.said, 12),
      ].join("\n");
    }) as ToolDef["run"],
  },
  {
    name: "change_bom_lines",
    description: `Add to a cell's BOM what no view of it holds, change or remove such a line, or correct whether the cell is bought or made. For a battery, jumper wires, glue, packaging, or a program that isn't loaded onto a board (a phone app, never bought). Part of the design, so only what the person asked for or agreed to, with the numbers they gave: never a guessed part number, version or quantity. A part that can be drawn belongs in the schematic or the assembly instead.
set: lines to add (no id) or to replace whole (with the id: give every field again). Kinds: ${ADDED_KINDS.join(", ")}. powers: true when it is what powers the cell. variants: only when not all have it. remove: ids. got: "buy" or "make" for the cell itself, null to work it out again. power: "none" when nothing need be bought to power it, null to ask again. cell: the one it is in, which may be an assembly inside the product. Called with only cell, it lists the lines there with their ids.`,
    input: z.object({
      cell: z.string().optional().describe("A cell id (default: the open cell)"),
      set: z.array(z.object({
        id: z.string().optional(), name: z.string(), qty: z.number().int().min(1).describe("How many in each of this cell"), kind: z.enum(["buy", "make", "program"]),
        maker: z.string().optional(), mpn: z.string().optional().describe("The maker's part number"), version: z.string().optional(), link: z.string().optional(), note: z.string().optional(),
        variants: z.array(z.string()).optional(), powers: z.literal(true).optional(),
      })).optional(),
      remove: z.array(z.string()).optional(),
      got: z.enum(["buy", "make"]).nullable().optional(),
      power: z.enum(["none"]).nullable().optional(),
      was: z.record(z.string(), z.string()).optional().describe("Only as a former answer gave it, to take a change back"),
    }) as unknown as z.ZodObject<z.ZodRawShape>,
    run: (async ({ cell, ...change }: { cell?: string } & BomLinesChange, ctx) => {
      const at = cell ? { cell } : {};
      const asked = Object.values(change).some((v) => v !== undefined);
      const r = asked ? await ctx.call("bom.setLines", { ...at, change }) : undefined, { cell: id, table } = await ctx.call("cell.table", at);
      const lines = (table?.lines ?? []).map((l) => `- ${l.id}: ${l.qty} × ${l.name} (${l.kind})${[l.maker, l.mpn, l.version, l.link].filter(Boolean).map((x) => `, ${x}`).join("")}${l.variants ? `, only in ${l.variants.join(", ")}` : ""}${l.powers ? ", powers it" : ""}${l.note ? `. ${l.note}` : ""}`);
      return [...(r ? [`Changed the BOM of ${id}. To take it back, call this again with ${JSON.stringify(r.undo)}.`] : []), ...(lines.length ? [`Added by hand in ${id}:`, ...lines] : [`Nothing is added by hand in ${id}.`]), ...(table?.got ? [`It is said to be ${table.got === "buy" ? "bought" : "made"}.`] : []), ...(table?.power ? ["Nothing need be bought to power it."] : [])].join("\n");
    }) as ToolDef["run"],
  },
];
