/**
 * The other people's pointers (Zhinü D0524, widened to every drawing and 3D window by Qixi Q0584), for both apps: this
 * window's own on its way out, the others' on their way in, and how one looks. With nobody else here none of it
 * listens, sends or draws.
 */
import type { PeopleEvents, PeopleMethods, PersonHere, PointerAt } from "@zhinu/core";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { personColour } from "./PeopleHere.tsx";

export interface PointerClient {
  call(method: "pointer.set", params: PeopleMethods["pointer.set"]["params"]): Promise<unknown>;
  on(event: "pointer", fn: (p: PeopleEvents["pointer"]) => void): () => void;
}
export type PersonPointer = { person: string; at: PointerAt };
/** A place, or how to work it out: only asked when it is sent, so a 3D view looks along its ray 20 times a second at most. */
type Place = PointerAt | (() => PointerAt | undefined);

/** How often a moving pointer is sent at most: 20 a second looks continuous and is far less than the browser's own rate. */
const POINTER_MS = 50;

/**
 * Send this window's pointer while others are here: at once, then at most every POINTER_MS with the newest place last.
 * `undefined`: it left the window.
 */
export function usePointerOut(client: PointerClient | undefined, on: boolean): (at: Place | undefined) => void {
  const st = useRef<{ timer?: ReturnType<typeof setTimeout>; next?: Place | null; shown?: boolean }>({});
  const send = useMemo(() => {
    const s = st.current;
    const go = (place: Place | null) => {
      const at = (typeof place === "function" ? place() : place) ?? null;
      if (!at && !s.shown) return;
      s.shown = !!at;
      void client?.call("pointer.set", { at }).catch(() => undefined);
    };
    const tick = () => {
      delete s.timer;
      if (s.next === undefined) return;
      const at = s.next;
      delete s.next;
      go(at);
      s.timer = setTimeout(tick, POINTER_MS);
    };
    return (at: Place | undefined) => {
      if (!client || !on || (!at && !s.shown && !s.next)) return;
      s.next = at ?? null;
      if (!s.timer) tick();
    };
  }, [client, on]);
  useEffect(() => {
    if (!on) return;
    // Another tab or a minimised window in front: no pointer here.
    const hide = () => document.visibilityState === "hidden" && send(undefined);
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      send(undefined);
      clearTimeout(st.current.timer);
      st.current = {};
    };
  }, [on, send]);
  return send;
}

/** The others' pointers, newest per person; those who left the cell go with the list. */
export function usePointers(client: PointerClient | undefined, people: PersonHere[]): PersonPointer[] {
  const [all, setAll] = useState<PersonPointer[]>([]);
  const on = people.length > 0;
  useEffect(() => {
    if (!client || !on) return setAll((was) => (was.length ? [] : was));
    return client.on("pointer", ({ person, at }) => setAll((was) => [...was.filter((p) => p.person !== person), ...(at ? [{ person, at }] : [])]));
  }, [client, on]);
  return useMemo(() => all.filter((p) => people.some((x) => x.person === p.person && !x.you)), [all, people]);
}

/** One person's pointer with their name, at a place in the layer it is in (px, or any CSS length). */
export function PointerMark({ person, style }: { person: PersonHere; style: CSSProperties }) {
  return (
    <div className="person-pointer" data-person-pointer={person.person} style={{ "--person": personColour(person.colour), ...style } as CSSProperties}>
      <svg viewBox="0 0 16 20"><path d="M1 1v14l4-3.4 2.6 6.2 2.6-1.1-2.6-6.1 5.2-.5z" /></svg>
      <span className="person-tag">{person.person}</span>
    </div>
  );
}

type Window3d = Extract<PointerAt, { view: "window" }>;
/**
 * The others' pointers over one window of a cell: `on` is the window's own name for what it shows, the same on every
 * screen; `place` says where a point of it is here (px, or a CSS length), or nothing when it is out of sight.
 */
export function PointersOn({ client, people, on, place }: { client: PointerClient | undefined; people: PersonHere[]; on: string; place(at: Window3d): { x: number | string; y: number | string } | undefined }) {
  const pointers = usePointers(client, people);
  const here = pointers.flatMap(({ person, at }) => {
    const p = people.find((x) => x.person === person), q = p && at.view === "window" && at.on === on ? place(at) : undefined;
    return p && q ? [<PointerMark key={person} person={p} style={{ left: q.x, top: q.y }} />] : [];
  });
  return here.length ? <div className="people-layer" aria-hidden>{here}</div> : null;
}
