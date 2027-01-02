/**
 * A footprint the design carries itself (Zhinü D0556): plain numbers, no file. A library cell whose maker gives a
 * land pattern (maker-footprint.ts) is placed with one; it is kept with the design (`libraries.footprints`, by its
 * id), so it is there without the library it came from, and written to KiCad as the project's own footprint library
 * (`Qixi_Parts.pretty`).
 *
 * Its name ends in a hash of its numbers: the same pads are the same footprint, other pads (a newer version of the
 * part, another cell of that name) have another name, so two never mix up in one design.
 *
 * Portable (D0019). Kept apart from maker-footprint.ts so library-stack.ts (and with it model.ts) can use it
 * without an import cycle.
 */
import { z } from "zod";

/** The footprint library of a design's own parts, in KiCad too. */
export const PART_FOOTPRINT_LIB = "Qixi_Parts";
export const isPartFootprint = (libId: string | undefined): boolean => !!libId?.startsWith(`${PART_FOOTPRINT_LIB}:`);

const At = z.object({ x: z.number(), y: z.number() });
/** A pad, centre and size in mm, seen from above, y down (KiCad's). */
const Pad = z.object({
  number: z.string(), x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive(),
  shape: z.enum(["roundrect", "rect", "oval"]), rratio: z.number().optional(), layers: z.array(z.string()), heatsink: z.boolean().optional(),
  /** A plated hole through its middle, a slot when longer one way (design v32). */
  drill: z.object({ w: z.number().positive(), h: z.number().positive() }).optional(),
});

export const PartFootprint = z.object({
  /** Its name in the library `Qixi_Parts`. */
  name: z.string().regex(/^[\w.+-]+$/),
  description: z.string(),
  tags: z.string(),
  pads: z.array(Pad),
  /** Paste openings of an exposed pad (unnumbered, paste only). */
  paste: z.array(Pad),
  /** Holes without copper, for locating pegs (design v32). */
  holes: z.array(z.object({ x: z.number(), y: z.number(), d: z.number().positive() })).optional(),
  lines: z.array(z.object({ a: At, b: At, layer: z.string(), width: z.number() })),
  polys: z.array(z.object({ pts: z.array(At), layer: z.string(), width: z.number(), fill: z.boolean() })),
  courtyard: z.object({ x0: z.number(), y0: z.number(), x1: z.number(), y1: z.number() }),
  body: z.object({ w: z.number(), h: z.number() }),
  text: z.object({ refY: z.number(), valueY: z.number(), fabSize: z.number() }),
  datasheet: z.string().optional(),
  /** The library cell it came with. `page`: the datasheet's page of the pads. `kicad`: KiCad's footprint for the same package, the other choice. */
  from: z.object({ library: z.string(), cell: z.string(), package: z.string(), revision: z.number().int().positive(), page: z.number().int().positive(), kicad: z.string().optional() }),
});
export type PartFootprint = z.infer<typeof PartFootprint>;

export const partFootprintId = (fp: Pick<PartFootprint, "name">) => `${PART_FOOTPRINT_LIB}:${fp.name}`;
