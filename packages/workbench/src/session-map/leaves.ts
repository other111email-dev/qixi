/**
 * The bar's "what leaves this computer" marker (batch 22 item O, Zhinü D0437): the session map's `leaves` for this
 * person, read now and then (not watched: the session map window's own watch must not be switched off by it).
 * Plain while nothing leaves; `out` when a cloud model or an off-host voice is set up for this person (D0009, D0145).
 */
import { type SessionMap, describeLeaves } from "@zhinu/core";
import { useEffect, useState } from "react";
import type { SessionMapClient } from "./SessionMap.tsx";

export interface LeavesMarker { out: boolean; title: string }

/** What the marker says for a map, for `me` (falls back to anyone connected when `me` isn't in it). */
export function leavesOf(map: Pick<SessionMap, "leaves" | "at"> & Partial<SessionMap>, me: string | undefined): LeavesMarker {
  const mine = map.leaves.filter((l) => l.person === me);
  const rows = mine.length ? mine : map.leaves;
  const out = rows.some((l) => l.flows.length > 0);
  const lines = describeLeaves({ ...(map as SessionMap), leaves: rows });
  const words = lines.length ? lines.join("\n") : "Nobody is connected.";
  return { out, title: `${out ? "Something leaves this computer" : "Nothing leaves this computer"}: click for the session map (Settings)\n${words}` };
}

const EVERY_MS = 10_000;

/** The marker's state, or undefined until the session answers (or when it never will: offline). */
export function useLeavesMarker(client: Pick<SessionMapClient, "call" | "on"> | undefined, live: boolean, me: string | undefined, on = true): LeavesMarker | undefined {
  const [m, setM] = useState<LeavesMarker>();
  useEffect(() => {
    if (!client || !live || !on) return setM(undefined);
    let alive = true;
    const read = () => client.call("session.map", {}).then((map) => alive && setM(leavesOf(map, me)), () => undefined);
    void read();
    // Not while the page is hidden (batch 41 p1): asked again as soon as it shows.
    const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
    const t = setInterval(() => void (hidden() || read()), EVERY_MS);
    const shown = () => void (hidden() || read());
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", shown);
    const off = client.on("sessionMap", (map) => alive && setM(leavesOf(map, me)));
    return () => {
      alive = false;
      clearInterval(t);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", shown);
      off();
    };
  }, [client, live, me, on]);
  return m;
}
