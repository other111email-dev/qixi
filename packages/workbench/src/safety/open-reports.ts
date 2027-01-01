/** How many reports wait for this server admin (Qixi Q0420): on the Settings button and its Reports section. */
import type { SessionClient } from "@zhinu/core";
import { useEffect, useState } from "react";
import { onSafety, safetyOf } from "./safety-host.ts";

const LOOK_MS = 60_000;
export function useOpenReports(client: Pick<SessionClient, "call" | "hello"> | undefined): number {
  const [n, setN] = useState(0), me = client?.hello.access, admin = !!me && me.signIn && me.level === "owner" && me.via === "device";
  useEffect(() => {
    if (!client || !admin) return setN(0);
    let live = true;
    const look = () => document.visibilityState === "visible" && void safetyOf(client).call("safety.mine", {}).then((m) => live && setN(m.reports ?? 0), () => undefined);
    look();
    const t = setInterval(look, LOOK_MS), off = onSafety(look);
    return () => (live = false, clearInterval(t), off());
  }, [client, admin]);
  return n;
}
