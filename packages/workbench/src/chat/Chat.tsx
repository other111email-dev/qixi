/**
 * The chat panel's core (Zhinü D0025, D0074, D0137, D0144; shared in batch 9, D0227): the transcript
 * (Markdown answers, tool steps), the message box, what's attached to the next message (ink, images,
 * pasted or dropped), and slash commands as plain-code plugins that answer with no model (hard rule 1).
 * The app supplies a `ChatHost` (how a message is sent and the answer streams back) and plugs in its
 * extras: the head (model, settings), its own items and actions, more buttons by the message box.
 */
import { type ChatAgentState, CLAUDE_CODE_MODE_DEFAULT, claudeCodeModeInfo, claudeCodeMoreThanUsual, type ClaudeCodeMode, type ChatAttachment, type ChatFocus, type Asked, askedOf, FILE_FOR_YOU_RE, PERMISSION_ANSWERS, type PermissionRequest, REPORT_LIMITS, TASKS_ROOM, type ToProgram } from "@zhinu/core";
import { AskCard } from "../safety/AskCard.tsx";
import { copyItem, MoreMenu } from "../safety/MoreMenu.tsx";
import type { SafetyClient } from "../safety/safety-host.ts";
import { useStaysAtEnd } from "./stays-at-end.ts";
import { ChatClaudeCodeCtx } from "./claude-code-mode.tsx";
import { createPortal } from "react-dom";
import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { type ChatHost, SHOW_PERMISSION_EVENT, type SlashCommand, type SlashContext } from "../adapters.ts";
import { LINE_WENT } from "./chat-kept.ts";
import { type Again, againOf, askedItem, type ChatItem, type ChatStore, answered, goOnWords, newAsk, programItem, type ShownAttachment, shownOf, shownSaved, toGoOn } from "./chat-store.ts";
import { downloadFromKb, firstTime } from "../kb-download.ts";
import { commandName, isChatCommand, modelText } from "./commands.ts";
import { keepOverReload, useConnectionLost } from "../reconnect.ts";
import { MAYBE_DONE, plainError } from "../plain-error.ts";
import { blobOf, imageFiles, pdfFiles } from "./images.ts";
import { Markdown } from "./Markdown.tsx";
import type { ChatAi } from "./AiPicker.tsx";
import { backInBox, beginsWithCall, type CallAi, callPieces, type CallTo, callList, type ChatCalls, filledIn, type HereAi, isHere, typedInto, whoIsCalled } from "./at-call.ts";
import { CallLine } from "./CallLine.tsx";
import { typedCall } from "./rooms/call-list.ts";
import { AGENT_MODES, type AgentMode, agentModeInfo } from "./agent-modes.ts";
import { askQueue, chatQueue, onChatQueued } from "./queue.ts";
import { boxText } from "./box-text.ts";
import { boxQuote, quoteOf, QuoteStrip, replyItem } from "./quote.tsx";
import { ChatChats } from "./ChatChats.tsx";
import { useMenu } from "./use-menu.ts";
import { DayLine, newDay, WhenSaid } from "./when-said.tsx";
import { writerWords } from "./model-words.ts";
import { useRooms } from "./rooms/use-rooms.ts";
import { useGoTo } from "../notices/go-to.ts";
import { TellMe } from "../notices/TellMe.tsx";
import { lazyPanel } from "../lazy-panel.tsx";
import { besideOk, clampWidth, closesOnShrink, growNeeded, loadWidth, saveWidth } from "./list-width.ts";
import { chatBar, giveBack, type Grown, growWindow } from "./chat-bar.ts";
import { chatClock, inkRow, isInkAttachment, shownInkText } from "../ink/chat-ink.ts";
import { phoneLayout, touchOnly, usePhoneLayout } from "../shell/narrow.ts";
import { drawMode } from "../ink/draw-mode.ts";
import { inkToChat } from "../media/talk-send.ts";

/** A shared room (Q0122): loaded when one is first opened. */
const TaskPane = lazyPanel(() => import("./rooms/TaskPane.tsx"), "TaskPane");
const ReportForm = lazyPanel(() => import("../safety/ReportForm.tsx"), "ReportForm");
const RoomPane = lazyPanel(() => import("./rooms/RoomPane.tsx"), "RoomPane");

/** Of a question from before Qixi kept why. */
export const NO_ANSWER = "This question has no answer.";
type Saved = Awaited<ReturnType<ChatHost["history"]>>;
/**
 * A saved chat as the transcript shows it (D0057). No "Now on: …" line any more (batch 25 L7, Zhinü D0456, amending
 * D0447; Ben, 2026-12-03: "Yes, drop it"): with several cells open the focus moves often, and the chat belongs to no
 * cell. The agent is still told what is open and when the focused cell changes (the server's focus line, D0447).
 */
export const savedItems = (h: Saved): ChatItem[] => {
  const out: ChatItem[] = [];
  /** To programs as well as to an AI that answers here (Q0510): saved before that one's answer, shown under the question. */
  let under: ChatItem[] = [];
  for (const x of h) {
    if (x.fromProgram) {
      const { call } = x.fromProgram, its = under.some((y) => y.kind === "note" && y.to?.call === call);
      (its ? under : out).push(programItem([...out, ...under], call, { name: x.fromProgram.name, text: x.note ?? "" }, x.at));
      continue;
    }
    if (x.note !== undefined && x.toProgram?.beside === "question") {
      under.push({ kind: "note", text: x.note, to: x.toProgram, at: x.at });
      continue;
    }
    if (x.note !== undefined) {
      out.push({ kind: "note", text: x.note, at: x.at, ...(x.noteAttachments?.length ? { attachments: x.noteAttachments.map(shownSaved) } : {}), ...(x.toProgram ? { to: x.toProgram } : {}) });
      continue;
    }
    const said = askedItem(x.question, { ...(x.called !== undefined ? { called: x.called } : {}), ...(x.calledAi ? { calledAi: x.calledAi } : {}), ...(x.follows ? { follows: x.follows } : {}), ...(x.askedAt ? { at: x.askedAt } : { day: x.at }) }, (x.attachments ?? []).map(shownSaved), out), files = said.kind === "user" && !!said.attachments?.length;
    out.push(said, ...under);
    under = [];
    if (x.answer.trim()) out.push({ kind: "text", text: x.answer, at: x.at, ...(x.model ? { by: x.model } : {}) });
    // Never an empty answer without a word (Qixi Q0250): why it isn't whole, and the way to ask again.
    const ended = x.ended ?? (x.answer.trim() || x.cards?.length ? undefined : NO_ANSWER);
    if (ended !== undefined) out.push({ kind: ended.startsWith("You stopped") ? "info" : "error", text: ended, again: againOf({ text: x.question, files, called: x.called, ai: x.calledAi }, !!x.tools?.length, ended) });
    // Step cards (Zhinü D0493): the app draws them (`renderItem`, custom "steps").
    for (const c of x.cards ?? []) out.push({ kind: "custom", type: "steps", data: c });
  }
  return [...out, ...under];
};
/** The last question of a saved chat and what came of it, without the notes after it. */
const lastOf = (saved: ChatItem[]): ChatItem[] => saved.slice(saved.findLastIndex((x) => x.kind === "user")).filter((x) => x.kind !== "note" && x.kind !== "program");

/**
 * The message box's buttons, in one place (batch 23 item 2, D0444; Ben: "let's try", so swapping back is one line):
 * send is an up arrow, stop a filled square, they share one slot, and the microphone (the app's `inputExtra`) is
 * rightmost.
 */
export const INPUT_ICONS = { send: "↑", stop: "■" } as const;
const SEND_BEFORE_MIC = true;
/** How long a chat grown for ☰ waits before a narrowing closes its list: the app's width keeper gives the width back first (batch 25 c3). */
const SHRINK_SETTLE_MS = 150;

/** One line for a tool call, e.g. "highlight R1, R2". */
export function describeCall(name: string, args: unknown): string {
  const a = (args ?? {}) as Record<string, unknown>;
  const main = a.targets ?? a.target ?? a.ref ?? a.name ?? a.id ?? (a.from && a.to ? `${a.from} → ${a.to}` : a.title ?? a.filter ?? a.status);
  return `${name.replace(/_/g, " ")}${main ? ` ${Array.isArray(main) ? main.join(", ") : String(main)}` : ""}`;
}

/** The plugin for a typed command: by name, else the catch-all ("*"). */
export function findCommand(list: SlashCommand[], typed: string): SlashCommand | undefined {
  const name = commandName(typed);
  return list.find((c) => c.name === name) ?? list.find((c) => c.name === "*");
}

/** `/help` from the plugins, when the app has no help command of its own. */
export const pluginHelp = (list: SlashCommand[]) => ["**Chat commands** (plain code, no model needed):", ...list.filter((c) => c.name !== "*").map((c) => `- \`/${c.name}\` ${c.help}`)].join("\n");

/** Text a reference chip or an app's own helper waits to put in the message box. */
export interface ChatInsert {
  subscribe(f: () => void): () => void;
  version(): number;
  /** The text to add at the end of the box, once. */
  take(): string | undefined;
}

