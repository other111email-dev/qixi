/**
 * Faults (PLAN §5.19, D0117): the design's fault library as an FMEA table
 * (sortable by RPN or severity), coverage gaps, ambiguity groups with the
 * test points that would split them, and a CSV export. Selecting a row
 * highlights its parts and nets on the schematic (session overlays, through
 * the command API). Plain code, no AI (D0009); generation runs on the server.
 *
 * For engineers who have never met FMEA (batch 3 item 14, Ben 2026-11-22:
 * "keep the standard terms … it's just that initial hump to get past"): a
 * short intro until dismissed (or while there is nothing generated), with Ask
 * "What is this window for?", the standard terms kept with a plain line on
 * hover over each tab and column, and Ask on every row.
 */
import { said } from "@zhinu/core/words";
import { type DiagnosisContext, FAULT_RULES, FMEA_TERMS, refIndex } from "@zhinu/core";
import { useEffect, useMemo, useState } from "react";
import { useZhinu } from "../context.tsx";
import { FmeaTableView, highlightFault, useFmea, useModelChosen } from "../table/sources/fmea.tsx";
import { openTab } from "../workbench/tabs.ts";
import { TechnicianAnswers } from "./TechnicianAnswers.tsx";
import "./bench.css";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
type Tab = "fmea" | "gaps" | "ambiguity" | "damage";
const TAB_TERM: Record<Tab, string> = { fmea: "FMEA", gaps: "Coverage gaps", ambiguity: "Ambiguity", damage: "Damage" };

/** Whether the person closed the intro (this browser only; it comes back while nothing is generated). */
const INTRO_KEY = "zhinu.faults.intro.closed";
const introClosed = () => {
  try {
    return localStorage.getItem(INTRO_KEY) === "1";
  } catch {
    return false;
  }
};
const closeIntro = () => {
  try {
    localStorage.setItem(INTRO_KEY, "1");
  } catch {
    // private window: it just shows again next time
  }
};

const WINDOW_QUESTION = "What is the Faults window in Zhinü for? Explain FMEA (failure mode and effects analysis) to an electronics engineer who has never used it: what a row is, what severity, occurrence, detection and RPN mean, what coverage gaps, ambiguity groups and secondary damage are, and how I'd use this window to find blind spots in my tests before layout and to debug a board that doesn't work. Zhinü's rows come from a DC solve of the circuit around each part or from these rules: " + FAULT_RULES.map((r) => `${r.id} (${r.text})`).join("; ");

/** The window in a few lines, until closed; Ask explains the rest (or, with no model, the terms show here). */
function Intro({ onClose, ask }: { onClose?: () => void; ask: (q: string) => Promise<boolean> }) {
  const [more, setMore] = useState(false);
  return (
    <div className="fault-intro" role="note" aria-label="What is this window for?">
      <p>Zhinü imagines each part failing one way at a time and works out what you'd measure. Use it to find blind spots in your tests before layout, and to debug a board that doesn't work. Ask on any row to learn more.</p>
      <div className="row">
        <button className="mini" onClick={() => void ask(WINDOW_QUESTION).then((sent) => !sent && setMore(true))} title="Ask the chat (with no model chosen, the terms show here)" aria-expanded={more}>Ask: What is this window for?</button>
        {onClose && <button className="mini" onClick={onClose} title="Hide this; hover over a tab or a column for what it means">Got it</button>}
      </div>
      {more && (
        <dl className="fault-terms" aria-label="FMEA terms">
          {(["FMEA", "S", "O", "D", "RPN", "Coverage gaps", "Ambiguity", "Damage", "Method", "From"] as const).map((k) => <div key={k}><dt>{k === "S" ? "Severity (S)" : k === "O" ? "Occurrence (O)" : k === "D" ? "Detection (D)" : said(k)}</dt><dd>{FMEA_TERMS[k]}</dd></div>)}
        </dl>
      )}
    </div>
  );
}

