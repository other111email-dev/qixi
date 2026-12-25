/**
 * The layout review in the board's Checks (D0260, D0093–D0095; e7, D0492): the board checked against the knowledge
 * (decoupling distance, loop area, ground under fast nets, FITTED thresholds); findings on the board and the
 * schematic together (overlays), each with its reasoning. Shown in the Checks card beside DRC and LVS, no longer in
 * the layout's side panel (Layers only, e6). The rules it reads moved to Layout settings… (LayoutSettings.tsx).
 * Plain code, works offline and without AI.
 */
import { type LayoutFinding, type LayoutReview, REVIEW_GROUP, type Project, type SessionClient } from "@zhinu/core";
import { useState } from "react";
import { editor } from "./store.ts";
import { useZhinu } from "../../context.tsx";
import { can } from "../../role.ts";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

const CHECK: Record<LayoutFinding["check"], string> = { decoupling: "Decoupling", width: "Track width", length: "Length", loop: "Switching loop", plane: "Ground plane" };

/** The review, folded, for the Checks card. */
export function LayoutReviewChecks() {
  const z = useZhinu();
  if (!z.project) return null;
  return (
    <details className="layout-details" aria-label="Layout review">
      <summary>Review against the knowledge</summary>
      <ReviewSection project={z.project} client={z.src.client} />
    </details>
  );
}

function ReviewSection({ project, client }: { project: Project; client: SessionClient | undefined }) {
  const [review, setReview] = useState<LayoutReview | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [showOk, setShowOk] = useState(false);
  const shown = Object.values(project.overlays ?? {}).filter((o) => o.group === REVIEW_GROUP && (o.anchor.type === "pad" || o.anchor.type === "boardPoint"));
  const run = () => {
    if (!client) return toast("Reviewing needs the session server (it reads the cell's board)");
    setBusy(true);
    client.call("layout.review", {})
      .then((r) => {
        setReview(r.review);
        const bad = r.review.findings.filter((f) => f.severity !== "ok").length;
        toast(bad ? `${bad} layout finding${bad > 1 ? "s" : ""}, marked on the board and the schematic.` : "Layout review: no findings.");
      }, (e: Error) => toast(e.message))
      .finally(() => setBusy(false));
  };
  const show = (f: LayoutFinding) => {
    // Cross-probe: select it on the schematic and the board (D0067), and bring the board forward.
    const board = "pad" in f.board ? [{ type: "pad" as const, key: f.board.pad }] : [];
    if (client) void client.call("selection.set", { origin: "schematic", anchors: f.schematic ? [f.schematic] : [], board }).catch(() => undefined);
    if ("pad" in f.board) editor.viewer().highlight([f.board.pad]);
    // Marked where it is; the view stays (Q0044); off screen, the edge marker's Go to.
    editor.viewer().reveal(undefined, { show: "pcb" });
  };
  const factText = (u: string) => {
    const f = project.knowledge[u], g = project.groups[u];
    const p = project.provenance[u];
    const who = p ? ` · ${p.origin === "ai" ? "AI" : p.origin} · ${p.verification.level}` : "";
    return f ? `“${f.text}”${who}` : g ? `group “${g.name}” (${g.kind})${who}` : u;
  };
  const bad = review?.findings.filter((f) => f.severity !== "ok") ?? [];
  const ok = review?.findings.filter((f) => f.severity === "ok") ?? [];
  return (
    <section aria-label="Layout review">
      <h4>Review <span className="muted">{review ? `(${bad.length})` : ""}</span></h4>
      <p className="muted">
        The routed board (the cell's .kicad_pcb) against the knowledge: decoupling caps by their IC's pins, track widths for current, length limits, switching loop area, ground under fast nets. KiCad's DRC checks clearances with the exported rules. Thresholds marked FITTED are rules of thumb.
      </p>
      <div className="rv-actions">
        {client && can(client, "annotate") && <button className="mini" onClick={run} disabled={busy}>{review || shown.length ? "Review again" : "Review the board"}</button>}
        {review && <span className="muted" role="status">Checked: {review.checked.length ? review.checked.join(", ") : "nothing the knowledge covers"}</span>}
      </div>
      {review && review.mismatch > 0 && <div className="lay-warn">⚠ Board and schematic differ in {review.mismatch} place{review.mismatch > 1 ? "s" : ""} (another revision?): findings may be off.</div>}
      {bad.map((f) => (
        <div key={f.id} className={`rv lay-finding lay-${f.severity}`} data-finding={f.id}>
          <div className="rv-head">
            <span className="rv-kind">{CHECK[f.check]}</span>
            <span className={`lay-sev lay-sev-${f.severity}`}>{f.severity === "error" ? "error" : "warning"}</span>
            <button className="mini" onClick={() => show(f)}>Show</button>
            <button className="mini" onClick={() => setOpen((o) => ({ ...o, [f.id]: !o[f.id] }))} aria-expanded={!!open[f.id]}>{open[f.id] ? "Less" : "Why?"}</button>
          </div>
          <div className="rv-title">{f.title}</div>
          {open[f.id] && <div className="lay-why">{f.explain}</div>}
          {f.from.map((u) => <div key={u} className="lay-fact muted">from {factText(u)}</div>)}
        </div>
      ))}
      {review && !bad.length && <p className="rel-ok" role="status">No findings.</p>}
      {ok.length > 0 && (
        <details className="lay-rest" open={showOk} onToggle={(e) => setShowOk((e.target as HTMLDetailsElement).open)}>
          <summary>{ok.length} fine</summary>
          {ok.map((f) => <div key={f.id} className="lay-fact">{f.title}</div>)}
        </details>
      )}
      {!review && shown.length > 0 && (
        <>
          <p className="muted">{shown.length} finding{shown.length > 1 ? "s" : ""} from the last review are on the board and the schematic.</p>
          {shown.map((o) => <div key={o.uuid} className="lay-fact"><strong>{o.label}</strong> <span>{o.text?.split(". ")[0]}</span></div>)}
        </>
      )}
    </section>
  );
}
