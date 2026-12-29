/**
 * Where the Code window and the live Plot go (D0530): beside each other and tall, the schematic a tab behind Code. Only
 * when they are what is in the middle, and never a window a person dragged somewhere (`hand`, kept in its dock
 * parameters, so also in the saved layout).
 */
import type { AddPanelPositionOptions, DockviewApi, IDockviewPanel } from "dockview-react";

export const LIVE_PLOT = "plot:follow";
const byHand = (p: IDockviewPanel) => !!(p.params as { hand?: boolean } | undefined)?.hand;
const inGrid = (p: IDockviewPanel | undefined): p is IDockviewPanel => p?.api.location.type === "grid";

/** A person drags a window or a tab: from now on it stays where they put it. */
export function rememberHands(d: DockviewApi): void {
  d.onWillDrop((e) => {
    const from = e.getData();
    const moved = from?.panelId ? [d.getPanel(from.panelId)] : from?.groupId ? (d.getGroup(from.groupId)?.panels ?? []) : [];
    for (const p of moved) p?.api.updateParameters({ hand: true });
  });
}

/** The schematic's window, if it may go behind Code: the middle holds nothing but it, Code and the Plot, none placed by hand. */
function schematicToTuck(d: DockviewApi, isSide: (id: string) => boolean) {
  const pair = [d.getPanel("code"), d.getPanel(LIVE_PLOT)].filter((p) => p !== undefined);
  if (pair.some((p) => !inGrid(p) || byHand(p))) return undefined;
  const rest = d.groups.filter((g) => g.api.location.type === "grid" && g.panels.length > 0 && !pair.some((p) => p.group === g) && !g.panels.some((p) => isSide(p.id)));
  return rest.length === 1 && rest[0]!.panels.every((p) => p.id.startsWith("schematic") && !byHand(p)) ? rest[0] : undefined;
}

/** Where the one goes when the other is open; undefined: they aren't both here, so where any window goes. */
export function besidePartner(d: DockviewApi, id: "code" | typeof LIVE_PLOT, isSide: (id: string) => boolean): AddPanelPositionOptions | undefined {
  const other = d.getPanel(id === "code" ? LIVE_PLOT : "code");
  if (!inGrid(other)) return undefined;
  const room = other.group.api.width >= 640 || !!schematicToTuck(d, isSide);
  return { referencePanel: other.id, direction: !room ? (id === "code" ? "above" : "below") : id === "code" ? "left" : "right" };
}

/** Once both are open: the schematic goes behind Code. */
export function tuckSchematic(d: DockviewApi, isSide: (id: string) => boolean): void {
  const code = d.getPanel("code"), plot = d.getPanel(LIVE_PLOT), sheets = code && plot && schematicToTuck(d, isSide);
  if (!sheets) return;
  for (const p of [...sheets.panels]) p.api.moveTo({ group: code.group, position: "center", skipSetActive: true });
  code.api.setActive();
  // Half each.
  plot.api.setSize({ width: Math.round((code.group.api.width + plot.group.api.width) / 2) });
}
