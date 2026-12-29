/** Opening and closing the Slice row (slicer-form.tsx, Qixi Q0094), apart from it so its code loads when it first opens. */
import type { CommandDef } from "@qixi/workbench";
import type { useNiulang } from "./state.tsx";
import { useValue, valueStore } from "./view-stores.ts";

type S = ReturnType<typeof useNiulang>;
const open = valueStore(false);
export const useSlicer = () => useValue(open);
/** Whether the add-on is on in this workspace (windows-core.tsx, from features.list). */
export const slicerAddon = valueStore(false);
export function cancelSlicer(): boolean {
  if (!open.get()) return false;
  open.set(false);
  return true;
}
export const slicerCommand = (S: () => S): CommandDef => ({
  id: "view.slice", title: "Slice the part with your own slicer: how long it prints and how much filament", short: "Slice", where: "3D view", kind: "view",
  words: ["slice", "slicer", "cura", "print", "3d print", "filament", "print time", "gcode", "layers"],
  disabled: () => (!slicerAddon.get() ? "The Your slicer add-on is off" : S().model?.kind === "item" ? false : S().model ? "Open the part itself first: a slice takes one part" : "Open a part first"),
  active: () => open.get(),
  run: () => { if (!cancelSlicer()) { open.set(true); window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "view" })); } },
});
