/**
 * The ☰ list of past chats (Zhinü D0315, batch 14 item 7; "like in claude desktop", D0293): one list of the person's
 * chats, newest first, the same in every window and in both apps (Qixi Q0019: a chat isn't tied to a cell), each with
 * its title, when, which model, and the cells it touched (small, muted). "This cell" (off by default) is only a filter.
 * Click to reopen and continue; ⋯ to rename or delete (to the chat folder's trash, after a confirmation); a search box
 * over titles and what was said; New chat. The ☰ opens it as a side tab beside the chat (a narrow window: over the
 * transcript, never over the message box); ☰ again hides it (batch 22 N). Its right edge is a handle: drag to resize,
 * double-click to reset, drag (or arrow-left) below the threshold to close (batch 23 item 1, D0443).
 */
import { clockTime } from "../settings/clock.ts";
import type { ChatList, ChatSummary } from "@zhinu/core";
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import type { ChatChatsHost as Chats } from "../adapters.ts";
import { plainError } from "../plain-error.ts";
import { usePhoneLayout } from "../shell/narrow.ts";
import { lazyPanel } from "../lazy-panel.tsx";
import type { RoomsState } from "./rooms/use-rooms.ts";
import { GENERAL_ROOM } from "@zhinu/core";
import { dragTo, keyStep, LIST_CLOSE_AT, LIST_DEFAULT, LIST_MIN, listMax } from "./list-width.ts";

const RoomList = lazyPanel(() => import("./rooms/RoomList.tsx"), "RoomList");