export interface ChatProps {
  store: ChatStore;
  host: ChatHost | undefined;
  /** Changes when the saved chat to show changes (Zhinü: the design). */
  historyKey?: unknown;
  /** Shown under the saved chat. */
  historyNote?: string;
  /** Who is chatting (their handle): the list of chats' width is remembered per person (D0315, D0443). */
  person?: string;
  /** The first message, Markdown (no model needed). */
  welcome: string;
  /** Buttons over the welcome, for renderActions: what somebody new can begin with. */
  welcomeActions?: unknown[];
  /** The welcome is hidden (settings are open). */
  hideWelcome?: boolean;
  /** A row under the window's bar for the app's own chips (Zhinü: the Unit chip); hidden while empty. */
  head?: ReactNode;
  /** What the chat is working on, named in the window's bar (the open design, the Niulang item; D0446, D0447). */
  where?: string | undefined;
  /** Where the person is, sent with each message (D0447): the app and its open design or item. */
  focus?: () => ChatFocus;
  /**
   * The person's "Agent changes" mode (Zhinü D0380), a menu in the quiet line under the message box like Claude
   * desktop's mode menu: Auto or Manual, each with its explanation (the same setting as Settings → Chat and models;
   * batch 22 N; moved under the box in batch 23, D0444).
   */
  agentChanges?: { mode: "propose" | "direct"; set(mode: "propose" | "direct"): void };
  /** The person's Claude Code mode for new chats (Settings → Agents): a chat that lets more through than that says so under the box. */
  claudeCodeUsual?: ClaudeCodeMode | undefined;
  /** Whose AI answers (Q0080: this computer's own, the server's, the person's): what the chat knows of its agent is read again when it changes. */
  whoseAi?: string | undefined;
  /** Which AIs an @ calls here, and the one whose @ the box fills in (Qixi Q0450). */
  ai?: ChatAi | undefined;
  /** The chosen AI, first in the line under the box; a click opens where it is chosen, or the model settings (`open`: they are open). */
  model?: { label: string; title?: string; open?: boolean; /** It can answer in this box now. */ answers?: boolean; onClick(): void };
  /** That click opens the model settings: this computer's own AI is all there is to choose. */
  settingsHere?: boolean;
  /** The model's effort, when the provider has one ("high"). */
  effort?: string | undefined;
  /** How full the model's context is (0–1), when the host knows; the ring under the box shows it. */
  contextFill?: number | undefined;
  /**
   * Plain code that answers a message itself, before it goes to a model (Zhinü: a typed or scanned unit code sets
   * the unit, D0444). `scanned`: the text came in as fast as a barcode scanner types. The items it returns are
   * shown after the person's message; undefined: not claimed, the message goes on as usual.
   */
  claim?: (text: string, how: { scanned: boolean }) => Promise<ChatItem[] | undefined>;
  /** More entries in the + menu (Zhinü: "Scan with camera"). */
  plusItems?: { label: string; title?: string; run(): void }[];
  /** Between the head and the transcript (the model settings). */
  aboveList?: ReactNode;
  /** The app draws this item itself; undefined: the default. */
  renderItem?: (it: ChatItem, i: number, items: ChatItem[]) => ReactNode | undefined;
  /** Buttons under a command's answer. */
  renderActions?: (actions: unknown[]) => ReactNode;
  /** Thumbnails of saved images (fetched once). */
  loadSaved?: (path: string) => Promise<string>;
  /** Under an attachment in a sent message (Zhinü: "File in a unit"). */
  attachmentExtra?: (a: ShownAttachment, src: string | undefined) => ReactNode;
  /** After the attachments waiting to go (the consent question, the camera). */
  belowAttachments?: ReactNode;
  /** Right above the message box (reference chips). */
  aboveInput?: ReactNode;
  /** More buttons in the message box, right of send / stop (the microphone). */
  inputExtra?: ReactNode;
  /** "Camera" in the + menu: photos, a video, codes (Q0390); undefined: this device has none. */
  onCamera?: () => void;
  placeholder: string;
  insert?: ChatInsert;
  /** Before a message goes to the model: false stops it (the app asks something first and sends again). */
  beforeSend?: (text: string, spoken: boolean, attachments: ChatAttachment[], again: () => void) => boolean;
  /** More attachments for this text (Zhinü: what its reference chips stand for). */
  extraAttachments?: (text: string) => ChatAttachment[];
  /** The send failed: true when the app handled it (put the message back and asked). */
  sendFailed?: (e: Error, text: string, spoken: boolean, attachments: ChatAttachment[], again: () => void) => boolean;
  /** A message to the model, counted (D0148); `escaped`: it started with "//". */
  onModelText?: (escaped: boolean) => void;
  /** Stop the answer. */
  onStop: () => void;
  /** A problem the app shows under the transcript (settings that didn't save); cleared when a message is sent. */
  error?: string | undefined;
  clearError?: () => void;
  /** Queued commands wait until this is true (Zhinü: a design is open). */
  commandsReady?: boolean;
  /** For the app's own code that sends as the person (voice): set to the send function. */
  sendRef?: { current: ((t: string, spoken: boolean) => Promise<unknown>) | undefined };
  /** The message is back in its box: what `extraAttachments` took for it is needed again. */
  onNotSent?: () => void;
  /** For the app's own code that runs a command (an answer's button). */
  commandRef?: { current: ((t: string, spoken?: boolean) => Promise<void>) | undefined };
}

