/**
 * The controls of this page, for an agent that points at one by its name (Qixi Q0127): each with the name a screen reader says, and
 * the window it is in. On a phone (Q0126, Q0280) also what lies behind the bottom bar's menus, in the Chat and the files, and in the window under those. The ring is
 * drawn over the page and takes no click; nothing here presses anything.
 */
import { english } from "@zhinu/core/words";
import type { Actor, PointAnswer, PointRequest } from "@zhinu/core";
import { phoneLayout } from "../shell/narrow.ts";
import { phoneDock } from "../shell/phone-dock.ts";
import { rowsShown } from "../shell/PhoneRows.tsx";
import { CHAT_PLACE, FILES_PLACE } from "../shell/phone-places.ts";
import { phoneSide } from "../shell/phone-side.ts";
import { tabsTogether } from "../shell/window-tabs.ts";
import { type Behind, type Control, find, type Place } from "./find.ts";
import { placeLabel, ringText } from "./label.ts";

const CONTROLS = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [contenteditable="true"], [role="button"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="checkbox"], [role="radio"], [role="switch"], [role="link"], [role="option"], [role="treeitem"], [role="combobox"], [role="textbox"], [role="slider"]';
const FIELD = /^(INPUT|SELECT|TEXTAREA)$/;

/**
 * What an agent isn't told of, and can't point at. An owner's agent works here as an editor, so who else is on this server, their
 * devices, links and backups aren't for it. Of Settings only the sections named here are open: a new one is closed until it is added.
 */
const OPEN_SETTINGS = ["addons", "agents", "hotkeys", "display", "companion", "usage", "about", "plot"].map((s) => `[data-section="${s}"]`).join(", ");
const closed = (e: Element) => !!e.closest(`.settings-body:not(${OPEN_SETTINGS}), .server-look, .server-open, .copy-dialog, .people-here, .task-here`);
/** Rows, links and what can be written in: their words are somebody's, not the page's. */
const CONTENT = 'a[href], [contenteditable="true"], [role="link"], [role="option"], [role="treeitem"], [role="textbox"], [role="row"], [role="tree"] *, [role="listbox"] *, [role="log"] *, .chat-chats *, li *, tr *';
const DIALOGS = "dialog[open], [role=dialog], [role=alertdialog], .chat-consent";

/** Words as a person reads them: not what a field holds (it may be a key), an icon's, or a badge's. */
function words(n: Node): string {
  if (n.nodeType === Node.TEXT_NODE) return n.textContent ?? "";
  if (!(n.nodeType === Node.ELEMENT_NODE)) return "";
  const e = n as Element;
  if (FIELD.test(e.tagName) || e.getAttribute("aria-hidden") === "true" || e.matches(".badge, .caret")) return "";
  // A tree's row, not all rows under it.
  return [...e.childNodes].map((c) => (c.nodeType === Node.ELEMENT_NODE && (c as Element).matches('[role="group"]') ? "" : words(c))).join(" ");
}
const tidy = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 80);

