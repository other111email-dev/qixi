/**
 * A sensor in the breadboard's card (Niulang 0264): what it senses and where that comes from (Qixi Q0071), a slider while
 * the program runs, and what the sensor answers. The source is chosen here: a slider, a fixed value or a curve from a file;
 * or the temperature a heat simulation found at a place on a part, where it settles or as it warms up; then each of its
 * heats can be what a part of this circuit gives off (batch 49 item 5).
 */
import { useEffect, useRef, useState } from "react";
import { curveName, type HeaterPart, type LivePart, type LiveSense, type QuantityKind, quantityText, type ResultPlace, type SenseSource, type SensorView, type SourcesView, type WiringPart } from "@zhinu/core";
import type { Z } from "./open.ts";

/** People read these sensors in cm; everything else is kept in its own unit. */
const shown = (kind: QuantityKind) => (kind === "distance" ? { k: 0.1, unit: "cm" } : { k: 1, unit: kind === "humidity" ? "%" : "°C" });
const TITLE: Record<QuantityKind, string> = { temperature: "Temperature", humidity: "Humidity", distance: "Distance" };
/** Between two values sent while the slider is dragged (ms). */
const SEND_MS = 60;

export function DeviceCard({ z, part, look, run, watch, act }: { z: Z; part: WiringPart; look?: NonNullable<LivePart["device"]>; run?: string; watch: boolean; act: (f: () => Promise<unknown>) => Promise<void> }) {
  const [view, setView] = useState<SourcesView>(), [wrong, setWrong] = useState<string>();
  useEffect(() => {
    let on = true;
    const read = () => void z.call("sources.get", {}).then((v) => { if (on) { setView(v); setWrong(undefined); } }, (e: Error) => on && setWrong(e.message));
    read();
    const off = z.on("sources", read);
    return () => { on = false; off(); };
  }, [z]);
  const sensor = view?.sensors.find((s) => s.ref === part.ref);
  return (
    <>
      {wrong && <span className="nl-small level-fail" role="status">{wrong}</span>}
      {(sensor?.senses ?? []).map((x) => (
        <Sense key={x.kind} z={z} from={part.ref} spec={x} view={view!} now={look?.senses?.find((s) => s.kind === x.kind)} run={run} watch={watch} act={act} />
      ))}
      {look?.display?.lines && <span className="nl-small" data-testid="wired-display">Shows: {look.display.lines.map((x) => `“${x}”`).join(", ")}</span>}
      {look?.does && <span className="nl-small" data-testid="wired-device">{look.does[0]!.toUpperCase() + look.does.slice(1)}</span>}
      {look?.why && <span className="nl-small" role="status">{look.why}</span>}
    </>
  );
}

