/**
 * The trash and the agents' proposed deletes (batch 14 item 10, D0327): what was deleted, by whom, when and
 * why, each with Restore; and each delete an agent proposed, with what links to it, Keep / Drop. Opened from
 * the explorer's menu on empty space ("Trash…"), or the toast an agent's proposal shows.
 */
import type { DeleteProposal, Methods, SessionClient, TrashEntry } from "@zhinu/core";
import { useEffect, useState } from "react";

type Client = SessionClient<Methods>;
const toast = (detail: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail }));
const when = (at: string) => at.replace("T", " ").slice(0, 16);

const DAY_MS = 86_400_000;
/** When an entry goes for good (Qixi Q0590). Past its day and still here: something uses it, or the server hasn't come to it yet. */
function goes(at: string, days: number): string {
  const day = Date.parse(at) + days * DAY_MS;
  if (Number.isNaN(day)) return "Stays: nobody can say when it was deleted.";
  if (day <= Date.now()) return "Its time is over. It stays as long as something here still uses it.";
  return `Erased for good on ${new Date(day).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}.`;
}

export function TrashDialog({ client, onClose }: { client: Client; onClose(): void }) {
  const [entries, setEntries] = useState<TrashEntry[]>();
  const [proposals, setProposals] = useState<DeleteProposal[]>([]);
  const [days, setDays] = useState<number>();
  const [busy, setBusy] = useState(false);
  const load = () => void client.call("files.trash", {}).then((r) => (setEntries(r.entries), setProposals(r.proposals), setDays(r.erasedAfterDays)), (e: Error) => toast(e.message));
  useEffect(() => {
    load();
    const off = [client.on("deleted", load), client.on("deleteProposals", load)];
    return () => off.forEach((f) => f());
  }, [client]);
  const run = (p: Promise<unknown>, done: string) => {
    setBusy(true);
    void p.then(() => toast(done), (e: Error) => toast(e.message)).finally(() => (setBusy(false), load()));
  };
  return (
    <div className="help-back" onClick={onClose}>
      <div className="help trash" role="dialog" aria-label="Trash" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Escape" && onClose()}>
        <div className="help-head">
          <strong>Trash</strong>
          <button className="close" onClick={onClose} aria-label="Close">×</button>
        </div>
        {/* Not before the answer is there: what it says of erasing must be right from the start. */}
        {entries && <p className="muted">{days
          ? `Deleted files and folders wait here until you restore them. This knowledge base is private, so after ${days} days they are erased for good, except what something here still uses.`
          : "Deleted files and folders wait here (in the knowledge base's _kb/local/trash) until restored; nothing is removed for good from Zhinü."}</p>}
        {proposals.length > 0 && (
          <section aria-label="Proposed deletes">
            <div className="menu-label">Waiting for you: deletes an agent proposed</div>
            {proposals.map((p) => (
              <div key={p.id} className="trash-row">
                <div><b>{p.paths.join(", ")}</b> <span className="muted">· {p.by}{p.onBehalfOf ? ` for ${p.onBehalfOf}` : ""} · {when(p.at)}</span></div>
                {p.why && <div className="muted">“{p.why}”</div>}
                <div className="muted trash-report">{p.report.text}</div>
                <button className="mini primary" disabled={busy} onClick={() => run(client.call("files.decideDelete", { id: p.id, decision: "accepted" }), `Deleted ${p.paths.join(", ")} (in the trash).`)}>Keep (delete)</button>{" "}
                <button className="mini" disabled={busy} onClick={() => run(client.call("files.decideDelete", { id: p.id, decision: "rejected" }), "Dropped: nothing was deleted.")}>Drop</button>
              </div>
            ))}
          </section>
        )}
        {!entries ? <p className="muted">Loading…</p> : !entries.length ? <p className="muted">The trash is empty.</p> : (
          <section aria-label="Deleted">
            {entries.map((e) => (
              <div key={e.id} className="trash-row">
                <div><b>{e.paths.join(", ")}</b> <span className="muted">· {e.by}{e.origin === "ai" ? " (AI)" : ""}{e.decidedBy ? `, kept by ${e.decidedBy.by}` : ""} · {when(e.at)}</span></div>
                {e.why && <div className="muted">“{e.why}”</div>}
                {days !== undefined && <div>{goes(e.at, days)}</div>}
                {!!e.links?.filter((l) => l.via === "link").length && <div className="muted">{e.links.filter((l) => l.via === "link").length} link(s) to it are broken while it's here (kb check lists them).</div>}
                <button className="mini" disabled={busy} onClick={() => run(client.call("files.restore", { id: e.id }), `Restored ${e.paths.join(", ")}.`)}>Restore</button>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
