/**
 * The board view's Fab files section (D0275): what Zhinü's own Gerber X2 + Excellon writers last wrote for
 * the open design (each file with its layer and counts, texts left out, the folder), and one action to
 * write them again. Per the UI guidance (keys first, no toolbars, D0262) the action lives in find a command
 * (`/` → "Export fab files", `FAB_COMMANDS`) and the chat (`write_fab_files`); this section shows the result.
 * The same session method (layout.fab.write, D0004) serves the agent tool, the CLI and this section.
 */
import type { FabFilesResult, FabView, SessionClient } from "@zhinu/core";
import { toast } from "../table/TableView.tsx";
import { useCallback, useEffect, useState } from "react";

/** Asks the open Fab files section to write (find a command, the strip). */
export const FAB_WRITE_EVENT = "zhinu-fab-write";

/** For find-a-command (layout-place's registry, `registerCommands`), when it's there. */
export const FAB_COMMANDS = [
  {
    id: "fab.write",
    title: "Export fab files (Gerber + drill)",
    words: ["gerber", "gerbers", "drill", "excellon", "fab", "fabrication", "export", "manufacture", "plot", "x2", "jlc", "gds"],
    where: "Layout",
    run: () => window.dispatchEvent(new CustomEvent(FAB_WRITE_EVENT)),
  },
];

const KIND: Record<string, string> = { gerber: "Gerber", drill: "Drill", gds: "GDS" };

export function FabSection({ client, designId, sample }: { client: SessionClient; designId?: string; /** The board view shows the GF180 sample cell: write its GDS. */ sample?: boolean }) {
  const [res, setRes] = useState<FabFilesResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);

  const load = useCallback(() => (sample ? Promise.resolve() : client.call("layout.fab.get", {}).then(setRes, () => {})), [client, sample]);
  useEffect(() => {
    setRes(null);
    void load();
    if (sample) return;
    // An agent's write_fab_files tells the design's windows through the "files" event.
    return client.on("files", (e) => e.designId === designId && void load());
  }, [client, designId, load, sample]);

  const write = useCallback(async () => {
    setBusy(true);
    setError(undefined);
    try {
      setRes(await client.call("layout.fab.write", sample ? { sample: "gf180" } : {}));
      setOpen(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [client, sample]);

  useEffect(() => {
    const go = () => void write();
    window.addEventListener(FAB_WRITE_EVENT, go);
    return () => window.removeEventListener(FAB_WRITE_EVENT, go);
  }, [write]);

  return (
    <div className="fab-section" aria-label="Fab files">
      <h4>
        <button className="check-group-head" aria-expanded={open} onClick={() => setOpen(!open)}>Fab files</button>
        {res && <span className="badge">{res.files.length}</span>}
        <button className="mini" onClick={() => void write()} disabled={busy} title={`${sample ? "Write the cell's GDS" : "Write Gerber X2 + Excellon drill files with Zhinü's own writers"} (also: / → Export fab files)`}>{busy ? "Writing…" : res ? "Write again" : "Write"}</button>
      </h4>
      {error && <div className="why bad-text" role="alert">{error}</div>}
      {!res && !busy && !error && <div className="why">{sample ? "GDS of the sample cell." : "Gerber X2 for copper, mask, paste, silk and outline, Excellon PTH / NPTH drill files, into the cell's exports/fab folder. Texts are drawn in Zhinü's stroke font."}</div>}
      {res && open && (
        <>
          <div className="why">{res.dir} · {res.from === "layout" ? "from the cell's layout" : res.from === "kicad_pcb" ? "from the .kicad_pcb" : res.from === "sample" ? "sample cell" : "from the board"} · by {res.by}</div>
          <ul className="fab-files">
            {res.files.map((f) => (
              <li key={f.name} title={f.summary}>
                <span className="fab-kind">{KIND[f.kind] ?? f.kind}</span> <code>{f.name}</code>
                <div className="why">{f.summary}</div>
              </li>
            ))}
          </ul>
          {res.warnings.map((w) => <div key={w} className="why warn-text">{w}</div>)}
        </>
      )}
    </div>
  );
}

/**
 * The fab view's side (batch 14 item 26, D0338): a fab folder read back (`files.fabView`) is drawn as a board, and this
 * lists beside it what the fab gets: the files by kind (Gerbers, drill, BOM, placement; a zip's members under it),
 * the drill sizes, the package's README, with Open folder and each file's raw text one click away.
 */
export function FabReadBack({ fab, client, onShowFile }: { fab: Omit<FabView, "board">; client?: SessionClient; onShowFile?: (path: string) => void }) {
  const kinds = ["Gerbers", "Drill", "BOM", "Placement", "Archive", undefined];
  const size = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n > 1024 ? `${Math.round(n / 1024)} kB` : `${n} B`);
  return (
    <div className="check-pane info fab-readback" aria-label="Fab files read back">
      <h3>
        Fab files <span className="badge">{fab.files.length}</span>
        <button className="mini" onClick={() => void client?.call("files.reveal", { root: "design", path: fab.path }).catch((e: Error) => toast(e.message))} disabled={!client} title="Open the folder in your file manager">Open folder</button>
      </h3>
      <div className="why">{fab.path} · drawn from the Gerbers and drill files as a fab reads them</div>
      {fab.warnings.map((w) => <div key={w} className="why warn-text">{w}</div>)}
      {kinds.map((k) => {
        const list = fab.files.filter((f) => f.kind === k && !(k === undefined && f.inZip));
        if (!list.length) return null;
        return (
          <div key={k ?? "other"} className="check-group">
            <h4>{k ?? "Other"}</h4>
            <ul className="fab-files">
              {list.map((f) => (
                <li key={`${f.inZip ?? ""}/${f.name}`}>
                  {f.inZip ? <code>{f.name}</code> : <button className="link" onClick={() => onShowFile?.(`${fab.path}/${f.name}`)} title="Show the file as it is (raw text)"><code>{f.name}</code></button>}
                  <span className="muted"> {size(f.bytes)}{f.inZip ? ` · in ${f.inZip}` : ""}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {fab.drills.length > 0 && (
        <div className="check-group">
          <h4>Drill table</h4>
          <table className="fab-drills">
            <thead><tr><th>Hole</th><th>Plated</th><th>Count</th></tr></thead>
            <tbody>
              {fab.drills.map((d) => <tr key={`${d.plated}${d.mm}`}><td>{d.mm.toFixed(2)} mm</td><td>{d.plated ? "PTH" : "NPTH"}</td><td>{d.count}</td></tr>)}
            </tbody>
          </table>
        </div>
      )}
      {fab.readme && (
        <details className="check-group">
          <summary>README</summary>
          <pre className="fab-readme">{fab.readme}</pre>
        </details>
      )}
    </div>
  );
}
