/**
 * Get libraries (Qixi Q0577; the shared parts' panel of Q0057 before), one panel for both apps' Library views and
 * Settings → Agents ask: each library that can be got, what is in it, what is here and whether there is something newer.
 * One download has them all; it happens only on the click, and a library is written only when the person takes that one
 * after seeing what changes. An agent's request waits in it (`libraries.getShared`, core library-protocol.ts).
 */
import { actorLabel, libraryTitle, type PublicLibraryState, type SessionClient, type SharedLibraryState, type SharedPartChange } from "@zhinu/core";
import { useEffect, useState } from "react";
import { isOwner } from "../chat/is-owner.ts";

/** The library's state, live; undefined until it is known, and for someone who isn't the owner. */
export function useSharedLibrary(client: SessionClient | undefined): [SharedLibraryState | undefined, string | undefined] {
  const [state, setState] = useState<SharedLibraryState>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!client || !isOwner(client)) return;
    let live = true;
    client.call("libraries.shared", {}).then((s) => live && setState(s), (e: Error) => live && setError(e.message));
    const off = client.on("sharedLibrary", (s) => (setState(s), setError(undefined)));
    return () => ((live = false), off());
  }, [client]);
  return [state, error];
}

/** How many agents wait for the shared parts: beside the add-ons they ask for, on the Settings button and its section. */
export const useSharedAsks = (client: SessionClient | undefined): number => useSharedLibrary(client)[0]?.asks.length ?? 0;

