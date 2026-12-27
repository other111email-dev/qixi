/**
 * Zhinü's Knowledge window (Qixi Q0043, batch 38 b6): the shared @qixi/workbench KnowledgeWindow, with what its pills
 * and acting links do here. Opened from a cell's 📖 Knowledge row in the Workspace (project and library cells), the
 * Library view's Knowledge row, or `openKnowledge` (an agent's `open_tab`-like request, a part's card).
 *
 * Showing never moves the view (Q0044): Show selects and marks on the schematic, off screen an edge marker; a part or
 * net page marks it the same way. A cell that isn't the open one opens first (its schematic window), then shows.
 */
import { type Anchor, datasheetTarget, type WikiAct } from "@zhinu/core";
import { KnowledgeWindow, type KnowledgeTarget } from "@qixi/workbench";
import type { IDockviewPanelProps } from "dockview-react";
import { useRef } from "react";
import { useZhinu } from "./context.tsx";
import { revealInExplorer } from "./explorer-reveal.ts";
import { openLibrary } from "./library-open.ts";
import { openAssembly, openDrawing, openIn3D, openSketchOf } from "./other-app.ts";
import { showOnSchematic } from "./show.ts";
import { toast } from "./table/TableView.tsx";
import { openTab } from "./workbench/tabs.ts";

export { KNOWLEDGE_EVENT, openKnowledge } from "./knowledge-open.ts";

export function KnowledgePanel(p: IDockviewPanelProps<KnowledgeTarget>) {
  const z = useZhinu();
  const zNow = useRef(z);
  zNow.current = z;
  const client = z.src.client;
  const target = p.params ?? {};
  const say = (text: string) => toast(text);

  const showRefs = async (refs: string[], ids: string[]) => {
    if (!client) return;
    for (const t of [...refs, ...ids].slice(0, 1)) {
      const r = await client.call("query.resolve", { target: t }).catch(() => undefined);
      const a: Anchor | undefined = r?.anchors[0];
      if (a) showOnSchematic(a);
    }
  };

  const onAct = (a: WikiAct, cell: { dir: string; name: string; open: boolean }) => {
    switch (a.act) {
      case "show":
        // On the open cell only: another cell's parts aren't on this schematic (its schematic opens first).
        if (!cell.open) {
          const id = z.src.designs.find((d) => d.folders?.some((f) => f === cell.dir || f.startsWith(`${cell.dir}/`)))?.id;
          if (id) {
            z.src.open(id);
            return say(`Opened ${cell.name}; press Show again to mark it on its schematic.`);
          }
          return say(`${cell.name} isn't a cell with a schematic here.`);
        }
        return void showRefs(a.refs, a.ids);
      case "walk": {
        if (!client || !cell.open) return say("Open the cell first: a walkthrough plays on its schematic.");
        // The chain's own walkthrough (chain.walkthrough makes one that plays the chain forward), on the undo stack.
        return void client.call("dispatch", { commands: [{ type: "chain.walkthrough", args: { chain: a.chain } }] as never, why: "walk through a chain from the Knowledge wiki" }).then(
          (r) => r.created[0] && z.setPlaying({ id: r.created[0], step: 0 }),
          (e: Error) => say(e.message),
        );
      }
      case "run": {
        const folder = `${cell.dir}/views/simulation/runs/${a.dir}`;
        if (!a.dir) return say(`Run ${a.run.slice(0, 8)} isn't in ${cell.name}.`);
        // A run with waveforms opens in the Plot window; a run of measurements opens its folder.
        return void (client?.call("plot.runFile", { run: a.run }) ?? Promise.resolve({} as { file?: string })).then(
          (r) => (r.file ? openTab({ tab: "plot", kbFile: r.file.replace(/^disk:workspace:/, ""), title: `Run ${a.run.slice(0, 8)}` }) : revealInExplorer(folder)),
          () => revealInExplorer(folder),
        );
      }
      case "datasheet": {
        if (/^https?:/i.test(a.target)) {
          const t = datasheetTarget(a.target);
          return t ? openTab({ ...t, tab: "pdf", title: `${cell.name} datasheet` }) : undefined;
        }
        // A file: from the cell's folder in the knowledge base (a library part's README names it that way). Only a
        // plain path inside the cell (fixK6: a record's `..` or backslash path opens nothing).
        if (a.target.split(/[\\/]/).some((x) => x === "..") || a.target.includes("\\") || /^[A-Za-z]:|^[a-z][a-z0-9+.-]*:/i.test(a.target)) return say(`The datasheet "${a.target}" isn't a file in ${cell.name}.`);
        const path = a.target.startsWith(`${cell.dir}/`) ? a.target : `${cell.dir}/${a.target.replace(/^\.?\//, "")}`;
        return openTab({ tab: "pdf", kbFile: path, title: `${cell.name} datasheet`, ...(a.page ? { page: Number(a.page) } : {}) } as never);
      }
      case "schematic": {
        const id = z.src.designs.find((d) => d.folders?.some((f) => f === cell.dir || f.startsWith(`${cell.dir}/`)))?.id;
        if (cell.open) return window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "schematic" }));
        if (id) return z.src.open(id);
        return say(`${cell.name} has no schematic here.`);
      }
      case "library": {
        const parts = a.dir.split("/");
        return openLibrary({ library: parts[1], cell: parts.slice(2).join("/") });
      }
      case "assembly": {
        // Its schematic first, as from the Workspace: what is clicked in one is marked in the other (Q0099).
        const id = cell.open ? undefined : z.src.designs.find((d) => d.folders?.some((f) => f === cell.dir || f.startsWith(`${cell.dir}/`)))?.id;
        return void (async () => {
          if (id) {
            window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell: id } }));
            for (let i = 0; i < 100 && zNow.current.src.designId !== id; i++) await new Promise((r) => setTimeout(r, 50));
          }
          await openAssembly(client, { dir: cell.dir }, cell.name, say);
        })();
      }
      case "show3d":
        return void openIn3D(client, { dir: cell.dir }, cell.name, say);
      case "sketch":
        return void openSketchOf(client, { dir: cell.dir }, a.id, cell.name, say);
      case "drawing":
        return void openDrawing(client, { dir: cell.dir }, cell.name, say);
      default:
        return undefined;
    }
  };

  return (
    <KnowledgeWindow
      client={client}
      target={target}
      mode={z.prefs.wikiIndexes ?? "list"}
      setMode={(m) => z.setPrefs({ wikiIndexes: m })}
      onAct={onAct}
      onTitle={(t) => p.api.setTitle(t)}
    />
  );
}
