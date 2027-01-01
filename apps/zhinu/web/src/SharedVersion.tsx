/**
 * The version of a shared part that the open cell uses, on its card in the Library view (Qixi Q0573): a newer one with
 * what changed, before and after, taken for the whole cell on a click (one undo step). Nothing takes it by itself.
 */
import type { SessionClient, SharedPartVersions } from "@zhinu/core";
import { useState } from "react";
import { footprintName } from "./footprint-name.ts";
import { SymbolDrawing } from "./SymbolDrawing.tsx";

export function SharedVersion({ v, client, dark, toast }: { v: SharedPartVersions; client: SessionClient; dark: boolean; toast(text: string): void }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const newer = v.uses < v.newest;
  if (!newer) return <div className="muted" aria-label="Version">{v.parts.join(", ")}: version {v.uses}{v.mistake && <div className="fp-warn" role="note">Known mistake: {v.mistake}</div>}</div>;
  const use = () => {
    setBusy(true);
    setError(undefined);
    client.call("libraries.updateParts", { library: v.library, cell: v.cell }).then((r) => toast(`${r.updated.map((u) => u.reference).join(", ")}: now version ${v.newest}${r.notes ? `. ${r.notes.join(" ")}` : ""}`), (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const footprint = v.before?.footprint !== v.after?.footprint ? [v.before?.footprint ?? "none", v.after?.footprint ?? "none"] : undefined;
  const names = (footprint ?? []).map(footprintName);
  return (
    <div className="libview-dry" role="group" aria-label="Newer version">
      <b>{v.parts.join(", ")}: version {v.uses}. Version {v.newest} is here</b>
      {v.mistake && <div className="fp-warn" role="note">Version {v.uses} has a known mistake: {v.mistake}</div>}
      <ul className="shared-parts">{v.changes.map((c) => <li key={c.version}>{c.version}: {c.note ?? "no note"}</li>)}</ul>
      {!!v.what?.length && <div className="muted">Changes its {v.what.join(", ")}.</div>}
      {!v.kept && <div className="fp-warn">Version {v.uses} isn't on this computer: the symbol stays as drawn, the simulation model and 3D shape are version {v.newest}'s.</div>}
      {v.what?.includes("symbol") && v.before && v.after && (
        <div className="shared-versions">
          {([["Now", v.before], [`Version ${v.newest}`, v.after]] as const).map(([name, x]) => <figure key={name}><SymbolDrawing symbol={x.symbol} dark={dark} className="libview-symbol" label={`Symbol: ${name}`} /><figcaption className="muted">{name}</figcaption></figure>)}
        </div>
      )}
      {footprint && <div>Footprint: {names[0]} → {names[0] === names[1] ? "other pads, the maker's too" : names[1]}</div>}
      {v.newestMistake && <div className="fp-warn">Version {v.newest} has a known mistake too: {v.newestMistake}</div>}
      {error && <div className="fp-warn" role="alert">{error}</div>}
      <div className="libview-actions"><button className="mini" disabled={busy} onClick={use}>Use version {v.newest} in this cell</button></div>
    </div>
  );
}