export function namesOf(e: Element): string[] {
  const by = (e.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => e.ownerDocument.getElementById(id)).filter((x) => x !== null).map(words).join(" ");
  const labels = FIELD.test(e.tagName) ? [...((e as HTMLInputElement).labels ?? [])].map(words).join(" ") : "";
  const all = [tidy(by), tidy(e.getAttribute("aria-label")), tidy(labels), FIELD.test(e.tagName) ? "" : tidy(words(e))].filter(Boolean);
  if (!all.length) all.push(...[tidy(e.getAttribute("placeholder")), tidy(e.getAttribute("title")).split(/[:.(：。（]/)[0]!.trim()].filter(Boolean));
  // On a Chinese page (Q0560) an agent still says "Files": the English names first, then what is on the screen.
  return [...new Set([...all.flatMap(english), ...all])];
}

const seen = (e: Element): boolean => e.getClientRects().length > 0 && e.checkVisibility({ visibilityProperty: true });
/** The page and its popped-out windows. */
const documents = (): Document[] => [...new Set([document, ...(phoneDock.api()?.groups ?? []).map((g) => g.element.ownerDocument)])];

function whereIs(e: Element): Pick<Control, "where" | "bar"> {
  if (e.closest("header.bar, .phone-tools, .phone-sheet, .phone-talk")) return { where: "the bar", bar: true };
  if (e.closest(".phone-files")) return { where: "Workspace and files" };
  if (e.closest(".phone-foot")) return { where: "Chat" };
  const dialog = e.closest("dialog, [role=dialog]");
  if (dialog) return { where: tidy(dialog.getAttribute("aria-label")) || "a dialog" };
  const g = phoneDock.api()?.groups.find((x) => x.element.contains(e));
  return g?.activePanel?.title ? { where: inEnglish(g.activePanel.title) } : {};
}
const inEnglish = (title: string) => english(title)[0] ?? title;
const controls = (root: ParentNode, only: (e: Element) => boolean, at?: Pick<Control, "where" | "bar">): Control[] =>
  [...root.querySelectorAll(CONTROLS)].filter((e) => only(e) && !closed(e)).flatMap((el) => {
    const names = namesOf(el);
    return names.length ? [{ el, names, ...(at ?? whereIs(el)), ...(el.matches(CONTENT) ? { content: true } : {}) }] : [];
  });

/** Until React has drawn what was asked for. Not by animation frames: a page in the background gets none. */
const drawn = () => new Promise<void>((r) => setTimeout(r, 60));

export const page: Place = {
  shown: () => documents().flatMap((d) => controls(d, seen)),
  windows: () => {
    // Under the Chat or the files none of the dock's is seen.
    const { chat, files, seen: now } = phoneSide.get(), front = phoneDock.shown(), over = (chat || files) && !now.includes(front?.id ?? "");
    return phoneDock.windows().map((p) => ({ title: inEnglish(p.title ?? p.id), front: phoneLayout() ? !over && (p === front || now.includes(p.id)) : p.api.isVisible, show: async () => (p.api.setActive(), phoneSide.set({ menu: undefined }), drawn()) })).sort((a, b) => +b.front - +a.front);
  },
  // On a phone all lie behind one another, and the person sees no tabs.
  tabs: () => (phoneLayout() ? [] : tabsTogether(phoneDock.api()?.groups ?? [])),
  behind: () => {
    if (!phoneLayout()) return [];
    const was = phoneSide.get(), out: Behind[] = [];
    const own = (e: Element) => !e.closest("[hidden]");
    const open = (id: string, menu?: "tools") => () => (phoneSide.see(id, { menu }), drawn()), front = phoneDock.shown(), under = front && (was.chat || was.files) && !was.seen.includes(front.id) ? front : undefined;
    if (was.menu !== "tools") out.push({ what: "the Tools menu at the bottom", holds: () => rowsShown().flatMap((r) => controls(r.host, own, { where: phoneDock.shown()?.title ?? "the window" })), open: under ? open(under.id, "tools") : () => (phoneSide.set({ menu: "tools" }), drawn()) });
    if (under) out.push({ what: `the window ${under.title ?? under.id}`, holds: () => controls(under.group.element, own, { where: under.title ?? under.id }), open: open(under.id) });
    // The chat's own rows are hidden by the styles until it is the window seen.
    if (!was.chat) out.push({ what: "the Chat window", holds: () => [...document.querySelectorAll(".phone-chat")].flatMap((c) => controls(c, (e) => own(e) && !seen(e), { where: "Chat" })), open: open(CHAT_PLACE) });
    if (!was.files) out.push({ what: "Workspace and files", holds: () => [...document.querySelectorAll(".phone-files")].flatMap((c) => controls(c, () => true, { where: "Workspace and files" })), open: open(FILES_PLACE) });
    if (was.menu !== "windows") out.push({ what: "the ☰ menu at the bottom", open: () => (phoneSide.set({ menu: "windows" }), drawn()), shut: () => phoneSide.set({ menu: was.menu }) });
    return out;
  },
};

/** On a phone the Chat, the files or a menu may lie over it: that is closed then. */
async function uncover(el: Element): Promise<void> {
  if (!phoneLayout() || el.closest(".phone-files, .phone-chat, .phone-sheet")) return;
  const r = el.getBoundingClientRect(), top = el.ownerDocument.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (!top?.closest(".phone-files, .phone-foot, .phone-sheet") || el.contains(top)) return;
  phoneSide.set({ files: false, chat: false, menu: undefined });
  await drawn();
}

/** Chosen: long enough to read what was said and look, short enough that a forgotten one isn't there tomorrow. */
const RING_MS = 60_000, GONE_MS = 3000;
/** One for each agent (`from`): none takes away another's. */
const rings = new Map<string, () => void>();

export function clearPoint(from: string): boolean {
  const end = rings.get(from);
  end?.();
  return !!end;
}

/** A ring round a control, which follows it. It goes when the control is clicked, or isn't there any more, after a minute, or for this agent's next one. False: no room for its words, so there is none. */
export function ringAt(el: Element, from: string, program: string, text: string | undefined): boolean {
  clearPoint(from);
  const doc = el.ownerDocument, win = doc.defaultView ?? window;
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  const box = doc.createElement("div"), says = doc.createElement("span");
  box.className = "point-ring";
  box.setAttribute("role", "status");
  box.dataset.testid = "point-ring";
  says.textContent = ringText(!!el.closest("header.bar, .phone-tools") && !el.closest(`${DIALOGS}, .phone-sheet, .bar-drop`), program, text);
  box.append(says);
  // Over a dialog that covers the page.
  (el.closest("dialog[open]") ?? doc.body).append(box);
  let lost = 0;
  const follow = () => {
    const on = el.isConnected && seen(el);
    box.hidden = !on;
    if (!on) {
      lost ||= Date.now();
      if (Date.now() - lost > GONE_MS) end();
      return;
    }
    lost = 0;
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px` });
    const p = placeLabel(r, { width: says.offsetWidth, height: says.offsetHeight }, { width: win.innerWidth, height: win.innerHeight }, [...doc.querySelectorAll(DIALOGS)].filter(seen).map((d) => d.getBoundingClientRect()));
    // Never without its words: they may be the warning.
    box.style.visibility = p ? "" : "hidden";
    if (p) Object.assign(says.style, { left: `${p.left - r.left + 1}px`, top: `${p.top - r.top + 1}px` });
  };
  const click = (e: Event) => el.contains(e.target as Node) && end();
  const every = setInterval(follow, 100), late = setTimeout(() => end(), RING_MS);
  doc.addEventListener("click", click, true);
  win.addEventListener("scroll", follow, true);
  win.addEventListener("resize", follow);
  function end() {
    clearInterval(every);
    clearTimeout(late);
    doc.removeEventListener("click", click, true);
    win.removeEventListener("scroll", follow, true);
    win.removeEventListener("resize", follow);
    box.remove();
    if (rings.get(from) === end) rings.delete(from);
  }
  rings.set(from, end);
  follow();
  if (box.style.visibility !== "hidden") return true;
  end();
  return false;
}

/** With the words on a Chinese page beside the English ones, so that the agent can say what the person sees. */
function shownAs(el: Element, name: string): string {
  const here = namesOf(el).find((n) => english(n).includes(name));
  return here && here !== name ? `${name} (on this page: ${here})` : name;
}

export async function point({ by, from, ...req }: PointRequest & { by: Actor; from: string }, app: PointAnswer["app"]): Promise<PointAnswer> {
  const me = { app, ...(document.hidden ? { hidden: true } : {}), ...(phoneLayout() ? { phone: true } : {}) };
  if (req.clear) return { ...me, ...(clearPoint(from) ? { cleared: true } : {}) };
  clearPoint(from);
  const r = await find(page, req.control!, req.window);
  if (!("el" in r)) return { ...me, ...r };
  await uncover(r.el);
  const ringed = ringAt(r.el, from, by.kind === "agent" ? by.model : by.id, req.text);
  return { ...me, found: { name: shownAs(r.el, r.name), ...(r.where ? { where: r.where } : {}), ...(ringed ? {} : { covered: true }) }, ...(r.opened ? { opened: r.opened } : {}), ...(r.others ? { others: r.others } : {}) };
}
