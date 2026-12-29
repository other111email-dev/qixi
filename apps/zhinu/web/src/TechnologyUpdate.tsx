/**
 * "Zhinü ships a newer version, review it" (D0466, batch 25 c5): above a seeded technology copy
 * (`technologies/<id>/technology.json`, Qixi Q0010; `technologies/<id>.tech.json` before, D0449) opened from Files, a line when Zhinü ships a newer or changed version.
 * Review shows what taking it would change, rule by rule (layout.technology.update); Take it makes the copy Zhinü's
 * file, whole. Shown only with the Layout add-on on (D0127) and for a role that can edit; nothing for other files.
 */
import type { TechnologyUpdateAnswer } from "@zhinu/core";
import { useEffect, useState } from "react";
import { useZhinu } from "./context.tsx";
import { can } from "./role.ts";
import { toast } from "./table/TableView.tsx";

/** The technology id of a workspace path that is a technology file in technologies/, else undefined. */
export const techIdOfPath = (path: string): string | undefined => /^technologies\/([^/]+)\/technology\.json$/.exec(path)?.[1] ?? /^technologies\/([^/]+)\.tech\.json$/.exec(path)?.[1];

export function TechnologyUpdate({ path }: { path: string }) {
  const z = useZhinu();
  const client = z.src.client;
  const id = techIdOfPath(path);
  const on = !!client && !!id && z.has("layout") && can(client, "edit_design");
  const [offer, setOffer] = useState<{ version: number; newer?: number; edited: boolean } | undefined>();
  const [review, setReview] = useState<TechnologyUpdateAnswer | undefined>();
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    if (!on) return;
    let live = true;
    setOffer(undefined);
    setReview(undefined);
    client!.call("layout.technology.list", {}).then((r) => {
      const t = r.technologies.find((x) => x.id === id && x.where === "kb");
      if (live && t?.shipped?.differs) setOffer({ version: t.shipped.version, ...(t.shipped.newer ? { newer: t.shipped.newer } : {}), edited: t.shipped.edited });
    }, () => undefined);
    return () => {
      live = false;
    };
  }, [on, client, id, seen]);
  if (!on || !offer) return null;
  const run = (take: boolean) => {
    setBusy(true);
    client!.call("layout.technology.update", { id: id!, ...(take ? { take: true, ...(review?.edited ? { replaceEdits: true } : {}) } : {}) }).then(
      (r) => {
        setBusy(false);
        if (!take) return setReview(r);
        toast(r.text);
        setSeen((n) => n + 1);
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message);
      },
    );
  };
  const words = offer.newer ? `Zhinü ships v${offer.newer} of this technology; this copy is from v${offer.version}` : `Zhinü's shipped file has changed since this copy was made (v${offer.version})`;
  return (
    <div className="file-note tech-update" role="note" aria-label="Newer technology">
      {words}{offer.edited ? ", and it was edited here" : ""}.{" "}
      {!review && <button className="mini" disabled={busy} onClick={() => run(false)}>Review</button>}
      {review && (
        <>
          <ul className="tech-update-changes" aria-label="What taking it changes">
            {review.changes.length ? review.changes.map((c) => <li key={`${c.part}:${c.id}`}><b>{c.change}</b> {c.text}</li>) : <li>Nothing in the rules or layers.</li>}
          </ul>
          {review.edited && <div>Taking it replaces the edits made here (the copy as it is is kept in _kb/local/migrations/).</div>}
          <div>Boards keep their own copy of the technology they were made in.</div>
          <button className="mini primary" disabled={busy} onClick={() => run(true)}>Take v{review.to}</button>{" "}
          <button className="mini" disabled={busy} onClick={() => setReview(undefined)}>Not now</button>
        </>
      )}
    </div>
  );
}
