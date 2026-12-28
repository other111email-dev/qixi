/** In the top bar, loaded when a scope is shared (scope-sharing.ts), so apart from Lab's window: the word that this page shares a scope (Qixi Q0116). */
import type { LabWhoMay } from "@zhinu/core";
import { stopSharing, useSharing } from "./share.ts";

export const seenBy = (a: LabWhoMay | undefined): string =>
  a?.see === "everyone" ? "Everybody in this Qixi sees its trace" : a?.see === "people" && a.people.length ? `${a.people.length} ${a.people.length === 1 ? "person sees" : "people see"} its trace besides you` : "Only you see its trace";

/** In the top bar while this page shares a scope, whatever windows are open. */
export function SharingNow() {
  const s = useSharing();
  if (s.state !== "on" || !s.share) return null;
  return (
    <span className="presence" role="status" aria-label="Sharing your scope" title={s.share.alone ? "Qixi reads it through this tab" : seenBy(s.share.access)}>
      Your {s.share.model} is {s.share.alone || s.share.access?.see === "me" ? "connected" : "shared"} <button className="mini" onClick={stopSharing}>{s.share.alone || s.share.access?.see === "me" ? "Disconnect" : "Stop sharing"}</button>
    </span>
  );
}
