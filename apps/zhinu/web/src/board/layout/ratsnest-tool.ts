/**
 * The ratsnest on demand (batch 29 f1, D0496; Ben, 2026-12-08: off by default, "hotkey only" rather than a chip in the
 * row): Shift+N (N is Next proposed part here and Next finding in the Checks card), find a command ("ratsnest",
 * "connection lines", "unrouted"), and the Ratsnest row in the Layers panel all turn the whole board's lines on and off
 * in this window. It only looks, so view only and board files keep it.
 */
import { registerLayoutTool, type ToolContext } from "./tools.ts";

export function toggleRatsnest(ctx: Pick<ToolContext, "state" | "set">, on = !ctx.state().ratsnest): void {
  ctx.set({ ratsnest: on, note: on ? "Ratsnest shown (Shift+N hides it)" : "Ratsnest hidden (a moved or picked part still shows its nets)" });
}

registerLayoutTool({
  id: "ratsnest",
  title: "Ratsnest: show / hide the connection lines",
  short: "Ratsnest",
  words: ["ratsnest", "rats nest", "connection lines", "connections", "unrouted", "airwires", "air wires", "flight lines"],
  key: "ratsnest",
  strip: [],
  edits: false,
  run: (ctx) => toggleRatsnest(ctx),
});
