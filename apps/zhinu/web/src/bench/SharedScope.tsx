/**
 * Scopes on people's own desks, in Lab (Qixi Q0116): connecting one's own through this browser, who shares what, and the
 * strip on the live window with its settings and numbers. Watching works in any browser and on a phone.
 */
import { type LabWhoMay, type LabMeasured, type LabPerson, type LabScopeSettings, type LabShared, type LabSharedFrame, type SessionClient, siFormat } from "@zhinu/core";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { openTab } from "../workbench/tabs.ts";
import { allowedBefore, cantShareHere, changeScope, chooseWho, peopleToChoose, shareScope, stopSharing, useSharing } from "./share.ts";
import { fitScope, inWords as settingsInWords, steps } from "./fit.ts";
import type { UsbDevice } from "./usb-tmc.ts";
import "./bench.css";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
const levelOf = (client: Pick<SessionClient, "hello">) => client.hello.access?.level ?? "owner";
const mayEdit = (client: Pick<SessionClient, "hello">) => levelOf(client) !== "viewer";
const watch = (s: Pick<LabShared, "id" | "model" | "by">) => openTab({ tab: "plot", title: `Live: ${s.model} of ${s.by}`, live: { id: s.id, name: `${s.model} of ${s.by}`, channels: [] } });

/** The list of shared scopes, kept up to date; undefined until it was read. */
export function useShared(client: SessionClient | undefined): { shares: LabShared[] | undefined; ended?: { id: string; text: string } } {
  const [s, set] = useState<{ shares: LabShared[] | undefined; ended?: { id: string; text: string } }>({ shares: undefined });
  useEffect(() => {
    if (!client) return;
    let on = true;
    set({ shares: undefined });
    const off = client.on("labShared", (e) => set((was) => ({ shares: e.shares, ...(e.ended ? { ended: e.ended } : was.ended ? { ended: was.ended } : {}) })));
    client.call("lab.shared.list", {}).then((shares) => on && set((was) => (was.shares ? was : { ...was, shares })), () => on && set((was) => ({ ...was, shares: was.shares ?? [] })));
    return () => ((on = false), off());
  }, [client]);
  return s;
}

function Problem({ p }: { p: NonNullable<ReturnType<typeof useSharing>["problem"]> }) {
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast(`${what} copied`), () => toast("This browser didn't let Qixi copy: select the text instead"));
  return (
    <div role="alert" className="lab-note" data-testid="share-problem">
      <p className="error-text">{p.text}</p>
      {p.line && (
        <>
          <textarea readOnly rows={3} aria-label="Line for the terminal" value={p.line} onFocus={(e) => e.target.select()} />
          <p className="muted small">{p.lineDoes}</p>
          <button className="mini" onClick={() => void copy(p.line!, "Line")}>Copy line</button>{" "}
        </>
      )}
      {p.details && <button className="mini" title={p.details} onClick={() => void copy(`${p.details}\n${navigator.userAgent}`, "Details")}>Copy details</button>}
    </div>
  );
}

/** A Fit nobody ended left the scope changed: what it was, for whoever wants it back. */
const BrokenFit = ({ s }: { s: LabShared }) => (s.fitBroken ? <p className="small" data-testid="fit-broken">Fit was broken off; before it: {settingsInWords(s.fitBroken)}.</p> : null);

