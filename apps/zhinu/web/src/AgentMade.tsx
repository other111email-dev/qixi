/**
 * "Your agent made <cell>" (batch 55 item 7): a program of the person's own made a cell that none of their windows shows.
 * One line with a way to it, until it is shown or put away. It opens nothing by itself: the person may be in the middle of
 * something else. The cell is in the Workspace too.
 */
import { useEffect, useState } from "react";
import { useZhinu } from "./context.tsx";
import { type Made, openedSince, withMade } from "./agent-made.ts";

export function AgentMade() {
  const z = useZhinu(), client = z.src.client;
  const [made, setMade] = useState<Made[]>([]);
  useEffect(() => client?.on("agentMade", (m) => setMade((l) => withMade(l, { cell: m.cell, title: m.title, at: Date.now() }))), [client]);
  // Opened some other way, here or in another window of theirs: nothing left to say about it.
  useEffect(() => setMade((l) => openedSince(l, z.src.designId, z.prefs.recent)), [z.src.designId, z.prefs.recent]);
  const last = made.at(-1);
  if (!last) return null;
  const more = made.length - 1;
  const show = () => {
    window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell: last.cell } }));
    setMade([]);
  };
  return (
    <div className="elsewhere-line agent-made" role="status" data-testid="agent-made">
      <span title={more ? `All of them are in the Workspace: ${made.map((m) => m.title).join(", ")}` : "It is in the Workspace too"}>Your agent made {last.title}{more ? ` and ${more} more` : ""}</span>
      <button type="button" className="mini" onClick={show} title={`Opens ${last.title} in the window in front`}>Show it</button>
      <button type="button" className="mini" onClick={() => setMade([])} aria-label="Put this away" title="Put this away">×</button>
    </div>
  );
}
