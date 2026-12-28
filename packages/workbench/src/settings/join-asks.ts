/** How many people ask to join this Qixi (Q0110): on the Settings button and its Server section, beside the agents' requests. */
import type { SessionClient } from "@zhinu/core";
import { useEffect, useState } from "react";
import { isOwner } from "../chat/is-owner.ts";

export function useJoinAsks(client: Pick<SessionClient, "on" | "hello"> | undefined): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!client || !isOwner(client)) return setN(0);
    setN(client.hello.access?.asking ?? 0);
    return client.on("joinAsks", (e) => setN(e.waiting));
  }, [client]);
  return n;
}