const GROUPS: [SharedPartChange["change"], string][] = [
  ["new", "New"], ["changed", "Changed"], ["yours", "Yours, left as they are"], ["deleted", "Deleted here"], ["refused", "Refused"], ["gone", "No longer shared, kept here"], ["same", "The same"],
];
const size = (bytes: number) => (bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} kB` : `${(bytes / 1e6).toFixed(1)} MB`);

function Part({ p, back, onBack }: { p: SharedPartChange; back: boolean; onBack(on: boolean): void }) {
  const detail = p.change === "changed" ? [p.version === undefined ? "" : p.from === undefined ? `version ${p.version}` : `version ${p.from} → ${p.version}`, p.what?.join(", ")].filter(Boolean).join(": ") : p.change === "yours" || p.change === "refused" ? p.why : p.movedTo ? `now in ${libraryTitle(p.movedTo)}` : p.description;
  return (
    <li data-part={p.name} data-change={p.change}>
      <b>{p.name}</b>{detail ? <> <span className="muted">{detail}</span></> : null}
      {p.mistake && <div className="fp-warn">Version {p.from} has a known mistake: {p.mistake}</div>}
      {p.changes?.map((c) => c.note && <div key={c.version}>{p.changes!.length > 1 ? `${c.version}: ` : ""}{c.note}</div>)}
      {p.change !== "refused" && p.change !== "same" && p.notes?.map((n) => <div key={n} className="fp-warn">{n}</div>)}
      {p.change === "deleted" && <label><input type="checkbox" checked={back} onChange={(e) => onBack(e.target.checked)} /> Bring back</label>}
    </li>
  );
}

/** What is newer, in a few words. Before a look: nothing to say. */
function newest(l: PublicLibraryState): string {
  if (l.missing) return "not published yet";
  if (!l.offer) return "";
  const n = (c: SharedPartChange["change"]) => l.offer!.parts.filter((p) => p.change === c).length;
  const said = [n("new") && `${n("new")} new`, n("changed") && `${n("changed")} changed`, n("yours") && `${n("yours")} yours, kept`, n("refused") && `${n("refused")} refused`].filter(Boolean).join(", ");
  return said || (l.offer.takes ? "the same parts" : "up to date");
}

export function GetLibraries({ client, onClose, onShow, toast }: { client: SessionClient; onClose?(): void; onShow?(library: string): void; toast?(text: string): void }) {
  const [s, unread] = useSharedLibrary(client);
  const [error, setError] = useState<string>();
  const [said, setSaid] = useState<string>();
  const [back, setBack] = useState<string[]>([]);
  /** The library whose changes are shown. */
  const [pick, setPick] = useState<string>();
  const looked = s?.libraries.some((l) => l.offer);
  const commit = s?.offer?.commit ?? s?.libraries.find((l) => l.offer)?.offer?.commit;
  useEffect(() => setBack([]), [commit, pick]);
  // The one with something to take, or to say (a part edited here stays as it is), is shown at once when it is the only one.
  const withNews = s?.libraries.filter((l) => l.offer?.takes || l.offer?.parts.some((p) => p.change === "yours" || p.change === "refused")) ?? [];
  const shown = s?.libraries.find((l) => l.library === pick && l.offer) ?? (withNews.length === 1 ? withNews[0] : undefined);
  const offer = shown?.offer;
  const call = (params: { library?: string; take?: string; bringBack?: string[] }) => {
    setError(undefined);
    setSaid(undefined);
    client.call("libraries.getShared", params).then((r) => {
      if (r.status === "look") return;
      setPick(undefined);
      setSaid(r.status === "current" ? "Nothing new to take." : r.text);
      if (r.status === "taken") toast?.(r.text);
    }, (e: Error) => setError(e.message));
  };
  const no = (ask?: string) => client.call("libraries.declineShared", ask ? { ask } : {}).catch((e: Error) => setError(e.message));
  const close = () => {
    if (looked) void no();
    onClose?.();
  };
  const takes = (offer?.takes ?? 0) + back.length;
  return (
    <section className="libview-addcell libview-form" aria-label="Get libraries">
      <h3>Get libraries</h3>
      {s?.asks.map((a) => (
        <div key={a.id} className="rv" role="note" aria-label="An agent asks">
          <div>{actorLabel(a.by)} asks for the shared parts.{a.why ? ` “${a.why}”` : ""}</div>
          <div className="rv-actions"><button type="button" className="mini" onClick={() => void no(a.id)}>Refuse</button></div>
        </div>
      ))}
      {s && (
        <div className="libview-table-wrap">
          <table className="libview-table" aria-label="Libraries">
            <thead><tr><th>Library</th><th>What's in it</th><th>Yours</th><th>Newest</th><th /></tr></thead>
            <tbody>
              {s.libraries.map((l) => (
                <tr key={l.library} data-library={l.library}>
                  <td>{l.installed && onShow ? <button type="button" className="link" onClick={() => onShow(l.library)}>{l.title}</button> : <b>{l.title}</b>}</td>
                  <td>{l.about}</td>
                  <td>{l.installed ? <span title={`Commit ${l.installed.commit.slice(0, 7)}, taken by ${l.installed.by}`}>{l.installed.parts} part{l.installed.parts === 1 ? "" : "s"}, {l.installed.at.slice(0, 10)}</span> : <span className="muted">not here</span>}</td>
                  <td>{newest(l) || <span className="muted">not looked yet</span>}</td>
                  <td>{l.offer && l !== shown && l.offer.parts.length > 0 && <button type="button" className="mini" onClick={() => setPick(l.library)}>{!l.offer.takes ? "See" : l.installed ? "Update…" : "Get…"}</button>}</td>
                </tr>
              ))}
              <tr><td>{libraryTitle("generic")} and KiCad</td><td>Symbols and footprints to draw with</td><td colSpan={3} className="muted">come with Qixi</td></tr>
            </tbody>
          </table>
        </div>
      )}
      {s && !looked && <div className="muted">These parts come from other people and AI: a part is unverified unless it says otherwise. Looking downloads one file from <span className="shared-url">{s.source.url}</span>. Nothing about you or your designs is sent, and you see what changes before anything is written.</div>}
      {shown && offer && (
        <div role="region" aria-label={`Changes in ${shown.title}`}>
          <div className="libview-head">{shown.title}</div>
          <div className="muted">Downloaded {size(offer.bytes)}, commit {offer.commit.slice(0, 7)}. Nothing is written yet. It goes to {shown.folder}/ in your knowledge base.</div>
          {GROUPS.map(([change, title]) => {
            const parts = offer.parts.filter((p) => p.change === change);
            return parts.length ? (
              <div key={change} role="group" aria-label={title}>
                <div className="libview-head">{title} ({parts.length})</div>
                {change === "changed" && <div className="muted">Cells that use them keep the version they have. The Library view offers the new one there.</div>}
                <ul className="shared-parts">{parts.map((p) => <Part key={p.name} p={p} back={back.includes(p.name)} onBack={(on) => setBack((b) => (on ? [...b, p.name] : b.filter((x) => x !== p.name)))} />)}</ul>
              </div>
            ) : null;
          })}
        </div>
      )}
      {(error ?? unread) && <div className="fp-warn" role="alert">{error ?? unread}</div>}
      {said && <div role="status">{said}</div>}
      <div className="libview-actions">
        {shown && offer && takes > 0 && <button type="button" className="primary" disabled={s!.busy} onClick={() => call({ library: shown.library, take: offer.commit, ...(back.length ? { bringBack: back } : {}) })}>Take {takes} part{takes === 1 ? "" : "s"}</button>}
        {s && !looked && <button type="button" className="primary" disabled={s.busy} onClick={() => call({})}>{s.busy ? "Downloading…" : "Look for changes"}</button>}
        {onClose ? <button type="button" className="mini" onClick={close}>Close</button> : looked && <button type="button" className="mini" onClick={() => void no()}>Take nothing</button>}
      </div>
    </section>
  );
}
