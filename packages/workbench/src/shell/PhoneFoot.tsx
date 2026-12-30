/**
 * A phone's page (Qixi Q0126, docs/mockups/phone-one-bar.html): the window fills the screen, and at the bottom are one row of
 * tools and, under it, the chat's line, always there. What was said last lies over the drawing. The whole chat opens at the
 * right, Workspace and Files at the left.
 *
 * Ben, 2026-12-28: "Basically keep a compact minimal toolbar at just the bottom whenever possible … Any way to have the chat
 * text entry bar and mic always there? And maybe can have opaque text bubbles?"
 *
 * The chat here is the chat (Chat.tsx), once: closed, the styles show its line, what waits to be sent, its questions and its last two
 * messages; open, all of it. So there is one box, with the same drafts, files, queue and permission cards.
 */
import type { IDockviewPanel } from "dockview-react";
import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { GENERAL_ROOM, TASKS_ROOM } from "@zhinu/core";
import { CHAT_PANEL, type ChatBarState, chatBar } from "../chat/chat-bar.ts";
import { NEW_THREAD } from "../chat/rooms/use-rooms.ts";
import { closePanel } from "./before-close.ts";
import { FILES_PANEL } from "./files-window.tsx";
import { GetApp } from "../get-app.tsx";
import { fullScreen, useFullScreen } from "./full-screen.ts";
import { chooseLayout, touchOnly } from "./narrow.ts";
import { bringWindows, usePhoneDock } from "./phone-dock.ts";
import { phoneSide, usePhoneSide, wide } from "./phone-side.ts";
import { pickAi } from "./pick-ai.ts";
import { rowsShown, useRowsVersion } from "./PhoneRows.tsx";
import { LostLine } from "./LostLine.tsx";
import type { BarWindow, ShellBarProps } from "./ShellBar.tsx";

const chip = (label: string, run: () => void, o: { on?: boolean | undefined; title?: string; aria?: string; badge?: ReactNode; key?: string } = {}) => (
  <button key={o.key ?? label} type="button" className={`chip${o.on ? " on" : ""}`} {...(o.on !== undefined ? { "aria-pressed": o.on } : {})} {...(o.title ? { title: o.title } : {})} {...(o.aria ? { "aria-label": o.aria } : {})} onClick={run}>{label}{o.badge}</button>
);

const inkPlace = (ink: HTMLElement | null) => phoneSide.set({ ink });

