/**
 * Touch-ups of the board (D0551): teardrops and stitching vias. Commands only: they are in find-a-command (/ and All
 * commands), with no button, strip entry or card (Ben, 2026-12-31: "Don't want ui bloat so don't make buttons for these.
 * Leave as hidden command mostly for AI agent but human power users can also access"). None has `strip` or `pointer`, which
 * is what keeps it out of the key strip and a phone's Tools menu. They run with the defaults on what is selected, or the
 * whole board; the settings are the agent's tools' (touchup-tools.ts in packages/agent).
 */
import { type Layout, stitchNets, stitchSets, teardropCount, topCell } from "@zhinu/board";
import type { StitchParams, TeardropParams, TouchupResult } from "@zhinu/core";
import { loadLayout } from "./store.ts";
import { registerLayoutTool, type ToolContext } from "./tools.ts";

async function run(ctx: ToolContext, doing: string, work: () => Promise<TouchupResult | undefined>) {
  if (!ctx.client || ctx.state().busy) return;
  ctx.set({ busy: true, note: `${doing}…` });
  try {
    const r = await work();
    if (r) {
      const [first, ...rest] = r.text.split("\n");
      // Said in the status line; new findings of the design check, and why nothing was made, also as a toast.
      ctx.set({ note: first! });
      const news = rest.find((l) => /New: /.test(l));
      if (news || !(r.made || r.removed)) ctx.toast(news ?? first!);
      await loadLayout(ctx.client);
    }
  } catch (e) {
    ctx.set({ note: (e as Error).message });
    ctx.toast((e as Error).message);
  } finally {
    ctx.set({ busy: false });
  }
}

/** What is selected, as the teardrops' scope; nothing: the whole board. */
function scope(ctx: ToolContext): Pick<TeardropParams, "parts" | "pads" | "vias" | "tracks"> {
  const s = ctx.state(), ids = new Set(topCell(ctx.layout()).shapes.flatMap((x) => (x.id && x.net && (x.geom.type === "path" || x.geom.type === "arc") ? [x.id] : [])));
  const tracks = s.shapes.filter((id) => ids.has(id));
  return {
    ...(s.pad ? { pads: [s.pad] } : s.selected.length ? { parts: s.selected } : {}),
    ...(s.vias?.length ? { vias: s.vias } : {}), ...(tracks.length ? { tracks } : {}),
  };
}
/** The net to stitch when no pour is picked: the only one that can be, else ground, as the Pour tool chooses. */
function groundOf(db: Layout): { net?: string } {
  const nets = stitchNets(db), ground = nets.length > 1 ? nets.find((n) => /^\/?(GND|VSS|0V)$/i.test(n)) : undefined;
  return ground ? { net: ground } : {};
}
const pickedPour = (ctx: ToolContext) => {
  const i = ctx.state().zone, z = i === undefined ? undefined : topCell(ctx.layout()).zones?.[i];
  return z && !z.keepout && z.net ? i : undefined;
};
/** The sets of the selected vias, or all. */
function setsHere(ctx: ToolContext): string[] {
  const vias = new Set(ctx.state().vias ?? []), all = stitchSets(ctx.layout());
  const some = all.filter((s) => s.vias.some((v) => vias.has(v)));
  return (some.length ? some : all).map((s) => s.set);
}
const drops = (ctx: ToolContext, p: TeardropParams) => ctx.client!.call("layout.teardrops", p);
const stitch = (ctx: ToolContext, p: StitchParams) => ctx.client!.call("layout.stitch", p);

registerLayoutTool({
  id: "teardrops", title: "Add teardrops (to the selection, or the whole board)", words: ["teardrop", "tear drop", "touch up", "pad", "via", "annular ring"], pcbOnly: true,
  run: (ctx) => void run(ctx, "Making teardrops", () => drops(ctx, { action: "add", ...scope(ctx) })),
});
registerLayoutTool({
  id: "teardrops-off", title: "Remove teardrops (from the selection, or the whole board)", words: ["teardrop", "delete teardrops"], pcbOnly: true,
  disabled: (ctx) => (teardropCount(ctx.layout()) ? false : "No teardrops on the board"),
  run: (ctx) => void run(ctx, "Taking teardrops off", () => drops(ctx, { action: "remove", ...scope(ctx) })),
});
registerLayoutTool({
  id: "stitch", title: "Add stitching vias (over the picked pour, or ground)", words: ["stitching", "stitch", "via array", "via grid", "ground vias", "touch up"], pcbOnly: true,
  disabled: (ctx) => (stitchNets(ctx.layout()).length ? false : "No net has pours on two copper layers"),
  run: (ctx) => void run(ctx, "Placing stitching vias", () => {
    const zone = pickedPour(ctx);
    return stitch(ctx, { action: "add", ...(zone !== undefined ? { zones: [zone] } : groundOf(ctx.layout())) });
  }),
});
registerLayoutTool({
  id: "stitch-fence", title: "Add a fence of vias (beside the selected tracks, or inside the picked pour's edge)", words: ["via fence", "stitching", "guard vias", "shield", "ground vias"], pcbOnly: true,
  disabled: (ctx) => (!stitchNets(ctx.layout()).length ? "No net has pours on two copper layers" : scope(ctx).tracks || pickedPour(ctx) !== undefined ? false : "Select a track or pick a pour first"),
  run: (ctx) => void run(ctx, "Placing a fence of vias", () => {
    const zone = pickedPour(ctx), { tracks } = scope(ctx);
    return stitch(ctx, zone !== undefined ? { action: "add", kind: "edge", zones: [zone] } : { action: "add", kind: "track", tracks: tracks!, ...groundOf(ctx.layout()) });
  }),
});
registerLayoutTool({
  id: "stitch-again", title: "Make stitching vias again (the selected via's set, or every set)", words: ["update stitching", "redo stitching", "stitching", "via fence"], pcbOnly: true,
  disabled: (ctx) => (stitchSets(ctx.layout()).length ? false : "No stitching vias on the board"),
  run: (ctx) => void run(ctx, "Making stitching vias again", async () => {
    let last: TouchupResult | undefined;
    for (const set of setsHere(ctx)) last = await stitch(ctx, { action: "again", set });
    return last;
  }),
});
registerLayoutTool({
  id: "stitch-off", title: "Remove stitching vias (the selected via's set, or every set)", words: ["delete stitching", "stitching", "via fence"], pcbOnly: true,
  disabled: (ctx) => (stitchSets(ctx.layout()).length ? false : "No stitching vias on the board"),
  run: (ctx) => void run(ctx, "Taking stitching vias off", () => stitch(ctx, { action: "remove", sets: setsHere(ctx) })),
});
