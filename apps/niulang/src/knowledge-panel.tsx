/**
 * Niulang's Knowledge window (Qixi Q0043, batch 38 b6): the shared @qixi/workbench KnowledgeWindow, the same wiki as
 * Zhinü's, in Niulang's palette. Ben, 2026-12-15: "for knowledge wiki, can you make sure same applies to niulang?".
 * Opened from a cell's 📖 Knowledge row in the Workspace. Its "In Qixi" pills open Niulang's windows: Show in 3D
 * (lights the feature, face or body; the camera stays where the person left it, Q0044), Open sketch, Open drawing,
 * Open in assembly; a schematic's pills open the cell in Zhinü.
 */
import type { WikiAct } from "@zhinu/core";
import { KnowledgeChapter, KnowledgeWindow, type KnowledgeTarget } from "@qixi/workbench";
import type { IDockviewPanelProps } from "dockview-react";
import { type ReactNode, useContext } from "react";
import { openKnowledge } from "./knowledge-open.ts";
import { openInZhinu } from "./other-app.ts";
import { NiulangSettingsCtx } from "./settings.tsx";
import { openSketch } from "./sketch-open.tsx";
import { useNiulang } from "./state.tsx";
import { showPanel } from "./panels.tsx";
import { VIEW_IDS } from "./windows.ts";

/** Ask App.tsx for the Knowledge window on a cell folder (and page). */
export { openKnowledge } from "./knowledge-open.ts";

/** What a pill or an acting link does in Niulang. */
function useWikiActs() {
  const s = useNiulang();
  const say = (m: string) => s.setError(m);
  const call = (m: string, q: unknown) => s.client.call(m as never, q as never) as Promise<unknown>;

  const onAct = (a: WikiAct, cell: { dir: string; name: string; open: boolean }) => {
    const item = s.items.find((i) => i.dir === cell.dir);
    const inNiulang = () => {
      if (!item) {
        say(`${cell.name} has no 3D cell in Niulang.`);
        return undefined;
      }
      if (s.selected !== item.id) {
        s.open(item.id);
        showPanel(VIEW_IDS[s.slot.index] ?? "view");
      }
      return item;
    };
    switch (a.act) {
      case "show3d": {
        const it = inNiulang();
        if (!it) return;
        // Lit where it is; the camera doesn't move (Q0044).
        if (a.subject.startsWith("feature:")) return s.setFeature(a.subject.slice(8));
        if (a.subject.startsWith("face:")) return s.setFocusRef(a.subject.slice(5));
        return;
      }
      case "sketch": {
        const it = inNiulang();
        return it && openSketch({ sketch: a.id, item: it.id });
      }
      case "drawing":
        if (!item) return say(`${cell.name} has no drawing in Niulang.`);
        return void s.client.call("niulang.drawing.list", { item: item.id }).then((list) => {
          const id = list[0]?.id;
          if (!id) return say(`${cell.name} has no drawing yet: Add a view… › Drawing makes one.`);
          window.dispatchEvent(new CustomEvent("niulang-panel", { detail: { id: `drawing:${id}`, params: { drawing: id } } }));
        });
      case "assembly":
        return void inNiulang();
      case "wiki":
        return undefined; // handled by the window itself
      default:
        // The schematic, a run, a datasheet, a part on the schematic, the Library view: Zhinü's windows.
        return void openInZhinu(call as never, { dir: cell.dir, title: cell.name, ...(item?.folders ? { folders: item.folders } : {}) }, say);
    }
  };

  return onAct;
}

/** A chapter as the Preview of its file, `datasheet.jsonl`, `registers.jsonl` or `errata.jsonl` (Qixi Q0597). */
export function KnowledgePreview(p: { dir: string; page: string; fallback: ReactNode }) {
  return <KnowledgeChapter {...p} client={useNiulang().client as never} onAct={useWikiActs()} openPage={(page) => openKnowledge({ dir: p.dir, page })} />;
}

/** The Datasheet window (Qixi Q0597): the same, over the part's datasheet view. */
export const DatasheetPanel = (p: IDockviewPanelProps<KnowledgeTarget>) => <KnowledgePanel {...p} datasheet />;

export function KnowledgePanel(p: IDockviewPanelProps<KnowledgeTarget> & { datasheet?: boolean }) {
  const s = useNiulang(), onAct = useWikiActs();
  const settings = useContext(NiulangSettingsCtx);
  return (
    <KnowledgeWindow
      client={s.client as never}
      target={p.params ?? {}}
      mode={settings?.prefs.wikiIndexes ?? "list"}
      setMode={(m) => settings?.setPrefs({ wikiIndexes: m })}
      onAct={onAct}
      datasheet={p.datasheet ?? false}
      openOther={openKnowledge}
      onTitle={(t) => p.api.setTitle(t)}
    />
  );
}
