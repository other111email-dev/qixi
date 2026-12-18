/**
 * "Points here" for a file of the knowledge base (D0120): the other nodes and
 * designs that link to or mention it, each one clickable. Under the file in the
 * viewer, collapsed to one line until there is something to show.
 */
import type { KbAbout } from "@zhinu/core";
import { useEffect, useState } from "react";
import { useZhinu } from "./context.tsx";

/** How many "points here" lines show before "N more" (D0210). */
const POINTS_FEW = 3;

export function PointsHere({ path }: { path: string }) {
  const z = useZhinu();
  const client = z.src.client;
  const [list, setList] = useState<KbAbout["pointsHere"]>();
  const [shut, setShut] = useState(false);
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (!client) return;
    let live = true;
    setList(undefined);
    client.call("kb.pointsHere", { path }).then((r) => live && setList(r.pointsHere), () => live && setList([]));
    return () => {
      live = false;
    };
  }, [client, path]);
  if (!client || !list) return null;
  return (
    <section className="points-here" aria-label="Points here">
      <button className="points-head" onClick={() => setShut(!shut)} aria-expanded={!shut}>
        Points here · {list.length}
      </button>
      {!shut && !list.length && <p className="muted">Nothing else in the knowledge base links to or mentions this file.</p>}
      {!shut &&
        (all ? list : list.slice(0, POINTS_FEW)).map((p) => (
          <button key={`${p.from.id}|${p.rel}|${p.text ?? ""}`} className="kb-item" onClick={() => z.openFile(`disk:workspace:${p.from.path}`)} title={`${p.from.path}: ${p.via === "mention" ? `mentions "${p.text}"` : p.rel}`}>
            {p.from.title} <span className="muted">{p.via === "mention" ? `mentions ${p.text}` : p.rel}</span>
          </button>
        ))}
      {!shut && list.length > POINTS_FEW && (
        <button className="link kb-more" onClick={() => setAll(!all)}>{all ? "fewer" : `${list.length - POINTS_FEW} more`}</button>
      )}
    </section>
  );
}
