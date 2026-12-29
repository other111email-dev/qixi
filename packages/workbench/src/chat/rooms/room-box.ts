/**
 * What waits in a shared room's box and isn't sent yet: words, files, and whether it is on its way. Outside the chat's
 * window, since that is closed and drawn anew when the page changes between the computer's and the phone's layout (Q0126).
 * By room; the page has one person and one connection, so nobody else's is here.
 */
import { useSyncExternalStore } from "react";
import { plainError } from "../../plain-error.ts";
import { keepOverReload } from "../../reconnect.ts";
import type { Attached } from "./files.ts";

export interface RoomBoxKept {
  text: string;
  files: Attached[];
  /** Files being made ready, in how many lots. */
  reading: number;
  /** A message is on its way. */
  busy: boolean;
  /** What went wrong with it last. */
  err?: string | undefined;
}
const EMPTY: RoomBoxKept = { text: "", files: [], reading: 0, busy: false };
const boxes = new Map<string, RoomBoxKept>(), turns = new Map<string, Promise<void>>(), fns = new Set<() => void>();
/** Words and files waiting in a room that isn't shown now hold the page back too. */
let watched: (() => void) | undefined;

export const roomBoxes = {
  get: (room: string): RoomBoxKept => boxes.get(room) ?? EMPTY,
  /** Changes one from what is there then: a photo takes a moment to be made smaller, and one may be taken out meanwhile. */
  set(room: string, change: (b: RoomBoxKept) => Partial<RoomBoxKept>): void {
    const was = roomBoxes.get(room);
    boxes.set(room, { ...was, ...change(was) });
    watched ??= keepOverReload({ keep: () => ![...boxes.values()].some((b) => b.text.trim() || b.files.length || b.reading || b.busy) });
    for (const f of [...fns]) f();
  },
  drop(room: string): void {
    boxes.delete(room);
    for (const f of [...fns]) f();
  },
  /** One lot of files after the other. */
  inTurn(room: string, work: () => Promise<void>): Promise<void> {
    const t = (turns.get(room) ?? Promise.resolve()).then(work);
    turns.set(room, t.catch(() => undefined));
    return t;
  },
  subscribe(f: () => void): () => void {
    fns.add(f);
    return () => void fns.delete(f);
  },
};

/**
 * Sends what waits in a room's box. `start` makes the thread first, for the box of a new one: from then on what waits is
 * the thread's own, also when its first message didn't go, so the next new thread starts empty and apart from it.
 */
export async function sendBox(room: string, how: { start?: ((words: string, files: Attached[]) => Promise<string>) | undefined; write(to: string, words: string, files: Attached[]): Promise<unknown>; went(): void; open(room: string): void }): Promise<void> {
  // From the box itself: two windows may show it for a moment.
  const { text, files, busy, reading } = roomBoxes.get(room), words = text.trim();
  if (busy || reading || (!words && !files.length)) return;
  roomBoxes.set(room, () => ({ busy: true }));
  let to = room;
  try {
    if (how.start) to = await how.start(words, files);
    await how.write(to, words, files);
  } catch (e) {
    const err = `Not sent. ${plainError(e)}`;
    roomBoxes.set(to, () => ({ ...roomBoxes.get(room), busy: false, err }));
    if (to !== room) {
      roomBoxes.drop(room);
      how.open(to);
    }
    return;
  }
  // Only what went: one added meanwhile waits for the next message.
  roomBoxes.set(room, (b) => ({ files: b.files.filter((f) => !files.includes(f)), text: b.text === text ? "" : b.text, busy: false, err: undefined }));
  how.went();
  if (to !== room) {
    roomBoxes.drop(room);
    how.open(to);
  }
}
export const useRoomBox = (room: string): RoomBoxKept => useSyncExternalStore(roomBoxes.subscribe, () => roomBoxes.get(room));