export function Chat(p: ChatProps) {
  const { store, host } = p;
  const items = useSyncExternalStore(store.subscribe, () => store.items);
  const pending = useSyncExternalStore(store.subscribe, () => store.pending);
  const running = useSyncExternalStore(store.subscribe, () => store.running);
  const queued = useSyncExternalStore(store.subscribe, () => store.queued);
  const sendingQueued = useSyncExternalStore(store.subscribe, () => store.sendingQueued);
  // On a phone ☰ is in the Chat window's own head (PhoneFoot.tsx), and its list lies over the talk.
  const phoneHead = usePhoneLayout(), inBar = useSyncExternalStore(chatBar.subscribe, () => !!chatBar.get().inBar) || phoneHead;
  const list = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true), first = useRef<ChatItem | undefined>(undefined);
  const attachInput = useRef<HTMLInputElement>(null);
  // Claude Code in the chat (Qixi Q0015): its mode for this chat and the cards already waiting (a second window, a
  // reload), read on open, after each answer and whenever something else may have changed it, since the line under the
  // box must be right (Q0087): the model's panel, another AI chosen, the person's usual mode, New chat, the session map.
  const [agent, setAgent] = useState<ChatAgentState>();
  const [fresh, setFresh] = useState(0);
  const modeSet = useSyncExternalStore(store.subscribe, () => store.modeSet);
  useEffect(() => {
    const a = host?.agent;
    if (!a) return;
    let live = true;
    a.state().then((st) => {
      if (!live) return;
      setAgent(st);
      for (const r of st.waiting) store.onEvent({ type: "permission", request: r });
    }, () => undefined);
    return () => {
      live = false;
    };
  }, [host, store, p.historyKey, running, p.model?.open, p.whoseAi, p.claudeCodeUsual, fresh, modeSet]);
  const claudeCode = host?.agent && agent?.provider === "claude-code" && agent.mode ? { mode: agent.mode, set: (m: ClaudeCodeMode) => void host.agent!.state(m).then(setAgent, () => undefined) } : undefined;
  // The session map's "1 waiting" (Qixi Q0015): bring that card into view.
  useEffect(() => {
    // The session map dispatches on the main window (a popped-out chat still hears it there).
    const view = globalThis.window;
    if (!view) return;
    const show = (e: Event) => {
      toMine.current();
      const id = (e as CustomEvent<{ id: string }>).detail?.id;
      const el = id ? list.current?.querySelector<HTMLElement>(`[data-permission="${CSS.escape(id)}"]`) : undefined;
      if (!el) return;
      el.scrollIntoView({ block: "center" });
      el.classList.add("flash");
      setTimeout(() => el.classList.remove("flash"), 1200);
    };
    view.addEventListener(SHOW_PERMISSION_EVENT, show);
    return () => view.removeEventListener(SHOW_PERMISSION_EVENT, show);
  }, []);
  // The ☰ list of past chats (D0315): a side tab beside the chat while there is room, else over the transcript (never
  // the message box); the ☰ is the only control, click to open, click again to hide (batch 22 N). Its width is the
  // person's (dragged by its edge, D0443).
  const chats = host?.chats;
  // Shared rooms (Q0122): one takes the place of the person's own chat, which stays as it is behind it.
  const rooms = useRooms(host?.rooms, store), room = rooms?.room;
  const toMine = useRef(() => undefined as void);
  toMine.current = () => { rooms?.open(undefined); rooms?.setSide("me"); };
  const frame = useRef<HTMLDivElement>(null);
  const [listOpen, setListOpen] = useState(false);
  const [frameW, setFrameW] = useState(0);
  const [moved, setMoved] = useState(0);
  const [listW, setListW] = useState(() => loadWidth(p.person));
  useEffect(() => setListW(loadWidth(p.person)), [p.person]);
  // Re-made when the chat's window tab comes up again (a pop-out or a dock move; review fix 8): a pop-out moves the
  // chat's DOM into another window without remounting it, and an observer of the old window may not see it there.
  const tabMounts = useSyncExternalStore(chatBar.subscribe, () => chatBar.get().tabMounts ?? 0);
  useEffect(() => {
    const el = frame.current;
    // The window the chat is in (a pop-out has its own, D0168).
    const RO = (el?.ownerDocument.defaultView as (Window & typeof globalThis) | null)?.ResizeObserver ?? globalThis.ResizeObserver;
    if (!el || typeof RO === "undefined") return;
    const ro = new RO(() => setFrameW(el.clientWidth));
    ro.observe(el);
    const view = el.ownerDocument.defaultView;
    const measure = () => setFrameW(el.clientWidth);
    view?.addEventListener("resize", measure);
    // The move may land after this render: look once more.
    const t = setTimeout(() => {
      measure();
      if (el.ownerDocument.defaultView !== view) setMoved((n) => n + 1);
    }, 50);
    return () => {
      ro.disconnect();
      view?.removeEventListener("resize", measure);
      clearTimeout(t);
    };
  }, [tabMounts, moved]);
  // A smaller window keeps the list at most half the chat (what's kept is the person's own width).
  const shownW = frameW ? clampWidth(listW, frameW) : listW;
  // In a chat too narrow for the list beside it, ☰ widens the chat's window by the list's width (batch 24 item 1,
  // D0446; Ben: "in narrow chat, hamburger will open list by simply extending the chat window to accomodate"), and
  // closing the list gives the width back. Only when the window can't grow (maximised, a phone's tabs, the screen's
  // edge) does the list open over the transcript, as before (never over the message box).
  const grown = useRef<Grown | undefined>(undefined);
  const [grownOn, setGrownOn] = useState(false);
  const side = !phoneHead && !!chats && listOpen && besideOk(frameW, shownW, grownOn);
  const closeList = (give = true) => {
    setListOpen(false);
    const g = grown.current;
    grown.current = undefined;
    setGrownOn(false);
    chatBar.set({ grown: 0 });
    if (give && g) giveBack(chatBar.group?.(), g);
  };
  const openList = () => {
    setListOpen(true);
    const need = frameW ? growNeeded(frameW, listW) : 0;
    if (need <= 0) return;
    const g = growWindow(chatBar.group?.(), need);
    if (g.gained > 0) {
      grown.current = g;
      setGrownOn(true);
      // The docked window's gain, for the apps' side-window width keeper (c3); a pop-out's OS window isn't kept by it.
      if (chatBar.group?.()?.api.location.type === "grid") chatBar.set({ grown: g.gained });
    }
  };
  const toggleList = () => (listOpen ? closeList() : openList());
  chatBar.toggle = toggleList;
  useEffect(() => chatBar.set({ hasList: !!chats, listOpen }), [chats, listOpen]);
  useEffect(() => chatBar.set({ where: p.where }), [p.where]);
  // The chat's own name in the bar, once the person or the agent gave it one (a title taken from the first question
  // says nothing "Chat" doesn't). Looked up when an answer ends, a chat is opened or started, or the place changes.
  const emptyChat = items.length === 0;
  const [opened, setOpened] = useState(0);
  useEffect(() => {
    if (!chats) chatBar.set({ chat: "own" });
    if (!chats || running) return;
    let live = true;
    chats.list().then((l) => {
      if (!live) return;
      // From the current chat itself (review fix 4), else its row in the one list (Q0019).
      const cur = l.current;
      const titleBy = cur?.titleBy ?? (cur && l.chats.find((x) => x.id === cur.id)?.titleBy);
      chatBar.set({ title: cur?.title && titleBy && titleBy !== "question" ? cur.title : undefined, chat: cur?.id ?? "own" });
    }, () => live && chatBar.set({ chat: "own" }));
    return () => {
      live = false;
    };
  }, [chats, running, emptyChat, p.historyKey, opened]);
  // The chat got narrower with the list open (a resize, a pop-out, a dock change) and it no longer fits beside the
  // transcript: close it, like dragging it shut; the window is the person's now, so nothing is given back.
  const prevW = useRef(0);
  const latest = useRef({ frameW, listOpen, shownW });
  latest.current = { frameW, listOpen, shownW };
  const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(settle.current), []);
  useEffect(() => {
    const prev = prevW.current;
    prevW.current = frameW;
    if (!listOpen || !closesOnShrink(prev, frameW, shownW, grownOn)) return;
    if (!grownOn) return closeList(false);
    // Grown for the list: a window opened or closed elsewhere narrows the chat for a moment, until the app's side-window
    // width keeper gives the width back (batch 25 c3). Look again shortly, at the width it has then.
    clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      const n = latest.current;
      if (n.listOpen && !besideOk(n.frameW, n.shownW, true)) closeList(false);
    }, SHRINK_SETTLE_MS);
  }, [frameW]);
  const keepWidth = (w: number) => {
    setListW(w);
    saveWidth(p.person, w);
  };

  // An image pasted anywhere but a text field goes to the chat (a screenshot, D0144), unless a whiteboard in front took it (D0161).
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, select, [contenteditable]") || (t?.tagName === "TEXTAREA" && !t.closest(".chat-input"))) return;
      const files = imageFiles(e.clipboardData?.items);
      if (!files.length) return;
      e.preventDefault();
      void store.addImages(files, "paste");
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [store]);

  const commandsRun = useRef(0);
  const shownAt = useRef(0); // commandsRun when the shown chat was loaded
  // The saved chat (D0057): shown until this visit's conversation starts. With a folder of chats (D0315) the window's
  // current chat, again whenever what is open changes (its chats are elsewhere), unless an answer is coming.
  // Where the running answer's question was asked (review fix 3).
  const askedKey = useRef<unknown>(undefined);
  /** An answer that goes on in Qixi, or ended while no page was there, comes back into the talk; and whether the last question reached Qixi (Q0250). */
  const goesOn = async (h: Saved) => {
    const ask = store.asked?.id, r = await host?.now?.(ask, h.findLast((x) => x.note === undefined)?.at);
    store.goesOnMs = r?.goesOnMs ?? store.goesOnMs;
    if (r?.arrived !== undefined && store.asked?.id === ask) store.kept.arrived(r.arrived);
  };
  useEffect(() => {
    if (!host) return;
    // An answer is coming while the design or item changes: the transcript stays, so mark the move now (D0447). The
    // line follows further moves (review fix 3): A → B → C says C; back to where the question was asked, it goes.
    if (store.running) {
      if (!host.chats || !p.historyKey || store.historyKey === p.historyKey) return;
      store.historyKey = p.historyKey;
      // The transcript stays as it is: no "Now on:" line (D0456).
      return;
    }
    if (store.sent && (!host.chats || store.historyKey === p.historyKey)) return;
    const key = p.historyKey;
    // Commands run while nothing was open yet (key "" / undefined, e.g. Niulang before the item has loaded) belong to
    // the first thing that opens: keep them rather than load its saved chat over them.
    if (commandsRun.current > shownAt.current && !store.historyKey) {
      store.historyKey = key;
      shownAt.current = commandsRun.current;
      return;
    }
    const acted = commandsRun.current;
    // In a moment: what the page kept over a reload (the question it had asked) is put back in the same breath as this runs.
    Promise.resolve().then(() => host.history(store.asked?.id)).then((h) => {
      if (store.running || (store.sent && store.historyKey === key)) return;
      // A "/" command answered while the saved chat was loading (Niulang's waits for the session to know the open
      // item): the person is already working here, so don't put the saved chat over it.
      if (commandsRun.current !== acted) return;
      store.sent = false;
      store.historyKey = key;
      shownAt.current = commandsRun.current;
      const saved = savedItems(h);
      store.lastSaved = lastOf(saved);
      store.set([...(h.length ? [...saved, ...(p.historyNote ? [{ kind: "info" as const, text: p.historyNote }] : [])] : []), ...store.stays()]);
      return goesOn(h);
    }).catch(() => undefined);
  }, [host, p.historyKey]);

  useEffect(() => {
    if (host) store.connect(host.connection ?? host, (fn) => host.onEvent(fn));
  }, [host]);

  useEffect(() => {
    const el = list.current;
    // Whoever reads what came before is left there; what they ask themself, and another chat, begin at the newest.
    const other = first.current !== items[0];
    first.current = items[0];
    if (!el || !(atEnd.current || other || /^(user|note)$/.test(items.at(-1)?.kind ?? ""))) return;
    atEnd.current = true;
    el.scrollTo({ top: el.scrollHeight });
  }, [items, running]);
  useStaysAtEnd(list, `${room ?? ""} ${tabMounts} ${moved}`);

  // Whatever is put into the person's own chat from elsewhere (ink, a picture, words for its box) shows it.
  useEffect(() => {
    if (pending.length > store.seen.pending) toMine.current();
    store.seen.pending = pending.length;
  }, [pending.length]);
  const insert = p.insert ?? noInsert, inserts = useSyncExternalStore(insert.subscribe, insert.version);
  useLayoutEffect(() => {
    if (store.seen.insert !== undefined && store.seen.insert !== inserts) toMine.current();
    store.seen.insert = inserts;
  }, [inserts]);

  /** A "/" command (D0137): plain code in the page, answered here, never sent to a model. */
  const runCommand = async (typed: string, spoken = false) => {
    commandsRun.current++;
    toMine.current();
    const said: ChatItem = { kind: "user", at: new Date().toISOString(), text: spoken ? `🎤 ${typed}` : typed };
    const cmd = findCommand(host?.slashCommands ?? [], typed);
    const args = typed.trim().replace(/^\/[a-z-]+\s*/i, "");
    if (!cmd) {
      if (commandName(typed) === "help") return store.set([...store.items, said, { kind: "text", text: pluginHelp(host?.slashCommands ?? []), at: new Date().toISOString() }]);
      return store.set([...store.items, said, { kind: "error", text: `No command /${commandName(typed) ?? ""}. Type /help for the list.` }]);
    }
    store.set([...store.items, said]);
    const ctx: SlashContext = { typed, spoken, say: (...x) => store.set([...store.items, ...x]) };
    try {
      const r = await cmd.run(args, ctx);
      if (r) store.set([...store.items, "error" in r ? { kind: "error", text: r.error } : { kind: "text", text: r.text, at: new Date().toISOString() }]);
    } catch (e) {
      store.set([...store.items, { kind: "error", text: plainError(e) }]);
    }
  };
  if (p.commandRef) p.commandRef.current = runCommand;
  const commandLive = useRef(runCommand);
  commandLive.current = runCommand;
  useEffect(() => {
    if (!p.commandsReady) return;
    const drain = () => {
      for (const t of chatQueue.splice(0)) void commandLive.current(t);
    };
    drain();
    return onChatQueued(drain);
  }, [p.commandsReady]);

  const calls = p.ai?.calls, main = calls?.primary, primary = main && isHere(main) ? main : undefined;
  /** The one that the box fills in, for what nobody typed there: speech, a prepared question. */
  const toPrimary = (): CallTo => (primary ? { ai: primary.id, called: primary.name } : {});
  /** Words back into the box, with the @ they went with. */
  const back = (words: string, to: CallTo) => {
    const b = backInBox(words, to, { text: boxText.get(), plain: boxText.plain() }, calls);
    boxText.put(b.text, b.plain);
  };
  /** What has to be said OK to before the message in the box can go (Q0420). */
  const [asks, setAsks] = useState<{ needs: Asked; again(): void }>();
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => void (here.current = false); }, []);
  /** Where the person is, and the window in front. */
  const focusNow = (): ChatFocus | undefined => {
    const f = { ...p.focus?.(), ...(chatBar.get().front ? { window: chatBar.get().front } : {}) };
    return Object.keys(f).length ? f : undefined;
  };
  /** What waits for the next message, with a photo's place where the person keeps it. */
  const waiting = (): ChatAttachment[] => store.pending.map((a) => {
    const g = store.removedGps.get(a);
    return g?.keep ? { ...a, text: `${a.text ? `${a.text}\n` : ""}Location where it was taken: ${g.lat}, ${g.lon}` } : a;
  });
  // Ink drawn in what's open since the last message goes with it, the newest stroke too (D0375): the 18:39 line
  // drawn just before Send was missed when only "Show the chat" gathered ink.
  // On a phone only while Draw is on, or with "Add to chat": a drawing may be for somebody who looks on (Ben, 2026-12-31).
  const freshInk = async () => (phoneLayout() && !drawMode.on ? undefined : inkToChat.collect({}));
  /** A note that may be kept already: tried again, it has the same name, so it isn't kept twice. */
  const noteAgain = useRef<{ words: string; ask: string; own?: string | undefined; with: string }>(undefined);
  /** The words in the box are a note (Q0450): kept in the chat, and no AI gets them. Also while an answer comes. */
  /** `own`: to these programs of the person's own (Q0490, Q0510). */
  const keepNote = async (words: string, own?: CallAi[]): Promise<boolean> => {
    if (!host?.note) return false;
    toMine.current();
    p.clearError?.();
    // What was drawn goes to one's own program as it goes to an AI that answers here (Q0591).
    const fresh = own ? await freshInk() : undefined;
    if (fresh) store.attachInk(fresh.attachments);
    fresh?.commit();
    const waited = store.pending, before = store.sent, ids = own?.map((a) => a.id).join(" ");
    const attachments = [...waiting(), ...(p.extraAttachments?.(words) ?? [])];
    // With something else drawn or shown it is another message, also where the words are the same.
    const shown = attachments.map((a) => `${a.kind ?? ""}|${a.title ?? ""}|${a.text ?? ""}|${a.image?.data.length ?? ""}|${a.image?.data.slice(-200) ?? ""}|${a.file?.name ?? ""}`).join("\n"), last = noteAgain.current;
    const ask = last?.words === words && last.own === ids && last.with === shown ? last.ask : newAsk();
    store.sent = true;
    store.historyKey = p.historyKey;
    store.pending = [];
    store.seen.pending = 0;
    const said: ChatItem = { kind: "note", at: new Date().toISOString(), text: words, ...(attachments.length ? { attachments: attachments.map(shownOf) } : {}), ...(own?.[0] ? { to: { call: "", id: own[0].id, name: own[0].name } } : {}) };
    store.set([...store.items.filter((x) => x !== store.notSent), said]);
    try {
      const kept = await host.note(words, attachments, focusNow(), ask, own?.map((a) => ({ id: a.id, called: a.name })));
      if (kept.toProgram) store.set(store.items.flatMap((x) => (x === said ? [{ ...said, to: kept.toProgram! }, ...(kept.beside ?? []).map((to): ChatItem => ({ kind: "note", text: words, to }))] : [x])), store.running);
      noteAgain.current = undefined;
      if (own) setAsks(undefined);
    } catch (e) {
      // The first time words go to a program of theirs (Q0420): asked, with everything where it was before.
      const needs = own && host.safety && askedOf(e);
      if (needs) {
        store.sent = before;
        store.pending = [...waited, ...store.pending];
        p.onNotSent?.();
        store.set(store.items.filter((x) => x !== said));
        setAsks({ needs, again: () => void boxText.send((x) => typedLive.current(x)) });
        return false;
      }
      const why = plainError(e), line: ChatItem = { kind: "error", text: why === MAYBE_DONE ? "The connection went, so this note may be kept already or not. Send it again: it is kept only once." : `Not kept. ${why}` };
      noteAgain.current = { words, ask, own: ids, with: shown };
      store.sent = before;
      store.pending = [...waited, ...store.pending];
      store.notSent = line;
      p.onNotSent?.();
      store.set([...store.items.filter((x) => x !== said), line]);
      return false;
    }
    store.wentOn();
    return true;
  };
  /** `words`: what the AI gets of `raw`, without the @ that calls it. False: it wasn't sent. From the box (`boxed`) it then leaves the transcript, and stays in the box (batch 47 item 7). */
  const sendText = async (raw: string, spoken: boolean, boxed = false, fromQueue = false, to: CallTo = toPrimary(), words = raw): Promise<boolean> => {
    if (isChatCommand(words)) return (await runCommand(words.trim(), spoken), true);
    if (!host) return false;
    // Spoken, or asked by a button, with one's own coding agent as the default: it gets the words, as from the box.
    // What can't go (its first time, a picture that waits) stands in the box then, so that nothing said is lost.
    if (main?.own && !to.ai) {
      if (await keepNote(modelText(words), [main])) return true;
      if (!boxed) back(raw, to);
      return !boxed;
    }
    // One from the queue goes by itself: the person may be writing in a room by now.
    if (!fromQueue) toMine.current();
    const t = modelText(words);
    p.onModelText?.(/^\s*\/\//.test(words));
    if (store.running) {
      store.set([...store.items, { kind: "info", text: `Still answering; not sent: “${t}”` }]);
      return false;
    }
    p.clearError?.();
    /** The app asks something first. Meanwhile the message stands in the box, as if nobody had sent it, so that nothing loses it (a reload, "Not now"); a yes sends what stands there then. */
    const inBox = (): boolean => {
      if (!boxed) back(raw, to);
      return !boxed;
    };
    const again = () => void boxText.send((x) => (spoken && x === raw ? sendLive.current(x, true, true) : typedLive.current(x)));
    const fresh = await freshInk();
    if (fresh) {
      store.attachInk(fresh.attachments);
      if (fromQueue) store.seen.pending = store.pending.length;
    }
    if (p.beforeSend && !p.beforeSend(t, spoken, store.pending, again)) {
      toMine.current(); // one from the queue, while a room is open: what the app asks stands in the person's own chat
      return inBox();
    }
    fresh?.commit();
    chatClock.sent();
    const before = store.sent, own = store.pending, ask = newAsk();
    store.sent = true;
    store.historyKey = p.historyKey;
    askedKey.current = p.historyKey;
    const extra = p.extraAttachments?.(t) ?? [];
    // Taking a message's references out counts as a change of what waits for the box (Zhinü's askStore), and that shows
    // the person's own chat: not for one that goes by itself.
    if (fromQueue) store.seen.insert = insert.version();
    const attachments = [...waiting(), ...extra];
    store.asked = { id: ask, raw, text: t, files: store.pending.length };
    // On its way it is nowhere else, a PDF without a word too: no reload until it is there, or back in the box.
    const sent = keepOverReload({ keep: () => "wait" });
    store.pending = [];
    store.seen.pending = 0;
    const said: ChatItem = { kind: "user", at: new Date().toISOString(), text: spoken ? `🎤 ${t}` : t, ...(to.called !== undefined ? { called: to.called } : {}), ...(to.ai ? { ai: to.ai } : {}), ...(attachments.length ? { attachments: attachments.map(shownOf) } : {}) };
    store.set([...store.items.filter((x) => x !== store.notSent), said], true);
    let shownBefore = store.cameBack;
    try {
      // Where the person is (D0447): the app's part (design or item) and the window in front; the server adds what it knows.
      shownBefore = store.cameBack;
      await host.send(t, attachments, focusNow(), ask, to);
      // Its answer may be over by now.
      if (store.asked?.id === ask) store.asked = store.running ? { ...store.asked, there: true } : answered(store.asked);
    } catch (e) {
      // Only when the line went nobody knows; the page asks when it is back.
      if (plainError(e) !== MAYBE_DONE && store.asked?.id === ask) store.asked = undefined;
      // It would go to a service that the person hasn't said OK to (Q0420): asked, with everything where it was before.
      const needs = host.safety && askedOf(e);
      if (needs) {
        store.set(store.items.filter((x) => x !== said), false);
        store.pending = [...own, ...store.pending];
        if (fromQueue) store.seen.pending = store.pending.length;
        store.sent = before;
        p.onNotSent?.();
        setAsks({ needs, again });
        return inBox();
      }
      if (p.sendFailed?.(e as Error, t, spoken, attachments, again)) {
        // Its pictures wait again, for the person's yes.
        if (fromQueue) store.seen.pending = store.pending.length;
        store.sent = before;
        p.onNotSent?.();
        return inBox();
      }
      if (!here.current) boxed = false; // the box went with the chat's window: the message stays in the transcript
      const why = plainError(e);
      const line: ChatItem = { kind: "error", text: why === MAYBE_DONE ? LINE_WENT : `Not sent. ${why}` };
      if (boxed) {
        store.notSent = line;
        store.sent = before;
        store.pending = [...own, ...store.pending];
        p.onNotSent?.();
      } else store.unsent.add(said).add(line);
      // Another page of theirs asked at the same moment: that answer goes on here.
      store.set([...store.items.filter((x) => !boxed || x !== said), line], store.running && store.cameBack !== shownBefore);
      return false;
    } finally {
      sent();
    }
    store.wentOn();
    setAsks(undefined);
    return true;
  };
  if (p.sendRef) p.sendRef.current = sendText;
  const sendLive = useRef(sendText);
  sendLive.current = sendText;
  // Prepared questions (Simulate's Ask, D0158): sent as the person's message once the chat is live.
  useEffect(() => {
    if (!host) return;
    const drain = () => {
      for (const t of askQueue.splice(0)) void sendLive.current(t, false);
    };
    const t = setTimeout(drain, 0);
    const off = onChatQueued(drain);
    return () => {
      clearTimeout(t);
      off();
    };
  }, [host]);

  // The connection went in the middle of an answer: it goes on in Qixi, and the page that comes back shows it (Q0250). What is queued stays, to copy.
  const lost = !!useConnectionLost();
  useEffect(() => {
    if (!lost || !store.running) return;
    const min = Math.round((store.goesOnMs ?? 0) / 60_000);
    store.set(min ? [...store.items, { kind: "info", text: `The connection went. If this answer is still running, Qixi goes on with it for up to ${min} minute${min === 1 ? "" : "s"}: it shows here once the page is connected again.`, shown: true }] : store.items, false);
  }, [lost, store]);
  // Messages queued while an answer runs (Ctrl+Enter, like Claude desktop; D0444): sent one at a time, in order, once
  // the answer ends. × takes one back out. "/" commands never wait: they run at once.
  // They wait in the store, which also holds the page for them.
  useEffect(() => {
    if (lost || !host) return;
    const next = store.takeQueued(p.historyKey);
    if (next !== undefined) void sendText(next, false, false, true, store.queuedTo).finally(store.queuedDone);
  }, [running, queued, sendingQueued, lost, host, p.historyKey]);

  /** A message plain code answers itself (the app's `claim`): shown with its answer, never sent to a model. */
  const tryClaim = async (t: string, scanned: boolean): Promise<boolean> => {
    if (!p.claim || isChatCommand(t)) return false;
    const said: ChatItem = { kind: "user", at: new Date().toISOString(), text: t };
    const r = await p.claim(t, { scanned }).catch((e: unknown): ChatItem[] => [{ kind: "error", text: plainError(e) }]);
    if (!r) return false;
    store.set([...store.items, said, ...r]);
    return true;
  };

  /**
   * Returns false when nothing was sent (the input then keeps its text). `queue`: Ctrl+Enter, which waits for the
   * running answer; `scanned`: typed as fast as a barcode scanner.
   */
  const send = async (typed: string, how: { queue?: boolean; scanned?: boolean } = {}): Promise<boolean> => {
    // Before it is known who can be called nothing with an @ goes: it would be another AI's than the person wrote.
    if (calls && !calls.known && (boxText.plain() || typed.includes("@") || p.ai?.mine?.choice === "program") && !isChatCommand(typed)) return false;
    const c = isChatCommand(typed) ? { note: false, to: {}, words: typed, own: undefined } : whoIsCalled(typed, boxText.plain(), calls), words = c.words.trim() ? c.words : "";
    // Ink on its own can be sent without typing anything.
    const t = words || (store.pending.length && !c.note ? "Look at what I drew." : "");
    if (!t && !(c.note && store.pending.length)) return false;
    if (words && c.own && main?.own && !boxText.plain() && await tryClaim(words.trim(), !!how.scanned)) return true;
    if (c.own) return keepNote(modelText(t), c.own);
    // Whoever took the @ out wants to keep a code, not set the unit by it; without an AI there is no @ to take out.
    if (words && (!c.note || !main || how.scanned) && await tryClaim(words.trim(), !!how.scanned)) return true;
    if (isChatCommand(t)) return (void sendText(t, false), true);
    if (c.note) return keepNote(modelText(t));
    if (store.running) {
      if (!how.queue) return false;
      store.queue(t, p.historyKey, c.to);
      return true;
    }
    return sendText(typed.trim() ? typed : t, false, true, false, c.to, t);
  };

  const typedLive = useRef(send);
  typedLive.current = send;

  const askingAgain = useRef(false);
  /** The question of an answer that isn't whole, once more, or to go on with it. One that had pictures goes back into the box: they have to be added again. */
  const askAgain = (q: Again) => {
    if (askingAgain.current) return; // pressed twice, before the first one was on its way
    // The one that was asked, also when it isn't the chosen one.
    if (q.called === undefined && main?.own) {
      // Nobody noted who was asked, and the program never saw that talk.
      back(q.text, {});
      return store.set([...store.items, { kind: "info", text: `Your question is in the box again. ${main.name} hasn't seen what was said here before: add what it needs, or call another AI.` }]);
    }
    const ai = q.called === undefined ? primary : calls?.ais.filter(isHere).find((a) => a.id === q.ai), to: CallTo = ai ? { ai: ai.id, called: ai.name } : {}; // that one alone, also when others were called with it
    if (q.called !== undefined && !ai) {
      back(q.text, {});
      return store.set([...store.items, { kind: "info", text: `${q.called} isn't among your AIs now. Your question is in the box again: call another one.` }]);
    }
    if (q.begun || !q.files) return void (askingAgain.current = true, sendText(q.begun ? toGoOn(q.text) : q.text, false, false, false, to).finally(() => (askingAgain.current = false)));
    back(q.text, to);
    store.set([...store.items, { kind: "info", text: "Your question is in the box again. Add its pictures or files, then send it." }]);
  };
  const lastAsked = items.findLastIndex((x) => x.kind === "user" && !x.follows);

  const newChat = () => {
    if (!chats) return;
    void chats.reset().then(() => setFresh((n) => n + 1), () => undefined); // it starts in the person's usual mode
    store.sent = false;
    store.pending = [];
    store.asked = store.lastSaved = undefined;
    store.set([], false);
    if (!side) closeList();
  };
  // A phone's ☰ (Q0126) lists the rooms.
  useEffect(() => chatBar.set({ rooms }), [rooms?.list, rooms?.room, rooms?.tasks]);
  // In a shared room the choice opens when it is asked for there: open from the start (somebody without an AI) it would lie over what people write.
  const [aiIn, setAiIn] = useState<string>();
  const aiHere = !!p.model?.open && room !== undefined && aiIn === room;
  const chooseHere = () => {
    setAiIn(room);
    if (aiHere || !p.model?.open) p.model?.onClick();
  };
  useEffect(() => {
    if (!p.model?.open) setAiIn(undefined);
  }, [p.model?.open]);
  // One list, drawn into an element that goes along: what was typed in it, and a key that is shown once, stay when a room is opened.
  const [aiEl] = useState(() => (typeof document === "undefined" ? undefined : Object.assign(document.createElement("div"), { className: "chat-over-in" })));
  // It lies over the conversation, so it says how it goes away (Ben, 2026-12-28: "no way to close that top thing").
  const closeAi = !!p.aboveList && !!p.model?.open && (
    <div className="chat-over-head"><b>Model settings</b><button type="button" className="mini" onClick={() => p.model?.onClick()}>Back to the chat</button></div>
  );
  // After a message its AI couldn't take: one that can, with one click, for this message only.
  const sendWith = async (ai: HereAi) => {
    await boxText.send((t) => {
      const { words, to } = whoIsCalled(t, boxText.plain(), calls), w = words.trim() ? words : store.pending.length ? "Look at what I drew." : "";
      return !!w && sendLive.current(t.trim() ? t : w, false, true, false, { ai: ai.id, called: ai.name, ...(to.programs ? { programs: to.programs } : {}) }, w);
    });
  };
  // This model's day is over (Q0210): the same chat goes on with another. What was found and drawn stays in the conversation.
  const last = items.at(-1), goOn = last?.kind === "error" ? last.goOn : undefined;
  const [goingOn, setGoingOn] = useState(false);
  const goOnWith = async (to: { model: string }) => {
    setGoingOn(true);
    const r = await p.ai?.goOn(to.model).finally(() => setGoingOn(false));
    if (r?.why) store.set([...store.items, { kind: "error", text: r.why, ...(goOn ? { goOn } : {}) }]);
    if (!r?.answers) return;
    // Its key's model changed; the chosen AI may be another one.
    await sendLive.current(goOnWords(store.items), false, true, false, { ai: "own:gemini", called: calls?.ais.find((a) => a.id === "own:gemini")?.name ?? "Gemini" });
  };
  const phone = usePhoneLayout();
  const chatOpened = (h: Parameters<typeof savedItems>[0]) => {
    rooms?.open(undefined);
    store.sent = false;
    store.historyKey = p.historyKey;
    const saved = savedItems(h);
    store.lastSaved = lastOf(saved);
    store.asked = undefined;
    store.set(saved, false);
    void goesOn(h).catch(() => undefined);
    setOpened((n) => n + 1);
  };
  // A notification was tapped (Q0260). While an answer comes, the chat is the one shown.
  useGoTo(!!host, (to) => {
    // Kept at once in the chat's store: whether rooms are on is known a moment after the chat is there, and it opens then.
    if (to.room) return store.goTo({ room: { id: to.room } });
    store.goTo({ room: undefined, side: "me" });
    if (to.chat && !store.running) void chats?.open(to.chat).then(chatOpened, (e: unknown) => store.set([...store.items, { kind: "error", text: plainError(e) }]));
  });
  const chatList = chats && (side || listOpen) && (
    <ChatChats
      chats={chats}
      version={`${running}:${items.length}`}
      rooms={rooms}
      pinned={side}
      width={shownW}
      frame={frameW}
      onWidth={keepWidth}
      onCollapse={() => closeList()}
      onClose={() => closeList()}
      onNew={() => (rooms?.open(undefined), newChat())}
      onChanged={() => setOpened((n) => n + 1)}
      onOpened={(h) => {
        chatOpened(h);
        if (!side) closeList();
      }}
    />
  );

  const menuButton = <button type="button" className="mini chat-chats-button" onClick={toggleList} aria-expanded={listOpen} aria-label="Chats" title={listOpen ? "Hide your chats" : "Your chats: reopen, rename, delete, search"}>☰</button>;

  return (
    <div className={`chat-frame${side ? " with-side" : ""}`} ref={frame}>
    {side && chatList}
    {rooms && room === TASKS_ROOM && <TaskPane rooms={rooms} head={chats && !inBar ? menuButton : undefined} over={!side && chatList} />}
    {rooms && room !== undefined && room !== TASKS_ROOM && <RoomPane key={room} client={p.ai?.client} rooms={rooms} room={room} narrow={frameW > 0 && frameW < 420} head={chats && !inBar ? menuButton : undefined} over={!side && chatList} ai={p.model && <><ModelButton model={{ ...p.model, open: aiHere, onClick: chooseHere }} />{p.model.answers && <span className="muted">answers in Only me</span>}</>} aiList={aiHere && <AiPlace el={aiEl} />} />}
    {aiEl && createPortal(<ChatClaudeCodeCtx.Provider value={claudeCode}>{closeAi}{p.aboveList}</ChatClaudeCodeCtx.Provider>, aiEl)}
    <div
      className="chat"
      hidden={room !== undefined}
      aria-label="Chat"
      onDragOver={(e) => {
        if ([...e.dataTransfer.items].some((i) => i.kind === "file" && (i.type.startsWith("image/") || i.type === "application/pdf"))) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onDrop={(e) => {
        // Pictures, and PDFs (schematics to port, D0509).
        const files = [...imageFiles(e.dataTransfer.files), ...pdfFiles(e.dataTransfer.files)];
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation(); // not the window's import of dropped files
        void store.addImages(files, "drop");
      }}
    >
      {/* ☰ and the title are in the window's bar (ChatTab, D0446); this row holds only what the app adds (Zhinü's Unit
          chip, while a unit is set) and is hidden when empty. Outside a dock window, ☰ stays here. */}
      {(p.head || (chats && !inBar)) && (
        <div className="chat-head">
          {chats && !inBar && menuButton}
          {p.head}
        </div>
      )}
      {/* The transcript's own box: a list of chats over it ends above the message box, whatever its width. */}
      <div className="chat-middle">
        {!side && room === undefined && chatList}
        {room === undefined && <AiPlace el={aiEl} />}
        <div className="chat-list" ref={list} onScroll={(e) => { const el = e.currentTarget; if (el.clientHeight) atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
          {items.length === 0 && !p.hideWelcome && !!p.welcomeActions?.length && p.renderActions?.(p.welcomeActions)}
          {items.length === 0 && !p.hideWelcome && <Markdown className="msg msg-ai chat-welcome" text={p.welcome} />}
          {items.map((it, i) => {
            const day = newDay(items, i, (x) => ("at" in x ? x.at : "day" in x ? x.day : undefined)), shown = p.renderItem?.(it, i, items) ?? <DefaultItem key={i} it={it} p={p} from={fromOf(items, i)} {...(it.kind === "text" && host?.safety?.signIn && !(running && i === items.length - 1) ? { safety: host.safety, question: askedBefore(items, i) } : {})} {...(!running && i > lastAsked ? { onAgain: askAgain } : {})} />;
            return day === undefined ? shown : <Fragment key={`day-${i}`}><DayLine at={day} />{shown}</Fragment>;
          })}
          {running && <div className="muted chat-thinking">Working… <TellMe /></div>}
          {goOn && !running && p.ai && (
            <div className="chat-actions chat-instead"><button type="button" className="primary" disabled={goingOn} onClick={() => void goOnWith(goOn)}>Go on with {goOn.name}</button></div>
          )}
          {p.error && <div className="msg-error">{p.error}</div>}
          {!running && !!store.notSent && items.at(-1) === store.notSent && calls && <SendInstead calls={calls} onSend={(ai) => void sendWith(ai)} />}
        </div>
      </div>

      {pending.length > 0 && (
        <div className="chat-attach" data-ink-taps aria-label="Attached to your next message">
          {pending.map((a, i) => (
            <figure key={i} title={isInkAttachment(a) ? shownInkText(a.text) : a.text}>
              {a.image ? <img src={`data:${a.image.mediaType};base64,${a.image.data}`} alt={a.title ?? "Attached view"} /> : null}
              <figcaption>{a.title ?? "Attachment"}{a.codes?.length ? ` · ${a.codes.length} code${a.codes.length === 1 ? "" : "s"}` : ""}</figcaption>
              {store.removedGps.has(a) && <GpsChip store={store} a={a} />}
              <button type="button" className="close" aria-label="Remove attachment" onClick={() => { store.pending = store.pending.filter((x) => x !== a); store.set(store.items); }}>×</button>
            </figure>
          ))}
        </div>
      )}
      {asks && host?.safety && <AskCard key={JSON.stringify(asks.needs)} asked={asks.needs} safety={host.safety} onOk={() => { setAsks(undefined); asks.again(); }} onNo={() => setAsks(undefined)} />}
      {p.belowAttachments}
      <input data-kept ref={attachInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf" multiple hidden aria-label="Attach images or PDFs" onChange={(e) => { void store.addImages([...(e.target.files ?? [])], "file"); e.target.value = ""; }} />
      {p.aboveInput}
      {queued.length > 0 && (
        <div className="chat-queued" aria-label="Waiting to send">
          {queued.map((q, i) => (
            <Fragment key={i}>
              <span className="chip" title={q.held ? q.text : `Sent when the answer ends: ${q.text}`}>
                <span className="chat-queued-text">{q.to?.called !== undefined && <span className="room-at">@{q.to.called} </span>}{callPieces(q.text, calls).map((x, i) => (x.call ? <span key={i} className="room-at">{x.text}</span> : x.text))}</span>
                {q.held && <button type="button" className="mini" title="It goes with what is open now" aria-label={`Send “${q.text}” now`} onClick={() => store.release(i, p.historyKey)}>Send</button>}
                <button type="button" className="chip-x" aria-label={`Unqueue “${q.text}”`} onClick={() => store.unqueue(i)}>×</button>
              </span>
              {q.held && <span className="muted" role="status">{q.why}</span>}
            </Fragment>
          ))}
        </div>
      )}
      {p.ai && <CallLine ai={p.ai} settings={p.model && !p.model.open && p.settingsHere ? p.model.onClick : undefined} />}
      <ChatInput running={running} hasPending={pending.length > 0} onSend={send} onStop={p.onStop} calls={calls} placeholder={phone ? (main ? "Only me: ask, or /help…" : calls?.known ? (calls.ais.length ? "A note, or @ to call an AI" : "No AI yet: ☰, Your account") : p.placeholder.replace(/\s*\(Enter.*$/, "")) : p.placeholder} insert={p.insert} leading={<PlusMenu onFile={() => attachInput.current?.click()} {...(p.onCamera ? { onCamera: p.onCamera } : {})} items={p.plusItems ?? []} />}>
        {p.inputExtra}
      </ChatInput>
      <ChatLine model={p.model} effort={p.effort} agentChanges={p.agentChanges} claudeCode={claudeCode?.mode} usual={p.claudeCodeUsual ?? CLAUDE_CODE_MODE_DEFAULT} running={running} fill={p.contextFill} />
    </div>
    </div>
  );
}

/**
 * The design-changes menu (batch 22 N; named in Qixi Q0015): Auto or Propose, each with its line. It says which menu it
 * is ("Design changes: Auto"), so its "Auto" reads apart from Claude Code's, in the model's panel (Q0087).
 */
function AgentChangesMenu({ mode, set }: { mode: AgentMode; set(mode: AgentMode): void }) {
  const m = useMenu();
  return (
    <div className="chat-menu-anchor chat-mode" ref={m.box}>
      <button type="button" className="chat-line-item" aria-haspopup="menu" aria-expanded={m.open} aria-label="Design changes" title={`Design changes: ${agentModeInfo(mode).label}. ${agentModeInfo(mode).line}`} onClick={() => m.setOpen((o) => !o)}>
        Design changes: {agentModeInfo(mode).label} ▾
      </button>
      {m.open && (
        <div className="chat-menu chat-menu-up chat-menu-right" role="menu" aria-label="Design changes">
          {AGENT_MODES.map((x) => (
            <button key={x.value} type="button" role="menuitemradio" aria-checked={x.value === mode} className={x.value === mode ? "on" : ""} onClick={() => { m.setOpen(false); set(x.value); }}>
              <strong>{x.label}</strong>
              <span className="muted">{x.line}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * When a question last came up or was answered. On a phone it comes up over the drawing, where a finger may be on its way down,
 * and an answered one gives its place to the next: a press within half a second was meant for what was there before (Q0126).
 */
let cardsMoved = 0;

/**
 * Claude Code asks (Qixi Q0015): what it wants to do and why, with the four answers, like the step cards' buttons.
 * Unanswered, it says "waiting for you"; answered (here or in another window), it says what was answered.
 */
export function PermissionCard({ request: r, answered, by, onAnswer }: { request: PermissionRequest; answered?: string | undefined; by?: string | undefined; onAnswer?: (answer: (typeof PERMISSION_ANSWERS)[number]["value"]) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  useEffect(() => void (cardsMoved = performance.now()), [r.id, answered]);
  const who = r.from ?? "Claude Code";
  const said = answered === "cancelled" ? (r.from ? "Not answered" : "Taken back by Claude Code") : answered ? `${PERMISSION_ANSWERS.find((a) => a.value === answered)?.label ?? answered}${by ? ` (${by})` : ""}` : undefined;
  return (
    <div className={`chat-permission${answered ? " done" : ""}`} data-permission={r.id} role="group" aria-label={`${who} asks: ${r.title}`}>
      <div className="chat-permission-head">
        <strong>{who} asks</strong>
        <span className="muted">{said ?? "waiting for you"}</span>
      </div>
      <div className="chat-permission-title">{r.title}</div>
      {r.reason && <div className="muted">{r.from ? `The agent says: “${r.reason}”` : r.reason}</div>}
      {r.warning && <div className="chat-permission-warning">{r.warning}</div>}
      {r.detail && <pre>{r.detail}</pre>}
      {!answered && (
        <div className="chat-permission-actions">
          {PERMISSION_ANSWERS.filter((a) => r.offers.includes(a.value)).map((a) => (
            <button
              key={a.value}
              type="button"
              className={`mini${a.value === "allow" ? " primary" : ""}`}
              disabled={busy || !onAnswer}
              title={a.value === "allow-folder" ? `${a.title}. Folder: ${r.folder === "." ? "the whole knowledge base" : r.folder}; kind: ${r.scope}` : a.value === "allow-chat" ? `${a.title} (${r.scope})` : a.title}
              onClick={() => {
                // Not the event's own time: a popped-out window counts from another start.
                if (phoneLayout() && performance.now() - cardsMoved < 500) return;
                setBusy(true);
                onAnswer?.(a.value).catch((e: Error) => setErr(e.message)).finally(() => setBusy(false));
              }}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}
      {err && <div className="msg-error">{err}</div>}
    </div>
  );
}

/** Which AI answers; a click opens the choice. */
const ModelButton = ({ model, more = "" }: { model: NonNullable<ChatProps["model"]>; more?: string }) => <button type="button" className="chat-line-item chat-model" onClick={model.onClick} aria-pressed={!!model.open} title={`${model.title ?? "The model; click for its settings"}${more}`}>{model.label}</button>;

/**
 * The quiet line under the message box (batch 23 item 2, D0444; Claude desktop's): the model (a click opens its
 * settings, Claude Code's mode among them), the effort, the Auto / Propose menu and a ring (how full the context is, or spinning while an answer
 * runs). What a provider lacks is left out. Claude Code's mode is named here only while this chat lets more through than
 * the person's chats usually do (Q0087).
 */
function ChatLine({ model, effort, agentChanges, claudeCode, usual, running, fill }: { model: ChatProps["model"]; effort: string | undefined; agentChanges: ChatProps["agentChanges"]; claudeCode: ClaudeCodeMode | undefined; usual: ClaudeCodeMode; running: boolean; fill: number | undefined }) {
  if (!model && !agentChanges && !running && fill === undefined) return null;
  const cc = claudeCode && claudeCodeModeInfo(claudeCode);
  const pct = fill === undefined ? undefined : Math.round(Math.min(1, Math.max(0, fill)) * 100);
  return (
    <div className="chat-line" aria-label="Chat settings">
      {model && <ModelButton model={model} more={cc ? ` Claude Code: ${cc.label}.` : ""} />}
      {effort && <span className="chat-line-item chat-effort" title="The model's effort (in the model settings)">{effort}</span>}
      {agentChanges && <AgentChangesMenu {...agentChanges} />}
      {cc && claudeCodeMoreThanUsual(cc.value, usual) && (
        <button type="button" className="chat-line-item" onClick={() => model && !model.open && model.onClick()} title={`Claude Code: ${cc.label}. ${cc.line} Your new chats start in ${claudeCodeModeInfo(usual).label}; click the model to change this chat's.`}>Claude Code: {cc.label}</button>
      )}
      {(running || pct !== undefined) && (
        <span
          className={`chat-ring${running ? " running" : ""}`}
          role="img"
          aria-label={running ? "Answering" : `Context ${pct}% full`}
          title={running ? "Answering…" : `The model's context is ${pct}% full`}
          style={pct !== undefined && !running ? { ["--fill" as string]: `${pct}%` } : undefined}
        />
      )}
    </div>
  );
}

/** One that can answer, while the one that the message in the box calls can't. */
function SendInstead({ calls, onSend }: { calls: ChatCalls; onSend(ai: HereAi): void }) {
  const text = useSyncExternalStore(boxText.subscribe, boxText.get), c = whoIsCalled(text, boxText.plain(), calls);
  const can = calls.ais.filter(isHere).filter((a) => a.why === undefined && a.id !== c.cant?.id), ai = c.cant ? (can.find((a) => a.id.startsWith("server:")) ?? can[0]) : undefined;
  return ai ? <div className="chat-actions chat-instead"><button type="button" className="primary" onClick={() => onSend(ai)}>Send it to {ai.name}</button></div> : null;
}

/** The + at the left of the message box (batch 22 N): add pictures or files, take a picture, the app's own entries. */
function PlusMenu({ onFile, onCamera, items }: { onFile: () => void; onCamera?: () => void; items: { label: string; title?: string; run(): void }[] }) {
  const m = useMenu();
  return (
    <div className="chat-menu-anchor chat-plus" ref={m.box}>
      <button type="button" className="mini icon-round" aria-haspopup="menu" aria-expanded={m.open} aria-label="Add" title="Add a file or picture, or open the camera (you can also paste or drop images here)" onClick={() => m.setOpen((o) => !o)}>+</button>
      {m.open && (
        <div className="chat-menu chat-menu-up" role="menu" aria-label="Add">
          <button type="button" role="menuitem" onClick={() => { m.setOpen(false); onFile(); }}>Add a file or picture…</button>
          {onCamera && <button type="button" role="menuitem" onClick={() => { m.setOpen(false); onCamera(); }}>Camera</button>}
          {items.map((x) => <button key={x.label} type="button" role="menuitem" title={x.title} onClick={() => { m.setOpen(false); x.run(); }}>{x.label}</button>)}
        </div>
      )}
    </div>
  );
}

/** Whose name stands over an answer: once for each, and again when another model goes on (Ben, 2026-12-30). */
export function fromOf(items: readonly ChatItem[], at: number): string | undefined {
  const it = items[at];
  if (it?.kind !== "text" || !it.by) return undefined;
  for (let i = at - 1; i >= 0 && items[i]!.kind !== "user"; i--) { const x = items[i]!; if (x.kind === "text" && x.by) return x.by === it.by ? undefined : writerWords(it.by); }
  return writerWords(it.by);
}

/** Into one's own chat's box. `call`: the program whose answer it is gets the reply, and nobody else. */
const reply = (call?: string, known?: ChatCalls) => (quote: string) => {
  const calls = (t: string) => beginsWithCall(`${t.trimStart()} `, known);
  const { body } = boxQuote(boxText.get());
  // Whoever is called there already stays called; else words that stand there go to that program with the quote, and not to the AI the box had.
  boxText.put(`${quote}${call && !calls(body) ? `@${call} ` : ""}${body}`, !!call || boxText.plain());
};

/** What a program of the person's own answered. */
function FromOwn({ it, calls }: { it: Extract<ChatItem, { kind: "program" }>; calls: ChatCalls | undefined }) {
  const [failed, setFailed] = useState("");
  return (
    <div className="room-msg">
      <div className="msg-from">{it.name}{it.of && ` · to “${it.of}”`}</div>
      <Markdown className="msg msg-ai" text={it.text} />
      <WhenSaid at={it.at} />
      <MoreMenu items={[replyItem(it.name, it.text, reply(it.name, calls)), copyItem(it.text, setFailed)]} />
      {failed && <div className="msg-info" role="alert">{failed}</div>}
    </div>
  );
}

/** What the person wrote. `words`: how it is drawn, when not letter for letter. */
function Said({ text, at, note, before, words, children }: { text: string; at?: string | undefined; note?: boolean | undefined; before?: ReactNode; words?: (t: string) => ReactNode; children?: ReactNode }) {
  const [failed, setFailed] = useState(""), { quote, rest } = quoteOf(text);
  return (
    <div className={`msg msg-user chat-said${note ? " msg-note" : ""}`}>
      {quote && <div className="muted room-quote">{quote}</div>}
      <span className="said-words">{before}{words ? words(rest) : rest}</span>
      {children}
      <WhenSaid at={at} />
      {text.trim() && <MoreMenu items={[replyItem("Me", text, reply()), copyItem(text, setFailed)]} />}
      {failed && <div className="msg-info" role="alert">{failed}</div>}
    </div>
  );
}

/** An answer's question. */
const askedBefore = (items: readonly ChatItem[], i: number): string | undefined => {
  const q = items.slice(0, i).findLast((x) => x.kind === "user");
  return q?.kind === "user" ? q.text : undefined;
};
/** An AI's answer; where there are admins it can be reported to them (Q0420): that answer alone. A command's answer isn't an AI's. */
function Answer({ it, p, from, safety, question }: { it: Extract<ChatItem, { kind: "text" }>; p: ChatProps; from?: string | undefined; safety?: SafetyClient | undefined; question?: string | undefined }) {
  const [report, setReport] = useState(false), [failed, setFailed] = useState(""), ai = it.by && (writerWords(it.by) || it.by);
  return (
    <div className={ai ? "room-msg" : undefined}>
      {from && <div className="msg-from">{from}</div>}
      <Markdown className="msg msg-ai" text={it.text} />
      <WhenSaid at={it.at} />
      {it.actions && p.renderActions?.(it.actions)}
      {ai && !report && <MoreMenu items={[replyItem(ai, it.text, reply()), copyItem(it.text, setFailed), ...(safety ? [{ label: "Report this answer…", line: "To the server admins. You see first what goes", run: () => setReport(true) }] : [])]} />}
      {failed && <div className="msg-info" role="alert">{failed}</div>}
      {safety && ai && report && <ReportForm about={{ answer: { ai, text: it.text.slice(0, REPORT_LIMITS.answer) } }} question={question?.slice(0, REPORT_LIMITS.answer)} safety={safety} close={() => setReport(false)} />}
    </div>
  );
}

/** A message to a program of the person's own (Q0490), and what became of it. */
function ToOwn({ text, at, to, takeBack, children }: { children?: ReactNode;  text: string; at?: string | undefined; to: ToProgram; takeBack?: ChatHost["takeBack"] | undefined }) {
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), s = to.state;
  const says = s === "waits" ? `Waits for ${to.name}, which hasn't looked yet.` : s === "held" ? "Held back, since you took back your OK for your own agent. Call it again to say OK, and this goes too." : s === "has" ? `${to.name} has it.` : s === "gone" ? `${to.name} isn't connected to this Qixi any more, so it doesn't get this.` : s === "none" ? `No answer came from ${to.name}.` : s === "back" ? `You took it back from ${to.name}.` : to.with && s === "answered" ? `${to.name} answered.` : "";
  return (
    <>
      {!to.beside && <Said text={text} at={at} before={<span className="room-at">@{to.name} </span>}>{children}</Said>}
      {says && (
        <div className="msg-info" role="status">
          {says}{" "}
          {takeBack && (s === "waits" || s === "held" || s === "gone") && <button type="button" className="mini" disabled={busy} title={to.with ? `${to.name} doesn't get it then. The others keep it` : "It stays here, as a note to yourself"} onClick={() => { setBusy(true); setError(""); void takeBack(to.call).catch((e: unknown) => setError(plainError(e))).finally(() => setBusy(false)); }}>Take back</button>}
          {error && <span className="error" role="alert"> {error}</span>}
        </div>
      )}
    </>
  );
}

/** How an item looks unless the app draws it. */
function DefaultItem({ it, p, from, onAgain, safety, question }: { it: ChatItem; p: ChatProps; /** Who wrote it, where that has to be said. */ from?: string | undefined; onAgain?: (q: Again) => void; safety?: SafetyClient; question?: string | undefined }) {
  if (it.kind === "user" && it.follows) return <div className="msg-info">Then <span className="room-at">@{it.called}</span></div>;
  if (it.kind === "note" && it.to) return <ToOwn text={it.text} at={it.at} to={it.to} takeBack={p.host?.takeBack}>{it.attachments?.length ? <Attachments list={it.attachments} loadSaved={p.loadSaved} extra={p.attachmentExtra} /> : null}</ToOwn>;
  if (it.kind === "program")
    return <FromOwn it={it} calls={p.ai?.calls} />;
  if (it.kind === "user" || it.kind === "note")
    return (
      <Said text={it.text} at={it.at} note={it.kind === "note"}
        before={it.kind === "user" && it.called !== undefined && !(it.text.startsWith("@") && it.text.toLowerCase().includes(`@${it.called.toLowerCase()}`)) && <span className="room-at">@{it.called} </span>}
        {...(it.kind === "note" ? {} : { words: (t: string) => callPieces(t, p.ai?.calls).map((x, i) => (x.call ? <span key={i} className="room-at">{x.text}</span> : x.text)) })}>
        {it.attachments?.length ? <Attachments list={it.attachments} loadSaved={p.loadSaved} extra={p.attachmentExtra} /> : null}
      </Said>
    );
  if (it.kind === "text")
    return <Answer it={it} p={p} from={from} safety={safety} question={question} />;
  if (it.kind === "tool") {
    const file = fileOf(it);
    const row = (
      <details className={`tool${it.result?.isError ? " tool-err" : ""}`}>
        <summary>
          {it.result ? (it.result.isError ? "✗" : "✓") : "…"} {describeCall(it.name, it.args)}
        </summary>
        <pre>{JSON.stringify(it.args, null, 1)}</pre>
        {it.result && <pre>{it.result.text}</pre>}
      </details>
    );
    return file ? <>{row}<FileForYou id={`${it.id} ${file}`} path={file} /></> : row;
  }
  if (it.kind === "custom") return null;
  if (it.kind === "permission") return <PermissionCard request={it.request} answered={it.answered} by={it.by} {...(p.host?.agent ? { onAnswer: (a) => p.host!.agent!.answer(it.request.id, a) } : {})} />;
  if (it.kind === "divider") return <div className="chat-divider" role="separator" aria-label={it.text}><span>{it.text}</span></div>;
  return (
    <div>
      {/* A command's answer is Markdown (`code`, **bold**); other notes stay plain text. */}
      {it.actions || /[`*]/.test(it.text) || (it.kind === "info" && (it.again || it.shown)) ? <Markdown className={`msg-${it.kind}`} text={it.text} /> : <div className={`msg-${it.kind}`}>{it.text}</div>}
      {it.actions && p.renderActions?.(it.actions)}
      {it.again && onAgain && <div className="chat-actions"><button type="button" className="mini" onClick={() => onAgain(it.again!)}>{it.again.begun ? "Go on" : "Ask again"}</button></div>}
    </div>
  );
}

/** The file a tool saved for the person (Q0103): only the tools that do, from their result. */
export function fileOf(it: Extract<ChatItem, { kind: "tool" }>): string | undefined {
  if (!/^(?:mcp__\w+__)?niulang_slice$/.test(it.name) || !it.result || it.result.isError) return undefined;
  const path = FILE_FOR_YOU_RE.exec(it.result.text)?.[1];
  return path && !path.startsWith("/") && !path.split("/").includes("..") ? path : undefined;
}
/** The file's name and Download; the download starts by itself where the browser lets it, once. */
function FileForYou({ id, path }: { id: string; path: string }) {
  useEffect(() => { if (document.visibilityState === "visible" && firstTime(id)) downloadFromKb(path); }, [id]);
  return (
    <div className="chat-file" data-testid="chat-file">
      <span title={path}>{path.split("/").pop()}</span>
      <button type="button" className="mini primary" onClick={() => downloadFromKb(path)}>Download</button>
    </div>
  );
}

/**
 * The message box keeps its own text, so a keystroke re-renders only this form, not the transcript
 * (every answer is Markdown + KaTeX, which took up to ~150 ms per key on a busy chat and made typing lag).
 */
const noInsert: ChatInsert = { subscribe: () => () => undefined, version: () => 0, take: () => undefined };
/** Tallest the message box grows before it scrolls (px). */
const INPUT_MAX = 200;
/** Keys this close together (ms) came from a barcode scanner, not a person (Zhinü D0070's wedge rule). */
const SCAN_GAP = 35;
/** A scanner's burst is at least this long. */
const SCAN_MIN = 4;

/**
 * Whether a run of key times (ms) is a barcode scanner's: at least SCAN_MIN keys, every gap at most SCAN_GAP
 * (USB scanners type like a keyboard, only faster, then Enter; D0444).
 */
export function scannerTimed(times: readonly number[]): boolean {
  if (times.length < SCAN_MIN) return false;
  for (let i = 1; i < times.length; i++) if (times[i]! - times[i - 1]! > SCAN_GAP) return false;
  return true;
}

/**
 * The message box, Claude desktop's (batch 23 item 2, D0444): one rounded box, the text on top growing up to a limit,
 * then + at the bottom left and [↑ send | ■ stop] [mic] at the bottom right. Enter sends, Shift+Enter is a new line;
 * while an answer runs the box stays open and Ctrl+Enter queues the message.
 */
/** Where the list of AIs stands now: over the own conversation or over a room's. */
function AiPlace({ el }: { el: HTMLElement | undefined }) {
  const at = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => void (el && at.current?.append(el)), [el]);
  return <div className="chat-over" ref={at} />;
}

export function ChatInput({ running, hasPending, onSend, onStop, placeholder, insert = noInsert, leading, calls, children }: { leading?: ReactNode; /** Who can be called: the box fills in the chosen one's @ (Qixi Q0450). */ calls?: ChatCalls | undefined; running: boolean; hasPending: boolean; onSend: (t: string, how: { queue?: boolean; scanned?: boolean }) => boolean | Promise<boolean>; onStop: () => void; placeholder: string; insert?: ChatInsert | undefined; children?: ReactNode }) {
  // The box can be drawn anew in another place (a phone turned, Q0126): the words go with it.
  const kept = useSyncExternalStore(boxText.subscribe, boxText.get), setText = boxText.set, plain = useSyncExternalStore(boxText.subscribe, boxText.plain);
  // What is answered stands over the box, not in it.
  const { quote, body: text } = boxQuote(kept);
  const box = useRef<HTMLTextAreaElement>(null);
  const call = filledIn(calls), prefix = plain ? "" : call, shown = prefix + text;
  /** Where the cursor stands in what is shown; `caret`: where it goes with the next text, when that isn't what was typed. */
  const [cursor, setCursor] = useState(0), caret = useRef<number>(undefined);
  const change = (next: string, at: number) => {
    const now = typedInto(next, { text, plain }, call, calls), is = (now.plain ? "" : call) + now.text;
    boxText.put(quote + now.text, now.plain);
    if (!next) keyTimes.current = [];
    const to = Math.max(0, at - (next.length - is.length));
    setCursor(to);
    if (is !== next) caret.current = to;
  };
  // The @ came, went or changed by itself (the AIs are known now, another was chosen, a message has gone): the cursor stays at its word.
  const had = useRef(prefix.length);
  useLayoutEffect(() => {
    const el = box.current, by = prefix.length - had.current, at = caret.current ?? (by ? cursor + by : undefined);
    had.current = prefix.length;
    caret.current = undefined;
    if (at === undefined || !el) return;
    setCursor(at);
    if (el.ownerDocument.activeElement === el) el.setSelectionRange(at, at);
  }, [shown]);
  const [away, setAway] = useState(false), [pick, setPick] = useState(0);
  const typed = away || cursor < prefix.length ? undefined : typedCall(shown.slice(prefix.length, cursor)), choices = typed === undefined ? [] : callList(calls, typed), chosen = Math.min(pick, choices.length - 1);
  const put = (say: string) => {
    const from = cursor - typed!.length, next = `${shown.slice(0, from)}${say} ${shown.slice(cursor).replace(/^ /, "")}`;
    caret.current = from + say.length + 1;
    change(next, from + say.length + 1);
    setAway(true);
    box.current?.focus();
  };
  // When each printable key of this message came (from an empty box): a scanner's burst sets a unit (D0444).
  const keyTimes = useRef<number[]>([]);
  // Chips (Zhinü's "Ask about this", speech while drawing, D0165): added where the text ends, then the person types.
  // The box has the focus before the next key can come (layout effects: the click that asked isn't over yet). It used to
  // wait for the next drawn frame, and what was typed until then was lost, or taken as the drawing's keys (batch 46 item 1).
  const asked = useSyncExternalStore(insert.subscribe, insert.version);
  const typeNext = useRef(false);
  useLayoutEffect(() => {
    const add = insert.take();
    if (!add) return;
    typeNext.current = true;
    setText((t) => `${t}${t && !/\s$/.test(t) ? " " : ""}${add} `);
  }, [asked]);
  useLayoutEffect(() => {
    if (!typeNext.current) return;
    typeNext.current = false;
    const type = () => {
      const el = box.current;
      if (!el || el.ownerDocument.activeElement === el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    };
    const el = box.current;
    if (el && el.ownerDocument.activeElement === el) el.setSelectionRange(el.value.length, el.value.length);
    type();
    requestAnimationFrame(type); // a chat behind another window's tab can take it only once it is shown
  }, [text]);
  // The box grows with its text up to INPUT_MAX, then scrolls; the buttons stay at the bottom.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, INPUT_MAX)}px`;
  }, [shown]);
  const send = async (queue = false) => {
    if (quote && !text.trim() && !hasPending) return; // a quote alone says nothing
    if (await boxText.send((t) => onSend(t, { queue, scanned: scannerTimed(keyTimes.current) && keyTimes.current.length === t.trim().length }))) keyTimes.current = [];
  };
  const canSend = !!whoIsCalled(text, plain, calls).words.trim() || hasPending;
  // While an answer runs: ■ stops it; once something is typed, ↑ queues it (Ctrl+Enter does the same; a "/" command runs).
  const sendOrStop = running && !text.trim() ? (
    <button type="button" className="icon-round chat-stop" onClick={onStop} aria-label="Stop" title="Stop the answer">{INPUT_ICONS.stop}</button>
  ) : (
    <button type="submit" className="icon-round primary chat-send" disabled={!canSend} aria-label="Send" title={running ? "Queue: sent when the answer ends (Ctrl+Enter)" : "Send (Enter)"}>{INPUT_ICONS.send}</button>
  );
  const hint = plain && call ? "A note to yourself, or @ to call an AI" : running ? (touchOnly() ? "Answering…" : "Answering… Ctrl+Enter to queue") : placeholder;
  return (
    <form
      className="chat-input"
      onSubmit={(e) => {
        e.preventDefault();
        void send(running);
      }}
    >
      {quote && <QuoteStrip quote={quote} drop={() => (boxText.put(text, plain), box.current?.focus())} />}
      <div className="chat-box" onClick={(e) => { if (e.target === e.currentTarget) box.current?.focus(); }}>
        {choices.length > 0 && (
          <div className="chat-menu chat-menu-up room-calls" role="listbox" aria-label="Call an AI">
            {choices.map((c, i) => <button key={c.say} type="button" role="option" aria-selected={i === chosen} className={i === chosen ? "on" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => put(c.say)}><span>{c.say}</span><span className="muted">{c.note}</span></button>)}
          </div>
        )}
        {/* An untouched box shows the hint behind its @. */}
        {prefix && !text && <div className="chat-hint-after" aria-hidden="true"><span>{prefix}</span>{hint}</div>}
        {/* What is in it is kept over a reload (chat-kept.ts). */}
        <textarea
          data-kept
          ref={box}
          value={shown}
          onChange={(e) => { setAway(false); setPick(0); change(e.target.value, e.target.selectionStart); }}
          onFocus={(e) => { if (!text) e.currentTarget.setSelectionRange(shown.length, shown.length); }}
          // The filled-in @ is one thing: the cursor stands before it or after it.
          onSelect={(e) => {
            const el = e.currentTarget, at = el.selectionStart;
            if (at === el.selectionEnd && at > 0 && at < prefix.length) {
              const to = cursor === prefix.length && at === prefix.length - 1 ? 0 : prefix.length;
              el.setSelectionRange(to, to);
              return setCursor(to);
            }
            setCursor(at);
          }}
          onKeyDown={(e) => {
            if (choices.length) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") return e.preventDefault(), setPick((chosen + (e.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length);
              if (e.key === "Escape") return e.preventDefault(), e.stopPropagation(), setAway(true);
              if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) return e.preventDefault(), put(choices[chosen]!.say);
            }
            if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) keyTimes.current = text ? [...keyTimes.current, e.timeStamp] : [e.timeStamp];
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(e.ctrlKey || e.metaKey);
            }
          }}
          placeholder={hint}
          rows={1}
          aria-label="Message"
        />
        <div className="chat-box-row">
          {leading}
          <span className="chat-box-spacer" />
          {SEND_BEFORE_MIC ? <>{sendOrStop}{children}</> : <>{children}{sendOrStop}</>}
        </div>
      </div>
    </form>
  );
}

/** Thumbnails and words of what was shown with a message (D0074); saved images are fetched once. */
function useSrc(a: ShownAttachment, loadSaved: ((path: string) => Promise<string>) | undefined): string | undefined {
  const [src, setSrc] = useState(a.src);
  useEffect(() => {
    if (!a.src && a.saved && loadSaved) loadSaved(a.saved).then(setSrc, () => undefined);
  }, [a.src, a.saved, loadSaved]);
  return a.src ?? src;
}
export function Attachments({ list, loadSaved, extra }: { list: ShownAttachment[]; loadSaved?: ((path: string) => Promise<string>) | undefined; extra?: ((a: ShownAttachment, src: string | undefined) => ReactNode) | undefined }) {
  return (
    <div className="msg-images">
      {list.map((a, i) => (
        <AttachmentFigure key={i} a={a} loadSaved={loadSaved} extra={extra} />
      ))}
    </div>
  );
}
function AttachmentFigure({ a, loadSaved, extra }: { a: ShownAttachment; loadSaved?: ((path: string) => Promise<string>) | undefined; extra?: ((a: ShownAttachment, src: string | undefined) => ReactNode) | undefined }) {
  if (isInkAttachment(a)) return <InkFold a={a} loadSaved={loadSaved} />;
  return <PlainFigure a={a} loadSaved={loadSaved} extra={extra} />;
}
/**
 * Ink sent with a message (D0375): one row, folded by default, like a tool call; ▸ unfolds the picture and the
 * words. The raw strokes (for niulang_draw_read) go to the agent but never show. Ben: "dropdown hide/show toggle
 * (with hide default) for ink to text in chat, so less clutter".
 */
function InkFold({ a, loadSaved }: { a: ShownAttachment; loadSaved?: ((path: string) => Promise<string>) | undefined }) {
  const [open, setOpen] = useState(false);
  const src = useSrc(a, open ? loadSaved : undefined);
  const text = shownInkText(a.text);
  return (
    <details className="chat-ink-fold" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>{inkRow(a)}</summary>
      {open && (
        <>
          {src ? <img src={src} alt={a.title ?? "Ink shown to the chat"} /> : a.saved ? <span className="muted">🖼</span> : null}
          {text && <div className="msg-ink">{text}</div>}
        </>
      )}
    </details>
  );
}
function PlainFigure({ a, loadSaved, extra }: { a: ShownAttachment; loadSaved?: ((path: string) => Promise<string>) | undefined; extra?: ((a: ShownAttachment, src: string | undefined) => ReactNode) | undefined }) {
  const src = useSrc(a, loadSaved), [film, setFilm] = useState<string>(), [err, setErr] = useState(false);
  // A blob's address: Safari plays no video from a data: one.
  const play = () => void Promise.resolve(a.film ?? loadSaved?.(a.filmSaved!)).then((d) => setFilm(URL.createObjectURL(blobOf(d!)))).catch(() => setErr(true));
  useEffect(() => () => { if (film) URL.revokeObjectURL(film); }, [film]);
  return (
    <figure style={{ margin: 0 }}>
      {film ? <video className="msg-film" src={film} controls autoPlay playsInline aria-label={a.title ?? "Video"} /> : src ? <img src={src} alt={a.title ?? "Shown to the chat"} /> : a.saved ? <span className="muted">🖼</span> : null}
      {(a.film || a.filmSaved) && !film && <div><button type="button" className="mini" onClick={play}>Play the video</button>{err && <span className="muted"> It isn't there any more.</span>}</div>}
      {a.text && <figcaption className="msg-ink">{a.text}</figcaption>}
      {extra?.(a, src)}
    </figure>
  );
}
/** Saved images (and attachments shown before) resolved to something an <img> can show. */
export { useSrc as useAttachmentSrc };

/** A photo's location was taken out; the person can keep it (D0144). */
function GpsChip({ store, a }: { store: ChatStore; a: ChatAttachment }) {
  const g = store.removedGps.get(a)!;
  const [keep, setKeep] = useState(!!g.keep);
  return (
    <button type="button" className={`chip${keep ? " on" : ""}`} aria-pressed={keep} title={keep ? "The location goes with it" : "The photo's location was removed"} onClick={() => { g.keep = !keep; setKeep(!keep); }}>
      {keep ? "Location kept" : "Location removed"}
    </button>
  );
}
