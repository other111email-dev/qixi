/**
 * The resistance, inductance and capacitance of a net's copper on the layout, in the net's card (D0535). Ben asked to
 * see parasitics on the normal schematic without extra parts drawn: nothing is added to the drawing. A neighbour's name
 * shows where the two nets run side by side, over the layout; its view stays where it is (Q0044).
 */
import { boardViewer } from "./board/api.ts";
import { useCallback, useEffect, useState } from "react";
import { engineering, ERROR_UNKNOWN, HELD_BACK, mustSee, PLATING_NM } from "@zhinu/board";
import type { Methods } from "@zhinu/core";
import { useZhinu } from "./context.tsx";

type Answer = Methods["parasitics.net"]["result"];
type Beside = Methods["parasitics.beside"]["result"];
const PAIRS = 5, NETS = 6;
const mm = (nm: number) => `${Number((nm / 1e6).toPrecision(3))} mm`;

export function ParasiticsCard({ net }: { net: string }) {
  const { src: { client } } = useZhinu();
  const [a, setA] = useState<Answer>();
  const [error, setError] = useState("");
  const [all, setAll] = useState(false);
  const [about, setAbout] = useState(false);
  const [beside, setBeside] = useState<Beside>();
  const read = useCallback(() => {
    client?.call("parasitics.net", { net }).then((r) => { if (r.net === net) setA(r); }, (e: Error) => setError(e.message));
  }, [client, net]);
  useEffect(() => {
    setA(undefined);
    setError("");
    setAll(false);
    setBeside(undefined);
    read();
    const offs = [client?.on("parasitics", read), client?.on("layout", read)];
    return () => {
      offs.forEach((o) => o?.());
      void import("./board/layout/beside.ts").then((m) => m.markBeside(undefined));
    };
  }, [client, net, read]);
  if (client && !a && error) return <section className="info-parasitics" aria-label="The copper of this net"><div className="info-line" role="alert">Copper on the layout: {error}</div></section>;
  if (!client || !a || (a.cannot && !a.result)) return null; // no layout, or this net has no copper on it: no line about it
  const run = () => {
    setError("");
    client.call("parasitics.run", { nets: [net] }).then((r) => { if (r.failed[0]) setError(`The calculation of ${net} failed: ${r.failed[0].why}`); }, (e: Error) => setError(e.message));
  };
  const show = (other: string) => {
    setError("");
    client.call("parasitics.beside", { net, other }).then(async (b) => {
      setBeside(b);
      (await import("./board/layout/beside.ts")).markBeside(b);
      boardViewer.reveal(undefined, { show: "pcb" });
    }, (e: Error) => setError(e.message));
  };
  const r = a?.result, R = r?.resistance, L = r?.inductance, C = r?.capacitance;
  const pairs = R && R.why === undefined ? R.pins.flatMap((p, i) => R.pins.slice(i + 1).map((q, k) => {
    const li = L && L.why === undefined ? L.pins.indexOf(p) : -1, lj = L && L.why === undefined ? L.pins.indexOf(q) : -1;
    return { name: `${p} to ${q}`, ohms: R.ohms[i]![i + 1 + k]!, henries: li >= 0 && lj >= 0 && L!.why === undefined ? L!.henries[li]![lj]! : undefined };
  })).sort((x, y) => (y.ohms ?? Infinity) - (x.ohms ?? Infinity)) : [];
  const shown = all ? pairs : pairs.slice(0, PAIRS);
  return (
    <section className="info-parasitics" aria-label="The copper of this net">
      <div className="info-line">
        <strong>Copper on the layout</strong>{" "}
        {!a?.cannot && (
          <button type="button" className="mini" disabled={!!a?.running} onClick={run} title={`Resistance and capacitance${HELD_BACK.inductance ? "" : ", and inductance,"} from the layout's copper: seconds to about ten minutes, in the background`}>
            {a?.running ? "Working it out…" : r ? "Work out again" : "Work out"}
          </button>
        )}
      </div>
      {a?.cannot && <div className="muted info-line">{a.cannot}</div>}
      {a.running && a.now && <div className="info-line" role="status">{a.now}</div>}
      {a.noCapacitance && !a.running && <div className="muted info-line">No capacitance for this net: {a.noCapacitance}</div>}
      {error && <div className="info-line" role="alert">{error}</div>}
      {r && a?.outOfDate && <div className="info-line" role="status">Out of date: the copper here has changed since.</div>}
      {a.pours && <div className="info-line" role="status">{a.pours}</div>}
      {a.damaged && <div className="info-line" role="status">{a.damaged}</div>}
      {!r && !a?.cannot && a?.missing && <div className="muted info-line">{a.missing}</div>}
      {r && (
        <>
          {R!.why !== undefined ? <div className="muted info-line">No resistance: {R!.why}</div> : (
            <table>
              <thead><tr><th>Pin to pin</th><th>Resistance</th>{L!.why === undefined && <th title="The loop: out along the track, back in the plane">Inductance</th>}</tr></thead>
              <tbody>
                {shown.map((p) => <tr key={p.name}><td>{p.name}</td><td>{p.ohms === null ? "not joined by copper" : engineering(p.ohms, "Ω")}</td>{L!.why === undefined && <td>{p.henries === undefined ? "" : engineering(p.henries, "H")}</td>}</tr>)}
              </tbody>
            </table>
          )}
          {R!.why === undefined && pairs.length > 0 && <div className="muted info-line">Resistance within {Math.max(0.1, Math.ceil(R!.within * 10) / 10)} %{L!.why === undefined ? ", inductance within 2 %" : ""}, for the copper as drawn, at 20 °C, with {PLATING_NM / 1000} µm in the holes.</div>}
          {pairs.length > PAIRS && <button type="button" className="mini" onClick={() => setAll((v) => !v)}>{all ? "Fewer pairs" : `All ${pairs.length} pairs`}</button>}
          {L!.why !== undefined && <div className="muted info-line">No inductance: {L!.why}</div>}
          {C!.why !== undefined ? <div className="muted info-line">No capacitance: {C!.why}</div> : (
            <>
              <div className="info-line">Capacitance {engineering(C!.total, "F")} in all{C!.error ? `, up to ${C!.error.plane} % off${C!.error.between > C!.error.plane ? ` (${C!.error.between} % between tracks)` : ""}` : `; ${ERROR_UNKNOWN}`}</div>
              <div className="info-sections">
                {C!.to.slice(0, NETS).map((t) => (
                  <button key={t.net} type="button" className={`chip${beside?.other === t.net ? " on" : ""}`} aria-pressed={beside?.other === t.net} onClick={() => show(t.net)} title={`Show on the layout where ${net} and ${t.net} run side by side`}>
                    {t.net} {engineering(t.farads, "F")}{t.off ? ` ± ${t.off} %` : ""}{t.apart ? ` (two answers ${t.apart} % apart)` : ""}
                  </button>
                ))}
              </div>
              {C!.to.length > NETS && <div className="muted info-line">{C!.to.length - NETS} more nets have less.</div>}
              {C!.rest > 0 && <div className="muted info-line">{engineering(C!.rest, "F")} to nets farther away, taken together.</div>}
              {C!.small.length > 0 && <div className="muted info-line">Too small to tell: {C!.small.map((s) => `${s.net} (under ${engineering(s.under, "F")})`).join(", ")}</div>}
            </>
          )}
          {beside && <div className="info-line" role="status">{beside.net} runs beside {beside.other} for {mm(beside.length)}, {beside.gap > 0 ? `${mm(beside.gap)} apart at the nearest` : "one over the other"}: marked on the layout.</div>}
          <div className="muted info-line">{a!.limits[0]}</div>
          {r.assumptions.filter(mustSee).map((x) => <div key={x} className="info-line" role="note">{x}</div>)}
          <button type="button" className={`chip${about ? " on" : ""}`} aria-pressed={about} onClick={() => setAbout((v) => !v)}>What this doesn't cover</button>
          {about && (
            <div className="muted">
              {[...a!.limits.slice(1), ...r.assumptions.filter((x) => !mustSee(x))].map((x) => <div key={x} className="info-line">{x}</div>)}
              <div className="info-line">Worked out {r.prov.at.slice(0, 16).replace("T", " ")} by {r.prov.by}{r.prov.origin === "ai" ? " (AI)" : ""} with {r.programs.join(", ")}.</div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
