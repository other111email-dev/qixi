/**
 * Live cards in the chat (D0148), in place of the Bring-up window (D0121's
 * UI): `/bringup SN` puts a step card here, one step at a time, with the
 * expected value and limits, a number field (or a reading from the lab
 * bench), Pass / Fail / Skip and a note. Fail opens the differential
 * diagnosis as the next card, its next measurement asked for the same way.
 * Plain code, no model (hard rule 1); everything is recorded through the
 * session methods as the person (D0004), in `units/<serial>/bringup/` and
 * `units/<serial>/diagnoses/`. Big touch targets: this is used at the bench,
 * often on a phone.
 */
import { useGone } from "@qixi/workbench/reconnect";
import { type BringupRunView, type BringupStep, checkPasses, type DiagnosisView, expectationText, type LabInstrument, type Observable, observableText, type ObservationInput, type OperatingState, type SessionClient } from "@zhinu/core";
import { probeSvg } from "@zhinu/render";
import { useCallback, useEffect, useState } from "react";
import type { ChatCard } from "./chat-unit-commands.ts";
import { openTab } from "./workbench/tabs.ts";

const pct = (p: number) => (p >= 0.995 ? "99 %" : p < 0.01 ? "<1 %" : `${Math.round(p * 100)} %`);
const stateText = (s: OperatingState) => (s === "unpowered" ? "power off" : s === "powered_idle" ? "powered" : "running");
const needsScope = (o: Observable) => o.type === "waveform";
const canRead = (o: Observable) => o.type === "dc_voltage" || o.type === "resistance" || o.type === "supply_current" || o.type === "waveform";
/** A typed value: a number when it reads as one (with k, M, m, u, µ, n), else the text ("ok", "absent"). */
export const parseReading = (s: string): number | string => {
  const t = s.trim();
  const m = t.match(/^(-?[\d.]+(?:e-?\d+)?)\s*([kKmMuµn]?)/);
  if (m && t !== "" && Number.isFinite(Number(m[1]))) {
    const k = { k: 1e3, K: 1e3, M: 1e6, m: 1e-3, u: 1e-6, "µ": 1e-6, n: 1e-9 }[m[2] as "k"] ?? 1;
    return Number(m[1]) * k;
  }
  return t;
};

/**
 * Where a photo of the step plugs in (item 19 of the overnight batch adds photos to the chat).
 * When something registers `take`, the card shows a Photo button; the path it returns is
 * recorded with the step's note. Nothing is registered yet, so no button shows.
 */
export const stepPhoto: { take?: (at: { serial: string; run: string; step: string }) => Promise<string | undefined> } = {};

export function ChatCardView({ card, client, has, onCard }: { card: ChatCard; client: SessionClient; has: (id: string) => boolean; onCard: (c: ChatCard) => void }) {
  const [instruments, setInstruments] = useState<LabInstrument[]>([]);
  const lab = has("lab");
  useEffect(() => {
    if (!lab) return;
    const load = () => void client.call("lab.instruments", {}).then((r) => setInstruments(r.instruments), () => undefined);
    load();
    return client.on("lab", load);
  }, [client, lab]);
  return card.type === "bringup" ? <BringupCard serial={card.serial} client={client} instruments={instruments} onCard={onCard} /> : <DiagnosisCard serial={card.serial} id={card.id} client={client} instruments={instruments} />;
}

