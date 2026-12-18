/**
 * Zhinü's top-bar Design dropdown (D0294; one layout with Niulang's since batch 16 item 12, D0361, Niulang D0106):
 * a filter box, then **This project** (the open design and its project's other designs), **Recent** (the person's
 * last few designs, from their prefs), **All** (every design, grouped by project, then the rest by where they
 * live: a few rows per group, then "+ N more: type to filter"), then the actions (New design…, Import…, Export…).
 * Only Zhinü designs (batch 17 item 3, D0372): Niulang's items are in Niulang's dropdown.
 */
import { DesignPicker, type PickerItem, useRecent } from "@qixi/workbench";
import type { DesignInfo } from "@zhinu/core";
import { designSections } from "./design-sections.ts";

export function DesignMenu(p: {
  client: unknown;
  designs: DesignInfo[];
  value: string | undefined;
  placeholder: string;
  actions: PickerItem[];
  onPick(id: string): void;
  onAction(id: string): void;
}) {
  const recent = useRecent(p.client, "zhinu", p.value && p.designs.some((d) => d.id === p.value) ? p.value : undefined);
  return (
    <DesignPicker
      label="Cell"
      value={p.value}
      placeholder={p.placeholder}
      sections={designSections(p.designs, p.value, recent)}
      actions={p.actions}
      onPick={p.onPick}
      onAction={p.onAction}
      title="Cell: the open one and its project, your recent cells and every cell by project"
    />
  );
}
