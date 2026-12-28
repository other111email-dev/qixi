/**
 * The shared rooms' part of the chat window (Qixi Q0122) that is there before a room is opened: whether there is more than
 * the person's own chats, which side of ☰ is shown, which room is open, and whether something new is in one. The rest
 * (RoomList, RoomPane) loads when it is first shown.
 */
import { GENERAL_ROOM, type RoomAbout, type RoomsList } from "@zhinu/core";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatRoomsHost } from "../../adapters.ts";
import { plainError } from "../../plain-error.ts";
import { chatBar } from "../chat-bar.ts";

/** A thread not started yet: its first message starts it. */
export const NEW_THREAD = "new";

export interface RoomsState {
  host: ChatRoomsHost;
  /** What is there; undefined: not known yet. */
  list: RoomsList | undefined;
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

export const readers = (kind: "general" | "thread" | undefined) => (kind === "general" ? "everyone on this server" : "everyone in this knowledge base");
export const aboutText = (a: RoomAbout) => (a.part ? `${a.part} in ${a.label}` : a.net ? `net ${a.net} in ${a.label}` : a.label);

export function useRooms(host: ChatRoomsHost | undefined): RoomsState | undefined {
  const [list, setList] = useState<RoomsList>();
  const [error, setError] = useState<string>();
  const [side, setSide] = useState<"shared" | "me">("me");
  const [room, setRoom] = useState<string>();
  /** The last look at the list, by number, and the one `list` is from. */
  const asked = useRef(0), listNo = useRef(0);
  const refresh = useCallback(() => {
    if (!host) return;
    const n = ++asked.current;
    host.call("rooms.list", {}).then((l) => n === asked.current && ((listNo.current = n), setList(l), setError(undefined)), (e: Error) => n === asked.current && setError(plainError(e)));
  }, [host]);
  useEffect(() => {
    setList(undefined);
    if (!host) {
      setRoom(undefined);
      setSide("me");
      return;
    }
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
  const shown = !!list && !list.quiet;
  // A thread just started may be missing in every list asked for before: only a later one can say that a room is gone.
  const openedOn = useRef(0);
  const open = (r: string | undefined) => {
    openedOn.current = asked.current;
    setRoom(r);
    if (r !== undefined && r !== NEW_THREAD) refresh();
  };
  const at = list?.rooms.find((r) => r.id === room);
  // Not there any more, or not for this person: back to their own chat.
  useEffect(() => {
    if (list && room !== undefined && room !== NEW_THREAD && !at && listNo.current > openedOn.current) setRoom(undefined);
  }, [list, room, at]);
  useEffect(() => {
    chatBar.set({
      room: room === undefined ? undefined : room === NEW_THREAD ? "New thread" : at?.title ?? "",
      readers: !shown ? undefined : room === undefined ? "only you" : readers(room === GENERAL_ROOM ? "general" : "thread"),
      news: shown && list.rooms.some((r) => r.fresh > 0 && r.id !== room),
    });
  }, [list, room, at?.title, shown]);
  useEffect(() => () => chatBar.set({ room: undefined, readers: undefined, news: false }), []);
  return host && { host, list, shown, side, setSide, room, open, refresh, error };
}