function BringupCard({ serial, client, instruments, onCard }: { serial: string; client: SessionClient; instruments: LabInstrument[]; onCard: (c: ChatCard) => void }) {
  const [view, setView] = useState<BringupRunView>();
  const [error, setError] = useState<string>();
  const load = useCallback(() => void client.call("bringup.run.get", { serial }).then((v) => (setView(v), setError(undefined)), (e: Error) => setError(e.message)), [client, serial]);
  useEffect(load, [load]);
  useEffect(() => {
    const offs = [client.on("units", load), client.on("diagnosis", (e) => e.serial === serial && load())];
    return () => offs.forEach((o) => o());
  }, [client, serial, load]);
  if (!view) return <div className="chat-card" aria-label={`Bring-up ${serial}`}>{error ? <p className="error-text">{error}</p> : <p className="muted">Loading bring-up of {serial}…</p>}</div>;
  const steps = view.run.plan.steps as BringupStep[];
  const results = Object.values(view.results);
  const passed = results.filter((r) => r.status === "pass").length;
  const failed = results.filter((r) => r.status === "fail").length;
  const step = view.next;
  return (
    <div className="chat-card bringup-card" aria-label={`Bring-up ${serial}`} data-run={view.run.id}>
      <div className="chat-card-head">
        <strong>Bring-up {serial}</strong>
        <span className="muted">run {view.run.id} · {passed}/{steps.length} passed{failed ? ` · ${failed} failed` : ""}</span>
      </div>
      {step ? (
        <StepForm key={`${view.run.id}-${step.id}`} client={client} serial={serial} runId={view.run.id} step={step} index={steps.findIndex((x) => x.id === step.id) + 1} of={steps.length} instruments={instruments} partial={view.run.partial[step.id] ?? []} onDone={(r) => (setView(r), r.diagnosis && onCard({ type: "diagnosis", serial, id: r.diagnosis.diagnosis.id }))} />
      ) : (
        <p className="chat-card-done">
          {results.length >= steps.length ? `All ${steps.length} steps recorded: ${passed} passed${failed ? `, ${failed} failed` : ""}.` : `Nothing more can be done until the failed steps are sorted out (${view.blocked.length} waiting).`}
        </p>
      )}
      {view.blocked.length > 0 && <p className="muted">Waiting on a failed step: {view.blocked.map((b) => `${b.step} (on ${b.by.join(", ")})`).join("; ")}.</p>}
      {view.run.diagnoses.length > 0 && (
        <div className="row">
          {view.run.diagnoses.map((d) => <button key={d.id} className="chip" onClick={() => onCard({ type: "diagnosis", serial, id: d.id })}>Diagnosis {d.id} ({d.step})</button>)}
        </div>
      )}
      {results.length > 0 && (
        <details>
          <summary>Done so far ({results.length})</summary>
          <ul className="chat-card-list">
            {steps.filter((s) => view.results[s.id]).map((s) => {
              const r = view.results[s.id]!;
              return (
                <li key={s.id} className={`result-${r.status}`}>
                  <span className={`badge badge-${r.status === "pass" ? "verified" : r.status === "fail" ? "disputed" : "unverified"}`}>{r.status}</span> {s.title}
                  {r.values.length ? <span className="muted"> · {r.values.map((v) => String(v.value)).join(", ")}</span> : null}
                  {r.note ? <span className="muted"> · {r.note}</span> : null}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}

function StepForm({ client, serial, runId, step, index, of, instruments, partial, onDone }: { client: SessionClient; serial: string; runId: string; step: BringupStep; index: number; of: number; instruments: LabInstrument[]; partial: { check: number; value: number | string }[]; onDone: (r: BringupRunView & { diagnosis?: DiagnosisView }) => void }) {
  const [vals, setVals] = useState<Record<number, string>>(() => Object.fromEntries(partial.map((p) => [p.check, String(p.value)])));
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  const run = (p: Promise<BringupRunView & { diagnosis?: DiagnosisView }>) => {
    setBusy(true);
    setMsg(undefined);
    p.then(onDone, (e: Error) => setMsg(/note/i.test(e.message) ? `${e.message} Write why in the note, then press it again.` : e.message)).finally(() => setBusy(false));
  };
  const save = (status?: "pass" | "fail" | "skipped") => {
    const values = Object.entries(vals).filter(([, v]) => v.trim() !== "").map(([c, v]) => ({ check: Number(c), value: parseReading(v) }));
    const text = [note.trim(), photo && `photo: ${photo}`].filter(Boolean).join(" · ");
    run(client.call("bringup.run.record", { serial, id: runId, step: step.id, ...(values.length ? { values } : {}), ...(status ? { status } : {}), ...(text ? { note: text } : {}) }));
  };
  const read = (check: number, instrument: string) =>
    run(client.call("bringup.run.read", { serial, id: runId, step: step.id, check, instrument }).then((r) => (r.plot && openTab({ tab: "plot", title: `${step.id} on ${serial}`, data: r.plot }), setVals((v) => ({ ...v, [check]: String(r.value) })), r)));
  const takePhoto = stepPhoto.take;
  return (
    <div className="step-card" data-step={step.id}>
      <div className="step-title">
        <span className="chip on">{step.phase}</span> <strong>{step.title}</strong> <span className="muted">step {index} of {of} · {step.id}</span>
      </div>
      {step.supply && <p className="step-supply">Supply: <strong>{step.supply.volts} V</strong> on {step.supply.rail}, current limit <strong>{Math.round(step.supply.currentLimit * 1000)} mA</strong></p>}
      {step.supply && <SupplyControls client={client} serial={serial} runId={runId} supply={step.supply} supplies={instruments.filter((x) => x.kind === "supply")} />}
      {step.checks.map((c, i) => {
        const inst = instruments.filter((x) => x.kind === (needsScope(c.observable) ? "scope" : "dmm"));
        const typed = vals[i]?.trim();
        const ok = typed ? checkPasses(c, parseReading(typed)) : undefined;
        return (
          <div key={i} className="step-check">
            <div className="step-expect">
              {observableText(c.observable)} <span className="muted">({stateText(c.state)})</span>: expect <strong>{expectationText(c.expect)}</strong>
              {c.expect.method === "estimated" && <span className="badge badge-unverified" title="An estimate from the net's name or a rule of thumb: check it before power-on">estimated</span>}
            </div>
            <div className="row">
              <input className="step-value" inputMode="decimal" value={vals[i] ?? ""} onChange={(e) => setVals({ ...vals, [i]: e.target.value })} placeholder={c.expect.outcome ?? c.expect.unit ?? "value"} aria-label={`Value for ${observableText(c.observable)}`} onKeyDown={(e) => e.key === "Enter" && save()} />
              {ok !== undefined && <span className={`badge badge-${ok ? "verified" : "disputed"}`}>{ok ? "in limits" : "out of limits"}</span>}
              {canRead(c.observable) && inst.map((x) => <button key={x.id} className="mini" disabled={busy} onClick={() => read(i, x.id)} title={`Read it from ${x.name}`}>Read {x.name.replace(/^Simulated /, "")}</button>)}
            </div>
          </div>
        );
      })}
      {step.note && <p className="muted">{step.note}</p>}
      <div className="row">
        <input className="step-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="note (what you saw)" aria-label="Note" />
        {/* The photo button appears when the chat's photos register stepPhoto.take (item 19). */}
        {takePhoto && <button className="mini" disabled={busy} onClick={() => void takePhoto({ serial, run: runId, step: step.id }).then((p) => p && setPhoto(p))}>{photo ? "Photo ✓" : "Photo"}</button>}
      </div>
      {msg && <p className="error-text" role="alert">{msg}</p>}
      <div className="step-actions">
        <button className="primary" disabled={busy} onClick={() => save("pass")}>Pass</button>
        <button className="chip step-fail" disabled={busy} onClick={() => save("fail")}>Fail</button>
        <button className="chip" disabled={busy} onClick={() => save("skipped")}>Skip</button>
      </div>
    </div>
  );
}

/** Power a step's rail from a bench supply (D0118 through bringup.supply); refused until the unpowered steps pass unless the person says why. */
function SupplyControls({ client, serial, runId, supply, supplies }: { client: SessionClient; serial: string; runId: string; supply: NonNullable<BringupStep["supply"]>; supplies: LabInstrument[] }) {
  const [id, setId] = useState(supplies[0]?.id);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  const [blocked, setBlocked] = useState<string>();
  const [why, setWhy] = useState("");
  const gone = useGone(client);
  useEffect(() => {
    if (!id || !supplies.some((x) => x.id === id)) setId(supplies[0]?.id);
  }, [supplies, id]);
  if (!supplies.length) return <p className="muted">Set the supply by hand (a bench supply in the Lab panel can be set from here).</p>;
  const go = (output: boolean, override?: string) => {
    if (!id) return;
    setBusy(true);
    client.call("bringup.supply", { serial, id: runId, rail: supply.rail, volts: supply.volts, currentLimit: supply.currentLimit, instrument: id, output, ...(override ? { override } : {}) })
      .then((r) => (setMsg(r.message), setBlocked(undefined), setWhy("")), (e: Error) => (/or override/.test(e.message) ? setBlocked(e.message) : setMsg(e.message)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="supply-controls">
      <div className="row">
        {supplies.length > 1 && <select value={id} onChange={(e) => setId(e.target.value)} aria-label="Supply">{supplies.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
        <button className="primary" disabled={busy || gone} onClick={() => go(true)}>Power {supply.rail}{supplies.length === 1 ? ` from ${supplies[0]!.name.replace(/^Simulated /, "")}` : ""}</button>
        <button className="mini" disabled={busy || gone} onClick={() => go(false)}>Output off</button>
      </div>
      {blocked && (
        <div className="row">
          <span className="error-text">{blocked.replace(/^Not set: /, "")}</span>
          <input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="why power up anyway" aria-label="Why power up anyway" />
          <button className="mini" disabled={busy || gone || !why.trim()} onClick={() => go(true, why.trim())}>Power anyway</button>
        </div>
      )}
      {msg && !gone && <p className="muted">{msg}</p>}
      {gone && <p className="error-text" role="alert">No connection. The output may still be on: switch it off at the supply itself.</p>}
    </div>
  );
}

/** The red/black probe pair as a small icon: packages/render's one probe glyph (item 10), outline chosen by the app theme. */
function ProbePair() {
  const dark = document.documentElement.dataset.theme === "dark";
  const s = 0.26;
  const html = probeSvg({ x: 3, y: 19 }, "red", "", dark, undefined, s) + probeSvg({ x: 29, y: 19 }, "black", "", dark, undefined, s);
  return <svg className="probe-icon" width="32" height="20" viewBox="0 0 32 20" aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />;
}

function DiagnosisCard({ serial, id, client, instruments }: { serial: string; id: string; client: SessionClient; instruments: LabInstrument[] }) {
  const [view, setView] = useState<DiagnosisView>();
  const [error, setError] = useState<string>();
  const [value, setValue] = useState("");
  const [open, setOpen] = useState<string>();
  const [ruling, setRuling] = useState<{ row: string; why: string }>();
  const [confirming, setConfirming] = useState<string>();
  const load = useCallback(() => void client.call("diagnosis.get", { serial, id }).then(setView, (e: Error) => setError(e.message)), [client, serial, id]);
  useEffect(load, [load]);
  useEffect(() => client.on("diagnosis", (e) => e.serial === serial && load()), [client, serial, load]);
  if (!view) return <div className="chat-card" aria-label={`Diagnosis ${id}`}>{error ? <p className="error-text">{error}</p> : <p className="muted">Loading diagnosis {id}…</p>}</div>;
  const r = view.result;
  const n = r.next;
  const call = (p: Promise<DiagnosisView>) => p.then((v) => (setView(v), setError(undefined)), (e: Error) => setError(e.message));
  const observe = () => {
    if (!n || !value.trim()) return;
    const o: ObservationInput = { observable: n.observable, state: n.state, value: parseReading(value) };
    call(client.call("diagnosis.observe", { serial, id, observations: [o] }).then((v) => (setValue(""), v)));
  };
  const show = () => client.call("diagnosis.next", { serial, id, show: true }).then((x) => setError(x.shown ? undefined : x.text), (e: Error) => setError(e.message));
  const measure = (instrument: string) => call(client.call("diagnosis.measure", { serial, id, instrument }).then((x) => (x.plot && openTab({ tab: "plot", title: `diagnosis ${id}`, data: x.plot }), x)));
  const inst = n ? instruments.filter((x) => x.kind === (needsScope(n.observable) ? "scope" : "dmm")) : [];
  const done = view.diagnosis.confirmed;
  return (
    <div className="chat-card diagnosis-card" aria-label={`Diagnosis ${id}`}>
      <div className="chat-card-head">
        <strong>Diagnosis {id} on {serial}</strong>
        <span className="muted">{view.library.rows} faults in the library{view.library.stale ? " (out of date: the cell changed)" : ""}</span>
      </div>
      {done && <p className="confirmed">Root cause confirmed by <strong>{done.by}</strong>: {done.row}{done.repaired ? ", repaired" : ", not repaired yet"}.</p>}
      {n && !view.diagnosis.closed && (
        <div className="step-card" aria-label="Next measurement">
          <div className="step-expect"><strong>Measure next:</strong> {observableText(n.observable)} ({stateText(n.state)}) with {n.instrument}{n.good ? `; a good unit reads ${expectationText(n.good)}` : ""}.</div>
          {n.predictions.slice(0, 4).map((p) => <div key={p.row} className="muted">if {p.row}: {expectationText(p.expect)}</div>)}
          <div className="row">
            <input className="step-value" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="reading" aria-label="Next reading" onKeyDown={(e) => e.key === "Enter" && observe()} />
            <button className="primary" onClick={observe} disabled={!value.trim()}>Add</button>
            <button className="mini" onClick={show}><ProbePair /> Show probes</button>
            {canRead(n.observable) && inst.map((x) => <button key={x.id} className="mini" onClick={() => measure(x.id)}>Measure with {x.name.replace(/^Simulated /, "")}</button>)}
          </div>
          <details><summary>Why this measurement</summary><p className="muted">{n.why}</p></details>
        </div>
      )}
      {r.pairs === "poor-fit" && <p className="muted">No single fault explains every reading, so pairs are ranked too.</p>}
      <ol className="candidates">
        {r.candidates.slice(0, 6).map((c, i) => (
          <li key={c.row} className={`candidate ${c.kind}`}>
            <button className="list-button item-head" onClick={() => setOpen(open === c.row ? undefined : c.row)} aria-expanded={open === c.row || i === 0}>
              <span className="bar" style={{ width: `${Math.max(2, c.probability * 100)}%` }} aria-hidden />
              <span className="p">{pct(c.probability)}</span> <strong>{c.title}</strong>
              {c.verification && <span className={`badge badge-${c.verification.level}`}>{c.verification.level}</span>}
              {c.ambiguousWith && <span className="badge badge-unverified" title={`No available measurement tells it apart from ${c.ambiguousWith.join(", ")}`}>ambiguous</span>}
            </button>
            {(open === c.row || i === 0) && (
              <div className="evidence">
                {c.secondary && <p className="muted">{c.secondary}</p>}
                {c.for.map((f, k) => <p key={`f${k}`} className="for">for: {f}</p>)}
                {c.against.map((f, k) => <p key={`a${k}`} className="against">against: {f}</p>)}
                {c.kind === "single" && !done && (
                  <div className="row">
                    <button className="mini" onClick={() => setRuling({ row: c.row, why: "" })}>Rule out…</button>
                    <button className="mini" onClick={() => setConfirming(c.row)} title="A person confirms the root cause; it feeds the priors for this cell">Confirm root cause…</button>
                  </div>
                )}
                {ruling?.row === c.row && (
                  <div className="row">
                    <input value={ruling.why} onChange={(e) => setRuling({ row: c.row, why: e.target.value })} placeholder="what you checked" aria-label={`Why ${c.row} is ruled out`} onKeyDown={(e) => e.key === "Enter" && ruling.why.trim() && (call(client.call("diagnosis.ruleOut", { serial, id, row: c.row, why: ruling.why.trim() })), setRuling(undefined))} />
                    <button className="mini" disabled={!ruling.why.trim()} onClick={() => (call(client.call("diagnosis.ruleOut", { serial, id, row: c.row, why: ruling.why.trim() })), setRuling(undefined))}>Rule out</button>
                    <button className="mini" onClick={() => setRuling(undefined)}>Cancel</button>
                  </div>
                )}
                {confirming === c.row && !done && (
                  <div className="row" role="group" aria-label={`Confirm ${c.row} as the root cause`}>
                    <span>{c.row} is the root cause on {serial}:</span>
                    <button className="primary" onClick={() => (setConfirming(undefined), call(client.call("diagnosis.confirm", { serial, id, row: c.row, repaired: true })))}>Confirmed, repaired</button>
                    <button className="mini" onClick={() => (setConfirming(undefined), call(client.call("diagnosis.confirm", { serial, id, row: c.row, repaired: false })))}>Confirmed, not repaired yet</button>
                    <button className="mini" onClick={() => setConfirming(undefined)}>Cancel</button>
                  </div>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
      {r.ruledOut.length > 0 && (
        <details>
          <summary>Ruled out ({r.ruledOut.length})</summary>
          <ul className="chat-card-list">{r.ruledOut.map((x) => <li key={x.row}><strong>{x.title}</strong>: {x.how === "person" ? `${x.by}: ${x.why}` : x.why}</li>)}</ul>
        </details>
      )}
      <details>
        <summary>Observations ({view.diagnosis.observations.length})</summary>
        <ul className="chat-card-list">{view.diagnosis.observations.map((o, i) => <li key={i}>{o.at.slice(11, 16)} {observableText(o.observable)} ({stateText(o.state)}): {String(o.value)}{o.unit ? ` ${o.unit}` : ""} <span className="muted">[{o.recordedBy ? `${o.recordedBy} for ${o.by}` : o.by}]</span></li>)}</ul>
      </details>
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}