export function PhoneFoot(p: ShellBarProps) {
  const side = usePhoneSide(), dock = usePhoneDock(), shown = dock.shown(), bar = useSyncExternalStore(chatBar.subscribe, chatBar.get);
  useRowsVersion();
  const rows = rowsShown(), undo = rows.find((r) => r.p.undo)?.p.undo, picked = rows.find((r) => r.p.picked)?.p.picked, tool = rows.find((r) => r.p.tool)?.p.tool, about = rows.find((r) => r.p.about)?.p.about;
  const foot = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null);
  const [typing, setTyping] = useState(false), [news, setNews] = useState(false);
  const menu = (m: NonNullable<typeof side.menu>) => () => phoneSide.set({ menu: side.menu === m ? undefined : m });
  const close = () => phoneSide.set({ menu: undefined });
  useKeyboardRoom();

  // For the styles: what is open, and that a finger's keyboard is.
  useLayoutEffect(() => {
    const d = document.documentElement;
    d.toggleAttribute("data-phone-chat", side.chat);
    d.toggleAttribute("data-phone-files", side.files);
    return () => ["data-phone-chat", "data-phone-files"].forEach((a) => d.removeAttribute(a));
  }, [side.chat, side.files]);

  // Another window, or another cell in it: what lay over it has done its work.
  // (Not when the first cell has only just arrived: a menu opened while the page was loading stays.)
  const here = `${shown?.id} ${p.here ?? ""}`, before = useRef({ window: shown?.id, cell: p.here });
  phoneSide.here = p.here ?? "";
  // The page loaded itself again: its windows come back once its cell is there, and take nothing at the sides away.
  const back = side.back, there = !!back && !!shown && (p.here ?? "") === back.here;
  useEffect(() => {
    if (!there) return;
    // A moment later: the app puts away what belongs to another cell first.
    const t = setTimeout(() => {
      bringWindows(back);
      setTimeout(() => phoneSide.get().back === back && phoneSide.set({ back: undefined }), 300);
    }, 0);
    return () => clearTimeout(t);
  }, [there]);
  useEffect(() => {
    const was = before.current;
    before.current = { window: shown?.id, cell: p.here };
    if (back && (!p.here || p.here === back.here)) return;
    if (back) phoneSide.set({ back: undefined }); // another cell than then
    if ((!was.window || was.window === shown?.id) && !was.cell) {
      // Picked in Files with no cell open yet: Files gives way to it all the same.
      if (p.here && !wide()) phoneSide.set({ files: false });
      return;
    }
    phoneSide.set({ menu: undefined, ...(wide() ? {} : { files: false, chat: false }) });
  }, [here]);
  // Ending or starting to draw changes the row under an open menu.
  useEffect(close, [p.draw.on]);

  // The rows of the window shown are in the menu while it is open.
  useLayoutEffect(() => {
    const el = sheet.current;
    if (side.menu !== "tools" || !el) return;
    el.replaceChildren(...rows.map((r) => r.host));
    return () => el.replaceChildren();
  });
  useEffect(() => {
    if (!side.menu) return;
    // By where it is, not by what it hit: while drawing, the drawing surface gets the press first.
    const away = (e: PointerEvent) => {
      const t = e.target as Element | null, r = foot.current?.querySelector(".phone-sheet:not([hidden])")?.getBoundingClientRect();
      const inside = !!r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      // A list or a card opened from the menu is part of it; so is the button that opened it.
      if (!inside && !t?.closest?.(".phone-tools, .bar-drop, .ctx-menu, .phone-to, [role=dialog], dialog")) close();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && close();
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc);
    return () => (document.removeEventListener("pointerdown", away, true), document.removeEventListener("keydown", esc));
  }, [side.menu]);

  // Something new while the talk is hidden: said on the button that shows it.
  useEffect(() => {
    if (!side.tucked) return setNews(false);
    const el = foot.current?.querySelector(".phone-chat");
    if (!el) return;
    const mo = new MutationObserver((l) => l.some((m) => (m.target as Element).closest?.(".chat-list") && m.addedNodes.length) && setNews(true));
    mo.observe(el, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [side.tucked]);
  const waiting = !!bar.news || news;
  // Tasks is a list, not a talk with a line to write in: it is seen in the whole chat, and left with it.
  const tasks = bar.rooms?.room === TASKS_ROOM;
  useEffect(() => void (tasks && !side.chat && phoneSide.set({ chat: true, menu: undefined })), [tasks]);
  const wasOpen = useRef(side.chat);
  useEffect(() => {
    if (wasOpen.current && !side.chat && tasks) bar.rooms?.open(undefined);
    wasOpen.current = side.chat;
  }, [side.chat]);
  // A room whose name isn't known yet (its list on the way) is still a room: never one's own AI for what others read.
  const to = bar.rooms?.room === undefined ? undefined : bar.room || "Thread";
  const ai = phoneAi(bar.ai);

  /** A tap on a bubble opens the whole chat; its own buttons, links and questions do what they do. */
  const bubble = (e: MouseEvent) => {
    const t = e.target as Element;
    if (!side.chat && t.closest(".chat-list") && !t.closest("button, a, summary, input, select, textarea, .chat-permission")) phoneSide.set({ chat: true, menu: undefined, ...(wide() ? {} : { files: false }) });
  };
  const run = (e: MouseEvent) => {
    // A tool or a command is chosen: the drawing is wanted again. The window's row stays: its buttons open lists and forms.
    const b = (e.target as Element).closest("button");
    if (b && b.closest(".edit-tools, .key-strip") && b.getAttribute("aria-haspopup") === null && b.getAttribute("aria-expanded") === null) close();
  };
  const toolWords = picked ?? tool ?? "Tools";
  return (
    <>
      <div className={`phone-files${side.files ? "" : " shut"}`} hidden={!side.files} role="region" aria-label="Workspace and files">
        <button type="button" className="chip phone-shut" onClick={() => phoneSide.set({ files: false })}>Close</button>
        <Once when={side.files}>{p.filesBody}</Once>
      </div>
      <div ref={foot} className="phone-foot" data-typing={typing || undefined} data-tucked={side.tucked || undefined} data-menu={side.menu}
        onFocus={(e) => touchOnly() && e.target.matches(".chat-input textarea") && setTyping(true)}
        // A moment later: the button that took the focus is still where it was when the finger comes up.
        onBlur={() => setTimeout(() => setTyping(!!foot.current?.contains(document.activeElement) && !!document.activeElement?.matches(".chat-input textarea") && touchOnly()), 200)}>
        {side.menu === "windows" && <div className="phone-sheet" role="group" aria-label="Windows"><WindowsMenu bar={p} shown={shown} close={close} /></div>}
        <div ref={sheet} className="phone-sheet" role="group" aria-label={`Tools: ${shown?.title ?? ""}`} hidden={side.menu !== "tools"} onClick={run} />
        {side.menu === "readers" && <div className="phone-sheet" role="group" aria-label="Which AI, and who reads it"><Readers close={close} /></div>}
        <div className="phone-talk">
          <button type="button" className="chip" aria-pressed={!side.tucked} onClick={() => phoneSide.set({ tucked: !side.tucked })}>{side.tucked ? "Show talk" : "Hide talk"}{side.tucked && waiting && <span className="room-new" role="img" aria-label="something new" />}</button>
        </div>
        <div className="phone-tools" role="toolbar" aria-label="Tools">
          {!p.draw.on && <>
            <button type="button" className={`chip phone-windows${side.menu === "windows" ? " on" : ""}`} aria-haspopup="true" aria-expanded={side.menu === "windows"} aria-label={`Windows: ${shown?.title ?? "none open"}${about ? `, ${about}` : ""}${p.conn.mode === "live" ? "" : `. ${p.conn.label}`}`} onClick={menu("windows")}>
              <span className={`phone-conn conn-${p.conn.mode}`} title={p.conn.title}><i className="conn-dot" aria-hidden /></span>
              <span className="phone-title">{shown?.title ?? "Windows"}</span>
              {about && <span className="muted phone-about">{about}</span>}
              {(p.settings?.pending ?? 0) + (p.files.badge?.n ?? 0) > 0 && <sup className="badge">{(p.settings?.pending ?? 0) + (p.files.badge?.n ?? 0)}</sup>}
              <span className="caret" aria-hidden>▾</span>
            </button>
            {rows.length > 0 && <button type="button" className={`chip phone-tool${side.menu === "tools" || picked || (tool && tool !== "Select") ? " on" : ""}`} aria-haspopup="true" aria-expanded={side.menu === "tools"} aria-label={`Tools: ${toolWords}`} onClick={menu("tools")}><span className="phone-name">{toolWords}</span><span className="caret" aria-hidden>▾</span></button>}
            {undo && <button type="button" className="chip phone-undo" onClick={undo}>Undo</button>}
          </>}
          <div className="phone-ink" ref={inkPlace} hidden={!p.draw.on} />
          <button type="button" className={`chip draw-toggle${p.draw.on ? " on" : ""}`} aria-pressed={p.draw.on} disabled={p.draw.waits} title={p.draw.title} onClick={p.draw.toggle}>Draw</button>
        </div>
        {side.chat && <LostLine inChat />}
        {side.chat && <div className="phone-chat-head">{bar.hasList && <button type="button" className="chip chat-chats-button" onClick={() => chatBar.toggle?.()} aria-expanded={bar.listOpen} aria-label="Chats">☰{bar.news && !bar.listOpen && <span className="room-new" role="img" aria-label="something new" />}</button>}<b>{to || bar.title || "Chat"}</b>{bar.readers && <span className="muted">{bar.readers}</span>}<button type="button" className="chip phone-shut" onClick={() => phoneSide.set({ chat: false })}>Close</button></div>}
        {/* The whole chat has all of it already: the rooms behind ☰, the AI under the box (Ben, 2026-12-29). */}
        {!side.chat && <button type="button" className={`chip phone-to${side.menu === "readers" ? " on" : ""}`} aria-haspopup="true" aria-expanded={side.menu === "readers"} aria-label={`Who reads it: ${to ?? `only me. ${ai}`}`} title={bar.readers} onClick={menu("readers")}>
          <span className="phone-name">{to ?? ai}</span>{waiting && <span className="room-new" role="img" aria-label="something new" />}<span className="caret" aria-hidden>▾</span>
        </button>}
        <div className="phone-chat" onClick={bubble}>{p.chatBody}</div>
      </div>
    </>
  );
}

/** Drawn from the first time it is wanted, and kept: a filter typed and a folder opened stay. */
function Once({ when, children }: { when: boolean; children: ReactNode }) {
  const was = useRef(false);
  was.current ||= when;
  return was.current ? <>{children}</> : null;
}

/** The keyboard lies over the page: the foot goes up by its height. */
function useKeyboardRoom() {
  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const set = () => {
      // Less than a keyboard is the browser's own bar coming or going, which the page follows itself.
      const under = v.scale > 1.01 ? 0 : Math.round(window.innerHeight - v.height - v.offsetTop);
      document.documentElement.style.setProperty("--phone-keys", `${under > 100 ? under : 0}px`);
      // The tools give way only to a keyboard that is there: a tablet may have its own, and Android's back key puts the one on the screen away with the box still focused.
      document.documentElement.toggleAttribute("data-phone-keys", under > 100);
    };
    set();
    v.addEventListener("resize", set);
    v.addEventListener("scroll", set);
    return () => (v.removeEventListener("resize", set), v.removeEventListener("scroll", set), document.documentElement.removeAttribute("data-phone-keys"), void document.documentElement.style.removeProperty("--phone-keys"));
  }, []);
}

