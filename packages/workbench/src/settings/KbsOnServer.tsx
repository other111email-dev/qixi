/**
 * The server's knowledge bases, for its admin (Qixi Q0141, docs/mockups/kbs-on-server-batch-58.html): whose each is, how large and
 * when it was last used, and pausing one. Nothing here opens one or says what is in it.
 */
import type { KbOnServer, KbsAsk, KbsServer } from "@zhinu/core";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { askKbs } from "../kbs/kbs.ts";
import { size } from "./Backups.tsx";

/** Sizes are looked at seldom: the server goes through every folder for them. */
const REFRESH_MS = 60_000;
/** The day as the server has it: a date without an hour, so nobody's time zone moves it. */
const day = (d: string) => (d === new Date().toISOString().slice(0, 10) ? "today" : new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }));

export function KbsOnServer() {
  const [s, setS] = useState<KbsServer>(), [error, setError] = useState(""), [asks, setAsks] = useState<string>(), [busy, setBusy] = useState(false);
  const act = useCallback(async (a: Extract<KbsAsk, { do: "server" | "pause" | "settings" }>) => {
    setBusy(a.do !== "server");
    try {
      const r = await askKbs(a);
      if (r.server) setS(r.server);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void act({ do: "server" });
    const t = setInterval(() => document.visibilityState === "visible" && void act({ do: "server" }), REFRESH_MS);
    return () => clearInterval(t);
  }, [act]);
  const pause = (k: KbOnServer, on: boolean) => void act({ do: "pause", id: k.id, on }).then(() => setAsks(undefined));
  return (
    <>
      <div className="server-head"><h4>Knowledge bases</h4></div>
      {error && <p className="error" role="alert">{error}</p>}
      {!s ? !error && <p className="muted">Looking…</p> : <>
        <ul className="server-list" aria-label="Knowledge bases on this server">
          {s.kbs.map((k) => {
            const whose = k.owners.join(", ") || "nobody", name = k.name ?? `A private one of ${whose}`;
            return (
              <li key={k.id}>
                <div className="server-line">
                  <span className="server-name">{k.name ?? <span className="muted">A private one</span>}{k.paused && <strong title={`Since ${day(k.paused)}`}> paused</strong>}</span>
                  <span>{k.kind === "shared" ? "the server's" : whose}</span>
                  <span className="muted">{k.bytes === undefined ? "" : size(k.bytes)}{k.used ? `, last used ${day(k.used)}` : ""}</span>
                  {k.kind !== "shared" && (k.paused
                    ? <button type="button" className="mini server-end" disabled={busy} aria-label={`Resume ${name}`} onClick={() => pause(k, false)}>Resume</button>
                    : <button type="button" className="mini server-end" disabled={busy} aria-label={`Pause ${name}`} onClick={() => setAsks(k.id)}>Pause…</button>)}
                </div>
                {asks === k.id && !k.paused && (
                  <div className="server-open" role="alertdialog" aria-label={`Pause ${name}?`}>
                    <p>What runs in it stops. Its people can look at it and copy projects out of it, and change nothing until you resume it.</p>
                    <div className="chat-actions">
                      <button type="button" className="mini" disabled={busy} onClick={() => pause(k, true)}>Pause it</button>
                      <button type="button" className="mini" onClick={() => setAsks(undefined)}>Cancel</button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <p className="muted settings-hint">You see this, and nothing that is in them. To look into one, its owner has to invite you.</p>
        <div className="chat-actions">
          <button type="button" className={`chip${s.everybodyLooks ? " on" : ""}`} aria-pressed={s.everybodyLooks} disabled={busy} onClick={() => void act({ do: "settings", everybodyLooks: !s.everybodyLooks })}>Everybody may look at Global</button>
          <span className="muted">{s.everybodyLooks ? "On: everybody on this server sees everything in it, with the names of who made it, and may copy projects out of it. Only who you let in changes it, or sees who is in it and what they write to each other." : "Off: only who you let in sees it."}</span>
        </div>
        <Most key={`${s.mostInOne} ${s.mostThrough}`} s={s} busy={busy} save={(n) => void act({ do: "settings", ...n })} />
      </>}
    </>
  );
}

function Most({ s, busy, save }: { s: KbsServer; busy: boolean; save(n: { mostInOne?: number; mostThrough?: number }): void }) {
  const [one, setOne] = useState(String(s.mostInOne)), [through, setThrough] = useState(String(s.mostThrough ?? ""));
  const same = Number(one) === s.mostInOne && (s.mostThrough === undefined || Number(through) === s.mostThrough);
  const go = (e: FormEvent) => (e.preventDefault(), save({ mostInOne: Number(one), ...(s.mostThrough === undefined ? {} : { mostThrough: Number(through) }) }));
  return (
    <form className="chat-actions" aria-label="How many people" onSubmit={go}>
      <label>At most <input className="field-input" type="number" min={2} max={200} required value={one} onChange={(e) => setOne(e.target.value)} aria-label="People in one knowledge base" style={{ width: "5em" }} /> people in one</label>
      {s.mostThrough !== undefined && <label title="Whom somebody invites who isn't a server admin, and whom those invite">and <input className="field-input" type="number" min={1} max={150} required value={through} onChange={(e) => setThrough(e.target.value)} aria-label="People through one person" style={{ width: "5em" }} /> who are new here through one person</label>}
      <button type="submit" className="mini" disabled={busy || same}>Save</button>
    </form>
  );
}
