/**
 * Removing a cell's layout or schematic (D0327; batch 28 e5, D0489): the same confirm wherever it's asked from (the
 * command list, the Workspace tree's right-click on the Layout or Schematic row), through the session methods the
 * agent's remove_layout / remove_schematic call.
 */
import type { SessionClient } from "@zhinu/core";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

/** Remove the open cell's layout: its layout and attached board files go to the trash; the schematic stays. */
export function removeLayout(client: SessionClient | undefined): void {
  if (!client) return;
  void (async () => {
    const ask = await client.call("layout.remove", {});
    if (ask.status === "confirm") {
      if (!window.confirm(`${ask.text}\n\nFiles → right-click empty space → Trash… brings it back.`)) return;
      const r = await client.call("layout.remove", { confirm: true });
      toast(r.text);
    } else toast(ask.text);
  })().catch((e: Error) => toast(e.message));
}

/** Remove the open cell's schematic: every page cleared, extra pages gone, one undo step; the layout and the other views stay. */
export function removeSchematic(client: SessionClient | undefined): void {
  if (!client) return;
  void (async () => {
    const ask = await client.call("schematic.remove", {});
    if (ask.status === "confirm") {
      if (!window.confirm(`${ask.text}\n\nUndo (Ctrl+Z) brings it back.`)) return;
      const r = await client.call("schematic.remove", { confirm: true });
      toast(r.text);
    } else toast(ask.text);
  })().catch((e: Error) => toast(e.message));
}