/** The button's words for one's own chat: who answers there, as in the menu's own list, or that somebody has to be chosen. */
export function phoneAi(ai: ChatBarState["ai"]): string {
  if (!ai || ai.label === "…") return "AI";
  return ai.answers ? ai.short.find((x) => x.on)?.label ?? ai.label.split(" · ")[0]! : "Choose AI";
}

/** The button beside the box: first which AI, then who reads it. */
function Readers({ close }: { close(): void }) {
  const { rooms, ai } = useSyncExternalStore(chatBar.subscribe, chatBar.get), [why, setWhy] = useState<string>();
  const to = (room: string | undefined) => () => (rooms?.open(room), phoneSide.set({ tucked: false }), close());
  const list = (rooms?.list?.rooms ?? []).filter((r) => !r.finished || r.id === rooms?.room);
  return (
    <>
      {/* Always the one in use: a key of one's own is only in the whole list, so its name leads there. */}
      {ai && <><h4>Which AI answers</h4>{ai.short.map((x) => chip(x.label, () => void pickAi(x).then(setWhy), { on: x.on, key: `ai-${x.label}` }))}{chip(ai.short.some((x) => x.on) || (!ai.answers && ai.short.length) ? "Another AI…" : ai.label, () => {
        rooms?.open(undefined);
        ai.choose();
        phoneSide.set({ chat: true, menu: undefined, ...(wide() ? {} : { files: false }) });
      }, { title: "Choose another", on: !!ai.answers && !ai.short.some((x) => x.on) })}</>}
      {why && <p className="error" role="alert">{why}</p>}
      <h4>Who reads it</h4>
      {chip("Only me", to(undefined), { on: !rooms?.room })}
      {list.map((r) => chip(r.id === GENERAL_ROOM ? "General" : r.title, to(r.id), { key: r.id, on: rooms?.room === r.id, ...(r.fresh && r.id !== rooms?.room ? { badge: <span className="room-new" role="img" aria-label={`${r.fresh} new`} /> } : {}) }))}
      {rooms?.list?.mayStart && chip("New thread", to(NEW_THREAD), { on: rooms.room === NEW_THREAD })}
      <h4>The whole chat</h4>
      {rooms?.tasks && chip("Tasks", to(TASKS_ROOM), { on: rooms.room === TASKS_ROOM, badge: <span className="muted"> {rooms.tasks.open} open, {rooms.tasks.check} to check</span> })}
      {chip("Open it", () => phoneSide.set({ chat: true, menu: undefined, ...(wide() ? {} : { files: false }) }), { title: "All that was said, your other chats, and the model" })}
    </>
  );
}

