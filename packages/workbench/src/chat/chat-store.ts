/**
 * The chat's conversation, kept outside the panel so closing and reopening it keeps the conversation
 * (Zhinü D0025, D0074, D0144; shared in batch 9, D0227). One store per app: what is said, what waits to
 * go with the next message (ink, images), whether an answer is coming.
 */
import type { ChatAttachment, ChatEvent, PermissionAnswer, PermissionRequest, SavedAttachment } from "@zhinu/core";
import { preparePdf, prepareImage } from "./images.ts";

/** An attachment as the chat shows it: a thumbnail (data URL now, or a saved file to fetch) and its words. */
export type ShownAttachment = { title?: string; text?: string; src?: string; saved?: string; id?: string; own?: boolean };

export type ChatItem =
  | { kind: "user"; text: string; attachments?: ShownAttachment[] }
  /** `actions`: buttons under a command's answer, drawn by the app (`renderActions`). */
  | { kind: "text"; text: string; actions?: unknown[] }
  | { kind: "tool"; id: string; name: string; args: unknown; result?: { text: string; isError: boolean } }
  | { kind: "info" | "error"; text: string; actions?: unknown[] }
  /** A line across the transcript: the person moved to another design or item while the chat went on (D0447). */
  | { kind: "divider"; text: string }
  /**
   * Claude Code asks (Qixi Q0015): a card with Allow, Allow for this chat, Always for this folder, Deny. `answered`: the
   * first answer (from any window), or "cancelled" when Claude Code took it back.
   */
  | { kind: "permission"; request: PermissionRequest; answered?: PermissionAnswer | "cancelled"; by?: string }
  /** Something only the app draws (Zhinü: a live card, D0148; the phone's QR code, D0145). */
  | { kind: "custom"; type: string; data: unknown };

export const shownOf = (a: ChatAttachment): ShownAttachment => ({ ...(a.title ? { title: a.title } : {}), ...(a.text ? { text: a.text } : {}), ...(a.image ? { src: `data:${a.image.mediaType};base64,${a.image.data}` } : {}), ...(a.id ? { id: a.id } : {}), ...(a.kind === "image" ? { own: true } : {}) });
export const shownSaved = (a: SavedAttachment): ShownAttachment => ({ ...(a.title ? { title: a.title } : {}), ...(a.text ? { text: a.text } : {}), ...(a.image ? { saved: a.image } : {}), ...(a.id ? { id: a.id } : {}), ...(a.kind === "image" ? { own: true } : {}) });

export interface ChatStore {
  items: ChatItem[];
  /** Attached to the next message (D0074). */
  pending: ChatAttachment[];
  running: boolean;
  /** Something was asked in this visit (the saved chat is then left alone). */
  sent: boolean;
  /** Counts Claude Code's mode being set from outside this chat (the session map, Qixi Q0087): the chat then reads it again. */
  modeSet: number;
  /** What was open when the chat shown was loaded or asked in (the app's `historyKey`, D0315). */
  historyKey?: unknown;
  /** Locations taken out of photos before sending (D0144), kept only if the person says so. */
  removedGps: WeakMap<ChatAttachment, { lat: number; lon: number; keep?: boolean }>;
  set(items: ChatItem[], running?: boolean): void;
  subscribe(f: () => void): () => void;
  /** Listen for the answer's events from this source (once per source; a new source is a new conversation). */
  connect(source: unknown, on: (fn: (e: ChatEvent) => void) => () => void): void;
  onEvent(e: ChatEvent): void;
  /** Attach something to the next message (D0074). */
  attach(a: ChatAttachment): void;
  /** Attach ink from several places at once (D0107); ink already waiting is replaced by its newer picture. */
  attachInk(list: ChatAttachment[]): void;
  /** Add the person's own images to the next message (D0144): scaled, codes read, EXIF location removed. */
  addImages(files: Blob[], source: NonNullable<ChatAttachment["source"]>): Promise<void>;
}

export function createChatStore(o: { onCodes?: (codes: NonNullable<ChatAttachment["codes"]>) => void } = {}): ChatStore {
  const fns = new Set<() => void>();
  let source: unknown;
  let off: (() => void) | undefined;
  const store: ChatStore = {
    items: [],
    pending: [],
    running: false,
    sent: false,
    modeSet: 0,
    removedGps: new WeakMap(),
    set(items, running) {
      store.items = items;
      if (running !== undefined) store.running = running;
      for (const f of fns) f();
    },
    subscribe(f) {
      fns.add(f);
      return () => void fns.delete(f);
    },
    connect(s, on) {
      if (source === s) return;
      off?.();
      source = s;
      store.set([], false); // a new connection is a new conversation on the server
      off = on((e) => store.onEvent(e));
    },
    onEvent(e) {
      if (e.type === "mode") {
        store.modeSet++;
        store.set(store.items);
        return;
      }
      const items = [...store.items];
      if (e.type === "text") items.push({ kind: "text", text: e.text });
      else if (e.type === "tool_call") items.push({ kind: "tool", id: e.id, name: e.name, args: e.args });
      else if (e.type === "tool_result") {
        const i = items.findLastIndex((x) => x.kind === "tool" && x.id === e.id);
        if (i >= 0) items[i] = { ...(items[i] as Extract<ChatItem, { kind: "tool" }>), result: { text: e.text, isError: e.isError } };
      } else if (e.type === "info" && e.actions?.length) items.push({ kind: "info", text: e.text, actions: e.actions });
      else if (e.type === "info" || e.type === "error") items.push({ kind: e.type, text: e.text });
      else if (e.type === "permission") {
        if (!items.some((x) => x.kind === "permission" && x.request.id === e.request.id)) items.push({ kind: "permission", request: e.request });
      } else if (e.type === "permission_done") {
        const i = items.findIndex((x) => x.kind === "permission" && x.request.id === e.id);
        if (i >= 0) items[i] = { ...(items[i] as Extract<ChatItem, { kind: "permission" }>), answered: e.answer, ...(e.by ? { by: e.by } : {}) };
      }
      store.set(items, e.type === "done" ? false : store.running);
    },
    attach(a) {
      store.pending = [...store.pending.slice(-7), a];
      store.set(store.items);
    },
    attachInk(list) {
      const now = new Set(list.flatMap((a) => a.overlays ?? []));
      store.pending = [...store.pending.filter((a) => !a.overlays?.some((x) => now.has(x))), ...list].slice(-8);
      store.set(store.items);
    },
    async addImages(files, src) {
      for (const f of files.slice(0, 8)) {
        try {
          const isPdf = f.type === "application/pdf" || /\.pdf$/i.test((f as File).name ?? "");
          const p = isPdf ? await preparePdf(f as File, src) : await prepareImage(f, src, (f as File).name);
          if (p.gps) store.removedGps.set(p.attachment, p.gps);
          store.pending = [...store.pending, p.attachment].slice(-8);
          store.set(store.items);
          if (p.attachment.codes?.length) o.onCodes?.(p.attachment.codes);
        } catch (e) {
          store.set([...store.items, { kind: "error", text: `Couldn't read that file: ${(e as Error).message}` }]);
        }
      }
    },
  };
  return store;
}
