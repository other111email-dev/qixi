/**
 * Merge conflicts as a Before / After choice (Qixi Q0011): a git merge of the knowledge base that both sides changed
 * the same field in leaves a conflict record in the cell's `.jsonl` file instead of `<<<<<<<`. This card shows them
 * one at a time on the proposals card (one look, D0162): **Before** is yours (what the file holds now), **After** is
 * the other side's. Holding Before / After shows each field's value in the list; "Use After" takes theirs, "Use
 * Before" keeps yours (`kb.conflicts.resolve`, the command agents use too). The sheet itself draws the file as it is;
 * a view that can draw the After side hooks `compare` (F1–F3, the formats' own previews).
 */
import { type KbConflictInfo, type SessionClient } from "@zhinu/core";
import { useCallback, useEffect, useState } from "react";
import { ProposalCard } from "./ProposalCard.tsx";
import type { Compare } from "./proposal-view.ts";

const show = (v: unknown) => (v === undefined ? "(none)" : typeof v === "string" ? v : JSON.stringify(v));
const fieldName = (path: string[]) => (path.length ? path.join(".") : "the whole object");

/** The open conflicts in one cell, refreshed when the cell changes and after each decision. */
export function useConflicts(client: SessionClient | undefined, cell: string | undefined) {
  const [list, setList] = useState<KbConflictInfo[]>([]);
  const refresh = useCallback(() => {
    if (!client || !cell) return void setList([]);
    client.call("kb.conflicts", { cell }).then((r) => setList(r.conflicts), () => setList([]));
  }, [client, cell]);
  useEffect(refresh, [refresh]);
  return { list, refresh };
}

export function ConflictCard({ client, cell, mayDecide, describe }: {
  client: SessionClient | undefined;
  cell: string | undefined;
  /** The person may change the cell (edit_design). */
  mayDecide: boolean;
  /** How to name an object for people (R1 for a part's id); default: its id. */
  describe?(about: string): string;
}) {
  const { list, refresh } = useConflicts(client, cell);
  const [compare, setCompare] = useState<Compare>(undefined);
  const [hot, setHot] = useState<string>();
  const [hidden, setHidden] = useState(false);
  if (!list.length) return null;
  const c = list[0]!;
  const name = c.about === "#header" ? "the file's settings" : describe?.(c.about) ?? c.about;
  const decide = (take: "before" | "after") =>
    client?.call("kb.conflicts.resolve", { file: c.file, id: c.id, take }).then(
      () => (setCompare(undefined), refresh()),
      (e: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: e.message })),
    );
  return (
    <ProposalCard
      count={list.length}
      hidden={hidden}
      onHide={() => setHidden(true)}
      onShow={() => setHidden(false)}
      title={<>A merge changed {name} on both sides{list.length > 1 ? ` (1 of ${list.length})` : ""}</>}
      titleTip={`${c.file}: Before is yours, After is the other side's${c.by ? ` (merged by ${c.by})` : ""}. Choose one; nothing is lost until you do.`}
      what="the values"
      compare={compare}
      setCompare={setCompare}
      beforeKeys="hold"
      afterKeys="hold"
      {...(mayDecide ? { onKeep: () => void decide("after"), onDrop: () => void decide("before"), keepLabel: "Use After", dropLabel: "Use Before" } : {})}
      hint={<>· Before: yours · After: theirs</>}
      lines={c.fields.map((f, i) => ({
        key: `${i}`,
        text: <><b>{fieldName(f.path)}</b>: {compare === "after" ? show(f.theirs) : compare === "before" ? show(f.ours) : <>{show(f.ours)} <span className="muted">→</span> {show(f.theirs)}</>}</>,
        title: `was ${show(f.base)}`,
      }))}
      hot={hot}
      setHot={setHot}
      listTip="see the values"
    />
  );
}
