/**
 * A cell's earlier exports, shown inside the Export… form (batch 35 n1, D0516). Ben, 2026-12-12: "schematic outputs
 * dropdown has "BOM" which opens "BOM and configs" window … this is redundant roles", "im thinking have BOM and configs
 * be in charge of exporting bom.csv". So the schematic and layout windows' Outputs ▾ menus went (batch 34 w1, Q0029,
 * amended): what a view wrote is listed in the form that writes it, each opening its own view (D0338), with Show in
 * Files. The BOM (BOM & configs owns it) and the plain netlist (the bar's Netlist button) aren't listed here.
 * The list is read when the form opens (`cell.items`, the same rows agents get in words), never kept.
 */
import { type DesignItems, type ItemOpen, type ItemRow, type SessionClient } from "@zhinu/core";
import { useEffect, useState } from "react";
import { useZhinu } from "./context.tsx";
import { viewerFor } from "./board/api.ts";
import { revealInExplorer } from "./explorer-reveal.ts";
import { toast } from "./table/TableView.tsx";
import { openTab } from "./workbench/tabs.ts";

/** A fab folder's view (D0338): its Gerbers and drill files drawn as the fab reads them, in a board window of its own. */
export async function openFabView(client: SessionClient | undefined, path: string): Promise<void> {
  if (!client) return revealInExplorer(path);
  try {
    const { board, ...fab } = await client.call("files.fabView", { path });
    if (!board) return toast(fab.warnings[0] ?? "Nothing to draw in this folder."), revealInExplorer(path);
    const title = path === "exports/jlc" ? "Fab files (JLC)" : "Fab files";
    viewerFor(`board-fab-${path.split("/").pop()}`).openBoard(board, { from: "fab", title, fab });
  } catch (e) {
    toast((e as Error).message);
  }
}

/** A written KiCad project: in KiCad where it's installed, else its folder (D0338). */
export function openKicadProject(client: SessionClient | undefined, path: string): void {
  if (!client) return revealInExplorer(path);
  void client.call("files.openInKicad", { path }).then((r) => toast(r.with === "kicad" ? `Opened ${r.opened.split("/").pop()} in KiCad.` : "KiCad isn't installed here: opened the folder instead."), (e: Error) => toast(e.message));
}

/** Which view an output belongs to: the layout's fab files and layout exports; the schematic's the rest. */
export const outputView = (r: Pick<ItemRow, "files">): "schematic" | "layout" => (/^exports\/(jlc|fab|layout)(\/|$)/.test(r.files ?? "") ? "layout" : "schematic");

/** One view's outputs from a cell's items (the Outputs entry's rows). */
export function viewOutputs(items: DesignItems | undefined, kind: "schematic" | "layout"): ItemRow[] {
  return (items?.entries.find((e) => e.key === "outputs")?.children ?? []).filter((r) => outputView(r) === kind);
}

/** What the Export… form lists as earlier exports: a view's outputs without the BOM and the plain netlist (D0516). */
export function earlierExports(items: DesignItems | undefined, kind: "schematic" | "layout"): ItemRow[] {
  return viewOutputs(items, kind).filter((r) => r.open?.kind !== "bom" && r.open?.kind !== "netlist");
}

/** Opens an output in its own view (D0338); a folder or unknown kind shows in Files. */
export function useOpenOutput(): (o: ItemOpen | undefined, files: string | undefined) => void {
  const z = useZhinu();
  const client = z.src.client;
  return (o, files) => {
    switch (o?.kind) {
      case "bom":
        return openTab({ tab: "table", table: "bom" });
      case "netlist":
        return openTab({ tab: "table", table: "nets" });
      case "kicad":
        return openKicadProject(client, o.path);
      case "fab":
        return void openFabView(client, o.path);
      case "file": {
        const id = z.files.find((f) => z.designPathOf(f.id) === o.path)?.id;
        return id ? z.openFile(id) : revealInExplorer(o.path);
      }
      default:
        return revealInExplorer(files ?? "exports");
    }
  };
}

/** The Export… form's "Earlier exports" section for one view (the open cell's): each opens its view; Show in Files. */
export function EarlierExports({ kind, onClose }: { kind: "schematic" | "layout"; onClose(): void }) {
  const z = useZhinu();
  const client = z.src.client;
  const open = useOpenOutput();
  const [got, setGot] = useState<{ rows: ItemRow[]; stale: boolean }>();
  useEffect(() => {
    if (!client) return;
    let live = true;
    client.call("cell.items", {}).then(
      (items) => live && setGot({ rows: earlierExports(items, kind), stale: items.entries.find((e) => e.key === "outputs")?.badge === "out of date" }),
      () => live && setGot({ rows: [], stale: false }),
    );
    return () => void (live = false);
  }, [client, kind]);
  if (!client) return null;
  const folder = kind === "layout" && got?.rows[0]?.files ? got.rows[0].files : "exports";
  return (
    <details open data-section="earlier" data-testid="export-earlier">
      <summary>Earlier exports{got?.rows.length ? ` (${got.rows.length})` : ""}</summary>
      {got?.stale && <p className="muted">Out of date: the cell changed since they were written.</p>}
      {got && got.rows.length === 0 && <p className="muted">Nothing written yet.</p>}
      {!!got?.rows.length && (
        <table>
          <tbody>
            {got.rows.map((r) => (
              <tr key={r.files ?? r.label} data-output={r.files ?? r.label}>
                <td><b>{r.label}</b>{r.note && <div className="muted">{r.note}</div>}</td>
                <td><button className="mini" title={r.files} onClick={() => (onClose(), open(r.open, r.files))}>Open</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p><button className="mini" onClick={() => (onClose(), revealInExplorer(folder))}>Show in Files</button></p>
    </details>
  );
}
