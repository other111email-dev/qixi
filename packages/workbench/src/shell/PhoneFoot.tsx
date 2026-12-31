/**
 * A phone's page (Qixi Q0126, docs/mockups/phone-one-bar.html): the window fills the screen, and at the bottom are one row of
 * tools and, under it, the chat's line, always there. What was said last lies over the drawing. The Chat, and Workspace and files,
 * are windows like the others: one is seen, the others stay as they were left (Q0280).
 *
 * Ben, 2026-12-28: "Basically keep a compact minimal toolbar at just the bottom whenever possible … Any way to have the chat
 * text entry bar and mic always there? And maybe can have opaque text bubbles?"
 *
 * The chat here is the chat (Chat.tsx), once: closed, the styles show its line, what waits to be sent, its questions and, in a
 * low place, what was said; seen as a window, all of it. So there is one box, with the same drafts, files, queue and permission cards.
 */
import { onQixisComputer } from "../this-computer.ts";
import { type CSSProperties, type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { GENERAL_ROOM, TASKS_ROOM } from "@zhinu/core";
import { ACCOUNT_TITLE, ACCOUNT_WINDOW, openAccount } from "../account/account-open.ts";
import { CHAT_PANEL, type ChatBarState, chatBar } from "../chat/chat-bar.ts";
import { NEW_THREAD } from "../chat/rooms/use-rooms.ts";
import { FILES_PANEL } from "./files-window.tsx";
import { GetApp } from "../get-app.tsx";
import { fullScreen, useFullScreen } from "./full-screen.ts";
import { chooseLayout, fingerFirst, touchOnly } from "./narrow.ts";
import { bringWindows, phoneDock, usePhoneDock } from "./phone-dock.ts";
import { usePhoneBack } from "./phone-back.ts";
import { PhonePick, type PickRow } from "./PhonePick.tsx";
import { pageSize, phoneSide, roomNow, usePhoneSide } from "./phone-side.ts";
import { openAddAi } from "../add-ai/open.ts";
import { SET_UP } from "../chat/AiPicker.tsx";
import { pickAi } from "./pick-ai.ts";
import { rowsShown, useRowsVersion } from "./PhoneRows.tsx";
import { LostLine } from "./LostLine.tsx";
import { useClearOver } from "./clear-talk.ts";
import { talkKept, useTalkLine, useTalkScrolls } from "./talk-height.ts";
import type { BarWindow, ShellBarProps } from "./ShellBar.tsx";

const chip = (label: string, run: () => void, o: { on?: boolean | undefined; title?: string; aria?: string; badge?: ReactNode; key?: string; used?: boolean } = {}) => (
  <button key={o.key ?? label} type="button" className={`chip${o.on ? " on" : ""}`} {...(o.used ? { "aria-current": true } : {})} {...(o.on !== undefined ? { "aria-pressed": o.on } : {})} {...(o.title ? { title: o.title } : {})} {...(o.aria ? { "aria-label": o.aria } : {})} onClick={run}>{label}{o.badge}</button>
);

const inkPlace = (ink: HTMLElement | null) => phoneSide.set({ ink });

export function PhoneFoot(p: ShellBarProps) {
  const side = usePhoneSide(), dock = usePhoneDock(), shown = dock.shown(), bar = useSyncExternalStore(chatBar.subscribe, chatBar.get);
  useRowsVersion();
  // A window's own rows are its: the Chat and the files have none, so beside one of them the dock's window has the tools.
  const own = shown && side.seen.includes(shown.id) || (!side.chat && !side.files), two = side.seen.length > 1, rows = own ? rowsShown(shown?.group.element) : [], undo = rows.find((r) => r.p.undo)?.p.undo, picked = rows.find((r) => r.p.picked)?.p.picked, tool = rows.find((r) => r.p.tool)?.p.tool, about = side.used === undefined || side.used === shown?.id ? rows.find((r) => r.p.about)?.p.about : undefined;
  const foot = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null);
  const [typing, setTyping] = useState(false), [news, setNews] = useState(false);
  const menu = (m: NonNullable<typeof side.menu>) => () => phoneSide.set({ menu: side.menu === m ? undefined : m });
  const close = () => phoneSide.set({ menu: undefined });
  useKeyboardRoom();

  const over = (side.seen.length ? side.seen : shown ? [shown.id] : []).map((id) => (id === FILES_PANEL ? "explorer" : id === CHAT_PANEL ? "chat" : dock.api()?.getPanel(id)?.view.contentComponent ?? ""));
  const clear = useClearOver(over);
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute("data-clear-talk", clear);
    return () => document.documentElement.removeAttribute("data-clear-talk");
  }, [clear]);

  // For the styles: what is open, and that a finger's keyboard is.
  useLayoutEffect(() => {
    const d = document.documentElement;
    d.toggleAttribute("data-phone-over", !own);
    const set = (a: string, v: string | false) => (v === false ? d.removeAttribute(a) : d.setAttribute(a, v));
    // Which of two places it has: the first (0) or the second (1); empty where it is the only window.
    const at = (id: string) => side.seen.includes(id) && (two ? String(side.seen.indexOf(id)) : "");
    set("data-phone-chat", at(CHAT_PANEL));
    set("data-phone-files", at(FILES_PANEL));
    set("data-phone-two", two && side.room);
    d.style.setProperty("--cut", String(side.cut / 100));
    phoneDock.fit();
    return () => ["data-phone-chat", "data-phone-files", "data-phone-two", "data-phone-over"].forEach((a) => d.removeAttribute(a));
  }, [side.seen, side.room, side.cut, own]);
  useRoom();
  // The window touched is the one in use: Tools are its, and another window takes the place of the other one.
  useEffect(() => {
    if (!two) return;
    const down = (e: globalThis.PointerEvent) => {
      const t = e.target as Element | null;
      if (t?.closest(".phone-only")) return;
      const g = side.seen.find((id) => dock.api()?.getPanel(id)?.group.element.contains(t));
      const id = t?.closest(".phone-files") ? FILES_PANEL : side.chat && t?.closest(".phone-chat, .phone-chat-head") && !t.closest(".chat-input") ? CHAT_PANEL : g;
      if (id && id !== side.used) phoneSide.see(id, {});
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [two, side.seen, side.used, side.chat]);

  // Another window, or another cell in it: that is what is seen now.
  // (Not when the first cell has only just arrived: a menu opened while the page was loading stays.)
  const here = `${shown?.id} ${p.visit ?? p.here ?? ""}`, before = useRef({ window: shown?.id, cell: p.here });
  phoneSide.here = p.here ?? "";
  // The page loaded itself again: its windows come back once its cell is there, and the Chat or the files stay if they were seen.
  const back = side.back, there = !!back && !!shown && (p.here ?? "") === back.here;
  useEffect(() => {
    if (!there) return;
    // A moment later: the app puts away what belongs to another cell first.
    const t = setTimeout(() => {
      bringWindows(back);
      // Said at once: else the dock goes on with the one seen while the page was loading.
      if (back.seen) dock.showAll(back.seen);
      else if (back.front && dock.api()?.getPanel(back.front) && !phoneSide.get().chat && !phoneSide.get().files) phoneSide.see(back.front, {});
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
      if (p.here) phoneSide.set({ files: false });
      if (shown && own) phoneSide.see(shown.id, {});
      return;
    }
    if (shown) phoneSide.see(shown.id);
    else phoneSide.set({ menu: undefined, files: false, chat: false });
  }, [here]);
  // Drawing is on a window of the dock: from the Chat or the files, Draw goes to the one before; and whoever opens one of them has drawn.
  const drew = useRef(p.draw.on);
  useEffect(() => {
    const began = p.draw.on && !drew.current;
    drew.current = p.draw.on;
    if (!p.draw.on || own) return;
    if (began) phoneSide.set({ chat: false, files: false });
    else p.draw.toggle();
  }, [p.draw.on, own]);
  usePhoneBack(two ? side.seen.join("|") : side.chat ? CHAT_PANEL : side.files ? FILES_PANEL : shown?.id, { restoring: !!back, room: side.room, show: (at) => dock.showAll(at.split("|")), cell: p.here ?? "" });
  const last = side.used, name = last === CHAT_PANEL ? "Chat" : last === FILES_PANEL ? "Workspace and files" : shown?.title;
  useLineRoom(foot);
  useTalkScrolls(foot);
  const line = useTalkLine(foot, side.talk, () => phoneSide.set({ tucked: !side.tucked }));
  useLayoutEffect(() => { const talk = side.talk ?? talkKept(); if (talk !== side.talk) phoneSide.set({ talk }); }, []);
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
    const away = (e: globalThis.PointerEvent) => {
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
    if (!side.tucked || side.chat) return setNews(false);
    const el = foot.current?.querySelector(".phone-chat");
    if (!el) return;
    const mo = new MutationObserver((l) => l.some((m) => (m.target as Element).closest?.(".chat-list") && m.addedNodes.length) && setNews(true));
    mo.observe(el, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [side.tucked, side.chat]);
  const waiting = !!bar.news || news;
  // Tasks is a list, not a talk with a line to write in: it is seen in the Chat window, and left with it.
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

  // A tool or a command is chosen: the drawing is wanted again. The window's row stays: its buttons open lists and forms. So does the menu for
  // what is pressed several times in a row (`data-again`: Rotate, Redo, Layer + −).
  // The page's own listener, not React's: the rows are another component's portal, whose presses React tells that one alone, so the menu
  // stayed open over the sheet and took the taps that were meant for a wire.
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const run = (e: Event) => {
      // The way it took, not where it is now: Let go, Stop and Done are gone by the time this hears of them.
      const all = e.composedPath(), way = all.slice(0, all.indexOf(el)).filter((x) => x instanceof Element), b = way.find((x) => x.matches("button"));
      if (b && way.some((x) => x.matches(".edit-tools, .key-strip")) && !way.some((x) => x.matches("[data-again], [aria-haspopup], [aria-expanded]"))) close();
    };
    el.addEventListener("click", run);
    return () => el.removeEventListener("click", run);
  }, []);
  const toolWords = picked ?? tool ?? "Tools";
  return (
    <>
      <div className={`phone-files${side.files ? "" : " shut"}`} hidden={!side.files} role="region" aria-label="Workspace and files">
        {side.files && <LostLine inChat />}
        {two && side.files && <PlaceHead id={FILES_PANEL} name="Workspace and files" used={last === FILES_PANEL} />}
        <Once when={side.files}>{p.filesBody}</Once>
      </div>
      {two && side.seen.map((id) => {
        const w = dock.api()?.getPanel(id), head = w?.group.element.querySelector(".dv-tabs-and-actions-container");
        return w && head && createPortal(<PlaceHead id={id} name={w.title ?? id} about={p.about?.(id)} used={last === id} />, head, id);
      })}
      {two && !side.menu && !p.draw.on && <Divider room={side.room} cut={side.cut} />}
      <div ref={foot} className="phone-foot" data-typing={typing || undefined} data-tucked={side.tucked || undefined} data-menu={side.menu} data-tasks={tasks || undefined}
        // Drawing, or with a tool in hand, a touch beside the bubbles is for the drawing.
        data-busy={p.draw.on || !!picked || (!!tool && tool !== "Select") || rows.some((r) => r.p.held) || undefined} style={side.talk === undefined ? undefined : { "--talk": `calc((100dvh - var(--phone-keys, 0px)) * ${side.talk / 100})` } as CSSProperties}
        onFocus={(e) => touchOnly() && e.target.matches(".chat-input textarea") && setTyping(true)}
        // A moment later: the button that took the focus is still where it was when the finger comes up.
        onBlur={() => setTimeout(() => setTyping(!!foot.current?.contains(document.activeElement) && !!document.activeElement?.matches(".chat-input textarea") && touchOnly()), 200)}>
        {side.menu === "windows" && <div className="phone-sheet" role="group" aria-label="Windows"><WindowsMenu bar={p} close={close} /></div>}
        <div ref={sheet} className="phone-sheet" role="group" aria-label={`Tools: ${shown?.title ?? ""}`} hidden={side.menu !== "tools"} />
        {side.menu === "readers" && <div className="phone-sheet" role="group" aria-label="Which AI, and which chat"><Readers news={news} /></div>}
        <div className="phone-talk" data-drags={line.drags || undefined}>
          <button type="button" className="chip" aria-pressed={!side.tucked} title={side.tucked ? undefined : "Drag it up or down: more or less of the talk"} {...line.on}>{side.tucked ? "Show talk" : "Hide talk"}{side.tucked && waiting && <span className="room-new" role="img" aria-label="something new" />}</button>
        </div>
        <div className="phone-tools" role="toolbar" aria-label="Tools">
          {!p.draw.on && <>
            <button type="button" className={`chip phone-windows${side.menu === "windows" ? " on" : ""}`} aria-haspopup="true" aria-expanded={side.menu === "windows"} aria-label={`Windows: ${name ?? "none open"}${about ? `, ${about}` : ""}${p.conn.mode === "live" ? "" : `. ${p.conn.label}`}`} onClick={menu("windows")}>
              <span className={`phone-conn conn-${p.conn.mode}`} title={p.conn.title}><i className="conn-dot" aria-hidden /></span>
              <span className="phone-title">{name ?? "Windows"}</span>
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
        {side.chat && <div className={`phone-chat-head${two && last === CHAT_PANEL ? " used" : ""}`}>{bar.hasList && <button type="button" className="chip chat-chats-button" onClick={() => chatBar.toggle?.()} aria-expanded={bar.listOpen} aria-label="Chats">☰{bar.news && !bar.listOpen && <span className="room-new" role="img" aria-label="something new" />}</button>}<b>{to || bar.title || "Chat"}</b>{bar.readers && <span className="muted">{bar.readers}</span>}{bar.rooms?.tasks && <TasksChip n={bar.rooms.tasks} on={tasks} press={() => bar.rooms!.open(tasks ? undefined : TASKS_ROOM)} />}{two && <Only id={CHAT_PANEL} name="Chat" />}</div>}
        <button type="button" className={`chip phone-to${side.menu === "readers" ? " on" : ""}`} aria-haspopup="true" aria-expanded={side.menu === "readers"} aria-label={`Which AI, which chat: ${to ?? `${ai}, only me`}`} title={bar.readers} onClick={menu("readers")}>
          <span className="phone-name">{to ?? "Chat"}</span>{waiting && <span className="room-new" role="img" aria-label="something new" />}<span className="caret" aria-hidden>▾</span>
        </button>
        <div className="phone-chat">{p.chatBody}</div>
      </div>
    </>
  );
}

/** This window alone, on all of the page. */
const Only = ({ id, name }: { id: string; name: string }) => <button type="button" className="chip phone-only" aria-label={`Only this one: ${name}`} onClick={() => phoneDock.showAll([id])}>Only this one</button>;
/** Over each of two windows: what it is. */
const PlaceHead = ({ id, name, about, used }: { id: string; name: string; about?: string | undefined; used: boolean }) => (
  <div className={`phone-place${used ? " used" : ""}`}><b>{name}</b>{about && <span className="muted">{about}</span>}<Only id={id} name={name} /></div>
);

/** Between two windows: dragged, or with the arrow keys. */
function Divider({ room, cut }: { room: "one" | "beside" | "above"; cut: number }) {
  const to = (n: number) => phoneSide.set({ cut: Math.max(30, Math.min(70, Math.round(n))) }), above = room === "above";
  const move = (e: PointerEvent) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const foot = document.querySelector(".phone-tools")?.getBoundingClientRect().top ?? window.innerHeight;
    to(above ? (100 * e.clientY) / foot : (100 * e.clientX) / pageSize().width);
  };
  return (
    <div className="phone-divider" role="separator" tabIndex={0} aria-label="Between the two windows" aria-orientation={above ? "horizontal" : "vertical"} aria-valuemin={30} aria-valuemax={70} aria-valuenow={cut}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={move}
      onKeyDown={(e) => { const d = { ArrowLeft: -5, ArrowUp: -5, ArrowRight: 5, ArrowDown: 5 }[e.key]; if (d) e.preventDefault(), to(cut + d); }} />
  );
}

/** Follows the page's size: turned, on half of the screen. A keyboard that takes height while somebody writes is no other page. */
function useRoom() {
  useEffect(() => {
    let { width } = pageSize(), soon = 0, late: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const w = pageSize().width, writes = document.activeElement?.matches("input, textarea, select, [contenteditable=true]");
      if (writes && w === width && fingerFirst()) return;
      width = w;
      phoneSide.fit(roomNow());
    };
    const sized = () => (look(), cancelAnimationFrame(soon), (soon = requestAnimationFrame(look)));
    // From one box to the next nothing has the focus for a moment, and a keyboard takes a moment to go.
    const left = () => (clearTimeout(late), (late = setTimeout(look, 400)));
    look();
    window.addEventListener("resize", sized);
    document.addEventListener("focusout", left);
    return () => (cancelAnimationFrame(soon), clearTimeout(late), window.removeEventListener("resize", sized), document.removeEventListener("focusout", left));
  }, []);
}

