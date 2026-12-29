/**
 * The person's own images in the chat (D0144): point at things on a photo,
 * and read an old paper schematic into a checked proposal. Filing a photo in
 * a unit's record is the units add-on's (file_photo, units-tools.ts).
 */
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape),
  run: run as ToolDef["run"],
});

/** One mark on a photo; x, y, r, w, h as fractions of the picture's width and height (0 = left/top, 1 = right/bottom). */
export const PhotoMark = z.object({
  shape: z.enum(["circle", "box", "arrow", "text"]),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  /** circle: radius (fraction of the width) */
  r: z.number().min(0.005).max(0.5).optional(),
  /** box: size */
  w: z.number().min(0.005).max(1).optional(),
  h: z.number().min(0.005).max(1).optional(),
  /** arrow: where it starts (it points at x, y) */
  fromX: z.number().min(0).max(1).optional(),
  fromY: z.number().min(0).max(1).optional(),
  label: z.string().max(60).optional(),
});
export type PhotoMark = z.infer<typeof PhotoMark>;

export const IMAGE_TOOLS: ToolDef[] = [
  tool(
    "mark_photo",
    "Draw on a photo or image the person sent in the chat, to point at something: circle a part, box an area, an arrow to the pad to probe, a short text. image: its id from the message (e.g. img-3k2f). Positions are fractions of the picture (x 0 = left, 1 = right; y 0 = top, 1 = bottom); circle r is a fraction of the width. The marked photo shows in the chat under your answer. Only mark what you can actually see; say in words what each mark is.",
    { image: z.string().max(40), marks: z.array(PhotoMark).min(1).max(12) },
    async ({ image, marks }) => `Marked ${marks.length} thing${marks.length === 1 ? "" : "s"} on ${image}${marks.some((m) => m.label) ? `: ${marks.flatMap((m) => (m.label ? [m.label] : [])).join(", ")}` : ""}. The person sees the photo with your marks in the chat.`,
  ),
  tool(
    "read_schematic_image",
    "Read an old paper, scanned or photographed schematic into the open cell in one go (D0144): Zhinü's own image model (Model settings → Images) reads parts, values and connections, plain code places them, wires them and checks them (symbols, every pin, ERC), marking what's unsure. The result is a proposal: nothing is kept until the person keeps it. image: its id from the message; or path (a PDF, PNG or JPEG on this computer) with page and tile (D0509). Afterwards tell the person what was built and the unsure items, and ask what to keep. To port a drawing exactly as drawn (parts and wires where they are on the page, checked), follow schematic_porting_guide instead: you read the page yourself with look_at_original.",
    {
      image: z.string().max(40).optional(),
      path: z.string().optional().describe("A PDF, PNG or JPEG anywhere on this computer, as the person named it"),
      page: z.number().int().min(1).optional().describe("Page of a PDF (default 1)"),
      tile: z.string().optional().describe('Part of a big page: "2x2:3" (columns x rows : which)'),
    },
    async ({ image, path, page, tile }, ctx) => {
      if (!path) {
        if (!image) throw new Error("Give image (its id from the message) or path");
        return (await ctx.call("image.schematic", { id: image })).text;
      }
      // A page (or a tile) of a file, rendered by the server (D0509), read like a picture sent in the chat.
      const r = await ctx.call("port.original", { path, ...(page ? { page } : {}), ...(tile ? { tile } : {}) });
      if (r.folder) throw new Error(`${path} is a folder: read one of its files (look_at_original lists them)`);
      return (await ctx.call("image.schematic", { image: { mediaType: "image/png", data: r.png!.data } })).text;
    },
  ),
];
