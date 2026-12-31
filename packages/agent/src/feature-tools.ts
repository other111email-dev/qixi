/**
 * Modules for agents (D0127): see which add-ons are on, and ask the person to
 * turn one on or off. The request waits for the person's answer on the
 * Features page; an agent never changes it by itself.
 */
import { featuresText } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

export const FEATURE_TOOLS: ToolDef[] = [
  tool(
    "list_features",
    "Zhinü's modules: the core (always on) and the add-ons (system level, units, lab bench, fault library, bring-up and diagnosis, layout help, agent-written models, Altium/OrCAD/PADS import, session map), which are on in this knowledge base, and how much data each has. Tools of add-ons that are off aren't offered; if the person asks for something an add-on does, say which one and offer to ask for it with request_feature.",
    {},
    async (_a, ctx) => featuresText(await ctx.call("features.list", {})),
  ),
  tool(
    "request_feature",
    "Ask the person to turn an add-on on or off (id from list_features). The person allows or refuses it in Settings → Agents ask; this waits for the answer. Turning one on also turns on what it needs; turning one off keeps its data. Say why in `why`.",
    { id: z.string(), on: z.boolean(), why: z.string() },
    async ({ id, on, why }, ctx) => {
      const r = await ctx.call("features.set", { id, on, why });
      return `${r.message}${r.changed.length && on ? " In Qixi's own chat its tools come with the person's next message; a connected program has them now." : ""}`;
    },
  ),
];
