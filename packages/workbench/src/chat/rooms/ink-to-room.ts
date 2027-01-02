/**
 * Draw's "Add to chat" with a shared room open (Qixi Q0575): the picture of what was drawn waits in that room's box, as a
 * picture chosen with + does, and a line says where it was drawn. Nothing is sent by itself. The box takes it in itself
 * (its limits, who may add files), so a box that isn't there yet gets it once it is.
 */
import { type ChatAttachment, TASKS_ROOM } from "@zhinu/core";
import type { ChatHost } from "../../adapters.ts";
import type { ChatStore } from "../chat-store.ts";
import { bytesOf } from "./files.ts";

export interface RoomInk { files: File[]; words: string }
/** Answers whether it took it: who may not add files there keeps the drawing, and is told why. */
type Taker = (ink: RoomInk) => boolean;
const takers = new Map<string, Taker>(), waiting = new Map<string, RoomInk[]>();

export const roomInk = {
  give(room: string, ink: RoomInk): boolean {
    const t = takers.get(room);
    if (t) return t(ink);
    waiting.set(room, [...(waiting.get(room) ?? []), ink]);
    return true;
  },
  /** The room as it is shown now; answers how it stops. */
  taker(room: string, t: Taker): () => void {
    takers.set(room, t);
    const list = waiting.get(room) ?? [];
    waiting.delete(room);
    for (const i of list) t(i);
    return () => void (takers.get(room) === t && takers.delete(room));
  },
};

/** What the room gets of an attachment for a model: its picture, and where it was drawn. The same drawing has the same name. */
export function inkForRoom(list: readonly ChatAttachment[]): RoomInk {
  const files = list.flatMap((a) => (a.image ? [new File([bytesOf(a.image.data)], `drawing-${(a.overlays?.[0] ?? "").replace(/\W/g, "").slice(-8) || "here"}.png`, { type: a.image.mediaType })] : []));
  return { files, words: [...new Set(list.map((a) => (a.title ?? "").replace(/^(Ink|Sketch) /, "Drawn ")).filter(Boolean))].join("; ") };
}

/** The words behind what is typed already; the same ones aren't said twice. */
export const withWords = (text: string, words: string, most: number): string =>
  !words || text.includes(words) ? text : `${text}${text && !/\s$/.test(text) ? "\n" : ""}${words}`.slice(0, most);

/** Where Draw's pictures go: the room that is open, else the person's own chat (`own`). `front` brings the chat up. */
export const drawToChat = (store: ChatStore, own: Pick<ChatHost, "attachInk">, front: () => void): Pick<ChatHost, "attachInk"> => ({
  attachInk(list) {
    const room = store.place.room?.id;
    if (room !== undefined && room !== TASKS_ROOM) {
      // Words made for a model say nothing in a room: what has no picture (its windows have moved since) is handed back.
      const left = list.filter((a) => !a.image), go = list.filter((a) => a.image);
      if (go.length) {
        front();
        if (!roomInk.give(room, inkForRoom(go))) return false;
      }
      return left.length ? left : true;
    }
    // Tasks has no box to wait in.
    if (room) store.goTo({ room: undefined, side: "me" });
    return own.attachInk!(list);
  },
});