function Sense({ z, from, spec, view, now, run, watch, act }: { z: Z; from: string; spec: SensorView["senses"][number]; view: SourcesView; now: LiveSense | undefined; run: string | undefined; watch: boolean; act: (f: () => Promise<unknown>) => Promise<void> }) {
  const { kind } = spec, { k, unit } = shown(kind);
  const others = spec.quantity === undefined ? [] : view.sensors.filter((s) => s.ref !== from && s.senses.some((x) => x.quantity === spec.quantity)).map((s) => s.ref);
  const source = view.quantities.find((q) => q.id === spec.quantity)?.source;
  /** The slider under the hand leads the run. */
  const [held, setHeld] = useState<number>();
  const send = useRef<{ busy: boolean; next?: number }>({ busy: false });
  const file = useRef<HTMLInputElement>(null);
  /** Choosing a part's heat result. */
  const [heat, setHeat] = useState(false);
  const set = (s: SenseSource | null, csv?: string) => void act(async () => { await z.call("sources.set", { ref: from, quantity: kind, source: s, ...(csv === undefined ? {} : { csv }) }); });
  const move = (value: number) => {
    setHeld(value);
    send.current.next = value;
    if (send.current.busy || !run) return;
    send.current.busy = true;
    void (async () => {
      while (send.current.next !== undefined) {
        const v = send.current.next;
        delete send.current.next;
        await act(() => z.call("live.input", { ref: from, input: { kind, value: v }, run }));
        await new Promise((r) => setTimeout(r, SEND_MS));
      }
      send.current.busy = false;
      setHeld(undefined);
    })();
  };
  const at = held ?? now?.value, range = now?.slider;
  const how = heat ? "result" : (source?.kind ?? "slider"), start = source?.kind === "slider" ? source.start : spec.start;
  return (
    <div className="nl-wired-sense" data-testid={`sense-${kind}`}>
      <span>{TITLE[kind]}{at !== undefined && <> <b>{quantityText(kind, at)}</b></>}</span>
      {now?.warmed && <span className="nl-small" data-testid="sense-warmed">Warmed by {now.warmed.map((h) => `${h.ref}, which gives off ${Math.round(h.watts * 1000)} mW`).join(", and by ")}</span>}
      {run && range && <input type="range" min={range.from} max={range.to} step={kind === "distance" ? 1 : 0.1} value={at} disabled={watch} aria-label={`${TITLE[kind]} at ${from}`} onChange={(e) => move(Number(e.target.value))} />}
      <label className="nl-small">From{" "}
        <select value={how} disabled={watch} aria-label={`Where the ${kind} at ${from} comes from`} onChange={(e) => {
          const to = e.target.value;
          setHeat(to === "result");
          // Back to what it has: only the choosing ends, and nothing of the person's is written over.
          if (to === "result" || to === (source?.kind ?? "slider")) return;
          if (to === "curve") file.current?.click();
          else set(to === "fixed" ? { kind: "fixed", value: start } : null);
        }}>
          <option value="slider">a slider</option>
          <option value="fixed">a fixed value</option>
          <option value="curve">a curve from a file…</option>
          {kind === "temperature" && <option value="result">a heat simulation…</option>}
        </select>
      </label>
      <input ref={file} type="file" accept=".csv,.txt" hidden aria-label={`Curve of the ${kind} at ${from}`} onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) void act(async () => { await z.call("sources.set", { ref: from, quantity: kind, source: { kind: "curve", file: curveName(f.name), then: "hold" }, csv: await f.text() }); });
      }} />
      {(heat || source?.kind === "result") && !watch && <Heat z={z} from={from} now={source?.kind === "result" ? source : undefined} act={act} use={async (x) => { await z.call("sources.set", { ref: from, quantity: kind, source: x }); setHeat(false); }} />}
      {source?.kind === "fixed" && !heat && <Value key={source.value} value={source.value * k} unit={unit} label={`Fixed ${kind} at ${from}`} set={(v) => set({ kind: "fixed", value: v / k })} />}
      {(source?.kind === "curve" || source?.kind === "result") && !spec.wrong && <span className="nl-small muted">{spec.text}</span>}
      {others.length > 0 && <span className="nl-small muted">{others.join(", ")} {others.length > 1 ? "sense" : "senses"} the same: a change here is theirs too</span>}
      {source?.kind === "curve" && !watch && <button type="button" className="mini" onClick={() => file.current?.click()}>Another file…</button>}
      {source?.kind === "curve" && <span className="nl-small muted">Its lines are seconds and {unit === "cm" ? "mm (or cm, when its title says so)" : unit}</span>}
      {spec.wrong && <span className="nl-small level-fail">{spec.wrong}</span>}
      {run && now && !spec.wrong && spec.text !== (source ? `${now.title}: ${now.from}` : now.from) && <span className="nl-small muted">Counts from the next start</span>}
    </div>
  );
}

function Value({ value, unit, label, set }: { value: number; unit: string; label: string; set: (v: number) => void }) {
  const [text, setText] = useState(String(Number(value.toFixed(3))));
  const done = () => { const v = Number(text.replace(",", ".")); if (text.trim() && Number.isFinite(v) && v !== value) set(v); };
  return <label className="nl-small"><input type="text" inputMode="decimal" size={6} value={text} aria-label={label} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && done()} /> {unit}</label>;
}

