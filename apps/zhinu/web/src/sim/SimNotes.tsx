/**
 * Simulate's notes about the circuit (D0158, amending D0124 point 5 and 7's
 * wording): one short line per kind ("U1, Y1 use stand-in models Ask"),
 * names still linking to the schematic. Ask sends a prepared question with
 * the details to the chat, so the long explanation comes from there; with no
 * model chosen it shows the details in place instead (works without AI, D0009).
 */
import { isStop, isUnsourcedText, limitLines, type LimitReport, limitSummary, limitText, type SimNetlistInfo } from "@zhinu/core";
import { type ReactNode, useState } from "react";
import { showOnSchematic } from "../show.ts";

type Info = Pick<SimNetlistInfo, "missing" | "loops" | "ties"> & { pinChecks: NonNullable<SimNetlistInfo["pinChecks"]> };

interface Props {
  /** "sims/main.cir": named in the questions. */
  sim: string;
  /** Stand-ins in use: what they stand for → parts. */
  stand: Map<string, string[]>;
  /** Parts whose stand-in Zhinü added on its own. */
  auto: Set<string>;
  missing: Info["missing"];
  loops: Info["loops"];
  ties: Info["ties"];
  /** How each part's model ports meet its symbol's pins (g2): one short line per part. Their text is left out of `warnings`. */
  pinChecks?: Info["pinChecks"];
  /** Other notes from the netlist and the last run. */
  warnings: string[];
  /** The shown run against the limits in the parts' datasheet records (D0599), and a run that goes on past the first one. */
  limits?: LimitReport | undefined;
  runOn?: (() => void) | undefined;
  /** A run happened (Run adds the stand-ins that fit). */
  ran: boolean;
  hasModel: boolean;
  /** Send the question to the chat; false when no model is chosen (the details show here instead). */
  ask: (question: string) => Promise<boolean>;
  /** Part names as links to the schematic. */
  list: (refs: string[]) => ReactNode;
}

const ohms = (o: string) => `${o.replace(/([0-9.])([a-zA-Z]+)$/, "$1 $2").replace(/ meg$/i, " M")}Ω`;
const NetLink = ({ name }: { name: string }) => (
  <button className="link" title="Show this net on the schematic" aria-label={`${name}: show it on the schematic`} onClick={() => showOnSchematic({ type: "net", name })}>{name}</button>
);
const nets = (names: string[]) => names.map((n, i) => <span key={n}>{i ? ", " : ""}<NetLink name={n} /></span>);
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** One note: a short line, Ask, and the details (in place when there is no model, or when its count is clicked). */
function Note({ label, children, details, question, hasModel, ask, error }: { label: string; children: (toggle: () => void) => ReactNode; details: ReactNode; question: string; hasModel: boolean; ask: Props["ask"]; error?: boolean }) {
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen((o) => !o);
  return (
    <div className={`sim-note ${error ? "sim-error" : "sim-warn"}`} role="note" aria-label={label}>
      <span>{children(toggle)}</span>{" "}
      <button
        className="mini"
        onClick={() => void ask(question).then((sent) => !sent && setOpen(true))}
        title={hasModel ? "Ask the chat about this: it gets the details (which parts, which nets) and explains" : "Show the details here (choose a model in the chat to ask it instead)"}
        aria-expanded={hasModel ? undefined : open}
      >
        Ask
      </button>
      {open && <div className="sim-note-details" aria-label={`${label}: details`}>{details}</div>}
    </div>
  );
}

/** Every run says it: what went past a datasheet limit, or that nothing compared did, and behind its link what wasn't compared (D0599). */
function LimitNote({ sim, r, runOn, hasModel, ask }: { sim: string; r: LimitReport; runOn?: (() => void) | undefined; hasModel: boolean; ask: Props["ask"] }) {
  const first = r.findings.find(isStop) ?? r.findings[0];
  const lines = limitLines(r, r.findings.length);
  return (
    <Note
      label="Datasheet limits"
      error={!!first && first.sure === "passed" && !first.settling}
      hasModel={hasModel} ask={ask}
      question={`Simulating ${sim}, Qixi compared the run with the limits in the parts' datasheet records:\n${lines.join("\n")}\nWhat does this mean for the circuit, and what should I change?`}
      details={<ul className="sim-lines">{lines.slice(1).map((l, i) => <li key={i}>{l.replace(/^- /, "")}</li>)}</ul>}
    >
      {(toggle) => (
        <>
          {first ? limitText(first) : limitSummary(r)}{" "}
          <button className="link" onClick={toggle} title="Every limit passed, and the parts that weren't compared, with why">{r.findings.length > 1 ? `All ${r.findings.length}, and what wasn't checked` : "What wasn't checked"}</button>
          {runOn && r.mode === "stop" && r.findings.some(isStop) && <>{" · "}<button className="link" onClick={runOn} title="The results stop here. Run again without stopping, to see what else would be hit; what comes after the first limit can't be trusted">Run on past it</button></>}
        </>
      )}
    </Note>
  );
}

