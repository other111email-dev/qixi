/**
 * Which colours each window wears (Qixi Q0086, batch 50 item 4; Ben, 2026-12-26: "each window own color"), in this one
 * table: Zhinü's purple, Niulang's orange, or the shared purple, blue and pink for what belongs to both. A window is
 * named by its dock component. The colours themselves are in packages/ui/src/palettes/; an element with `data-palette`
 * has them inside it, so nothing else in a window needs to know.
 */
import type { DockviewApi, IDockviewPanel } from "dockview-react";

export type Palette = "zhinu" | "niulang" | "shared";

export const WINDOW_PALETTE: Readonly<Record<string, Palette>> = {
  // Zhinü's: the circuit and the bench.
  schematic: "zhinu",
  board: "zhinu", // Layout
  lab: "zhinu",
  symbol: "zhinu",
  faults: "zhinu",
  // Niulang's.
  view: "niulang", // 3D
  sketch: "niulang",
  drawing: "niulang",
  "nl-library": "niulang", // the mechanical library, in the one page (Q0100)
  // Both tools'.
  explorer: "shared", // Workspace and Files
  file: "shared",
  code: "shared",
  table: "shared", // BOM & configs, and every other table
  pdf: "shared",
  browser: "shared",
  chat: "shared",
  settings: "shared",
  account: "shared",
  features: "shared", // Settings, by its old name
  session: "shared",
  scratch: "shared", // Whiteboards
  whiteboard: "shared",
  library: "shared",
  knowledge: "shared",
  datasheet: "shared",
  simulate: "shared",
  plot: "shared",
};

/** A window's palette by its dock component; one the table doesn't name is nobody's own: shared. */
export const windowPalette = (component: string | undefined): Palette => (component && WINDOW_PALETTE[component]) || "shared";

/** The palette an element is in, for what it opens outside its window (a list on the page's body). */
export const paletteAt = (el: Element | null | undefined): Palette | undefined => el?.closest<HTMLElement>("[data-palette]")?.dataset["palette"] as Palette | undefined;

type Panel = Pick<IDockviewPanel, "view"> | undefined;

/** Puts each window's palette on it: the view in front decides (tabs, a phone). A popped-out page wears its window's. */
export function installWindowPalettes(api: DockviewApi): { dispose(): void } {
  type Group = DockviewApi["groups"][number];
  const watched = new Map<string, { dispose(): void }>();
  const paint = (g: Group, front: Panel = g.activePanel) => {
    if (!front) return;
    const p = windowPalette(front.view.contentComponent);
    g.element.dataset["palette"] = p;
    const page = g.element.ownerDocument.documentElement;
    if (page !== document.documentElement) page.dataset["palette"] = p;
  };
  const watch = (g: Group) => {
    if (watched.has(g.id)) return;
    const front = g.api.onDidActivePanelChange((e) => paint(g, e.panel));
    // A pop-out (or its way back) puts the window on another page; its element moves after the event.
    const moved = g.api.onDidLocationChange(() => queueMicrotask(() => paint(g)));
    watched.set(g.id, { dispose: () => { front.dispose(); moved.dispose(); } });
    paint(g);
  };
  const all = () => api.groups.forEach((g) => (watch(g), paint(g)));
  const subs = [
    api.onDidAddGroup(watch),
    api.onDidAddPanel(all),
    api.onDidMovePanel(all),
    api.onDidLayoutFromJSON(all),
    api.onDidAddPopoutGroup(all),
    api.onDidRemoveGroup((g) => {
      watched.get(g.id)?.dispose();
      watched.delete(g.id);
    }),
  ];
  all();
  return { dispose: () => [...subs, ...watched.values()].forEach((x) => x.dispose()) };
}
