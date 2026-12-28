/**
 * Settings, Backups (Qixi Q0065), in both apps, for the owners of a Qixi on a server: which backups there are, whether
 * the last one worked, one now, and a download to keep somewhere else. Says what is in the file before it is fetched.
 */
import { useCallback, useEffect, useState } from "react";
import { type BackupFile, type BackupKind, type BackupsState, kbAddress, kbPrefix } from "@zhinu/core";
import { useGone } from "../reconnect.ts";
import type { SettingsClient } from "./sections.tsx";

const REFRESH_MS = 5000;
const KIND: Record<BackupKind, string> = { nightly: "nightly", asked: "asked for here", hand: "made on the server", update: "before an update" };
const time = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
export function size(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let n = bytes, i = 0;
  while (n >= 1000 && i < units.length - 1) n /= 1000, i++;
  return `${n.toFixed(i && n < 10 ? 1 : 0)} ${units[i]}`;
}

/** Where the browser fetches it: in the knowledge base this page is of. */
export const downloadAt = (l: { path: string }): string => kbAddress(l.path);

export function BackupsSection({ client }: { client: SettingsClient }) {
  const [s, setS] = useState<BackupsState>();
  const [error, setError] = useState("");
  const [sure, setSure] = useState(false);
  // Qixi stops while one is made, and the connection with it. The page loads itself again by its one rule (reconnect.ts).
  const gone = useGone(client);
  const load = useCallback(() => client.call("backups.list", {}).then(setS, () => undefined), [client]);
  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);
  const make = () => {
    setSure(false);
    client.call("backups.make", {}).then((x) => (setS(x), setError("")), (e: Error) => setError(e.message));
  };
  const download = (b: BackupFile, designsOnly: boolean) =>
    client.call("backups.download", { name: b.name, ...(designsOnly ? { designsOnly } : {}) }).then((l) => {
      setError("");
      const a = document.createElement("a");
      a.href = downloadAt(l);
      a.download = l.file;
      a.click();
      setTimeout(() => void load(), 1000);
    }, (e: Error) => setError(e.message));
  if (gone) return <p role="status">Qixi has stopped, as it does for a backup. When it is back, this page loads again, or offers Reload under the bar if you typed something on it. Then look here once more, in Settings under Backups.</p>;
  if (!s) return <p className="muted">Loading…</p>;
  if (s.problem) return <p role="alert" className="error">{s.problem}</p>;
  const busy = !!s.asked || !!s.downloading;
  return (
    <>
      <p>The server makes a backup every night and keeps it on its own disk. If that disk breaks, the backups are gone with it: download one now and then, and keep it on another machine.</p>
      {s.old && <p role="alert" className="error">{s.lastGood ? `The last good backup is from ${time(s.lastGood)}, more than two days ago.` : "There is no backup yet that was checked and found good."}</p>}
      {s.last && <p role="status">{s.last.ok ? `The last one worked: ${time(s.last.at)}, ${KIND[s.last.kind]}. It was compared with the data and is whole.` : `The last one failed: ${time(s.last.at)}, ${KIND[s.last.kind]}${s.last.why ? `. Why: ${s.last.why}` : ""}.`}</p>}
      {s.unfinished && <p role="alert" className="error">A backup was interrupted at {time(s.unfinished.at)}. What it left on the server ({size(s.unfinished.bytes)}) holds everything too, with keys. The next backup removes it.</p>}
      <div className="chat-actions">
        {!sure && <button type="button" className="primary" disabled={busy} onClick={() => setSure(true)}>Make one now</button>}
        {s.asked && <span className="muted">Being made since {time(s.asked)}. Qixi stops for the copy.</span>}
        {s.downloading && <span className="muted">{s.downloading.person} is downloading one. One at a time.</span>}
      </div>
      {sure && (
        <div role="group" aria-label="Make a backup now">
          <p>Qixi stops while the data is copied. Everyone here is interrupted, and simulations that are running end. Open pages load again by themselves, or offer Reload where something was typed.</p>
          <div className="chat-actions">
            <button type="button" className="primary" onClick={make}>Stop Qixi and make it</button>
            <button type="button" className="mini" onClick={() => setSure(false)}>Cancel</button>
          </div>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <h4>What is in a download</h4>
      <p><strong>Everything, with keys:</strong> all designs with their history and chats, and Qixi's settings: the people, their sign-in data, and the AI keys entered here. It isn't encrypted, so whoever has the file has all of that. Keep it where only you get to it, and don't send it to anyone. A new server can be set up from it.</p>
      <p><strong>Designs only:</strong> the same designs, history and chats, without the settings: no AI keys, no sign-in data. The names of who did what stay in the history, and so does anything secret that somebody typed into a design or a chat.</p>
      {kbPrefix() && <p><strong>Not in a download:</strong> the knowledge bases that people here have of their own or with others. The server backs them up too, in files that only whoever runs it can read, and copy to another machine.</p>}
      <h4>Backups on the server</h4>
      {!s.backups.length && <p className="muted">None yet.</p>}
      <ul className="people-list" aria-label="Backups">
        {s.backups.map((b) => (
          <li key={b.name} className="chat-actions">
            <span>{time(b.at)} <span className="muted">{KIND[b.kind]}, {size(b.bytes)}{b.state === "unchecked" ? ", not checked" : ""}</span>{b.state === "damaged" && <strong className="error"> damaged</strong>}</span>
            {b.state !== "damaged" && <>
              <button type="button" className="mini" disabled={busy} aria-label={`Download everything, with keys, of ${time(b.at)}`} onClick={() => void download(b, false)}>Download everything, with keys</button>
              <button type="button" className="mini" disabled={busy} aria-label={`Download designs only of ${time(b.at)}`} onClick={() => void download(b, true)}>Download designs only</button>
            </>}
          </li>
        ))}
      </ul>
    </>
  );
}
