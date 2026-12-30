/** Settings, Notifications (Q0260). */
import type { NoticeKind } from "@zhinu/core";
import { Setting } from "../settings/Settings.tsx";
import { type NoticesWay, setNotices, tryNotice, turnOff, turnOn, useNotices } from "./notices.ts";

const KINDS: readonly (readonly [NoticeKind, string])[] = [["answer", "An answer or drawing is ready"], ["asks", "An AI asks you something"], ["called", "Somebody calls you with @ in a room"]];
const WHY: Record<Exclude<NoticesWay, "web" | "app">, string> = {
  "old-app": "This version of the app can't show them. Get the newer app first.",
  iphone: "On an iPhone or iPad they need Qixi on the Home Screen (iOS 16.4 or newer): in Safari tap Share, then Add to Home Screen. Open it there and turn them on here.",
  desktop: "The app on this computer doesn't show them. Open Qixi in a browser, or on your phone.",
  none: "This browser can't show them. Chrome, Edge and Firefox can, where Qixi is opened over https.",
};

export function NoticesSection() {
  const n = useNotices(), here = n.mine?.here, can = n.way === "web" || n.way === "app";
  if (!can) return <p>{WHY[n.way as keyof typeof WHY]}</p>;
  if (!n.mine) return <p>Notifications are for people who sign in to a Qixi server.</p>;
  return (
    <>
      <Setting id="notices" label="Notifications" scope="browser" hint={<>
        Only while you aren't looking at Qixi. A tap opens the chat; nothing is allowed or answered from a notification.
        {n.way === "web" ? " Your browser's maker (Google, Apple, Mozilla or Microsoft) passes them on: it sees when, and this server's address, not the words." : " They come straight from this server, without Google. One to try comes once you leave Qixi."}
      </>}>
        {here ? <>
          <span role="status">On, on this device.</span>{" "}
          <button type="button" className="mini" disabled={n.busy} onClick={() => void tryNotice()}>Send one to try</button>{" "}
          <button type="button" className="mini" disabled={n.busy} onClick={() => void turnOff()}>Turn off</button>
        </> : <button type="button" className="mini primary" disabled={n.busy || n.blocked} onClick={() => void turnOn()}>Turn on</button>}
        {n.blocked && <p role="status">This browser was told not to show Qixi's notifications. Allow them in its settings for this site, then load the page again.</p>}
        {here?.shown === false && <p role="status">Your phone doesn't show them yet. Turn them off and on again here, and say yes when asked. If that doesn't help, allow them in Android's settings: Apps, Qixi, Notifications.</p>}
        {n.error && <p className="error" role="alert">{n.error}</p>}
      </Setting>
      {here && <>
        <Setting id="notices-kinds" label="Tell me when" scope="browser" hint={here.way === "app" ? "A call in a room comes within about a quarter of an hour, later when the phone sleeps. An answer you wait for comes at once." : undefined}>
          {KINDS.map(([k, label]) => (
            <label key={k}><input type="checkbox" checked={here.kinds.includes(k)} disabled={n.busy} onChange={(e) => void setNotices({ kinds: KINDS.map(([x]) => x).filter((x) => (x === k ? e.target.checked : here.kinds.includes(x))) })} /> {label}</label>
          ))}
        </Setting>
        <Setting id="notices-names" label="Names" scope="browser" hint="Off, a locked phone shows only that something is ready. What was said is never shown.">
          <label><input type="checkbox" checked={here.names} disabled={n.busy} onChange={(e) => void setNotices({ names: e.target.checked })} /> Show the cell's name and who calls</label>
        </Setting>
      </>}
    </>
  );
}
