/**
 * The datasheet pane's Footprint tab (D0242, D0244, D0245): the package
 * drawing's dimensions (each one shows its place in the PDF; fixed by hand,
 * or disputed with evidence), the footprint generated from them, drawn beside
 * KiCad's and any footprint the person brings (JLC's, EasyEDA's: exported by
 * them, D0246), the differences listed, and Keep / Drop for the person.
 * Everything goes through the session's commands (D0004).
 */
import { useEffect, useState } from "react";
import type { ComparePad, CrossSide, DatasheetDoc, DatasheetOp, DerivedItem, DsRef, FootprintProposal } from "@zhinu/core";
import { useZhinu } from "../context.tsx";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

/** Pads drawn to scale in one box (mm, y down), ours filled, theirs outlined on top. */
function PadsView({ ours, theirs, label }: { ours: ComparePad[]; theirs?: ComparePad[]; label: string }) {
  const all = [...ours, ...(theirs ?? [])];
  const xs = all.flatMap((p) => [p.x - p.w / 2, p.x + p.w / 2]), ys = all.flatMap((p) => [p.y - p.h / 2, p.y + p.h / 2]);
  const m = 0.4, x0 = Math.min(...xs) - m, y0 = Math.min(...ys) - m, w = Math.max(...xs) + m - x0, h = Math.max(...ys) + m - y0;
  return (
    <figure className="fp-view" aria-label={label}>
      <svg viewBox={`${x0} ${y0} ${w} ${h}`} role="img">
        <line x1={x0} y1={0} x2={x0 + w} y2={0} className="fp-axis" />
        <line x1={0} y1={y0} x2={0} y2={y0 + h} className="fp-axis" />
        {ours.map((p, i) => <rect key={`o${i}`} x={p.x - p.w / 2} y={p.y - p.h / 2} width={p.w} height={p.h} className={`fp-ours${p.number === "1" ? " fp-pin1" : ""}`}><title>{`ours ${p.number || "paste"}: ${p.w} × ${p.h} at ${p.x}, ${p.y}`}</title></rect>)}
        {theirs?.map((p, i) => <rect key={`t${i}`} x={p.x - p.w / 2} y={p.y - p.h / 2} width={p.w} height={p.h} className="fp-theirs"><title>{`theirs ${p.number}: ${p.w} × ${p.h} at ${p.x}, ${p.y}`}</title></rect>)}
      </svg>
      <figcaption className="muted">{label}</figcaption>
    </figure>
  );
}

