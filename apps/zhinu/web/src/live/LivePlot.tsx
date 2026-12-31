/**
 * The live run in the Plot (batch 45 P, D0530): a strip for each signal, the serial text beside them, the timeline
 * under them. One run for all windows (core live-run.ts): a click or a scrub here moves it everywhere. A stretch can be
 * run again in full SPICE; its curves are drawn over the quick ones, each said to be what it is.
 */
import { type CodeProgram, type LiveDetail, type LiveTrace, type PlotData, plotFromRaw } from "@zhinu/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { useControlsInView } from "../code/controls-in-view.ts";
import { playPause, RunControls } from "../code/RunControls.tsx";
import { useLive } from "../code/use-live.ts";
import { cellLoaded } from "../cell-loaded.ts";
import { useZhinu } from "../context.tsx";
import { toast } from "../table/TableView.tsx";
import { readBytes, readText } from "../workbench/tabs.ts";
import { clock, DETAIL_S, firstShown, FOLLOW, followZoom, keepInView, type LiveSignal, type Range, rangeOf, shapeOf, signalLabel, signalsOf, spiceTrace, stretchAt, stretchIn, swingWords, type View, within, zoomed } from "./live-view.ts";
import { LiveStrip } from "./LiveStrip.tsx";
import { SerialIn } from "./SerialIn.tsx";
import { Timeline } from "./Timeline.tsx";
import "../sim/sim.css";
import "./live.css";

/** The Plot's colours (PlotPanel.tsx), in the mockup's order. */
const COLOURS = ["#0072B2", "#CC79A7", "#E69F00", "#009E73", "#56B4E9", "#D55E00", "#999999"];

