/**
 * Get shared parts (Qixi Q0057, batch 43 l2), one panel for both apps' Library views and Settings → Agents ask: says
 * what it downloads and from where, downloads only on the click, shows what would change, and writes only when the person
 * takes it. The same panel updates. An agent's request waits in it (`libraries.getShared`, core library-protocol.ts).
 */
import { actorLabel, type SessionClient, type SharedLibraryState, type SharedPartChange } from "@zhinu/core";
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
  const detail = p.change === "changed" ? [p.version === undefined ? "" : p.from === undefined ? `version ${p.version}` : `version ${p.from} → ${p.version}`, p.what?.join(", ")].filter(Boolean).join(": ") : p.change === "yours" || p.change === "refused" ? p.why : p.description;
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

export function GetSharedParts({ client, onClose, onShow, toast }: { client: SessionClient; onClose?(): void; onShow?(library: string): void; toast?(text: string): void }) {
  const [s, unread] = useSharedLibrary(client);
  const [error, setError] = useState<string>();
  const [said, setSaid] = useState<string>();
  const [back, setBack] = useState<string[]>([]);
  const offer = s?.offer;
  useEffect(() => setBack([]), [offer?.commit]);
  const call = (params: { take?: string; bringBack?: string[] }) => {
    setError(undefined);
    setSaid(undefined);
    client.call("libraries.getShared", params).then((r) => {
      if (r.status === "look") return;
      setSaid(r.status === "current" ? "Nothing new to take." : r.text);
      if (r.status === "taken") toast?.(r.text);
    }, (e: Error) => setError(e.message));
  };
  const no = (ask?: string) => client.call("libraries.declineShared", ask ? { ask } : {}).catch((e: Error) => setError(e.message));
  const close = () => {
    if (offer) void no();
    onClose?.();
  };
  const takes = (offer?.takes ?? 0) + back.length;
  return (
    <section className="libview-addcell libview-form" aria-label="Get shared parts">
      <h3>Shared parts</h3>
      {s?.asks.map((a) => (
        <div key={a.id} className="rv" role="note" aria-label="An agent asks">
          <div>{actorLabel(a.by)} asks for the shared parts.{a.why ? ` “${a.why}”` : ""}</div>
          <div className="rv-actions"><button type="button" className="mini" onClick={() => void no(a.id)}>Refuse</button></div>
        </div>
      ))}
      {s && !offer && (
        <>
          <div>Parts people share: symbols, 3D shapes, datasheet numbers and simulation models. They come from other people and AI: a part is unverified unless it says otherwise.</div>
          <div className="muted">Downloads the whole library, one file, from <span className="shared-url">{s.source.url}</span> into {s.folder}/ in your knowledge base. Nothing about you or your designs is sent. You see what changes before anything is written.</div>
        </>
      )}
      {s?.installed && !offer && <div className="muted">You have {s.installed.parts} part{s.installed.parts === 1 ? "" : "s"}, taken {s.installed.at.slice(0, 10)} (commit {s.installed.commit.slice(0, 7)}).</div>}
      {offer && (
        <>
          <div className="muted">Downloaded {size(offer.bytes)}, commit {offer.commit.slice(0, 7)}. Nothing is written yet.</div>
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
        </>
      )}
      {(error ?? unread) && <div className="fp-warn" role="alert">{error ?? unread}</div>}
      {said && <div role="status">{said}</div>}
      <div className="libview-actions">
        {offer && takes > 0 && <button type="button" className="primary" disabled={s.busy} onClick={() => call({ take: offer.commit, ...(back.length ? { bringBack: back } : {}) })}>Take {takes} part{takes === 1 ? "" : "s"}</button>}
        {s && !offer && <button type="button" className="primary" disabled={s.busy} onClick={() => call({})}>{s.busy ? "Downloading…" : s.installed ? "Look for changes" : "Download"}</button>}
        {onShow && s?.installed && !offer && <button type="button" className="mini" onClick={() => onShow("shared")}>Show them</button>}
        {onClose ? <button type="button" className="mini" onClick={close}>{offer && takes > 0 ? "Take nothing" : "Close"}</button> : offer && <button type="button" className="mini" onClick={() => void no()}>Take nothing</button>}
      </div>
    </section>
  );
}
