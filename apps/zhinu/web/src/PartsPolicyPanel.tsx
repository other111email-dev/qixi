/**
 * The parts policy page (D0243): in which order a new part's symbol,
 * footprint and model are made, and what is only a cross-check (D0238). Saved
 * in the workspace's `_kb/parts-policy.json` and explained in its AGENTS.md;
 * changed through `partsPolicy.set` (people only). Shared styles only.
 */
import { ASPECT_SOURCES, type PartAspect, type PartsPolicy, type PartsPolicyState, type SessionClient, sourceWords, viewWord } from "@zhinu/core";
import { useEffect, useState } from "react";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
/** Each in the view it goes into, called as everywhere (Qixi Q0598). */
const ASPECTS: [PartAspect, string][] = [["symbol", viewWord("symbol")], ["footprint", viewWord("layout")], ["model", viewWord("models")], ["model3d", viewWord("3d")]];

export function PartsPolicySection({ client }: { client: SessionClient }) {
  const [st, setSt] = useState<PartsPolicyState>();
  const load = () => void client.call("partsPolicy.get", {}).then(setSt, () => undefined);
  useEffect(() => {
    load();
    return client.on("partsPolicy", load);
  }, [client]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!st) return null;
  const p = st.policy;
  const save = (change: Parameters<SessionClient["call"]>[1] & object) => void client.call("partsPolicy.set", change as never).then((r) => (setSt(r), toast(r.message)), (e: Error) => toast(e.message));
  const setOrder = (a: PartAspect, order: string[]) => order.length && save({ [a]: { order } });
  const move = (a: PartAspect, i: number, d: -1 | 1) => {
    const o = [...p[a].order];
    [o[i], o[i + d]] = [o[i + d]!, o[i]!];
    setOrder(a, o);
  };
  const toggleCross = (a: PartAspect, s: string) => save({ [a]: { crossCheck: p[a].crossCheck.includes(s) ? p[a].crossCheck.filter((x) => x !== s) : [...p[a].crossCheck, s] } });
  return (
    <section aria-label="Parts policy">
      <h3>Parts policy</h3>
      <p className="muted">How a new part is made when no library has it (D0238): each source in order, the next only when one can't be used (the reason goes in the part's provenance). Cross-checks are compared, never used silently. {st.source === "default" ? "This is the default; nothing is saved until you change it." : `Saved in ${st.file} and explained in the knowledge base's AGENTS.md.`}{st.problem ? ` ${st.problem}` : ""}</p>
      {ASPECTS.map(([a, label]) => (
        <div key={a} className="rv" data-aspect={a}>
          <div className="rv-head"><span className="rv-kind">{label}</span></div>
          <ol className="policy-order">
            {(p[a] as PartsPolicy["symbol"]).order.map((s, i, all) => (
              <li key={s}>
                <span className="chip on" title={sourceWords(a, s)}>{s}</span>
                <button className="mini" disabled={i === 0} aria-label={`Move ${s} up`} onClick={() => move(a, i, -1)}>↑</button>
                <button className="mini" disabled={i === all.length - 1} aria-label={`Move ${s} down`} onClick={() => move(a, i, 1)}>↓</button>
                <button className="mini" disabled={all.length === 1} aria-label={`Remove ${s}`} onClick={() => setOrder(a, all.filter((x) => x !== s))}>×</button>
                <span className="muted"> {sourceWords(a, s)}</span>
              </li>
            ))}
          </ol>
          <div className="rv-head">
            <span className="muted">Add:</span>
            {ASPECT_SOURCES[a].filter((s) => !p[a].order.includes(s as never)).map((s) => <button key={s} className="chip" title={sourceWords(a, s)} onClick={() => setOrder(a, [...p[a].order, s])}>＋ {s}</button>)}
          </div>
          <div className="rv-head">
            <span className="muted">Cross-check with:</span>
            {ASPECT_SOURCES[a].map((s) => <button key={s} className={`chip${p[a].crossCheck.includes(s as never) ? " on" : ""}`} aria-pressed={p[a].crossCheck.includes(s as never)} onClick={() => toggleCross(a, s)}>{s}</button>)}
          </div>
          {a === "footprint" && (
            <div className="rv-head">
              <span className="muted">Generated footprints (IPC-7351B):</span>
              {(["least", "nominal", "most"] as const).map((d) => <button key={d} className={`chip${p.density === d ? " on" : ""}`} aria-pressed={p.density === d} title={d === "least" ? "Level C, smallest pads" : d === "most" ? "Level A, largest pads" : "Level B"} onClick={() => save({ density: d })}>{d}</button>)}
            </div>
          )}
        </div>
      ))}
      <div className="rv-head">
        <button className="mini" disabled={st.source === "default"} onClick={() => save({ reset: true })}>Back to the default</button>
        {p.updatedBy && <span className="muted">Last changed by {p.updatedBy}{p.updatedAt ? ` on ${p.updatedAt.slice(0, 10)}` : ""}.</span>}
      </div>
      <p className="muted">Also from the command line: <code>zhinu parts policy &lt;kb&gt; show|set|reset</code>. Distributors, EasyEDA and JLC aren't fetched from (their terms, D0246): bring their file to the Footprint tab to compare.</p>
    </section>
  );
}
