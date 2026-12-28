/**
 * One line on a cell that came from an example Qixi has a newer one of (batch 49 item 4): one action, and gone for good
 * once put away. A cell's schematic and its 3D are open side by side and both ask, so one of the windows on screen says
 * it for the page (batch 52 item 1): the first, and when that one goes, the next.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ExampleNewer } from "@zhinu/core";

interface Asks {
  call(method: "examples.newer", params: { cell?: string }): Promise<{ newer?: ExampleNewer }>;
  call(method: "prefs.set", params: { prefs: { exampleNews: Record<string, number> } }): Promise<unknown>;
  on(event: "prefs", fn: (prefs: { exampleNews?: Record<string, number> }) => void): () => void;
}

/** The windows on screen with something to say, by what they would say, the first first; and what was put away on this page. */
const waiting = new Map<string, symbol[]>(), away = new Set<string>(), subs = new Set<() => void>();
const changed = () => { for (const f of subs) f(); };
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const nameOf = (n: ExampleNewer) => `${n.key}@${n.version}`;

/** Whether this window is the one that says it. */
function useSays(what: string | undefined, onScreen: boolean): boolean {
  const me = useRef<symbol>(undefined);
  me.current ??= Symbol("example-news");
  useEffect(() => {
    if (!what || !onScreen) return;
    const id = me.current!;
    waiting.set(what, [...(waiting.get(what) ?? []), id]);
    changed();
    return () => { waiting.set(what, (waiting.get(what) ?? []).filter((x) => x !== id)); changed(); };
  }, [what, onScreen]);
  return useSyncExternalStore(subscribe, () => !!what && !away.has(what) && waiting.get(what)?.[0] === me.current, () => false);
}

/** `cell`: a cell's id; left out, the session's open cell is asked about, again when `now` changes. `add`: adds the new one beside it, or opens the one there; what went wrong, if anything. */
export function ExampleNews({ client, cell, now, add }: { client: Asks | undefined; cell?: string; now?: unknown; add(of: ExampleNewer): Promise<string | undefined> }) {
  const [newer, setNewer] = useState<ExampleNewer>();
  const [busy, setBusy] = useState(false);
  // A window behind another tab, or closed, says nothing.
  const at = useRef<HTMLSpanElement>(null), [onScreen, setOnScreen] = useState(false);
  const says = useSays(newer && nameOf(newer), onScreen);
  useEffect(() => {
    const el = at.current;
    if (!el) return;
    let win: Window | null = null, seen: IntersectionObserver | undefined;
    // Popped out, the window's content moves into another document without being made anew: look from there then.
    const look = () => {
      const now = el.ownerDocument.defaultView as (Window & typeof globalThis) | null;
      if (!now || now === win) return;
      win = now;
      seen?.disconnect();
      seen = new now.IntersectionObserver((e) => setOnScreen(e.at(-1)!.isIntersecting));
      seen.observe(el);
    };
    look();
    const t = setInterval(look, 1000);
    return () => { clearInterval(t); seen?.disconnect(); };
  }, [!!newer]);
  // Put away in another window of this person's, on this page or another.
  useEffect(() => (client && newer ? client.on("prefs", (p) => { if ((p.exampleNews?.[newer.key] ?? 0) >= newer.version) setNewer(undefined); }) : undefined), [client, newer]);
  useEffect(() => {
    setNewer(undefined);
    if (!client) return;
    let on = true;
    client.call("examples.newer", cell ? { cell } : {}).then((r) => on && setNewer(r.newer), () => undefined);
    return () => void (on = false);
  }, [client, cell, now]);
  if (!newer) return null;
  const putAway = () => {
    away.add(nameOf(newer));
    changed();
    void client?.call("prefs.set", { prefs: { exampleNews: { [newer.key]: newer.version } } }).catch(() => undefined);
  };
  const go = async () => {
    setBusy(true);
    const failed = await add(newer);
    setBusy(false);
    if (!failed) putAway();
  };
  return (
    <>
      <span className="example-news-at" ref={at} aria-hidden="true" />
      {says && <div className="elsewhere-line example-news" role="status" data-testid="example-news">
        <span>{newer.text}</span>
        <button type="button" className="mini" disabled={busy} onClick={() => void go()} title={newer.have ? "Qixi's is in your knowledge base already, as a cell of its own. This one stays as it is" : `Adds Qixi's ${newer.title} as a second cell and opens it. This one stays as it is`}>{newer.have ? "Open Qixi's, keep this one" : "Add Qixi's as a second cell and open it"}</button>
        <button type="button" className="mini" onClick={putAway} aria-label="Don't say this again for this cell" title="Don't say this again for this cell">×</button>
      </div>}
    </>
  );
}
