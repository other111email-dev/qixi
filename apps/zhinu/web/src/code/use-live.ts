/** The live run this page sees on its cell: the person's own, else someone else's (D0532; core live-run.ts), as every window of the page sees it. */
import { useCallback, useEffect, useState } from "react";
import type { LiveDo, LiveState, SessionClient } from "@zhinu/core";
import { toast } from "../table/TableView.tsx";

export interface Live {
  state: LiveState | null;
  start(program: string, paused?: boolean): Promise<void>;
  act(what: LiveDo): Promise<void>;
  /** Let the others on the cell work this run. */
  allow(others: boolean): Promise<void>;
  /** Every state as it comes, for what isn't drawn (its sound). */
  listen(f: (s: LiveState | null) => void): () => void;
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
  // The run on screen when the button was pressed is the one meant: by the time it is asked, another's may be there.
  const run = state?.id, which = run === undefined ? {} : { run };
  const act = useCallback(async (what: LiveDo) => {
    await client?.call("live.do", { ...what, ...which }).then((s) => what.do === "stop" || setState(s), say); // stopped: the event says what is there now
  }, [client, run]);
  const allow = useCallback(async (others: boolean) => {
    await client?.call("live.allow", { others, ...which }).then(setState, say);
  }, [client, run]);
  const listen = useCallback((f: (s: LiveState | null) => void) => client?.on("live", f) ?? (() => undefined), [client]);
  return { state, start, act, allow, listen };
}