function WindowsMenu({ bar: p, shown, close }: { bar: ShellBarProps; shown: IDockviewPanel | undefined; close(): void }) {
  const dock = usePhoneDock(), full = useFullScreen(), [said, setSaid] = useState<string>();
  const then = (f: () => void) => () => (close(), f());
  const windows = dock.windows(), kinds: BarWindow[] = [...(p.views ?? []), ...(p.tools ?? [])];
  const mine = (id: string) => id === "settings" || id === CHAT_PANEL || id === FILES_PANEL || kinds.some((k) => k.is(id));
  const row = (w: IDockviewPanel) => {
    const about = p.about?.(w.id), name = w.title ?? w.id, whole = about ? `${name}, ${about}` : name;
    return (
      <span key={w.id} className="phone-window" data-window={w.id}>
        <button type="button" className={`chip${w === shown ? " on" : ""}`} aria-pressed={w === shown} onClick={then(() => w.api.setActive())}><span className="phone-name">{name}{about && <span className="muted"> {about}</span>}</span></button>
        <button type="button" className="chip" aria-label={`Close ${whole}`} onClick={() => closePanel(w)}>Close</button>
      </span>
    );
  };
  const open = windows.filter((w) => w.id !== "settings"), s = windows.find((w) => w.id === "settings");
  const ask = (f: () => Promise<string | undefined>) => () => void f().then((why) => (setSaid(why), why || close()));
  const out = p.leaves?.out;
  return (
    <>
      {open.length > 0 && <h4>Open now</h4>}
      {kinds.flatMap((k) => open.filter((w) => k.is(w.id)).map(row))}
      {open.filter((w) => !mine(w.id)).map(row)}
      <h4>Open a window</h4>
      {kinds.filter((k) => k.another || !open.some((w) => k.is(w.id))).map((k) => chip(open.some((w) => k.is(w.id)) ? k.another! : k.label, then(k.press), { key: k.label, title: k.title }))}
      <h4>At the side</h4>
      {chip("Workspace and files", then(() => (p.files.badge?.n ? p.files.toggle() : void phoneSide.took(FILES_PANEL, "show"))), { title: p.files.title, ...(p.files.badge?.n ? { badge: <span className="muted"> {p.files.badge.label}</span> } : {}) })}
      {chip("Whole chat", () => phoneSide.set({ chat: true, menu: undefined, ...(wide() ? {} : { files: false }) }))}
      <h4>Qixi</h4>
      {([["system", "Auto"], ["light", "Light"], ["dark", "Dark"]] as const).map(([v, l]) => chip(l, () => p.theme.set(v), { on: p.theme.choice === v, aria: `Theme: ${l}` }))}
      {p.settings && chip("Settings", then(() => (s ? s.api.setActive() : p.settings!.toggle())), { on: s !== undefined && s === shown, ...(p.settings.pending ? { badge: <sup className="badge" aria-label={`${p.settings.pending} requests waiting`}>{p.settings.pending}</sup> } : {}) })}
      {s && chip("Close settings", () => closePanel(s))}
      <GetApp chip />
      {(fullScreen.can() || full) && chip(full ? "Leave full screen" : "Full screen", ask(fullScreen.toggle))}
      {fullScreen.canTurn() && chip(fullScreen.onItsSide() ? "Upright" : "On its side", ask(fullScreen.turn))}
      {!touchOnly() && p.popOut && shown && chip("Pop out", then(() => p.popOut!(shown)), { title: "Into a separate window, on another monitor say" })}
      {chip("Computer layout", then(() => chooseLayout("computer")), { title: "The bar at the top and windows side by side, as on a laptop. Its button Phone layout brings this back" })}
      {said && <p role="status">{said}</p>}
      <h4>Connection</h4>
      {p.leaves ? chip(`${p.conn.label} · ${out ? "online" : "local"}`, then(p.leaves.open), { title: `${p.conn.title}. ${p.leaves.title}`, aria: `${p.conn.label}, ${out ? "online" : "local"}. What leaves this computer: open the session map in Settings` }) : <span className="phone-says">{p.conn.label}</span>}
      {p.afterConn}
      {(p.status || p.phoneNote) && <p className="muted">{[p.phoneNote, p.status].filter(Boolean).join(" · ")}</p>}
      {p.toolsMore}
    </>
  );
}
