/** One line on a cell that came from an example Qixi has a newer one of (batch 49 item 4): one action, and gone for good once put away. */
import { useEffect, useState } from "react";
import type { ExampleNewer } from "@zhinu/core";

interface Asks {
  call(method: "examples.newer", params: { cell?: string }): Promise<{ newer?: ExampleNewer }>;
  call(method: "prefs.set", params: { prefs: { exampleNews: Record<string, number> } }): Promise<unknown>;
}

/** `cell`: a cell's id; left out, the session's open cell is asked about, again when `now` changes. `add`: adds the new one beside it, or opens the one there; what went wrong, if anything. */
export function ExampleNews({ client, cell, now, add }: { client: Asks | undefined; cell?: string; now?: unknown; add(of: ExampleNewer): Promise<string | undefined> }) {
  const [newer, setNewer] = useState<ExampleNewer>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setNewer(undefined);
    if (!client) return;
    let on = true;
    client.call("examples.newer", cell ? { cell } : {}).then((r) => on && setNewer(r.newer), () => undefined);
    return () => void (on = false);
  }, [client, cell, now]);
  if (!newer) return null;
  const away = () => {
    setNewer(undefined);
    void client?.call("prefs.set", { prefs: { exampleNews: { [newer.key]: newer.version } } }).catch(() => undefined);
  };
  const go = async () => {
    setBusy(true);
    const failed = await add(newer);
    setBusy(false);
    if (!failed) away();
  };
  return (
    <div className="elsewhere-line example-news" role="status" data-testid="example-news">
      <span>{newer.text}</span>
      <button type="button" className="mini" disabled={busy} onClick={() => void go()} title={newer.have ? "It is in your knowledge base already" : "This one stays as it is"}>{newer.have ? "Open the new one" : "Add the new one beside it"}</button>
      <button type="button" className="mini" onClick={away} aria-label="Don't say this again for this cell" title="Don't say this again for this cell">×</button>
    </div>
  );
}