export function FaultsPanel() {
  const z = useZhinu();
  const client = z.src.client;
  const fm = useFmea();
  const { report, stale, none, error, context, setContext } = fm;
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("fmea");
  const [picked, setPicked] = useState<string>();
  const [intro, setIntro] = useState(() => !introClosed());
  const model = useModelChosen(client);
  useEffect(() => fm.setGapsOnly(tab === "gaps"), [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const refs = useMemo(() => (z.project ? refIndex(z.project) : new Map<string, { uuid: string; path: string }>()), [z.project]);

  const generate = (full: boolean) => {
    if (!client) return;
    setBusy(true);
    client.call("faults.generate", full ? { full } : {}).then((r) => {
      toast(`Fault library: ${r.rows} rows (${r.stats.regenerated} regenerated, ${r.stats.kept} kept) in ${(r.stats.ms / 1000).toFixed(1)} s`);
      fm.refresh();
    }, (e: Error) => toast(e.message)).finally(() => setBusy(false));
  };
  /** A row from the ambiguity or damage lists: its part only. */
  const show = (id: string) => {
    setPicked(id);
    const line = report?.table.find((l) => l.id === id) ?? { id, ref: id.split(".")[0]!, refs: [id.split(".")[0]!], nets: [] };
    if (client) highlightFault(client, refs, line);
  };

  if (!client) return <div className="panel-empty">The fault library needs the Qixi server.</div>;
  if (!z.project) return <div className="panel-empty">No cell open.</div>;
  const s = report?.summary;
  const staleCount = stale?.staleRows.length ?? 0;

  return (
    <div className="agents bench faults" aria-label="Faults">
      <section>
        <h3 title={FMEA_TERMS["FMEA"]}>Faults</h3>
        {(intro || !report) && <Intro ask={model.ask} {...(intro ? { onClose: () => (closeIntro(), setIntro(false)) } : {})} />}
        <p className="muted">From a DC solve of the circuit around each part, and rules over the power tree, clocks and resets. Numbers are FITTED estimates; nobody has verified them.</p>
        <div className="row">
          <button className="primary" onClick={() => generate(false)} disabled={busy}>{busy ? "Generating…" : report ? "Update" : "Generate"}</button>
          {report && <button onClick={() => generate(true)} disabled={busy} title="Regenerate every row, not only changed neighbourhoods">Regenerate all</button>}
          {report && <button onClick={() => openTab({ tab: "table", table: "fmea" })} title="The FMEA table in the table viewer, as a tab of its own">Open in table</button>}
          <label>Priors
            <select value={context} onChange={(e) => setContext(e.target.value as DiagnosisContext)} aria-label="Context">
              <option value="bringup">Bring-up</option>
              <option value="production">Production</option>
              <option value="field">Field</option>
            </select>
          </label>
        </div>
        {error && <p className="error-text">{error}</p>}
        {none && <p className="muted">No fault library for this cell yet.</p>}
        {staleCount > 0 && <p className="tag warn">{staleCount} row{staleCount === 1 ? "" : "s"} stale: the cell changed in {(stale!.changed.length + stale!.added.length) || "some"} neighbourhood{stale!.changed.length + stale!.added.length === 1 ? "" : "s"}. Update to regenerate them.</p>}
        {s && (
          <p className="muted" aria-label="Summary">
            {s.rows} rows (<span title="Solved for DC in a small circuit around the part; a row's details say what was solved, and its ngspice deck ↗ opens the circuit (sims/faults/)">{s.simulated} simulated (DC)</span>, {s.rules} rules{s.reasoned ? `, ${s.reasoned} reasoned` : ""}) · {s.gaps} gaps · {s.groups} ambiguity groups · {s.singlePoints} single points · {s.secondary} damage
          </p>
        )}
      </section>
      {z.has("answers") && <TechnicianAnswers />}
      {report && (
        <section>
          <div className="row" role="tablist">
            {(["fmea", "gaps", "ambiguity", "damage"] as Tab[]).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)} title={FMEA_TERMS[TAB_TERM[t]]}>
                {t === "fmea" ? "FMEA" : t === "gaps" ? `Coverage gaps (${s!.gaps})` : t === "ambiguity" ? `Ambiguity (${s!.groups})` : `Damage (${s!.secondary})`}
              </button>
            ))}
          </div>
          {(tab === "fmea" || tab === "gaps") && <FmeaTableView fm={fm} embedded picked={picked} onPick={(l) => setPicked(l?.id)} />}
          {tab === "ambiguity" && (
            <ul className="timeline" aria-label="Ambiguity groups">
              {!report.ambiguity.length && <li className="muted">Every observable fault can be told apart.</li>}
              {report.ambiguity.slice(0, 100).map((g, i) => (
                <li key={i}>
                  {g.rows.slice(0, 8).map((id) => (
                    <button key={id} className="list-button" onClick={() => show(id)}><strong>{id}</strong> </button>
                  ))}
                  {g.rows.length > 8 && <span className="muted">and {g.rows.length - 8} more</span>}
                  <div className="via">{g.testPoints.length ? `Split by: ${g.testPoints.map((t) => `${t.measure === "resistance" ? "ohms at " : "volts at "}${t.net.replace(/^\//, "")} (${t.splits} ways)`).join("; ")}` : "No net tells them apart: add a test or accept the group"}</div>
                </li>
              ))}
            </ul>
          )}
          {tab === "damage" && (
            <ul className="timeline" aria-label="Secondary damage">
              {!report.secondary.length && <li className="muted">No fault is predicted to damage another part.</li>}
              {report.secondary.slice(0, 200).map((d, i) => (
                <li key={i}><button className="list-button" onClick={() => show(d.row)}><strong>{d.row}</strong></button> → <strong>{d.ref}</strong>: {d.reason}</li>
              ))}
            </ul>
          )}
        </section>
      )}
      {report && report.singlePoints.length > 0 && tab === "fmea" && (
        <section>
          <h4 title="Parts one fault of which takes down a rail or damages the board">Single points of failure ({report.singlePoints.length})</h4>
          <ul className="problems">
            {report.singlePoints.slice(0, 20).map((p) => <li key={p.ref} className={p.worst >= 9 ? "error" : "warn"}><strong>{p.ref}</strong>: {p.effect}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
