/** The session's one live run (core live-run.ts), as every window of the page sees it. */
import { useCallback, useEffect, useState } from "react";
import type { LiveDo, LiveState, SessionClient } from "@zhinu/core";
import { toast } from "../table/TableView.tsx";

export interface Live {
  state: LiveState | null;
  start(program: string, paused?: boolean): Promise<void>;
  act(what: LiveDo): Promise<void>;
}

export function useLive(client: SessionClient | undefined): Live {
  const [state, setState] = useState<LiveState | null>(null);
  useEffect(() => {
    setState(null);
    if (!client) return;
    let told = false; // an event that came before the answer is newer than it
    const off = client.on("live", (s) => ((told = true), setState(s)));
    client.call("live.state", {}).then((r) => told || setState(r.state), () => undefined);
    return off;
  }, [client]);
  const say = (e: Error) => toast(e.message);
  const start = useCallback(async (program: string, paused = false) => {
    await client?.call("live.start", { program, ...(paused ? { paused } : {}) }).then(setState, say);
  }, [client]);
  const act = useCallback(async (what: LiveDo) => {
    await client?.call("live.do", what).then((s) => setState(what.do === "stop" ? null : s), say);
  }, [client]);
  return { state, start, act };
}