/** Whom the sharer lets see their scope, and who of them may change its settings. The list is kept in this tab and checked in it (share.ts). */
function WhoMay({ client, access }: { client: SessionClient; access: LabWhoMay }) {
  const [people, setPeople] = useState<LabPerson[]>([]);
  useEffect(() => {
    let on = true;
    const load = () => void peopleToChoose(client).then((p) => on && setPeople(p), () => undefined);
    load();
    const t = setInterval(load, 10_000); // somebody let in meanwhile
    return () => ((on = false), clearInterval(t));
  }, [client]);
  const choose = (a: LabWhoMay) => void chooseWho(a).catch((e: Error) => toast(e.message));
  const sees = (p: LabPerson) => access.see === "everyone" || (access.see === "people" && access.people.includes(p.id));
  const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const see = (to: LabWhoMay["see"], label: string) => <button type="button" className={`chip${access.see === to ? " on" : ""}`} aria-pressed={access.see === to} onClick={() => choose({ see: to, people: to === "people" ? access.people : [], change: to === "everyone" ? access.change : to === "me" ? [] : access.change.filter((id) => access.people.includes(id)) })}>{label}</button>;
  return (
    <div role="group" aria-label="Who sees your scope">
      <div className="row">Who sees it: {see("me", "Only me")}{see("people", "People I pick")}{see("everyone", "Everyone here")}</div>
      {access.see !== "me" && !people.length && <p className="muted small">Nobody else is in this Qixi yet.</p>}
      {access.see !== "me" && people.map((p) => (
        <div className="row" key={p.id} role="group" aria-label={p.name}>
          <span>{p.name}</span>
          {access.see === "people" && <button type="button" className={`chip${sees(p) ? " on" : ""}`} aria-pressed={sees(p)} onClick={() => choose({ ...access, people: flip(access.people, p.id), change: access.change.filter((id) => id !== p.id || !sees(p)) })}>Sees it</button>}
          {p.edits ? <button type="button" className={`chip${access.change.includes(p.id) ? " on" : ""}`} aria-pressed={access.change.includes(p.id)} disabled={!sees(p)} title="Volts per division, position, time per division, trigger and channels. Nothing else" onClick={() => choose({ ...access, change: flip(access.change, p.id) })}>May change settings</button> : <span className="muted small">may only look in this Qixi</span>}
        </div>
      ))}
    </div>
  );
}

/** Lab's part about scopes on people's desks. `alone`: the window has nothing else (everyone but the owner). */
export function SharedScopes({ client, gone, alone }: { client: SessionClient; gone: boolean; alone?: boolean }) {
  const mine = useSharing(), { shares, ended } = useShared(client);
  const [before, setBefore] = useState<UsbDevice[]>([]);
  const can = cantShareHere(), edit = mayEdit(client);
  useEffect(() => {
    if (can || !edit || mine.state !== "off") return;
    let on = true;
    void allowedBefore().then((d) => on && setBefore(d));
    return () => void (on = false);
  }, [can, edit, mine.state]);
  const connect = (d?: UsbDevice) => void shareScope(client, d).then((s) => s && watch(s));
  const others = (shares ?? []).filter((s) => s.id !== mine.share?.id);
  return (
    <section className="lab-shared" aria-label="Scopes on people's desks">
      {alone && <p className="muted lab-note">Here you see an oscilloscope on your own desk, or one that somebody else shares. This server's own instruments are the server admin's.</p>}
      {mine.state === "on" && mine.share ? (
        <div className="item" data-testid="my-share">
          <div className="row">
            <strong>Your {mine.share.model} is connected.</strong>
            <button className="primary" onClick={() => watch(mine.share!)}>Show the trace</button>
            <button className="mini" onClick={stopSharing}>Disconnect</button>
          </div>
          <BrokenFit s={mine.share} />
          {!mine.share.alone && <WhoMay client={client} access={mine.share.access ?? { see: "me", people: [], change: [] }} />}
          <p className="muted small">It stays connected while this browser tab is open, and only what a scope needs passes: its traces and these settings.{!mine.share.alone && " The trace passes through this Qixi's server, so whoever runs the server could see it."}</p>
          {!!mine.changes?.length && (
            <ul className="small" aria-label="Settings others changed">
              {mine.changes.slice(0, 6).map((c, i) => <li key={`${c.at}-${i}`}>{c.who}: {c.what} <span className="muted">{new Date(c.at).toLocaleTimeString()}</span></li>)}
            </ul>
          )}
          {mine.refused && <p className="error-text" data-testid="share-refused">Not let through to your scope: "{mine.refused.cmd}" ({mine.refused.why}){mine.refused.times > 1 ? `, and ${mine.refused.times - 1} more` : ""}.</p>}
        </div>
      ) : !edit ? (
        <p className="lab-note" data-testid="share-viewer">You may look at this Qixi, not edit it, so you can't connect a scope of your own. The server admin can change that: Settings, Server, People, your name, Editor.</p>
      ) : can ? (
        <p className="lab-note" data-testid="share-cant">{can}</p>
      ) : (
        <div className="lab-note">
          <div className="row">
            {before[0] && <button className="primary" disabled={gone || mine.state !== "off"} onClick={() => connect(before[0])}>{mine.state === "connecting" ? "Connecting…" : `Connect ${before[0].productName?.replace(/[^\w.()+ -]/g, "").slice(0, 30) || "the scope from before"}`}</button>}
            <button className={before[0] ? "mini" : "primary"} disabled={gone || mine.state !== "off"} onClick={() => connect()}>{mine.state === "connecting" && !before[0] ? "Connecting…" : before[0] ? "Connect another scope" : "Connect a scope"}</button>
          </div>
          <p className="muted small">For a USB oscilloscope plugged into this computer. Your browser shows a list: pick the scope there and press Connect. A private window forgets the choice, so it asks each time. Only you see the trace at first; then you choose who else does. It ends when you stop or close this tab. Works today with the Hantek DSO2000 series.</p>
        </div>
      )}
      {mine.state === "off" && mine.problem && <Problem p={mine.problem} />}
      {others.map((s) => (
        <div key={s.id} className="item row" data-testid="shared-scope">
          <strong>{s.model}</strong> <span>shared by {s.by}</span>
          <button className="primary" disabled={gone} onClick={() => watch(s)}>Watch</button>
          <BrokenFit s={s} />
        </div>
      ))}
      {shares && !others.length && mine.state !== "on" && <p className="muted lab-note" data-testid="none-shared">{ended && !mine.problem ? ended.text : "Nobody shares a scope now."}</p>}
    </section>
  );
}

