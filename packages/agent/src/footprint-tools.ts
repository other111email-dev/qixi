/**
 * Agent tools for footprints (D0176–D0178): the same chooser and pad ↔ pin
 * check the person has, over KiCad's installed footprint libraries. A part's
 * symbol narrows the search the way KiCad's chooser does (its footprint
 * filters and pin count). Assigning goes through `symbol.setField`, so it is
 * a proposal when the person has agent edits set to proposals (D0041).
 */
import { boardFromLayout, type Footprint as BoardFootprint } from "@zhinu/board";
import { commonAlternatives, comparePlacedFootprint, comparisonText, type Footprint, type FootprintCheck, footprintPicture, footprintReport, footprintShape, geometryText, libraryGeometry, placedAsFootprint, placedGeometry, shapeSummary } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef, ToolOutput } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string | ToolOutput>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const NO_LIBRARY = "KiCad's footprint libraries aren't installed on this computer (install KiCad 9, or set KICAD9_FOOTPRINT_DIR if they're somewhere else). The generic chip resistors, capacitors and inductors (0402–1206) still get footprints from Zhinü's IPC-7351B generator; datasheet_propose_footprint makes others from a package drawing.";

async function partRow(ctx: ToolContext, ref: string): Promise<FootprintCheck> {
  const row = (await ctx.call("footprint.check", { refs: [ref] })).parts[0];
  if (!row) throw new Error(`${ref} isn't a part that goes on the board (or isn't in the open cell)`);
  return row;
}

/**
 * A part as placed on the cell's layout (D0306): the cell's own layout (layout add-on) first, else its
 * attached or KiCad board. Read the same way the board views read them (boardFromLayout, board.get).
 */
export async function placedFootprint(ctx: ToolContext, ref: string): Promise<{ fp: BoardFootprint; board: "own" | "attached" } | undefined> {
  try {
    const s = await ctx.call("layout.get", {});
    const f = s.layout ? boardFromLayout(s.layout).footprints.find((x) => x.refdes === ref) : undefined;
    if (f) return { fp: f, board: "own" };
  } catch {
    // no own board here (the layout add-on is off, or no cell is open)
  }
  try {
    const b = await ctx.call("layout.file", { fills: false });
    const f = b?.board.footprints.find((x) => x.refdes === ref);
    if (f) return { fp: f, board: "attached" };
  } catch {
    // no board
  }
  return undefined;
}

/** The library id a placed part came from: the board's, else the part's Footprint field. */
async function libIdOf(ctx: ToolContext, ref: string, placed?: BoardFootprint): Promise<string | undefined> {
  if (placed?.libId) return placed.libId;
  try {
    const row = (await ctx.call("footprint.check", { refs: [ref] })).parts[0];
    return row?.footprint || undefined;
  } catch {
    return undefined;
  }
}

async function libraryFootprint(ctx: ToolContext, libId: string): Promise<Footprint | undefined> {
  try {
    return (await ctx.call("footprint.get", { libId })).footprint;
  } catch {
    return undefined;
  }
}

/** The common alternatives that are in this computer's library. */
async function alternativesHere(ctx: ToolContext, libId: string): Promise<string[]> {
  const out: string[] = [];
  for (const id of commonAlternatives(libId)) if (await libraryFootprint(ctx, id)) out.push(id);
  return out;
}

const shapeLine = (fp: Footprint, libId: string) => `Shape: ${shapeSummary(footprintShape(fp, libId))}`;

