/** The Shared side of ☰ (Qixi Q0122): General, and this knowledge base's threads, the last written first. */
import { type RoomSummary, TASKS_ROOM } from "@zhinu/core";
import { useState } from "react";
import { plainError } from "../../plain-error.ts";
import { when } from "../ChatChats.tsx";
import { DiscordLink } from "./DiscordLink.tsx";
import { aboutText, type RoomsState } from "./use-rooms.ts";

export function RoomList({ rooms, query, onOpened }: { rooms: RoomsState; query: string; onOpened: () => void }) {
  const [menu, setMenu] = useState<string>();
  const [renaming, setRenaming] = useState<{ id: string; title: string }>();
  const [deleting, setDeleting] = useState<string>();
  const [linking, setLinking] = useState<string>();
  const [err, setErr] = useState<string>();
  const q = query.trim().toLowerCase(), all = (rooms.list?.rooms ?? []).filter((r) => !q || `${r.title} ${r.about ? aboutText(r.about) : ""}`.toLowerCase().includes(q));
  const set = (room: string, p: { title?: string; finished?: boolean }) => void rooms.host.call("rooms.set", { room, ...p }).then(() => (setErr(undefined), rooms.refresh()), (e: Error) => setErr(plainError(e)));
  const meta = (r: RoomSummary) => [
    ...(r.finished ? ["Finished"] : []), ...(r.discord ? ["Linked with Discord"] : []), ...(r.about ? [`About ${aboutText(r.about)}`] : []), ...(r.last ? [when(r.last)] : []), r.count ? `${r.count} message${r.count === 1 ? "" : "s"}` : "Nothing yet",
  ].join(" · ");
  const row = (r: RoomSummary) => deleting === r.id ? (
    <div key={r.id} className="chat-chats-confirm" role="alertdialog" aria-label="Delete this thread?">
      <p>Delete “{r.title}”? {r.count ? "Everybody's messages and files in it are gone for good." : "Nothing is in it."}{r.discord ? " What was copied to Discord stays there." : ""}</p>
      <div className="chat-settings-actions">
        <button type="button" className="primary" onClick={() => { setDeleting(undefined); void rooms.host.call("rooms.delete", { room: r.id }).then(() => (setErr(undefined), rooms.refresh()), (e: Error) => setErr(plainError(e))); }}>Delete</button>
        <button type="button" onClick={() => setDeleting(undefined)}>Cancel</button>
      </div>
    </div>
  ) : linking === r.id ? <DiscordLink key={r.id} r={r} rooms={rooms} close={() => setLinking(undefined)} /> : renaming?.id === r.id ? (
    <form key={r.id} className="chat-chats-rename" onSubmit={(e) => {
      e.preventDefault();
      const title = renaming.title.trim();
      setRenaming(undefined);
      if (title && title !== r.title) set(r.id, { title });
    }}>
      <input autoFocus aria-label="Thread title" value={renaming.title} maxLength={80} onChange={(e) => setRenaming({ id: r.id, title: e.target.value })} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setRenaming(undefined))} />
      <button type="submit" className="mini">Save</button>
    </form>
  ) : (
    <div key={r.id} className={`chat-chats-row${r.id === rooms.room ? " on" : ""}`}>
      <button type="button" className="chat-chats-open" aria-current={r.id === rooms.room ? "true" : undefined} title={`${r.title}\n${meta(r)}${r.by ? `\nStarted by ${r.by}` : ""}`} onClick={() => { rooms.open(r.id); onOpened(); }}>
        <span className="chat-chats-title">{r.title}</span>
        <span className="muted chat-chats-meta">{meta(r)}</span>
      </button>
      {r.fresh > 0 && r.id !== rooms.room && <span className="room-new" role="img" aria-label={`${r.fresh} new`} title={`${r.fresh} new`} />}
      {((r.kind === "thread" && r.mayWrite) || r.mayLink) && <button type="button" className="mini chat-chats-more" aria-label={`More for ${r.title}`} aria-expanded={menu === r.id} onClick={() => setMenu(menu === r.id ? undefined : r.id)}>⋯</button>}
      {menu === r.id && (
        <div className="chat-chats-menu" role="menu">
          {r.kind === "thread" && r.mayWrite && <><button type="button" role="menuitem" className="mini" onClick={() => { setMenu(undefined); setRenaming({ id: r.id, title: r.title }); }}>Rename</button>
          <button type="button" role="menuitem" className="mini" onClick={() => { setMenu(undefined); set(r.id, { finished: !r.finished }); }}>{r.finished ? "Open again" : "Finished"}</button></>}
          {r.mayLink && <button type="button" role="menuitem" className="mini" onClick={() => { setMenu(undefined); setLinking(r.id); }}>{r.discord ? "End the link with Discord…" : "Link with Discord…"}</button>}
          {r.mayDelete && <button type="button" role="menuitem" className="mini" onClick={() => { setMenu(undefined); setDeleting(r.id); }}>Delete…</button>}
        </div>
      )}
    </div>
  );
  const general = all.filter((r) => r.kind === "general"), threads = all.filter((r) => r.kind === "thread");
  const hasTasks = !!rooms.tasks && (!q || "tasks".includes(q));
  return (
    <div className="chat-chats-list" data-testid="room-list">
      {(err ?? rooms.error) && <div className="msg-error chat-chats-err">{err ?? rooms.error}</div>}
      {general.length > 0 && <div className="room-head">Everyone on this server</div>}
      {general.map(row)}
      {(threads.length > 0 || hasTasks || (!q && rooms.list?.mayStart)) && <div className="room-head">In this knowledge base</div>}
      {hasTasks && (
        <div className={`chat-chats-row${rooms.room === TASKS_ROOM ? " on" : ""}`}>
          <button type="button" className="chat-chats-open" aria-current={rooms.room === TASKS_ROOM ? "true" : undefined} onClick={() => { rooms.open(TASKS_ROOM); onOpened(); }}>
            <span className="chat-chats-title">Tasks</span>
            <span className="muted chat-chats-meta">{rooms.tasks!.open} open, {rooms.tasks!.check} to check</span>
          </button>
        </div>
      )}
      {[...threads.filter((r) => !r.finished), ...threads.filter((r) => r.finished)].map(row)}
      {!threads.length && !q && rooms.list?.mayStart && <p className="muted chat-chats-empty">No threads yet. New thread starts one.</p>}
      {q && !all.length && !hasTasks && <p className="muted chat-chats-empty">No room matches.</p>}
    </div>
  );
}
