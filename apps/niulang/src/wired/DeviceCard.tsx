/**
 * A sensor in the breadboard's card (Niulang 0264): what it senses and where that comes from (Qixi Q0071), a slider while
 * the program runs, and what the sensor answers. The source is chosen here: a slider, a fixed value or a curve from a file;
 * a heat result is set by an agent or the API so far.
 */
import { useEffect, useRef, useState } from "react";
import { type LivePart, type LiveSense, type QuantityKind, quantityText, type SenseSource, type SensorView, type SourcesView, type WiringPart } from "@zhinu/core";
import type { Z } from "./open.ts";

/** People read these sensors in cm; everything else is kept in its own unit. */
const shown = (kind: QuantityKind) => (kind === "distance" ? { k: 0.1, unit: "cm" } : { k: 1, unit: kind === "humidity" ? "%" : "°C" });
const TITLE: Record<QuantityKind, string> = { temperature: "Temperature", humidity: "Humidity", distance: "Distance" };
/** Between two values sent while the slider is dragged (ms). */
const SEND_MS = 60;

export function DeviceCard({ z, part, look, run, watch, act }: { z: Z; part: WiringPart; look?: NonNullable<LivePart["device"]>; run?: string; watch: boolean; act: (f: () => Promise<unknown>) => Promise<void> }) {
  const [view, setView] = useState<SourcesView>();
  useEffect(() => {
    let on = true;
    const read = () => void z.call("sources.get", {}).then((v) => on && setView(v), () => undefined);
    read();
    const off = z.on("sources", read);
    return () => { on = false; off(); };
  }, [z]);
  const sensor = view?.sensors.find((s) => s.ref === part.ref);
  return (
    <>
      {(sensor?.senses ?? []).map((x) => (
        <Sense key={x.kind} z={z} from={part.ref} spec={x} view={view!} now={look?.senses?.find((s) => s.kind === x.kind)} run={run} watch={watch} act={act} />
      ))}
      {look?.does && <span className="nl-small" data-testid="wired-device">{look.does[0]!.toUpperCase() + look.does.slice(1)}</span>}
      {look?.why && <span className="nl-small" role="status">{look.why}</span>}
    </>
  );
}

function Sense({ z, from, spec, view, now, run, watch, act }: { z: Z; from: string; spec: SensorView["senses"][number]; view: SourcesView; now: LiveSense | undefined; run: string | undefined; watch: boolean; act: (f: () => Promise<unknown>) => Promise<void> }) {
  const { kind } = spec, { k, unit } = shown(kind);
  const source = view.quantities.find((q) => q.id === spec.quantity)?.source;
  /** The slider under the hand leads the run. */
  const [held, setHeld] = useState<number>();
  const send = useRef<{ busy: boolean; next?: number }>({ busy: false });
  const file = useRef<HTMLInputElement>(null);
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
  const how = source?.kind ?? "slider", start = source?.kind === "slider" ? source.start : spec.start;
  return (
    <div className="nl-wired-sense" data-testid={`sense-${kind}`}>
      <span>{TITLE[kind]}{at !== undefined && <> <b>{quantityText(kind, at)}</b></>}</span>
      {run && range && <input type="range" min={range.from} max={range.to} step={kind === "distance" ? 1 : 0.1} value={at} disabled={watch} aria-label={`${TITLE[kind]} at ${from}`} onChange={(e) => move(Number(e.target.value))} />}
      <label className="nl-small">From{" "}
        <select value={how} disabled={watch} aria-label={`Where the ${kind} at ${from} comes from`} onChange={(e) => {
          const to = e.target.value;
          if (to === "curve") file.current?.click();
          else set(to === "fixed" ? { kind: "fixed", value: start } : null);
        }}>
          <option value="slider">a slider</option>
          <option value="fixed">a fixed value</option>
          <option value="curve">a curve from a file…</option>
          {how === "result" && <option value="result">a heat simulation</option>}
        </select>
      </label>
      <input ref={file} type="file" accept=".csv,.txt" hidden aria-label={`Curve of the ${kind} at ${from}`} onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) void act(async () => { await z.call("sources.set", { ref: from, quantity: kind, source: { kind: "curve", file: f.name.replace(/[^\w.-]+/g, "-"), then: "hold" }, csv: await f.text() }); });
      }} />
      {source?.kind === "fixed" && <Value key={source.value} value={source.value * k} unit={unit} label={`Fixed ${kind} at ${from}`} set={(v) => set({ kind: "fixed", value: v / k })} />}
      {(source?.kind === "curve" || source?.kind === "result") && !spec.wrong && <span className="nl-small muted">{spec.text}</span>}
      {source?.kind === "curve" && <span className="nl-small muted">Its lines are seconds and {unit === "cm" ? "mm (or cm, when its title says so)" : unit}</span>}
      {spec.wrong && <span className="nl-small level-fail">{spec.wrong}</span>}
      {run && source && now && now.quantity !== spec.quantity && <span className="nl-small muted">Counts from the next start</span>}
    </div>
  );
}

function Value({ value, unit, label, set }: { value: number; unit: string; label: string; set: (v: number) => void }) {
  const [text, setText] = useState(String(Number(value.toFixed(3))));
  const done = () => { const v = Number(text.replace(",", ".")); if (text.trim() && Number.isFinite(v) && v !== value) set(v); };
  return <label className="nl-small"><input type="text" inputMode="decimal" size={6} value={text} aria-label={label} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && done()} /> {unit}</label>;
}
