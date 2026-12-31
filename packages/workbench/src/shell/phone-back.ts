/**
 * The phone's Back button goes to the window seen before (Qixi Q0280). Each window shown is an entry of the browser's history that
 * says which one it is, so it also holds after the page has loaded itself again. The address stays the page's own.
 */
import { useEffect, useRef } from "react";
import { phoneSide } from "./phone-side.ts";

interface Entry { n: number; at: string }
const entry = (): Entry | undefined => (history.state as { qixiPhone?: Entry } | null)?.qixiPhone;
const withEntry = (e: Entry) => ({ ...(history.state as object | null), qixiPhone: e });

/** `at`: what is seen. `show`: shows it again, false when it isn't there any more. `room`: how the page is, turned or not. `cell`: the page's, for its address. */
export function usePhoneBack(at: string | undefined, o: { restoring: boolean; room: string; show(at: string): boolean; cell: string }): void {
  const now = useRef({ at, ...o }), room = useRef(o.room), begun = useRef(false), n = useRef(0), came = useRef<string>(undefined);
  now.current = { at, ...o };
  useEffect(() => {
    if (!at) return;
    // A moment later: on the way to a window another may be in front for an instant.
    let noted = false;
    const note = () => {
      if (noted) return;
      noted = true;
      const e = entry(), by = came.current;
      came.current = undefined;
      // Gone back to two where one has room now: the entry stays theirs, or the next Back would only come here again.
      if (e?.at !== at && !(by !== undefined && by === e?.at && by.split("|").includes(at))) {
        // The first window, those put back after a reload, and what a turned page shows, are where this entry is already.
        if (!begun.current || o.restoring || room.current !== o.room) history.replaceState(withEntry({ n: e?.n ?? 0, at }), "");
        else history.pushState(withEntry({ n: (e?.n ?? n.current) + 1, at }), "");
      }
      n.current = entry()!.n;
      room.current = o.room;
      if (!o.restoring) begun.current = true;
    };
    const t = setTimeout(note, 120);
    // Whoever touches the page has seen this window: a busy phone may bring the touch before the timer.
    window.addEventListener("pointerdown", note, true);
    return () => (clearTimeout(t), window.removeEventListener("pointerdown", note, true));
  }, [at, o.restoring, o.room]);
  useEffect(() => {
    const on = () => {
      const e = entry(), was = n.current, { at: seen, show, cell } = now.current;
      if (!e) return;
      // An entry made while another cell was open has that one in its address: a reload would open it.
      const q = new URLSearchParams(location.search);
      if (cell && q.has("design") && q.get("design") !== cell) (q.set("design", cell), history.replaceState(history.state, "", `${location.pathname}?${q}${location.hash}`));
      n.current = e.n;
      if (e.at === seen || show(e.at)) {
        if (e.at !== seen && phoneSide.get().seen.join("|") !== seen) return void (came.current = e.at);
        // Nothing else is seen by it (one of two that stood there): this press is for the window before.
        if (e.n < was && e.n > 0) history.back();
        return;
      }
      // It was closed since: on to the next one, but never out of Qixi because of that.
      if (e.n < was && e.n > 0) history.back();
      else if (seen) history.replaceState(withEntry({ n: e.n, at: seen }), "");
    };
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
}