const pick = (list: number[], now?: number) => (now === undefined ? "" : String(list.find((v) => Math.abs(v - now) < 1e-6 * v) ?? now));

const says = (m: LabMeasured, scale?: number): string => {
  if (m.cutOff) return `cut off at the ${m.cutOff}: the signal goes past the scope's screen, so no volts are given. Set more V/div${scale ? ` (now ${siFormat(scale)}V)` : ""} or move the trace.`;
  if (m.flat !== undefined) return `flat at ${siFormat(m.flat, 3)}V`;
  if (m.height === undefined) return "no points";
  return `height ${siFormat(m.height, 3)}V (from ${siFormat(m.low!, 3)}V to ${siFormat(m.high!, 3)}V), ${m.frequency !== undefined ? `${siFormat(m.frequency, 4)}Hz` : "no steady wave"}`;
};

const withSettings = (a: LabScopeSettings, b: LabScopeSettings): LabScopeSettings => ({
  ...a, ...b,
  channels: Object.fromEntries([...new Set([...Object.keys(a.channels ?? {}), ...Object.keys(b.channels ?? {})])].map((ch) => [ch, { ...a.channels?.[ch], ...b.channels?.[ch] }])),
  ...(a.trigger || b.trigger ? { trigger: { ...a.trigger, ...b.trigger } } : {}),
});
const inWords = (s: LabScopeSettings): string => [
  ...(s.timebase !== undefined ? [`${siFormat(s.timebase)}s/div`] : []),
  ...Object.entries(s.channels ?? {}).filter(([, c]) => c.enabled).map(([ch, c]) => `CH${ch} ${siFormat(c.scale ?? NaN)}V/div${c.probe ? `, probe ${c.probe}x` : ""}`),
  ...(s.trigger?.level !== undefined ? [`trigger CH${s.trigger.source ?? 1} at ${siFormat(s.trigger.level, 3)}V`] : []),
].join(", ");

/** In a narrow window the settings are one line in words that opens. */
function Fold({ wide, says, children }: { wide: boolean; says: string; children: ReactNode }) {
  return wide ? <>{children}</> : <details><summary>{says} <span className="muted">change</span></summary>{children}</details>;
}

/** From here on a trace counts as nearly all cut off, and its sentence goes in the middle of the plot (chosen). */
const NEARLY_ALL = 0.9;