export function SimNotes({ sim, stand, auto, missing, loops, ties, pinChecks = [], warnings: allWarnings, limits, runOn, ran, hasModel, ask, list }: Props) {
  const pinTexts = new Set(pinChecks.map((c) => c.text));
  const said = [...new Set(allWarnings)].filter((w) => !pinTexts.has(w));
  const unsourced = said.filter(isUnsourcedText), warnings = said.filter((w) => !isUnsourcedText(w));
  const standRefs = [...stand.values()].flat();
  const tiedNets = ties.flatMap((t) => (t.nets.length ? t.nets : t.pins));
  const shown = 3;
  // A long list of parts would bury the line (Ben, 2026-11-22: "no need list all, just use ... ellipse,
  // user can get more details with ask"): the first few, then "… N more", which opens the details.
  const few = (refs: string[], toggle: () => void) =>
    refs.length <= shown + 1 ? list(refs) : (
      <>{list(refs.slice(0, shown))} <button className="link" onClick={toggle} title="List them all">… {refs.length - shown} more</button></>
    );
  if (!standRefs.length && !missing.length && !loops.length && !ties.length && !pinChecks.length && !said.length && !limits) return null;
  return (
    <section aria-label="Models to check" className="sim-notes">
      {unsourced.map((w) => <div key={w} className="sim-note sim-warn" role="note" aria-label="Supply without a source">{w}</div>)}
      {limits && <LimitNote sim={sim} r={limits} runOn={runOn} hasModel={hasModel} ask={ask} />}
      {loops.map((l) => (
        <Note
          key={l.elements.join()}
          label="Loop of voltage sources"
          error
          hasModel={hasModel} ask={ask}
          question={`In ${sim}, Zhinü found a loop of voltage sources that ngspice can't solve: ${l.text} Elements: ${l.elements.join(", ")}; nets: ${l.nets.join(", ")}. Why is this a problem, and which one should I remove or change?`}
          details={<p>{l.text}</p>}
        >
          {() => <><b>{list(l.parts)}</b> set the same voltage (a loop ngspice can't solve)</>}
        </Note>
      ))}
      {standRefs.length > 0 && (
        <Note
          label="Stand-in models"
          hasModel={hasModel} ask={ask}
          question={`In ${sim}, these parts use stand-in models: ${[...stand.entries()].map(([what, refs]) => `${refs.join(", ")}: ${what}${refs.some((r) => auto.has(r)) ? " (added automatically by Zhinü)" : ""}`).join("; ")}. What does each stand-in assume, could it change the results of this simulation, and how would I check or replace it?`}
          details={
            <p>
              {[...stand.entries()].map(([what, refs], i) => <span key={what}>{i ? "; " : ""}{list(refs)} {refs.length > 1 ? "use" : "uses"} a stand-in ({what}){refs.some((r) => auto.has(r)) ? ", added by Zhinü" : ""}</span>)}
              : you may want to inspect these. Select a part and open Model on its info card to see and change its model.
            </p>
          }
        >
          {(toggle) => <><b>{few(standRefs, toggle)}</b> {plural(standRefs.length, "uses a stand-in model", "use stand-in models")}</>}
        </Note>
      )}
      {missing.length > 0 && (
        <Note
          label="Parts left out"
          hasModel={hasModel} ask={ask}
          question={`In ${sim}, these parts have no model and no stand-in that fits, so they are left out of the simulation: ${missing.map((m) => `${m.ref} (${m.why})`).join("; ")}. Does leaving them out matter for this circuit, and how could I give them a model?`}
          details={<p>No model and no stand-in that fits, so {plural(missing.length, "it is", "they are")} left out{ran ? "" : " (Run adds the stand-ins that fit)"}: {missing.map((m, i) => <span key={m.ref}>{i ? "; " : ""}{list([m.ref])} ({m.why})</span>)}. Give {plural(missing.length, "it", "them")} one in the Inspector if {plural(missing.length, "it matters", "they matter")}, or ask the agent to write a model from the datasheet.</p>}
        >
          {(toggle) => <><b>{few(missing.map((m) => m.ref), toggle)}</b> {plural(missing.length, "has no model, left out", "have no model, left out")}</>}
        </Note>
      )}
      {pinChecks.map((c) => (
        <Note
          key={c.ref}
          label={`Model pins of ${c.ref}`}
          hasModel={hasModel} ask={ask}
          question={`In ${sim}, the model of ${c.ref} doesn't meet its symbol's pins cleanly: ${c.text}. Ports with no pin float on a node of their own (as in KiCad), pins not in the model are left out, and a port matched only by position may be on the wrong pin. Is that right for this part, and how do I fix it (a pin map, Sim.Pins, or another model)?`}
          details={<ul className="sim-lines">
            {c.unconnected.map((u) => <li key={`u${u.port}`}>Model port {u.port} has no pin{u.mapNamed !== undefined ? ` (its map names pin ${u.mapNamed}, which the symbol doesn't have)` : ""}: it floats in the simulation.</li>)}
            {c.unused.map((p) => <li key={`p${p.number}`}>Pin {p.number}{p.name && p.name !== "~" && p.name !== p.number ? ` (${p.name})` : ""} is wired but no model port uses it: left out of the simulation.</li>)}
            {c.guessed.map((g) => <li key={`g${g.port}`}>Port {g.port} is on pin {g.pin}{g.name ? ` (${g.name})` : ""} only by its position: a guess, check it or give a pin map.</li>)}
          </ul>}
        >
          {() => <><b>{list([c.ref])}</b>{c.text.slice(c.ref.length)}</>}
        </Note>
      ))}
      {ties.length > 0 && (
        <Note
          label="No DC path to ground"
          hasModel={hasModel} ask={ask}
          question={`In ${sim}, Zhinü tied these nets to ground through ${ohms(ties[0]!.ohms)} in the simulation only, because they have no DC path to ground: ${ties.map((t) => `${(t.nets.length ? t.nets : t.pins).join(", ")} (${t.element} in circuit.cir; connected pins: ${t.pins.join(", ") || "none"})`).join("; ")}. Why do they have no DC path, does the tie change the results, and should I change the schematic?`}
          details={<ul className="sim-lines">{ties.map((t) => <li key={t.element}>{t.nets.length ? nets(t.nets) : t.pins.join(", ")}: tied to ground through {ohms(t.ohms)} ({t.element} in circuit.cir){t.nets.length && t.pins.length ? `; pins ${t.pins.join(", ")}` : ""}</li>)}</ul>}
        >
          {(toggle) =>
            tiedNets.length <= shown && ties.every((t) => t.nets.length) ? (
              <><b>{nets(tiedNets)}</b> {plural(tiedNets.length, "has", "have")} no DC path, tied to ground through {ohms(ties[0]!.ohms)}</>
            ) : (
              <><button className="link" onClick={toggle} title="List them"><b>{tiedNets.length} {plural(tiedNets.length, "net", "nets")}</b></button> {plural(tiedNets.length, "has", "have")} no DC path, tied to ground through {ohms(ties[0]!.ohms)}</>
            )
          }
        </Note>
      )}
      {warnings.length > 0 && (
        <Note
          label="Other notes"
          hasModel={hasModel} ask={ask}
          question={`Simulating ${sim}, Zhinü noted: ${warnings.map((w) => `“${w}”`).join(" ")} What do these mean for the results, and what should I do about them?`}
          details={<ul className="sim-lines">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
        >
          {(toggle) => <><button className="link" onClick={toggle} title="List them"><b>{warnings.length} {plural(warnings.length, "note", "notes")}</b></button> about the circuit or the run</>}
        </Note>
      )}
    </section>
  );
}