export function LivePlot() {
  const z = useZhinu();
  const client = z.src.client;
  const live = useLive(cellLoaded(z.src) ? client : undefined, z.src.designId);
  const s = live.state;
  const [programs, setPrograms] = useState<CodeProgram[]>([]);
  useEffect(() => {
    if (!client) return;
    const load = () => client.call("code.list", {}).then((r) => setPrograms(r.programs), () => undefined);
    void load();
    const offs = [client.on("code", load), client.on("opened", load)];
    return () => offs.forEach((f) => f());
  }, [client]);
  const program = programs.find((p) => p.name === s?.program) ?? programs[0];

  // ---------- Which signals ----------
  const all = s ? signalsOf(s, program) : [];
  const [picked, setPicked] = useState<string[]>();
  const shown = (picked ?? firstShown(all)).map((n) => all.find((x) => x.name === n)).filter((x) => x !== undefined);
  const colourOf = (x: LiveSignal) => COLOURS[Math.max(0, all.indexOf(x)) % COLOURS.length]!;
  const toggle = (n: string) => setPicked(shown.some((x) => x.name === n) ? shown.filter((x) => x.name !== n).map((x) => x.name) : [...shown.map((x) => x.name), n]);

  // ---------- What is on screen ----------
  const [view, setView] = useState<View>(FOLLOW);
  useEffect(() => setView(FOLLOW), [s?.id]);
  useEffect(() => {
    if (s) setView((v) => keepInView(v, s));
    // Only when the run moves: a person looking elsewhere in a paused run isn't pulled back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.t, s?.status]);
  const x = s ? rangeOf(view, s) : { min: 0, max: 1 };
  const own = (r: Range) => setView({ kind: "own", x: within(r, s?.reached ?? 1) });

  // Kept waveforms for it: one question at a time, and the newest again when it changed meanwhile.
  const [traces, setTraces] = useState<Map<string, LiveTrace>>(new Map());
  const strips = useRef<HTMLDivElement>(null);
  const ask = useRef<{ busy: boolean; again: boolean }>({ busy: false, again: false });
  const names = shown.map((q) => q.name).join("\n");
  const latest = useRef({ x, names, id: s?.id });
  latest.current = { x, names, id: s?.id };
  useEffect(() => {
    if (!client || !s) return setTraces(new Map());
    const go = () => {
      if (ask.current.busy) return void (ask.current.again = true);
      const w = latest.current;
      if (!w.names || !w.id) return;
      ask.current.busy = true;
      ask.current.again = false;
      client.call("live.traces", { from: w.x.min, to: w.x.max, names: w.names.split("\n"), points: Math.max(200, Math.round(strips.current?.clientWidth ?? 800)), run: w.id }).then(
        (r) => latest.current.id === w.id && setTraces(new Map(r.traces.map((t) => [t.name, t]))),
        () => undefined,
      ).finally(() => {
        ask.current.busy = false;
        if (ask.current.again) setTimeout(go, 40);
      });
    };
    go();
  }, [client, s?.id, s?.reached, x.min, x.max, names]);

  // ---------- Stretches in full SPICE ----------
  const [spice, setSpice] = useState<Map<string, PlotData | string>>(new Map());
  const done = s?.detail.filter((d) => d.state === "done" && d.dir) ?? [];
  const doneKey = done.map((d) => `${d.id}\t${d.dir}`).join("\n");
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!client) return;
    for (const d of done) {
      if (asked.current.has(d.dir!)) continue;
      asked.current.add(d.dir!);
      const at = `disk:design:${d.dir}/`;
      void Promise.all([readBytes(client, `${at}out.raw`), readText(client, `${at}deck.cir`).catch(() => undefined)])
        .then(([raw, deck]) => plotFromRaw(raw, deck ? { deck } : {})[0]!)
        .then((plot) => setSpice((m) => new Map(m).set(d.dir!, plot)), (e: Error) => setSpice((m) => new Map(m).set(d.dir!, e.message)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, doneKey]);
  const inView = s ? stretchIn(s.detail, x) : [];
  const spiceOf = useMemo(() => {
    const m = new Map<string, { from: number; to: number; x: number[]; y: number[] }[]>();
    for (const q of shown) m.set(q.name, inView.flatMap((d) => {
      const data = spice.get(d.dir!);
      const c = data && typeof data !== "string" ? spiceTrace(data, q.net) : undefined;
      return c ? [{ from: d.from, to: d.to, ...c }] : [];
    }));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [names, spice, inView.map((d) => d.id).join()]);
  const unread = inView.map((d) => spice.get(d.dir!)).find((v) => typeof v === "string") as string | undefined;
  const said = [...new Set(inView.flatMap((d) => d.notes ?? []))];
  const working = s?.detail.some((d) => d.state === "running");
  const [asking, setAsking] = useState(false);
  const look = (d: Pick<LiveDetail, "from" | "to">) => own({ min: d.from, max: d.to });
  // The stretch asked for here is shown when it is ready.
  const waiting = useRef<string>(undefined);
  useEffect(() => {
    const d = s?.detail.find((q) => q.id === waiting.current);
    if (!d || d.state === "running") return;
    waiting.current = undefined;
    if (d.state === "done") look(d);
  });
  const detail = async () => {
    const r = s && stretchAt(s);
    if (!client || !r) return;
    setAsking(true);
    try {
      waiting.current = (await client.call("live.detail", { ...r, run: s.id })).id;
    } catch (e) {
      toast((e as Error).message);
    }
    setAsking(false);
  };

  // ---------- Moving the run: one step at a time while scrubbing ----------
  const move = useRef<{ busy: boolean; to?: number }>({ busy: false });
  const seek = (t: number) => {
    const m = move.current;
    m.to = Math.min(Math.max(0, t), s?.reached ?? 0);
    if (m.busy) return;
    m.busy = true;
    void (async () => {
      while (m.to !== undefined) {
        const to = m.to;
        delete m.to;
        await live.act({ do: "seek", t: to });
      }
      m.busy = false;
    })();
  };

  // Space plays and pauses, as Play says, also from the timeline; a button in focus keeps its own Space (as in the Code window).
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const see = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    see.observe(root.current!);
    return () => see.disconnect();
  }, []);
  const roomy = width >= 720;
  const [serialAsked, setSerialAsked] = useState<boolean>();
  const serial = serialAsked ?? roomy; // folded away where the waveforms need the room
  const elsewhere = useControlsInView();
  const controls = !program || elsewhere !== program.name;
  const keys = (e: React.KeyboardEvent) => {
    if (e.key !== " " || e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || (e.target as Element).closest("button, a, select, input:not([type=range])")) return;
    e.preventDefault();
    if (program?.buildState !== "none" || s) playPause(live, program?.name);
  };

  const empty = !s;
  return (
    <div className="wb plot-panel live-plot" ref={root} tabIndex={-1} data-own-keys onKeyDown={keys} data-live={s?.status ?? "none"} data-x={s ? `${x.min} ${x.max}` : ""}>
      <div className="wb-bar plot-bar live-bar">
        <strong className="plot-title">{program?.code.title ?? "Live run"}{s ? <span className="muted plot-when"> live on {s.ref}</span> : null}</strong>
        {controls && <RunControls live={live} program={program?.name} disabled={program && program.buildState === "none" ? "Build the program first (Code window)" : undefined} />}
        <span className="plot-grow" />
        {!empty && (
          <>
            <button className={`chip${view.kind === "follow" ? " on" : ""}`} aria-pressed={view.kind === "follow"} onClick={() => setView(FOLLOW)} title="The last seconds, moving with the run">Follow</button>
            <button className={`chip${view.kind === "whole" ? " on" : ""}`} aria-pressed={view.kind === "whole"} onClick={() => setView({ kind: "whole" })} title="Everything run so far">Whole run</button>
            <button className="chip" onClick={() => void detail()} disabled={asking || working || !s.reached} title="Run this stretch again with every part's SPICE model, starting from the run's state here">{asking || working ? "Simulating in detail…" : <>Simulate {DETAIL_S * 1000} ms <span className="live-long">here in detail</span></>}</button>
            <button className={`chip${serial ? " on" : ""}`} aria-pressed={serial} onClick={() => setSerialAsked(!serial)} title="What the program sent over serial">Serial</button>
          </>
        )}
      </div>
      {empty ? (
        <div className="wb-body plot-empty-body">
          {live.ended && <p role="status">{live.ended}</p>}
          <p className="muted">{program ? "Nothing is running. Play starts the program with its circuit; its pins and nets are drawn here as it runs." : "This cell has no program to run yet. Write one in the Code window."}</p>
        </div>
      ) : (
        <div className={`wb-body plot-main${roomy ? "" : " live-stacked"}`}>
          <div className="plot-box plot-strips" ref={strips}>
            <div className="plot-legend live-chips" role="group" aria-label="Signals">
              {all.map((q) => {
                const on = shown.includes(q);
                return <button key={q.name} className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => toggle(q.name)}>{signalLabel(q)}</button>;
              })}
            </div>
            {unread && <div className="wb-message error" role="alert">Couldn't read the detailed run: {unread}</div>}
            {said.length > 0 && <div className="wb-message" data-testid="live-spice-notes">In full SPICE here: {said.join(" ")}</div>}
            {!shown.length && <div className="wb-message">Nothing plotted. Pick a signal above.</div>}
            {shown.map((q, i) => {
              const quick = traces.get(q.name);
              const real = spiceOf.get(q.name) ?? [];
              const inside = real.some((d) => d.from <= x.min + 1e-9 && d.to >= x.max - 1e-9);
              const values = inside ? real.flatMap((d) => d.y.filter((_, k) => d.x[k]! >= x.min && d.x[k]! <= x.max)) : [];
              const swing = values.length ? values.reduce((a, v) => Math.max(a, v), -Infinity) - values.reduce((a, v) => Math.min(a, v), Infinity) : 0;
              const words = inside ? `full SPICE${swing > 0 && swingWords(swing) ? `, ${swingWords(swing)}` : ""}; dashed: the quick run` : real.length ? "full SPICE in the shaded stretch, quick run around it" : quick && shapeOf(quick) === "average" ? "quick run, switching: drawn as its average, zoom in for the pulses" : "quick run";
              return (
                <div className="plot-strip" key={q.name} data-signal={q.name}>
                  <div className="plot-legend live-legend">
                    <i className="live-key" style={{ background: colourOf(q) }} />
                    <span>{signalLabel(q)}</span>
                    <span className="muted small live-words" title={words}>{words}</span>
                  </div>
                  <LiveStrip label={signalLabel(q)} colour={colourOf(q)} data={{ quick, spice: real }} unit={q.unit} x={x} t={s.t} details={s.detail} dark={z.dark} last={i === shown.length - 1} onSeek={(t) => (own(x), seek(t))} onZoom={(at, f) => (view.kind === "follow" && s.status === "playing" ? setView({ kind: "follow", span: followZoom(view.span, f) }) : own(zoomed(x, at, f, s.reached)))} onBox={own} onPan={(from, dt) => own({ min: from.min + dt, max: from.max + dt })} />
                </div>
              );
            })}
          </div>
          {serial && <aside className="sim-serial live-serial" aria-label="Serial output">
            <strong>Serial output</strong>
            {s.takesSerial && client && <SerialIn client={client} board={s.ref} run={s.id} />}
            {s.serial.length ? (
              <table aria-label="Serial output"><tbody>{s.serial.slice(-200).reverse().map((l, i) => <tr key={`${l.t}-${i}`}><td className="muted"><button className="live-when" onClick={() => seek(l.t)} title="Move the run to when this was sent">{clock(l.t)}</button></td><td>{l.text}</td></tr>)}</tbody></table>
            ) : <p className="muted small">Nothing sent yet.</p>}
          </aside>}
        </div>
      )}
      {s && <Timeline state={s} brief={!roomy || !controls} onSeek={seek} onStretch={look} />}
    </div>
  );
}
