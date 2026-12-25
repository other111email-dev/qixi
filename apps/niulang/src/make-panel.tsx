/**
 * "Can it be made?" on the part's card (batch 44 n1, Niulang 0250; mockup docs/mockups/can-it-be-made.html):
 * how the part is made (kept on it, `params.set` `making`), whose limits, and Check (`make.check`). Each finding is a
 * row: its faces are lit in 3D, a click leaves only that one lit; a fix that is a feature's number is a button. What
 * couldn't be checked, and why, is listed as plainly as what was found.
 */
import { directionWords, type Making, PROCESSES, type Process, SIX_SIDES, type Vec3 } from "@niulang/core";
import { useEffect, useRef, useState } from "react";
import { pickedFinding, rows, runMakeCheck, saves } from "./make-open.ts";
import { useNiulang } from "./state.tsx";

const PROCESS_IDS = Object.keys(PROCESSES) as Process[];
const same = (a: readonly number[], b: readonly number[]) => directionWords(a) === directionWords(b);
export function MakeSection() {
  const shown = useRef<string | undefined>(undefined);
  const s = useNiulang();
  const item = s.model?.kind === "item" ? s.model.id : undefined;
  const [got, setGot] = useState<{ making?: Making; technologies: { id: string; name: string; process: Process; source: string }[]; broken: string[] }>();
  const call = s.call;
  useEffect(() => {
    shown.current = item;
    if (!item) return;
    let on = true;
    // While choices are being saved, an answer may be older than what is shown: the last save asks again.
    call("make.get", { item }).then((g) => { if (on && !(saves.waiting && saves.item === item)) setGot(g); }, () => { if (on) setGot(undefined); });
    return () => { on = false; };
  }, [item, s.rev, call]);

  if (!item || !got) return null;
  const m = got.making, report = s.make;
  // A choice shows at once and the next one builds on it; saves go one after another. (Built on the last *saved*
  // answer, a second quick click on a slow computer lost the first: batch 44.)
  const set = (making: Making | null) => {
    setGot({ ...got, making: making ?? undefined });
    s.setMake(undefined);
    saves.waiting++;
    saves.item = item;
    saves.last = saves.last.then(() => s.run("Keeping how it's made…", async () => { await s.call("params.set", { item, making }); s.setMake(undefined); })).then(async () => {
      if (--saves.waiting) return;
      const g = await call("make.get", { item }).catch(() => undefined); // as saved: a refused choice goes back
      if (g && !(saves.waiting && saves.item === item) && shown.current === item) setGot(g);
    });
  };
  const list = got.technologies.filter((t) => t.process === m?.process);
  const sides = m?.sides ?? SIX_SIDES;
  // A direction said by the agent or the command line that isn't one of the six stays, as its own chip.
  const own = (m?.up ? [m.up] : (m?.sides ?? [])).filter((d) => !SIX_SIDES.some((x) => same(x, d)));
  const toggle = (d: Vec3) => {
    const next = sides.some((x) => same(x, d)) ? sides.filter((x) => !same(x, d)) : [...sides, d];
    if (!next.length) return s.setError("Leave at least one side for the cutter");
    const { sides: _was, ...rest } = m!;
    set(next.length === 6 && SIX_SIDES.every((x) => next.some((y) => same(x, y))) ? rest : { ...rest, sides: next as Vec3[] });
  };
  const one = pickedFinding(s);
  const found = report ? rows(report) : [], errors = report?.bodies.filter((b) => b.error) ?? [];
  const checks = report?.bodies.find((b) => !b.error)?.checks ?? [];
  const did = checks.filter((c) => c.state === "ok" || c.state === "found"), not = checks.filter((c) => c.state === "no-limit" || c.state === "no-material");
  const sources = [...new Map(checks.flatMap((c) => (c.source ? [[c.source.url ?? c.source.title, c.source] as const] : []))).values()];
  const notes = [...new Set(report?.bodies.flatMap((b) => b.notes) ?? [])];
  return (
    <section data-testid="make">
      <h3>Can it be made? {one ? <button type="button" className="mini" onClick={() => s.setMakeOnly(undefined)} data-testid="make-all">Show all</button> : m && <button type="button" className="mini" onClick={() => runMakeCheck(s)} data-testid="make-check">Check</button>}</h3>
      {!one && <div className="nl-chips" role="group" aria-label="How it is made">
        {PROCESS_IDS.map((p) => (
          <button key={p} type="button" className={`chip${m?.process === p ? " on" : ""}`} aria-pressed={m?.process === p} title={m?.process === p ? "Click again: not said" : undefined} onClick={() => set(m?.process === p ? null : { process: p })}>{PROCESSES[p].words}</button>
        ))}
      </div>}
      {m && !one && (
        <>
          <label className="nl-small">Limits of{" "}
            <select className="field-input" aria-label="Whose limits" value={m.technology ?? ""} onChange={(e) => { const { technology: _was, ...rest } = m; set({ ...rest, ...(e.target.value ? { technology: e.target.value } : {}) }); }}>
              <option value="">choose who makes it</option>
              {list.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              {m.technology && !list.some((t) => t.id === m.technology) && <option value={m.technology}>{m.technology} (not here)</option>}
            </select>
          </label>
          {got.broken.map((b) => <p key={b} className="level-warn nl-small">{b}</p>)}
          <div className="nl-chips" role="group" aria-label={m.process === "fdm" ? "Up on the printer" : "Sides the cutter comes from"}>
            <span className="muted nl-small">{m.process === "fdm" ? "Up" : "Cutter from"}</span>
            {[...SIX_SIDES, ...own].map((d) => {
              const on = m.process === "fdm" ? same(m.up ?? [0, 0, 1], d) : sides.some((x) => same(x, d));
              return <button key={directionWords(d)} type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => (m.process === "fdm" ? set({ ...m, up: [...d] as Vec3 }) : toggle([...d] as Vec3))}>{directionWords(d)}</button>;
            })}
          </div>
        </>
      )}
      {m && report && (
        <div data-testid="make-report">
          {!one && (did.length > 0 || found.length > 0) && <p className={found.length ? (found.some((f) => f.level === "must") ? "level-fail" : "level-warn") : "level-ok"} data-testid="make-status">{found.length ? `${found.length} thing${found.length === 1 ? "" : "s"} found` : not.length || errors.length ? "✓ Nothing found in what could be checked" : "✓ Nothing found"}</p>}
          {!did.length && !found.length && !errors.length && <p className="level-warn" data-testid="make-status">Nothing checked: no limits</p>}
          {!one && errors.map((b) => <p key={b.body} className="level-warn nl-small" data-testid="make-error">{b.title}: not checked. {b.error}</p>)}
          {found.map((f, i) => (!one || i === s.makeOnly) && (
            <div key={i}>
              <button type="button" className={`row nl-finding${s.makeOnly === i ? " on" : ""}`} data-level={f.level === "must" ? "fail" : "warn"} data-check={f.check} onClick={() => s.setMakeOnly(s.makeOnly === i ? undefined : i)}>
                <span className={f.level === "must" ? "level-fail" : "level-warn"} aria-label={f.level === "must" ? "must change" : "should change"}>{f.level === "must" ? "✕" : "!"}</span> {f.words}
                <div className="muted nl-small">{f.names.length ? `${f.names.join(", ")} · ` : ""}{f.why}</div>
              </button>
              {f.fix && <button type="button" className="mini" data-testid="make-fix" onClick={() => { const x = f.fix!; void s.run("Changing it…", async () => { await s.call("feature.edit", { feature: x.feature, set: { [x.field]: x.to } }); s.setMakeOnly(undefined); s.setMake(await s.call("make.check", { item })); }); }}>{f.fix.words}</button>}
            </div>
          ))}
          {!one && did.length > 0 && <p className="muted nl-small" data-testid="make-did">Checked: {did.map((c) => `${c.title} (${c.limit})`).join("; ")}</p>}
          {!one && [...new Set(not.map((c) => c.limit))].map((why) => <p key={why} className="muted nl-small" data-testid="make-not">Not checked: {not.filter((c) => c.limit === why).map((c) => c.title).join(", ")} ({why})</p>)}
          {!one && [...notes, ...report.left].length > 0 && <p className="muted nl-small">{[...notes, ...report.left].map((n) => n.replace(/\.?$/, ".")).join(" ")}</p>}
          {!one && sources.length > 0 && <p className="muted nl-small" data-testid="make-source">Limits, not verified by a person: {sources.map((x, i) => <span key={x.url ?? x.title}>{i > 0 && "; "}{x.url ? <a href={x.url} target="_blank" rel="noopener noreferrer">{x.title}</a> : x.title}{x.checked ? `, read ${x.checked}` : ""}</span>)}</p>}
        </div>
      )}
    </section>
  );
}