/** The list of tasks, a tap away from any chat; pressed again, back at one's own. */
const TasksChip = ({ n, on, press }: { n: { open: number; check: number }; on: boolean; press(): void }) => {
  const words = `${n.open} open, ${n.check} to check`;
  return <button type="button" className={`chip phone-tasks${on ? " on" : ""}`} aria-pressed={on} aria-label={`Tasks: ${words}`} title={words} onClick={press}>Tasks <span className="muted">{n.open + n.check}</span></button>;
};

/** For the styles: how high the chat's line is and how wide what stands left of it, so that the Chat window has the same bar in the same place. */
function useLineRoom(foot: { current: HTMLDivElement | null }) {
  useLayoutEffect(() => {
    const el = foot.current;
    if (!el) return;
    const set = () => {
      const px = (q: string, k: "offsetHeight" | "offsetWidth") => Math.max(0, ...[...el.querySelectorAll<HTMLElement>(q)].map((e) => e[k]));
      el.style.setProperty("--line", `${Math.max(48, px(".chat-box", "offsetHeight"))}px`);
      el.style.setProperty("--to", `${px(".phone-to", "offsetWidth") + 4}px`);
      el.style.setProperty("--tools", `${px(".phone-tools", "offsetWidth") + 4}px`);
    };
    const ro = new ResizeObserver(set);
    // The box is another one in a room.
    const watch = () => { ro.observe(el); for (const e of el.querySelectorAll(".chat-box, .phone-to, .phone-tools")) ro.observe(e); set(); };
    const mo = new MutationObserver((l) => l.some((m) => [...m.addedNodes].some((n) => n instanceof Element && (n.matches(".chat, .phone-to") || !!n.querySelector(".chat-box")))) && watch());
    mo.observe(el, { childList: true, subtree: true });
    watch();
    window.addEventListener("resize", set);
    return () => (ro.disconnect(), mo.disconnect(), window.removeEventListener("resize", set));
  }, []);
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
    // A page that is turned may say its new height before the visual viewport has its own, and nothing after: what is missing then looks like
    // a keyboard. So it is looked at again once both are there.
    let soon = 0, late: ReturnType<typeof setTimeout> | undefined;
    const again = () => {
      set();
      cancelAnimationFrame(soon);
      clearTimeout(late);
      soon = requestAnimationFrame(set);
      late = setTimeout(set, 300);
    };
    again();
    v.addEventListener("resize", again);
    v.addEventListener("scroll", set);
    window.addEventListener("resize", again);
    return () => (cancelAnimationFrame(soon), clearTimeout(late), v.removeEventListener("resize", again), v.removeEventListener("scroll", set), window.removeEventListener("resize", again), document.documentElement.removeAttribute("data-phone-keys"), void document.documentElement.style.removeProperty("--phone-keys"));
  }, []);
}

