/** How a Qixi that others connect to is doing (Q0082), for its owner's agent: the Server page's facts, read only. */
import type { ServerState } from "@zhinu/core";
import { z } from "zod";
import type { ToolDef } from "./tools.ts";

const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`;

export function serverText(s: ServerState): string {
  const m = s.machine;
  return [
    s.look.length ? `Needs a look:\n${s.look.map((l) => `- ${l.text}`).join("\n")}` : "Nothing needs a look.",
    `People:\n${s.people.map((p) => `- ${p.name} (${p.level === "viewer" ? "view" : p.level === "editor" ? "edit" : "owner"}): ${p.here ? "here now" : p.lastSeen ? `last seen ${p.lastSeen}` : "not signed in yet"}`).join("\n") || "- nobody invited"}`,
    `Running now:\n${s.work.map((w) => `- ${w.who ?? "Qixi"}: ${w.what}${w.kind === "live" ? ", live run" : ""}${w.since ? `, since ${w.since}` : ""}`).join("\n") || "- nothing"}`,
    `This machine: ${m.disk ? `disk ${gb(m.disk.free)} free of ${gb(m.disk.total)}, ` : ""}memory ${gb(m.memory.total - m.memory.free)} of ${gb(m.memory.total)} used${m.kb !== undefined ? `, knowledge base ${gb(m.kb)}` : ""}${m.backup ? `, last good backup ${m.backup.lastGood ?? "none"}` : ""}, version ${m.version}.`,
    "To change something, the person uses Settings, Server.",
  ].join("\n\n");
}

export const SERVER_TOOLS: ToolDef[] = [
  {
    name: "server_status",
    description: "How the Qixi server is doing now, for its owner: what needs a look (a limit reached, a key that doesn't work, an old backup, a full disk), who is here, what runs and whose it is, disk, memory, backups, version. Reads only; only for an owner of this Qixi.",
    input: z.object({}) as unknown as z.ZodObject<z.ZodRawShape>,
    run: async (_a, ctx) => serverText(await ctx.call("server.state", {})),
  },
];
