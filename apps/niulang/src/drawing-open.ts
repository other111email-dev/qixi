/**
 * What other windows call of the Drawing window (drawing-panel.tsx, Niulang D0174): opening the open part's drawing and
 * its command. Apart from the window, whose code loads when a drawing first opens.
 */
import type { CommandDef } from "@qixi/workbench";
import type { useNiulang } from "./state.tsx";

/** Open (or make) the open part's drawing: Shift+O and the 3D view's strip. */
export async function openDrawingOfOpenPart(s: ReturnType<typeof useNiulang>) {
  const item = s.model?.kind === "item" ? s.model.id : undefined;
  if (!item) return s.setError(s.model ? "Drawings are of parts so far: open a part" : "Open a part first, then Shift+O makes its drawing");
  await s.run("Making the drawing…", async () => {
    const list = await s.client.call("niulang.drawing.list", { item });
    const id = list[0]?.id ?? (await s.client.call("niulang.drawing.create", { item })).drawing.id;
    window.dispatchEvent(new CustomEvent("niulang-panel", { detail: { id: `drawing:${id}`, params: { drawing: id } } }));
  });
}

/** The 3D view's command for it (strip "niulang.idle", the hotkey index). */
export function drawingCommands(s: () => ReturnType<typeof useNiulang>, key: string | undefined): CommandDef[] {
  return [{ id: "view.drawing", title: "Drawing of this part: front, top, side and iso views, dimensions, PDF / DXF / SVG", short: "Drawing", where: "3D view", action: "drawing", kind: "view", words: ["drawing", "2d", "views", "print", "pdf", "dxf", "techdraw", "blueprint"], ...(key ? { key } : {}), strip: ["niulang.idle"], disabled: () => (s().model?.kind === "item" ? false : "Open a part first"), run: () => void openDrawingOfOpenPart(s()) }];
}