export const FOOTPRINT_TOOLS: ToolDef[] = [
  tool(
    "search_footprints",
    "Search KiCad's footprint libraries (installed on this computer), e.g. \"0603 resistor\", \"SOT-23-5\", \"USB C receptacle\". With ref, the part's symbol narrows it like KiCad's chooser: its footprint filters and pin count (turn either off if nothing fits). Each hit shows its pad count and a shape summary (pad arrangement, pitch, body size, SMD/THT, and a Note when it's an unusual variant: Pin1Left/Right, staggered pads, right-angle). Prefer the plain, common footprint unless the person asked for the variant; when you pick an unusual one, say so. Then assign_footprint; show_footprint to look at one.",
    {
      query: z.string(),
      ref: z.string().optional().describe("A part, e.g. U1: use its symbol's footprint filters and pin count"),
      use_filters: z.boolean().default(true),
      pin_count: z.boolean().default(true),
      library: z.string().optional().describe("Only this library, e.g. Package_TO_SOT_SMD"),
      limit: z.number().int().min(1).max(100).default(20),
    },
    async ({ query, ref, use_filters, pin_count, library, limit }, ctx) => {
      const row = ref ? await partRow(ctx, ref) : undefined;
      const filters = row && use_filters && row.filters.length ? row.filters : undefined;
      const pinCount = row && pin_count && row.pinCount ? row.pinCount : undefined;
      const r = await ctx.call("footprint.search", { query, limit, shapes: true, ...(filters ? { filters } : {}), ...(pinCount !== undefined ? { pinCount } : {}), ...(library ? { library } : {}) });
      if (!r.available) return NO_LIBRARY;
      const narrowed = [filters ? `footprint filters ${filters.join(" ")}` : "", pinCount !== undefined ? `${pinCount} pads` : "", library ? `library ${library}` : ""].filter(Boolean).join(", ");
      if (!r.hits.length) return `No footprints match "${query}"${narrowed ? ` with ${narrowed}; try use_filters false or pin_count false` : ""}.`;
      return [`${r.total} footprints match "${query}"${narrowed ? ` (${narrowed})` : ""}${r.total > r.hits.length ? `; the best ${r.hits.length}` : ""}:`, ...r.hits.map((h) => `- ${h.libId} · ${h.shape ?? `${h.padCount} pads`}${h.description ? ` · ${h.description.slice(0, 100)}` : ""}`)].join("\n");
    },
  ),

  tool(
    "assign_footprint",
    "Set the footprint of one or more parts (e.g. refs [\"R1\",\"R2\"], footprint \"Resistor_SMD:R_0603_1608Metric\"), every unit of each. The footprint is checked against each symbol first: pins without a pad and pads without a pin are reported (a footprint not in the installed libraries is refused unless force is true). The result gives the footprint's shape (and common alternatives for an unusual variant): tell the person what kind of footprint it is and anything they might not expect (e.g. staggered pads), and offer the common choice next to it.",
    { refs: z.array(z.string()).min(1), footprint: z.string(), force: z.boolean().default(false), why: z.string().optional() },
    async ({ refs, footprint, force, why }, ctx) => {
      const id = footprint.trim();
      if (!/^[^:]+:.+$/.test(id)) throw new Error(`"${id}" isn't a footprint id: use Library:Name, e.g. Resistor_SMD:R_0603_1608Metric`);
      const libs = await ctx.call("footprint.libraries", {});
      if (libs.available && !force) await ctx.call("footprint.get", { libId: id }); // throws when it isn't there
      const cmds: unknown[] = [];
      for (const ref of refs) {
        const anchors = (await ctx.call("query.resolve", { target: ref })).anchors.filter((a) => a.type === "symbol");
        if (!anchors.length) throw new Error(`${ref} isn't a part`);
        for (const a of anchors) if (a.type === "symbol") cmds.push({ type: "symbol.setField", args: { uuid: a.id, name: "Footprint", value: id } });
      }
      await ctx.call("dispatch", { commands: cmds as never, why: why ?? `footprint ${id} for ${refs.join(", ")}` });
      const rows = (await ctx.call("footprint.check", { refs })).parts;
      const issues = rows.flatMap((r) => r.issues.map((x) => `- ${x.severity}: ${r.ref}: ${x.message}`));
      const fp = libs.available ? await libraryFootprint(ctx, id) : undefined;
      const alts = fp ? await alternativesHere(ctx, id) : [];
      const shape = fp ? `\n${shapeLine(fp, id)}${alts.length ? `\nCommon alternatives (in the library): ${alts.join(", ")}. Mention them to the person.` : ""}` : "";
      return `${refs.join(", ")}: footprint ${id}.${libs.available ? "" : ` ${NO_LIBRARY} Pads weren't compared.`}${issues.length ? `\n${issues.join("\n")}` : libs.available ? " Every pin has a pad and every pad a pin." : ""}${shape}`;
    },
  ),

  tool(
    "check_footprints",
    "Check every part's footprint (or just refs): missing footprints, footprints not in the installed libraries, symbol pins without a pad (an error: that pin won't connect on the board), pads without a pin (they stay unconnected), and footprints outside the symbol's footprint filters. With show=true the problems are marked on the schematic.",
    { refs: z.array(z.string()).optional(), show: z.boolean().default(false), why: z.string().optional() },
    async ({ refs, show, why }, ctx) => {
      const r = await ctx.call("footprint.check", refs?.length ? { refs } : {});
      if (show) {
        const group = "footprints";
        const cmds: unknown[] = [{ type: "overlay.clear", args: { group, mine: true } }];
        for (const p of r.parts.filter((x) => x.issues.length).slice(0, 60)) {
          const worst = p.issues.some((x) => x.severity === "error") ? "attention" : "warn";
          cmds.push({ type: "overlay.add", args: { kind: "comment", text: `${p.ref}: ${p.issues.map((x) => x.message).join("; ")}`, color: worst, anchor: { type: "symbol", id: p.uuid }, group } });
        }
        await ctx.call("dispatch", { commands: cmds as never, why: why ?? "footprint check" });
      }
      return footprintReport(r.parts, r.available);
    },
  ),

  tool(
    "get_footprint",
    "A footprint's geometry in mm (D0306): every pad (number, net, position on the board and in the footprint's own frame, size, shape, SMD/THT, rotation, drill, copper layers), the courtyard box, and the drawings per layer (silkscreen, fab, courtyard). ref: a part as placed on the cell's layout (its own board, else the attached/KiCad one); footprint: a library footprint (Library:Name). Read this before saying anything about a footprint's geometry; never say a footprint is fine without having read it, and say what you checked.",
    { ref: z.string().optional().describe("A placed part, e.g. J1"), footprint: z.string().optional().describe("A library footprint, e.g. Resistor_SMD:R_0805_2012Metric"), outlines: z.number().int().min(0).max(100).default(8).describe("Drawings listed per layer") },
    async ({ ref, footprint, outlines }, ctx) => {
      if (!ref && !footprint) throw new Error("Say which: ref (a placed part, e.g. J1) or footprint (Library:Name)");
      if (ref) {
        const placed = await placedFootprint(ctx, ref);
        if (placed) {
          const libId = await libIdOf(ctx, ref, placed.fp);
          return `${geometryText(placedGeometry(placed.fp), { itemsPerLayer: outlines })}\n(From the cell's ${placed.board === "own" ? "own layout" : "attached or KiCad board"}${libId ? `; its library footprint is ${libId}: compare_footprint checks it against the library` : ""}.)`;
        }
        const libId = await libIdOf(ctx, ref);
        if (!libId) return `${ref} isn't on a board and has no footprint assigned.`;
        const fp = await libraryFootprint(ctx, libId);
        if (!fp) return `${ref} isn't on a board; its footprint ${libId} isn't in the installed libraries, so its geometry can't be read.`;
        return `${ref} isn't on a board yet; its footprint ${libId} from the library:\n${geometryText(libraryGeometry(fp, libId), { itemsPerLayer: outlines })}\n${shapeLine(fp, libId)}`;
      }
      const id = footprint!.trim();
      const fp = await libraryFootprint(ctx, id);
      if (!fp) throw new Error(`No footprint ${id} in the installed libraries`);
      return `${geometryText(libraryGeometry(fp, id), { itemsPerLayer: outlines })}\n${shapeLine(fp, id)}`;
    },
  ),

  tool(
    "compare_footprint",
    "Check placed footprints against their library source (D0306): pads (number, position in the footprint, size, angle, shape, SMD/THT, drill, copper layers) and each layer's drawings, and say \"identical to <lib>:<name>\" or list what differs with numbers. Use it to answer \"did something happen to the footprints?\" with evidence. refs: the parts (default: every part on the board).",
    { refs: z.array(z.string()).optional() },
    async ({ refs }, ctx) => {
      let names = refs;
      if (!names?.length) {
        const all = new Set<string>();
        try {
          const s = await ctx.call("layout.get", {});
          if (s.layout) for (const f of boardFromLayout(s.layout).footprints) all.add(f.refdes);
        } catch {
          // no own board
        }
        if (!all.size) for (const f of (await ctx.call("layout.file", { fills: false }).catch(() => null))?.board.footprints ?? []) all.add(f.refdes);
        names = [...all].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      }
      if (!names.length) return "The cell has no layout with parts on it (layout_start makes one).";
      const libs = await ctx.call("footprint.libraries", {});
      if (!libs.available) return `${NO_LIBRARY} Nothing was compared.`;
      const out: string[] = [];
      let same = 0;
      for (const ref of names.slice(0, 60)) {
        const placed = await placedFootprint(ctx, ref);
        if (!placed) {
          out.push(`${ref}: not on the board.`);
          continue;
        }
        const libId = await libIdOf(ctx, ref, placed.fp);
        if (!libId) {
          out.push(`${ref}: no library footprint named, nothing to compare with.`);
          continue;
        }
        const lib = await libraryFootprint(ctx, libId);
        if (!lib) {
          out.push(`${ref}: ${libId} isn't in the installed libraries, so it wasn't compared.`);
          continue;
        }
        const c = comparePlacedFootprint(lib, placed.fp);
        if (c.identical) same++;
        out.push(comparisonText(ref, libId, c));
      }
      const head = names.length > 1 ? `${same} of ${Math.min(names.length, 60)} footprints are identical to their library footprints${names.length > 60 ? ` (the first 60 of ${names.length} compared)` : ""}.\n` : "";
      return head + out.join("\n");
    },
  ),

  tool(
    "show_footprint",
    "Look at a footprint (D0308): a picture of it as the library view draws it (courtyard dashed, fab blue, silkscreen dark, pads red with their numbers, pin 1 ringed orange, drills white), with each pad's net under it for a placed part, plus the shape summary in words. ref: a placed part (drawn in its own frame, as in the library); footprint: a library footprint. Use it when choosing between footprints and when the person asks about one on the board; describe what you see. Models that can't see images get the words only.",
    { ref: z.string().optional(), footprint: z.string().optional(), size: z.number().int().min(160).max(1024).default(480).describe("Longest side in pixels") },
    async ({ ref, footprint, size }, ctx) => {
      if (!ref && !footprint) throw new Error("Say which: ref (a placed part, e.g. J1) or footprint (Library:Name)");
      let fp: Footprint | undefined, title: string, nets: Record<string, string | null> | undefined, libId: string | undefined, where = "";
      if (ref) {
        const placed = await placedFootprint(ctx, ref);
        libId = await libIdOf(ctx, ref, placed?.fp);
        if (placed) {
          fp = placedAsFootprint(placed.fp);
          nets = Object.fromEntries(placed.fp.pads.map((p) => [p.number, p.net]));
          where = ` as placed (${placed.fp.side} side, rotated ${placed.fp.rotation}° on the board; drawn in the footprint's own frame, top view)`;
        } else if (libId) {
          fp = await libraryFootprint(ctx, libId);
          where = " (not on a board yet: its library footprint)";
        }
        if (!fp) throw new Error(`${ref} has no footprint to show${libId ? ` (${libId} isn't in the installed libraries)` : ""}`);
        title = `${ref}: ${libId ?? fp.name}`;
      } else {
        libId = footprint!.trim();
        fp = await libraryFootprint(ctx, libId);
        if (!fp) throw new Error(`No footprint ${libId} in the installed libraries`);
        title = libId;
      }
      const pic = footprintPicture(fp, { title, size, ...(nets ? { nets } : {}) });
      const shape = shapeSummary(footprintShape(fp, libId));
      const padList = fp.pads.filter((p) => p.copper).map((p) => `${p.number || "-"}${nets ? `=${nets[p.number] ?? "(none)"}` : ""} at (${Math.round(p.x * 1000) / 1000}, ${Math.round(p.y * 1000) / 1000})`).join(", ");
      return {
        text: `Picture of ${title}${where}: ${pic.width} × ${pic.height} px, ${Math.round(1 / pic.scale)} px per mm, y down.\nShape: ${shape}\nPads (footprint frame, mm): ${padList}`,
        images: [{ mediaType: pic.mediaType, data: pic.data }],
      };
    },
  ),
];