const who = (x: { part: string; path: string }) => `${x.path} ${x.part}`;
/** Which part's heat result, and where on it: its hottest place until another is typed. */
function Heat({ z, from: sensor, now, act, use }: { z: Z; from: string; now: Extract<SenseSource, { kind: "result" }> | undefined; act: (f: () => Promise<unknown>) => Promise<void>; use: (s: SenseSource) => Promise<void> }) {
  const [there, setThere] = useState<{ places: ResultPlace[]; why?: string; heaters?: HeaterPart[] }>();
  const [pick, setPick] = useState(-1), [text, setText] = useState("");
  /** As it warms up, and which part makes which of its heats (heat id → the part's `who`, which another name doesn't change); none: where it settles. */
  const [time, setTime] = useState<Record<string, string> | undefined>(() => (now?.time ? Object.fromEntries(now.time.from.map((x) => [x.heat, who(x)])) : undefined));
  const pairs = (x: Record<string, string> | undefined) => x && JSON.stringify(Object.entries(x).sort());
  const words = (at: readonly number[]) => at.map((x) => Number(x.toFixed(2))).join(", ");
  useEffect(() => {
    let on = true;
    void z.call("sources.results", {}).then((r) => {
      if (!on) return;
      setThere(r);
      const i = now ? r.places.findIndex((x) => x.cell === now.cell && (!now.body || x.body === now.body)) : 0;
      setPick(r.places[i] ? i : -1);
      setText(now ? words(now.at) : r.places[i] ? words(r.places[i].at) : "");
    }, (e: Error) => on && setThere({ places: [], why: e.message }));
    return () => { on = false; };
  }, [z, now?.cell, now?.body, now?.at.join()]);
  if (!there) return <span className="nl-small muted">Looking for heat simulations…</span>;
  if (!there.places.length) return <span className="nl-small" role="status">{there.why ?? "No part here has a heat simulation that was run. Open a part in Niulang, press Temperatures… in its card, and run it."}</span>;
  const p = there.places[pick], at = text.split(/[,;\s]+/).filter(Boolean).map(Number), ok = at.length === 3 && at.every(Number.isFinite);
  const same = now && p && now.cell === p.cell && (now.body === undefined || now.body === p.body) && ok && words(now.at) === words(at) && pairs(now.time && Object.fromEntries(now.time.from.map((x) => [x.heat, who(x)]))) === pairs(time);
  // One that was chosen and isn't in the circuit any more stays until another is chosen, so nothing is dropped unseen.
  const gone = (now?.time?.from ?? []).filter((x) => !there.heaters?.some((y) => who(y) === who(x))).map(({ part, path, ref }) => ({ part, path, ref, gone: true as const }));
  const makers: (HeaterPart & { gone?: true })[] = [...(there.heaters ?? []), ...gone];
  const from = (p?.heats ?? []).flatMap((h) => { const by = makers.find((x) => who(x) === time?.[h.id]); return by ? [{ heat: h.id, part: by.part, path: by.path, ref: by.ref }] : []; });
  return (
    <>
      <label className="nl-small">Part{" "}
        <select value={pick} aria-label={`Part whose heat ${sensor} senses`} onChange={(e) => { const i = Number(e.target.value); setPick(i); setText(words(there.places[i]!.at)); }}>
          {pick < 0 && <option value={-1}>choose…</option>}
          {there.places.map((x, i) => <option key={`${x.cell} ${x.body}`} value={i}>{x.title}, hottest {quantityText("temperature", x.value)}{x.stale ? " (run it again)" : ""}</option>)}
        </select>
      </label>
      <label className="nl-small">at x, y, z <input type="text" size={14} value={text} aria-label={`Place on the part that ${sensor} senses`} onChange={(e) => setText(e.target.value)} /> mm</label>
      {p && ok && words(at) === words(p.at) && <span className="nl-small muted">Its hottest place</span>}
      {p?.heats ? (
        <label className="nl-small">How warm{" "}
          <select value={time ? "time" : "settled"} aria-label={`How warm ${sensor} finds it`} onChange={(e) => setTime(e.target.value === "time" ? {} : undefined)}>
            <option value="settled">once it has settled</option>
            <option value="time">as it warms up in the run</option>
          </select>
        </label>
      ) : p && <span className="nl-small muted">For the heat this circuit itself makes: open {p.title} in Niulang, press Temperatures…, tick “how it warms up too” and run it again</span>}
      {time && p?.heats?.map((h) => (
        <label key={h.id} className="nl-small">The heat {h.words} is{" "}
          <select value={time[h.id] ?? ""} aria-label={`What makes the heat ${h.words}`} onChange={(e) => setTime(Object.fromEntries(p.heats!.flatMap((x) => { const ref = x.id === h.id ? e.target.value : time[x.id]; return ref ? [[x.id, ref]] : []; })))}>
            <option value="">{Number(h.watts.toPrecision(3))} W all the time</option>
            {makers.map((x) => <option key={who(x)} value={who(x)}>what {x.ref} gives off{x.gone ? " (not in the circuit any more)" : ""}</option>)}
          </select>
        </label>
      ))}
      {!same && <button type="button" className="mini" disabled={!p || !ok} onClick={() => void act(() => use({ kind: "result", of: "heat", cell: p!.cell, body: p!.body, at: at as [number, number, number], ...(time ? { time: { from } } : {}) }))}>Use it</button>}
    </>
  );
}
