/**
 * Agent tools for touching up a board (D0551): teardrops and stitching vias, with every setting. People have the same in
 * find-a-command, with the defaults. Plain code (D0009); registered in tools.ts under the "layout" add-on.
 */
import { type StitchParams, type TeardropParams, TOUCHUP_LIMITS } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});
const names = (what: string) => z.array(z.string()).min(1).max(TOUCHUP_LIMITS.list).optional().describe(what);
const part = (what: string) => z.number().positive().max(1).optional().describe(what);
const mm = (what: string) => z.number().positive().optional().describe(what);

/** Places in lists are 1-based in tools, as list_pours shows them. */
const index = (l: number[] | undefined) => l?.map((i) => i - 1);
const said = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export const TOUCHUP_TOOLS: ToolDef[] = [
  tool(
    "teardrops",
    "Teardrops on the open cell's own board, as KiCad makes them (same settings, same defaults): copper that widens a track where it meets a pad or via, and with trackEnds where it meets a wider track. The whole board, or parts, pads, vias, tracks, nets. action add replaces the ones there; remove takes them off. They keep clear of other nets, follow their pad and track through later edits, and go to KiCad as its own teardrops. A proposal for the person unless you may edit directly; the answer says what the design check finds with it.",
    {
      action: z.enum(["add", "remove"]).default("add"),
      parts: names("Pads of these parts (R1, U3)"),
      pads: names("These pads (R1.2)"),
      vias: z.array(z.number().int().min(1)).min(1).max(TOUCHUP_LIMITS.list).optional().describe("These vias, by their place in the board's list, from 1 (\"via 3\" in the design check)"),
      tracks: names("The pads and vias these tracks end on, by track id"),
      nets: names("Only on these nets"),
      padKinds: z.enum(["all", "tht", "smd", "none"]).optional().describe("Which pads (default all)"),
      onVias: z.boolean().optional().describe("On vias (default yes)"),
      trackEnds: z.boolean().optional().describe("Also where a track meets a wider one (default no, as KiCad)"),
      roundOnly: z.boolean().optional().describe("Only round pads and vias (default no)"),
      lengthRatio: part("Length as a part of the pad's smaller side (default 0.5)"),
      widthRatio: part("Width as a part of the pad's smaller side (default 1)"),
      maxLength: z.number().nonnegative().optional().describe("Longest, mm (default 1; 0: no limit)"),
      maxWidth: mm("Widest, mm (default 2); tracks that wide get none"),
      widthFilter: part("None on a track wider than this part of the pad (default 0.9)"),
      curved: z.boolean().optional().describe("Curved sides (default straight)"),
      twoTracks: z.boolean().optional().describe("May run on over a second piece of track when the first is short (default yes)"),
      padsInZones: z.boolean().optional().describe("Also on pads that lie in a pour of their net (default no)"),
      why: z.string().optional(),
    },
    async ({ vias, ...a }, ctx) => (await ctx.call("layout.teardrops", said({ ...a, vias: index(vias) }) as TeardropParams)).text,
  ),
  tool(
    "stitching_vias",
    "Vias that join a net's pours on several layers of the open cell's own board, usually ground. By default (kind's first) all over the pours, or some, or an area; track: a fence, a row on both sides of tracks; edge: a row inside a pour's edge. Only where the net's copper is on two layers or more and every rule holds (clearance, holes, board edge, keep-outs; not under parts unless underParts); the answer says why places were left out. A set has a name and stays together: again makes it anew after the board changed (with new settings if given), remove takes sets off, list shows them. The default pitch (5 mm all over, 2 mm in a row) is a plain round number, not worked out for a frequency or current: give one when the design has a reason for it, and say where it comes from. A proposal for the person unless you may edit directly.",
    {
      action: z.enum(["add", "again", "remove", "list"]).default("add"),
      kind: z.enum(["grid", "track", "edge"]).optional(),
      net: z.string().optional().describe("The vias' net (default: the only net with pours on two layers)"),
      zones: z.array(z.number().int().min(1)).min(1).max(TOUCHUP_LIMITS.list).optional().describe("Only these pours, as list_pours numbers them"),
      tracks: names("kind track: beside these tracks, by id"),
      alongNets: names("kind track: beside all tracks of these nets"),
      area: z.array(z.object({ x: z.number(), y: z.number() })).min(3).max(TOUCHUP_LIMITS.corners).optional().describe("Only inside these corners, mm"),
      pitch: mm("Apart, mm"),
      stagger: z.boolean().optional().describe("Every other row moved by half a pitch"),
      gap: z.number().nonnegative().optional().describe("track: from the track's edge to the vias' copper, mm (default as near as the pour comes); edge: from the pour's edge"),
      diameter: mm("Via diameter, mm (default the net class's via)"),
      drill: mm("Its hole, mm"),
      underParts: z.boolean().optional().describe("Also inside parts' courtyards"),
      set: z.string().optional().describe("again, remove: which set, by name"),
      sets: names("remove: several sets"),
      nets: names("remove: the sets of these nets"),
      why: z.string().optional(),
    },
    async ({ zones, ...a }, ctx) => (await ctx.call("layout.stitch", said({ ...a, zones: index(zones) }) as StitchParams)).text,
  ),
];