/** The button's words for one's own chat: who answers there, as in the menu's own list, or that somebody has to be chosen. */
export function phoneAi(ai: ChatBarState["ai"]): string {
  if (!ai || ai.label === "…") return "AI";
  const on = ai.short.find((x) => x.on);
  return ai.answers ? on?.label ?? ai.label.split(" · ")[0]! : "Choose AI";
}

/** The button beside the box: which AI answers, and which chat is written to (Ben, 2026-12-29: "just have two dropdowns"). `news`: something was said while the talk is hidden. */
function Readers({ news }: { news: boolean }) {
  const { rooms, ai } = useSyncExternalStore(chatBar.subscribe, chatBar.get), [why, setWhy] = useState<string>(), [open, setOpen] = useState<"ai" | "chat">();
  const room = rooms?.room, to = (id: string | undefined) => () => (rooms?.open(id), phoneSide.set({ tucked: false }));
  // A finished thread too while something in it is new: the button's dot is for it.
  const list = (rooms?.list?.rooms ?? []).filter((r) => !r.finished || r.fresh > 0 || r.id === room);
  const short = ai?.short.find((x) => x.on), now = short?.label ?? (ai?.answers ? ai.label : phoneAi(ai));
  const ais: PickRow[] = !ai ? [] : [
    ...ai.short.map((x) => ({ key: `ai-${x.label}`, label: x.label, on: x.on, pick: () => void pickAi(x).then(setWhy) })),
    // One that isn't in the list, as this computer's own before its status came: it stands here while it is the one in use.
    ...(ai.answers && !short ? [{ key: "own", label: ai.label, on: true, pick: () => rooms?.open(undefined) }] : []),
    { key: "set-up", label: SET_UP, pick: () => (phoneSide.set({ menu: undefined, ...(phoneSide.room() < 2 ? { chat: false, files: false } : {}) }), openAccount("ais")) },
  ];
  const chats: PickRow[] = [
    { key: "me", label: "Only me", on: room === undefined, pick: to(undefined) },
    ...list.map((r) => ({ key: r.id, label: r.id === GENERAL_ROOM ? "General" : r.title, on: room === r.id, pick: to(r.id), ...(r.fresh && r.id !== room ? { news: `${r.fresh} new` } : {}) })),
    ...(room === TASKS_ROOM ? [{ key: TASKS_ROOM, label: "Tasks", on: true, pick: () => undefined }] : []),
    ...(rooms?.list?.mayStart ? [{ key: NEW_THREAD, label: "New thread…", on: room === NEW_THREAD, pick: to(NEW_THREAD) }] : []),
  ].map((r) => (r.on && news ? { ...r, news: "something new" } : r));
  const at = chats.find((r) => r.on)?.label ?? "Thread", set = (k: "ai" | "chat") => (o: boolean) => setOpen(o ? k : undefined);
  return (
    <>
      {ai && <PhonePick label="Which AI answers" value={now} rows={ais} open={open === "ai"} setOpen={set("ai")} />}
      {why && <p className="error" role="alert">{why}</p>}
      {ai?.answers && room !== undefined && room !== TASKS_ROOM && <p className="muted">{room === GENERAL_ROOM ? "In General" : "In a thread"} no AI answers by itself. {now} answers in Only me.</p>}
      <PhonePick label="Which chat" value={at} rows={chats} open={open === "chat"} setOpen={set("chat")} />
    </>
  );
}

