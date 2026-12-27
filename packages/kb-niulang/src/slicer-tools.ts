/** The agent tools of the person's slicer (add-on `slicer`, Qixi Q0094), part of NIULANG_TOOLS (tools.ts). */
import { fileForYouTag } from "@zhinu/core";
import { z } from "zod";
import { PART } from "./strength-tools.ts";
import type { NiulangTool } from "./tools.ts";

export const SLICER_TOOLS: NiulangTool[] = [
  {
    name: "niulang_slice",
    method: "slicer.slice",
    description: "Slice a part with the person's own slicer (Cura, run without its window) and say how long it prints, how much filament, how many layers and what the slicer warns about. Printer, material and quality are names from the slicer's own lists; leave them out to use what is chosen in the slicer now. No item: lists the slicer's printers, materials and qualities. If the person named something that isn't in the lists, or the answer asks which, ask them; never pick for them. To compare ways up, slice once for each `up`. The numbers are the slicer's estimates: say so, and never give a time or weight it didn't. Nothing is sent to a printer. `save`: the G-code as a file, which the chat shows the person with a Download button; only when the person asked for the file. To see the part in the slicer's own window, the person presses Open in Cura in the Slice row under the 3D view.",
    input: {
      item: PART.optional(),
      printer: z.string().optional().describe("A printer's name in the slicer"),
      material: z.string().optional().describe("A material's name in the slicer, such as Generic PETG"),
      quality: z.string().optional().describe("A quality's name in the slicer, such as Fine"),
      up: z.tuple([z.number(), z.number(), z.number()]).optional().describe("Which direction of the part points up on the bed; default the part's own way up for printing (niulang_params), else its +Z"),
      save: z.boolean().optional().describe("Also save the G-code with the part, for the person to download. Only when they asked for the file"),
    },
    run: async ({ save, ...a }, call) => {
      if (a.item === undefined) return (await call("slicer.get", {})).text;
      const r = await call("slicer.slice", a as never);
      if (!save || !r.result) return r.text;
      if (!r.gcode) return `${r.text}\nNo G-code was saved. ${r.noGcode}`;
      const f = await call("slicer.save", { item: a.item as string, gcode: r.gcode });
      return `${r.text}\n${f.text}\n${fileForYouTag(f.file)}`;
    },
  },
];