/** Under the live window's bar: whose scope, how old the trace is, its settings (to change, where one may) and its numbers. */
export function SharedScopeStrip({ client, id, frame, got, middle, onFit }: { client: SessionClient; id: string; frame?: LabSharedFrame | undefined; /** When the frame came to this page. */ got?: number | undefined; /** Over the middle of the plot. */ middle?: HTMLElement | null; /** The traces have to run on while it is fitted. */ onFit?(): void }) {
  const mine = useSharing(), { shares } = useShared(client);
  const share = shares?.find((s) => s.id === id);
  /** Chosen here and not yet taken by the scope: shown at once, and gone again if it says otherwise. */
  const [asked, setAsked] = useState<{ n: number; to: LabScopeSettings }[]>([]);
  const count = useRef(0), box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const Watch = (el.ownerDocument.defaultView ?? window).ResizeObserver;
    const o = new Watch(() => setWide(el.clientWidth >= 760));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const [fresh, setFresh] = useState<{ after: number; settings: LabScopeSettings }>();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  // What the scope answered to a change holds until a trace taken after it comes.
  const has = fresh && fresh.after >= (frame?.n ?? 0) ? fresh.settings : frame?.settings;
  const s = has && asked.reduce((a, x) => withSettings(a, x.to), has);
  const may = !!share?.mayChange && !!s;
  const [fitting, setFitting] = useState<string>(), [fitted, setFitted] = useState<{ fits: boolean; text: string }>();
  const here = useRef(true), stop = useRef(false);
  useEffect(() => ((here.current = true), () => void (here.current = false)), []);
  const fit = () => {
    setFitted(undefined);
    setFitting("Looking at the signal");
    stop.current = false;
    onFit?.();
    const token = `${Date.now()}-${Math.random()}`, told = <T extends { settings: LabScopeSettings }>(r: T, n: number) => (here.current && setFresh({ after: n, settings: r.settings }), r);
    void fitScope(Math.max(frame?.n ?? 0, fresh?.after ?? 0), {
      begin: () => client.call("lab.shared.fit", { id, token, on: true }).then((r) => r.settings),
      frame: (after) => client.call("lab.shared.frame", { id, after }),
      set: (settings, was) => client.call("lab.shared.setup", { id, settings, fit: { token, ...(was ? { was } : {}) } }).then((r) => told(r, r.n)),
      settings: () => client.call("lab.shared.settings", { id }),
      end: (was) => client.call("lab.shared.fit", { id, token, on: false, ...(was ? { was } : {}) }),
      say: (text) => here.current && setFitting(text), on: () => here.current && !stop.current,
    }).then((end) => here.current && (setFitted(end), setFitting(undefined)));
  };
  const cut = frame?.measured.filter((m) => m.cutOff) ?? [];
  const nearlyAll = cut.filter((m) => (frame?.cut?.find((c) => c.channel === m.channel)?.share ?? 0) >= NEARLY_ALL);
  const inMiddle = !!middle && nearlyAll.length > 0;
  // One press for every channel that is cut off, beside the sentence that says so.
  const out = (
    <>
      {may && cut.length > 0 && !!frame?.cut?.length && <button className="mini primary" disabled={!!fitting} title="More volts per division, and the trace moved, step by step until nothing is cut off" onClick={fit}>Fit it to the signal</button>}
      {fitting && <><span role="status" data-testid="fitting">{fitting}…</span><button className="mini" title="Stop, and put the settings back as they were" onClick={() => { stop.current = true; setFitting("Stopping, when the trace it waits for is in or 15 s are over"); }}>Stop</button></>}
      {!fitting && fitted && (!fitted.fits || !cut.length) && <span role="status" className={fitted.fits ? "muted" : "error-text"} data-testid="fitted">{fitted.text}</span>}
    </>
  );
  const change = (to: LabScopeSettings) => {
    setFitted(undefined);
    const n = ++count.current;
    setAsked((a) => [...a, { n, to }]);
    const done = () => setAsked((a) => a.filter((x) => x.n !== n));
    changeScope(client, id, to).then((r) => (setFresh({ after: r.n, settings: r.settings }), done()), (e: Error) => (toast(e.message), done()));
  };
  const age = got === undefined ? undefined : Math.max(0, Math.round((Date.now() - got) / 1000));
  const times = steps(5e-9, 50, s?.timebase);
  return (
    <div ref={box} className="bench lab-strip" aria-label="Shared scope">
      <div className="lab-line-set">
        <strong>{share ? `${share.model}, ${share.mine ? "yours" : `shared by ${share.by}`}` : "Scope"}</strong>
        <span className="muted" data-testid="trace-age">{age === undefined ? "waiting for the first trace" : age < 2 ? "trace from just now" : `trace from ${age} s ago`}</span>
        {mine.share?.id === id && <button className="mini" onClick={stopSharing}>Disconnect</button>}
        {asked.length > 0 && <span className="muted" role="status">setting…</span>}
        {share && !share.mayChange && <span className="muted">You are watching: {share.by} hasn't let you change its settings.</span>}
        {frame?.measured.map((m) => (
          <span key={m.channel} className={m.cutOff ? "error-text" : ""} data-testid={`measured-${m.channel}`}><strong>CH{m.channel}</strong> {inMiddle && nearlyAll.includes(m) ? `cut off at the ${m.cutOff}` : says(m, s?.channels?.[m.channel]?.scale)}</span>
        ))}
        {!inMiddle && out}
        {inMiddle && createPortal(
          <div className="bench lab-middle" role="note" data-testid="cut-off">
            {nearlyAll.map((m) => <p key={m.channel}><strong>CH{m.channel}</strong> {says(m, s?.channels?.[m.channel]?.scale)}</p>)}
            <div className="lab-line-set">{out}</div>
          </div>, middle)}
      </div>
      {s && !may && (
        <p className="small" data-testid="scope-settings">{inWords(s)}</p>
      )}
      {s && may && (
        <Fold wide={wide} says={inWords(s)}>
        <fieldset className="lab-set" disabled={!!fitting} aria-label="Settings of the scope">
          <div className="lab-line-set">
            <label>Time/div <select aria-label="Time per division" value={pick(times, s.timebase)} onChange={(e) => change({ timebase: Number(e.target.value) })}>{times.map((v) => <option key={v} value={v}>{siFormat(v)}s</option>)}</select></label>
            <label>Trigger <select aria-label="Trigger channel" value={s.trigger?.source ?? 1} onChange={(e) => change({ trigger: { source: Number(e.target.value) } })}>{Object.keys(s.channels ?? {}).map((ch) => <option key={ch} value={ch}>CH{ch}</option>)}</select></label>
            <select aria-label="Trigger slope" value={s.trigger?.slope ?? "rise"} onChange={(e) => change({ trigger: { slope: e.target.value as "rise" } })}><option value="rise">rising</option><option value="fall">falling</option></select>
            <Volts label="at" name="Trigger level" value={s.trigger?.level} onSet={(level) => change({ trigger: { level } })} />
          </div>
          {Object.entries(s.channels ?? {}).map(([ch, c]) => {
            const volts = steps(0.002, 100, c.scale);
            return (
              <div className="lab-line-set" key={ch}>
                <button type="button" className={`chip${c.enabled ? " on" : ""}`} aria-pressed={!!c.enabled} onClick={() => change({ channels: { [ch]: { enabled: !c.enabled } } })}>CH{ch}</button>
                {c.enabled && (
                  <>
                    <label>V/div <select aria-label={`CH${ch} volts per division`} value={pick(volts, c.scale)} onChange={(e) => change({ channels: { [ch]: { scale: Number(e.target.value) } } })}>{volts.map((v) => <option key={v} value={v}>{siFormat(v)}V</option>)}</select></label>
                    <Volts label="position" name={`CH${ch} position`} value={c.offset} onSet={(offset) => change({ channels: { [ch]: { offset } } })} />
                    {c.probe !== undefined && <label title="Has to match the switch on the probe itself, which the scope can't see">probe <select aria-label={`CH${ch} probe`} value={String(c.probe)} onChange={(e) => change({ channels: { [ch]: { probe: Number(e.target.value) } } })}>{[...new Set([1, 10, 100, 1000, c.probe])].map((v) => <option key={v} value={v}>{v}x</option>)}</select></label>}
                  </>
                )}
              </div>
            );
          })}
        </fieldset>
        </Fold>
      )}
    </div>
  );
}

/** A number of volts, sent with Enter or on leaving the field; what the scope then has comes back into it. */
function Volts({ label, name, value, onSet }: { label: string; name: string; value?: number | undefined; onSet(v: number): void }) {
  const shown = value === undefined ? "" : String(Number(value.toPrecision(5)));
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const set = () => {
    const v = Number(text.replace(",", "."));
    if (text.trim() === "" || !Number.isFinite(v)) return setText(shown);
    if (text !== shown) onSet(v);
  };
  return <label>{label} <input className="short" inputMode="decimal" aria-label={name} value={text} onChange={(e) => setText(e.target.value)} onBlur={set} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /> V</label>;
}