function WindowsMenu({ bar: p, close }: { bar: ShellBarProps; close(): void }) {
  const dock = usePhoneDock(), { seen, used } = usePhoneSide(), full = useFullScreen(), [said, setSaid] = useState<string>(), shown = dock.shown();
  /** Of two seen, the one in use too. */
  const mark = (is: (id: string) => boolean) => ({ on: seen.some(is), used: seen.length > 1 && !!used && is(used) }), one = (id: string) => mark((x) => x === id);
  const then = (f: () => void) => () => (close(), f());
  const kinds: BarWindow[] = [...(p.views ?? []), ...(p.tools ?? [])], s = dock.windows().find((w) => w.id === "settings");
  const others = dock.windows().filter((w) => w !== s && w.id !== ACCOUNT_WINDOW && !kinds.some((k) => k.is(w.id)));
  // Of several of a kind (a schematic of each cell looked at) the one on the page's cell, never another cell's, which would take the
  // page there; the others by their cell in the Workspace, or Back.
  const kind = (k: BarWindow) => chip(k.label, then(() => {
    if (k.here) return k.here();
    const w = dock.last(k.is);
    if (w) return dock.show(w.id);
    if (phoneSide.room() < 2) phoneSide.set({ chat: false, files: false });
    k.press();
  }), mark(k.is));
  const ask = (f: () => Promise<string | undefined>) => () => void f().then((why) => (setSaid(why), why || close()));
  const where = p.leaves?.out ? "online" : onQixisComputer() ? "local" : "on a server";
  return (
    <>
      <h4>Windows</h4>
      {kinds.map(kind)}
      {others.map((w) => chip(w.title ?? w.id, then(() => dock.show(w.id)), { key: w.id, ...one(w.id) }))}
      {chip("Workspace and files", then(() => (p.files.badge?.n && !seen.includes(FILES_PANEL) ? p.files.toggle() : dock.show(FILES_PANEL))), { ...one(FILES_PANEL), title: p.files.title, ...(p.files.badge?.n ? { badge: <span className="muted"> {p.files.badge.label}</span> } : {}) })}
      {chip("Chat", then(() => dock.show(CHAT_PANEL)), one(CHAT_PANEL))}
      <h4>Qixi</h4>
      {([["system", "Auto"], ["light", "Light"], ["dark", "Dark"]] as const).map(([v, l]) => chip(l, () => p.theme.set(v), { on: p.theme.choice === v, aria: `Theme: ${l}` }))}
      {p.settings && chip("Settings", then(() => (s ? dock.show(s.id) : (phoneSide.room() < 2 && phoneSide.set({ chat: false, files: false }), p.settings!.toggle()))), { ...one("settings"), ...(p.settings.pending ? { badge: <sup className="badge" aria-label={`${p.settings.pending} requests waiting`}>{p.settings.pending}</sup> } : {}) })}
      {p.settings && chip(ACCOUNT_TITLE, then(() => (phoneSide.room() < 2 && phoneSide.set({ chat: false, files: false }), openAccount())), one(ACCOUNT_WINDOW))}
      <GetApp chip />
      {(fullScreen.can() || full) && chip(full ? "Leave full screen" : "Full screen", ask(fullScreen.toggle))}
      {fullScreen.canTurn() && chip(fullScreen.onItsSide() ? "Upright" : "On its side", ask(fullScreen.turn))}
      {!touchOnly() && p.popOut && shown && chip("Pop out", then(() => p.popOut!(shown)), { title: "Into a separate window, on another monitor say" })}
      {chip("Computer layout", then(() => chooseLayout("computer")), { title: "The bar at the top and windows side by side, as on a laptop. Its button Phone layout brings this back" })}
      {said && <p role="status">{said}</p>}
      <h4>Connection</h4>
      {p.leaves ? chip(`${p.conn.label} · ${where}`, then(p.leaves.open), { title: `${p.conn.title}. ${p.leaves.title}`, aria: `${p.conn.label}, ${where}. What leaves this computer: open the session map in Settings` }) : <span className="phone-says">{p.conn.label}</span>}
      {p.afterConn}
      {(p.status || p.phoneNote) && <p className="muted">{[p.phoneNote, p.status].filter(Boolean).join(" · ")}</p>}
      {p.toolsMore}
    </>
  );
}