export function DatasheetFootprint({ doc, edit, show }: { doc: DatasheetDoc; edit: (ops: DatasheetOp[]) => Promise<void>; show: (ref: DsRef) => void }) {
  const z = useZhinu();
  const client = z.src.client;
  const [drawing, setDrawing] = useState(doc.drawings[0]?.id ?? "");
  const [proposal, setProposal] = useState<FootprintProposal>();
  const [derived, setDerived] = useState<DerivedItem[]>([]);
  const [side, setSide] = useState(0);
  const [busy, setBusy] = useState(false);
  const [bring, setBring] = useState("jlc");
  const dr = doc.drawings.find((d) => d.id === drawing);
  const mpn = doc.part.mpn;

  useEffect(() => {
    if (!client) return;
    void client.call("datasheet.footprint.list", {}).then((r) => setProposal((p) => p ?? r.proposals.find((x) => x.mpn === mpn && x.status === "proposed")));
    void client.call("datasheet.derived", { mpn }).then((r) => setDerived(r.items), () => undefined);
  }, [client, mpn, doc]);

  const run = async <T,>(f: () => Promise<T>) => {
    setBusy(true);
    try {
      return await f();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const generate = () => run(async () => setProposal((await client!.call("datasheet.footprint.propose", { mpn, drawing })).proposal));
  const decide = (keep: boolean) => run(async () => {
    const r = await client!.call("datasheet.footprint.decide", { name: proposal!.name, keep });
    setProposal(r.proposal);
    toast(keep ? `Kept ${r.libId} into the cell's footprint library` : `Dropped ${r.proposal.name}`);
  });
  const compareFile = (file: File) => run(async () => {
    const text = await file.text();
    setProposal((await client!.call("datasheet.footprint.crossCheck", { name: proposal!.name, others: [{ source: bring, name: file.name, text }] })).proposal);
  });
  const dispute = (target: string, printed: string) => {
    const claim = prompt(`What's wrong with ${target.replace(/^dims\//, "")} (printed ${printed || "empty"})?`);
    if (!claim) return;
    const correction = prompt("What should it be? (leave empty if unknown)") ?? "";
    const kind = (prompt("Evidence: revision, errata, measurement or other", "measurement") ?? "other") as "revision" | "errata" | "measurement" | "other";
    const text = prompt("The evidence (errata number, measurement, revision…)") ?? "";
    void edit([{ op: "dispute", target, claim, evidence: { kind: ["revision", "errata", "measurement"].includes(kind) ? kind : "other", text }, ...(correction ? { correction } : {}) }]);
  };

  if (!doc.drawings.length) return <div className="muted">No package drawing was read from this PDF. Ask an agent that can see the page to enter its dimensions (datasheet_edit addDrawing / setDim), or add them in the chat.</div>;
  const sides: CrossSide[] = proposal?.crossCheck?.sides ?? [];
  const cur = sides[side];
  const ours = proposal ? [...proposal.footprint.pads, ...proposal.footprint.paste].map((p) => ({ number: p.number, x: p.x, y: p.y, w: p.w, h: p.h })) : [];
  const stale = derived.filter((d) => d.kind === "footprint" && d.state.state !== "current");
  const openOn = (target: string) => doc.disputes.filter((x) => x.target === target && x.status === "open");

  return (
    <div className="ds-fp">
      <div>
        Drawing{" "}
        <select value={drawing} onChange={(e) => setDrawing(e.target.value)} aria-label="Package drawing">
          {doc.drawings.map((d) => <option key={d.id} value={d.id}>{d.package} ({d.id}{d.page ? `, p${d.page}` : ""})</option>)}
        </select>{" "}
        <button className="primary" disabled={busy || !z.project} onClick={() => void generate()} title={z.project ? "Generate the footprint from these dimensions (IPC-7351B, or the datasheet's land pattern)" : "Open a cell first: the footprint goes into its library"}>Generate footprint</button>
        {doc.source.revision && <span className="muted"> · revision {doc.source.revision}{doc.revisions.length ? ` (was ${doc.revisions.map((r) => r.revision ?? r.name).join(", ")})` : ""}</span>}
      </div>
      {stale.length > 0 && (
        <ul className="ds-checks" aria-label="Out of date">
          {stale.map((d) => <li key={d.name} className="warn">! {d.name}: {d.state.state === "disputed" ? "disputed" : "out of date"}: {d.state.why.join("; ")}</li>)}
        </ul>
      )}
      {dr && (
        <table className="ds-table" aria-label="Package dimensions">
          <thead><tr><th>Dim</th><th>Min</th><th>Nom</th><th>Max</th><th>Page</th><th></th></tr></thead>
          <tbody>
            {dr.dims.map((x) => (
              <tr key={x.id} onClick={() => x.ref && show(x.ref)} title="Show it in the PDF" className={openOn(`dims/${x.id}.max`).length + openOn(`dims/${x.id}.min`).length + openOn(`dims/${x.id}.nom`).length ? "warn" : ""}>
                <td>{x.symbol}</td><td>{x.min}</td><td>{x.nom}</td><td>{x.max}</td><td className="muted">{x.ref ? `p${x.ref.page}` : ""}{x.by.kind !== "extracted" ? ` · ${x.by.kind}` : ""}{x.checked ? " · ✓" : ""}</td>
                <td><button className="mini" onClick={(e) => (e.stopPropagation(), dispute(`dims/${x.id}.max`, x.max))} title="The datasheet is wrong here: record why, with the correction">Dispute</button></td>
              </tr>
            ))}
            {dr.land.map((x) => (
              <tr key={x.id} onClick={() => x.ref && show(x.ref)}>
                <td>{x.symbol} <span className="muted">(land)</span></td><td colSpan={3}>{x.value}</td><td className="muted">{x.ref ? `p${x.ref.page}` : ""}</td>
                <td><button className="mini" onClick={(e) => (e.stopPropagation(), dispute(`land/${x.id}.value`, x.value))}>Dispute</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {doc.disputes.length > 0 && (
        <ul className="ds-checks" aria-label="Disputes">
          {doc.disputes.map((x) => (
            <li key={x.id} className={x.status === "open" ? "warn" : ""}>
              {x.id} {x.target.replace(/^\w+\//, "")}: {x.claim} ({x.evidence.kind}{x.evidence.text ? `: ${x.evidence.text}` : ""}){x.correction !== undefined ? ` · ${x.printed || "?"} → ${x.correction}` : ""} · {x.status}{x.fixedIn ? ` · fixed in ${x.fixedIn}` : ""}
              {x.status === "open" && <> <button className="mini" onClick={() => void edit([{ op: "decideDispute", id: x.id, accept: true }])}>Accept</button> <button className="mini" onClick={() => void edit([{ op: "decideDispute", id: x.id, accept: false }])}>Reject</button></>}
            </li>
          ))}
        </ul>
      )}
      {proposal && (
        <>
          <div><strong>{proposal.libId}</strong> <span className="muted">{proposal.footprint.ipcClass} · {proposal.footprint.density} · {proposal.footprint.pads.length} pads · {proposal.status} · {proposal.verification} · by {proposal.proposedBy}</span></div>
          <ul className="ds-checks">
            {proposal.checks.map((c) => <li key={c.id} className={c.ok ? "" : c.level === "error" ? "bad" : "warn"}>{c.ok ? "✓" : c.level === "error" ? "✗" : "!"} {c.message}</li>)}
          </ul>
          <div className="ds-tabs" aria-label="Compare with">
            {sides.map((s, i) => <button key={`${s.source}${i}`} className={`chip${i === side ? " on" : ""}`} disabled={!s.available} title={s.available ? s.summary : s.why} onClick={() => setSide(i)}>{s.source}{s.available ? "" : " (not here)"}</button>)}
          </div>
          <div className="fp-pair">
            <PadsView ours={ours} label="Ours, from the datasheet" />
            {cur?.available && <PadsView ours={ours} {...(cur.pads ? { theirs: cur.pads } : {})} label={`Over ${cur.name}${cur.rotation ? ` (turned ${cur.rotation}°)` : ""}`} />}
          </div>
          {cur && (
            <div>
              <div className={cur.available && !cur.differences.length ? "" : "muted"}>{cur.name}: {cur.available ? cur.summary : cur.why}</div>
              {cur.differences.length > 0 && (
                <table className="ds-table" aria-label="Differences">
                  <thead><tr><th>What</th><th>Pad</th><th>Ours</th><th>Theirs</th><th>Δ</th></tr></thead>
                  <tbody>{cur.differences.map((d, i) => <tr key={i} className={d.level === "error" ? "bad" : d.level === "warning" ? "warn" : ""} title={d.message}><td>{d.what}</td><td>{d.pad ?? ""}</td><td>{d.ours ?? ""}</td><td>{d.theirs ?? ""}</td><td>{d.delta ?? ""}</td></tr>)}</tbody>
                </table>
              )}
            </div>
          )}
          <div>
            Compare with a footprint you exported{" "}
            <select value={bring} onChange={(e) => setBring(e.target.value)} aria-label="Where it's from">
              {["jlc", "easyeda", "digikey", "snapeda", "file"].map((s) => <option key={s}>{s}</option>)}
            </select>{" "}
            <input type="file" accept=".kicad_mod" aria-label="Footprint file" disabled={busy} onChange={(e) => e.target.files?.[0] && void compareFile(e.target.files[0])} />
          </div>
          <table className="ds-table" aria-label="Where each number came from">
            <thead><tr><th>Number</th><th>mm</th><th>How</th><th>From</th></tr></thead>
            <tbody>
              {proposal.footprint.trace.map((t, i) => (
                <tr key={i} title={t.formula ?? ""} onClick={() => { const r = t.from.find((f) => f.ref)?.ref; if (r) show(r); }}>
                  <td>{t.what}</td><td>{t.value}</td><td>{t.how}</td><td className="muted">{t.from.map((f) => `${f.symbol}${f.ref ? ` p${f.ref.page}` : ""}`).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {proposal.status === "proposed" && (
            <div className="ds-decide">
              <button className="primary" disabled={busy || proposal.checks.some((c) => !c.ok && c.level === "error")} onClick={() => void decide(true)} title="Write it into the cell's footprint library (Zhinu_Datasheet.pretty); a symbol drawn from this datasheet then takes it">Keep</button>{" "}
              <button className="mini" disabled={busy} onClick={() => void decide(false)}>Drop</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
