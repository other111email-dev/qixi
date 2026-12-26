/** The live run this page sees on its cell: the person's own, else someone else's (D0532; core live-run.ts), as every window of the page sees it. */
import { useCallback, useEffect, useState } from "react";
import { type CodeProgram, type LiveDo, type LiveState, type SessionClient, WITHOUT_ARM } from "@zhinu/core";
import { toast } from "../table/TableView.tsx";
import { endedWords, keepLostRun, type LostRun, lostRun, saidLostRun, stoppedHere } from "./lost-run.ts";

export interface Live {
  state: LiveState | null;
  /** The run that was here ended with the connection: a line saying so, until something runs again. */
  ended?: string | undefined;
  /** `arms: false`: without the assemblies its servos turn (Q0066). */
  start(program: string, paused?: boolean, arms?: boolean): Promise<void>;
  /** A start that was refused because of an arm, and would go without it. */
  refused?: { program: string; paused: boolean; why: string } | undefined;
  act(what: LiveDo): Promise<void>;
  /** Let the others on the cell work this run. */
  allow(others: boolean): Promise<void>;
  /** Every state as it comes, for what isn't drawn (its sound). */
  listen(f: (s: LiveState | null) => void): () => void;
}

/** The run, when it is one of this cell (review 5): two cells can both have a program `main` and an A1. */
export const runOf = (s: LiveState | null, cell: string | undefined): LiveState | null => (s && (s.cell === undefined || s.cell === cell) ? s : null);
/** Whether the lines and values of a run are those of this program's text as it is saved (review 8). */
export const runsThisText = (s: LiveState | null, p: Pick<CodeProgram, "sourceHash">): boolean => !!s && (s.sourceHash === undefined || s.sourceHash === p.sourceHash);

/** Tells `set` what runs, as it comes; nothing any more once the connection is gone: a run nobody hears of isn't "playing". */
export function follow(client: Pick<SessionClient, "on" | "call" | "closed">, set: (s: LiveState | null) => void, first?: (s: LiveState | null) => void): () => void {
  let was: LostRun | undefined; // what runs; a server that stops says nothing before the connection goes
  const see = (s: LiveState | null) => {
    if (s && (s.status === "playing" || s.status === "paused")) was = { id: s.id, ...(s.cell !== undefined ? { cell: s.cell } : {}), program: s.program };
    else was = undefined; // stopped, or ended by itself
    set(s);
  };
  let told = false, on = true; // an event that came before the answer is newer than it
  set(null);
  const off = client.on("live", (s) => ((told = true), see(s)));
  client.call("live.state", {}).then((r) => {
    if (!on) return;
    if (!told) see(r.state);
    first?.(r.state);
  }, () => undefined);
  void client.closed.then(() => {
    if (!on) return;
    if (was) keepLostRun(was);
    set(null);
  });
  return () => ((on = false), off());
}

export function useLive(client: SessionClient | undefined, cell: string | undefined): Live {
  const [seen, setState] = useState<LiveState | null>(null);
  const state = runOf(seen, cell);
  const [ended, setEnded] = useState<string>();
  useEffect(() => {
    if (!client) return setState(null);
    setEnded(undefined);
    return follow(client, (s) => {
      if (runOf(s, cell)) {
        setEnded(undefined);
        saidLostRun(cell);
      }
      setState(s);
    }, (s) => setEnded(endedWords(lostRun(), s, cell)));
    // Another cell in this window has its own run, or none: nobody tells of one that was there before.
  }, [client, cell]);
  const say = (e: Error) => toast(e.message);
  const [refused, setRefused] = useState<Live["refused"]>();
  useEffect(() => setRefused(undefined), [client]);
  const start = useCallback(async (program: string, paused = false, arms = true) => {
    await client?.call("live.start", { program, ...(paused ? { paused } : {}), ...(arms ? {} : { arms }) }).then((s) => (setRefused(undefined), setState(s)), (e: Error) => {
      setRefused(e.message.endsWith(WITHOUT_ARM) ? { program, paused, why: e.message.slice(0, -WITHOUT_ARM.length).trim() } : undefined);
      say(e);
    });
  }, [client]);
  // The run on screen when the button was pressed is the one meant: by the time it is asked, another's may be there.
  const run = state?.id, which = run === undefined ? {} : { run };
  const act = useCallback(async (what: LiveDo) => {
    if (what.do === "stop") stoppedHere(run); // though its answer may never come
    await client?.call("live.do", { ...what, ...which }).then((s) => what.do === "stop" || setState(s), say); // stopped: the event says what is there now
  }, [client, run]);
  const allow = useCallback(async (others: boolean) => {
    await client?.call("live.allow", { others, ...which }).then(setState, say);
  }, [client, run]);
  const listen = useCallback((f: (s: LiveState | null) => void) => client?.on("live", (s) => f(runOf(s, cell))) ?? (() => undefined), [client, cell]);
  return { state, ended: state ? undefined : ended, start, refused, act, allow, listen };
}