/** "just now", "12 min", "3 h", "yesterday", "27 Nov": the time a row shows (its exact time in the tooltip). */
export function when(at: string, now = Date.now()): string {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min`;
  const d = new Date(t), today = new Date(now);
  if (d.toDateString() === today.toDateString()) return `${Math.round(s / 3600)} h`;
  const y = new Date(now - 86_400_000);
  if (d.toDateString() === y.toDateString()) return "yesterday";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}

/** The cells a chat touched, as its row shows them: "ecc83, Y harness demo +2". */
export function cellsLine(cells: ChatSummary["cells"], max = 2): string {
  if (!cells?.length) return "";
  const names = cells.map((c) => c.name);
  return names.length > max ? `${names.slice(0, max).join(", ")} +${names.length - max}` : names.join(", ");
}

/** Whether a chat touched the open cell (the "This cell" filter): by id, folder (a chat from index v3 knows only that), or name. */
export const touchesHere = (c: ChatSummary, here: ChatList["here"]) => !!here && !!c.cells?.some((x) => (here.id && x.id === here.id) || (here.folder && x.folder === here.folder) || x.name === here.name);

export function ChatChats({ chats, rooms, version, onOpened, onNew, onClose, onChanged, pinned, width, frame, onWidth, onCollapse }: {
  chats: Chats;
  /** The shared rooms (Qixi Q0122): Shared / Only me, once there is somebody to share with. */
  rooms?: RoomsState | undefined;
  /** Changes when the list may have changed (an answer finished). */
  version: unknown;
  onOpened(history: Awaited<ReturnType<Chats["open"]>>, c: ChatSummary): void;
  onNew(): void;
  onClose?: () => void;
  /** A chat was renamed or deleted (the window's bar shows the current chat's name, D0446). */
  onChanged?: () => void;
  pinned: boolean;
  /** Its width (px), the chat frame's width (for the maximum), a new width to keep, and close by dragging it shut. */
  width: number;
  frame: number;
  onWidth(w: number): void;
  onCollapse(): void;
}) {
  // While the handle is dragged: the width shown (not yet kept) and whether releasing closes the list.
  const [drag, setDrag] = useState<{ width: number; closing: boolean }>();
  const dragStart = useRef<{ x: number; width: number }>(undefined);
  const shown = drag?.width ?? width;
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragStart.current = { x: e.clientX, width };
    setDrag({ width, closing: false });
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = dragStart.current;
    if (s) setDrag(dragTo(s.width, e.clientX - s.x, frame));
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = dragStart.current;
    if (!s) return;
    dragStart.current = undefined;
    const r = dragTo(s.width, e.clientX - s.x, frame);
    setDrag(undefined);
    // Closed by dragging: the width kept is the one before (☰ reopens it there, not tiny).
    if (r.closing) onCollapse();
    else if (r.width !== width) onWidth(r.width);
  };
  const [query, setQuery] = useState("");
  const [list, setList] = useState<ChatList>();
  const [err, setErr] = useState<string>();
  const [menu, setMenu] = useState<string>();
  const [renaming, setRenaming] = useState<{ key: string; title: string }>();
  const [confirm, setConfirm] = useState<string>();
  const [tick, setTick] = useState(0);
  // "This cell": off by default, and only a filter (Q0019); it goes off when no cell is open.
  const [thisCell, setThisCell] = useState(false);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      chats.list(query.trim() || undefined).then((l) => live && (setList(l), setErr(undefined)), (e: Error) => live && setErr(plainError(e)));
    }, query ? 200 : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [chats, query, version, tick]);
  useEffect(() => {
    if (!pinned) search.current?.focus();
  }, [pinned]);

  const refresh = () => setTick((n) => n + 1);
  const current = list?.current?.id;
  const run = (p: Promise<unknown>) => p.then(() => { refresh(); onChanged?.(); }, (e: Error) => setErr(plainError(e)));
  // A phone has no other place for them once the whole chat is open (Q0126).
  const phone = usePhoneLayout(), withRooms = !!rooms && (rooms.shown || (phone && !!rooms.list));
  const shared = withRooms && rooms.side === "shared";
  const here = shared ? undefined : list?.here;
  const roomOpened = () => { if (!pinned) onClose?.(); };
  const filtering = thisCell && !!here;
  const shownChats = (list?.chats ?? []).filter((c) => !filtering || touchesHere(c, here));

  return (
    <aside className={`chat-chats${pinned ? " pinned" : ""}${drag?.closing ? " closing" : ""}`} style={{ width: shown }} aria-label="Chats" onKeyDown={(e) => e.key === "Escape" && !pinned && onClose?.()}>
      <div className="chat-chats-head">
        {!shared && <button type="button" className="mini primary" onClick={onNew} title="Start a new conversation (this one stays in the list)">New chat</button>}
        {shared && rooms.list?.mayStart && <button type="button" className="mini primary" onClick={() => { rooms.open("new"); roomOpened(); }} title="Start a thread that everyone in this knowledge base reads">New thread</button>}
        <span className="chat-chats-spacer" />
        {!pinned && onClose && <button type="button" className="mini" onClick={onClose} aria-label="Close the list of chats">×</button>}
      </div>
      <input ref={search} className="chat-chats-search" type="search" placeholder={shared ? "Search rooms" : "Search chats"} aria-label={shared ? "Search rooms" : "Search chats"} value={query} onChange={(e) => setQuery(e.target.value)} />
      {withRooms && (
        <div className="chat-chats-filters">
          <button type="button" className={`chip${shared ? " on" : ""}`} aria-pressed={shared} title="Rooms that others read too" onClick={() => { rooms.setSide("shared"); if (rooms.room === undefined && rooms.list?.rooms.some((r) => r.id === GENERAL_ROOM)) rooms.open(GENERAL_ROOM); }}>Shared{!shared && rooms.list?.rooms.some((r) => r.fresh > 0 && r.id !== rooms.room) && <span className="room-new" role="img" aria-label="something new" />}</button>
          <button type="button" className={`chip${shared ? "" : " on"}`} aria-pressed={!shared} title="Your own chats: nobody else sees them" onClick={() => { rooms.setSide("me"); rooms.open(undefined); }}>Only me</button>
        </div>
      )}
      {here && (
        <div className="chat-chats-filters">
          <button type="button" className={`chip${filtering ? " on" : ""}`} aria-pressed={filtering} title={`Only the chats that touched ${here.name} (a filter: every chat stays in the list)`} onClick={() => setThisCell(!thisCell)}>This cell</button>
        </div>
      )}
      {err && <div className="msg-error chat-chats-err">{err}</div>}
      {shared ? <RoomList rooms={rooms} query={query} onOpened={roomOpened} /> : <div className="chat-chats-list">
        {list && shownChats.length === 0 && <p className="muted chat-chats-empty">{query || filtering ? "No chat matches." : "No saved chats yet. What you ask is kept here."}</p>}
        {shownChats.map((c) => {
          const k = c.id;
          if (renaming?.key === k)
            return (
              <form key={k} className="chat-chats-rename" onSubmit={(e) => {
                e.preventDefault();
                const t = renaming.title.trim();
                setRenaming(undefined);
                if (t && t !== c.title) void run(chats.rename(c.id, t));
              }}>
                <input autoFocus aria-label="Chat title" value={renaming.title} onChange={(e) => setRenaming({ key: k, title: e.target.value })} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setRenaming(undefined))} />
                <button type="submit" className="mini">Save</button>
              </form>
            );
          if (confirm === k)
            return (
              <div key={k} className="chat-chats-confirm" role="alertdialog" aria-label="Delete this chat?">
                <p>Delete “{c.title}”? It goes to the chat folder's trash.</p>
                <div className="chat-settings-actions">
                  <button type="button" className="primary" onClick={() => { setConfirm(undefined); void run(chats.remove(c.id)).then(() => k === current && onNew()); }}>Delete</button>
                  <button type="button" onClick={() => setConfirm(undefined)}>Cancel</button>
                </div>
              </div>
            );
          const cells = cellsLine(c.cells);
          return (
            <div key={k} className={`chat-chats-row${k === current && rooms?.room === undefined ? " on" : ""}`}>
              <button type="button" className="chat-chats-open" aria-current={k === current ? "true" : undefined} title={`${c.title}\n${clockTime(c.last)} · ${c.model} · ${c.exchanges} exchange${c.exchanges === 1 ? "" : "s"}${c.cells?.length ? `\nCells: ${c.cells.map((x) => x.name).join(", ")}` : ""}`} onClick={() => {
                chats.open(c.id).then((hist) => { onOpened(hist, c); refresh(); }, (e: Error) => setErr(plainError(e)));
              }}>
                <span className="chat-chats-title">{c.title}</span>
                <span className="muted chat-chats-meta">{when(c.last)}{c.model ? ` · ${c.model}` : ""}</span>
                {cells && <span className="muted chat-chats-cells" aria-label={`Cells: ${c.cells!.map((x) => x.name).join(", ")}`}>{cells}</span>}
              </button>
              <button type="button" className="mini chat-chats-more" aria-label={`More for ${c.title}`} aria-expanded={menu === k} onClick={() => setMenu(menu === k ? undefined : k)}>⋯</button>
              {menu === k && (
                <div className="chat-chats-menu" role="menu">
                  <button type="button" role="menuitem" className="mini" onClick={() => { setMenu(undefined); setRenaming({ key: k, title: c.title }); }}>Rename</button>
                  <button type="button" role="menuitem" className="mini" onClick={() => { setMenu(undefined); setConfirm(k); }}>Delete…</button>
                </div>
              )}
            </div>
          );
        })}
      </div>}
      <div
        className="chat-chats-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the list of chats"
        aria-valuemin={LIST_MIN}
        aria-valuemax={listMax(frame)}
        aria-valuenow={Math.round(shown)}
        tabIndex={0}
        title={`Drag to resize; double-click for ${LIST_DEFAULT} px; drag below ${LIST_CLOSE_AT} px to close`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => { dragStart.current = undefined; setDrag(undefined); }}
        onDoubleClick={() => onWidth(LIST_DEFAULT)}
        onKeyDown={(e) => {
          const r = keyStep(width, e.key, e.shiftKey, frame);
          if (!r) return;
          e.preventDefault();
          if (r.close) onCollapse();
          else onWidth(r.width);
        }}
      />
    </aside>
  );
}
