/**
 * The shared rooms' part of the chat window (Qixi Q0122) that is there before a room is opened: whether there is more than
 * the person's own chats, which side of ☰ is shown, which room is open, and whether something new is in one. The rest
 * (RoomList, RoomPane) loads when it is first shown.
 */
import { GENERAL_ROOM, type RoomAbout, type RoomsList, type RoomSummary, TASKS_ROOM, type TaskCounts } from "@zhinu/core";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ChatRoomsHost } from "../../adapters.ts";
import { plainError } from "../../plain-error.ts";
import { chatBar } from "../chat-bar.ts";
import type { ChatStore } from "../chat-store.ts";

/** A thread not started yet: its first message starts it. */
export const NEW_THREAD = "new";

export interface RoomsState {
  host: ChatRoomsHost;
  /** What is there; undefined: not known yet. */
  list: RoomsList | undefined;
  /** How many tasks there are, once known and where there is a list (Q0125). */
  tasks: TaskCounts | undefined;
  /** Chips and names of who reads along: only once there is somebody else, or something written. */
  shown: boolean;
  side: "shared" | "me";
  setSide(s: "shared" | "me"): void;
  /** The room shown instead of the person's own chat. */
  room: string | undefined;
  open(room: string | undefined): void;
  refresh(): void;
  error: string | undefined;
}

export const readers = (kind: "general" | "thread" | undefined, discord?: RoomSummary["discord"]) => `${kind === "general" ? "everyone on this server" : "everyone in this knowledge base"}${discord ? ` and in #${discord.channel} on Discord` : ""}`;
export const aboutText = (a: RoomAbout) => (a.task && !a.cell ? "a task" : a.part ? `${a.part} in ${a.label}` : a.net ? `net ${a.net} in ${a.label}` : a.label);

/** A room to open waits this long for rooms to be there: a tapped notification names one before the add-ons are known (Q0260). Chosen. */
const WAITS_MS = 60_000;
/** Without rooms after that time the person's own chat stays, also if rooms are turned on later. Answers how to stop waiting. */
export function endWait(store: Pick<ChatStore, "place" | "goTo">, there: boolean): (() => void) | undefined {
  const at = store.place.room;
  if (there || !at) return undefined;
  const t = setTimeout(() => store.place.room === at && store.goTo({ room: undefined }), WAITS_MS);
  return () => clearTimeout(t);
}

/** How many chats are drawn: when the page changes its layout, the next one can be there before the last one has gone. */
let drawn = 0;

/** Which room is open is kept in the chat's store: a chat drawn anew writes to the same one (Q0126). */
export function useRooms(host: ChatRoomsHost | undefined, store: ChatStore): RoomsState | undefined {
  /** With the number of the look it is from: apart from it (a ref), an effect of the older list could read the newer one's number. */
  const [got, setGot] = useState<{ list: RoomsList; no: number }>(), list = got?.list;
  const [tasks, setTasks] = useState<{ counts: TaskCounts; agent: boolean }>();
  const [error, setError] = useState<string>();
  const place = useSyncExternalStore(store.subscribe, () => store.place), side = place.side, room = host && place.room?.id;
  useEffect(() => endWait(store, !!host), [store, place.room, !!host]);
  /** The last look at the list, by number. */
  const asked = useRef(0);
  const refresh = useCallback(() => {
    if (!host) return;
    const n = ++asked.current;
    host.call("rooms.list", {}).then((l) => n === asked.current && (setGot({ list: l, no: n }), setError(undefined)), (e: Error) => n === asked.current && setError(plainError(e)));
  }, [host]);
  useEffect(() => {
    setTasks(undefined);
    if (!host?.onTasks) return;
    let on = true, t: ReturnType<typeof setTimeout> | undefined;
    const look = () => void host.call("tasks.list", { state: "open", limit: 1 }).then((l) => on && setTasks({ counts: l.counts, agent: !!l.agent }), () => undefined);
    look();
    const off = host.onTasks(() => { clearTimeout(t); t = setTimeout(look, 150); });
    return () => { on = false; clearTimeout(t); off(); };
  }, [host]);
  useEffect(() => {
    setGot(undefined);
    if (!host) return;
    refresh();
    // Several changes at once (an agent's message, its files, what was read) are one look.
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = host.on(() => {
      clearTimeout(t);
      t = setTimeout(refresh, 150);
    });
    return () => {
      asked.current++;
      clearTimeout(t);
      off();
    };
  }, [host, refresh]);
  // One's own agent is somebody to share a task list with.
  const shown = !!list && (!list.quiet || !!tasks && (tasks.agent || Object.values(tasks.counts).some((n) => n > 0)));
  // A thread just started may be missing in every list asked for before: only a later one can say that a room is gone.
  const openedOn = useRef(0), seen = useRef<object>(undefined);
  const setSide = (s: "shared" | "me") => store.goTo({ side: s });
  const open = (r: string | undefined) => store.goTo({ room: r === undefined ? undefined : { id: r } });
  const at = list?.rooms.find((r) => r.id === room);
  // Not there any more, or not for this person: back to their own chat.
  useEffect(() => {
    // Opened just now, here or in the chat before this one.
    if (host && seen.current !== place.room) {
      seen.current = place.room;
      openedOn.current = asked.current;
      if (room !== undefined && room !== NEW_THREAD && room !== TASKS_ROOM) refresh();
      return;
    }
    if (got && room !== undefined && room !== NEW_THREAD && room !== TASKS_ROOM && !at && got.no > openedOn.current) open(undefined);
  }, [got, place.room, at, host]);
  useEffect(() => {
    chatBar.set({
      room: room === undefined ? undefined : room === NEW_THREAD ? "New thread" : room === TASKS_ROOM ? "Tasks" : at?.title ?? "",
      readers: !shown ? undefined : room === undefined ? "only you" : readers(room === GENERAL_ROOM ? "general" : "thread", list?.rooms.find((r) => r.id === room)?.discord),
      news: shown && list.rooms.some((r) => r.fresh > 0 && r.id !== room),
    });
  }, [list, room, at?.title, shown]);
  useEffect(() => {
    drawn++;
    return () => void (--drawn || chatBar.set({ room: undefined, readers: undefined, news: false }));
  }, []);
  return host && { host, list, tasks: tasks?.counts, shown, side, setSide, room, open, refresh, error };
}
