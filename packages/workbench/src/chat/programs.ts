/**
 * What this person connected: their computers and their agents with windows of their own (`ai.programs`). One place for the chat's
 * list and for Your account, which stand side by side (Q0370): asked when something about the AIs changed, when the page is
 * looked at again, and every few seconds while `watch` is set.
 */
import type { AiMine, AiProgram, OwnProgram, SessionClient } from "@zhinu/core";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { boxText } from "./box-text.ts";

export const REFRESH_MS = 5000;
const SOON_MS = 400, SOON_MOST = 5;

/** A computer that answers and isn't in the list: the list is older than what is known of the AIs. */
export const behind = (mine: AiMine | undefined, programs: readonly AiProgram[] | undefined): boolean =>
  !!programs && !!mine?.connect?.computers?.some((c) => !programs.some((p) => p.id === c.id));

export function usePrograms(client: Pick<SessionClient, "call"> | undefined, mine: AiMine | undefined, watch: boolean, failed?: (e: Error) => void): [AiProgram[] | undefined, (l: AiProgram[]) => void] {
  const [programs, show] = useState<AiProgram[]>(), has = !!mine?.programs, asked = useRef(0), soon = useRef(0), fail = useRef(failed);
  fail.current = failed;
  // An answer to an older question never replaces a newer one's.
  const look = useCallback(() => {
    if (!client || document.visibilityState !== "visible") return;
    const nth = ++asked.current;
    client.call("ai.programs", {}).then((r) => void (nth === asked.current && show(r.programs)), (e: Error) => void (nth === asked.current && fail.current?.(e)));
  }, [client]);
  const set = useCallback((l: AiProgram[]) => { asked.current++; show(l); }, []);
  useEffect(() => {
    if (!has) return;
    soon.current = 0;
    look();
    window.addEventListener("focus", look);
    const t = watch ? setInterval(look, REFRESH_MS) : undefined;
    return () => (window.removeEventListener("focus", look), clearInterval(t));
  }, [look, has, mine, watch]);
  useEffect(() => {
    if (!has || !behind(mine, programs) || soon.current >= SOON_MOST) return;
    soon.current++;
    const t = setTimeout(look, SOON_MS);
    return () => clearTimeout(t);
  }, [look, has, mine, programs]);
  useEffect(() => () => void asked.current++, []);
  return [programs, set];
}

const NONE: OwnProgram[] = [];
/**
 * Those of them that an @ in the person's own chat calls, and whether each listens now (Q0490). Asked again when one begins or ends to listen,
 * when the list of programs changed, and when an @ is written: one without a key is known only once it connected. None while the rooms are off; undefined: not known yet.
 */
export function useOwnPrograms(client: Pick<SessionClient, "call" | "on"> | undefined, programs: AiProgram[] | undefined): OwnProgram[] | undefined {
  const [list, show] = useState<OwnProgram[]>(), asked = useRef(0), at = useSyncExternalStore(boxText.subscribe, () => boxText.get().includes("@"));
  const look = useCallback(() => {
    if (!client) return;
    const nth = ++asked.current;
    client.call("rooms.own.programs", {}).then((r) => r.programs, () => NONE).then((l) => void (nth === asked.current && show((had) => (JSON.stringify(had) === JSON.stringify(l) ? had : l))));
  }, [client]);
  useEffect(look, [look, programs, at]);
  useEffect(() => {
    if (!client) return;
    const off = [client.on("rooms", look), client.on("features", look)];
    return () => { for (const f of off) f(); };
  }, [client, look]);
  return list;
}
